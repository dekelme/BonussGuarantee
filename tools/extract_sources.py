from pathlib import Path
from docx import Document
from pypdf import PdfReader

out = Path('docs/source-extracts')
out.mkdir(parents=True, exist_ok=True)
root = Path('C:/Users/dekel/Downloads')
for name, target in [('איפיון מערכת ערבויות.docx', 'specification'), ('סעיף 33 נוהל אבטחת מידע 2025.docx', 'security')]:
    doc = Document(root / name)
    lines = [p.text for p in doc.paragraphs if p.text.strip()]
    for table in doc.tables:
        lines.extend(' | '.join(c.text for c in row.cells) for row in table.rows)
    (out / f'{target}.txt').write_text('\n'.join(lines), encoding='utf-8')
pdf = PdfReader(root / 'נוהל רישוי שירותים פיננסיים מוסדרים.pdf')
(out / 'licensing.txt').write_text('\n'.join(f'\nPAGE {i+1}\n{p.extract_text()}' for i,p in enumerate(pdf.pages)), encoding='utf-8')
print(f'Extracted two Word documents and {len(pdf.pages)} PDF pages')
