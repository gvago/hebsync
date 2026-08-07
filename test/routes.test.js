import test from "node:test";
import assert from "node:assert/strict";
import { createApp, validateFixParams } from "../src/app.js";

async function withServer(app, fn) { const server = app.listen(0, "127.0.0.1"); await new Promise(r => server.once("listening", r)); try { await fn(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise(r => server.close(r)); } }

test("B2 validates all fix parameters", () => {
  assert.equal(validateFixParams({ videoHash: "0123456789abcdef", videoSize: "1234", provider: "wizdom", subId: "42" }), true);
  for (const bad of [
    { videoHash: "../../etc", videoSize: "1", provider: "wizdom", subId: "1" },
    { videoHash: "0123456789abcdef", videoSize: "1", provider: "evil", subId: "1" },
    { videoHash: "0123456789abcdef", videoSize: "1", provider: "wizdom", subId: "https://evil" }
  ]) assert.equal(validateFixParams(bad), false);
});

test("manifest list degradation health and invalid fix are valid fast responses", async () => {
  const app = createApp({ providers: { opensubtitles: { search: async () => { throw new Error("offline"); } }, wizdom: { search: async () => [], download: async () => "1\n00:00:01,000 --> 00:00:02,000\nשלום\n" } } });
  await withServer(app, async base => {
    const manifest = await (await fetch(`${base}/manifest.json`)).json(); assert.equal(manifest.id, "org.hebsync");
    const listed = await (await fetch(`${base}/subtitles/movie/tt1234567/filename=test.mkv.json`)).json(); assert.deepEqual(listed, { subtitles: [] });
    const invalid = await fetch(`${base}/fix/no/1/wizdom/1.srt`); assert.equal(invalid.status, 400); assert.match(invalid.headers.get("content-type"), /text\/plain/);
    const fallback = await fetch(`${base}/fix/0123456789abcdef/123/wizdom/42.srt`); assert.equal(fallback.status, 200); assert.equal(await fallback.text(), "1\n00:00:01,000 --> 00:00:02,000\nשלום\n"); assert.equal(fallback.headers.get("x-hebsync-status"), "unsynced");
    const health = await (await fetch(`${base}/health`)).json(); assert.equal(health.status, "ok");
  });
});
