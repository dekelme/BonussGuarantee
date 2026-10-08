import type { Portfolio } from '../../shared/domain';
import { money, date } from '../lib/format';
import { SectionHead } from '../components/ui';
import { GuaranteeTable } from '../components/GuaranteeTable';
import { PortfolioAnalytics } from '../components/PortfolioAnalytics';
export function Dashboard({
  data,
  onSelect,
  onNavigate,
}: {
  data: Portfolio;
  onSelect: (id: string) => void;
  onNavigate: (page: string) => void;
}) {
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>סקירת תיק</h1>
          <p>נכון ל־{date(data.asOf)}</p>
        </div>
      </div>
      <dl className="portfolio-ledger">
        {[
          ['קרן בניצול', money(data.activeMinor)],
          ['בתהליך', money(data.reservedMinor)],
          ['קפסיטי פנוי', money(data.availableMinor)],
          ['חשיפה משוערכת', money(data.exposureMinor)],
          ['מח״מ משוקלל', `${data.durationYears.toFixed(2)} שנים`],
          ['ערבויות פעילות', String(data.activeCount)],
          ['מסגרות פעילות', String(data.activeFacilityCount)],
          ['סכום מסגרות פעילות', money(data.totalFacilitiesMinor)],
          ['בקשות בתהליך', String(data.pipelineCount)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <section className="panel">
        <SectionHead
          title="ערבויות אחרונות"
          action="לכל הערבויות"
          onAction={() => onNavigate('guarantees')}
        />
        <GuaranteeTable items={data.recent} onSelect={onSelect} />
      </section>
      <PortfolioAnalytics data={data} />
    </>
  );
}
