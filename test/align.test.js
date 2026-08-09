import test from "node:test";
import assert from "node:assert/strict";
import { alignCues } from "../src/align.js";

function cues(times, duration = 700) { return times.map((start, i) => ({ start, end: start + duration + (i % 3) * 80, text: `cue ${i}` })); }
function affineReference(hebrew, a, b) { return hebrew.map(c => ({ ...c, start: a * c.start + b, end: a * c.end + b })); }
const baseTimes = Array.from({ length: 30 }, (_, i) => 1000 + i * 2300 + (i % 5) * 170);

test("recovers pure offset", () => {
  const h = cues(baseTimes); const fit = alignCues(affineReference(h, 1, 4200), h);
  assert.equal(fit.accepted, true); assert.ok(Math.abs(fit.a - 1) < 0.001); assert.ok(Math.abs(fit.b - 4200) < 80);
});

test("recovers 25 to 23.976 drift and snaps ratio", () => {
  const h = cues(baseTimes); const ratio = 25 / 23.976; const fit = alignCues(affineReference(h, ratio, 0), h);
  assert.equal(fit.accepted, true); assert.ok(Math.abs(fit.a - ratio) < 1e-9);
});

test("recovers offset plus drift", () => {
  const ratio = 25 / 23.976;
  const allTimes = Array.from({ length: 900 }, (_, i) => 1000 + i * 2100 + (i % 11) * 137 + (i % 7) * 43);
  const h = cues(allTimes.slice(0, 620));
  const reference = affineReference(cues(allTimes), ratio, 3250);
  const fit = alignCues(reference, h);
  assert.equal(fit.accepted, true);
  assert.ok(Math.abs(fit.a / ratio - 1) < 0.001, `a=${fit.a}`);
  assert.ok(Math.abs(fit.b - 3250) < 150, `b=${fit.b}`);
});

test("rejects a non-matching file", () => {
  const h = cues(baseTimes); const other = cues(baseTimes.map((_, i) => 400 + i * i * 177));
  const fit = alignCues(other, h); assert.equal(fit.accepted, false);
});

test("ignores credits cue outliers", () => {
  const h = cues(baseTimes); const r = affineReference(h, 1, 1800);
  r[0] = { ...r[0], start: 45000, end: 46000 }; r[29] = { ...r[29], start: 2000, end: 3000 };
  const fit = alignCues(r, h); assert.equal(fit.accepted, true); assert.ok(Math.abs(fit.b - 1800) < 120);
});
