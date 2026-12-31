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
async function torboxList(fetchImpl, key) {
  const id = key.toLowerCase(), now = Date.now(); let list = libraryLists.get(id);
  if (!list || list.expires < now) {
    const out = await getJson(fetchImpl, `${TORBOX}/torrents/mylist?bypass_cache=true`, { headers: { Authorization: `Bearer ${key}` } }, 5000, 32 * 1024 * 1024);
    if (out?.success !== true || !Array.isArray(out.data)) throw new Error("torbox library unavailable");
    list = { expires: now + 120000, data: out.data }; libraryLists.set(id, list); if (libraryLists.size > 500) libraryLists.delete(libraryLists.keys().next().value);
  }
  return list.data;
}
// Video files in the user's TorBox library whose name starts with the title, then the year (films) or the episode number (series).
const plainName = s => String(s || "").normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
export async function torboxTitleFiles(fetchImpl, key, { title, year, season, episode }) {
  const want = plainName(title), out = new Map(); if (!key || !want) return [];
  for (const t of await torboxList(fetchImpl, key)) for (const f of Array.isArray(t?.files) ? t.files : []) {
    const filename = String(f?.short_name || f?.name || "").split("/").pop(), name = plainName(filename);
    if (!/\.(mkv|mp4|avi|m4v|ts)$/i.test(filename) || !(f.size > 1e8) || !name.startsWith(`${want} `) || !/^[0-9a-f]{40}$/i.test(t.hash || "") || !Number.isInteger(t.id) || !Number.isInteger(f.id)) continue;
    const rest = name.slice(want.length + 1), ep = /^(?:(?:19|20)\d\d )?(?:us |uk )?s(\d{1,2}) ?e(\d{1,3})(?: |$)/.exec(rest), made = /^(\d{4})(?: |$)/.exec(rest);
    if (season ? ep && Number(ep[1]) === Number(season) && Number(ep[2]) === Number(episode) : made && Math.abs(Number(made[1]) - Number(year)) <= 1) out.set(`${filename}|${f.size}`, { h: t.hash.toLowerCase(), t: t.id, f: f.id, filename, size: f.size });
  }
  return [...out.values()];
}
export async function torboxLibraryFile(fetchImpl, key, filename, size) {
  if (!key || !filename || !Number.isSafeInteger(size) || size <= 0) return null;
  const hits = [];
  for (const t of await torboxList(fetchImpl, key)) for (const f of Array.isArray(t?.files) ? t.files : []) if (f?.size === size && String(f.short_name || f.name || "").split("/").pop() === filename && /^[0-9a-f]{40}$/i.test(t.hash || "") && Number.isInteger(t.id) && Number.isInteger(f.id)) hits.push({ h: t.hash.toLowerCase(), t: t.id, f: f.id });
  return hits.length ? hits[0] : null; // the same name and size in two torrents is the same file
}
// Real-Debrid lists torrents without their files, so only torrents that could hold the file get a per-torrent lookup: a single file of that exact size, or a larger pack whose name shares the show's first word.
export function realdebridKeyOf(torrentio) { return /(?:\/|\||%7C)realdebrid=([A-Z0-9]{40,64})(?:\||%7C|\/|$)/.exec(String(torrentio || ""))?.[1] || null; }
export async function realdebridLibraryFile(fetchImpl, key, filename, size) {
  if (!key || !filename || !Number.isSafeInteger(size) || size <= 0) return null;
  const id = `rd:${key}`, now = Date.now(), auth = { headers: { Authorization: `Bearer ${key}` } }; let list = libraryLists.get(id);
  if (!list || list.expires < now) {
    const out = await getJson(fetchImpl, `${REALDEBRID}/torrents?limit=2500`, auth, 5000, 32 * 1024 * 1024);
    if (!Array.isArray(out)) throw new Error("real-debrid library unavailable");
    list = { expires: now + 120000, data: out }; libraryLists.set(id, list); if (libraryLists.size > 500) libraryLists.delete(libraryLists.keys().next().value);
  }
  const word = (/^[^A-Za-z0-9]*([A-Za-z0-9]{3,})/.exec(filename)?.[1] || "").toLowerCase();
  const maybe = list.data.filter(t => t?.status === "downloaded" && typeof t.id === "string" && /^[0-9a-f]{40}$/i.test(t.hash || "") && (t.bytes === size || (t.bytes > size && word && String(t.filename || "").toLowerCase().includes(word)))).slice(0, 10);
  for (const t of maybe) {
    const info = await getJson(fetchImpl, `${REALDEBRID}/torrents/info/${encodeURIComponent(t.id)}`, auth, 5000, 4 * 1024 * 1024).catch(() => null);
    const selected = (Array.isArray(info?.files) ? info.files : []).filter(f => f?.selected === 1), k = selected.findIndex(f => f.bytes === size && String(f.path || "").split("/").pop() === filename);
    if (k >= 0 && typeof info.links?.[k] === "string") return { h: t.hash.toLowerCase(), t: t.id, f: selected[k].id, link: info.links[k] }; // links follow the selected files in order
  }
  return null;
}
export async function realdebridFileUrl(fetchImpl, key, link) {
  const out = await getJson(fetchImpl, `${REALDEBRID}/unrestrict/link`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ link }).toString() }, 5000);
  if (typeof out?.download !== "string") throw new Error("real-debrid link unavailable");
  return out.download;
}
// One entry point for the app: finds a played file in whichever debrid library the user's Torrentio config names.
export async function libraryFile(fetchImpl, torrentio, filename, size) {
  const tb = torboxKeyOf(torrentio); if (tb) { const m = await torboxLibraryFile(fetchImpl, tb, filename, size); return m && { h: m.h, i: m.f, lib: { p: "torbox", t: m.t, f: m.f } }; }
  const rd = realdebridKeyOf(torrentio); if (rd) { const m = await realdebridLibraryFile(fetchImpl, rd, filename, size); return m && { h: m.h, i: m.f, lib: { p: "realdebrid", link: m.link } }; }
  return null;
}
export function libraryUrl(fetchImpl, torrentio, lib) { return lib.p === "torbox" ? torboxFileUrl(fetchImpl, torboxKeyOf(torrentio), lib.t, lib.f) : realdebridFileUrl(fetchImpl, realdebridKeyOf(torrentio), lib.link); }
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
