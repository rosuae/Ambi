import { STATE_COLOR, STATE_LABEL } from "@/lib/format";
import type { State } from "@/lib/types";

export default function StateBadge({ state }: { state: State }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium"
      style={{ background: `${STATE_COLOR[state]}22`, color: STATE_COLOR[state] }}
    >
      <span className="h-2 w-2 rounded-full" style={{ background: STATE_COLOR[state] }} />
      {STATE_LABEL[state]}
    </span>
  );
}
