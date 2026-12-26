import test from "node:test";
import assert from "node:assert/strict";
import { cometDebridKey, findTorrentioDebrid } from "../src/stremio.js";

const TB = "12345678-1234-1234-1234-123456789abc";
const comet = cfg => `https://comet.example.org/${Buffer.from(JSON.stringify(cfg)).toString("base64")}/manifest.json`;

test("reads a TorBox key from a Comet link and prefers Torrentio when both exist", () => {
  assert.equal(cometDebridKey(comet({ debridService: "torbox", debridApiKey: TB })), TB);
  assert.deepEqual(findTorrentioDebrid([{ transportUrl: comet({ debridService: "torbox", debridApiKey: TB }) }]), { torrentio: `https://torrentio.strem.fun/torbox=${TB}`, from: "comet" });
  const torrentio = `https://torrentio.strem.fun/sort=qualitysize|torbox=${TB}/manifest.json`;
  assert.deepEqual(findTorrentioDebrid([{ transportUrl: comet({ debridService: "torbox", debridApiKey: TB }) }, { transportUrl: torrentio }]), { torrentio: torrentio.replace("/manifest.json", ""), from: "torrentio" });
});

test("ignores Comet links without a matching debrid key", () => {
  assert.equal(cometDebridKey(comet({ debridService: "torrent", debridApiKey: "" })), null);
  assert.equal(cometDebridKey(comet({ debridService: "realdebrid", debridApiKey: TB })), null); // key shape must match the service
  const RD = "A".repeat(52);
  assert.equal(cometDebridKey(comet({ debridService: "realdebrid", debridApiKey: RD })), RD);
  assert.equal(cometDebridKey("http://comet.example.org/abc/manifest.json"), null);
  assert.equal(cometDebridKey("not a url"), null);
});

test("a file in the user's TorBox library matches only on exact name and size", async () => {
  const { torboxKeyOf, torboxLibraryFile } = await import("../src/stremio.js");
  assert.equal(torboxKeyOf(`https://torrentio.strem.fun/sort=qualitysize|torbox=${TB}`), TB);
  assert.equal(torboxKeyOf(`https://torrentio.strem.fun/providers=yts%7Ctorbox=${TB}%7Cdebridoptions=nocatalog`), TB, "Torrentio links often encode | as %7C");
  assert.equal(torboxKeyOf("https://torrentio.strem.fun/realdebrid=ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP"), null);
  let calls = 0;
  const fetchImpl = async (url, opts) => { calls++; assert.match(String(url), /\/torrents\/mylist/); assert.equal(opts.headers.Authorization, `Bearer ${TB}`);
    return new Response(JSON.stringify({ success: true, data: [{ id: 7, hash: "A".repeat(40), files: [{ id: 0, short_name: "Show.S02E06-KRATOS.mkv", size: 5686283174 }, { id: 1, short_name: "Show.S02E05-KRATOS.mkv", size: 5 }] }] })); };
  assert.deepEqual(await torboxLibraryFile(fetchImpl, TB, "Show.S02E06-KRATOS.mkv", 5686283174), { h: "a".repeat(40), t: 7, f: 0 });
  assert.equal(await torboxLibraryFile(fetchImpl, TB, "Show.S02E06-KRATOS.mkv", 5686283175), null, "same name, different size");
  assert.equal(await torboxLibraryFile(fetchImpl, TB, "Other.mkv", 5686283174), null, "same size, different name");
  assert.equal(calls, 1, "the listing is reused for 2 minutes");
});

test("a file in the user's Real-Debrid library is found inside a season pack and unrestricted", async () => {
  const { libraryFile, libraryUrl, realdebridKeyOf } = await import("../src/stremio.js");
  const RD = "A".repeat(52), torrentio = `https://torrentio.strem.fun/providers=yts%7Crealdebrid=${RD}%7Cdebridoptions=nocatalog`;
  assert.equal(realdebridKeyOf(torrentio), RD);
  const seen = [];
  const fetchImpl = async (url, opts) => { url = String(url); seen.push(url); assert.equal(opts.headers.Authorization, `Bearer ${RD}`);
    if (url.endsWith("/torrents?limit=2500")) return Response.json([
      { id: "OTHER", filename: "Unrelated.Show.S01", bytes: 9e9, hash: "b".repeat(40), status: "downloaded" },
      { id: "PACK", filename: "Sweetpea.S02.2160p-KRATOS", bytes: 3e10, hash: "C".repeat(40), status: "downloaded" }]);
    if (url.endsWith("/torrents/info/PACK")) return Response.json({ files: [{ id: 1, path: "/Sweetpea.S02E05-KRATOS.mkv", bytes: 10, selected: 1 }, { id: 2, path: "/sample.mkv", bytes: 5, selected: 0 }, { id: 3, path: "/Sweetpea.S02E06-KRATOS.mkv", bytes: 5686283174, selected: 1 }], links: ["https://real-debrid.com/d/E05", "https://real-debrid.com/d/E06"] });
    if (url.endsWith("/unrestrict/link")) { assert.equal(opts.body, "link=https%3A%2F%2Freal-debrid.com%2Fd%2FE06"); return Response.json({ download: "https://x.download.real-debrid.com/d/E06/file.mkv" }); }
    throw new Error(`unexpected ${url}`);
  };
  const m = await libraryFile(fetchImpl, torrentio, "Sweetpea.S02E06-KRATOS.mkv", 5686283174);
  assert.deepEqual(m, { h: "c".repeat(40), i: 3, lib: { p: "realdebrid", link: "https://real-debrid.com/d/E06" } }, "the link of the second selected file, not the second file");
  assert.ok(!seen.some(u => u.includes("/info/OTHER")), "an unrelated torrent is never opened");
  assert.equal(await libraryUrl(fetchImpl, torrentio, m.lib), "https://x.download.real-debrid.com/d/E06/file.mkv");
  assert.equal(await libraryFile(fetchImpl, torrentio, "Sweetpea.S02E06-KRATOS.mkv", 1), null);
});
