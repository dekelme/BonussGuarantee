import { Buffer } from 'node:buffer';
import fontkit from '@pdf-lib/fontkit';
import createBidi from 'bidi-js';
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  endMarkedContent,
  type PDFFont,
} from 'pdf-lib';
import type { AmendmentWordingTemplate } from '../shared/amendments';
import extension from './templates/amendment-extension.json';
import amount from './templates/amendment-amount.json';
import both from './templates/amendment-both.json';
import fonts from './templates/amendment-fonts.json';
import { deny } from './http';

const templates = {
  'amendment-extension': extension,
  'amendment-amount': amount,
  'amendment-both': both,
};
const bidi = createBidi();
const pageWidth = 612;
const pageHeight = 792;
const left = 90;
const right = 511;
const textSize = 11;
const lineHeight = 20;
const letters = new Intl.Segmenter('he', { granularity: 'grapheme' });

function visualText(logical: string) {
  // Keep vowel marks attached to their Hebrew letters when the line is reordered.
  const runs = [...letters.segment(logical)].map(({ segment }) => segment);
  const baseCharacters = runs.map((run) => run[0]).join('');
  const levels = bidi.getEmbeddingLevels(baseCharacters, 'rtl');
  const visual = bidi.getReorderedString(baseCharacters, levels);
  if (baseCharacters === logical) return visual;
  return bidi
    .getReorderedIndices(baseCharacters, levels)
    .map((i, position) => visual[position] + runs[i].slice(1))
    .join('');
}

function wrap(text: string, font: PDFFont) {
  const fits = (s: string) => font.widthOfTextAtSize(s, textSize) <= right - left;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/u)) {
    if (line && !fits(`${line} ${word}`)) {
      lines.push(line);
      line = '';
    }
    if (fits(word)) {
      line = line ? `${line} ${word}` : word;
    } else {
      for (const { segment } of letters.segment(word)) {
        if (!fits(line + segment)) {
          lines.push(line);
          line = '';
        }
        line += segment;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function fillAmendmentPdf(
  kind: AmendmentWordingTemplate,
  fields: Record<string, string>,
) {
  const template = templates[kind];
  const fill = (text: string) =>
    text.replace(/\{\{([A-Za-z]+)\}\}/g, (_match, key: string) => {
      if (!(key in fields)) throw new Error('שדה תבנית חסר: ' + key);
      return fields[key]
        .replace(/\s+/gu, ' ')
        .replace(/[\p{Cc}\p{Bidi_Control}]/gu, '')
        .trim();
    });

  const pdf = await PDFDocument.create();
  // We arrange RTL and LTR runs before painting. Fontkit must preserve that visual order.
  pdf.registerFontkit({
    create(bytes) {
      const font = fontkit.create(bytes);
      const layout = font.layout.bind(font) as (
        ...args: unknown[]
      ) => ReturnType<typeof font.layout>;
      font.layout = (text, features) => layout(text, features, undefined, undefined, 'ltr');
      return font;
    },
  });
  const [regular, bold] = await Promise.all([
    pdf.embedFont(Buffer.from(fonts.regular, 'base64'), { subset: true }),
    pdf.embedFont(Buffer.from(fonts.bold, 'base64'), { subset: true }),
  ]);
  const supported = new Map([
    [regular, new Set(regular.getCharacterSet())],
    [bold, new Set(bold.getCharacterSet())],
  ]);
  const title = fill(template.heading);
  pdf.setTitle(title);
  pdf.setLanguage('he-IL');
  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - 83;

  function block(text: string, font = regular, align: 'left' | 'right' | 'center' = 'right') {
    const coverage = supported.get(font)!;
    if ([...text].some((char) => !/\s/u.test(char) && !coverage.has(char.codePointAt(0)!)))
      deny('פרטי הערבות כוללים תו שאינו נתמך בתבנית PDF. ניתן לצרף מסמך מהמנפיק.', 422);
    for (const line of wrap(text, font)) {
      if (y < 72) {
        page = pdf.addPage([pageWidth, pageHeight]);
        y = pageHeight - 75;
      }
      const visual = visualText(line);
      const width = font.widthOfTextAtSize(visual, textSize);
      const x =
        align === 'left' ? left : align === 'center' ? (left + right - width) / 2 : right - width;
      page.pushOperators(
        PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
          PDFName.of('Span'),
          `<< /ActualText ${PDFHexString.fromText(line)} >>`,
        ]),
      );
      page.drawText(visual, { x, y, size: textSize, font });
      page.pushOperators(endMarkedContent());
      y -= lineHeight;
    }
  }

  block(fill(template.date), regular, 'left');
  y -= kind === 'amendment-extension' ? 20 : 6;
  block(template.salutation, bold);
  y -= 5;
  block(fill(template.recipient));
  y -= 5;
  block(title, bold, 'center');
  y -= 30;
  block(fill(template.body));
  y -= 10;
  block(template.conditions);

  const closingBaseline = {
    'amendment-extension': 276,
    'amendment-amount': 271,
    'amendment-both': 282,
  }[kind];
  y = Math.min(y - 36, closingBaseline);
  if (y < 142) {
    page = pdf.addPage([pageWidth, pageHeight]);
    y = pageHeight - 75;
  }
  const [greeting, issuer, ...identification] = template.closing;
  block(greeting, regular, 'center');
  y -= 7;
  block(issuer, bold, 'center');
  y += 6;
  for (const detail of identification) {
    block(detail, regular, 'center');
    y += 6;
  }
  return { bytes: await pdf.save(), sourceSha256: template.sourceSha256 };
}
