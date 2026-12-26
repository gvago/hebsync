import test from "node:test";
import assert from "node:assert/strict";
import { cometDebridKey, findTorrentioDebrid } from "../src/stremio.js";

const TB = "12345678-1234-1234-1234-123456789abc";
const comet = cfg => `https://comet.example.org/${Buffer.from(JSON.stringify(cfg)).toString("base64")}/manifest.json`;

test("reads a TorBox key from a Comet link and prefers Torrentio when both exist", () => {
  assert.equal(cometDebridKey(comet({ debridService: "torbox", debridApiKey: TB })), TB);
  assert.equal(findTorrentioDebrid([{ transportUrl: comet({ debridService: "torbox", debridApiKey: TB }) }]), `https://torrentio.strem.fun/torbox=${TB}`);
  const torrentio = `https://torrentio.strem.fun/sort=qualitysize|torbox=${TB}/manifest.json`;
  assert.equal(findTorrentioDebrid([{ transportUrl: comet({ debridService: "torbox", debridApiKey: TB }) }, { transportUrl: torrentio }]), torrentio.replace("/manifest.json", ""));
});

test("ignores Comet links without a matching debrid key", () => {
  assert.equal(cometDebridKey(comet({ debridService: "torrent", debridApiKey: "" })), null);
  assert.equal(cometDebridKey(comet({ debridService: "realdebrid", debridApiKey: TB })), null); // key shape must match the service
  const RD = "A".repeat(52);
  assert.equal(cometDebridKey(comet({ debridService: "realdebrid", debridApiKey: RD })), RD);
  assert.equal(cometDebridKey("http://comet.example.org/abc/manifest.json"), null);
  assert.equal(cometDebridKey("not a url"), null);
});
