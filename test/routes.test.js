import test from "node:test";
import assert from "node:assert/strict";
import { addUnsyncedNotice, createApp, validateFixParams } from "../src/app.js";

async function withServer(app, fn) { const server = app.listen(0, "127.0.0.1"); await new Promise(r => server.once("listening", r)); try { await fn(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise(r => server.close(r)); } }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
class MemoryCache { constructor() { this.map = new Map(); } async get(key) { return this.map.get(key) ?? null; } async set(key, value) { this.map.set(key, value); } }
const selectedSrt = "1\n00:00:02,000 --> 00:00:03,000\nשלום\n";
const referenceSrt = "1\n00:00:03,000 --> 00:00:04,000\nhello\n";
function slowAlignmentApp(cache, delay = 15) { return createApp({ cache, env: { SERVE_TIMEOUT_MS: "20", AI_VERIFY: "false" }, align: async () => { await sleep(delay); return { accepted: true, a: 1, b: 1000, residualMs: 0, coverage: 1, anchorOk: true, reason: "accepted" }; }, providers: { wizdom: { download: async () => selectedSrt }, opensubtitles: { search: async () => [], reference: async () => { await sleep(10); return { id: "ref" }; }, download: async () => referenceSrt } } }); }

test("B2 validates all fix parameters", () => {
  assert.equal(validateFixParams({ videoHash: "0123456789abcdef", videoSize: "1234", provider: "wizdom", subId: "42" }), true);
  assert.equal(validateFixParams({ videoHash: "0123456789abcdef", videoSize: "1234", provider: "ktuvit", subId: "A".repeat(64) }), true);
  for (const bad of [
    { videoHash: "../../etc", videoSize: "1", provider: "wizdom", subId: "1" },
    { videoHash: "0123456789abcdef", videoSize: "1", provider: "evil", subId: "1" },
    { videoHash: "0123456789abcdef", videoSize: "1", provider: "wizdom", subId: "https://evil" },
    { videoHash: "0123456789abcdef", videoSize: "1", provider: "ktuvit", subId: "../evil" }
  ]) assert.equal(validateFixParams(bad), false);
});

test("unsynced notice is always inserted, including before an early cue",()=>{const normal=addUnsyncedNotice("1\n00:00:02,500 --> 00:00:03,000\nשלום\n"),early=addUnsyncedNotice("1\n00:00:01,200 --> 00:00:02,000\nשלום\n"),boundary=addUnsyncedNotice("1\n00:00:01,500 --> 00:00:02,000\nשלום\n");for(const output of [normal,early,boundary]){assert.match(output,/^1\n00:00:00,000 --> /);assert.match(output,/HebSync: לא סונכרן, מוגש כפי שהוא/);}}); // Skipping the notice for early cues hid silent fallbacks from the user, so every unsynced serve now carries it.

test("hash matched candidates sort before higher filename similarity",async()=>{const providers={opensubtitles:{search:async()=>[{id:"1",release:"Other",provider:"opensubtitles",hashMatch:true}]},wizdom:{search:async()=>[{id:"2",release:"Matrix Perfect Release",provider:"wizdom",hashMatch:false}]}};await withServer(createApp({providers,env:{MAX_CANDIDATES:"2"}}),async base=>{const body=await(await fetch(`${base}/subtitles/movie/tt0133093/videoHash=0123456789abcdef&videoSize=1&filename=Matrix.Perfect.Release.mkv.json`)).json();assert.match(body.subtitles[0].id,/opensubtitles-1$/);});});

test("manifest list degradation health and invalid fix are valid fast responses", async () => {
  const app = createApp({ providers: { opensubtitles: { search: () => { throw new Error("offline"); } }, wizdom: { search: async () => [], download: async () => "1\n00:00:01,000 --> 00:00:02,000\nשלום\n" } } });
  await withServer(app, async base => {
    const manifest = await (await fetch(`${base}/manifest.json`)).json(); assert.equal(manifest.id, "org.hebsync");
    const listed = await (await fetch(`${base}/subtitles/movie/tt1234567/filename=test.mkv.json`)).json(); assert.deepEqual(listed, { subtitles: [], cacheMaxAge: 1800 });
    const invalid = await fetch(`${base}/fix/no/1/wizdom/1.srt`); assert.equal(invalid.status, 400); assert.match(invalid.headers.get("content-type"), /text\/plain/);
    const fallback = await fetch(`${base}/fix/0123456789abcdef/123/wizdom/42.srt`); assert.equal(fallback.status, 200); const fallbackBody = await fallback.text(); assert.match(fallbackBody, /HebSync: לא סונכרן/, "a failed sync is not told to wait"); assert.match(fallbackBody, /00:00:01,000 --> 00:00:02,000\n\u202bשלום/); assert.equal(fallback.headers.get("x-hebsync-status"), "unsynced");
    const cachedFallback = await fetch(`${base}/fix/0123456789abcdef/123/wizdom/42.srt`); assert.equal(cachedFallback.status, 200); assert.equal(cachedFallback.headers.get("x-hebsync-status"), "unsynced");
    const health = await (await fetch(`${base}/health`)).json(); assert.equal(health.status, "ok");
  });
});

test("late accepted alignment replaces a timed-out unsynced response consistently", async () => {
  await withServer(slowAlignmentApp(new MemoryCache()), async base => {
    const url = `${base}/fix/0123456789abcdef/123/wizdom/77.srt?imdbId=tt0133093`;
    const first = await fetch(url);
    assert.equal(first.headers.get("x-hebsync-status"), "unsynced");
    assert.match(await first.text(), /הסנכרון עוד רץ/); assert.equal(first.headers.get("cache-control"), "no-store", "a still-syncing answer is never cached by the player");
    await sleep(40);
    const second = await fetch(url);
    assert.equal(second.headers.get("x-hebsync-status"), null);
    assert.match(await second.text(), /00:00:03,000 --> 00:00:04,000/);
  });
});

test("a timeout marker cannot permanently shadow a later successful alignment", async () => {
  const cache = new MemoryCache();
  await withServer(slowAlignmentApp(cache), async base => {
    const url = `${base}/fix/0123456789abcdef/123/wizdom/78.srt?imdbId=tt0133093`;
    const first = await fetch(url);
    assert.equal(first.headers.get("x-hebsync-status"), "unsynced");
    await first.text();
    await sleep(40);
    const second = await fetch(url);
    assert.equal(second.headers.get("x-hebsync-status"), null);
    assert.doesNotMatch(await second.text(), /לא סונכרן|הסנכרון עוד רץ/);
  });
});

test("a subtitle is downloaded once and reused across releases", async () => {
  let downloads = 0;
  const app = createApp({ cache: new MemoryCache(), env: { AI_VERIFY: "false" }, providers: { wizdom: { download: async () => { downloads++; return selectedSrt; } }, opensubtitles: { search: async () => [], reference: async () => null } } });
  await withServer(app, async base => {
    for (const hash of ["0123456789abcdef", "fedcba9876543210"]) assert.equal((await fetch(`${base}/fix/${hash}/1000/wizdom/42.srt`)).status, 200);
  });
  assert.equal(downloads, 1);
});

test("rate limits trust CF-Connecting-IP only from Cloudflare addresses", async () => {
  const app = createApp({ cache: new MemoryCache(), env: { AI_VERIFY: "false", RATE_BURST: "1", RATE_PER_MINUTE: "1" }, providers: { wizdom: { download: async () => selectedSrt }, opensubtitles: { search: async () => [], reference: async () => null } } });
  await withServer(app, async base => {
    const hit = (via, client, id = client.replace(/\./g, "")) => fetch(`${base}/fix/0123456789abcdef/1000/wizdom/${id}.srt`, { headers: { "X-Forwarded-For": via, "CF-Connecting-IP": client } }).then(r => r.status);
    assert.equal(await hit("173.245.48.1", "1.1.1.1"), 200);
    assert.equal(await hit("173.245.48.1", "2.2.2.2"), 200, "two visitors behind Cloudflare get separate limits");
    assert.equal(await hit("9.9.9.9", "3.3.3.3"), 200);
    assert.equal(await hit("9.9.9.9", "4.4.4.4"), 429, "a forged header from outside Cloudflare is ignored");
    assert.equal(await hit("9.9.9.9", "4.4.4.4", "3333"), 200, "a file already in the cache is never refused");
  });
});

test("the manifest carries a logo and a backdrop the server itself serves", async () => {
  const app = createApp({ cache: new MemoryCache(), env: { AI_VERIFY: "false", PUBLIC_BASE_URL: "https://hs.example" }, providers: {} });
  await withServer(app, async base => {
    const manifest = await (await fetch(`${base}/manifest.json`)).json();
    assert.equal(manifest.logo, "https://hs.example/logo.png");
    assert.equal(manifest.background, "https://hs.example/background.png");
    for (const path of ["/logo.png", "/background.png"]) {
      const image = await fetch(`${base}${path}`);
      assert.equal(image.status, 200);
      assert.equal(image.headers.get("content-type"), "image/png");
    }
  });
});

test("the English reference comes from a free source before spending OpenSubtitles quota", async () => {
  const used = [];
  const fit = { accepted: true, a: 1, b: 1000, residualMs: 0, coverage: 1, anchorOk: true, reason: "accepted" };
  const app = createApp({ cache: new MemoryCache(), env: { AI_VERIFY: "false" }, align: async () => fit, providers: {
    wizdom: { download: async () => selectedSrt },
    opensubtitles: { search: async () => [], reference: async () => ({ id: "9", hashMatch: false }), download: async () => { used.push("opensubtitles"); return referenceSrt; } },
    osv3: { english: async () => [{ id: "5", release: "Other" }, { id: "6", release: "Show S01E01 WEB" }], download: async id => { used.push(`osv3:${id}`); return referenceSrt; } } } });
  await withServer(app, async base => {
    const res = await fetch(`${base}/fix/0123456789abcdef/1000/wizdom/42.srt?imdbId=tt1&season=1&episode=1&filename=Show.S01E01.WEB.mkv`);
    assert.equal(res.status, 200);
    assert.notEqual(res.headers.get("x-hebsync-status"), "unsynced");
  });
  assert.deepEqual(used, ["osv3:6"], "picks the free reference closest to the filename and never touches the OpenSubtitles quota");
});

test("a hash-matched OpenSubtitles reference still wins, and a failed download falls through to the next source", async () => {
  const used = [];
  const fit = { accepted: true, a: 1, b: 1000, residualMs: 0, coverage: 1, anchorOk: true, reason: "accepted" };
  const app = createApp({ cache: new MemoryCache(), env: { AI_VERIFY: "false" }, align: async () => fit, providers: {
    wizdom: { download: async () => selectedSrt },
    opensubtitles: { search: async () => [], reference: async () => ({ id: "9", hashMatch: true }), download: async () => { used.push("opensubtitles"); throw new Error("OpenSubtitles download quota exhausted"); } },
    subdl: { english: async () => [{ id: "1-2", release: "x" }], download: async () => { used.push("subdl"); return referenceSrt; } } } });
  await withServer(app, async base => assert.equal((await fetch(`${base}/fix/0123456789abcdef/1000/wizdom/42.srt?imdbId=tt1`)).status, 200));
  assert.deepEqual(used, ["opensubtitles", "subdl"]);
});

test("each source's best match gets a list slot before any second-best", async () => {
  const { diverse } = await import("../src/app.js");
  const rows = ["w1", "w2", "w3", "o1", "s1", "w4"].map(id => ({ id, provider: id[0] }));
  assert.deepEqual(diverse(rows, 4).map(x => x.id), ["w1", "o1", "s1", "w2"]);
});

test("OpenSubtitles entries leave the list once the day's downloads are spent", async () => {
  let spent = false;
  const app = createApp({ cache: new MemoryCache(), env: { AI_VERIFY: "false" }, providers: { wizdom: { search: async () => [{ id: "1", release: "w" }] }, opensubtitles: { search: async () => [{ id: "2", release: "o" }], exhausted: () => spent } } });
  await withServer(app, async base => {
    const ids = async () => (await (await fetch(`${base}/subtitles/movie/tt1/filename=a.mkv.json`)).json()).subtitles.map(x => x.id).sort();
    assert.deepEqual(await ids(), ["hebsync-opensubtitles-2", "hebsync-wizdom-1"]);
    spent = true;
    assert.deepEqual(await ids(), ["hebsync-wizdom-1"]);
  });
});

test("lists answer without extras, allow cross-origin use, label how each entry is timed, and carry cache headers", async () => {
  const app = createApp({ cache: new MemoryCache(), env: { AI_VERIFY: "false" }, providers: { wizdom: { search: async () => [{ id: "1", release: "W" }] }, opensubtitles: { search: async () => [{ id: "2", release: "O", hashMatch: true }] } } });
  await withServer(app, async base => {
    const bare = await fetch(`${base}/subtitles/series/tt0903747:1:1.json`), body = await bare.json();
    assert.equal(bare.status, 200);
    assert.equal(bare.headers.get("access-control-allow-origin"), "*");
    assert.equal(bare.headers.get("cache-control"), "public, max-age=1800");
    assert.deepEqual(body.subtitles.map(x => x.label), ["✅ תואם לקובץ · O", "🔧 מסונכרן אוטומטית · W"], "an exact-file match comes first");
    assert.equal((await fetch(`${base}/manifest.json`)).headers.get("cache-control"), "public, max-age=3600");
  });
});

test("served Hebrew drops credit lines and gets one right-to-left layout", async () => {
  const pre = "1\n00:00:01,000 --> 00:00:02,000\nתורגם ע\"י צוות Qsubs\n\n2\n00:00:03,000 --> 00:00:04,000\n...אני לא יודע\n\n3\n00:00:05,000 --> 00:00:06,000\n- ?באמת\n- !כן\n";
  const app = createApp({ cache: new MemoryCache(), env: { AI_VERIFY: "false" }, providers: { wizdom: { download: async () => pre }, opensubtitles: { search: async () => [], reference: async () => null } } });
  await withServer(app, async base => {
    const text = await (await fetch(`${base}/fix/0123456789abcdef/1000/wizdom/7.srt`)).text();
    assert.doesNotMatch(text, /Qsubs/);
    assert.match(text, /\u202bאני לא יודע\.\.\./);
    assert.match(text, /\u202b- באמת\?\n\u202b- כן!/);
    assert.match(text, /HebSync: לא סונכרן/, "the unsynced notice survives the credit filter");
  });
});

test("with the user's Gemini key, an English subtitle is translated once, listed last, and shared", async () => {
  const { releaseConfig, seal } = await import("../src/release.js");
  const SECRET = "m".repeat(32), gemini = "AIza" + "x".repeat(35), english = "1\n00:00:01,000 --> 00:00:02,000\n(WHISPERS) Hello there\n\n2\n00:00:03,000 --> 00:00:04,000\nGoodbye\n";
  let geminiCalls = 0;
  const fakeFetch = async (url, opts) => { if (String(url).includes("generativelanguage")) { geminiCalls++; const rows = JSON.parse(JSON.parse(opts.body).contents[0].parts[0].text); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(rows.map(r => ({ i: r.i, t: `עב:${r.t}` }))) }] } }] }); } return globalThis.fetch(url, opts); };
  const app = createApp({ cache: new MemoryCache(), fetch: fakeFetch, env: { AI_VERIFY: "false", RELEASE_SYNC_SECRET: SECRET, PUBLIC_BASE_URL: "http://x" }, providers: { osv3: { english: async () => [{ id: "55", release: "Show.WEB" }], download: async () => english } } });
  const cfg = seal(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), { v: 1, t: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", g: gemini });
  await withServer(app, async base => {
    const list = await (await fetch(`${base}/u/${cfg}/subtitles/series/tt1:1:1/filename=a.mkv.json`)).json();
    assert.equal(list.subtitles.length, 1); assert.equal(list.subtitles[0].id, "hebsync-mt-osv3.55"); assert.match(list.subtitles[0].label, /תרגום מכונה/);
    assert.ok(!list.subtitles[0].url.includes(gemini), "the key travels only sealed");
    await new Promise(r => setTimeout(r, 50)); // no human Hebrew subtitle, so translation starts ahead of time
    const plainList = await (await fetch(`${base}/subtitles/series/tt1:1:1/filename=a.mkv.json`)).json();
    assert.deepEqual(plainList.subtitles.map(s => s.id), ["hebsync-mt-osv3.55"], "a translation someone already made is listed for everyone");
    const text = await (await fetch(`${base}/fix/0123456789abcdef/1000/mt/osv3.55.srt`)).text();
    assert.match(text, /עב:Hello there/, "hearing-impaired tags are dropped before translating; the cached translation serves the public path too");
    assert.equal(geminiCalls, 1);
  });
});

