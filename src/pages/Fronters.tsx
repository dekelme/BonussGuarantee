import type { Bootstrap } from '../../shared/domain';
import { useApi } from '../lib/api';
import { Fronters } from './SystemRegisters';
import { Guarantees } from './Guarantees';
import { DonutChart } from '../components/Charts';
import { ErrorBox, Loading } from '../components/ui';
export function FrontersPage({
  bootstrap,
  revision,
  onChanged,
  onSelect,
}: {
  bootstrap: Bootstrap;
  revision: number;
  onChanged: () => void;
  onSelect: (id: string) => void;
}) {
  const stats = useApi<{ id: string; name: string; value: number }[]>(
    '/analytics/fronters',
    revision,
  );
  const data = stats.data ?? [],
    total = data.reduce((n, r) => n + r.value, 0);
  const direct = data.find((r) => r.id === 'bonuss')?.value ?? 0;
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>פרונטרים</h1>
          <p>גורמים מנפיקים, תנאי ההתקשרות וערבויות שהונפקו בפועל.</p>
        </div>
      </div>
      <ErrorBox message={stats.error} />
      {stats.loading ? (
        <Loading />
      ) : (
        <div className="dashboard-grid analytics-grid">
          <section className="panel">
            <h2>מספר ערבויות שהונפקו לפי פרונטר</h2>
            <DonutChart
              data={data.filter((r) => r.id !== 'bonuss')}
              total={total - direct}
              title="הנפקות לפי פרונטר"
              formatValue={String}
              totalLabel="ערבויות שהונפקו"
            />
          </section>
          <section className="panel">
            <h2>פרונטרים לעומת בונוס</h2>
            <DonutChart
              data={[
                { id: 'fronters', name: 'באמצעות פרונטר', value: total - direct },
                { id: 'bonuss', name: 'בונוס', value: direct },
              ]}
              total={total}
              title="פרונטרים לעומת בונוס"
              formatValue={String}
              totalLabel="כל ההנפקות"
            />
          </section>
        </div>
      )}
      <Fronters bootstrap={bootstrap} onChanged={onChanged} />
      <Guarantees
        bootstrap={bootstrap}
        revision={revision}
        onSelect={onSelect}
        onNew={() => {}}
        initialStatus=""
        queryPrefix="fronter.g"
        issuedOnly
        allowNew={false}
      />
    </>
  );
}
