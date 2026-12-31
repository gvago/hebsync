import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clientFamily, createStats } from "../src/stats.js";
import { coolDown, coolingHosts } from "../src/providers.js";

test("daily counts survive a restart and carry no identifiers", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hs-stats-")), day = new Date().toISOString().slice(0, 10);
  try {
    const a = createStats(dir); a.count("list"); a.count("list"); await a.flush();
    const b = createStats(dir); b.count("list"); await b.flush();
    assert.deepEqual(JSON.parse(await readFile(join(dir, `${day}.json`), "utf8")), { list: 3 });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("clients are grouped by coarse family only", () => {
  assert.equal(clientFamily("okhttp/4.9.2"), "okhttp");
  assert.equal(clientFamily("Mozilla/5.0 (Linux; Android 11; BRAVIA 4K) AppleWebKit"), "android-tv");
  assert.equal(clientFamily(""), "none");
});

test("one user's spent API key pauses only that key, and only shared hosts are reported", () => {
  coolDown("api.subdl.com|userkey", 60000); coolDown("www.wizdom.xyz", 60000);
  assert.deepEqual(coolingHosts().filter(h => /subdl|wizdom/.test(h)), ["www.wizdom.xyz"]);
});