test("a translation that isn't ready yet gives the player a notice, then the real subtitle once it is cached", async () => {
  const { releaseConfig, seal } = await import("../src/release.js");
  const SECRET = "m".repeat(32), gemini = "AIza" + "x".repeat(35), english = "1\n00:00:01,000 --> 00:00:02,000\nHello\n";
  let calls = 0;
  const fakeFetch = async (url, opts) => {
    if (!String(url).includes("generativelanguage")) throw new Error("unexpected fetch");
    if (++calls === 1) return Response.json({ error: { code: 429, details: [{ retryDelay: "1s" }] } }, { status: 429 });
    const rows = JSON.parse(JSON.parse(opts.body).contents[0].parts[0].text);
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(rows.map(r => ({ i: r.i, t: "שלום" }))) }] } }] });
  };
  const app = createApp({ mtWaitMs: 50, cache: new MemoryCache(), fetch: fakeFetch, env: { HINT_WAIT_MS: "0", AI_VERIFY: "false", RELEASE_SYNC_SECRET: SECRET, PUBLIC_BASE_URL: "http://x" }, providers: { osv3: { english: async () => [{ id: "55", release: "Show.WEB" }], download: async () => english } } });
  const cfg = seal(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), { v: 1, t: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", g: gemini });
  await withServer(app, async base => {
    const [row] = (await (await fetch(`${base}/u/${cfg}/subtitles/series/tt1:1:1/filename=a.mkv.json`)).json()).subtitles;
    const first = await fetch(`${base}${new URL(row.url).pathname}`);
    assert.equal(first.status, 200); assert.match(await first.text(), /בהכנה/, "a rate-limited first try is waited out, not shown as nothing");
    await new Promise(r => setTimeout(r, 1300));
    assert.match(await (await fetch(`${base}${new URL(row.url).pathname}`)).text(), /שלום/);
    assert.equal(calls, 2);
  });
});

