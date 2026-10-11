import { CreditConversionReport } from '../features/CreditConversionReport';
import { HistoryPanel } from '../features/HistoryPanel';
import { type Bootstrap, type Portfolio } from '../../shared/domain';
import { date, money } from '../lib/format';
import { SectionHead } from '../components/ui';
import { FacilityRegister } from '../components/FacilityRegister';
import { PortfolioAnalytics } from '../components/PortfolioAnalytics';
export function Audit({ revision }: { revision: number }) {
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>יומן ביקורת</h1>
          <p>כל הפעולות העסקיות · חיפוש ודפדוף בהיסטוריה המלאה.</p>
        </div>
      </div>
      <section className="panel">
        <HistoryPanel revision={revision} />
      </section>
    </>
  );
}
export function Reports({
  data,
  bootstrap,
  revision,
}: {
  data: Portfolio;
  bootstrap: Bootstrap;
  revision: number;
}) {
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">מנתונים להחלטות</div>
          <h1>דוחות ותובנות</h1>
          <p>תמונת החשיפה והניצול ליום {date(data.asOf)} · כל הסכומים בש״ח.</p>
        </div>
      </div>
      <div className="facility-summary">
        <div>
          <span>מח״מ משוקלל לפי קרן</span>
          <strong>
            {data.durationYears.toFixed(2)} <small>שנים</small>
          </strong>
        </div>
        <div>
          <span>חשיפה משוערכת</span>
          <strong>{money(data.exposureMinor, true)}</strong>
        </div>
        <div>
          <span>ניצול מחויב</span>
          <strong>{money(data.activeMinor + data.reservedMinor, true)}</strong>
        </div>
      </div>
      <PortfolioAnalytics data={data} />
      <CreditConversionReport user={bootstrap.user} revision={revision} />
      <section className="panel">
        <SectionHead title="ניצולי קווים" />
        <FacilityRegister user={bootstrap.user} revision={revision} />
      </section>
    </>
  );
}
