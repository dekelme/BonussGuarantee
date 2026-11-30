"""Compile supplied Word sources into private Word and amendment PDF templates.

Run with the bundled Python runtime. Originals stay outside the repository unchanged.
The artifact contract in docs/DOCUMENT_TEMPLATES.md records the permitted slots.
"""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from lxml import etree as ET
import base64, hashlib, json, re, sys, copy
from openpyxl import load_workbook

SOURCE = Path(sys.argv[1]) if len(sys.argv)>1 else Path('C:/Users/dekel/Downloads')
DEST = Path('server/templates')
DEST.mkdir(parents=True, exist_ok=True)
W='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
ns={'w':W}
specs={'fees':'נספח עמלות.docx','draft':'נוסח ערבות - טיוטה.docx','assignment':'המחאת זכות.docx','request':'טופס בקשה להוצאה כתב ערבות.docx'}
amendment_specs = {
    'amendment-extension': ('נוסח הארכת ערבות קיימת.docx', 3),
    'amendment-amount': ('נוסח שינוי סכום ערבות קיימת.docx', 2),
    'amendment-both': ('נוסח שינוי סכום ותוקף ערבות קיימת.docx', 2),
}
specs.update({kind: filename for kind, (filename, _) in amendment_specs.items()})
selected = sys.argv[2:] or list(specs)
inventory={}
for kind in selected:
    filename = specs[kind]
    original=SOURCE/filename
    with ZipFile(original) as z:
        xml=z.read('word/document.xml')
        root=ET.fromstring(xml)
        paragraphs=root.findall('.//w:p',ns)
        def paragraph_text(index):
            return ''.join(n.text or '' for n in paragraphs[index].findall('.//w:t', ns))
        def replace(index,pattern,value):
            p=paragraphs[index]
            nodes=p.findall('.//w:t',ns)
            text=''.join(n.text or '' for n in nodes)
            match=re.search(pattern,text)
            if not match: raise ValueError(f'{kind} paragraph {index}: missing {pattern!r}')
            start,end=match.span(); offset=0; done=False
            for n in nodes:
                t=n.text or ''; a,b=offset,offset+len(t); offset=b
                if b<=start or a>=end:continue
                n.text=t[:max(0,start-a)]+(value if not done else '')+t[max(0,end-a):]
                n.set('{http://www.w3.org/XML/1998/namespace}space','preserve')
                done=True
            # Keep the original field structure, replacing DATE with a static QUOTE value.
            if 'date' in value or 'startsOn' in value:
                instructions=p.findall('.//w:instrText',ns)
                for i,f in enumerate(instructions):
                    f.text=(' QUOTE "'+value+'" ') if i==0 else ''
        def slot(index,key,pattern=r'_{4,}'):
            replace(index,pattern,'{{'+key+'}}')
        if kind=='fees':
            slot(0,'date',r'08/10/2026');slot(2,'contractNumber');slot(2,'reference');slot(4,'principal')
            slot(5,'indexation',r'ללא / מדד _+');slot(5,'baseIndex')
            slot(8,'startsOn',r'08/10/2026');slot(9,'endsOn');slot(12,'period');slot(14,'annualRate');slot(15,'fee')
            slot(16,'documentFee');slot(17,'feeTotal');slot(18,'minFee')
        elif kind=='draft':
            slot(0,'date');slot(3,'beneficiaryName');slot(6,'reference',r'XXX')
            p=paragraphs[7]
            props=p.find('w:pPr',ns)
            if props is None: props=ET.Element('{'+W+'}pPr');p.insert(0,props)
            align=props.find('w:jc',ns)
            if align is None: align=ET.SubElement(props,'{'+W+'}jc')
            align.set('{'+W+'}val','right')
            r=ET.SubElement(p,'{'+W+'}r');t=ET.SubElement(r,'{'+W+'}t');t.text='{{wording}}'
            # Reuse the source body paragraph rhythm while making room for the customer's text.
            for p in paragraphs[8:34]:p.getparent().remove(p)
        elif kind=='request':
            for i,key in [(0,'date'),(2,'ownerName'),(3,'ownerRegistration'),(9,'beneficiaryName'),(11,'beneficiaryAddress'),(13,'principalCurrency'),(15,'indexationFull'),(17,'companyFull'),(19,'type'),(21,'endsOn'),(23,'purpose'),(25,'contractAmountCurrency'),(27,'contractEndsOn')]:slot(i,key)
            # Replace the original empty radio symbols with explicit Unicode checked/unchecked choices.
            for p in [paragraphs[29],paragraphs[30]]:
                for symbol in p.findall('.//w:sym',ns):symbol.getparent().remove(symbol)
                for numbering in p.findall('w:pPr/w:numPr',ns):numbering.getparent().remove(numbering)
            replace(29,r'נא להוציא','{{existingChoice}} נא להוציא');replace(30,r'נא להוציא','{{attachedChoice}} נא להוציא')
        elif kind in amendment_specs:
            _, recipient = amendment_specs[kind]
            body = recipient + 3
            slot(0, 'date')
            slot(recipient, 'beneficiaryName', r'\{שם המוטב\}')
            slot(recipient + 1, 'guaranteeNumber')
            slot(body, 'guaranteeNumber')
            # The registered name already includes its legal suffix where applicable.
            slot(body, 'ownerName', r'_{4,}(?: בע"מ)?')
            slot(body, 'ownerRegistration')
            if kind != 'amendment-extension':
                slot(body, 'previousPrincipal')
                slot(body, 'newPrincipal')
            if kind != 'amendment-amount':
                slot(body, 'endsOn')
            closing = [paragraph_text(i) for i in range(body + 2, len(paragraphs))
                       if paragraph_text(i).strip()]
            if len(closing) != 4:
                raise ValueError(f'{kind}: unexpected signature block')
            pdf_template = {
                'sourceSha256': hashlib.sha256(original.read_bytes()).hexdigest(),
                'date': paragraph_text(0),
                'salutation': paragraph_text(recipient - 1),
                'recipient': paragraph_text(recipient),
                'heading': paragraph_text(recipient + 1),
                'body': paragraph_text(body),
                'conditions': paragraph_text(body + 1),
                'closing': closing,
            }
            (DEST / (kind + '.json')).write_text(
                json.dumps(pdf_template, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
            inventory[kind] = {'sourceName': filename, 'sourceSha256': pdf_template['sourceSha256']}
            continue
        else:
            slot(0,'date')
            for key in ['companyName','companyRegistration','debtorName','debtorAlias','contractNumber','purpose','contractAmount','contractAmountWords']:slot(5,key)
            replace(5,r'\{\{companyName\}\} בע"מ','{{companyName}}')
            replace(14,r'אסיא חברה קבלנית בע"מ ח\.פ 510787641','{{companyName}} ח.פ {{companyRegistration}}')
            slot(26,'debtorName');slot(30,'debtorName')
        compiled=DEST/(kind+'.docx')
        with ZipFile(compiled,'w',ZIP_DEFLATED) as target:
            for entry in z.infolist():
                target.writestr(copy.copy(entry),z.read(entry.filename) if entry.filename!='word/document.xml' else ET.tostring(root,xml_declaration=True,encoding='UTF-8',standalone=True))
        inventory[kind]={'sourceName':filename,'sourceSha256':hashlib.sha256(original.read_bytes()).hexdigest(),'compiledSha256':hashlib.sha256(compiled.read_bytes()).hexdigest(),'preservedParts':{p:hashlib.sha256(z.read(p)).hexdigest() for p in z.namelist() if p!='word/document.xml'}}
        (DEST/(kind+'.json')).write_text(json.dumps({'base64':base64.b64encode(compiled.read_bytes()).decode(),'sourceSha256':inventory[kind]['sourceSha256']},separators=(',',':')),encoding='utf8')
Path('tmp').mkdir(exist_ok=True)
Path('tmp/template-preservation.json').write_text(json.dumps(inventory,ensure_ascii=False,indent=2),encoding='utf8')
print(f'Compiled {len(inventory)} templates from the supplied sources')
if not sys.argv[2:]:
    book=load_workbook(SOURCE/'טמפלט ניהול ערבויות קיים.xlsx',data_only=True)
    tracking={'headers':[c.value for c in book.worksheets[0][1]],'aux':[[c.value for c in row] for row in book.worksheets[1]],'sha256':hashlib.sha256((SOURCE/'טמפלט ניהול ערבויות קיים.xlsx').read_bytes()).hexdigest()}
    Path('shared/tracking-template.json').write_text(json.dumps(tracking,ensure_ascii=False,indent=2),encoding='utf8')
