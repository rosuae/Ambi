// Self-check for height.ts: `node lib/height.check.mjs` (Node >= 23 strips TS types).
import assert from "node:assert/strict";
import { heightCurve, stageAt } from "./height.ts";

const months = ["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"];
const noisy = months.map((month, i) => ({ month, index: [0.3, 0.5, 0.1, 0.6, 0.2, 0.7][i] }));
const at = (stages, m, index = noisy) => heightCurve(stages, index, months)[months.indexOf(m)];

// No destruction detected: never collapse.
assert.deepEqual(heightCurve({ before: "2021-01", construction: "2024-01" }, noisy, months), months.map(() => 1));
// Destroyed, no construction yet: rubble.
assert.equal(at({ destroyed: "2022-03" }, "2024-03"), 0.1);
// Not rebuilt: starts at rubble in the construction month (no jump), then monotone, capped below 1.
const s = { destroyed: "2022-03", construction: "2024-01" };
const hs = heightCurve(s, noisy, months);
assert.equal(hs[0], 0.1);
hs.forEach((h, i) => assert.ok(h >= (hs[i - 1] ?? 0) && h < 1, `wobble at ${months[i]}: ${hs}`));
// Trailing window: a jump in a later month never raises earlier months.
const spike = months.map((month, i) => ({ month, index: i < 4 ? 0 : 1 }));
assert.deepEqual(heightCurve(s, spike, months).slice(0, 4), [0.1, 0.1, 0.1, 0.1]);
// Rebuilt: linear ramp to 1.
assert.equal(at({ ...s, rebuilt: "2024-05" }, "2024-05"), 1);
assert.equal(at({ ...s, rebuilt: "2024-05" }, "2024-03"), 0.55);
// Rebuilt without a construction month: ramp from destruction, full height at rebuilt.
const noCons = { destroyed: "2024-01", rebuilt: "2024-05" };
assert.equal(at(noCons, "2024-03"), 0.55);
assert.equal(at(noCons, "2024-06"), 1);
// Partial destruction (one wing, 33%): drops to ~0.67, never below it, never wobbles.
const part = heightCurve(s, noisy, months, 0.33);
assert.ok(Math.abs(heightCurve({ destroyed: "2022-03" }, noisy, months, 0.33)[2] - 0.67) < 1e-9);
assert.ok(Math.abs(part[0] - 0.67) < 1e-9);
part.forEach((h, i) => assert.ok(h >= (part[i - 1] ?? 0) && h < 1, `wobble: ${part}`));
assert.equal(stageAt(s, "2023-01"), "destroyed");
assert.equal(stageAt(s, "2020-01"), "before");
console.log("height ok", hs);
