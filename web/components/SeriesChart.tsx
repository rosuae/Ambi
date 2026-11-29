"use client";

import { CartesianGrid, Legend, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Series } from "@/lib/types";

type Props = { series: Series; currentMonth: string; eventMonth: string; onPick?: (month: string) => void };

export default function SeriesChart({ series, currentMonth, eventMonth, onPick }: Props) {
  const months = new Set<string>();
  Object.values(series.orbits).forEach((pts) => pts?.forEach((p) => months.add(p.month)));
  const asc = new Map(series.orbits.asc?.map((p) => [p.month, p.contrastDb]));
  const desc = new Map(series.orbits.desc?.map((p) => [p.month, p.contrastDb]));
  const data = [...months].sort().map((m) => ({ month: m, asc: asc.get(m) ?? null, desc: desc.get(m) ?? null }));

  // click or drag on the chart sets the page's month (the same state as the stage slider)
  const pick = (s: { activeLabel?: string | number }, e?: { buttons?: number }) => {
    if (onPick && s?.activeLabel != null && (e?.buttons ?? 1)) onPick(String(s.activeLabel));
  };
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data} margin={{ top: 18, right: 16, bottom: 0, left: -8 }} onClick={(s) => pick(s)} onMouseMove={(s, e) => pick(s, e as { buttons?: number })} style={{ cursor: onPick ? "crosshair" : undefined }}>
        <CartesianGrid stroke="#233042" vertical={false} />
        <XAxis dataKey="month" tick={{ fill: "#8b9bb0", fontSize: 11 }} interval={11} tickFormatter={(m: string) => m.slice(0, 4)} />
        <YAxis tick={{ fill: "#8b9bb0", fontSize: 11 }} unit=" dB" width={56} />
        <Tooltip contentStyle={{ background: "#121821", border: "1px solid #233042", fontSize: 12 }} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <ReferenceArea x1={series.baseline.start} x2={series.baseline.end} fill="#ffffff" fillOpacity={0.05} label={{ value: "baseline", fill: "#8b9bb0", fontSize: 10, position: "insideTop" }} />
        <ReferenceLine x={eventMonth} stroke="#8b9bb0" strokeDasharray="4 4" label={{ value: "event", fill: "#8b9bb0", fontSize: 10, position: "insideTopLeft" }} />
        <ReferenceLine x={currentMonth} stroke="#ffffff" strokeWidth={1.5} label={{ value: currentMonth, fill: "#ffffff", fontSize: 10, position: "top" }} />
        <Line type="monotone" dataKey="asc" name="Sentinel-1 ascending" stroke="#60a5fa" dot={false} strokeWidth={1.8} connectNulls />
        <Line type="monotone" dataKey="desc" name="Sentinel-1 descending" stroke="#a78bfa" dot={false} strokeWidth={1.8} connectNulls />
      </LineChart>
    </ResponsiveContainer>
  );
}
