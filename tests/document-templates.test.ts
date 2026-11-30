import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { fillAmendmentPdf } from '../server/amendment-wording-pdf';
import { fillTemplate } from '../server/document-templates';
import { minorFromInput } from '../shared/money';

const fields: Record<string, string> = {
  date: '11/10/2026',
  reference: 'BG-000001',
  guaranteeNumber: 'BG-000001',
  previousPrincipal: '1,200,000.35',
  newPrincipal: '12,345,678.91',
  contractNumber: '2026-1001',
  principal: '1,200,000',
  principalCurrency: '1,200,000 ILS',
  indexation: 'ללא הצמדה',
  baseIndex: 'לא חל',
  indexationFull: 'ללא הצמדה',
  startsOn: '11/10/2026',
  endsOn: '11/10/2027',
  period: '11/10/2026 – 11/10/2027 (366 ימים; בסיס 360)',
  annualRate: '1.5',
  fee: '18,300',
  documentFee: '2,160',
  feeTotal: '20,460',
  minFee: '500',
  companyName: 'חברת בדיקה בע״מ',
  companyRegistration: '123456789',
  companyFull: 'חברת בדיקה בע״מ · ח.פ 123456789',
  ownerName: 'חברת בדיקה בע״מ',
  ownerRegistration: '123456789',
  beneficiaryName: 'עיריית הבדיקה',
  beneficiaryAddress: 'רחוב הבדיקה 1',
  type: 'ביצוע',
  purpose: 'ביצוע עבודות שיפוץ לפי חוזה ההתקשרות',
  contractAmount: '5,000,000',
  contractAmountCurrency: '5,000,000 ILS',
  contractEndsOn: '11/10/2027',
  wording:
    'לבקשת חברת בדיקה בע״מ אנו ערבים בזה כלפיכם לסילוק כל סכום עד לסך של 1,200,000 שקלים חדשים.\nסכום הערבות אינו צמוד למדד.\nערבות זו תישאר בתוקף עד ליום 11/10/2027 ועד בכלל.\nנוסח הלקוח מובא כפי שנמסר, ללא תוספת משפטית.',
  existingChoice: '☐',
  attachedChoice: '☑',
  debtorName: 'עיריית הבדיקה',
  debtorAlias: 'המזמין',
  contractAmountWords: 'חמישה מיליון',
};
describe('Supplied document templates', () => {
  it.each(['fees', 'draft', 'request', 'assignment'] as const)(
    'fills %s and preserves every non-body package part',
    async (kind) => {
      const bytes = await fillTemplate(kind, fields);
      const generated = await JSZip.loadAsync(bytes),
        source = await JSZip.loadAsync(
          Buffer.from(
            JSON.parse(readFileSync('server/templates/' + kind + '.json', 'utf8')).base64,
            'base64',
          ),
        );
      expect(
        Object.keys(generated.files)
          .filter((p) => !generated.files[p].dir)
          .sort(),
      ).toEqual(
        Object.keys(source.files)
          .filter((p) => !source.files[p].dir)
          .sort(),
      );
      for (const path of Object.keys(source.files).filter(
        (p) => p !== 'word/document.xml' && !source.files[p].dir,
      )) {
        const hash = async (zip: JSZip) =>
          createHash('sha256')
            .update(await zip.file(path)!.async('uint8array'))
            .digest('hex');
        expect(await hash(generated), path).toBe(await hash(source));
      }
      const xml = await generated.file('word/document.xml')!.async('string');
      expect(xml).not.toContain('{{');
      expect(xml).not.toContain('אסיא חברה קבלנית');
      expect(xml).not.toContain('510787641');
      mkdirSync('tmp/templates/filled', { recursive: true });
      writeFileSync('tmp/templates/filled/' + kind + '.docx', bytes);
    },
  );
  it.each(['amendment-extension', 'amendment-amount', 'amendment-both'] as const)(
    'generates a single-page PDF with sample names and amounts for %s',
    async (kind) => {
      const { bytes } = await fillAmendmentPdf(kind, {
        ...fields,
        ownerName: 'חברת תשתיות וסלילה ארצית לפיתוח ואחזקת פרויקטים בע״מ (Bonuss A-12)',
        beneficiaryName: 'הרשות המקומית לפיתוח תשתיות ושירותים קהילתיים / מרכז הפיתוח ABC',
      });
      expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
      mkdirSync('tmp/templates/amendment-pdf', { recursive: true });
      writeFileSync(`tmp/templates/amendment-pdf/${kind}.pdf`, bytes);
    },
  );
  it('escapes customer text and leaves brace expressions in the customer wording unchanged', async () => {
    const zip = await JSZip.loadAsync(
      await fillTemplate('draft', { ...fields, wording: 'לקוח <בדיקה> $& {{fee}}' }),
    );
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('לקוח &lt;בדיקה&gt; $&amp; {{fee}}');
  });
  it('parses grouped monetary inputs exactly in agorot', () => {
    expect(minorFromInput('1,200,000.01')).toBe(120000001);
    expect(minorFromInput('0.29')).toBe(29);
    expect(() => minorFromInput('1.001')).toThrow();
  });
});
