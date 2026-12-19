// Opt-in companion stream source: re-lists the configured Torrentio (TorBox) streams with HebSync subtitles bound to each exact file.
import { createHmac, timingSafeEqual } from "node:crypto";
const TORRENTIO_RESOLVE = /\/resolve\/[a-z]+\/[^/]+\/([0-9a-f]{40})\/[^/]+\/(\d+)\//i; // shortcut: coupled to Torrentio's resolve URL shape; unmatched streams are passed through without HebSync subtitles.
export const ID_RE = /^tt\d{1,10}(:\d{1,4}:\d{1,5})?$/;

export function releaseConfig(env) {
  const token = env.RELEASE_SYNC_TOKEN || "", torrentio = (env.TORRENTIO_URL || "").replace(/\/manifest\.json$/, "").replace(/\/$/, "");
  const hosts = (env.RELEASE_SYNC_HOSTS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  let torrentioHost = ""; try { torrentioHost = new URL(torrentio).hostname.toLowerCase(); } catch {}
  return { enabled: token.length >= 24 && torrentio.startsWith("https://") && !!torrentioHost, token, torrentio, hosts: [...new Set([torrentioHost, ...hosts].filter(Boolean))] };
}
export function tokenMatches(config, given) { const a = Buffer.from(String(given)), b = Buffer.from(config.token); return config.enabled && a.length === b.length && timingSafeEqual(a, b); }
const b64 = s => Buffer.from(s).toString("base64url");
function mac(config, payload) { return createHmac("sha256", `hebsync-ref|${config.token}`).update(payload).digest("base64url").slice(0, 32); }
export function signRef(config, { h, i, type, id }) { const payload = b64(JSON.stringify({ v: 1, h: h.toLowerCase(), i, t: type, id })); return `${payload}.${mac(config, payload)}`; }
export function verifyRef(config, ref) {
  if (!config.enabled || typeof ref !== "string" || ref.length > 400) return null;
  const [payload, sig, extra] = ref.split("."); if (!payload || !sig || extra !== undefined) return null;
  const want = Buffer.from(mac(config, payload)), got = Buffer.from(sig); if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try { const p = JSON.parse(Buffer.from(payload, "base64url").toString()); if (p.v === 1 && /^[0-9a-f]{40}$/.test(p.h) && Number.isInteger(p.i) && p.i >= 0 && /^(movie|series)$/.test(p.t) && ID_RE.test(p.id)) return { h: p.h, i: p.i, type: p.t, id: p.id }; } catch {}
  return null;
}
export function fileIdentity(stream) { const m = typeof stream?.url === "string" && TORRENTIO_RESOLVE.exec(stream.url); return m ? { h: m[1].toLowerCase(), i: Number(m[2]) } : null; }

export async function fetchTorrentioStreams(config, type, id, { fetchImpl = fetch, timeoutMs = 8000, maxBytes = 2 * 1024 * 1024 } = {}) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${config.torrentio}/stream/${type}/${id}.json`, { redirect: "error", signal: controller.signal, headers: { "User-Agent": "HebSync/1.3" } });
    if (!response.ok) throw new Error(`torrentio HTTP ${response.status}`);
    const parts = []; let total = 0;
    for await (const part of response.body) { total += part.length; if (total > maxBytes) throw new Error("torrentio response too large"); parts.push(part); }
    const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
    return Array.isArray(body?.streams) ? body.streams.filter(s => s && typeof s === "object") : [];
  } finally { clearTimeout(timer); }
}
