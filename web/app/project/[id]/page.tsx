"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import StateBadge from "@/components/StateBadge";
import { loadProjects, useData } from "@/lib/data";
import { money, pct } from "@/lib/format";

// Next step (TASKS 16–17): pixel heatmap + stage slider + Sentinel-1 curve with plan vs. observed.
export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const { data: projects, error } = useData(loadProjects);
  if (error) return <p className="p-6 text-red-400">Could not load data: {error}</p>;
  if (!projects) return <p className="p-6 text-muted">Loading…</p>;
  const p = projects.features.find((f) => f.properties.id === id)?.properties;
  if (!p) return <p className="p-6">Project {id} not found. <Link href="/" className="underline">Back to map</Link></p>;

  const stages = (["before", "destroyed", "construction", "rebuilt"] as const).filter((s) => p.keyStages[s]);

  return (
    <div className="h-full overflow-y-auto p-6">
      <Link href="/" className="text-sm text-muted hover:text-foreground">← Map</Link>
      <h1 className="mt-2 max-w-4xl text-lg font-semibold">{p.name}</h1>
      <div className="mt-2 flex items-center gap-3 text-sm text-muted">
        <StateBadge state={p.state} />
        <span>{p.source} · {p.declaredStatus}</span>
        <span>risk {p.riskScore.toFixed(2)}</span>
      </div>
      <dl className="mt-6 grid max-w-3xl grid-cols-2 gap-4 text-sm sm:grid-cols-4">
        <div><dt className="text-muted">Budget</dt><dd>{money(p.budgetEur)}</dd></div>
        <div><dt className="text-muted">Paid</dt><dd>{money(p.paidEur)}</dd></div>
        <div><dt className="text-muted">Expected (plan)</dt><dd>{pct(p.expectedProgress)}</dd></div>
        <div><dt className="text-muted">Observed (satellite)</dt><dd>{pct(p.observedProgress)}</dd></div>
      </dl>
      <h2 className="mt-8 text-sm font-semibold">Key stages detected</h2>
      <ol className="mt-2 flex gap-6 text-sm">
        {stages.map((s) => (
          <li key={s}><span className="text-muted">{s}</span> {p.keyStages[s]}</li>
        ))}
      </ol>
      <h2 className="mt-8 text-sm font-semibold">Evidence</h2>
      <ul className="mt-2 text-sm">
        {p.evidence.map((e) => (
          <li key={e.check}>{e.check}: {e.result}{e.detail ? ` — ${e.detail}` : ""}</li>
        ))}
      </ul>
      <p className="mt-10 rounded border border-dashed border-border p-6 text-sm text-muted">
        Coming next: 10 m pixel heatmap with stage slider, Sentinel-1 curve with plan vs. observed band.
      </p>
    </div>
  );
}
