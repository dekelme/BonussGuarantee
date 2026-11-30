import { SearchableSelect } from './SearchableSelect';
import { useQueryState } from '../lib/query-state';
import { useId } from 'react';
import { guaranteeTypes, type Portfolio } from '../../shared/domain';
import { money } from '../lib/format';
import { runoffScale, runoffPoints, runoffLabels, type RunoffMode } from '../../shared/charts';
export function RunoffChart({ data }: { data: Portfolio['runoff'] }) {
  const gradientId = useId();
  const [mode, setMode] = useQueryState<RunoffMode>('chart.mode', 'principal', [
    'principal',
    'exposure',
  ]);
  const [quarter, setQuarter] = useQueryState('chart.quarter', 0);
  const { max, identical } = runoffScale(data);
  const points = runoffPoints(data, mode);
  const path = points.map(({ x, y }) => `${x},${y}`).join(' ');
  const otherMode = mode === 'principal' ? 'exposure' : 'principal';
  const reference = runoffPoints(data, otherMode)
    .map(({ x, y }) => `${x},${y}`)
    .join(' ');
  const color = mode === 'principal' ? '#329eb4' : '#c77593';
  const selectedIndex = Math.max(0, Math.min(data.length - 1, Math.trunc(quarter)));
  const selected = data[selectedIndex];
  return (
    <>
      <div className="chart-legend">
        <span>
          <i className="legend-dot" style={{ background: color }} /> {runoffLabels[mode]}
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
      {selected && (
        <div className="runoff-summary" aria-live="polite">
          <label>
            רבעון{' '}
            <SearchableSelect
              label="רבעון בגרף החשיפה"
              value={selectedIndex}
              onValueChange={(selection) => setQuarter(Number(selection))}
            >
              {data.map((d, i) => (
                <option value={i} key={d.label}>
                  {d.label}
                </option>
              ))}
            </SearchableSelect>
          </label>
          <span>
            {mode === 'principal' ? 'קרן' : 'משוערך'}: <strong>{money(selected[mode])}</strong>
          </span>
          <span>
            הפרש הצמדה: <strong>{money(selected.exposure - selected.principal)}</strong>
          </span>
        </div>
      )}
      {identical && (
        <p className="runoff-equality" role="status">
          אין הפרש הצמדה בנתונים הנוכחיים — הקרן והמשוערך זהים, ולכן הקווים חופפים.
        </p>
      )}
      <svg
        viewBox="0 0 580 166"
        className="runoff-chart"
        role="group"
        aria-label={`${runoffLabels[mode]} — שמונה רבעונים`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity=".24" />
            <stop offset="100%" stopColor={color} stopOpacity=".01" />
          </linearGradient>
        </defs>
        {[30, 62, 94, 126].map((y) => (
          <line key={y} x1="40" y1={y} x2="540" y2={y} stroke="#e9eef0" strokeDasharray="3 5" />
        ))}
        <polygon points={`50,126 ${path} 526,126`} fill={`url(#${gradientId})`} />
        {!identical && (
          <polyline
            points={reference}
            fill="none"
            stroke="#a8b5bd"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          >
            <title>{runoffLabels[otherMode]} — קו השוואה</title>
          </polyline>
        )}
        <polyline
          points={path}
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        {data.map((d, i) => (
          <g
            key={d.label}
            role="button"
            tabIndex={0}
            aria-label={`${d.label}: קרן ${money(d.principal)}, משוערך ${money(d.exposure)}`}
            aria-pressed={selectedIndex === i}
            onClick={() => setQuarter(i)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setQuarter(i);
              }
            }}
            className="runoff-point"
          >
            <rect x={points[i].x - 30} y="20" width="60" height="140" fill="transparent" />
            <circle
              cx={points[i].x}
              cy={points[i].y}
              r={selectedIndex === i ? 5 : 4}
              fill="white"
              stroke={color}
              strokeWidth="2"
            >
              <title>
                {d.label}: {money(d[mode])}
              </title>
            </circle>
            <text x={50 + i * 68} y="151" textAnchor="middle" fill="#6b7b88" fontSize="13">
              {d.label}
            </text>
          </g>
        ))}
        <text x="40" y="16" fill="#6b7b88" fontSize="12">
          {money(max, true)}
        </text>
      </svg>
      <p className="runoff-note">
        לחצו על נקודה לפירוט הרבעון. השערוך לפי המדדים השמורים, ללא הנחת עליית מדד עתידית.
      </p>
    </>
  );
}
export function DonutChart({
  data,
  total,
  title,
  valueType = 'money',
  totalLabel = 'סך הכול',
}: {
  data: { id: string; name: string; value: number }[];
  total: number;
  title: string;
  valueType?: 'money' | 'count';
  totalLabel?: string;
}) {
  const colors = ['#77c6d4', '#efb4c6', '#efdc91', '#a5b7e4', '#b4d1b9', '#bdafd7'];
  const fullTotal = valueType === 'count' ? total.toLocaleString('he-IL') : money(total);
  const displayTotal =
    valueType === 'count'
      ? new Intl.NumberFormat('he-IL', { notation: 'compact', maximumFractionDigits: 1 }).format(
          total,
        )
      : money(total, true);
  let offset = 0;
  return (
    <div className="type-chart">
      <div className="donut-figure">
        <div className="donut" title={totalLabel + ': ' + fullTotal}>
          <svg
            viewBox="0 0 140 140"
            role="img"
            aria-label={title + ' · ' + totalLabel + ': ' + fullTotal}
          >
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
          <div className="donut-total" aria-hidden="true">
            <strong dir="ltr">{displayTotal}</strong>
            <small>{totalLabel}</small>
          </div>
        </div>
        {fullTotal !== displayTotal && (
          <span className="donut-exact" dir="ltr" aria-hidden="true">
            {fullTotal}
          </span>
        )}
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
    />
  );
}
