import type { Meta, Project, Stage } from "@/lib/types";

const STAGES: Stage[] = ["before", "destroyed", "construction", "rebuilt"];

/** Register facts, detected stages and data provenance: what an auditor needs next to the images. */
export default function AuditDetails({ project: p, meta }: { project: Project; meta: Meta | null }) {
  return (
    <section className="grid gap-6 text-sm md:grid-cols-2">
      <div>
        <h2 className="font-semibold">Register and stages</h2>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">Register id</dt><dd className="font-mono text-xs leading-5">{p.id}</dd>
          <dt className="text-muted">Source</dt><dd>{p.source}, {p.city}, {p.country}</dd>
          <dt className="text-muted">Declared status</dt><dd>{p.declaredStatus}</dd>
          {p.plannedStart && <><dt className="text-muted">Planned</dt><dd>{p.plannedStart} to {p.plannedEnd}</dd></>}
          {p.paidDate && <><dt className="text-muted">Last payment</dt><dd>{p.paidDate}</dd></>}
          {STAGES.map((s) => (
            <div key={s} className="contents">
              <dt className="text-muted capitalize">{s}</dt>
              <dd>{s === "destroyed" && p.destroyedWindow ? `between ${p.destroyedWindow[0]} and ${p.destroyedWindow[1]}` : p.keyStages[s] ?? "not detected"}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div>
        <h2 className="font-semibold">Data sources and caveats</h2>
        <ul className="mt-2 list-disc space-y-1 pl-4 text-muted">
          {meta?.note && <li>{meta.note}</li>}
          <li>Copernicus Sentinel-1 radar (monthly composites, 10 m) and Sentinel-2 imagery; snapshot {meta?.snapshotDate ?? "unknown"}.</li>
          <li>Stages are detected from the radar series; dates are accurate to about one month.</li>
          <li>This is a risk flag, not a verdict. Interior works are invisible from space; a field inspection confirms.</li>
        </ul>
      </div>
    </section>
  );
}
