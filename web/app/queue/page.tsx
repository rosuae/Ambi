"use client";

import Link from "next/link";
import StateBadge from "@/components/StateBadge";
import { useData } from "@/lib/data";
import { money, pct } from "@/lib/format";
import { listProjects } from "@/lib/registry";

export default function QueuePage() {
  const { data: projects, error } = useData(listProjects);
  if (error) return <p className="p-6 text-red-400">Could not load data: {error}</p>;
  if (!projects) return <p className="p-6 text-muted">Loading…</p>;

  const rows = [...projects].sort((a, b) => b.riskScore - a.riskScore);

  return (
    <div className="h-full overflow-y-auto p-6">
      <h1 className="text-lg font-semibold">Inspector queue</h1>
      <p className="mt-1 text-sm text-muted">
        Ranked by risk = paid share × (1 − observed progress) × time without activity. Where to send an inspector first.
      </p>
      <table className="mt-5 w-full text-sm">
        <thead className="text-left text-xs uppercase text-muted">
          <tr className="border-b border-border">
            <th className="py-2 pr-3">#</th>
            <th className="py-2 pr-3">Project</th>
            <th className="py-2 pr-3">Satellite state</th>
            <th className="py-2 pr-3 text-right">Paid</th>
            <th className="py-2 pr-3 text-right">Plan</th>
            <th className="py-2 pr-3 text-right">Days w/o activity</th>
            <th className="py-2 text-right">Risk</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p, i) => (
            <tr key={p.id} className="border-b border-border hover:bg-white/5">
              <td className="py-3 pr-3 text-muted">{i + 1}</td>
              <td className="max-w-md py-3 pr-3">
                <Link href={`/project/${p.id}`} className="line-clamp-2 hover:underline">{p.name}</Link>
                {p.confidence === "low" && <span className="text-xs text-amber-400">low confidence: {p.confidenceReason}</span>}
              </td>
              <td className="py-3 pr-3"><StateBadge state={p.state} /></td>
              <td className="py-3 pr-3 text-right">
                {/* unclamped: paid above budget is a red flag */}
                <span className={p.budget && p.paid > p.budget ? "text-red-400" : undefined}>{p.budget ? pct(p.paid / p.budget) : "—"}</span>
                <span className="block text-xs text-muted">{money(p.paid, p.currency)}</span>
              </td>
              <td className="py-3 pr-3 text-right">{p.expectedProgress !== null ? pct(p.expectedProgress) : "—"}</td>
              <td className="py-3 pr-3 text-right">{p.daysNoActivity}</td>
              <td className="py-3 text-right font-semibold">{p.riskScore.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
