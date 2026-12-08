import { SearchableSelect } from '../components/SearchableSelect';
import { ResourceReference } from '../components/ResourceReference';
import { ReceivedDocumentInput } from '../components/ReceivedDocumentInput';
import { emptyReceipt, type ReceiptDraft } from '../../shared/received-document';
import { useEffect, useState, type FormEvent } from 'react';
import { can, today, type Guarantee, type User, type DocumentLink } from '../../shared/domain';
import {
  templateKinds,
  legalDocumentData,
  type TemplateKind,
  type DocumentWorkflow,
} from '../../shared/document-workflow';
import { api, useApi } from '../lib/api';
import { Field, ErrorBox, Loading } from '../components/ui';
import { MoneyInput } from '../components/MoneyInput';
import { NumberInput } from '../components/NumberInput';
import { minorFromInput } from '../../shared/money';

export function DocumentWorkflowPanel({
  guarantee: g,
  user,
  documents,
  revision,
  onSaved,
  workflowTarget,
}: {
  guarantee: Guarantee;
  user: User;
  documents: DocumentLink[];
  revision: number;
  onSaved: () => void;
  workflowTarget?: { id: string };
}) {
  const {
    data: workflow,
    loading,
    error,
  } = useApi<DocumentWorkflow>('/guarantees/' + g.id + '/document-workflow', revision);
  const {
    data: facilityData,
    loading: facilityLoading,
    error: facilityError,
  } = useApi<{ collateral: { kind: string; active: number }[] }>(
    `/facilities/${encodeURIComponent(g.facilityId)}`,
    revision,
  );
  const [busy, setBusy] = useState(false),
    [failure, setFailure] = useState(''),
    [dirty, setDirty] = useState(false),
    [signatureKind, setSignatureKind] = useState<TemplateKind>();
  const [receivingWording, setReceivingWording] = useState(false);
  const [wordingReceipt, setWordingReceipt] = useState<ReceiptDraft>(emptyReceipt);
  const [applicationReceipt, setApplicationReceipt] = useState<ReceiptDraft>(emptyReceipt);
  const [linkApplication, setLinkApplication] = useState(false);
  const editable = can(user.role, 'write');
  const legalLocked = ['active', 'expired', 'claimed', 'returned'].includes(g.status);
  useEffect(() => {
    if (!editable || !workflowTarget || !workflow || loading) return;
    const kind = workflowTarget.id as TemplateKind;
    if (!Object.hasOwn(templateKinds, kind)) return;
    if (kind === 'draft' && !workflow.sourceIds.draft && !legalLocked) {
      setReceivingWording(true);
    } else if (
      kind === 'request'
        ? !workflow.signed.some((signature) => signature.kind === 'request')
        : workflow.sourceIds[kind]
    ) {
      setLinkApplication(false);
      setSignatureKind(kind);
    }
  }, [workflowTarget, editable, legalLocked, !!workflow, loading]);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setFailure('');
    try {
      await action();
      setDirty(false);
      onSaved();
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workflow) return;
    const form = new FormData(event.currentTarget);
    const nullableMoney = (key: string) =>
      String(form.get(key) || '').trim() ? minorFromInput(String(form.get(key))) : null;
    await run(() =>
      api('/guarantees/' + g.id + '/document-data', {
        version: workflow.version,
        requestVersion: g.version,
        reason: form.get('reason'),
        data: {
          agreementReference: form.get('agreementReference'),
          legacyMinimumFeeMinor: can(user.role, 'sensitive')
            ? nullableMoney('legacyMinimumFee')
            : workflow.data.legacyMinimumFeeMinor,
          purpose: form.get('purpose'),
          contractAmountMinor: nullableMoney('contractAmount'),
          contractCurrency: form.get('contractCurrency'),
          contractEndsOn: form.get('contractEndsOn') || null,
          wordingSource: form.get('wordingSource'),
          wording: form.get('wording'),
          wordingReference: form.get('wordingReference'),
          assignmentRequired:
            can(user.role, 'sensitive') && assignmentVisible
              ? form.get('assignmentRequired') === 'on'
              : workflow.data.assignmentRequired,
          assignmentReason: assignmentVisible
            ? form.get('assignmentReason')
            : workflow.data.assignmentReason,
          debtorName: assignmentVisible ? form.get('debtorName') : workflow.data.debtorName,
          debtorAlias: assignmentVisible ? form.get('debtorAlias') : workflow.data.debtorAlias,
          contractAmountWords: assignmentVisible
            ? form.get('contractAmountWords')
            : workflow.data.contractAmountWords,
          // Existing tracking-only values are preserved when the section is hidden.
          legacyNumber: workflow.data.legacyNumber,
          extensionDeadline: workflow.data.extensionDeadline,
          underwriterName: workflow.data.underwriterName,
          collateralAddress: workflow.data.collateralAddress,
          collateralValueMinor: workflow.data.collateralValueMinor,
          realizationBps: workflow.data.realizationBps,
          fronterCostBps:
            can(user.role, 'sensitive') && g.fronterId
              ? String(form.get('fronterCost') ?? '').trim()
                ? Math.round(Number(form.get('fronterCost')) * 100)
                : null
              : workflow.data.fronterCostBps,
          insuranceFlag: workflow.data.insuranceFlag,
          ...(legalLocked
            ? {
                ...legalDocumentData(workflow.data),
                assignmentReason: workflow.data.assignmentReason,
              }
            : {}),
        },
      }),
    );
  }
  async function generate(kind: TemplateKind) {
    if (!workflow) return;
    await run(() =>
      api('/guarantees/' + g.id + '/generate-document', {
        kind,
        version: g.version,
        profileVersion: workflow.version,
      }),
    );
  }
  async function sign(event: FormEvent<HTMLFormElement>, source?: DocumentLink) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    await run(async () => {
      await api(
        '/guarantees/' +
          g.id +
          (signatureKind === 'request' ? '/received-application' : '/customer-signature'),
        {
          ...(signatureKind === 'request' ? {} : { kind: signatureKind, sourceId: source?.id }),
          version: g.version,
          documentId: f.get('documentId'),
          signerName: f.get('signerName'),
          signedOn: f.get('signedOn'),
          verified: f.get('verified') === 'on',
          reason: f.get('reason'),
        },
      );
      setSignatureKind(undefined);
    });
  }
  async function saveReceipt(event: FormEvent<HTMLFormElement>, kind: 'application' | 'wording') {
    event.preventDefault();
    await run(async () => {
      await api(`/guarantees/${g.id}/received-${kind}`, {
        version: g.version,
        receipt: kind === 'application' ? applicationReceipt : wordingReceipt,
      });
      if (kind === 'application') {
        setSignatureKind(undefined);
        setApplicationReceipt(emptyReceipt());
      } else {
        setReceivingWording(false);
        setWordingReceipt(emptyReceipt());
      }
    });
  }
  if (loading) return <Loading />;
  if (error || !workflow) return <ErrorBox message={error || 'לא ניתן לטעון נתונים למסמכים'} />;
  const p = workflow.data;
  const assignmentVisible =
    p.assignmentRequired ||
    !!facilityData?.collateral.some(
      (item) => item.active === 1 && item.kind.trim() === 'המחאת זכות',
    );
  const sourceFor = (kind: TemplateKind) =>
    documents.find((d) => d.id === workflow.sourceIds[kind]);
  const source = signatureKind ? sourceFor(signatureKind) : undefined;
  const signedKinds = {
    request: 'טופס בקשה חתום',
    draft: 'אישור נוסח חתום',
    fees: 'נספח עמלות חתום',
    assignment: 'המחאת זכות חתומה',
  };
  const signedCopies = signatureKind
    ? documents.filter((d) => d.kind === signedKinds[signatureKind])
    : [];
  const directApplication =
    signatureKind === 'request' && (linkApplication || !signedCopies.length);
  return (
    <section className="document-workflow">
      <h3>מסמכי הלקוח</h3>
      <p className="form-note">
        הלקוח חותם מחוץ למערכת. את טופס הבקשה החתום מקבלים מהלקוח ומעלים או מקשרים; את יתר המסמכים
        ניתן להפיק מהתבניות, לקשר או להעלות ומתעדים בדיקת חתימה. שינוי בתנאים או בגרסת המסמך דורש
        אישור חדש.
      </p>
      {!workflow.required && (
        <p className="form-note">
          רשומה קודמת: דרישות החתימה החדשות אינן מוחלות בדיעבד על ההנפקה הקודמת.
        </p>
      )}
      <ErrorBox message={failure} />
      {editable && !legalLocked && (
        <>
          <button
            type="button"
            className="button secondary"
            disabled={busy || dirty}
            onClick={() => setReceivingWording(!receivingWording)}
          >
            {receivingWording ? 'סגירת קליטת הנוסח' : 'קליטת נוסח מאושר וחתום מהלקוח'}
          </button>
          {receivingWording && (
            <form
              data-workflow-target="draft"
              tabIndex={-1}
              onSubmit={(event) => saveReceipt(event, 'wording')}
            >
              <ReceivedDocumentInput
                title="נוסח הערבות שהלקוח אישר בחתימה"
                value={wordingReceipt}
                onChange={setWordingReceipt}
              />
              <p className="form-note">
                הקליטה מתעדת את אישור הלקוח. אישור עסקי/משפטי מתועד בלשונית נוסח והנפקה.
              </p>
              <button className="button primary" disabled={busy || dirty}>
                שמירת הנוסח ואימות החתימה
              </button>
            </form>
          )}
        </>
      )}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>מסמך</th>
              <th>מצב חתימה</th>
              <th>פעולות</th>
            </tr>
          </thead>
          <tbody>
            {(Object.entries(templateKinds) as [TemplateKind, string][]).map(([kind, label]) => {
              const latest = sourceFor(kind),
                signed = workflow.signed.find((s) => s.kind === kind && s.sourceId === latest?.id);
              const optional = kind === 'assignment' && !p.assignmentRequired;
              return (
                <tr key={kind} data-workflow-target={kind} tabIndex={-1}>
                  <td>
                    {label}
                    {optional && <small>לא נדרש בהסכמות הנוכחיות</small>}
                    {kind === 'fees' && !signed && <small>אפשר לתעד לאחר ההנפקה</small>}
                  </td>
                  <td>
                    {signed
                      ? 'נבדקה חתימת ' + signed.signerName + ' · ' + signed.signedOn
                      : optional
                        ? 'אופציונלי'
                        : 'ממתין לחתימה'}
                    {latest && (
                      <small>
                        <ResourceReference
                          reference={latest.url}
                          record={{ kind: 'document', id: latest.id }}
                        >
                          גרסה {latest.version} להורדה
                        </ResourceReference>
                      </small>
                    )}
                  </td>
                  <td>
                    <div className="button-group">
                      {editable && (
                        <>
                          {kind !== 'request' && (
                            <button
                              className="button secondary"
                              disabled={busy || dirty || optional}
                              onClick={() => generate(kind)}
                            >
                              הפקת Word
                            </button>
                          )}
                          {!optional && (kind === 'request' ? !signed : latest) && (
                            <button
                              className="button secondary"
                              disabled={busy || dirty}
                              onClick={() => {
                                setLinkApplication(false);
                                setSignatureKind(kind);
                              }}
                            >
                              {signed ? 'שינוי תיעוד חתימה' : 'תיעוד חתימה'}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {dirty && <p className="form-note">יש לשמור את השינויים לפני הפקת מסמך או תיעוד חתימה.</p>}
      {editable && directApplication && (
        <form
          className="record-form"
          data-workflow-target="request"
          tabIndex={-1}
          onSubmit={(event) => saveReceipt(event, 'application')}
        >
          <ReceivedDocumentInput
            title="תיעוד חתימה על טופס הבקשה"
            value={applicationReceipt}
            onChange={setApplicationReceipt}
          />
          <div className="button-group">
            <button className="button primary" disabled={busy || dirty}>
              שמירת בדיקת חתימה
            </button>
            {!!signedCopies.length && (
              <button
                type="button"
                className="button secondary"
                onClick={() => setLinkApplication(false)}
              >
                בחירה ממסמכים מקושרים
              </button>
            )}
            <button
              type="button"
              className="button secondary"
              onClick={() => setSignatureKind(undefined)}
            >
              ביטול
            </button>
          </div>
        </form>
      )}
      {editable &&
        signatureKind &&
        !directApplication &&
        (source || signatureKind === 'request') && (
          <form
            className="record-form"
            data-workflow-target={signatureKind}
            tabIndex={-1}
            onSubmit={(e) => sign(e, source)}
          >
            <h3>
              בדיקת עותק חתום — {templateKinds[signatureKind]}{' '}
              {source && signatureKind !== 'request' ? `· גרסה ${source.version}` : ''}
            </h3>
            {signatureKind === 'request' ? (
              <button
                type="button"
                className="button secondary"
                onClick={() => setLinkApplication(true)}
              >
                קישור או העלאה של טופס חתום
              </button>
            ) : (
              <p className="form-note">
                יש להעלות או לקשר קודם את העותק החתום ברשימת המסמכים למטה.
              </p>
            )}
            <div className="form-grid">
              <Field label="עותק חתום">
                <SearchableSelect label="עותק חתום" name="documentId" required defaultValue="">
                  <option value="">בחירת מסמך</option>
                  {signedCopies.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} · גרסה {d.version}
                    </option>
                  ))}
                </SearchableSelect>
              </Field>
              <Field label="שם החותם">
                <input name="signerName" required maxLength={200} />
              </Field>
              <Field label="תאריך חתימה">
                <input name="signedOn" type="date" required max={today()} defaultValue={today()} />
              </Field>
              <Field label="תיעוד הבדיקה">
                <textarea name="reason" required minLength={3} maxLength={2000} />
              </Field>
            </div>
            <label className="check-line">
              <input type="checkbox" name="verified" required />
              בדקתי שהעותק נחתם בידי הלקוח ותואם לגרסה ולתנאים הנוכחיים
            </label>
            <div className="button-group">
              <button className="button primary" disabled={busy}>
                שמירת בדיקת חתימה
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() => setSignatureKind(undefined)}
              >
                ביטול
              </button>
            </div>
          </form>
        )}
      <details>
        <summary>נתונים למילוי התבניות ולגיליון המעקב</summary>
        <form
          className="record-form"
          key={workflow.version}
          onSubmit={save}
          onChange={() => setDirty(true)}
        >
          <fieldset disabled={!editable || busy}>
            {legalLocked && (
              <p className="form-note">
                תנאי המסמכים נעולים לאחר הנפקה; שינוי תנאי הערבות מתבצע בתהליך שינוי הערבות. ניתן
                לעדכן את נתוני המעקב למטה.
              </p>
            )}
            <fieldset disabled={legalLocked}>
              <div className="form-grid">
                <Field label="מספר הסכם / חוזה למסמכים">
                  <input
                    name="agreementReference"
                    defaultValue={p.agreementReference}
                    placeholder={g.contractNumber || ''}
                    maxLength={300}
                  />
                </Field>
                {g.pricing.minFeeMinor === undefined && !g.pricing.minimumApplied ? (
                  <Field label="עמלת מינימום לפי ההסכם לתמחור הישן">
                    <MoneyInput
                      name="legacyMinimumFee"
                      disabled={!can(user.role, 'sensitive')}
                      defaultValue={
                        p.legacyMinimumFeeMinor === null ? undefined : p.legacyMinimumFeeMinor / 100
                      }
                    />
                  </Field>
                ) : (
                  <input
                    type="hidden"
                    name="legacyMinimumFee"
                    value={p.legacyMinimumFeeMinor === null ? '' : p.legacyMinimumFeeMinor / 100}
                  />
                )}
                <Field label="מטרת הערבות / ביצוע לפי החוזה">
                  <textarea name="purpose" defaultValue={p.purpose} maxLength={3000} rows={2} />
                </Field>
                <Field label="סכום החוזה">
                  <MoneyInput
                    name="contractAmount"
                    defaultValue={
                      p.contractAmountMinor === null ? undefined : p.contractAmountMinor / 100
                    }
                  />
                </Field>
                <Field label="מטבע החוזה">
                  <SearchableSelect
                    label="מטבע החוזה"
                    name="contractCurrency"
                    defaultValue={p.contractCurrency}
                  >
                    <option>ILS</option>
                    <option>USD</option>
                    <option>EUR</option>
                  </SearchableSelect>
                </Field>
                <Field label="תוקף החוזה">
                  <input type="date" name="contractEndsOn" defaultValue={p.contractEndsOn ?? ''} />
                </Field>
                <Field label="בחירת נוסח בטופס הבקשה">
                  <SearchableSelect
                    label="בחירת נוסח בטופס הבקשה"
                    name="wordingSource"
                    defaultValue={p.wordingSource}
                  >
                    <option value="attached">נוסח מצורף מהלקוח</option>
                    <option value="existing">נוסח קיים אצלנו</option>
                  </SearchableSelect>
                </Field>
                <Field label="מספר / סימוכין להצגה בטיוטה">
                  <input
                    name="wordingReference"
                    defaultValue={p.wordingReference}
                    maxLength={300}
                  />
                </Field>
              </div>
              <Field label="נוסח הערבות שהתקבל מהלקוח">
                <textarea
                  name="wording"
                  defaultValue={p.wording}
                  maxLength={24000}
                  rows={9}
                  placeholder="הדבקת הנוסח המקורי מהלקוח, לאחר בדיקה מול קובץ המקור"
                />
              </Field>
              <p className="form-note">
                הטיוטה שומרת את הטקסט שהוזן, ללא שינוי משפטי אוטומטי. אפשר לקשר או להעלות גם את קובץ
                המקור מסוג Word או PDF. נספח העמלות משתמש בתמחור השמור, והסכומים בו מוצגים לפני מע״מ
                לפי התבנית.
              </p>
              {assignmentVisible ? (
                <>
                  <label className="check-line">
                    <input
                      type="checkbox"
                      name="assignmentRequired"
                      defaultChecked={p.assignmentRequired}
                      disabled={!can(user.role, 'sensitive')}
                    />
                    נדרשת המחאת זכות לפי ההסכמות עם הלקוח
                  </label>
                  <div className="form-grid">
                    <Field label="תיעוד ההסכמה לגבי המחאת זכות">
                      <textarea
                        name="assignmentReason"
                        defaultValue={p.assignmentReason}
                        maxLength={2000}
                        rows={2}
                      />
                    </Field>
                    <Field label="החייב בהמחאת הזכות">
                      <input name="debtorName" defaultValue={p.debtorName} maxLength={300} />
                    </Field>
                    <Field label="כינוי החייב בחוזה">
                      <input name="debtorAlias" defaultValue={p.debtorAlias} maxLength={300} />
                    </Field>
                    <Field label="סכום החוזה במילים לצורך ההמחאה">
                      <input
                        name="contractAmountWords"
                        defaultValue={p.contractAmountWords}
                        maxLength={300}
                      />
                    </Field>
                  </div>
                </>
              ) : (
                <p className="form-note">
                  {facilityLoading
                    ? 'בודקים את בטוחות המסגרת…'
                    : facilityError
                      ? 'לא ניתן לבדוק את בטוחות המסגרת. יש לנסות שוב לפני קביעת הצורך בהמחאת זכות.'
                      : 'פרטי המחאת זכות זמינים כאשר קיימת במסגרת בטוחה מסוג ״המחאת זכות״.'}
                </p>
              )}
            </fieldset>
            {g.fronterId && (
              <Field
                label="עמלת פרונטר שנתית לערבות זו (%)"
                hint="השארת השדה ריק משתמשת בתעריף ברירת המחדל של הפרונטר."
              >
                <NumberInput
                  name="fronterCost"
                  min={0}
                  max={100}
                  step={0.01}
                  readOnly={!can(user.role, 'sensitive')}
                  defaultValue={p.fronterCostBps === null ? '' : p.fronterCostBps / 100}
                />
              </Field>
            )}
            {editable && (
              <>
                <Field label="נימוק לעדכון">
                  <textarea name="reason" required minLength={3} maxLength={2000} rows={2} />
                </Field>
                <button className="button primary" disabled={busy}>
                  שמירת נתוני מסמכים ומעקב
                </button>
              </>
            )}
          </fieldset>
        </form>
      </details>
    </section>
  );
}
