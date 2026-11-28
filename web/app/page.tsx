"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import StateBadge from "@/components/StateBadge";
import { loadMeta, loadProjects, useData } from "@/lib/data";
import { STATE_COLOR, STATE_LABEL } from "@/lib/format";
import type { State } from "@/lib/types";

const ProjectMap = dynamic(() => import("@/components/ProjectMap"), { ssr: false });

export default function MapPage() {
  const { data: projects, error } = useData(loadProjects);
  const { data: meta } = useData(loadMeta);

  if (error) return <p className="p-6 text-red-400">Could not load data: {error}</p>;
  if (!projects) return <p className="p-6 text-muted">Loading…</p>;

  const byState = (s: State) => projects.features.filter((f) => f.properties.state === s).length;
  const sorted = [...projects.features].sort((a, b) => b.properties.riskScore - a.properties.riskScore);

  return (
    <div className="flex h-full">
      <aside className="flex w-80 shrink-0 flex-col border-r border-border bg-panel">
        <div className="border-b border-border p-4">
          <h1 className="text-base font-semibold">{meta?.city ?? "—"} · {projects.features.length} projects</h1>
          {meta?.mock && <p className="mt-1 text-xs text-amber-400">Mock data: real buildings, synthetic radar</p>}
          <ul className="mt-3 space-y-1 text-sm">
            {(["stabilised", "construction", "none"] as State[]).map((s) => (
              <li key={s} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATE_COLOR[s] }} />
                <span className="text-muted">{STATE_LABEL[s]}</span>
                <span className="ml-auto font-medium">{byState(s)}</span>
              </li>
            ))}
          </ul>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {sorted.map(({ properties: p }) => (
            <li key={p.id}>
              <Link href={`/project/${p.id}`} className="block border-b border-border px-4 py-3 hover:bg-white/5">
                <p className="line-clamp-2 text-sm">{p.name}</p>
                <div className="mt-1.5 flex items-center justify-between">
                  <StateBadge state={p.state} />
                  <span className="text-xs text-muted">risk {p.riskScore.toFixed(2)}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </aside>
      <section className="relative flex-1">
        <ProjectMap projects={projects} />
      </section>
    </div>
  );
}
