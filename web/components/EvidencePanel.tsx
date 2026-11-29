import { CircleCheck, CircleDashed, CircleHelp, Clock, TriangleAlert } from "lucide-react";
import type { Evidence, Project } from "@/lib/types";

const CHECK_LABEL: Record<Evidence["check"], string> = {
  s1_asc: "Radar, ascending orbit",
  s1_desc: "Radar, descending orbit",
  s2_site: "Sentinel-2, construction site",
  s2_roof: "Sentinel-2, roof",
  field: "Field inspection",
};

// Amber, not red, for "contradicts": a disagreement needs a human look, it is not a verdict.
const RESULT = {
  confirms: { label: "confirms", color: "#22c55e", Icon: CircleCheck },
  contradicts: { label: "contradicts", color: "#f59e0b", Icon: TriangleAlert },
  inconclusive: { label: "inconclusive", color: "#8b9bb0", Icon: CircleHelp },
  pending: { label: "pending", color: "#8b9bb0", Icon: Clock },
  unscored: { label: "not scored", color: "#8b9bb0", Icon: CircleDashed },
} as const;

type Row = { key: string; label: string; result: keyof typeof RESULT; detail?: string };

export default function EvidencePanel({ project: p, s2Frames }: { project: Project; s2Frames?: number }) {
  const rows: Row[] = p.evidence.map((e) => ({ key: e.check, label: CHECK_LABEL[e.check], result: e.result, detail: e.detail }));
  const hasS2 = p.evidence.some((e) => e.check.startsWith("s2_"));
  if (!hasS2 && s2Frames) rows.push({ key: "s2", label: "Sentinel-2 photos", result: "unscored", detail: `${s2Frames} clear frames, compare visually` });
  if (!p.evidence.some((e) => e.check === "field")) rows.push({ key: "field", label: "Field inspection", result: "pending", detail: "no inspector visit yet" });

  // Only checks that ran and gave an answer count; pending / inconclusive / not scored are listed but not counted.
  const counted = rows.filter((r) => r.result === "confirms" || r.result === "contradicts");
  const confirms = counted.filter((r) => r.result === "confirms").length;
  const fieldPending = rows.some((r) => r.key === "field" && r.result === "pending");
  const high = p.confidence === "high";

  return (
    <section aria-labelledby="evidence-h">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="evidence-h" className="font-semibold">Evidence</h2>
        <span className="text-xs text-muted">{confirms} of {counted.length} run checks confirm{fieldPending && " · field inspection pending"}</span>
      </div>
      <div className="mt-2 flex gap-0.5" aria-hidden>
        {counted.map((r) => (
          <span key={r.key} className="h-1.5 flex-1 rounded-full" style={{ background: RESULT[r.result].color }} />
        ))}
      </div>
      <ul className="mt-3 divide-y divide-border">
        {rows.map((r) => {
          const { label, color, Icon } = RESULT[r.result];
          return (
            <li key={r.key} className="flex items-start gap-2.5 py-2">
              <Icon size={16} className="mt-0.5 shrink-0" style={{ color }} aria-hidden />
              <span className="min-w-0 flex-1">
                {r.label}
                {r.detail && <span className="block text-xs text-muted">{r.detail}</span>}
              </span>
              <span className="text-xs text-muted">{label}</span>
            </li>
          );
        })}
      </ul>
      <div className={`mt-3 rounded-md border px-3 py-2 ${high ? "border-emerald-700/60" : "border-amber-600/60"}`}>
        <span className={`text-xs font-medium ${high ? "text-emerald-400" : "text-amber-400"}`}>Radar signal quality: {high ? "high" : "low"}</span>
        {p.confidenceReason && <p className="text-xs text-muted">{p.confidenceReason}</p>}
      </div>
    </section>
  );
}
