"use client";

import { CartesianGrid, Legend, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Series } from "@/lib/types";

type Props = { series: Series; currentMonth: string; eventMonth: string };

export default function SeriesChart({ series, currentMonth, eventMonth }: Props) {
  const months = new Set<string>();
  Object.values(series.orbits).forEach((pts) => pts?.forEach((p) => months.add(p.month)));
  const asc = new Map(series.orbits.asc?.map((p) => [p.month, p.contrastDb]));
  const desc = new Map(series.orbits.desc?.map((p) => [p.month, p.contrastDb]));
  const data = [...months].sort().map((m) => ({ month: m, asc: asc.get(m) ?? null, desc: desc.get(m) ?? null }));

  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: -8 }}>
        <CartesianGrid stroke="#233042" vertical={false} />
        <XAxis dataKey="month" tick={{ fill: "#8b9bb0", fontSize: 11 }} interval={11} tickFormatter={(m: string) => m.slice(0, 4)} />
        <YAxis tick={{ fill: "#8b9bb0", fontSize: 11 }} unit=" dB" width={56} />
        <Tooltip contentStyle={{ background: "#121821", border: "1px solid #233042", fontSize: 12 }} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <ReferenceArea x1={series.baseline.start} x2={series.baseline.end} fill="#ffffff" fillOpacity={0.05} label={{ value: "baseline", fill: "#8b9bb0", fontSize: 10, position: "insideTop" }} />
        <ReferenceLine x={eventMonth} stroke="#8b9bb0" strokeDasharray="4 4" label={{ value: "event", fill: "#8b9bb0", fontSize: 10, position: "insideTopLeft" }} />
        <ReferenceLine x={currentMonth} stroke="#ffffff" strokeWidth={1.5} />
        <Line type="monotone" dataKey="asc" name="Sentinel-1 ascending" stroke="#60a5fa" dot={false} strokeWidth={1.8} connectNulls />
        <Line type="monotone" dataKey="desc" name="Sentinel-1 descending" stroke="#a78bfa" dot={false} strokeWidth={1.8} connectNulls />
      </LineChart>
    </ResponsiveContainer>
  );
}
