import Link from "next/link";
import { X } from "lucide-react";
import StateBadge from "@/components/StateBadge";
import { STAGE_COLOR, STAGE_LABEL } from "@/lib/format";
import type { RegistryEntry, Stage } from "@/lib/types";

/** Small card for the building picked on the 3D map: what it is, what the radar saw, and the way in. */
export default function ProjectCard({ project: p, onClose }: { project: RegistryEntry; onClose: () => void }) {
  const stages = (Object.keys(STAGE_LABEL) as Stage[]).filter((s) => p.keyStages[s]);
  return (
    <div className="w-72 rounded-md border border-border bg-panel/95 p-3 shadow-lg backdrop-blur">
      <div className="flex items-start gap-2">
        <p className="line-clamp-2 flex-1 text-sm font-medium leading-snug">{p.name}</p>
        <button onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 rounded p-1 text-muted hover:text-foreground">
          <X size={14} />
        </button>
      </div>
      <p className="mt-0.5 text-xs text-muted">{p.city}</p>
      <div className="mt-2"><StateBadge state={p.state} /></div>
      {stages.length > 0 ? (
        <ol className="mt-3 flex border-t border-border pt-2 text-xs">
          {stages.map((s) => (
            <li key={s} className="flex-1 border-l-2 pl-1.5" style={{ borderColor: STAGE_COLOR[s] }}>
              <p className="text-muted">{STAGE_LABEL[s]}</p>
              <p className="tabular-nums">{p.keyStages[s]}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 border-t border-border pt-2 text-xs text-muted">No stage change detected yet.</p>
      )}
      <Link href={`/project/${p.id}`} className="mt-3 block text-sm font-medium text-sky-300 hover:text-sky-200">
        Open case file →
      </Link>
    </div>
  );
}
