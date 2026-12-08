import { esc } from "../../../web/views/html.js";

export type ChartViewMode = "TABLE" | "BAR" | "LINE" | "PIE" | "KPI";

export interface ChartColumnMeta {
  columnKey: string;
  displayLabel: string;
  dataxDataType: string;
}

const PALETTE = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#0891b2",
  "#db2777",
  "#4f46e5",
];

function toNum(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v.replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function formatCompact(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/**
 * Pure server-side SVG chart renderer (zero external JS/CDN, 100% CSP-compliant).
 * Aggregates rows by xKey -> sum(yKey) when multiple rows share a label.
 */
export function renderSvgChartHtml(opts: {
  mode: Exclude<ChartViewMode, "TABLE">;
  columns: ChartColumnMeta[];
  rows: Record<string, unknown>[];
  xKey?: string;
  yKey?: string;
}): string {
  const { mode, columns, rows } = opts;
  if (rows.length === 0 || columns.length === 0) {
    return `<p class="text-xs text-[var(--ink-500)]">No data available to visualize.</p>`;
  }

  const numericCols = columns.filter((c) => c.dataxDataType === "NUMBER");
  const textCols = columns.filter((c) => c.dataxDataType !== "NUMBER");
  const xCol = columns.find((c) => c.columnKey === opts.xKey) ?? textCols[0] ?? columns[0]!;
  const yCol = columns.find((c) => c.columnKey === opts.yKey) ?? numericCols[0] ?? columns[0]!;

  if (mode === "KPI") {
    const total =
      yCol.dataxDataType === "NUMBER"
        ? rows.reduce((acc, r) => acc + toNum(r[yCol.columnKey]), 0)
        : rows.length;
    const label = yCol.dataxDataType === "NUMBER" ? `Total ${yCol.displayLabel}` : "Row Count";
    return `
      <div class="p-6 rounded-lg border border-[var(--border)] bg-[var(--surface-sunken)] text-center space-y-1">
        <div class="text-xs uppercase tracking-wider text-[var(--ink-500)]">${esc(label)}</div>
        <div class="text-4xl font-bold font-mono text-[var(--ink-900)]">${esc(total.toLocaleString("en-US", { maximumFractionDigits: 2 }))}</div>
        <div class="text-xs text-[var(--ink-500)]">Across ${rows.length} rows on current page</div>
      </div>
    `;
  }

  // Aggregate by xCol
  const buckets = new Map<string, number>();
  for (const r of rows) {
    const rawLabel = r[xCol.columnKey];
    const label = rawLabel == null || String(rawLabel).trim() === "" ? "(blank)" : String(rawLabel);
    const val = yCol.dataxDataType === "NUMBER" ? toNum(r[yCol.columnKey]) : 1;
    buckets.set(label, (buckets.get(label) ?? 0) + val);
  }

  const series = [...buckets.entries()].slice(0, 20);
  const maxVal = Math.max(1, ...series.map(([, v]) => Math.abs(v)));

  if (mode === "BAR") {
    const w = 720;
    const h = 300;
    const padL = 56;
    const padB = 56;
    const padT = 20;
    const padR = 20;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const barW = Math.max(12, Math.floor(plotW / series.length) - 8);

    const bars = series
      .map(([label, val], idx) => {
        const barH = Math.max(2, Math.round((Math.abs(val) / maxVal) * plotH));
        const x = padL + idx * (plotW / series.length) + 4;
        const y = padT + (plotH - barH);
        const color = PALETTE[idx % PALETTE.length]!;
        const shortLbl = label.length > 12 ? `${label.slice(0, 11)}…` : label;
        return `
          <g>
            <rect x="${x.toFixed(1)}" y="${y}" width="${barW}" height="${barH}" rx="3" fill="${color}">
              <title>${esc(label)}: ${esc(formatCompact(val))}</title>
            </rect>
            <text x="${(x + barW / 2).toFixed(1)}" y="${h - 32}" text-anchor="middle" font-size="10" fill="#57534e">${esc(shortLbl)}</text>
            <text x="${(x + barW / 2).toFixed(1)}" y="${Math.max(12, y - 4)}" text-anchor="middle" font-size="10" fill="#1c1917">${esc(formatCompact(val))}</text>
          </g>
        `;
      })
      .join("");

    return `
      <div class="overflow-x-auto">
        <svg viewBox="0 0 ${w} ${h}" class="w-full max-w-3xl h-auto" role="img" aria-label="Bar chart of ${esc(yCol.displayLabel)} by ${esc(xCol.displayLabel)}">
          <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="#d6d3ce" />
          <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#d6d3ce" />
          ${bars}
        </svg>
      </div>
    `;
  }

  if (mode === "LINE") {
    const w = 720;
    const h = 300;
    const padL = 56;
    const padB = 50;
    const padT = 20;
    const padR = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const stepX = series.length > 1 ? plotW / (series.length - 1) : plotW / 2;

    const coords = series.map(([label, val], idx) => {
      const x = series.length > 1 ? padL + idx * stepX : padL + plotW / 2;
      const y = padT + plotH - Math.round((Math.abs(val) / maxVal) * plotH);
      return { label, val, x, y };
    });

    const polyPoints = coords.map((c) => `${c.x.toFixed(1)},${c.y}`).join(" ");
    const dots = coords
      .map((c) => {
        const shortLbl = c.label.length > 10 ? `${c.label.slice(0, 9)}…` : c.label;
        return `
          <circle cx="${c.x.toFixed(1)}" cy="${c.y}" r="4.5" fill="#2563eb" stroke="#ffffff" stroke-width="1.5">
            <title>${esc(c.label)}: ${esc(formatCompact(c.val))}</title>
          </circle>
          <text x="${c.x.toFixed(1)}" y="${h - 24}" text-anchor="middle" font-size="10" fill="#57534e">${esc(shortLbl)}</text>
        `;
      })
      .join("");

    return `
      <div class="overflow-x-auto">
        <svg viewBox="0 0 ${w} ${h}" class="w-full max-w-3xl h-auto" role="img" aria-label="Line chart of ${esc(yCol.displayLabel)} by ${esc(xCol.displayLabel)}">
          <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="#d6d3ce" />
          <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#d6d3ce" />
          <polyline fill="none" stroke="#2563eb" stroke-width="2.5" points="${polyPoints}" />
          ${dots}
        </svg>
      </div>
    `;
  }

  // PIE / DONUT
  const totalSum = Math.max(1, series.reduce((acc, [, v]) => acc + Math.max(0, v), 0));
  const cx = 130;
  const cy = 130;
  const r = 100;
  let angle = -Math.PI / 2;

  const slices = series
    .slice(0, 8)
    .map(([label, val], idx) => {
      const frac = Math.max(0, val) / totalSum;
      const sliceAngle = frac * Math.PI * 2;
      const x1 = cx + r * Math.cos(angle);
      const y1 = cy + r * Math.sin(angle);
      const endAngle = angle + sliceAngle;
      const x2 = cx + r * Math.cos(endAngle);
      const y2 = cy + r * Math.sin(endAngle);
      const largeArc = sliceAngle > Math.PI ? 1 : 0;
      const color = PALETTE[idx % PALETTE.length]!;
      angle = endAngle;

      if (frac >= 0.999) {
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"><title>${esc(label)}: ${esc(formatCompact(val))}</title></circle>`;
      }
      return `<path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${color}"><title>${esc(label)}: ${esc(formatCompact(val))} (${(frac * 100).toFixed(1)}%)</title></path>`;
    })
    .join("");

  const legend = series
    .slice(0, 8)
    .map(([label, val], idx) => {
      const color = PALETTE[idx % PALETTE.length]!;
      const pct = ((Math.max(0, val) / totalSum) * 100).toFixed(1);
      return `<li class="flex items-center gap-2 text-xs"><span class="inline-block w-3 h-3 rounded-sm" style="background:${color}"></span><span class="truncate max-w-44">${esc(label)}</span><span class="font-mono text-[var(--ink-500)]">${esc(formatCompact(val))} (${pct}%)</span></li>`;
    })
    .join("");

  return `
    <div class="flex flex-wrap items-center gap-6">
      <svg viewBox="0 0 260 260" class="w-56 h-56 shrink-0" role="img" aria-label="Pie chart of ${esc(yCol.displayLabel)} by ${esc(xCol.displayLabel)}">
        ${slices}
        <circle cx="${cx}" cy="${cy}" r="45" fill="var(--surface)" />
      </svg>
      <ul class="space-y-1.5">${legend}</ul>
    </div>
  `;
}
