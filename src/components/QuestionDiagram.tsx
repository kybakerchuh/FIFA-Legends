import React from 'react';
import { DiagramSpec } from '../types/game';

interface QuestionDiagramProps {
  spec: DiagramSpec;
}

export const QuestionDiagram: React.FC<QuestionDiagramProps> = ({ spec }) => {
  if (spec.kind === 'boxplot') {
    const W = 440;
    const H = 135;
    const padL = 36;
    const padR = 24;
    const span = spec.axisMax - spec.axisMin;
    const toX = (val: number) => padL + ((val - spec.axisMin) / span) * (W - padL - padR);
    const ticks: number[] = [];
    for (let t = spec.axisMin; t <= spec.axisMax; t += spec.step) {
      ticks.push(t);
    }

    const xMin = toX(spec.min);
    const xQ1 = toX(spec.q1);
    const xMed = toX(spec.median);
    const xQ3 = toX(spec.q3);
    const xMax = toX(spec.max);

    return (
      <div className="bg-slate-900/90 border border-slate-700/80 rounded-xl p-3 my-2">
        <div className="text-xs font-medium text-slate-300 mb-1.5 flex items-center justify-between">
          <span>{spec.title}</span>
          <span className="font-mono text-emerald-400">
            Q1={spec.q1} · Med={spec.median} · Q3={spec.q3}
          </span>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[440px] h-auto mx-auto select-none">
          {/* Axis */}
          <line x1={padL} y1={98} x2={W - padR} y2={98} stroke="#64748b" strokeWidth="1.5" />
          {ticks.map((t) => {
            const tx = toX(t);
            return (
              <g key={t}>
                <line x1={tx} y1={94} x2={tx} y2={103} stroke="#64748b" strokeWidth="1.5" />
                <text x={tx} y={118} textAnchor="middle" fill="#cbd5e1" fontSize="11" fontFamily="IBM Plex Mono, monospace">
                  {t}
                </text>
              </g>
            );
          })}
          {/* Whiskers */}
          <line x1={xMin} y1={52} x2={xQ1} y2={52} stroke="#34d399" strokeWidth="2.5" />
          <line x1={xQ3} y1={52} x2={xMax} y2={52} stroke="#34d399" strokeWidth="2.5" />
          <line x1={xMin} y1={40} x2={xMin} y2={64} stroke="#34d399" strokeWidth="2.5" />
          <line x1={xMax} y1={40} x2={xMax} y2={64} stroke="#34d399" strokeWidth="2.5" />
          {/* Box */}
          <rect
            x={xQ1}
            y={30}
            width={Math.max(4, xQ3 - xQ1)}
            height={44}
            fill="rgba(16, 185, 129, 0.22)"
            stroke="#10b981"
            strokeWidth="2.5"
            rx="3"
          />
          {/* Median line */}
          <line x1={xMed} y1={30} x2={xMed} y2={74} stroke="#fde047" strokeWidth="3" />
          {/* Labels */}
          <text x={xQ1} y={22} textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="IBM Plex Mono, monospace">
            {spec.q1}
          </text>
          <text x={xMed} y={22} textAnchor="middle" fill="#fde047" fontSize="10" fontWeight="bold" fontFamily="IBM Plex Mono, monospace">
            {spec.median}
          </text>
          <text x={xQ3} y={22} textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="IBM Plex Mono, monospace">
            {spec.q3}
          </text>
        </svg>
      </div>
    );
  }

  if (spec.kind === 'dotplot') {
    const W = 440;
    const H = spec.comparePoints ? 190 : 120;
    const padL = 28;
    const padR = 24;
    const span = spec.axisMax - spec.axisMin;
    const toX = (val: number) => padL + ((val - spec.axisMin) / span) * (W - padL - padR);

    const buildStacks = (pts: number[]) => {
      const counts: Record<number, number> = {};
      return pts.map((p) => {
        counts[p] = (counts[p] || 0) + 1;
        return { x: p, level: counts[p] };
      });
    };

    const primaryDots = buildStacks(spec.points);
    const compareDots = spec.comparePoints ? buildStacks(spec.comparePoints) : [];
    const axisTicks = Array.from({ length: span + 1 }, (_, i) => spec.axisMin + i);

    return (
      <div className="bg-slate-900/90 border border-slate-700/80 rounded-xl p-3 my-2">
        <div className="text-xs font-medium text-slate-300 mb-1.5">{spec.title}</div>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[440px] h-auto mx-auto select-none">
          {/* Primary Plot */}
          <text x={padL} y={14} fill="#38bdf8" fontSize="11" fontWeight="bold">
            {spec.primaryLabel ?? 'Dataset A'}
          </text>
          <line x1={padL} y1={72} x2={W - padR} y2={72} stroke="#64748b" strokeWidth="1.5" />
          {axisTicks.map((t) => (
            <g key={`p-${t}`}>
              <line x1={toX(t)} y1={69} x2={toX(t)} y2={76} stroke="#64748b" strokeWidth="1.2" />
              <text x={toX(t)} y={88} textAnchor="middle" fill="#cbd5e1" fontSize="10" fontFamily="IBM Plex Mono, monospace">
                {t}
              </text>
            </g>
          ))}
          {primaryDots.map((d, i) => (
            <circle key={i} cx={toX(d.x)} cy={64 - (d.level - 1) * 13} r={4.8} fill="#38bdf8" />
          ))}

          {/* Compare Plot */}
          {spec.comparePoints && (
            <g transform="translate(0, 92)">
              <text x={padL} y={14} fill="#f59e0b" fontSize="11" fontWeight="bold">
                {spec.compareLabel ?? 'Dataset B'}
              </text>
              <line x1={padL} y1={72} x2={W - padR} y2={72} stroke="#64748b" strokeWidth="1.5" />
              {axisTicks.map((t) => (
                <g key={`c-${t}`}>
                  <line x1={toX(t)} y1={69} x2={toX(t)} y2={76} stroke="#64748b" strokeWidth="1.2" />
                  <text x={toX(t)} y={88} textAnchor="middle" fill="#cbd5e1" fontSize="10" fontFamily="IBM Plex Mono, monospace">
                    {t}
                  </text>
                </g>
              ))}
              {compareDots.map((d, i) => (
                <circle key={i} cx={toX(d.x)} cy={64 - (d.level - 1) * 13} r={4.8} fill="#f59e0b" />
              ))}
            </g>
          )}
        </svg>
      </div>
    );
  }

  if (spec.kind === 'twoway') {
    return (
      <div className="bg-slate-900/90 border border-slate-700/80 rounded-xl p-3 my-2">
        <div className="text-xs font-medium text-slate-300 mb-2">{spec.title}</div>
        <table className="w-full max-w-sm mx-auto text-xs border-collapse font-mono tabular-nums">
          <thead>
            <tr className="border-b border-slate-700 text-slate-300">
              <th className="py-1.5 px-2 text-left"></th>
              <th className="py-1.5 px-3 text-center">{spec.colHeaders[0]}</th>
              <th className="py-1.5 px-3 text-center">{spec.colHeaders[1]}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-slate-800">
              <td className="py-1.5 px-2 font-sans font-semibold text-slate-200">{spec.rowHeaders[0]}</td>
              <td className="py-1.5 px-3 text-center text-amber-300">{spec.values[0][0]}</td>
              <td className="py-1.5 px-3 text-center text-emerald-300">{spec.values[0][1]}</td>
            </tr>
            <tr>
              <td className="py-1.5 px-2 font-sans font-semibold text-slate-200">{spec.rowHeaders[1]}</td>
              <td className="py-1.5 px-3 text-center text-amber-300">{spec.values[1][0]}</td>
              <td className="py-1.5 px-3 text-center text-amber-300">{spec.values[1][1]}</td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  }

  if (spec.kind === 'scatter') {
    const W = 380;
    const H = 190;
    const padL = 36;
    const padB = 26;
    const padT = 14;
    const padR = 16;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const toX = (x: number) => padL + (x / spec.xMax) * plotW;
    const toY = (y: number) => padT + (1 - y / spec.yMax) * plotH;

    return (
      <div className="bg-slate-900/90 border border-slate-700/80 rounded-xl p-3 my-2">
        <div className="text-xs font-medium text-slate-300 mb-1.5">{spec.title}</div>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[380px] h-auto mx-auto select-none">
          {[0, 2, 4, 6, 8, 10].map((v) => (
            <g key={v}>
              <line x1={padL} y1={toY(v)} x2={W - padR} y2={toY(v)} stroke="#1e293b" strokeWidth="1" />
              <line x1={toX(v)} y1={padT} x2={toX(v)} y2={H - padB} stroke="#1e293b" strokeWidth="1" />
              <text x={padL - 8} y={toY(v) + 3} textAnchor="end" fill="#94a3b8" fontSize="9" fontFamily="IBM Plex Mono, monospace">
                {v}
              </text>
              <text x={toX(v)} y={H - 8} textAnchor="middle" fill="#94a3b8" fontSize="9" fontFamily="IBM Plex Mono, monospace">
                {v}
              </text>
            </g>
          ))}
          <line x1={padL} y1={padT} x2={padL} y2={H - padB} stroke="#64748b" strokeWidth="1.5" />
          <line x1={padL} y1={H - padB} x2={W - padR} y2={H - padB} stroke="#64748b" strokeWidth="1.5" />
          {spec.line && (
            <line
              x1={toX(0)}
              y1={toY(spec.line.b)}
              x2={toX(spec.xMax)}
              y2={toY(spec.line.m * spec.xMax + spec.line.b)}
              stroke="#34d399"
              strokeWidth="2"
              strokeDasharray="5 3"
            />
          )}
          {spec.points.map(([px, py], i) => (
            <circle key={i} cx={toX(px)} cy={toY(py)} r={4} fill="#38bdf8" />
          ))}
        </svg>
      </div>
    );
  }

  // Coordinate graph (linear / quadratic)
  const W = 380;
  const H = 190;
  const padL = 38;
  const padB = 26;
  const padT = 14;
  const padR = 16;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const toX = (x: number) => padL + ((x - spec.xMin) / (spec.xMax - spec.xMin)) * plotW;
  const toY = (y: number) => padT + (1 - (y - spec.yMin) / (spec.yMax - spec.yMin)) * plotH;

  const zeroX = toX(0);
  const zeroY = toY(0);

  return (
    <div className="bg-slate-900/90 border border-slate-700/80 rounded-xl p-3 my-2">
      <div className="text-xs font-medium text-slate-300 mb-1.5">{spec.title}</div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[380px] h-auto mx-auto select-none">
        <rect x={padL} y={padT} width={plotW} height={plotH} fill="#0f172a" stroke="#1e293b" />
        {zeroX >= padL && zeroX <= W - padR && (
          <line x1={zeroX} y1={padT} x2={zeroX} y2={H - padB} stroke="#64748b" strokeWidth="1.5" />
        )}
        {zeroY >= padT && zeroY <= H - padB && (
          <line x1={padL} y1={zeroY} x2={W - padR} y2={zeroY} stroke="#64748b" strokeWidth="1.5" />
        )}
        {spec.curves.map((curve, idx) => {
          const pts: string[] = [];
          const steps = 40;
          for (let i = 0; i <= steps; i++) {
            const x = spec.xMin + (i / steps) * (spec.xMax - spec.xMin);
            let y = 0;
            if (curve.fn === 'linear') y = curve.a * x + curve.b;
            else if (curve.fn === 'quadratic') y = curve.a * x * x + curve.b * x + (curve.c ?? 0);
            else y = curve.a * Math.pow(curve.b, x);
            if (y >= spec.yMin - 2 && y <= spec.yMax + 2) {
              pts.push(`${toX(x).toFixed(1)},${toY(y).toFixed(1)}`);
            }
          }
          return (
            <polyline
              key={idx}
              fill="none"
              stroke={curve.color}
              strokeWidth="2.5"
              points={pts.join(' ')}
            />
          );
        })}
        {spec.highlightPoints?.map((pt, i) => (
          <g key={i}>
            <circle cx={toX(pt.x)} cy={toY(pt.y)} r={4.5} fill="#fde047" stroke="#0f172a" strokeWidth="1.5" />
            {pt.label && (
              <text
                x={Math.min(W - 45, Math.max(padL + 22, toX(pt.x) + 6))}
                y={Math.max(padT + 12, toY(pt.y) - 7)}
                fill="#fef08a"
                fontSize="10"
                fontWeight="bold"
                fontFamily="IBM Plex Mono, monospace"
              >
                {pt.label}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
};