test("translation falls back to the episode's other English subtitle when the listed one can't be downloaded", async () => {
  const { releaseConfig, seal } = await import("../src/release.js");
  const SECRET = "m".repeat(32), gemini = "AIza" + "x".repeat(35), english = "1\n00:00:01,000 --> 00:00:02,000\nHello\n";
  const fakeFetch = async (url, opts) => { const rows = JSON.parse(JSON.parse(opts.body).contents[0].parts[0].text); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(rows.map(r => ({ i: r.i, t: "שלום" }))) }] } }] }); };
  let osv3Up = true;
  const app = createApp({ mtWaitMs: 2000, cache: new MemoryCache(), fetch: fakeFetch, env: { HINT_WAIT_MS: "0", AI_VERIFY: "false", RELEASE_SYNC_SECRET: SECRET, PUBLIC_BASE_URL: "http://x" }, providers: {
    osv3: { english: async () => [{ id: "55", release: "Show.WEB" }], download: async () => { if (!osv3Up) throw new Error("osv3 down"); return english; } },
    subdl: { english: async () => [{ id: "1-2", release: "Show.WEB.SubDL" }], download: async () => english } } });
  const cfg = seal(releaseConfig({ RELEASE_SYNC_SECRET: SECRET }), { v: 1, t: "https://torrentio.strem.fun/torbox=SECRETKEY0123456789abcdef", g: gemini });
  await withServer(app, async base => {
    osv3Up = false;
    const list = (await (await fetch(`${base}/u/${cfg}/subtitles/series/tt1:1:1/filename=a.mkv.json`)).json()).subtitles, row = list.find(s => s.id.startsWith("hebsync-mt-"));
    assert.equal(row.id, "hebsync-mt-osv3.55", "the listed source is unreachable");
    assert.match(await (await fetch(`${base}${new URL(row.url).pathname}`)).text(), /שלום/, "SubDL's English was translated instead");
  });
});

test("Ktuvit is not asked, or cached as empty, when the player sends no filename", async () => {
  let asked = 0; const none = { search: async () => [] };
  const app = createApp({ cache: new MemoryCache(), env: { AI_VERIFY: "false" }, providers: { opensubtitles: none, wizdom: none, ktuvit: { search: async () => { asked++; return [{ id: "a".repeat(64), release: "Movie" }]; } } } });
  const server = app.listen(0); await new Promise(r => server.once("listening", r)); const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await (await fetch(`${base}/subtitles/movie/tt0000001.json`)).json()).subtitles.length, 0); assert.equal(asked, 0);
    assert.equal((await (await fetch(`${base}/subtitles/movie/tt0000001/filename=Movie.2020.mkv.json`)).json()).subtitles.length, 1);
  } finally { server.close(); }
});
