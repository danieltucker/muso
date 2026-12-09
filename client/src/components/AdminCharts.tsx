import type { ReactNode } from 'react';

/** Hand-rolled SVG charts for the admin overview — no chart dependencies. */

export interface ChartPoint {
  label: string;
  value: number;
}

const W = 700;
const H = 170;
const TOP = 10;

function ChartFrame({
  title,
  peak,
  data,
  children,
}: {
  title: string;
  peak: number;
  data: ChartPoint[];
  children: ReactNode;
}) {
  return (
    <figure className="chart">
      <figcaption className="chart-head">
        <span>{title}</span>
        <span className="chart-peak">peak {peak}</span>
      </figcaption>
      <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} className="chart-gridline" x1="0" x2={W} y1={H - f * (H - TOP)} y2={H - f * (H - TOP)} />
        ))}
        {children}
      </svg>
      <div className="chart-labels" aria-hidden="true">
        {data.map((d) => (
          <span key={d.label}>{d.label}</span>
        ))}
      </div>
    </figure>
  );
}

/** Vertical bars — one per day; hover a bar for its exact value. */
export function BarsChart({ title, data }: { title: string; data: ChartPoint[] }) {
  const peak = Math.max(1, ...data.map((d) => d.value));
  const slot = W / Math.max(1, data.length);
  return (
    <ChartFrame title={title} peak={peak} data={data}>
      {data.map((d, i) => {
        // A zero value stays invisible; anything else gets a visible stub.
        const h = d.value > 0 ? Math.max(3, (d.value / peak) * (H - TOP)) : 0;
        return (
          <rect
            key={d.label}
            className="chart-bar"
            x={i * slot + slot * 0.2}
            y={H - h}
            width={slot * 0.6}
            height={h}
            rx="2"
          >
            <title>{`${d.label}: ${d.value}`}</title>
          </rect>
        );
      })}
    </ChartFrame>
  );
}

/** Line + filled area — for series like daily active users. */
export function AreaChart({ title, data }: { title: string; data: ChartPoint[] }) {
  const peak = Math.max(1, ...data.map((d) => d.value));
  const slot = W / Math.max(1, data.length);
  const pts = data.map((d, i) => ({
    x: (i + 0.5) * slot,
    y: H - (d.value / peak) * (H - TOP),
  }));
  const line = pts.map((p) => `${p.x},${p.y}`).join(' ');
  const area = `0,${H} ${line} ${W},${H}`;
  return (
    <ChartFrame title={title} peak={peak} data={data}>
      <polygon className="chart-area" points={area} />
      <polyline className="chart-line" points={line} />
      {pts.map((p, i) => (
        <circle key={data[i].label} className="chart-dot" cx={p.x} cy={p.y} r="3.5">
          <title>{`${data[i].label}: ${data[i].value}`}</title>
        </circle>
      ))}
    </ChartFrame>
  );
}