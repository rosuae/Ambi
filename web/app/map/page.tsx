"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import CityMap from "@/components/CityMap";
import StateBadge from "@/components/StateBadge";
import { loadMeta, useData } from "@/lib/data";
import { inRegister, NOT_IN_REGISTER, STATE_COLOR, STATE_LABEL } from "@/lib/format";
import { listProjects } from "@/lib/registry";
import type { RegistryEntry, State } from "@/lib/types";

export default function MapPage() {
  const { data: projects, error } = useData(listProjects);
  const { data: meta } = useData(loadMeta);
  // In 3D a list click flies the map to the building instead of opening its page (2D: unchanged).
  const [is3d, setIs3d] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // Stable reference: a new array would rebuild the map on every selection.
  const sorted = useMemo(() => [...(projects ?? [])].sort((a, b) => b.riskScore - a.riskScore), [projects]);

  if (error) return <p className="p-6 text-red-400">Could not load data: {error}</p>;
  if (!projects) return <p className="p-6 text-muted">Loading…</p>;

  const byState = (s: State) => projects.filter((p) => p.state === s).length;

  return (
    <div className="flex h-full">
      <aside className="flex w-80 shrink-0 flex-col border-r border-border bg-panel">
        <div className="border-b border-border p-4">
          <h1 className="text-base font-semibold">{meta?.city ?? "—"} · {projects.length} projects</h1>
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
          {sorted.map((p) => (
            <li key={p.id}>
              {is3d ? (
                <button
                  ref={(el) => { if (el && p.id === selected) el.scrollIntoView({ block: "nearest" }); }}
                  onClick={() => setSelected(p.id)}
                  aria-current={p.id === selected || undefined}
                  className="block w-full border-b border-l-2 border-b-border border-l-transparent px-4 py-3 text-left hover:bg-white/5 aria-[current]:border-l-sky-300 aria-[current]:bg-white/10"
                >
                  <Row p={p} />
                </button>
              ) : (
                <Link href={`/project/${p.id}`} className="block border-b border-border px-4 py-3 hover:bg-white/5">
                  <Row p={p} />
                </Link>
              )}
            </li>
          ))}
        </ul>
      </aside>
      <section className="relative flex-1">
        <CityMap
          projects={sorted}
          is3d={is3d}
          onMode={(v) => (setIs3d(v), setSelected(null))}
          selected={selected}
          onSelect={setSelected}
        />
      </section>
    </div>
  );
}

function Row({ p }: { p: RegistryEntry }) {
  return (
    <>
      <p className="line-clamp-2 text-sm">{p.name}</p>
      <div className="mt-1.5 flex items-center justify-between">
        <StateBadge state={p.state} />
        <span className="text-xs text-muted">{inRegister(p) ? `risk ${p.riskScore.toFixed(2)}` : NOT_IN_REGISTER.toLowerCase()}</span>
      </div>
    </>
  );
}
