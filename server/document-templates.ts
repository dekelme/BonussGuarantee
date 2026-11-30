import JSZip from 'jszip';
import { Buffer } from 'node:buffer';
import { DOCX_MIME, type TemplateKind } from '../shared/document-workflow';
import fees from './templates/fees.json';
import draft from './templates/draft.json';
import request from './templates/request.json';
import assignment from './templates/assignment.json';
const templates = { fees, draft, request, assignment };
export const templateHash = (kind: TemplateKind) => templates[kind].sourceSha256;
export const xmlEscape = (text: string) =>
  text
    .replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
    )
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** Edits only template slots. Headers, images, tables, watermarks and legal text remain intact. */
export async function fillTemplate(kind: TemplateKind, fields: Record<string, string>) {
  const zip = await JSZip.loadAsync(Buffer.from(templates[kind].base64, 'base64'));
  const part = zip.file('word/document.xml');
  if (!part) throw new Error('תבנית מסמך לא תקינה');
  let xml = await part.async('string');
  // A separate settlement line keeps the amount including VAT apart from the
  // supplied template's cumulative pre-VAT total and its "plus VAT" suffix.
  if (kind === 'fees' && fields.reconciliationNote) {
    const marker = xml.indexOf('{{feeTotal}}');
    const end = marker < 0 ? -1 : xml.indexOf('</w:p>', marker) + 6;
    if (end < 6) throw new Error('חסר שדה סיכום עמלות בתבנית');
    const note =
      '<w:p><w:pPr><w:bidi/><w:jc w:val="right"/><w:spacing w:before="0" w:after="0" w:line="180" w:lineRule="exact"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:rtl/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:t>' +
      xmlEscape(fields.reconciliationNote) +
      '</w:t></w:r></w:p>';
    xml = xml.slice(0, end) + note + xml.slice(end);
  }
  xml = xml.replace(/\{\{([A-Za-z]+)\}\}/g, (_match, key: string) => {
    if (!(key in fields)) throw new Error('שדה תבנית חסר: ' + key);
    return key === 'wording' ? '{{wording}}' : xmlEscape(fields[key]);
  });
  if (kind === 'draft') {
    // Replace the body placeholder paragraph with source-styled paragraphs, allowing natural pagination.
    const marker = xml.indexOf('{{wording}}');
    const start = xml.lastIndexOf('<w:p ', marker);
    const end = xml.indexOf('</w:p>', marker) + 6;
    if (marker < 0 || start < 0 || end < 6) throw new Error('חסר שדה נוסח בתבנית');
    const p = xml.slice(start, end);
    const body = (fields.wording ?? '')
      .split(/\r?\n/)
      .map((line) => p.replace('{{wording}}', () => xmlEscape(line)))
      .join('');
    xml = xml.slice(0, start) + body + xml.slice(end);
  }
  zip.file('word/document.xml', xml);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
export async function validateDocument(base64: string, mime: string) {
  const bytes = Buffer.from(base64, 'base64');
  if (mime === 'application/pdf') {
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('תוכן הקובץ אינו PDF');
  } else if (mime === DOCX_MIME) {
    const zip = await JSZip.loadAsync(bytes);
    if (!zip.file('word/document.xml') || zip.file('word/vbaProject.bin'))
      throw new Error('יש להעלות DOCX תקין ללא מאקרו');
  } else throw new Error('ניתן להעלות PDF או DOCX בלבד');
  return bytes;
}
