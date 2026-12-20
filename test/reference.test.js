import test from "node:test";
import assert from "node:assert/strict";
import { referenceAttempts, sortedQuery, createProviders } from "../src/providers.js";
import { addUnsyncedNotice } from "../src/app.js";
import { parseSrt } from "../src/srt.js";

// Ortal's failure: hash-less series request, filename query returns nothing, and the chain stopped there.
test("hash-less series request still reaches an imdb plus episode reference tier", () => {
  const attempts = referenceAttempts({ imdbId: "tt0455275", season: "3", episode: "9", filename: "Prison.Break.S03E09.720p.mkv" });
  assert.equal(attempts.length, 1, "with an IMDb id the filename is not a tier: OpenSubtitles treats it as a text filter that empties the results");
  assert.deepEqual(attempts.at(-1), { imdbId: "tt0455275", season: "3", episode: "9" });
  assert.ok(!("filename" in attempts.at(-1)), "last tier must not depend on the filename that just missed");
});

test("hash request keeps the hash tier first and still degrades to broader tiers", () => {
  const attempts = referenceAttempts({ imdbId: "tt0133093", videoHash: "8e245d9679d31e12", videoSize: "123", filename: "The.Matrix.mkv" });
  assert.equal(attempts[0].videoHash, "8e245d9679d31e12");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts.at(-1), { imdbId: "tt0133093" });
});

test("the filename is searched only when there is no IMDb id", async () => {
  assert.deepEqual(referenceAttempts({ filename: "Some.Show.mkv" }), [{ filename: "Some.Show.mkv" }]);
  const original = globalThis.fetch, urls = []; globalThis.fetch = async url => { urls.push(String(url)); return Response.json({ data: [] }); };
  try { const os = createProviders({ OPENSUBTITLES_API_KEY: "k" }).opensubtitles; await os.search({ imdbId: "tt1375666", filename: "Inception.2010.mkv" }); await os.search({ filename: "Inception.2010.mkv" }); }
  finally { globalThis.fetch = original; }
  assert.ok(!urls[0].includes("query="), "no text filter next to an IMDb id");
  assert.match(urls[1], /query=inception\.2010\.mkv/);
});

test("no imdb id and no hash yields no attempts instead of a useless query", () => {
  assert.deepEqual(referenceAttempts({ filename: undefined }), []);
});

// OpenSubtitles answers 301 for unsorted params, and responseFetch throws on any non-2xx.
test("query params are alphabetically sorted so OpenSubtitles does not 301", () => {
  assert.equal(String(sortedQuery({ languages: "en", imdb_id: "455275", episode_number: "9" })), "episode_number=9&imdb_id=455275&languages=en");
});

test("reference walks to the next tier when an earlier tier throws", async () => {
  const calls = [];
  const providers = createProviders({ OPENSUBTITLES_API_KEY: "x" });
  providers.opensubtitles.search = async (context) => {
    calls.push(context.videoHash ? "hash" : "episode");
    if (context.videoHash) throw new Error("provider HTTP 301");
    return [{ id: "42", release: "ref", hashMatch: false }];
  };
  const found = await providers.opensubtitles.reference({ imdbId: "tt1", season: "3", episode: "9", videoHash: "0123456789abcdef", videoSize: "1", filename: "x.mkv" });
  assert.deepEqual(calls, ["hash", "episode"], "a thrown tier must not end the chain");
  assert.equal(found.id, "42");
});

test("reference prefers a hash match over the first row", async () => {
  const providers = createProviders({ OPENSUBTITLES_API_KEY: "x" });
  providers.opensubtitles.search = async () => [
    { id: "1", release: "generic", hashMatch: false },
    { id: "2", release: "exact", hashMatch: true },
  ];
  assert.equal((await providers.opensubtitles.reference({ imdbId: "tt1" })).id, "2");
});

// The unsynced warning was invisible for any sub whose first cue starts early, which is most of them.
test("unsynced notice is added even when the first cue starts at zero", () => {
  const cues = parseSrt(addUnsyncedNotice("1\n00:00:00,500 --> 00:00:02,000\nשלום\n"));
  assert.equal(cues.length, 2, "notice must be prepended, not skipped");
  assert.match(cues[0].text, /HebSync/);
  assert.ok(cues[0].end - cues[0].start >= 2000, "notice must stay on screen long enough to read");
});

test("unsynced notice never produces a zero or negative duration cue", () => {
  for (const start of ["00:00:00,000", "00:00:00,100", "00:00:09,000"]) {
    const first = parseSrt(addUnsyncedNotice(`1\n${start} --> 00:00:12,000\nשלום\n`))[0];
    assert.ok(first.end > first.start, `bad notice duration for first cue at ${start}`);
  }
});

// Wizdom serves ZIP archives; only Ktuvit unzipped, so every Wizdom sub rendered as mojibake.
test("wizdom download unzips the archive into readable Hebrew", async () => {
  const zip = await new Promise((resolve, reject) => {
    const srt = Buffer.from("1\n00:00:01,000 --> 00:00:02,000\nשלום עולם\n", "utf8");
    import("node:zlib").then(({ deflateRaw }) => deflateRaw(srt, (err, deflated) => {
      if (err) return reject(err);
      const name = Buffer.from("sub.srt"), head = Buffer.alloc(30);
      head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8);
      head.writeUInt32LE(deflated.length, 18); head.writeUInt32LE(srt.length, 22);
      head.writeUInt16LE(name.length, 26);
      resolve(Buffer.concat([head, name, deflated]));
    }));
  });
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(zip, { headers: { "content-type": "application/zip" } });
  try {
    const text = String(await createProviders({}).wizdom.download("8792"));
    assert.match(text, /שלום עולם/, "zip must be inflated, not decoded as raw archive bytes");
    assert.ok(!text.includes("PK"), "no archive header should survive into the served subtitle");
  } finally { globalThis.fetch = original; }
});
