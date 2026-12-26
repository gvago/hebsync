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
