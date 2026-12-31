import { geminiKeyLooksValid } from "./translate.js";
// Release-bound stream source for any user: their own Torrentio debrid (TorBox or Real-Debrid) config travels encrypted inside their install URL and subtitle URLs.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
const TORRENTIO_RESOLVE = /\/resolve\/(?:torbox|realdebrid)\/[^/]+\/([0-9a-f]{40})\/[^/]+\/(\d+)\//i; // shortcut: coupled to Torrentio's resolve URL shape; unmatched streams are left out, never guessed.
export const ID_RE = /^tt\d{1,10}(:\d{1,4}:\d{1,5})?$/;
const TORRENTIO_HOST = "torrentio.strem.fun", DEFAULT_HOSTS = ["torbox.app", "tb-cdn.st", "real-debrid.com"];
export const DEBRID = { torbox: { key: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, cached: "TB+" }, realdebrid: { key: /^[A-Z0-9]{40,64}$/, cached: "RD+" } };
export function keyProvider(key) { return Object.keys(DEBRID).find(name => DEBRID[name].key.test(key || "")) || null; }
export function debridOf(torrentio) { return /(?:^|[|/]|%7C)(torbox|realdebrid)=/i.exec(torrentio || "")?.[1].toLowerCase() || null; }

export function releaseConfig(env) {
  const secret = env.RELEASE_SYNC_SECRET || "", hosts = (env.RELEASE_SYNC_HOSTS || DEFAULT_HOSTS.join(",")).split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  return { enabled: secret.length >= 24, key: createHash("sha256").update(`hebsync-release|${secret}`).digest(), hosts: [TORRENTIO_HOST, ...hosts] };
}
// Accepts a configured Torrentio URL (torbox= or realdebrid=) or a bare TorBox / Real-Debrid key; returns the Torrentio base URL or null.
export function normalizeTorrentio(input) {
  const raw = String(input || "").trim();
  const bare = keyProvider(raw); if (bare) return `https://${TORRENTIO_HOST}/${bare}=${raw}`;
  let u; try { u = new URL(raw.replace(/^stremio:\/\//, "https://")); } catch { return null; }
  const path = u.pathname.replace(/\/manifest\.json$/, "").replace(/\/configure$/, "").replace(/\/$/, "");
  if (u.protocol !== "https:" || u.hostname !== TORRENTIO_HOST || u.username || u.password || u.port || u.search || u.hash) return null;
  if (!/^\/[A-Za-z0-9=|,%._-]{1,600}$/.test(path) || !/(^|[|/]|%7C)(torbox|realdebrid)=[A-Za-z0-9-]{20,64}/i.test(path)) return null;
  return `https://${TORRENTIO_HOST}${path}`;
}
export function seal(config, value) { const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", config.key, iv), body = Buffer.concat([c.update(JSON.stringify(value)), c.final()]); return Buffer.concat([iv, body, c.getAuthTag()]).toString("base64url"); }
export function unseal(config, sealed) {
  if (!config.enabled || typeof sealed !== "string" || sealed.length > 2000 || !/^[A-Za-z0-9_-]+$/.test(sealed)) return null;
  try { const b = Buffer.from(sealed, "base64url"); if (b.length < 29) return null; const d = createDecipheriv("aes-256-gcm", config.key, b.subarray(0, 12)); d.setAuthTag(b.subarray(-16)); return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString()); } catch { return null; }
}
export function geminiKey(g) { return geminiKeyLooksValid(g) ? g : undefined; }
export function subdlKey(d) { return typeof d === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(d) ? d : undefined; }
const keysOf = v => ({ ...(geminiKey(v.g) ? { gemini: v.g } : {}), ...(subdlKey(v.d) ? { subdl: v.d } : {}) });
export function userConfig(config, cfg) { const v = unseal(config, cfg); return v?.v === 1 && (v.t === undefined ? !!(geminiKey(v.g) || subdlKey(v.d)) : normalizeTorrentio(v.t) === v.t) ? { torrentio: v.t || null, ...keysOf(v) } : null; } // no t: a setup without TorBox or Real-Debrid, which exists only for its keys // g: the user's own Gemini key for machine translation; d: their own SubDL API key. Both optional.
export function signRef(config, { torrentio, h, i, type, id, gemini, subdl }) { return seal(config, { v: 2, t: torrentio, h: h.toLowerCase(), i, k: type, id, ...(gemini ? { g: gemini } : {}), ...(subdl ? { d: subdl } : {}) }); }
export function verifyRef(config, ref) {
  const p = unseal(config, ref);
  return p?.v === 2 && normalizeTorrentio(p.t) === p.t && /^[0-9a-f]{40}$/.test(p.h) && Number.isInteger(p.i) && p.i >= 0 && /^(movie|series)$/.test(p.k) && ID_RE.test(p.id) ? { torrentio: p.t, h: p.h, i: p.i, type: p.k, id: p.id, ...keysOf(p) } : null;
}
export function fileIdentity(stream) { const m = typeof stream?.url === "string" && TORRENTIO_RESOLVE.exec(stream.url); return m ? { h: m[1].toLowerCase(), i: Number(m[2]) } : null; }

// Fake uploads seen 2026-12-31 under real release-group names, all holding a "readme.mkv"; trailers are not the film either.
export function fakeStream(stream) { const name = String(stream?.behaviorHints?.filename || ""); return /^read[ ._-]?me\b/i.test(name) || /\b(official|teaser)[ ._-]+trailer\b/i.test(name); }

export async function fetchTorrentioStreams(torrentio, type, id, { fetchImpl = fetch, timeoutMs = 8000, maxBytes = 2 * 1024 * 1024 } = {}) {
  if (normalizeTorrentio(torrentio) !== torrentio) throw new Error("invalid torrentio config");
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${torrentio}/stream/${type}/${id}.json`, { redirect: "error", signal: controller.signal, headers: { "User-Agent": "HebSync/1.4" } });
    if (!response.ok) throw new Error(`torrentio HTTP ${response.status}`);
    const parts = []; let total = 0;
    for await (const part of response.body) { total += part.length; if (total > maxBytes) throw new Error("torrentio response too large"); parts.push(part); }
    const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
    return Array.isArray(body?.streams) ? body.streams.filter(s => s && typeof s === "object" && !fakeStream(s)) : [];
  } finally { clearTimeout(timer); }
}
