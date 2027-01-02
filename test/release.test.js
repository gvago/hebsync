import test from "node:test";
import assert from "node:assert/strict";
import { readMkvIndex } from "../src/mkv.js";
import { createRangeReader } from "../src/range.js";
import { fakeStream, normalizeTorrentio, releaseConfig, seal, signRef, userConfig, verifyRef } from "../src/release.js";
import { addCredit, createApp } from "../src/app.js";
import { parseSrt, serializeSrt } from "../src/srt.js";
import { dropUnspoken, fillGaps, lineCoverage, retime, sameCut, textAnchors } from "../src/bridge.js";

// ---- synthetic Matroska builder (timing only, no media) ----
const vsize = n => { for (let len = 1; len <= 8; len++) if (n < 2 ** (7 * len) - 1) { const b = Buffer.alloc(len); let v = n; for (let i = len - 1; i >= 0; i--) { b[i] = v % 256; v = Math.floor(v / 256); } b[0] |= 0x80 >> (len - 1); return b; } };
const idb = id => { const h = id.toString(16); return Buffer.from(h.length % 2 ? `0${h}` : h, "hex"); };
const el = (id, ...kids) => { const d = Buffer.concat(kids); return Buffer.concat([idb(id), vsize(d.length), d]); };
const u = (id, v, width) => { const b = []; do { b.unshift(v % 256); v = Math.floor(v / 256); } while (v > 0); while (width && b.length < width) b.unshift(0); return el(id, Buffer.from(b)); };
const s = (id, text) => el(id, Buffer.from(text));
const track = ({ number, type = 0x11, codec = "S_TEXT/UTF8", lang = "eng", forced = false, name }) => el(0xAE, u(0xD7, number), u(0x83, type), s(0x86, codec), s(0x22B59C, lang), ...(forced ? [u(0x55AA, 1)] : []), ...(name ? [s(0x536E, name)] : []));
export function buildMkv({ cues = [], scaleNs = 1e6, tracks = [{ number: 1, type: 1, codec: "V_MPEGH/ISO/HEVC" }, { number: 11, lang: "eng" }, { number: 12, lang: "eng", forced: true }], cueTrack = 11, withCues = true, filler = 200 * 1024, cuesSizeOverride } = {}) {
  const info = el(0x1549A966, u(0x2AD7B1, scaleNs)), tracksEl = el(0x1654AE6B, ...tracks.map(track));
  const cuesEl = el(0x1C53BB6B, ...cues.map(c => el(0xBB, u(0xB3, Math.round(c.start * 1e6 / scaleNs)), el(0xB7, u(0xF7, cueTrack), u(0xF1, 1000), u(0xB2, Math.round((c.end - c.start) * 1e6 / scaleNs))))));
  const seek = (id, pos) => el(0x4DBB, el(0x53AB, idb(id)), u(0x53AC, pos, 8));
  const seekLen = el(0x114D9B74, seek(0x1549A966, 0), seek(0x1654AE6B, 0), ...(withCues ? [seek(0x1C53BB6B, 0)] : [])).length;
  const fill = el(0xEC, Buffer.alloc(filler)), infoPos = seekLen, tracksPos = infoPos + info.length, cuesPos = tracksPos + tracksEl.length + fill.length;
  const seekHead = el(0x114D9B74, seek(0x1549A966, infoPos), seek(0x1654AE6B, tracksPos), ...(withCues ? [seek(0x1C53BB6B, cuesPos)] : []));
  let cuesBytes = cuesEl; if (cuesSizeOverride) cuesBytes = Buffer.concat([idb(0x1C53BB6B), vsize(cuesSizeOverride), Buffer.alloc(16)]);
  const body = Buffer.concat([seekHead, info, tracksEl, fill, cuesBytes]);
  return Buffer.concat([el(0x1A45DFA3, s(0x4282, "matroska")), idb(0x18538067), vsize(body.length), body, Buffer.alloc(70 * 1024)]);
}
// ---- fake network: Torrentio streams, resolve redirect, range-honouring CDN ----
function fakeNet({ files = {}, streams = [], ignoreRange = false, redirectTo, delayMs = 0 } = {}) {
  const calls = { torrentio: 0, cdn: 0, bytes: 0 };
  const fetchImpl = async (url, opts = {}) => {
    if (delayMs) await new Promise((r, j) => { const t = setTimeout(r, delayMs); opts.signal?.addEventListener("abort", () => { clearTimeout(t); j(new Error("aborted")); }); });
    const u = new URL(url);
    if (u.hostname === "torrentio.strem.fun" && u.pathname.includes("/stream/")) { calls.torrentio++; return new Response(JSON.stringify({ streams })); }
    if (u.hostname === "torrentio.strem.fun" && u.pathname.includes("/resolve/")) { const m = u.pathname.match(/\/([0-9a-f]{40})\/null\/(\d+)\//); return new Response(null, { status: 302, headers: { location: redirectTo || `https://cdn.tb.example/dl/${m[1]}-${m[2]}` } }); }
    if (u.hostname.endsWith("tb.example") || u.hostname === "evil.example") {
      calls.cdn++; (calls.paths ||= []).push(u.pathname); const file = files[u.pathname.split("/").pop()]; if (!file) return new Response("nf", { status: 404 });
      if (ignoreRange) return new Response(file, { status: 200 });
      const [, a, b] = opts.headers.Range.match(/bytes=(\d+)-(\d+)/), start = Number(a), end = Math.min(Number(b), file.length - 1), chunk = file.subarray(start, end + 1); calls.bytes += chunk.length;
      return new Response(chunk, { status: 206, headers: { "content-range": `bytes ${start}-${end}/${file.length}` } });
    }
    throw new Error(`unexpected fetch ${u.hostname}`);
  };
  return { fetchImpl, calls };
}
const HOSTS = ["torrentio.strem.fun", "tb.example"];
const USER = () => seal(releaseConfig({ RELEASE_SYNC_SECRET: "k".repeat(32) }), { v: 1, t: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef" });
const reader = (net, key, o = {}) => { const [c, i] = key.split("-"); return createRangeReader(`https://torrentio.strem.fun/resolve/torbox/KEY/${c.repeat(40)}/null/${i}/x.mkv`, { allowHosts: HOSTS, fetchImpl: net.fetchImpl, ...o }); };

function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
function englishCues(count, seed = 1) { const r = rng(seed), out = []; let t = 1500; for (let i = 0; i < count; i++) { const dur = 900 + r() * 3000; out.push({ start: Math.round(t), end: Math.round(t + dur) }); t += dur + 300 + r() * 4500; } return out; }
function hebrewSrt(eng, delays, cuts, seed = 2) { const r = rng(seed), lines = []; let n = 0; const ts = ms => { ms = Math.max(0, Math.round(ms)); return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`; };
  eng.forEach((c, i) => { if (r() > 0.8) return; const d = delays[cuts.filter(x => i >= x).length], j = (r() - 0.5) * 160; n++; lines.push(`${n}\n${ts(c.start - d + j)} --> ${ts(c.end - d + j)}\nשורה ${n}\n`); }); return lines.join("\n"); }
const hashA = "a".repeat(40), hashB = "b".repeat(40);

test("reads English text cues from Cues via bounded ranges, skipping forced tracks", async () => {
  const cues = englishCues(60), net = fakeNet({ files: { [`${hashA}-3`]: buildMkv({ cues }) } }), r = reader(net, "a-3");
  const index = await readMkvIndex(r);
  assert.equal(index.track.number, 11); assert.equal(index.cues.length, 60);
  assert.deepEqual(index.cues[0], cues[0]);
  assert.ok(r.stats.requests <= 3 && r.stats.bytes < 140 * 1024, JSON.stringify(r.stats));
});
test("honours TimestampScale", async () => {
  const cues = englishCues(40), net = fakeNet({ files: { [`${hashA}-3`]: buildMkv({ cues, scaleNs: 500000 }) } });
  const index = await readMkvIndex(reader(net, "a-3")); assert.deepEqual(index.cues.slice(0, 3), cues.slice(0, 3));
});
for (const [name, opts, reason] of [
  ["no text track", { tracks: [{ number: 1, type: 1, codec: "V" }, { number: 11, lang: "ger", codec: "S_HDMV/PGS" }, { number: 12, lang: "eng", codec: "S_HDMV/PGS" }] }, "no_text_track"],
  ["only a forced English track", { tracks: [{ number: 11, lang: "eng", forced: true }] }, "no_text_track"],
  ["missing Cues", { withCues: false }, "no_cues"],
  ["English track not indexed", { cueTrack: 1 }, "text_track_not_indexed"],
  ["oversized Cues", { cuesSizeOverride: 64 * 1024 * 1024 }, "index_too_large"]
]) test(`index reader rejects ${name}`, async () => {
  const net = fakeNet({ files: { [`${hashA}-3`]: buildMkv({ cues: englishCues(40), ...opts }) } });
  await assert.rejects(readMkvIndex(reader(net, "a-3")), e => e.reason === reason || assert.fail(e.reason));
});
test("index reader rejects non-Matroska and truncated data", async () => {
  const net = fakeNet({ files: { [`${hashA}-3`]: Buffer.alloc(200 * 1024, 7), [`${hashB}-3`]: buildMkv({ cues: englishCues(40) }).subarray(0, 120 * 1024) } });
  await assert.rejects(readMkvIndex(reader(net, "a-3")), e => e.reason === "not_matroska");
  await assert.rejects(readMkvIndex(reader(net, "b-3")), e => ["malformed_index", "range_out_of_bounds", "partial_index"].includes(e.reason) || assert.fail(e.reason));
});
test("range reader refuses ignored ranges, unsafe redirects, bad URLs and slow servers", async () => {
  const file = buildMkv({ cues: englishCues(40) });
  await assert.rejects(reader(fakeNet({ files: { [`${hashA}-3`]: file }, ignoreRange: true }), "a-3").read(0, 1024), e => e.reason === "range_ignored");
  await assert.rejects(reader(fakeNet({ files: { [`${hashA}-3`]: file }, redirectTo: "https://evil.example/x" }), "a-3").read(0, 1024), e => e.reason === "unsafe_redirect");
  await assert.rejects(reader(fakeNet({ redirectTo: "http://cdn.tb.example/x" }), "a-3").read(0, 1024), e => e.reason === "unsafe_redirect");
  assert.throws(() => createRangeReader("https://evil.example/x", { allowHosts: HOSTS }), e => e.reason === "unsafe_url");
  assert.throws(() => createRangeReader("https://torrentio.strem.fun.evil.com/x", { allowHosts: HOSTS }), e => e.reason === "unsafe_url");
  await assert.rejects(reader(fakeNet({ files: { [`${hashA}-3`]: file }, delayMs: 200 }), "a-3", { deadlineMs: 30 }).read(0, 1024), e => e.reason === "deadline");
  await assert.rejects(reader(fakeNet({ files: { [`${hashA}-3`]: file } }), "a-3", { maxBytes: 1000 }).read(0, 4096), e => e.reason === "byte_budget");
});
const TB = "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef";
test("only Torrentio TorBox / Real-Debrid configs or bare keys of those formats are accepted", () => {
  assert.equal(normalizeTorrentio(`${TB}/manifest.json`), TB);
  assert.equal(normalizeTorrentio("stremio://torrentio.strem.fun/sort=qualitysize|torbox=SECRETKEY0123456789abcdef/manifest.json"), "https://torrentio.strem.fun/sort=qualitysize|torbox=SECRETKEY0123456789abcdef");
  assert.equal(normalizeTorrentio("0b1f6a2c-3d4e-4f50-8a1b-2c3d4e5f6a7b"), "https://torrentio.strem.fun/torbox=0b1f6a2c-3d4e-4f50-8a1b-2c3d4e5f6a7b");
  assert.equal(normalizeTorrentio("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP"), "https://torrentio.strem.fun/realdebrid=ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP");
  assert.equal(normalizeTorrentio("https://torrentio.strem.fun/sort=qualitysize|realdebrid=ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP/manifest.json"), "https://torrentio.strem.fun/sort=qualitysize|realdebrid=ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP");
  assert.equal(normalizeTorrentio("SECRETKEY0123456789abcdef"), null, "bare keys must look like a TorBox UUID or a Real-Debrid token");
  for (const bad of ["https://evil.example/torbox=SECRETKEY0123456789abcdef", "http://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", "https://torrentio.strem.fun/premiumize=SECRETKEY0123456789abcdef", "https://u:p@torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef?x=1", "https://torrentio.strem.fun/a/b/torbox=SECRETKEY0123456789abcdef", "short"]) assert.equal(normalizeTorrentio(bad), null, bad);
});
test("user configs and file references are encrypted, authenticated and bound to infoHash, file index and episode", () => {
  const config = releaseConfig({ RELEASE_SYNC_SECRET: "s".repeat(32) }), ref = signRef(config, { torrentio: TB, h: hashA, i: 3, type: "series", id: "tt11218290:2:4" });
  assert.deepEqual(verifyRef(config, ref), { torrentio: TB, h: hashA, i: 3, type: "series", id: "tt11218290:2:4" });
  assert.ok(!Buffer.from(ref, "base64url").toString("latin1").includes("SECRETKEY"), "key is not readable in the URL");
  const tampered = Buffer.from(ref, "base64url"); tampered[20] ^= 1;
  assert.equal(verifyRef(config, tampered.toString("base64url")), null);
  assert.equal(verifyRef(releaseConfig({ RELEASE_SYNC_SECRET: "u".repeat(32) }), ref), null);
  assert.equal(verifyRef(releaseConfig({}), ref), null, "disabled without a secret");
  assert.equal(userConfig(config, ref), null, "a file reference is not a user config");
  assert.equal(userConfig(config, seal(config, { v: 1, t: "https://evil.example/torbox=SECRETKEY0123456789abcdef" })), null, "sealed configs are revalidated");
  assert.deepEqual(userConfig(config, seal(config, { v: 1, t: TB })), { torrentio: TB });
});

// ---- end to end through the app ----
const SECRET = "k".repeat(32);
class MemoryCache { constructor() { this.map = new Map(); } async get(k) { return this.map.get(k) ?? null; } async set(k, v) { this.map.set(k, v); } }
async function withServer(app, fn) { const server = app.listen(0, "127.0.0.1"); await new Promise(r => server.once("listening", r)); try { await fn(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise(r => server.close(r)); } }
const streamFor = (h, i, filename) => ({ name: "Torrentio\n4k", title: filename, url: `https://torrentio.strem.fun/resolve/torbox/SECRETKEY0123456789abcdef/${h}/null/${i}/${filename}`, behaviorHints: { bingeGroup: `torrentio|${h}`, filename } });
function releaseApp({ files, streams, subs, reference = null, env = {}, net: netOpts = {}, extraFetch, providers = {} }) {
  const net = fakeNet({ files, streams, ...netOpts }), refCalls = [];
  const realFetch = globalThis.fetch, appFetch = async (url, opts) => new URL(url).hostname === "127.0.0.1" ? realFetch(url, opts) : (extraFetch && await extraFetch(url, opts)) || net.fetchImpl(url, opts);
  const app = createApp({ cache: new MemoryCache(), fetch: appFetch, env: { RELEASE_SYNC_SECRET: SECRET, RELEASE_SYNC_HOSTS: "tb.example", LINK_POLL_MS: "20", PUBLIC_BASE_URL: "https://hebsync.example", AI_VERIFY: "false", RATE_BURST: "100", ...env },
    providers: { wizdom: { search: async () => Object.keys(subs).map(id => ({ id, release: "Sweetpea S02E04 NOW WEB-DL", provider: "wizdom" })), download: async id => subs[id] }, opensubtitles: { search: async () => [], reference: async ctx => { refCalls.push(ctx); return reference; }, download: async () => "" }, ...providers } });
  return { app, net, refCalls };
}
const localPath = url => url.replace("https://hebsync.example", "");

test("configure issues a personal install link; only valid configs list file-identified streams with bound subtitles", async () => {
  const { app } = releaseApp({ files: {}, streams: [streamFor(hashA, 3, "Same.mkv"), { name: "p2p", infoHash: hashB }], subs: { 42: "" } });
  await withServer(app, async base => {
    const plain = await (await fetch(`${base}/manifest.json`)).json();
    assert.equal(plain.behaviorHints.configurable, true); assert.deepEqual(plain.resources, ["subtitles"]);
    assert.equal((await fetch(`${base}/configure`)).status, 200);
    const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await post("/api/manual", { torrentio: "https://evil.example/torbox=SECRETKEY0123456789abcdef" })).status, 400);
    const manual = await post("/api/manual", { torrentio: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef/manifest.json" }), manualText = await manual.text();
    const install = JSON.parse(manualText).installUrl;
    assert.match(install, /^https:\/\/hebsync\.example\/u\/[\w-]+\/manifest\.json$/);
    assert.ok(!manualText.includes("SECRETKEY"), "the response never echoes the key");
    const personal = await (await fetch(`${base}${localPath(install)}`)).json();
    assert.equal(personal.id, plain.id, "same id, so installing replaces plain HebSync"); assert.deepEqual(personal.resources, ["subtitles", "stream"]);
    assert.ok(Array.isArray((await (await fetch(`${base}${localPath(install).replace("manifest.json", "subtitles/series/tt11218290:2:4/filename=Same.mkv.json")}`)).json()).subtitles));
    assert.equal((await fetch(`${base}/u/${"x".repeat(60)}/manifest.json`)).status, 404);
    assert.equal((await fetch(`${base}/u/${"x".repeat(60)}/stream/series/tt11218290:2:4.json`)).status, 404);
    const { streams } = await (await fetch(`${base}${localPath(install).replace("manifest.json", "stream/series/tt11218290:2:4.json")}`)).json();
    assert.equal(streams.length, 1);
    assert.equal(streams[0].url, streamFor(hashA, 3, "Same.mkv").url, "playback source untouched");
    assert.match(streams[0].subtitles[0].url, /^https:\/\/hebsync\.example\/rs\/[\w-]+\/wizdom\/42\.srt$/);
    assert.ok(!streams[0].subtitles[0].url.includes("SECRETKEY"));
    assert.equal((await fetch(`${base}/rs/forged/wizdom/42.srt`)).status, 400);
  });
});

test("retimes against the exact file's index, caches, and never shares results across same-name releases", async () => {
  const engA = englishCues(400, 1), engB = englishCues(400, 5), srt = hebrewSrt(engA, [4550, 2550, 550], [130, 270]);
  const { app, net } = releaseApp({ files: { [`${hashA}-3`]: buildMkv({ cues: engA }), [`${hashB}-3`]: buildMkv({ cues: engB }) }, streams: [streamFor(hashA, 3, "Same.mkv"), streamFor(hashB, 3, "Same.mkv")], subs: { 42: srt } });
  await withServer(app, async base => {
    const { streams } = await (await fetch(`${base}/u/${USER()}/stream/series/tt11218290:2:4.json`)).json();
    const first = await fetch(`${base}${localPath(streams[0].subtitles[0].url)}`), text = await first.text();
    assert.equal(first.headers.get("x-hebsync-method"), "index", text.slice(0, 200));
    const out = parseSrt(text).filter(c => !c.text.includes("HebSync add-on")), input = parseSrt(srt);
    assert.equal(out.length, input.length);
    out.forEach((c, i) => assert.equal(c.text, "\u202b" + input[i].text, "text unchanged apart from the right-to-left mark"));
    const starts = new Set(engA.map(c => c.start)); let close = 0; for (const c of out) if ([...starts].some(s => Math.abs(s - c.start) < 120)) close++;
    assert.ok(close / out.length > 0.95, `${close}/${out.length}`);
    const cdnCalls = net.calls.cdn, again = await fetch(`${base}${localPath(streams[0].subtitles[0].url)}`);
    assert.equal(await again.text(), text); assert.equal(net.calls.cdn, cdnCalls, "cache hit makes no range reads");
    const other = await fetch(`${base}${localPath(streams[1].subtitles[0].url)}`);
    assert.notEqual(other.headers.get("x-hebsync-method"), "index", "same filename, different file: not reused, and its unrelated timing is rejected");
    assert.equal(other.headers.get("x-hebsync-status"), "unsynced");
  });
});

test("missing index falls back to the existing reference path keyed by this file's hash", async () => {
  const { app, refCalls } = releaseApp({ files: { [`${hashA}-3`]: buildMkv({ cues: englishCues(80), withCues: false }) }, streams: [streamFor(hashA, 3, "Same.mkv")], subs: { 42: hebrewSrt(englishCues(80), [0], []) } });
  await withServer(app, async base => {
    const { streams } = await (await fetch(`${base}/u/${USER()}/stream/series/tt11218290:2:4.json`)).json();
    const res = await fetch(`${base}${localPath(streams[0].subtitles[0].url)}`), text = await res.text();
    assert.equal(res.headers.get("x-hebsync-method"), "fallback");
    assert.match(text, /HebSync: לא סונכרן/);
    assert.equal(refCalls.length, 1); assert.match(refCalls[0].videoHash, /^[0-9a-f]{16}$/); assert.match(refCalls[0].videoSize, /^\d+$/);
    assert.equal(refCalls[0].filename, "Same.mkv");
  });
});

test("slow file reads time out to the unmodified subtitle", async () => {
  const { app } = releaseApp({ files: { [`${hashA}-3`]: buildMkv({ cues: englishCues(80) }) }, streams: [streamFor(hashA, 3, "Same.mkv")], subs: { 42: hebrewSrt(englishCues(80), [0], []) }, env: { SERVE_TIMEOUT_MS: "150" }, net: { delayMs: 400 } });
  const ref = signRef(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), { torrentio: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", h: hashA, i: 3, type: "series", id: "tt11218290:2:4" });
  await withServer(app, async base => {
    const res = await fetch(`${base}/rs/${ref}/wizdom/42.srt`);
    assert.equal(res.headers.get("x-hebsync-method"), "timeout"); assert.match(await res.text(), /HebSync: הסנכרון עוד רץ/);
  });
});

// ---- Stremio device-link connect ----
function fakeStremio({ addons, approveAfter = 1, torboxKeys = [] }) {
  const state = { reads: 0, sets: [], addons: structuredClone(addons) };
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url), body = opts.body ? JSON.parse(opts.body) : null, j = v => new Response(JSON.stringify(v));
    if (u.hostname === "link.stremio.com" && u.pathname.endsWith("/create")) return j({ result: { success: true, code: "AB12", link: "https://link.stremio.com/AB12" } });
    if (u.hostname === "link.stremio.com" && u.pathname.endsWith("/read")) return ++state.reads > approveAfter ? j({ result: { authKey: "AUTHKEY+abc/def1234=" } }) : j({ error: { code: 101, message: "Invalid or expired token" } });
    if (u.hostname === "api.strem.io") {
      if (body.authKey !== "AUTHKEY+abc/def1234=") return j({ error: { message: "auth" } });
      if (u.pathname.endsWith("addonCollectionGet")) return j({ result: { addons: state.addons } });
      if (u.pathname.endsWith("getUser")) return j({ result: { email: "ortal.example@gmail.com" } });
      if (u.pathname.endsWith("addonCollectionSet")) { state.sets.push(body.addons); state.addons = body.addons; return j({ result: { success: true } }); }
    }
    if (u.hostname === "api.torbox.app") return j({ success: torboxKeys.includes((opts.headers?.Authorization || "").replace("Bearer ", "")) });
    if (u.hostname === "api.real-debrid.com") return torboxKeys.includes((opts.headers?.Authorization || "").replace("Bearer ", "")) ? j({ id: 7 }) : new Response(JSON.stringify({ error: "bad_token" }), { status: 401 });
    return null;
  };
  return { fetchImpl, state };
}
const desc = (id, transportUrl, name = id) => ({ transportUrl, transportName: "http", manifest: { id, name, version: "1" }, flags: {} });
async function connect(base, post, body = {}) {
  const start = await (await post("/api/link/start", body)).json();
  assert.equal(start.code, "AB12"); assert.ok(!JSON.stringify(start).includes("AUTHKEY"));
  let d; for (let i = 0; i < 100; i++) { d = await (await post("/api/link/poll", { session: start.session })).json(); if (d.status !== "pending") break; await new Promise(r => setTimeout(r, 20)); }
  return d;
}
test("connect finds the user's Torrentio TorBox addon and replaces plain HebSync in place, leaving the rest untouched", async () => {
  const before = [desc("cinemeta", "https://v3-cinemeta.strem.io/manifest.json"), desc("org.hebsync", "https://hebsync.example/manifest.json"), desc("com.stremio.torrentio.addon", "https://torrentio.strem.fun/sort=qualitysize|torbox=USERKEY0123456789abcdef/manifest.json"), desc("org.hebsync.release", "https://hebsync.example/u/old/manifest.json")];
  const fake = fakeStremio({ addons: before }), { app } = releaseApp({ files: {}, streams: [], subs: {}, extraFetch: fake.fetchImpl });
  await withServer(app, async base => {
    const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await connect(base, post);
    assert.deepEqual(d, { status: "installed", replaced: true, account: "or…@gmail.com", setup: { debrid: "torbox", from: "torrentio", translation: false, subdl: false } });
    const after = fake.state.sets[0];
    assert.deepEqual(after.map(a => a.manifest.id), ["cinemeta", "org.hebsync", "com.stremio.torrentio.addon", "org.hebsync.release"]);
    assert.match(after[1].transportUrl, /^https:\/\/hebsync\.example\/u\/[\w-]+\/manifest\.json$/); assert.deepEqual(after[1].manifest.resources, ["subtitles", "stream"]);
    assert.deepEqual([after[0], after[2], after[3]], [before[0], before[2], before[3]]);
    const personal = await (await fetch(`${base}${localPath(after[1].transportUrl)}`)).json(); assert.equal(personal.id, "org.hebsync");
    assert.match(personal.description, /TorBox key ✓, translation off/); assert.equal(after[1].manifest.description, personal.description);
    const cfg = await fetch(`${base}${localPath(after[1].transportUrl).replace("manifest.json", "configure")}`, { redirect: "manual" });
    assert.equal(cfg.headers.get("location"), "/configure?current=torbox&mt=0&sd=0&keep=" + encodeURIComponent(after[1].transportUrl.split("/u/")[1].split("/")[0]));
  });
});
test("connect without a Torrentio debrid addon asks for a key, checks it with its service, then installs", async () => {
  const fake = fakeStremio({ addons: [desc("cinemeta", "https://v3-cinemeta.strem.io/manifest.json")], torboxKeys: ["0b1f6a2c-3d4e-4f50-8a1b-2c3d4e5f6a7b"] }), { app } = releaseApp({ files: {}, streams: [], subs: {}, extraFetch: fake.fetchImpl });
  await withServer(app, async base => {
    const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await connect(base, post);
    assert.equal(d.status, "need_key"); assert.ok(!d.session.includes("AUTHKEY") && !Buffer.from(d.session, "base64url").toString("latin1").includes("AUTHKEY"));
    assert.equal((await (await post("/api/link/finish", { session: d.session, torbox: "11111111-2222-4333-8444-555555555555" })).json()).status, "bad_key");
    assert.equal(fake.state.sets.length, 0);
    assert.deepEqual(await (await post("/api/link/finish", { session: d.session, torbox: "0b1f6a2c-3d4e-4f50-8a1b-2c3d4e5f6a7b" })).json(), { status: "installed", replaced: false, account: "or…@gmail.com", setup: { debrid: "torbox", from: "pasted", translation: false, subdl: false } });
    assert.deepEqual(fake.state.sets[0].map(a => a.manifest.id), ["cinemeta", "org.hebsync"]);
    assert.equal((await (await post("/api/link/finish", { session: "forged", torbox: "0b1f6a2c-3d4e-4f50-8a1b-2c3d4e5f6a7b" })).json()).status, "error");
    assert.equal((await (await post("/api/link/poll", { session: d.session })).json()).status, "error", "a key session can't be replayed as a link session");
  });
});

test("personal subtitle list finds the exact cached TorBox file by size among same-name releases; no match falls back to /fix", async () => {
  const engA = englishCues(400, 1), engB = englishCues(400, 5), fileA = buildMkv({ cues: engA }), fileB = buildMkv({ cues: engB, filler: 230 * 1024 }), srt = hebrewSrt(engA, [4550, 2550, 550], [130, 270]);
  const cached = (h, i) => ({ ...streamFor(h, i, "Same.mkv"), name: "[TB+] Torrentio\n4k" }), uncached = { ...streamFor("c".repeat(40), 3, "Same.mkv"), name: "[TB download] Torrentio\n4k" };
  const { app, net } = releaseApp({ files: { [`${hashA}-3`]: fileA, [`${hashB}-3`]: fileB }, streams: [cached(hashB, 3), uncached, cached(hashA, 3)], subs: { 42: srt } });
  await withServer(app, async base => {
    const list = async size => (await (await fetch(`${base}/u/${USER()}/subtitles/series/tt11218290:2:4/filename=Same.mkv&videoSize=${size}.json`)).json()).subtitles;
    const [sub] = await list(fileA.length);
    assert.match(sub.url, /^https:\/\/hebsync\.example\/ru\/[\w-]+\/wizdom\/42\.srt$/); assert.doesNotMatch(sub.name, /unsynced/);
    const res = await fetch(`${base}${localPath(sub.url)}`);
    assert.equal(res.headers.get("x-hebsync-method"), "index");
    const starts = engA.map(c => c.start), out = parseSrt(await res.text()); let close = 0; for (const c of out) if (starts.some(s => Math.abs(s - c.start) < 120)) close++;
    assert.ok(close / out.length > 0.95, "retimed against file A, not same-name file B");
    assert.ok(!net.calls.paths.some(p => p.includes("c".repeat(40))), "uncached [TB download] stream never probed");
    const [miss] = await list(12345), redirect = await fetch(`${base}${localPath(miss.url)}`, { redirect: "manual" });
    assert.equal(redirect.status, 302); assert.match(redirect.headers.get("location"), /\/fix\/0000000000000000\/12345\/wizdom\/42\.srt\?imdbId=tt11218290&season=2&episode=4&filename=Same\.mkv&unmatched=1$/);
  });
});

test("connect takes a Real-Debrid key, validated with Real-Debrid, and the matcher accepts [RD+] streams", async () => {
  const fake = fakeStremio({ addons: [desc("com.stremio.torrentio.addon", "https://torrentio.strem.fun/realdebrid=ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP/manifest.json")] }), { app } = releaseApp({ files: {}, streams: [], subs: {}, extraFetch: fake.fetchImpl });
  await withServer(app, async base => {
    const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await connect(base, post)).status, "installed", "found the Real-Debrid Torrentio addon");
  });
  const fake2 = fakeStremio({ addons: [], torboxKeys: ["ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP"] }), r2 = releaseApp({ files: {}, streams: [], subs: {}, extraFetch: fake2.fetchImpl });
  await withServer(r2.app, async base => {
    const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await connect(base, post); assert.equal(d.status, "need_key");
    assert.equal((await (await post("/api/link/finish", { session: d.session, torbox: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP" })).json()).status, "installed");
  });
  const engA = englishCues(400, 1), file = buildMkv({ cues: engA }), rdStream = { name: "[RD+] Torrentio\n4k", url: `https://torrentio.strem.fun/resolve/realdebrid/ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP/${hashA}/null/3/Same.mkv`, behaviorHints: { filename: "Same.mkv" } };
  const r3 = releaseApp({ files: { [`${hashA}-3`]: file }, streams: [rdStream], subs: { 42: hebrewSrt(engA, [4550, 550], [200]) } });
  const user = seal(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), { v: 1, t: "https://torrentio.strem.fun/realdebrid=ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP" });
  await withServer(r3.app, async base => {
    const [sub] = (await (await fetch(`${base}/u/${user}/subtitles/series/tt11218290:2:4/filename=Same.mkv&videoSize=${file.length}.json`)).json()).subtitles;
    assert.equal((await fetch(`${base}${localPath(sub.url)}`)).headers.get("x-hebsync-method"), "index");
  });
});

// ---- reference path (no debrid): per-cut retiming only against a hash-matched English reference ----
test("hash-matched English reference gets per-cut retiming on /fix; a non-hash reference keeps the single-offset behaviour", async () => {
  const eng = englishCues(400, 1), english = hebrewSrt(eng, [0], [], 3), hebrew = hebrewSrt(eng, [4550, 2550, 550], [130, 270]);
  const app = hashMatch => createApp({ cache: new MemoryCache(), env: { AI_VERIFY: "false", RATE_BURST: "100" }, providers: { wizdom: { download: async () => hebrew }, opensubtitles: { search: async () => [], reference: async () => ({ id: "ref", hashMatch }), download: async () => english } } });
  const starts = eng.map(c => c.start), closeShare = text => { const out = parseSrt(text); let n = 0; for (const c of out) if (starts.some(s => Math.abs(s - c.start) < 200)) n++; return n / out.length; };
  await withServer(app(true), async base => {
    const res = await fetch(`${base}/fix/0123456789abcdef/5542920264/wizdom/42.srt?imdbId=tt11218290&season=2&episode=4&filename=Same.mkv`), text = await res.text();
    assert.equal(res.headers.get("x-hebsync-method"), "reference_piecewise");
    assert.equal(parseSrt(text).length, parseSrt(hebrew).length);
    assert.ok(closeShare(text) > 0.95, `share ${closeShare(text)}`);
  });
  await withServer(app(false), async base => {
    const res = await fetch(`${base}/fix/0123456789abcdef/5542920264/wizdom/42.srt?imdbId=tt11218290&season=2&episode=4&filename=Same.mkv`);
    assert.notEqual(res.headers.get("x-hebsync-method"), "reference_piecewise", "a reference not tied to this file is never fitted per cut");
  });
});

test("a subtitle URL from the hint-less first list uses the size/hash Stremio sends in its second list request", async () => {
  const engA = englishCues(400, 1), fileA = buildMkv({ cues: engA }), fileB = buildMkv({ cues: englishCues(400, 5), filler: 230 * 1024 });
  const cached = h => ({ ...streamFor(h, 3, "Same.mkv"), name: "[TB+] Torrentio\n4k" });
  const { app } = releaseApp({ files: { [`${hashA}-3`]: fileA, [`${hashB}-3`]: fileB }, streams: [cached(hashB), cached(hashA)], subs: { 42: hebrewSrt(engA, [4550, 2550, 550], [130, 270]) }, env: { HINT_WAIT_MS: "1500" } });
  await withServer(app, async base => {
    const list = async extra => (await (await fetch(`${base}/u/${USER()}/subtitles/series/tt11218290:2:4/${extra}.json`)).json()).subtitles;
    const [first] = await list("filename=Same.mkv");            // what the client keeps
    const pending = fetch(`${base}${localPath(first.url)}`);       // fetched before the second list arrives
    await new Promise(r => setTimeout(r, 300));
    await list(`filename=Same.mkv&videoSize=${fileA.length}&videoHash=0123456789abcdef`);
    assert.equal((await pending).headers.get("x-hebsync-method"), "index", "waited for the hints and matched file A");
  });
});

test("approval is collected and installed by the server even if the page never polls again", async () => {
  const before = [desc("org.hebsync", "https://hebsync.example/manifest.json"), desc("com.stremio.torrentio.addon", "https://torrentio.strem.fun/torbox=0b1f6a2c-3d4e-4f50-8a1b-2c3d4e5f6a7b/manifest.json")];
  const fake = fakeStremio({ addons: before, approveAfter: 2 }), { app } = releaseApp({ files: {}, streams: [], subs: {}, extraFetch: fake.fetchImpl });
  await withServer(app, async base => {
    const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const start = await (await post("/api/link/start", {})).json();   // user opens the link and this page is gone
    for (let i = 0; i < 50 && !fake.state.sets.length; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(fake.state.sets.length, 1, "installed without any further page requests");
    assert.match(fake.state.sets[0][0].transportUrl, /\/u\/[\w-]+\/manifest\.json$/);
    assert.equal((await (await post("/api/link/poll", { session: start.session })).json()).status, "installed", "a page that does come back sees the result");
  });
});


test("an optional Gemini key is checked with Google, then sealed into the personal link", async () => {
  const good = "AIza" + "g".repeat(35), app = createApp({ cache: new MemoryCache(), fetch: async (url, opts) => String(url).includes("generativelanguage") ? new Response("{}", { status: opts?.headers?.["x-goog-api-key"] === good ? 200 : 400 }) : globalThis.fetch(url, opts), env: { RELEASE_SYNC_SECRET: SECRET, PUBLIC_BASE_URL: "https://hebsync.example", RATE_BURST: "100" }, providers: {} });
  await withServer(app, async base => {
    const post = body => fetch(`${base}/api/manual`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ torrentio: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", ...body }) }).then(r => r.json());
    assert.equal((await post({ gemini: "AIza" + "b".repeat(35) })).status, "bad_gemini");
    const ok = await post({ gemini: ` ${good} ` }), cfg = ok.installUrl.split("/u/")[1].split("/")[0];
    assert.ok(!ok.installUrl.includes(good));
    assert.equal(userConfig(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), cfg).gemini, good);
  });
});

test("SubDL runs only on the user's own key: checked, sealed into the link, used for their list, never for public lists", async () => {
  const good = "s".repeat(32), seen = [], app = createApp({ cache: new MemoryCache(), fetch: async (url, opts) => String(url).startsWith("https://api.subdl.com/api/v2/me") ? new Response("{}", { status: opts?.headers?.Authorization === `Bearer ${good}` ? 200 : 403 }) : globalThis.fetch(url, opts), env: { RELEASE_SYNC_SECRET: SECRET, PUBLIC_BASE_URL: "https://hebsync.example", RATE_BURST: "100", AI_VERIFY: "false" },
    providers: { subdl: { search: async ctx => { seen.push(ctx.subdl); return [{ id: "1-2", release: "Show.SubDL" }]; } } } });
  await withServer(app, async base => {
    const post = body => fetch(`${base}/api/manual`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ torrentio: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", ...body }) }).then(r => r.json());
    assert.equal((await post({ subdl: "b".repeat(32) })).status, "bad_subdl");
    const ok = await post({ subdl: good }), cfg = ok.installUrl.split("/u/")[1].split("/")[0];
    assert.ok(!ok.installUrl.includes(good)); assert.equal(ok.setup.subdl, true);
    const list = async path => (await (await fetch(`${base}${path}/subtitles/series/tt1:1:2.json`)).json()).subtitles;
    assert.equal((await list("")).length, 0, "public list skips SubDL");
    assert.equal((await list(`/u/${cfg}`))[0].id, "hebsync-subdl-1-2");
    assert.deepEqual(seen, [good]);
  });
});

test("without TorBox or Real-Debrid, a Gemini or SubDL key still makes a personal, subtitles-only install", async () => {
  const good = "s".repeat(32), app = createApp({ cache: new MemoryCache(), fetch: async (url, opts) => String(url).startsWith("https://api.subdl.com/api/v2/me") ? new Response("{}", { status: opts?.headers?.Authorization === `Bearer ${good}` ? 200 : 403 }) : globalThis.fetch(url, opts), env: { RELEASE_SYNC_SECRET: SECRET, PUBLIC_BASE_URL: "https://hebsync.example", RATE_BURST: "100", AI_VERIFY: "false" },
    providers: { subdl: { search: async () => [{ id: "1-2", release: "Show.SubDL" }] } } });
  await withServer(app, async base => {
    const post = body => fetch(`${base}/api/manual`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(r => r.json());
    assert.equal((await post({})).status, "error", "no debrid and no keys gives nothing to install");
    const ok = await post({ subdl: good }), cfg = ok.installUrl.split("/u/")[1].split("/")[0];
    assert.deepEqual(ok.setup, { debrid: "none", translation: false, subdl: true });
    assert.equal(userConfig(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), cfg).torrentio, null);
    const manifest = await (await fetch(`${base}/u/${cfg}/manifest.json`)).json();
    assert.deepEqual(manifest.resources, ["subtitles"]); assert.equal(manifest.name, "HebSync Personal"); assert.match(manifest.description, /no TorBox or Real-Debrid, translation off \(no Gemini key\), SubDL on/);
    assert.equal(manifest.logo, "https://hebsync.example/logo.png"); assert.equal(manifest.background, "https://hebsync.example/background.png");
    assert.deepEqual((await (await fetch(`${base}/u/${cfg}/stream/series/tt1:1:2.json`)).json()).streams, []);
    const [row] = (await (await fetch(`${base}/u/${cfg}/subtitles/series/tt1:1:2.json`)).json()).subtitles;
    assert.match(row.url, /\/ru\//);
    const served = await fetch(`${base}${new URL(row.url).pathname}`, { redirect: "manual" });
    assert.equal(served.status, 302, "no debrid file to match, so it goes to the reference path"); assert.match(served.headers.get("location"), /\/fix\/.*\/subdl\/1-2\.srt/);
    const redirect = await fetch(`${base}/u/${cfg}/configure`, { redirect: "manual" }); assert.equal(redirect.headers.get("location"), "/configure?current=none&mt=0&sd=1&keep=" + cfg);
  });
});

test("reconnecting from an install keeps the keys left empty", async () => {
  const gemini = "AIza" + "g".repeat(35), subdl = "s".repeat(32), cfg = seal(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), { v: 1, t: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", g: gemini });
  const app = createApp({ cache: new MemoryCache(), fetch: async (url, opts) => String(url).startsWith("https://api.subdl.com/api/v2/me") ? new Response("{}", { status: 200 }) : globalThis.fetch(url, opts), env: { RELEASE_SYNC_SECRET: SECRET, PUBLIC_BASE_URL: "https://hebsync.example", RATE_BURST: "100" }, providers: {} });
  await withServer(app, async base => {
    const redirect = (await fetch(`${base}/u/${cfg}/configure`, { redirect: "manual" })).headers.get("location");
    const keep = new URLSearchParams(redirect.split("?")[1]).get("keep"); assert.equal(keep, cfg);
    const ok = await (await fetch(`${base}/api/manual`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subdl, keep }) })).json();
    assert.deepEqual(ok.setup, { debrid: "torbox", translation: true, subdl: true }, "Gemini key and debrid kept, SubDL added");
  });
});

test("Connect keeps saved keys only for the account that already has that install", async () => {
  const gemini = "AIza" + "g".repeat(35), cfg = seal(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), { v: 1, t: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", g: gemini });
  for (const [has, translation] of [[true, true], [false, false]]) {
    const addons = [desc("com.stremio.torrentio.addon", "https://torrentio.strem.fun/torbox=USERKEY0123456789abcdef/manifest.json"), ...(has ? [desc("org.hebsync", `https://hebsync.example/u/${cfg}/manifest.json`)] : [])];
    const fake = fakeStremio({ addons }), { app } = releaseApp({ files: {}, streams: [], subs: {}, extraFetch: fake.fetchImpl });
    await withServer(app, async base => {
      const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      assert.equal((await connect(base, post, { keep: cfg })).setup.translation, translation);
    });
  }
});

// Dune: Part Three, 2026-12-31: the first English file listed was timed to another release, so the translation made from it, and the Hebrew files checked against it, were served as synced.
const sameTiming = (cues, text) => hebrewSrt(cues, [0], []).replaceAll("שורה", text);
const osv3With = files => ({ search: async () => [], english: async () => Object.keys(files).map(id => ({ id, release: "Movie", provider: "osv3" })), download: async id => files[id] });
const mtFetch = async (url, opts) => { if (!String(url).includes("generativelanguage")) return null; const rows = JSON.parse(JSON.parse(opts.body).contents[0].parts[0].text); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(rows.map(x => ({ i: x.i, t: x.t.replace("right", "נכון").replace("wrong", "שגוי") }))) }] } }] }); };
const movieRef = () => signRef(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), { torrentio: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", h: hashA, i: 3, type: "movie", id: "tt31378509", gemini: "AIza" + "x".repeat(35) });

test("a translation is made from the English subtitle that fits the playing file, not just the first one listed", async () => {
  const eng = englishCues(400, 1), other = englishCues(400, 5);
  const { app } = releaseApp({ files: { [`${hashA}-3`]: buildMkv({ cues: eng }) }, streams: [streamFor(hashA, 3, "Movie.mkv")], subs: {}, extraFetch: mtFetch, providers: { osv3: osv3With({ 1: sameTiming(other, "wrong"), 2: sameTiming(eng, "right") }) } });
  await withServer(app, async base => {
    const res = await fetch(`${base}/rs/${movieRef()}/mt/osv3.1.srt`), text = await res.text();
    assert.equal(res.headers.get("x-hebsync-method"), "index", text.slice(0, 200));
    assert.match(text, /נכון/); assert.doesNotMatch(text, /שגוי/);
  });
});

test("an English reference that contradicts the file's own timing never marks a subtitle as synced", async () => {
  const eng = englishCues(400, 1), other = englishCues(400, 5), wrong = sameTiming(other, "wrong");
  const { app } = releaseApp({ files: { [`${hashA}-3`]: buildMkv({ cues: eng }) }, streams: [streamFor(hashA, 3, "Movie.mkv")], subs: { 42: hebrewSrt(other, [0], []) }, extraFetch: mtFetch, providers: { osv3: osv3With({ 1: wrong }) } });
  await withServer(app, async base => {
    for (const path of ["wizdom/42", "mt/osv3.1"]) { const res = await fetch(`${base}/rs/${movieRef()}/${path}.srt`); assert.match(await res.text(), /HebSync: לא סונכרן/, path); assert.equal(res.headers.get("x-hebsync-status"), "unsynced", path); }
  });
});

test("an OpenSubtitles English file that fits is translated itself, not swapped for a free one that doesn't", async () => {
  const eng = englishCues(400, 1), other = englishCues(400, 5);
  const { app } = releaseApp({ files: { [`${hashA}-3`]: buildMkv({ cues: eng }) }, streams: [streamFor(hashA, 3, "Movie.mkv")], subs: {}, extraFetch: mtFetch, providers: { osv3: osv3With({ 1: sameTiming(other, "wrong") }), opensubtitles: { search: async () => [], reference: async () => null, download: async () => sameTiming(eng, "right") } } });
  await withServer(app, async base => {
    const res = await fetch(`${base}/rs/${movieRef()}/mt/opensubtitles.9.srt`), text = await res.text();
    assert.equal(res.headers.get("x-hebsync-method"), "index", text.slice(0, 200)); assert.doesNotMatch(text, /שגוי/);
  });
});

test("without an English track, a built-in track in any language gives the timing", async () => {
  const eng = englishCues(400, 1), tracks = [{ number: 1, type: 1, codec: "V" }, { number: 11, lang: "ger" }];
  const { app } = releaseApp({ files: { [`${hashA}-3`]: buildMkv({ cues: eng, tracks }) }, streams: [streamFor(hashA, 3, "Movie.mkv")], subs: { 42: hebrewSrt(eng, [3000], []) } });
  await withServer(app, async base => { const res = await fetch(`${base}/rs/${movieRef()}/wizdom/42.srt`); await res.text(); assert.equal(res.headers.get("x-hebsync-method"), "index"); });
});

test("fake uploads and trailers are not listed as sources", () => {
  const fake = filename => fakeStream({ behaviorHints: { filename } });
  for (const name of ["readme.mkv", "ReadMe.mp4", "Dune Part 3  (2026) Official Teaser Trailer - Ultra HD.mov"]) assert.ok(fake(name), name);
  for (const name of ["Dune.Part.Three.2026.HDCAM.mkv", "Trailer.Park.Boys.S01E01.mkv", "Read.My.Lips.2001.mkv", "Reading.mkv", undefined]) assert.ok(!fake(name), name);
});

// Hebrew timed to an English file that drifts back and forth against the playing file (Dune: Part Three on SubDL).
const drifting = () => {
  const eng = englishCues(400, 1).map((c, i) => ({ ...c, text: `alpha${i} beta${i} gamma${i} delta${i}` })), off = t => 60000 + 40000 * Math.sin(t / 200000);
  const bad = eng.map(c => { const start = c.start + off(c.start); return { start, end: start + c.end - c.start, text: c.text }; });
  const srt = (cues, text) => serializeSrt(cues.map((c, i) => ({ ...c, text: text ? `${text} ${i}` : c.text })));
  return { eng, bad, srt };
};
test("Hebrew with drifting timing moves onto the file's timing through the English it was timed to", async () => {
  const { eng, bad, srt } = drifting();
  const { app } = releaseApp({ files: { [`${hashA}-3`]: buildMkv({ cues: eng }) }, streams: [streamFor(hashA, 3, "Movie.mkv")], subs: { 42: srt(bad, "שורה") }, providers: { osv3: osv3With({ 1: srt(bad), 2: srt(eng) }) } });
  await withServer(app, async base => {
    const res = await fetch(`${base}/rs/${movieRef()}/wizdom/42.srt`), out = parseSrt(await res.text());
    assert.equal(res.headers.get("x-hebsync-method"), "bridge"); assert.equal(out.length, 400);
    const at = i => out.find(c => c.text.endsWith(`שורה ${i}`)).start; for (const i of [0, 57, 200, 311, 399]) assert.ok(Math.abs(at(i) - eng[i].start) < 700, `line ${i} is ${at(i) - eng[i].start} ms off`);
  });
});
test("retime keeps cues it has no anchors for, and never overlaps the next cue", () => {
  const cues = [{ start: 0, end: 5000, text: "a" }, { start: 6000, end: 9000, text: "b" }];
  assert.deepEqual(retime(cues, []), cues); assert.deepEqual(textAnchors([], []), []);
  assert.deepEqual(retime(cues, [[0, 1000], [6000, 4000]]).map(c => [c.start, c.end]), [[1000, 4000], [4000, 7000]]);
});
test("adverts from another copy are dropped, a line that is only worded differently stays", () => {
  const line = (i, text) => ({ start: i * 4000, end: i * 4000 + 3000, text }), film = Array.from({ length: 30 }, (_, i) => line(i, `alpha${i} bravo${i} charlie${i} delta${i}`)), copy = film.map((c, i) => i >= 10 && i < 20 ? line(i, "place your bet and win") : i === 25 ? line(i, "same thing said otherwise") : c), hebrew = copy.map((c, i) => ({ ...c, text: `שורה ${i}` }));
  const kept = dropUnspoken(hebrew, textAnchors(copy, film), copy, film).map(c => Number(c.text.split(" ")[1]));
  assert.deepEqual(kept, [...Array(10).keys(), ...Array.from({ length: 10 }, (_, i) => i + 20)]);
  const drop = (from, to, lines) => { const left = dropUnspoken(film, textAnchors(from, to), from, to, lines); return film.map((c, i) => left.includes(c) ? -1 : i).filter(i => i >= 0); };
  assert.deepEqual(drop(film.map((c, i) => i >= 12 && i < 15 ? line(i, "place your bet") : c), film), [12, 13, 14], "a short advert break between real lines");
  assert.deepEqual(drop(film, film.filter((_, i) => i < 10 || i >= 20), film), [], "the film speaks where the English file has a hole");
});
test("the list keeps the subtitle that fits the playing file and drops a known misfit", async () => {
  const eng = englishCues(400, 1), other = englishCues(400, 5), file = buildMkv({ cues: eng }), stream = { ...streamFor(hashA, 3, "Movie.mkv"), name: "[TB+] Torrentio" };
  const { app, refCalls } = releaseApp({ files: { [`${hashA}-3`]: file }, streams: [stream], subs: { 41: hebrewSrt(other, [0], []), 42: hebrewSrt(eng, [3000], []) } });
  await withServer(app, async base => {
    const list = async extra => (await (await fetch(`${base}/u/${USER()}/subtitles/movie/tt31378509/${extra}.json`)).json()).subtitles.map(x => x.id);
    assert.deepEqual(await list("filename=Movie.mkv"), ["hebsync-wizdom-41", "hebsync-wizdom-42"], "unknown file: order unchanged");
    assert.deepEqual(await list(`filename=Movie.mkv&videoSize=${file.length}`), ["hebsync-wizdom-42"]);
    assert.equal(refCalls.length, 0, "ordering the list never looks up OpenSubtitles references");
  });
});

test("the list leads with the fuller subtitle and shows two versions of the same cut once", async () => {
  const eng = englishCues(400, 1), file = buildMkv({ cues: eng }), stream = { ...streamFor(hashA, 3, "Movie.mkv"), name: "[TB+] Torrentio" }, srt = (cues, text) => serializeSrt(cues.map((c, i) => ({ ...c, text: `${text} ${i}` })));
  const { app } = releaseApp({ files: { [`${hashA}-3`]: file }, streams: [stream], subs: { 41: srt(eng.filter((_, i) => i % 4), "חסר"), 42: srt(eng, "מלא"), 43: srt(eng, "נוסח") } });
  await withServer(app, async base => {
    const { subtitles } = await (await fetch(`${base}/u/${USER()}/subtitles/movie/tt31378509/filename=Movie.mkv&videoSize=${file.length}.json`)).json();
    assert.deepEqual(subtitles.map(x => x.id), ["hebsync-wizdom-42"]);
  });
});
test("the credit comes 10 seconds before the first line, or in the first empty space after an early start", () => {
  const at = starts => parseSrt(addCredit(serializeSrt(starts.map(s => ({ start: s, end: s + 2000, text: "שורה" }))))).filter(c => c.text.includes("HebSync add-on")).map(c => c.start);
  assert.deepEqual(at([46000]), [36000]); assert.deepEqual(at([2000, 9000, 14000, 30000]), [16500]); assert.deepEqual(at(Array.from({ length: 120 }, (_, i) => i * 3000)), []);
});
test("files in the user's TorBox library lead the streams, also when Torrentio has none", async () => {
  const file = (id, name) => ({ id, size: 5e9 + id, short_name: name }), list = [{ id: 7, hash: hashA, files: [file(1, "Dune.Part.Three.2026.1080p.CAM.mkv"), file(2, "Dune.Part.Two.2024.1080p.mkv"), file(3, "Dune.Part.Three.2026.nfo"), file(4, "Show.S01E02.1080p.mkv"), file(5, "Show.S01E03.1080p.mkv")] }];
  const extraFetch = async url => { const u = String(url); if (u.includes("v3-cinemeta")) return Response.json({ meta: u.includes("/series/") ? { name: "Show", year: "2020–" } : { name: "Dune: Part Three", year: "2026" } }); if (u.includes("/mylist")) return Response.json({ success: true, data: list }); if (u.includes("/requestdl")) return Response.json({ success: true, data: `https://tb.example/${new URL(u).searchParams.get("file_id")}` }); };
  const { app } = releaseApp({ files: {}, streams: [], subs: {}, extraFetch }), key = "11111111-2222-4333-8444-555555555555";
  await withServer(app, async base => {
    const cfg = `/u/${seal(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), { v: 1, t: `https://torrentio.strem.fun/torbox=${key}` })}`;
    const get = async p => (await (await fetch(`${base}${cfg}/stream/${p}.json`)).json()).streams.map(s => s.behaviorHints.filename);
    assert.deepEqual(await get("movie/tt31378509"), ["Dune.Part.Three.2026.1080p.CAM.mkv"]); assert.deepEqual(await get("series/tt0000001:1:2"), ["Show.S01E02.1080p.mkv"]);
  });
});
test("a fill that fails is not started again on every request", async () => {
  const eng = englishCues(400, 1), heb = serializeSrt(eng.map((c, i) => ({ ...c, text: `שורה ${i}` })).filter((_, i) => i % 5 !== 2)); let searches = 0;
  const { app } = releaseApp({ files: { [`${hashA}-3`]: buildMkv({ cues: eng }) }, streams: [streamFor(hashA, 3, "Movie.mkv")], subs: { 42: heb }, extraFetch: mtFetch, providers: { osv3: { ...osv3With({}), english: async () => { searches++; return []; } } } });
  await withServer(app, async base => {
    for (let i = 0; i < 3; i++) assert.equal(parseSrt(await (await fetch(`${base}/rs/${movieRef()}/wizdom/42.srt`)).text()).length, 321);
    assert.equal(searches, 1);
  });
});
test("lines the Hebrew leaves out come from the translation that fits the file", async () => {
  const eng = englishCues(400, 1), srt = (cues, text) => serializeSrt(cues.map((c, i) => ({ ...c, text: `${text} ${i}` }))), missing = i => i % 5 === 2;
  const heb = serializeSrt(eng.map((c, i) => ({ ...c, text: `שורה ${i}` })).filter((_, i) => !missing(i)));
  const { app } = releaseApp({ files: { [`${hashA}-3`]: buildMkv({ cues: eng }) }, streams: [streamFor(hashA, 3, "Movie.mkv")], subs: { 42: heb }, extraFetch: mtFetch, providers: { osv3: osv3With({ 1: srt(eng, "right") }) } });
  await withServer(app, async base => {
    const out = parseSrt(await (await fetch(`${base}/rs/${movieRef()}/wizdom/42.srt`)).text());
    assert.equal(out.length, 400); assert.match(out[2].text, /נכון 2/); assert.match(out[3].text, /שורה 3/); assert.ok(Math.abs(out[2].start - eng[2].start) < 50);
  });
});
test("filling never overlaps, and skips a line that is already there at a slightly different time", () => {
  const cues = [{ start: 1000, end: 3000, text: "שלום לכולם" }, { start: 9000, end: 11000, text: "להתראות" }];
  const { cues: out, added } = fillGaps(cues, [{ start: 4000, end: 5000, text: "שלום לכולם" }, { start: 6000, end: 9200, text: "משפט חדש" }, { start: 9100, end: 10900, text: "כבר מכוסה" }, { start: 12000, end: 13000, text: "untranslated" }]);
  assert.equal(added, 1); assert.deepEqual(out.map(c => [c.start, c.end]), [[1000, 3000], [6000, 9000], [9000, 11000]]);
  assert.equal(fillGaps(cues, [{ start: 6000, end: 8000, text: "משפט חדש" }], cues).added, 0, "nothing is added where the file is silent");
  const two = fillGaps([], [{ start: 0, end: 4000, text: "ראשון" }, { start: 2000, end: 6000, text: "שני" }]).cues; assert.ok(two.length === 1 || two[0].end <= two[1].start, "added lines do not overlap each other");
  assert.equal(lineCoverage(cues, cues), 1); assert.equal(lineCoverage([...cues, { start: 20000, end: 21000 }], cues), 2 / 3);
  assert.ok(sameCut(cues, out)); assert.ok(!sameCut(cues, [{ start: 5000, end: 6000, text: "x" }]));
});
test("when the played file can't be identified, a subtitle timed to some English file says so", async () => {
  const eng = englishCues(400, 1);
  const { app } = releaseApp({ files: {}, streams: [], subs: { 42: hebrewSrt(eng, [0], []) }, reference: sameTiming(eng, "right"), providers: { osv3: osv3With({ 1: sameTiming(eng, "right") }) } });
  await withServer(app, async base => {
    const { subtitles } = await (await fetch(`${base}/u/${USER()}/subtitles/movie/tt31378509/filename=Movie.mkv&videoSize=999.json`)).json(), row = subtitles.find(x => x.id === "hebsync-wizdom-42");
    const get = async url => (await fetch(base + url)).text(), first = await fetch(base + new URL(row.url).pathname, { redirect: "manual" }), to = new URL(first.headers.get("location"));
    assert.match(await get(to.pathname + to.search), /הקובץ לא זוהה/); assert.doesNotMatch(await get(to.pathname + to.search.replace("&unmatched=1", "")), /הקובץ לא זוהה/);
  });
});
