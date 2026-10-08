import type { Portfolio } from '../../shared/domain';
import { RunoffChart, TypeChart } from './Charts';
import { SectionHead } from './ui';

export function PortfolioAnalytics({
  data,
}: {
  data: Pick<Portfolio, 'runoff' | 'byType' | 'activeMinor'>;
}) {
  return (
    <div className="dashboard-grid analytics-grid">
      <section className="panel">
        <SectionHead title="שחרור חשיפה צפוי" subtitle="8 רבעונים · ללא הנפקות חדשות והארכות" />
        <RunoffChart data={data.runoff} />
      </section>
      <section className="panel">
        <SectionHead title="פילוח לפי סוג ערבות" />
        <TypeChart data={data.byType} total={data.activeMinor} />
      </section>
    </div>
  );
}
