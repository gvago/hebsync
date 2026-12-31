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

// Drops lines the playing film doesn't say: adverts spoken in another copy, or text a speech-to-text tool made up. `from` holds the English of each cue and `to` the film's. One line can be worded differently, so its neighbours must be missing from the film too.
// shortcut: a stretch the two English files word very differently (under 40% shared over 30 seconds) is dropped as well; compare meanings if real dialogue goes missing.
// `lines` is the playing file's own track: where it speaks and `to` is silent, `to` is incomplete and proves nothing.
export function dropUnspoken(cues, anchors, from, to, lines = to) {
  const byTime = cues => words(cues).sort((x, y) => x.at - y.at), a = byTime(from), b = byTime(to);
  const between = (list, start, end) => { let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].at < start) lo = m + 1; else hi = m; } const out = []; while (lo < list.length && list[lo].at < end) out.push(list[lo++].text); return out; };
  const rows = cues.map(c => { const [m] = retime([c], anchors), said = between(a, c.start - 50, c.end), film = new Set(between(b, m.start - 4000, m.end + 4000)); return { c, said: said.length, heard: said.filter(w => film.has(w)).length, hole: shows(lines, m, 0) && !shows(to, m, 0) }; });
  const none = r => !!r?.said && !r.heard && !r.hole, run = i => { let a = i, b = i; while (none(rows[a - 1])) a--; while (none(rows[b + 1])) b++; return b - a + 1; };
  return rows.filter((r, i) => { if (!r.said || r.hole || r.heard * 2 >= r.said) return true; if (none(r) && run(i) >= 3) return false; const near = rows.filter(x => Math.abs(x.c.start - r.c.start) <= 15000), sum = k => near.reduce((n, x) => n + x[k], 0); return sum("heard") >= sum("said") * .4; }).map(r => r.c);
}

// Share of the file's own lines that have a subtitle on screen: credits and adverts add nothing to it, so the fuller translation wins.
const shows = (cues, line, slack) => cues.some(c => c.start < line.end + slack && c.end > line.start - slack);
export function lineCoverage(lines, cues) { return lines.length ? lines.filter(l => shows(cues, l, 300)).length / lines.length : 0; }

// Two versions cut at the same moments are the same subtitle with different wording, also when one of them has extra lines.
export function sameCut(a, b) { const near = (x, y) => x.filter(t => y.some(u => Math.abs(u - t) < 200)).length / Math.max(1, x.length), s = a.map(c => c.start), t = b.map(c => c.start); return Math.max(near(s, t), near(t, s)) > 0.9; }

// Adds lines of `extra` where `cues` shows nothing and the playing file (`lines`) speaks. A line whose words already appear within 6 seconds is only timed differently, so it is left out.
const hebrewWords = text => new Set((text.match(/[\u05d0-\u05ea]{2,}/g) || []));
export function fillGaps(cues, extra, lines = extra) {
  const added = [];
  for (const e of [...extra].sort((a, b) => a.start - b.start)) {
    const all = [...cues, ...added];
    if (!/[\u05d0-\u05ea]/.test(e.text) || !shows(lines, e, 300) || shows(all, e, -Math.min(250, (e.end - e.start) / 4))) continue;
    const words = hebrewWords(e.text), near = new Set(cues.filter(c => c.start < e.end + 6000 && c.end > e.start - 6000).flatMap(c => [...hebrewWords(c.text)]));
    if ([...words].filter(w => near.has(w)).length * 2 >= words.size) continue;
    const before = Math.max(0, ...all.filter(c => c.start <= e.start).map(c => c.end)), after = Math.min(Infinity, ...all.filter(c => c.start > e.start).map(c => c.start)), start = Math.max(e.start, before), end = Math.min(e.end, after);
    if (end - start >= 500) added.push({ start, end, text: e.text });
  }
  return { cues: [...cues, ...added].sort((a, b) => a.start - b.start), added: added.length };
}
