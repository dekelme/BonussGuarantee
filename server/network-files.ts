import { Hono } from 'hono';
import { isNetworkPath } from '../shared/domain';
import { networkFileKinds, type NetworkFileKind } from '../shared/network-files';
import type { AppContext } from './http';

export const networkFiles = new Hono<AppContext>();
const referenceQueries: Record<NetworkFileKind, string> = {
  document: 'SELECT url AS path FROM documents WHERE id=?',
  collateral: 'SELECT url AS path FROM facility_collateral WHERE id=?',
  approval: 'SELECT url AS path FROM facility_approvals WHERE id=?',
  agent: 'SELECT agreementUrl AS path FROM agents WHERE id=?',
  referral:
    "SELECT json_extract(termsJson,'$.agreementUrl') AS path FROM agent_referrals WHERE id=?",
};

networkFiles.get('/network-files/:kind/:id', async (c) => {
  const kind = networkFileKinds.find((value) => value === c.req.param('kind'));
  const open = c.env.OFFICE_NETWORK_FILE;
  if (!open || !kind) return c.text('פתיחת מסמכי רשת אינה זמינה', 404);

  // These references have the same authenticated read access as the link on their record.
  const reference = await c.env.DB.prepare(referenceQueries[kind])
    .bind(c.req.param('id'))
    .first<{ path: string | null }>();
  if (!reference?.path || !isNetworkPath(reference.path))
    return c.text('לא מקושר מסמך רשת לרשומה זו', 404);

  const file = await open(reference.path, c.req.raw.method === 'HEAD');
  return file
    ? c.newResponse(file.body, file)
    : c.text('לא ניתן לפתוח את הקובץ. יש לבדוק שהנתיב עדיין קיים ונגיש בתיקיית המסמכים.', 404);
});
