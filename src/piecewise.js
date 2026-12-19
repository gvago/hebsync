// Timing-only alignment of Hebrew cues to English cue onsets from the exact file's Matroska index.
// Model: t' = a*t + d_k, with d_k piecewise constant over contiguous cue runs (cuts around ad breaks) and a penalized change.
import { coarseOffset, RATIOS } from "./align.js";
import { transformCues } from "./srt.js";
export const PIECEWISE = { span: 12000, step: 50, sigma: 190, penalty: 10, matchMs: 400, minSupport: 12, minJumpMs: 300, distinctRatio: 2, distinctMargin: 6, ambiguityRatio: 1.5, minCoverage: 0.5, maxResidualMs: 250, maxCues: 6000 };

function nearestFinder(starts) { // sorted English onsets -> (t) => signed distance to nearest onset
  return t => { let lo = 0, hi = starts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (starts[m] < t) lo = m + 1; else hi = m; } const a = lo > 0 ? starts[lo - 1] - t : Infinity, b = lo < starts.length ? starts[lo] - t : Infinity; return Math.abs(a) < Math.abs(b) ? a : b; };
}
const median = v => { if (!v.length) return Infinity; const a = [...v].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

export function alignPiecewise(english, hebrew, opts = {}) {
  const o = { ...PIECEWISE, ...opts }, reject = reason => ({ accepted: false, reason, segments: [] });
  if (english.length < 30 || hebrew.length < 30) return reject("too_few_cues");
  if (english.length > o.maxCues || hebrew.length > o.maxCues) return reject("too_many_cues");
  const eng = [...english].sort((x, y) => x.start - y.start), starts = eng.map(c => c.start), nearest = nearestFinder(starts);
  const durationAt = t => { let lo = 0, hi = eng.length; while (lo < hi) { const m = (lo + hi) >> 1; if (starts[m] < t) lo = m + 1; else hi = m; } const c = [eng[lo - 1], eng[lo]].filter(Boolean).sort((x, y) => Math.abs(x.start - t) - Math.abs(y.start - t))[0]; return c.end - c.start; };
  // Seed scale and centre from the existing coarse correlation, then search delays around it.
  let seed = { a: 1, b: 0, peak: -Infinity };
  for (const ratio of RATIOS) { const c = coarseOffset(eng, transformCues(hebrew, ratio, 0)); if (c.peak > seed.peak) seed = { a: ratio, b: c.offset, peak: c.peak }; }
  const a = seed.a, D = Math.round(2 * o.span / o.step) + 1, delay = k => seed.b - o.span + k * o.step, n = hebrew.length;
  const x = hebrew.map(c => a * c.start), score = new Float32Array(n * D), twoSig = 2 * o.sigma * o.sigma;
  for (let i = 0; i < n; i++) {
    const durH = Math.max(200, a * (hebrew[i].end - hebrew[i].start));
    for (let k = 0; k < D; k++) {
      const t = x[i] + delay(k), dist = nearest(t), g = Math.exp(-(dist * dist) / twoSig);
      if (g < 1e-3) continue;
      const durE = Math.max(200, durationAt(t + dist)), durSim = Math.exp(-Math.abs(Math.log(durH / durE)));
      score[i * D + k] = g * (0.85 + 0.15 * durSim); // duration is a weak signal: splits/merges and SDH differ
    }
  }
  // Viterbi over delay states with a constant penalty per change: O(n*D).
  let prev = new Float64Array(D), cur = new Float64Array(D); const back = new Int16Array(n * D);
  for (let k = 0; k < D; k++) prev[k] = score[k];
  for (let i = 1; i < n; i++) {
    let best = 0; for (let k = 1; k < D; k++) if (prev[k] > prev[best]) best = k;
    const jump = prev[best] - o.penalty;
    for (let k = 0; k < D; k++) { const stay = prev[k]; if (stay >= jump) { cur[k] = stay; back[i * D + k] = k; } else { cur[k] = jump; back[i * D + k] = best; } cur[k] += score[i * D + k]; }
    [prev, cur] = [cur, prev];
  }
  const path = new Int16Array(n); let end = 0; for (let k = 1; k < D; k++) if (prev[k] > prev[end]) end = k;
  path[n - 1] = end; for (let i = n - 1; i > 0; i--) path[i - 1] = back[i * D + path[i]];
  let segments = []; for (let i = 0; i < n; i++) { if (!segments.length || segments.at(-1).k !== path[i]) segments.push({ from: i, to: i, k: path[i] }); else segments.at(-1).to = i; }
  const segScore = (s, k) => { let v = 0; for (let i = s.from; i <= s.to; i++) v += score[i * D + k]; return v; };
  const support = (s, d) => { let m = 0; for (let i = s.from; i <= s.to; i++) if (Math.abs(nearest(x[i] + d)) <= o.matchMs) m++; return m; };
  // Constant-delay alternative over the whole file (the fixed/global fit).
  const whole = { from: 0, to: n - 1 }; let globalK = 0, globalScore = -Infinity;
  for (let k = 0; k < D; k++) { const v = segScore(whole, k); if (v > globalScore) { globalScore = v; globalK = k; } }
  const piecewiseScore = prev[end] + o.penalty * (segments.length - 1);
  // Evidence gates: every segment needs its own support, a clear winner, and both sides of every jump must prefer their own delay.
  let why = null;
  for (const s of segments) {
    s.support = support(s, delay(s.k)); if (s.support < o.minSupport) { why = "weak_segment"; break; }
    const own = segScore(s, s.k); let rival = 0;
    for (let k = 0; k < D; k++) if (Math.abs(k - s.k) * o.step >= 1000) rival = Math.max(rival, segScore(s, k));
    if (own < o.ambiguityRatio * rival) { why = "ambiguous"; break; }
  }
  for (let j = 1; !why && j < segments.length; j++) {
    const A = segments[j - 1], B = segments[j];
    if (Math.abs(A.k - B.k) * o.step < o.minJumpMs) { why = "jump_too_small"; break; }
    for (const [S, other] of [[A, B.k], [B, A.k]]) { const own = segScore(S, S.k), alt = segScore(S, other); if (own - alt < o.distinctMargin || own < o.distinctRatio * alt) { why = "indistinct_jump"; break; } }
  }
  if (why && segments.length > 1) segments = [{ from: 0, to: n - 1, k: globalK, support: support(whole, delay(globalK)) }]; // fall back to the fixed fit, still gated below
  else if (why) return reject(why);
  if (segments.length === 1) { const s = segments[0]; let rival = 0; for (let k = 0; k < D; k++) if (Math.abs(k - s.k) * o.step >= 1000) rival = Math.max(rival, segScore(s, k)); if (segScore(s, s.k) < o.ambiguityRatio * rival) return reject("ambiguous"); }
  // Refine each delay off the 50 ms grid using the median onset residual of its matched cues.
  const residuals = [];
  for (const s of segments) {
    const d0 = delay(s.k), r = []; for (let i = s.from; i <= s.to; i++) { const dist = nearest(x[i] + d0); if (Math.abs(dist) <= o.matchMs) r.push(dist); }
    s.delay = d0 + (r.length ? median(r) : 0);
    for (let i = s.from; i <= s.to; i++) { const dist = nearest(x[i] + s.delay); if (Math.abs(dist) <= o.matchMs) residuals.push(Math.abs(dist)); }
  }
  const coverage = residuals.length / n, residualMs = median(residuals);
  const third = Math.max(1, Math.floor(n / 3)), anchorOk = [[0, third], [third, 2 * third], [2 * third, n]].every(([f, t]) => { for (let i = f; i < t; i++) { const s = segments.find(g => i >= g.from && i <= g.to); if (Math.abs(nearest(x[i] + s.delay)) < 300) return true; } return false; });
  const accepted = coverage >= o.minCoverage && residualMs <= o.maxResidualMs && anchorOk;
  return {
    accepted, reason: accepted ? (why ? "accepted_fixed_fallback" : "accepted") : !anchorOk ? "anchor_gate" : "quality_gate",
    a, coverage, residualMs, matched: residuals.length, globalDelay: delay(globalK), globalScore, piecewiseScore, rejectedPiecewise: why,
    segments: segments.map(s => ({ from: s.from, to: s.to, delayMs: Math.round(s.delay), support: s.support })),
    transitions: segments.slice(1).map((s, j) => ({ afterCue: segments[j].to, beforeCue: s.from, windowMs: [hebrew[segments[j].to].start, hebrew[s.from].start] }))
  };
}

// One output cue per input cue, text untouched; only boundary cues at a backward jump are clamped to keep order.
export function applyPiecewise(hebrew, fit) {
  const out = hebrew.map((c, i) => { const s = fit.segments.find(g => i >= g.from && i <= g.to); return { ...c, start: Math.max(0, fit.a * c.start + s.delayMs), end: Math.max(0, fit.a * c.end + s.delayMs) }; });
  for (const s of fit.segments.slice(1)) {
    const i = s.from, p = out[i - 1], c = out[i];
    if (c.start <= p.start) c.start = p.start + 1;
    if (c.end < c.start) c.end = c.start;
    if (p.end > c.start) p.end = c.start;
    for (let j = i + 1; j <= s.to && out[j].start < c.start; j++) { out[j].start = c.start; if (out[j].end < out[j].start) out[j].end = out[j].start; }
  }
  return out;
}
