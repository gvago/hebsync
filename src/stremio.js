// Stremio device-link login and addon-collection install, plus debrid key checks. Fixed hosts only; auth keys are never logged or stored.
import { keyProvider, normalizeTorrentio } from "./release.js";
const LINK = "https://link.stremio.com/api/v2", API = "https://api.strem.io/api", TORBOX = "https://api.torbox.app/v1/api", REALDEBRID = "https://api.real-debrid.com/rest/1.0";

async function getJson(fetchImpl, url, options = {}, timeoutMs = 8000, maxBytes = 1024 * 1024) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { redirect: "error", signal: controller.signal, ...options, headers: { "User-Agent": "HebSync/1.6", ...options.headers } });
    const text = await response.text(); if (text.length > maxBytes) throw new Error("response too large");
    return JSON.parse(text);
  } finally { clearTimeout(timer); }
}
async function api(fetchImpl, method, body) {
  const out = await getJson(fetchImpl, `${API}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (out?.error || !out?.result) throw new Error(`stremio ${method} failed`);
  return out.result;
}
export async function linkCreate(fetchImpl) {
  const out = await getJson(fetchImpl, `${LINK}/create?type=Create`);
  const r = out?.result; if (!r?.success || !/^[A-Z0-9]{4,8}$/.test(r.code)) throw new Error("stremio link unavailable");
  return { code: r.code, link: `https://link.stremio.com/${r.code}`, qrcode: `https://link.stremio.com/qr?data=${encodeURIComponent(`https://link.stremio.com/${r.code}`)}` };
}
// Pending codes answer with an error until approved. Auth keys are base64 (may contain + / =); any other result is a hard failure, never "still pending".
export async function linkRead(fetchImpl, code) {
  const out = await getJson(fetchImpl, `${LINK}/read?type=Read&code=${encodeURIComponent(code)}`);
  if (!out?.result) return null;
  const key = out.result.authKey; if (typeof key === "string" && /^[A-Za-z0-9+/=_-]{10,200}$/.test(key)) return key;
  throw new Error("unexpected stremio link result");
}
export async function getAddons(fetchImpl, authKey) { const r = await api(fetchImpl, "addonCollectionGet", { type: "AddonCollectionGet", authKey, update: true }); if (!Array.isArray(r.addons)) throw new Error("stremio addons unavailable"); return r.addons; }
// Masked e-mail of the approving account, so a wrong-account approval is visible ("gu…@gmail.com").
export async function accountHint(fetchImpl, authKey) { try { const u = await api(fetchImpl, "getUser", { type: "GetUser", authKey }), m = /^([^@]{1,2})[^@]*@(.+)$/.exec(u?.email || ""); return m ? `${m[1]}…@${m[2]}` : null; } catch { return null; } }
// Comet keeps its config as base64 JSON in the manifest path; MediaFusion and AIOStreams encrypt theirs, so only Comet can be read.
export function cometDebridKey(url) {
  try { const u = new URL(String(url || "")); if (u.protocol !== "https:") return null; const seg = u.pathname.split("/").filter(Boolean); if (seg.at(-1) !== "manifest.json" || seg.length < 2) return null;
    const c = JSON.parse(Buffer.from(seg.at(-2), "base64").toString("utf8")), key = c?.debridApiKey, service = String(c?.debridService || "").toLowerCase();
    return (service === "torbox" || service === "realdebrid") && keyProvider(key) === service ? key : null; } catch { return null; }
}
// Torrentio first (keeps the user's own Torrentio options), then a key found in Comet, turned into a plain Torrentio config. `from` is shown to the user.
export function findTorrentioDebrid(addons) {
  for (const a of addons) { const t = normalizeTorrentio(a?.transportUrl); if (t) return { torrentio: t, from: "torrentio" }; }
  for (const a of addons) { const k = cometDebridKey(a?.transportUrl); if (k) return { torrentio: normalizeTorrentio(k), from: "comet" }; }
  return null;
}
// Puts the personal descriptor where HebSync already sits (replacing plain or older personal installs), else appends it. Everything else is sent back unchanged.
export async function installPersonal(fetchImpl, authKey, addons, descriptor) {
  const id = descriptor.manifest.id, at = addons.findIndex(a => a?.manifest?.id === id), next = addons.filter((a, i) => a?.manifest?.id !== id || i === at).map(a => a?.manifest?.id === id ? descriptor : a);
  if (at < 0) next.push(descriptor);
  await api(fetchImpl, "addonCollectionSet", { type: "AddonCollectionSet", authKey, addons: next });
  const check = await getAddons(fetchImpl, authKey);
  if (!check.some(a => a?.transportUrl === descriptor.transportUrl)) throw new Error("stremio install not confirmed");
  return { replaced: at >= 0 };
}
// Files saved in the user's own TorBox library (AIOStreams lists them as "Library") are often not on Torrentio.
// A file counts only when both its name and exact byte size match what the player reported. Listings are kept 2 minutes per key, in memory only.
const libraryLists = new Map();
export function torboxKeyOf(torrentio) { return /(?:\/|\||%7C)torbox=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\||%7C|\/|$)/i.exec(String(torrentio || ""))?.[1] || null; }
export async function torboxLibraryFile(fetchImpl, key, filename, size) {
  if (!key || !filename || !Number.isSafeInteger(size) || size <= 0) return null;
  const id = key.toLowerCase(), now = Date.now(); let list = libraryLists.get(id);
  if (!list || list.expires < now) {
    const out = await getJson(fetchImpl, `${TORBOX}/torrents/mylist?bypass_cache=true`, { headers: { Authorization: `Bearer ${key}` } }, 5000, 32 * 1024 * 1024);
    if (out?.success !== true || !Array.isArray(out.data)) throw new Error("torbox library unavailable");
    list = { expires: now + 120000, data: out.data }; libraryLists.set(id, list); if (libraryLists.size > 500) libraryLists.delete(libraryLists.keys().next().value);
  }
  const hits = [];
  for (const t of list.data) for (const f of Array.isArray(t?.files) ? t.files : []) if (f?.size === size && String(f.short_name || f.name || "").split("/").pop() === filename && /^[0-9a-f]{40}$/i.test(t.hash || "") && Number.isInteger(t.id) && Number.isInteger(f.id)) hits.push({ h: t.hash.toLowerCase(), t: t.id, f: f.id });
  return hits.length ? hits[0] : null; // the same name and size in two torrents is the same file
}
export async function torboxFileUrl(fetchImpl, key, torrentId, fileId) {
  const out = await getJson(fetchImpl, `${TORBOX}/torrents/requestdl?token=${encodeURIComponent(key)}&torrent_id=${torrentId}&file_id=${fileId}`, {}, 5000);
  if (out?.success !== true || typeof out.data !== "string") throw new Error("torbox link unavailable");
  return out.data;
}
// Checks a bare key with the service its format belongs to; returns "torbox" / "realdebrid" or null.
export async function debridKeyValid(fetchImpl, key) {
  const provider = keyProvider(key); if (!provider) return null;
  try { const out = await getJson(fetchImpl, provider === "torbox" ? `${TORBOX}/user/me` : `${REALDEBRID}/user`, { headers: { Authorization: `Bearer ${key}` } }); return (provider === "torbox" ? out?.success === true : Number.isInteger(out?.id)) ? provider : null; } catch { return null; }
}
