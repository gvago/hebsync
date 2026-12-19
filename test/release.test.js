import test from "node:test";
import assert from "node:assert/strict";
import { readMkvIndex } from "../src/mkv.js";
import { createRangeReader } from "../src/range.js";
import { normalizeTorrentio, releaseConfig, seal, signRef, userConfig, verifyRef } from "../src/release.js";
import { createApp } from "../src/app.js";
import { parseSrt } from "../src/srt.js";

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
      calls.cdn++; const file = files[u.pathname.split("/").pop()]; if (!file) return new Response("nf", { status: 404 });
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
  ["no English text track", { tracks: [{ number: 1, type: 1, codec: "V" }, { number: 11, lang: "ger" }, { number: 12, lang: "eng", codec: "S_HDMV/PGS" }] }, "no_english_text_track"],
  ["only a forced English track", { tracks: [{ number: 11, lang: "eng", forced: true }] }, "no_english_text_track"],
  ["missing Cues", { withCues: false }, "no_cues"],
  ["English track not indexed", { cueTrack: 1 }, "english_track_not_indexed"],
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
test("only Torrentio TorBox configs or bare TorBox keys are accepted", () => {
  assert.equal(normalizeTorrentio(`${TB}/manifest.json`), TB);
  assert.equal(normalizeTorrentio("stremio://torrentio.strem.fun/sort=qualitysize|torbox=SECRETKEY0123456789abcdef/manifest.json"), "https://torrentio.strem.fun/sort=qualitysize|torbox=SECRETKEY0123456789abcdef");
  assert.equal(normalizeTorrentio("SECRETKEY0123456789abcdef"), TB);
  for (const bad of ["https://evil.example/torbox=SECRETKEY0123456789abcdef", "http://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", "https://torrentio.strem.fun/realdebrid=SECRETKEY0123456789abcdef", "https://u:p@torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef?x=1", "https://torrentio.strem.fun/a/b/torbox=SECRETKEY0123456789abcdef", "short"]) assert.equal(normalizeTorrentio(bad), null, bad);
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
function releaseApp({ files, streams, subs, reference = null, env = {}, net: netOpts = {} }) {
  const net = fakeNet({ files, streams, ...netOpts }), refCalls = [];
  const realFetch = globalThis.fetch, appFetch = (url, opts) => new URL(url).hostname === "127.0.0.1" ? realFetch(url, opts) : net.fetchImpl(url, opts);
  const app = createApp({ cache: new MemoryCache(), fetch: appFetch, env: { RELEASE_SYNC_SECRET: SECRET, RELEASE_SYNC_HOSTS: "tb.example", PUBLIC_BASE_URL: "https://hebsync.example", AI_VERIFY: "false", RATE_BURST: "100", ...env },
    providers: { wizdom: { search: async () => Object.keys(subs).map(id => ({ id, release: "Sweetpea S02E04 NOW WEB-DL", provider: "wizdom" })), download: async id => subs[id] }, opensubtitles: { search: async () => [], reference: async ctx => { refCalls.push(ctx); return reference; }, download: async () => "" } } });
  return { app, net, refCalls };
}
const localPath = url => url.replace("https://hebsync.example", "");

test("configure issues a personal install link; only valid configs list file-identified streams with bound subtitles", async () => {
  const { app } = releaseApp({ files: {}, streams: [streamFor(hashA, 3, "Same.mkv"), { name: "p2p", infoHash: hashB }], subs: { 42: "" } });
  await withServer(app, async base => {
    const plain = await (await fetch(`${base}/manifest.json`)).json();
    assert.equal(plain.behaviorHints.configurable, true); assert.deepEqual(plain.resources, ["subtitles"]);
    assert.equal((await fetch(`${base}/configure`)).status, 200);
    const bad = await fetch(`${base}/configure`, { method: "POST", body: new URLSearchParams({ torrentio: "https://evil.example/torbox=SECRETKEY0123456789abcdef" }) });
    assert.equal(bad.status, 400);
    const page = await (await fetch(`${base}/release/configure`, { method: "POST", body: new URLSearchParams({ torrentio: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef/manifest.json" }) })).text();
    const install = page.match(/value="(https:\/\/hebsync\.example\/u\/[\w-]+\/manifest\.json)"/)[1];
    assert.ok(!page.includes("SECRETKEY"), "configure response never echoes the key");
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
    const out = parseSrt(text), input = parseSrt(srt);
    assert.equal(out.length, input.length);
    out.forEach((c, i) => assert.equal(c.text, input[i].text));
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
    assert.equal(res.headers.get("x-hebsync-method"), "timeout"); assert.match(await res.text(), /HebSync: לא סונכרן/);
  });
});
