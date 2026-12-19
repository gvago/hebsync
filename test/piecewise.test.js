import test from "node:test";
import assert from "node:assert/strict";
import { alignPiecewise, applyPiecewise } from "../src/piecewise.js";

// Synthetic timing-only vectors (no dialogue): seeded English onsets, Hebrew derived per segment with jitter, drops and merges.
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
function english(count, seed = 1) { const r = rng(seed), out = []; let t = 1500; for (let i = 0; i < count; i++) { const dur = 900 + r() * 3000; out.push({ start: Math.round(t), end: Math.round(t + dur) }); t += dur + 300 + r() * 4500; } return out; }
function hebrewFrom(eng, { delays, cuts = [], a = 1, seed = 2, keep = 0.8 }) { // eng time = a*heb + delay(segment)
  const r = rng(seed), out = [];
  eng.forEach((c, i) => { if (r() > keep) return; const seg = cuts.filter(x => i >= x).length, d = delays[seg], j = (r() - 0.5) * 160; out.push({ start: (c.start - d + j) / a, end: (c.end - d + j) / a, text: `line ${out.length + 1}` }); });
  return out;
}
test("two abrupt cut changes are found with unequal cue counts", () => {
  const eng = english(640), heb = hebrewFrom(eng, { delays: [4550, 2550, 550], cuts: [210, 430] });
  assert.notEqual(eng.length, heb.length);
  const started = performance.now(), fit = alignPiecewise(eng, heb), ms = performance.now() - started;
  assert.equal(fit.accepted, true, JSON.stringify(fit));
  assert.equal(fit.segments.length, 3);
  fit.segments.forEach((s, i) => assert.ok(Math.abs(s.delayMs - [4550, 2550, 550][i]) < 60, JSON.stringify(fit.segments)));
  assert.ok(Math.abs(fit.segments[1].from - 0.8 * 210) < 25 && Math.abs(fit.segments[2].from - 0.8 * 430) < 25, JSON.stringify(fit.transitions));
  assert.ok(fit.residualMs < 120, `residual ${fit.residualMs}`);
  assert.ok(ms < 2000, `took ${ms}ms`);
});

test("output keeps one ordered cue per input with unchanged text across a backward jump", () => {
  const eng = english(640, 7), heb = hebrewFrom(eng, { delays: [4550, 550], cuts: [300], seed: 9 }), fit = alignPiecewise(eng, heb), out = applyPiecewise(heb, fit);
  assert.equal(fit.accepted, true);
  assert.equal(out.length, heb.length);
  out.forEach((c, i) => { assert.equal(c.text, heb[i].text); assert.ok(c.end >= c.start); if (i) assert.ok(c.start >= out[i - 1].start); });
});

test("normal fixed offset stays a single segment", () => {
  const eng = english(500, 3), heb = hebrewFrom(eng, { delays: [-3200], seed: 4 }), fit = alignPiecewise(eng, heb);
  assert.equal(fit.accepted, true);
  assert.equal(fit.segments.length, 1);
  assert.ok(Math.abs(fit.segments[0].delayMs + 3200) < 60);
});

test("framerate drift is absorbed by the scale seed", () => {
  const a = 25 / 23.976, eng = english(500, 5), heb = hebrewFrom(eng, { delays: [1200], a, seed: 6 }), fit = alignPiecewise(eng, heb);
  assert.equal(fit.accepted, true, JSON.stringify(fit));
  assert.equal(fit.a, a);
  assert.equal(fit.segments.length, 1);
});

test("unrelated cues are rejected", () => {
  const eng = english(600, 11), heb = english(480, 12).map(c => ({ ...c, text: "x" })), fit = alignPiecewise(eng, heb);
  assert.equal(fit.accepted, false);
});

test("periodic, ambiguous onsets are rejected", () => {
  const eng = Array.from({ length: 400 }, (_, i) => ({ start: 1000 + i * 2000, end: 2500 + i * 2000 })), heb = eng.map(c => ({ start: c.start - 700, end: c.end - 700, text: "x" }));
  assert.equal(alignPiecewise(eng, heb).accepted, false);
});

test("too few cues are rejected", () => {
  const eng = english(20), heb = hebrewFrom(eng, { delays: [0] });
  assert.equal(alignPiecewise(eng, heb).reason, "too_few_cues");
});
