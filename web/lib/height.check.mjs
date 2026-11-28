// Self-check for height.ts: `node lib/height.check.mjs` (Node >= 23 strips TS types).
import assert from "node:assert/strict";
import { stageAt } from "./height.ts";

const s = { destroyed: "2022-03", construction: "2024-01" };
assert.equal(stageAt(s, "2023-01"), "destroyed");
assert.equal(stageAt(s, "2024-01"), "construction");
assert.equal(stageAt(s, "2020-01"), "before");
console.log("height ok");
