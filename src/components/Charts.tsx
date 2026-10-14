import { useQueryState } from '../lib/query-state';
import { useId } from 'react';
import { guaranteeTypes, type Portfolio } from '../../shared/domain';
import { money } from '../lib/format';
import { runoffScale, runoffLabels, type RunoffMode } from '../../shared/charts';
export function RunoffChart({ data }: { data: Portfolio['runoff'] }) {
  const gradientId = useId();
  const [mode, setMode] = useQueryState<RunoffMode>('chart.mode', 'principal', [
    'principal',
    'exposure',
  ]);
  const { max, identical } = runoffScale(data);
  const scale = Math.max(max, 1);
  const coords = data.map((d, i) => `${50 + i * 68},${125 - (d[mode] / scale) * 95}`);
  const path = coords.join(' ');
  return (
    <>
      <div className="chart-legend">
        <span>
          <i className="legend-dot" /> {runoffLabels[mode]}
        </span>
        <div className="segmented">
          <button
            type="button"
            aria-pressed={mode === 'principal'}
            className={mode === 'principal' ? 'selected' : ''}
            onClick={() => setMode('principal')}
          >
            קרן
          </button>
          <button
            type="button"
            aria-pressed={mode === 'exposure'}
            className={mode === 'exposure' ? 'selected' : ''}
            onClick={() => setMode('exposure')}
          >
            משוערך
          </button>
        </div>
      </div>
      <svg
        viewBox="0 0 580 166"
        className="runoff-chart"
        role="img"
        aria-label={`${runoffLabels[mode]} — שמונה רבעונים`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#69c6d4" stopOpacity=".24" />
            <stop offset="100%" stopColor="#69c6d4" stopOpacity=".01" />
          </linearGradient>
        </defs>
        {[30, 62, 94, 126].map((y) => (
          <line key={y} x1="40" y1={y} x2="540" y2={y} stroke="#e9eef0" strokeDasharray="3 5" />
        ))}
        <polygon points={`50,126 ${path} 526,126`} fill={`url(#${gradientId})`} />
        <polyline
          points={path}
          fill="none"
          stroke="#49afc2"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        {data.map((d, i) => (
          <g key={d.label}>
            <circle
              cx={50 + i * 68}
              cy={125 - (d[mode] / scale) * 95}
              r="4"
              fill="white"
              stroke="#49afc2"
              strokeWidth="2"
            >
              <title>
                {d.label}: {money(d[mode])}
              </title>
            </circle>
            <text x={50 + i * 68} y="151" textAnchor="middle" fill="#7e8c99" fontSize="10">
              {d.label}
            </text>
          </g>
        ))}
        <text x="40" y="16" fill="#7e8c99" fontSize="11">
          {money(max, true)}
        </text>
      </svg>
      {identical && (
        <p className="form-note" role="status">
          הקרן והסכום המשוערך זהים בנתונים הנוכחיים, ולכן שני המצבים מציגים אותה עקומה.
        </p>
      )}
    </>
  );
}
export function DonutChart({
  data,
  total,
  title,
  formatValue = money,
  totalLabel = 'סך הכול',
}: {
  data: { id: string; name: string; value: number }[];
  total: number;
  title: string;
  formatValue?: (v: number) => string;
  totalLabel?: string;
}) {
  const colors = ['#77c6d4', '#efb4c6', '#efdc91', '#a5b7e4', '#b4d1b9', '#bdafd7'];
  let offset = 0;
  return (
    <div className="type-chart">
      <div className="donut">
        <svg viewBox="0 0 140 140" role="img" aria-label={title}>
          <circle cx="70" cy="70" r="52" fill="none" stroke="#f0f4f5" strokeWidth="18" />
          {data.map((d, i) => {
            const length = total ? (d.value / total) * 326.72 : 0;
            const el = (
              <circle
                key={d.id}
                cx="70"
                cy="70"
                r="52"
                fill="none"
                stroke={colors[i % colors.length]}
                strokeWidth="18"
                strokeDasharray={`${Math.max(0, length - 4)} ${326.72 - Math.max(0, length - 4)}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 70 70)"
              />
            );
            offset += length;
            return el;
          })}
        </svg>
        <div>
          <strong>{formatValue(total)}</strong>
          <small>{totalLabel}</small>
        </div>
      </div>
      <div className="type-legend">
        {data.map((d, i) => (
          <div key={d.id}>
            <i style={{ background: colors[i % colors.length] }} />
            <span>{d.name}</span>
            <b>{total ? Math.round((d.value / total) * 100) : 0}%</b>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TypeChart({ data, total }: { data: Portfolio['byType']; total: number }) {
  return (
    <DonutChart
      data={data.map((d) => ({ id: d.type, name: guaranteeTypes[d.type], value: d.amount }))}
      total={total}
      title="פילוח ערבויות לפי סוג"
      totalLabel="סך הקרן בניצול"
      formatValue={(v) => money(v, true)}
    />
  );
}
