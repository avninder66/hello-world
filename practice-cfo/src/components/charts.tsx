"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { money } from "@/lib/format";

const H = 250, L = 58, R = 14, T = 14, B = 28;
function ticks(lo: number, hi: number) {
  const span = hi - lo || 1, raw = span / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step + step / 1e6; v += step) out.push(v);
  return out;
}
const short = (n: number) => { const a = Math.abs(n), s = n < 0 ? "\u2212" : ""; return a >= 1e6 ? `${s}${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${s}${+(a / 1e3).toFixed(1)}K` : `${s}${Math.round(a)}`; };
export interface Series { name: string; colour: string; values: number[]; dashed?: boolean }

/** Lines or grouped columns sharing one axis, with a pointer and keyboard readout and a table behind it. */
export function Chart({ title, labels, series, kind, limit, currency = "GBP" }: { title: string; labels: string[]; series: Series[]; kind: "line" | "column"; limit?: { name: string; value: number }; currency?: string }) {
  const [at, setAt] = useState<number | null>(null), id = useId(), [W, setW] = useState(720), box = useRef<HTMLDivElement>(null);
  // Draw at the real width so labels stay the same size on a phone.
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width)))); o.observe(el); return () => o.disconnect(); }, []);
  const vals = [...series.flatMap((s) => s.values), ...(limit ? [limit.value] : []), 0];
  const tk = ticks(Math.min(...vals), Math.max(...vals)), lo = tk[0], hi = tk[tk.length - 1], n = labels.length;
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B), band = (W - L - R) / n;
  const x = (i: number) => (kind === "line" ? L + (i * (W - L - R)) / Math.max(1, n - 1) : L + band * (i + 0.5));
  const bar = Math.min(20, (band * 0.62) / series.length), every = Math.ceil(n / Math.max(3, Math.floor((W - L - R) / 85)));
  const move = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W; setAt(Math.max(0, Math.min(n - 1, kind === "line" ? Math.round(((px - L) / (W - L - R)) * (n - 1)) : Math.floor((px - L) / band)))); };
  const keys = (e: KeyboardEvent) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); setAt((a) => Math.max(0, Math.min(n - 1, (a ?? -1) + (e.key === "ArrowRight" ? 1 : -1)))); } if (e.key === "Escape") setAt(null); };
  const column = (v: number, i: number, k: number) => {
    const w = bar - 2, x0 = x(i) + (k - series.length / 2) * bar + 1, y0 = y(0), y1 = y(v), h = Math.abs(y1 - y0), r = Math.min(4, h, w / 2), d = v >= 0 ? 1 : -1;
    return `M${x0},${y0}V${y1 + r * d}Q${x0},${y1} ${x0 + r},${y1}H${x0 + w - r}Q${x0 + w},${y1} ${x0 + w},${y1 + r * d}V${y0}Z`;
  };
  return (
    <figure className="chart">
      {(series.length > 1 || limit) && <figcaption className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.colour }} />{s.name}</span>)}{limit && <span><i className="dash" />{limit.name}</span>}</figcaption>}
      <div className="plot" ref={box}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. Use the left and right arrow keys to read values.`} aria-describedby={id} tabIndex={0} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={keys}>
          {tk.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className={Math.abs(t) < 1e-9 ? "axis" : "grid"} /><text x={L - 8} y={y(t) + 4} textAnchor="end">{short(t)}</text></g>)}
          {labels.map((l, i) => (i % every === 0 && (n - 1 - i >= every / 2 || i === n - 1)) && <text key={i} x={x(i)} y={H - 8} textAnchor={kind === "line" && i === 0 ? "start" : kind === "line" && i === n - 1 ? "end" : "middle"}>{l}</text>)}
          {at !== null && (kind === "line" ? <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} className="cross" /> : <rect x={L + band * at} y={T} width={band} height={H - T - B} className="hover" />)}
          {limit && <line x1={L} x2={W - R} y1={y(limit.value)} y2={y(limit.value)} className="limit" />}
          {kind === "line" ? series.map((s) => <path key={s.name} d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join("")} fill="none" stroke={s.colour} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />) : series.map((s, k) => s.values.map((v, i) => Math.abs(v) > 0 && <path key={s.name + i} d={column(v, i, k)} fill={s.colour} />))}
          {kind === "line" && at !== null && series.map((s) => <circle key={s.name} cx={x(at)} cy={y(s.values[at])} r={5} fill={s.colour} stroke="var(--card)" strokeWidth={2} />)}
        </svg>
        {at !== null && <div className="tip" style={x(at) > W / 2 ? { right: `${(1 - x(at) / W) * 100 + 2}%` } : { left: `${(x(at) / W) * 100 + 2}%` }}><b>{labels[at]}</b>{series.map((s) => <span key={s.name}><i style={{ background: s.colour }} />{s.name}<em>{money(s.values[at], currency)}</em></span>)}{limit && <span>{limit.name}<em>{money(limit.value, currency)}</em></span>}</div>}
      </div>
      <details className="data"><summary>Show as a table</summary><div className="scroll"><table id={id}><thead><tr><th>Period</th>{series.map((s) => <th key={s.name} className="n">{s.name}</th>)}</tr></thead><tbody>{labels.map((l, i) => <tr key={i}><td>{l}</td>{series.map((s) => <td key={s.name} className="n">{money(s.values[i], currency)}</td>)}</tr>)}</tbody></table></div></details>
    </figure>
  );
}
