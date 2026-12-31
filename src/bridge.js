// A Hebrew subtitle whose timing wanders can't be aligned by timing alone. If an English subtitle shares its timing (`from`), and another English subtitle fits the playing file (`to`), their shared words say where each moment belongs.
const words = cues => cues.flatMap(c => { const w = c.text.toLowerCase().replace(/<[^<>]*>/g, " ").match(/[a-z0-9']+/g) || []; return w.map((text, i) => ({ text, at: c.start + (c.end - c.start) * i / w.length })); });
const trigrams = list => { const at = new Map(); for (let i = 0; i + 3 <= list.length; i++) { const key = `${list[i].text} ${list[i + 1].text} ${list[i + 2].text}`; at.set(key, at.has(key) ? -1 : i); } return at; };

// [time in from, time in to] for word triples that occur once in each file, keeping the longest run that is in order in both.
export function textAnchors(from, to) {
  const a = words(from), b = words(to), inB = trigrams(b), pairs = [];
  for (const [key, i] of trigrams(a)) { const j = inB.get(key); if (i >= 0 && j >= 0) pairs.push([i, j]); } // Map keeps first-seen order, so i ascends
  const tails = [], prev = [];
  pairs.forEach(([, j], p) => { let lo = 0, hi = tails.length; while (lo < hi) { const m = (lo + hi) >> 1; if (pairs[tails[m]][1] < j) lo = m + 1; else hi = m; } prev[p] = lo ? tails[lo - 1] : -1; tails[lo] = p; });
  const out = []; for (let p = tails.at(-1) ?? -1; p >= 0; p = prev[p]) out.push([a[pairs[p][0]].at, b[pairs[p][1]].at]);
  return out.reverse();
}

// Moves each cue by its neighbouring anchors; durations are kept, cut only where the next cue starts.
export function retime(cues, anchors) {
  if (!anchors.length) return cues;
  const at = t => { let lo = 0, hi = anchors.length; while (lo < hi) { const m = (lo + hi) >> 1; if (anchors[m][0] <= t) lo = m + 1; else hi = m; } const l = anchors[lo - 1], r = anchors[lo]; if (!l) return Math.max(0, t + r[1] - r[0]); if (!r) return t + l[1] - l[0]; return l[1] + (r[1] - l[1]) * (t - l[0]) / Math.max(1, r[0] - l[0]); };
  const out = cues.map(c => { const start = at(c.start); return { ...c, start, end: start + c.end - c.start }; }).sort((x, y) => x.start - y.start);
  out.forEach((c, i) => { const next = out[i + 1]; if (next && next.start > c.start) c.end = Math.min(c.end, next.start); });
  return out;
}
