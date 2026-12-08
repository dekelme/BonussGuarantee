import { createReadStream, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { app } from '../index';
import type { RuntimeEnv } from '../runtime-env';

const media: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
};

type Options = {
  url: URL;
  env: RuntimeEnv;
  mode: 'prod' | 'dev';
  assets: string;
  tls?: { pfx: Buffer; passphrase?: string };
  release: string;
  servicing: () => boolean;
};

export function officeServer({ url, env, mode, assets, tls, release, servicing }: Options) {
  const files = new Map<string, string>();
  for (const folder of ['', 'assets']) {
    for (const file of readdirSync(join(assets, folder), { withFileTypes: true })) {
      if (file.isFile() && media[extname(file.name)]) {
        files.set(
          folder ? '/' + folder + '/' + file.name : '/' + file.name,
          join(assets, folder, file.name),
        );
      }
    }
  }
  const page = readFileSync(join(assets, 'index.html'), 'utf8');
  const filesAttribute = env.OFFICE_NETWORK_FILE ? ' data-office-network-files' : '';
  const html =
    mode === 'dev'
      ? page
          .replace('</title>', ' | DEV</title>')
          .replace(
            '<body>',
            `<body data-office-dev${filesAttribute}><aside class="office-dev-notice">DEV · סביבת בדיקה · לעבוד עם נתונים מדומים בלבד</aside>`,
          )
      : page.replace('<body>', `<body${filesAttribute}>`);
  const staticHeaders = Object.fromEntries(
    readFileSync(join(assets, '_headers'), 'utf8')
      .split(/\r?\n/)
      .filter((line) => /^\s+[^:]+:/.test(line))
      .map((line) => {
        const colon = line.indexOf(':');
        return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
      }),
  );

  async function respond(request: IncomingMessage, response: ServerResponse) {
    if (
      request.headers.host?.toLowerCase() !== url.host.toLowerCase() ||
      !request.url?.startsWith('/') ||
      request.url.startsWith('//')
    ) {
      response.writeHead(421).end();
      return;
    }
    const target = new URL(request.url, url.origin);
    if (target.origin !== url.origin) {
      response.writeHead(400).end();
      return;
    }
    if (target.pathname === '/healthz' && ['GET', 'HEAD'].includes(request.method ?? '')) {
      response.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/plain',
        'X-Bonuss-Release': release,
      });
      response.end(request.method === 'HEAD' ? undefined : 'ok');
      return;
    }
    if (servicing()) {
      response.writeHead(503, {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/plain; charset=utf-8',
        'Retry-After': '60',
      });
      response.end('המערכת מתעדכנת. ניתן לנסות שוב בעוד דקה.');
      return;
    }
    if (target.pathname.startsWith('/api/') || target.pathname === '/api') {
      const headers = new Headers();
      for (const [name, values] of Object.entries(request.headersDistinct))
        for (const value of values ?? []) headers.append(name, value);
      // Authentication and the access log use the real socket address, never a client-supplied proxy value.
      headers.set('X-Office-Client-IP', request.socket.remoteAddress ?? 'local');
      const method = request.method ?? 'GET';
      const body = ['GET', 'HEAD'].includes(method)
        ? undefined
        : (Readable.toWeb(request) as ReadableStream<Uint8Array>);
      const init: RequestInit & { duplex?: 'half' } = {
        method,
        headers,
        ...(body ? { body, duplex: 'half' } : {}),
      };
      const result = await app.fetch(new Request(target, init), env);
      const outgoing = Object.fromEntries(result.headers);
      const cookies = result.headers.getSetCookie();
      delete outgoing['set-cookie'];
      if (cookies.length) response.setHeader('Set-Cookie', cookies);
      response.writeHead(result.status, outgoing);
      if (!result.body || method === 'HEAD') response.end();
      else await pipeline(Readable.fromWeb(result.body as unknown as NodeReadableStream), response);
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method ?? '')) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const file = files.get(target.pathname);
    if (file) {
      response.writeHead(200, {
        ...staticHeaders,
        'Content-Type': media[extname(file)],
        'Content-Length': statSync(file).size,
        'Cache-Control': target.pathname.startsWith('/assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      });
      if (request.method === 'HEAD') response.end();
      else await pipeline(createReadStream(file), response);
    } else if (target.pathname === '/' || target.pathname === '/index.html') {
      response.writeHead(200, {
        ...staticHeaders,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      response.end(request.method === 'HEAD' ? undefined : html);
    } else response.writeHead(404, staticHeaders).end();
  }

  const handler = (request: IncomingMessage, response: ServerResponse) => {
    void respond(request, response).catch((error: Error) => {
      if (!response.headersSent)
        response.writeHead(500, { 'Content-Type': 'text/plain' }).end('Office server error');
      else response.destroy();
      console.error(JSON.stringify({ event: 'office_request_failed', type: error.name }));
    });
  };
  const options = { requestTimeout: 30_000, headersTimeout: 15_000 };
  return tls
    ? createTlsServer({ ...options, ...tls, minVersion: 'TLSv1.2' }, handler)
    : createServer(options, handler);
}
