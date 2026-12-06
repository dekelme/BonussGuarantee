import { SearchableSelect } from '../components/SearchableSelect';
import { useState, type FormEvent } from 'react';
import {
  amendmentStatuses,
  amendmentWordingTemplate,
  amendmentWordingTemplates,
  earlyReturnPricing,
  isTermExtension,
  type Amendment,
} from '../../shared/amendments';
import { can, canReviewRecord, today, type Guarantee, type User } from '../../shared/domain';
import { minorFromInput } from '../../shared/money';
import { api, useApi } from '../lib/api';
import { useQueryState } from '../lib/query-state';
import { money, date } from '../lib/format';
import { Field, ErrorBox, Loading } from '../components/ui';
import { MoneyInput } from '../components/MoneyInput';
import { DocumentsPanel } from './DocumentsPanel';

const terminal = ['applied', 'rejected', 'cancelled'];
export function AmendmentsPanel({
  guarantee: g,
  user,
  revision,
  onSaved,
}: {
  guarantee: Guarantee;
  user: User;
  revision: number;
  onSaved: () => void;
}) {
  const list = useApi<Amendment[]>('/guarantees/' + g.id + '/amendments', revision);
  const [selectedId, setSelectedId] = useQueryState('guarantee.change', list.data?.[0]?.id ?? '');
  const record = useApi<Amendment>(selectedId ? '/amendments/' + selectedId : null, revision);
  const [creating, setCreating] = useState(false),
    [kind, setKind] = useState('extension'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [returnOn, setReturnOn] = useState(today),
    [paid, setPaid] = useState<number>(),
    [leaveCredit, setLeaveCredit] = useState(false),
    [action, setAction] = useState('');
  const a = record.data?.requestId === g.id ? record.data : null,
    editable = can(user.role, 'write');
  const wordingTemplate = a && !a.proposed.wording ? amendmentWordingTemplate(a) : null;
  const canGenerateDraft =
    a?.kind === 'amend' &&
    ['draft', 'approval'].includes(a.status) &&
    can(user.role, 'documents') &&
    Boolean(wordingTemplate || a.proposed.wording);
  const own = a && (a.createdBy === user.id || can(user.role, 'sensitive'));
  const manager = a && can(user.role, 'sensitive') && canReviewRecord(user, a.createdBy);
  const pending = list.data?.some((x) => !terminal.includes(x.status));
  const returnPricing =
    a?.kind === 'earlyReturn' ? earlyReturnPricing(a.before, returnOn || today()) : null;
  const extensionDiscount =
    a && isTermExtension(a.before, a.proposed)
      ? (a.approvedPricing ?? a.suggestedPricing).extensionDiscount
      : undefined;
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      setAction('');
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await run(async () => {
      const result = await api<{ id: string }>('/guarantees/' + g.id + '/amendments', {
        version: g.version,
        kind: kind === 'earlyReturn' ? kind : 'amend',
        principalMinor: ['earlyReturn', 'extension'].includes(kind)
          ? g.principalMinor
          : minorFromInput(String(f.get('amount'))),
        endsOn: ['earlyReturn', 'amount'].includes(kind) ? g.endsOn : f.get('endsOn'),
        releaseOn: ['earlyReturn', 'amount'].includes(kind) ? g.releaseOn : f.get('releaseOn'),
        wording: f.get('wording') ?? '',
        reason: f.get('reason'),
      });
      setSelectedId(result.id);
      setCreating(false);
    });
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!a) return;
    const f = new FormData(e.currentTarget);
    await run(() =>
      api('/amendments/' + a.id + '/actions', {
        action,
        version: a.version,
        reason: f.get('reason'),
        reference: f.get('reference') ?? '',
        verified: f.get('verified') === 'on',
        liabilityEnded: f.get('liabilityEnded') === 'on',
        physicalReturned: f.get('physicalReturned') === 'on',
        physicalReturnedOn: f.get('physicalReturnedOn') || undefined,
        physicalReturnReference: f.get('physicalReturnReference') ?? '',
        returnOn: f.get('returnOn') || undefined,
        settlementKind: f.get('settlementKind') || undefined,
        ...(action === 'approve'
          ? {
              paidBeforeMinor: minorFromInput(String(f.get('paidBefore'))),
              ...(a.kind === 'amend'
                ? {
                    feeMinor: minorFromInput(String(f.get('fee'))),
                    additionalDocumentFeeMinor: minorFromInput(String(f.get('documentFee'))),
                    minimumFeeMinor: minorFromInput(String(f.get('minimumFee'))),
                    minimumDocumentFeeMinor: minorFromInput(String(f.get('minimumDocumentFee'))),
                  }
                : {}),
            }
          : {}),
      }),
    );
  }
  async function generate(kind: 'draft' | 'fees') {
    if (a)
      await run(() =>
        api('/amendments/' + a.id + '/generate-document', { version: a.version, kind }),
      );
  }
  if (list.loading) return <Loading />;
  return (
    <section>
      <h3>שינויים והחזרה מוקדמת</h3>
      <p className="form-note">
        הערבות המקורית נשארת בתוקף עד השלמת בקשת השינוי. בקשה להגדלה משריינת רק את תוספת הקרן. ביטול
        הבקשה משחרר את השריון בלי לשנות את הערבות.
      </p>
      <ErrorBox message={error || list.error || record.error} />
      {editable && !pending && ['active', 'expired'].includes(g.status) && !g.releasedAt && (
        <button className="button primary" onClick={() => setCreating(!creating)}>
          {creating ? 'סגירת הטופס' : 'בקשת שינוי / החזרה מוקדמת'}
        </button>
      )}
      {creating && (
        <form className="record-form" onSubmit={create}>
          <div className="form-grid">
            <Field label="סוג בקשה">
              <SearchableSelect
                label="סוג בקשה"
                value={kind}
                onValueChange={(selection) => setKind(selection)}
              >
                <option value="extension">הארכת תוקף</option>
                <option value="amount">שינוי סכום</option>
                <option value="both">שינוי תוקף וסכום</option>
                <option value="earlyReturn">החזרה מוקדמת וביטול חבות</option>
              </SearchableSelect>
            </Field>
            {['amount', 'both'].includes(kind) && (
              <Field label="קרן הערבות לאחר השינוי">
                <MoneyInput name="amount" required defaultValue={g.principalMinor / 100} />
              </Field>
            )}
            {['extension', 'both'].includes(kind) && (
              <>
                <Field label="תוקף לאחר השינוי">
                  <input name="endsOn" type="date" required min={today()} defaultValue={g.endsOn} />
                </Field>
                <Field label="שחרור צפוי לאחר השינוי">
                  <input name="releaseOn" type="date" required defaultValue={g.releaseOn} />
                </Field>
              </>
            )}
          </div>
          {kind !== 'earlyReturn' && (
            <details>
              <summary>הזנת נוסח חיצוני (אופציונלי)</summary>
              <Field label="נוסח השינוי שהתקבל">
                <textarea name="wording" rows={5} maxLength={24000} />
              </Field>
              <p className="form-note">
                השאירו ריק להפקה מתבנית בונוס כשהיא מתאימה לבקשה. אפשר גם לצרף טיוטה קיימת לאחר
                השמירה.
              </p>
            </details>
          )}
          {kind === 'earlyReturn' && (
            <p className="form-note">
              להחזרה מוקדמת נדרש מכתב ביטול מהמוטב או תיעוד החזרה פיזית. מנהל יאמת את סיום החבות.
            </p>
          )}
          <Field label="סיבת הבקשה">
            <textarea name="reason" minLength={3} maxLength={2000} required rows={2} />
          </Field>
          <button className="button primary" disabled={busy}>
            שמירת טיוטת בקשה
          </button>
        </form>
      )}
      {list.data?.length ? (
        <div className="amendment-list" aria-label="בקשות שינוי וגרסאות">
          {list.data.map((x) => (
            <button
              key={x.id}
              className={'button secondary ' + (selectedId === x.id ? 'active' : '')}
              onClick={() => {
                setSelectedId(x.id);
                setAction('');
                setCreating(false);
              }}
            >
              {x.kind === 'amend' ? 'שינוי' : 'החזרה'} · {date(x.createdAt.slice(0, 10))} ·{' '}
              {amendmentStatuses[x.status]}
            </button>
          ))}
        </div>
      ) : (
        <p className="form-note">לא נפתחו בקשות שינוי.</p>
      )}
      {selectedId && record.loading ? (
        <Loading />
      ) : (
        a && (
          <>
            <h3>
              {a.kind === 'amend' ? 'בקשת הארכה / שינוי' : 'בקשת החזרה מוקדמת'} ·{' '}
              {amendmentStatuses[a.status]}
            </h3>
            <p className="form-note">
              נפתחה בידי {a.creatorName} · {date(a.createdAt.slice(0, 10))} · {a.id.slice(0, 8)} ·
              גרסת מקור {a.baseVersion}
            </p>
            {g.version !== a.baseVersion && !terminal.includes(a.status) && (
              <ErrorBox message="הערבות השתנתה מאז פתיחת הבקשה. יש לבטל את הבקשה ולפתוח בקשה עדכנית." />
            )}
            <div
              className="table-scroll"
              role="region"
              aria-label="השוואת התנאים לפני ואחרי השינוי"
              tabIndex={0}
            >
              <table className="amendment-comparison">
                <thead>
                  <tr>
                    <th>נתון</th>
                    <th>ערבות מקור</th>
                    <th>לאחר השלמה</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>קרן</td>
                    <td>{money(a.before.principalMinor)}</td>
                    <td>{money(a.proposed.principalMinor)}</td>
                  </tr>
                  <tr>
                    <td>תוקף</td>
                    <td>{date(a.before.endsOn)}</td>
                    <td>
                      {a.kind === 'earlyReturn'
                        ? 'סיום החבות לפי מסמך הביטול'
                        : date(a.proposed.endsOn)}
                    </td>
                  </tr>
                  <tr>
                    <td>חיוב מצטבר כולל מע״מ</td>
                    <td>{money(a.before.pricing.totalMinor)}</td>
                    <td>{a.approvedPricing ? money(a.approvedPricing.totalMinor) : 'טרם אושר'}</td>
                  </tr>
                  {!!extensionDiscount?.guaranteeBps && (
                    <tr>
                      <td>הנחה בעמלת הערבות להארכה</td>
                      <td>{extensionDiscount.guaranteeBps / 100}%</td>
                      <td>{money(extensionDiscount.guaranteeDiscountMinor)} לפני מע״מ</td>
                    </tr>
                  )}
                  {!!extensionDiscount?.documentBps && (
                    <tr>
                      <td>הנחה בעמלת עריכת המסמכים להארכה</td>
                      <td>{extensionDiscount.documentBps / 100}%</td>
                      <td>{money(extensionDiscount.documentDiscountMinor)} לפני מע״מ</td>
                    </tr>
                  )}
                  {a.paidBeforeMinor !== null && (
                    <tr>
                      <td>סכום ששולם ונבדק</td>
                      <td colSpan={2}>{money(a.paidBeforeMinor)}</td>
                    </tr>
                  )}
                  {a.deltaMinor !== null && (
                    <tr>
                      <td>
                        {a.deltaMinor < 0
                          ? 'החזר ללקוח'
                          : a.deltaMinor > 0
                            ? 'השלמה לגבייה'
                            : 'ללא הפרש לתשלום'}
                      </td>
                      <td colSpan={2}>{money(Math.abs(a.deltaMinor))}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <p>{a.proposed.reason}</p>
            {a.kind === 'amend' && a.proposed.wording && (
              <details>
                <summary>נוסח חיצוני שנשמר בבקשה</summary>
                <p className="amendment-wording">{a.proposed.wording}</p>
              </details>
            )}
            {a.approvalReference && (
              <p className="form-note">
                אישור: {a.approvalReference} · {a.approvalReason}
              </p>
            )}
            {a.settlementReference && (
              <p className="form-note">
                {a.settlementKind === 'credit' ? 'יתרת זכות ללקוח' : 'אסמכתת התחשבנות'} ·{' '}
                {a.settlementReference}
              </p>
            )}
            {a.physicalReturnedOn && (
              <p className="form-note">
                החזרה פיזית אומתה: {date(a.physicalReturnedOn)} · {a.physicalReturnReference}
              </p>
            )}
            {a.beneficiaryCancellationDocumentId && (
              <p className="form-note">מכתב ביטול נשמר בבקשה.</p>
            )}
            {a.returnOn && <p className="form-note">מועד סיום החבות: {date(a.returnOn)}</p>}
            {a.kind === 'amend' && (
              <p className="info-box">
                להגשה לאישור מצרפים טופס בקשת שינוי חתום. להשלמת ההנפקה מצרפים נספח עמלות שינוי חתום
                ומסמך שינוי סופי.
                {!wordingTemplate && !a.proposed.wording && a.status === 'draft' && (
                  <> אם נדרשת טיוטת נוסח, צרפו את הטיוטה שקיבלתם מהמנפיק.</>
                )}
              </p>
            )}
            {a.kind === 'amend' && a.approvedPricing && can(user.role, 'documents') && (
              <a
                className="button primary"
                href={`/api/amendments/${encodeURIComponent(a.id)}/payment-notice`}
                target="_blank"
                rel="noreferrer"
              >
                תדפיס נספח עמלות לשינוי
              </a>
            )}
            {editable && !terminal.includes(a.status) && (
              <div className="button-group amendment-actions">
                {canGenerateDraft && (
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => generate('draft')}
                  >
                    {wordingTemplate
                      ? `הפקת טיוטת ${amendmentWordingTemplates[wordingTemplate]} (PDF)`
                      : 'הפקת טיוטה מנוסח חיצוני'}
                  </button>
                )}
                {a.kind === 'amend' && a.approvedPricing && (
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => generate('fees')}
                  >
                    הפקת נספח עמלות לשינוי
                  </button>
                )}
                {a.status === 'draft' && own && (
                  <button className="button primary" onClick={() => setAction('submit')}>
                    הגשה לאישור
                  </button>
                )}
                {a.status === 'approval' && manager && (
                  <>
                    <button
                      className="button primary"
                      onClick={() => {
                        setReturnOn(today());
                        setPaid(a.before.pricing.totalMinor);
                        setAction('approve');
                      }}
                    >
                      בדיקה ואישור מנהל
                    </button>
                    <button className="button secondary" onClick={() => setAction('reject')}>
                      דחיית הבקשה
                    </button>
                  </>
                )}
                {a.status === 'payment' && (
                  <button
                    className="button primary"
                    onClick={() => {
                      setLeaveCredit(false);
                      setAction('settle');
                    }}
                  >
                    {(a.deltaMinor ?? 0) < 0 ? 'הסדרת יתרה להחזר' : 'תיעוד גבייה שבוצעה'}
                  </button>
                )}
                {a.status === 'ready' && (
                  <button className="button primary" onClick={() => setAction('apply')}>
                    {a.kind === 'amend' ? 'רישום השלמת השינוי' : 'השלמת ביטול ושחרור קפסיטי'}
                  </button>
                )}
                {a.status === 'ready' && a.settlementReference && can(user.role, 'sensitive') && (
                  <button className="button secondary" onClick={() => setAction('reverse')}>
                    {a.settlementKind === 'credit'
                      ? 'ביטול בחירה ביתרת זכות'
                      : 'תיעוד השבת כסף לפני ביטול'}
                  </button>
                )}
                {own && !a.settlementReference && (
                  <button className="button secondary" onClick={() => setAction('cancel')}>
                    ביטול בקשת השינוי
                  </button>
                )}
              </div>
            )}
            {action && (
              <form className="record-form" onSubmit={save} key={a.id + action}>
                {action === 'approve' && (
                  <>
                    {extensionDiscount ? (
                      <p className="form-note">
                        הזינו את סכומי העמלות לפני הנחה. המערכת תחשב את ההנחות שנשמרו בבקשה על החיוב
                        של ההארכה ותציג את הסכום לאחר הנחה ומע״מ. החיוב המצטבר המוצע הוא{' '}
                        {money(a.suggestedPricing.totalMinor)} כולל מע״מ.
                      </p>
                    ) : (
                      a.kind === 'amend' && (
                        <p className="form-note">
                          תחשיב השוואה של כל תקופת הערבות לפי תנאי התמחור המקוריים:{' '}
                          {money(a.suggestedPricing.totalMinor)} כולל מע״מ. זהו אומדן בלבד; חישוב
                          ממועד השינוי וזכאות להחזר דורשים את תנאי ההסכם. המנהל מאשר את החיוב המצטבר
                          הסופי והסכום ששולם בפועל.
                        </p>
                      )
                    )}
                    <div className="form-grid">
                      {a.kind === 'earlyReturn' && (
                        <Field label="מועד סיום החבות">
                          <input
                            name="returnOn"
                            type="date"
                            required
                            max={today()}
                            value={returnOn}
                            onChange={(e) => setReturnOn(e.target.value)}
                          />
                        </Field>
                      )}
                      {a.kind === 'amend' && (
                        <>
                          <Field
                            label={
                              extensionDiscount
                                ? 'עמלת ערבות מצטברת לפני הנחה ומע״מ'
                                : 'עמלת ערבות מצטברת מאושרת לפני מע״מ'
                            }
                          >
                            <MoneyInput
                              name="fee"
                              required
                              defaultValue={
                                (a.suggestedPricing.feeMinor +
                                  (extensionDiscount?.guaranteeDiscountMinor ?? 0)) /
                                100
                              }
                            />
                          </Field>
                          <Field
                            label={
                              extensionDiscount
                                ? 'עמלת מסמכים נוספת לפני הנחה ומע״מ'
                                : 'עמלת מסמכים נוספת לשינוי לפני מע״מ'
                            }
                          >
                            <MoneyInput
                              name="documentFee"
                              required
                              defaultValue={(extensionDiscount?.documentBaseMinor ?? 0) / 100}
                            />
                          </Field>
                        </>
                      )}
                      {a.kind === 'amend' && (
                        <Field label="מינימום לעריכת מסמכים לפי ההסכם">
                          <MoneyInput
                            name="minimumDocumentFee"
                            required
                            defaultValue={
                              extensionDiscount
                                ? (a.suggestedPricing.minDocumentFeeMinor ?? 0) / 100
                                : a.before.pricing.minDocumentFeeMinor === undefined
                                  ? undefined
                                  : a.before.pricing.minDocumentFeeMinor / 100
                            }
                          />
                        </Field>
                      )}
                      {a.kind === 'amend' && (
                        <Field label="עמלת מינימום מאושרת לפי ההסכם">
                          <MoneyInput
                            name="minimumFee"
                            required
                            defaultValue={
                              a.before.pricing.minFeeMinor !== undefined
                                ? a.before.pricing.minFeeMinor / 100
                                : a.before.pricing.minimumApplied
                                  ? a.before.pricing.feeMinor / 100
                                  : undefined
                            }
                          />
                        </Field>
                      )}
                      <Field label="סך ששולם בפועל כולל מע״מ, לאחר החזרים קודמים">
                        <MoneyInput
                          name="paidBefore"
                          required
                          defaultValue={a.before.pricing.totalMinor / 100}
                          onValueChange={(value) => setPaid(Math.round(value * 100))}
                        />
                      </Field>
                    </div>
                    {returnPricing && (
                      <dl className="portfolio-ledger">
                        <div>
                          <dt>עמלה לתקופה שנוצלה, לפני מע״מ</dt>
                          <dd>{money(returnPricing.feeMinor)}</dd>
                        </div>
                        <div>
                          <dt>חיוב כולל מע״מ</dt>
                          <dd>{money(returnPricing.totalMinor)}</dd>
                        </div>
                        <div>
                          <dt>החזר צפוי</dt>
                          <dd>
                            {money(
                              Math.max(
                                0,
                                (paid ?? a.before.pricing.totalMinor) - returnPricing.totalMinor,
                              ),
                            )}
                          </dd>
                        </div>
                      </dl>
                    )}
                    <p className="form-note">
                      עמלת המסמכים המקורית נשארת בחיוב המצטבר לפי התבנית שאינה מאפשרת את השבתה.
                      ההפרש יחושב אוטומטית מהחיוב שאושר פחות הסכום ששולם ונבדק.
                    </p>
                    {a.kind === 'earlyReturn' && (
                      <label className="check-line">
                        <input type="checkbox" name="liabilityEnded" required />
                        אימתתי את אסמכתת ההחזרה ואישרתי שהחבות הסתיימה
                      </label>
                    )}
                  </>
                )}
                {action === 'approve' && a.kind === 'earlyReturn' && (
                  <RefundEvidenceFields amendment={a} required={false} />
                )}
                {action === 'apply' && (
                  <p className="form-note">
                    נדרש{' '}
                    {a.kind === 'amend'
                      ? 'נספח עמלות שינוי חתום ומסמך שינוי סופי מהמנפיק'
                      : 'אימות אסמכתת ההחזרה שאישר המנהל'}
                    . לאחר השלמה הנתונים והקפסיטי יתעדכנו יחד. המערכת מתעדת מסמך שהונפק מחוץ לה.
                  </p>
                )}
                {action === 'settle' && (a.deltaMinor ?? 0) < 0 && can(user.role, 'sensitive') && (
                  <Field label="אופן הסדרת ההחזר">
                    <SearchableSelect
                      label="אופן הסדרת ההחזר"
                      name="settlementKind"
                      value={leaveCredit ? 'credit' : 'cash'}
                      onValueChange={(selection) => setLeaveCredit(selection === 'credit')}
                    >
                      <option value="cash">החזר שבוצע</option>
                      <option value="credit">השארה ביתרת זכות ללקוח</option>
                    </SearchableSelect>
                  </Field>
                )}
                {action === 'reverse' && a.settlementKind !== 'credit' && (
                  <p className="form-note">
                    יש להשיב בפועל את סכום ההתחשבנות: {money(Math.abs(a.deltaMinor ?? 0))}. פעולה זו
                    מתעדת השבה שכבר בוצעה, ושומרת את ההתחשבנות והאסמכתאות הקודמות ביומן הביקורת.
                  </p>
                )}
                {['approve', 'settle', 'reverse', 'verifyRefund', 'apply'].includes(action) && (
                  <>
                    <Field label="אסמכתה">
                      <input name="reference" required maxLength={300} />
                    </Field>
                    <label className="check-line">
                      <input type="checkbox" name="verified" required />
                      {action === 'approve'
                        ? 'בדקתי את האסמכתאות, תנאי ההסכם והסכום ששולם בפועל'
                        : action === 'reverse'
                          ? a.settlementKind === 'credit'
                            ? 'אימתתי שיש לבטל את הבחירה ביתרת זכות'
                            : 'אימתתי שסכום ההתחשבנות הושב במלואו בפועל'
                          : action === 'settle'
                            ? leaveCredit
                              ? 'אימתתי שההפרש המאושר יישאר ביתרת זכות ללקוח'
                              : 'אימתתי שהגבייה / ההחזר בוצעו בפועל ותואמים להפרש המאושר'
                            : 'בדקתי שהמסמך הסופי והחתימות תואמים לבקשה המאושרת'}
                    </label>
                  </>
                )}
                <Field label="תיעוד / נימוק">
                  <textarea name="reason" rows={2} required minLength={3} maxLength={2000} />
                </Field>
                <div className="button-group">
                  <button className="button primary" disabled={busy}>
                    שמירת הפעולה
                  </button>
                  <button type="button" className="button secondary" onClick={() => setAction('')}>
                    סגירה
                  </button>
                </div>
              </form>
            )}
            <h4>מסמכים לבקשה הזאת</h4>
            <p className="form-note">
              {a.kind === 'earlyReturn'
                ? 'אפשר לצרף מכתב ביטול מהמוטב. אם הערבות הפיזית הוחזרה, מזינים את האסמכתה בעת אישור המנהל.'
                : 'טופס בקשת שינוי חתום נדרש להגשה. להשלמה יש לצרף נספח עמלות חתום ושינוי סופי.'}
            </p>
            <DocumentsPanel
              entityId={a.id}
              entityType="amendment"
              documents={a.documents}
              editable={editable && !terminal.includes(a.status)}
              onSaved={onSaved}
            />
          </>
        )
      )}
    </section>
  );
}

function RefundEvidenceFields({
  amendment: a,
  required,
}: {
  amendment: Amendment;
  required: boolean;
}) {
  return (
    <>
      <p className="form-note">
        {a.kind === 'earlyReturn'
          ? 'צרפו מכתב ביטול מהמוטב, או מלאו את פרטי ההחזרה הפיזית כאן.'
          : 'להחזר על שינוי יש לצרף מכתב ביטול מהמוטב ולתעד החזרה פיזית.'}
      </p>
      <label className="check-line">
        <input type="checkbox" name="physicalReturned" required={required} />
        אימתתי שהערבות הפיזית הוחזרה
      </label>
      <div className="form-grid">
        <Field label="מועד החזרת הערבות הפיזית">
          <input
            name="physicalReturnedOn"
            type="date"
            max={today()}
            required={required}
            defaultValue={a.physicalReturnedOn ?? ''}
          />
        </Field>
        <Field label="אסמכתת החזרה פיזית">
          <input
            name="physicalReturnReference"
            maxLength={300}
            required={required}
            defaultValue={a.physicalReturnReference ?? ''}
          />
        </Field>
      </div>
    </>
  );
}
