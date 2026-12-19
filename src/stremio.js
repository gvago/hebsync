// Stremio device-link login and addon-collection install, plus TorBox key check. Fixed hosts only; auth keys are never logged or stored.
import { normalizeTorrentio } from "./release.js";
const LINK = "https://link.stremio.com/api/v2", API = "https://api.strem.io/api", TORBOX = "https://api.torbox.app/v1/api";

async function getJson(fetchImpl, url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { redirect: "error", signal: controller.signal, ...options, headers: { "User-Agent": "HebSync/1.6", ...options.headers } });
    const text = await response.text(); if (text.length > 1024 * 1024) throw new Error("response too large");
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
export function findTorrentioTorbox(addons) { for (const a of addons) { const t = normalizeTorrentio(a?.transportUrl); if (t) return t; } return null; }
// Puts the personal descriptor where HebSync already sits (replacing plain or older personal installs), else appends it. Everything else is sent back unchanged.
export async function installPersonal(fetchImpl, authKey, addons, descriptor) {
  const id = descriptor.manifest.id, at = addons.findIndex(a => a?.manifest?.id === id), next = addons.filter((a, i) => a?.manifest?.id !== id || i === at).map(a => a?.manifest?.id === id ? descriptor : a);
  if (at < 0) next.push(descriptor);
  await api(fetchImpl, "addonCollectionSet", { type: "AddonCollectionSet", authKey, addons: next });
  const check = await getAddons(fetchImpl, authKey);
  if (!check.some(a => a?.transportUrl === descriptor.transportUrl)) throw new Error("stremio install not confirmed");
  return { replaced: at >= 0 };
}
export async function torboxKeyValid(fetchImpl, key) {
  if (!/^[A-Za-z0-9-]{20,64}$/.test(key || "")) return false;
  try { const out = await getJson(fetchImpl, `${TORBOX}/user/me`, { headers: { Authorization: `Bearer ${key}` } }); return out?.success === true; } catch { return false; }
}
