import { ArrowUpLeft } from 'lucide-react';
import { guaranteeTypes, type Guarantee } from '../../shared/domain';
import { money, date, requestNumber } from '../lib/format';
import { Badge, Empty, Progress } from './ui';
export function GuaranteeTable({
  items,
  onSelect,
}: {
  items: Guarantee[];
  onSelect: (id: string) => void;
}) {
  if (!items.length) return <Empty text="לא נמצאו ערבויות התואמות לחיפוש" />;
  return (
    <div className="table-scroll">
      <table className="guarantee-table">
        <thead>
          <tr>
            <th>ערבות / חברה</th>
            <th>סוג ומוטב</th>
            <th>סכום הערבות</th>
            <th>סטטוס</th>
            <th className="progress-cell">התקדמות הטיפול</th>
            <th>בתוקף עד</th>
            <th>
              <span className="sr-only">פתיחה</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((g) => (
            <tr key={g.id}>
              <td>
                <button className="row-link" onClick={() => onSelect(g.id)}>
                  {g.number ?? `בקשה ${requestNumber(g.id)}`}
                  <span>{g.companyName}</span>
                </button>
              </td>
              <td>
                <strong>{guaranteeTypes[g.type]}</strong>
                <small>{g.beneficiaryName}</small>
              </td>
              <td>
                <strong className="numeric">{money(g.principalMinor)}</strong>
                <small>
                  {g.indexedMinor !== g.principalMinor
                    ? `משוערך ${money(g.indexedMinor)}`
                    : 'ללא הצמדה'}
                </small>
              </td>
              <td>
                <Badge status={g.status} />
                {!!g.paymentDeferred && <small className="payment-warning">טרם תועד תשלום</small>}
              </td>
              <td className="progress-cell">
                <Progress status={g.status} />
              </td>
              <td className="numeric">{date(g.endsOn)}</td>
              <td>
                <button
                  className="icon-button"
                  onClick={() => onSelect(g.id)}
                  aria-label={`פתיחת ${g.number ?? g.companyName}`}
                >
                  <ArrowUpLeft size={18} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
