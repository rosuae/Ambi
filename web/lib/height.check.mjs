// Self-check for height.ts: `node lib/height.check.mjs` (Node >= 23 strips TS types).
import assert from "node:assert/strict";
import { heightFactor, stageAt } from "./height.ts";

const noisy = ["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"].map((month, i) => ({ month, index: [0, 0.5, 0.1, 0.6, 0.2, 0.7][i] }));
const months = noisy.map((p) => p.month);

// No destruction detected: never collapse.
assert.equal(heightFactor({ before: "2021-01", construction: "2024-01" }, noisy, "2024-03"), 1);
// Destroyed, no construction yet: rubble.
assert.equal(heightFactor({ destroyed: "2022-03" }, noisy, "2024-03"), 0.1);
// Not rebuilt: monotone non-decreasing despite the noise, capped below 1.
const s = { destroyed: "2022-03", construction: "2024-01" };
const hs = months.map((m) => heightFactor(s, noisy, m));
hs.forEach((h, i) => assert.ok(h >= (hs[i - 1] ?? 0) && h < 1, `wobble at ${months[i]}: ${hs}`));
// Rebuilt: linear ramp to 1.
assert.equal(heightFactor({ ...s, rebuilt: "2024-05" }, noisy, "2024-05"), 1);
assert.equal(heightFactor({ ...s, rebuilt: "2024-05" }, noisy, "2024-03"), 0.55);
assert.equal(stageAt(s, "2023-01"), "destroyed");
assert.equal(stageAt(s, "2020-01"), "before");
console.log("height ok", hs);
