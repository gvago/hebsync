// Release-bound stream source for any user: their own Torrentio TorBox config travels encrypted inside their install URL and subtitle URLs.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
const TORRENTIO_RESOLVE = /\/resolve\/torbox\/[^/]+\/([0-9a-f]{40})\/[^/]+\/(\d+)\//i; // shortcut: coupled to Torrentio's resolve URL shape; unmatched streams are left out, never guessed.
export const ID_RE = /^tt\d{1,10}(:\d{1,4}:\d{1,5})?$/;
const TORRENTIO_HOST = "torrentio.strem.fun", DEFAULT_HOSTS = ["torbox.app", "tb-cdn.st"];

export function releaseConfig(env) {
  const secret = env.RELEASE_SYNC_SECRET || "", hosts = (env.RELEASE_SYNC_HOSTS || DEFAULT_HOSTS.join(",")).split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  return { enabled: secret.length >= 24, key: createHash("sha256").update(`hebsync-release|${secret}`).digest(), hosts: [TORRENTIO_HOST, ...hosts] };
}
// Accepts a configured Torrentio URL (with torbox=) or a bare TorBox API key; returns the Torrentio base URL or null.
export function normalizeTorrentio(input) {
  const raw = String(input || "").trim();
  if (/^[A-Za-z0-9-]{20,64}$/.test(raw)) return `https://${TORRENTIO_HOST}/torbox=${raw}`;
  let u; try { u = new URL(raw.replace(/^stremio:\/\//, "https://")); } catch { return null; }
  const path = u.pathname.replace(/\/manifest\.json$/, "").replace(/\/configure$/, "").replace(/\/$/, "");
  if (u.protocol !== "https:" || u.hostname !== TORRENTIO_HOST || u.username || u.password || u.port || u.search || u.hash) return null;
  if (!/^\/[A-Za-z0-9=|,%._-]{1,600}$/.test(path) || !/(^|[|/]|%7C)torbox=[A-Za-z0-9-]{20,64}/i.test(path)) return null;
  return `https://${TORRENTIO_HOST}${path}`;
}
export function seal(config, value) { const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", config.key, iv), body = Buffer.concat([c.update(JSON.stringify(value)), c.final()]); return Buffer.concat([iv, body, c.getAuthTag()]).toString("base64url"); }
export function unseal(config, sealed) {
  if (!config.enabled || typeof sealed !== "string" || sealed.length > 2000 || !/^[A-Za-z0-9_-]+$/.test(sealed)) return null;
  try { const b = Buffer.from(sealed, "base64url"); if (b.length < 29) return null; const d = createDecipheriv("aes-256-gcm", config.key, b.subarray(0, 12)); d.setAuthTag(b.subarray(-16)); return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString()); } catch { return null; }
}
export function userConfig(config, cfg) { const v = unseal(config, cfg); return v?.v === 1 && normalizeTorrentio(v.t) === v.t ? { torrentio: v.t } : null; }
export function signRef(config, { torrentio, h, i, type, id }) { return seal(config, { v: 2, t: torrentio, h: h.toLowerCase(), i, k: type, id }); }
export function verifyRef(config, ref) {
  const p = unseal(config, ref);
  return p?.v === 2 && normalizeTorrentio(p.t) === p.t && /^[0-9a-f]{40}$/.test(p.h) && Number.isInteger(p.i) && p.i >= 0 && /^(movie|series)$/.test(p.k) && ID_RE.test(p.id) ? { torrentio: p.t, h: p.h, i: p.i, type: p.k, id: p.id } : null;
}
export function fileIdentity(stream) { const m = typeof stream?.url === "string" && TORRENTIO_RESOLVE.exec(stream.url); return m ? { h: m[1].toLowerCase(), i: Number(m[2]) } : null; }

export async function fetchTorrentioStreams(torrentio, type, id, { fetchImpl = fetch, timeoutMs = 8000, maxBytes = 2 * 1024 * 1024 } = {}) {
  if (normalizeTorrentio(torrentio) !== torrentio) throw new Error("invalid torrentio config");
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${torrentio}/stream/${type}/${id}.json`, { redirect: "error", signal: controller.signal, headers: { "User-Agent": "HebSync/1.4" } });
    if (!response.ok) throw new Error(`torrentio HTTP ${response.status}`);
    const parts = []; let total = 0;
    for await (const part of response.body) { total += part.length; if (total > maxBytes) throw new Error("torrentio response too large"); parts.push(part); }
    const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
    return Array.isArray(body?.streams) ? body.streams.filter(s => s && typeof s === "object") : [];
  } finally { clearTimeout(timer); }
}

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export function configurePage({ installUrl, error } = {}) {
  const body = installUrl
    ? `<p>Your personal install link is ready. It contains your TorBox config, encrypted. Don't share it.</p><p><a class="btn" href="${esc(installUrl.replace(/^https:/, "stremio:"))}">Install in Stremio</a></p><p>Or paste this into Stremio's addon search box:</p><input readonly value="${esc(installUrl)}" onclick="this.select()">`
    : `<form method="post"><label>Your Torrentio TorBox addon URL, or your TorBox API key<input name="torrentio" autocomplete="off" required placeholder="https://torrentio.strem.fun/…torbox=…/manifest.json"></label><button class="btn">Get install link</button></form>${error ? `<p class="err">${esc(error)}</p>` : ""}`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HebSync</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;color:#222}input{width:100%;padding:.6rem;margin:.4rem 0 1rem;box-sizing:border-box;font:inherit}.btn{display:inline-block;padding:.6rem 1.2rem;background:#6b3fa0;color:#fff;border:0;border-radius:6px;text-decoration:none;font:inherit;cursor:pointer}.err{color:#b00020}</style></head><body><h1>HebSync</h1><p>Hebrew subtitles retimed to the exact file you play. Add your Torrentio TorBox config to also get your TorBox streams with subtitles bound to each file. Streams and file reads use your own TorBox account. Installing your link replaces plain HebSync.</p>${body}</body></html>`;
}
