import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Daily counters (no titles, keys or IPs), one JSON file per UTC day, so restarts and deploys keep the history.
export function createStats(dir) {
  const day = () => new Date().toISOString().slice(0, 10), file = d => join(dir, `${d}.json`), startDay = day();
  let today = startDay, counts = {}, dirty = false, writing = Promise.resolve();
  const ready = dir ? readFile(file(startDay), "utf8").then(t => { if (today !== startDay) return; for (const [k, v] of Object.entries(JSON.parse(t))) if (Number.isFinite(v)) counts[k] = (counts[k] || 0) + v; }).catch(() => {}) : Promise.resolve();
  // writes run one after another, so a shutdown flush waits for a periodic one already under way
  const save = (d, c) => (writing = writing.catch(() => {}).then(async () => { await ready; await mkdir(dir, { recursive: true }); const temp = `${file(d)}.${process.pid}.tmp`; await writeFile(temp, JSON.stringify(c, null, 1)); await rename(temp, file(d)); }));
  function roll() { const d = day(); if (d === today) return; if (dir && dirty) save(today, counts).catch(() => {}); today = d; counts = {}; dirty = false; }
  function count(name, n = 1) { roll(); counts[name] = (counts[name] || 0) + n; dirty = true; }
  async function flush() { roll(); if (!dir || !dirty) return writing; await ready; dirty = false; try { await save(today, { ...counts }); } catch (error) { dirty = true; throw error; } }
  return { count, flush, snapshot: () => { roll(); return { day: today, ...counts }; } };
}

// Which app is asking, by a coarse family name only.
export function clientFamily(ua = "") {
  for (const [name, re] of [["stremio-shell", /StremioShell|Stremio-Shell/i], ["android-tv", /Android TV|AFT|BRAVIA|MiTV|SHIELD/i], ["tizen", /Tizen/i], ["webos", /Web0S|webOS/i], ["electron", /Electron/i], ["okhttp", /okhttp/i], ["exoplayer", /ExoPlayer/i], ["apple", /CFNetwork|Darwin|iPhone|iPad|AppleTV|Macintosh/i], ["android", /Android|Dalvik/i], ["windows", /Windows/i], ["linux", /Linux|X11/i], ["node", /node|undici/i]]) if (re.test(ua)) return name;
  return ua ? "other" : "none";
}
