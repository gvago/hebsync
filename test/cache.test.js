import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileCache, cacheKey, deduplicate } from "../src/cache.js";

test("B1 cache key hashes every public component", () => {
  const key = cacheKey(["../../x", "1", "wizdom", "https://evil"]);
  assert.match(key, /^[a-f0-9]{64}$/); assert.equal(key.includes("/"), false);
});

test("cache writes atomically and reads content", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hebsync-")); const cache = new FileCache(dir, 1000);
  await cache.set("abc", "hello", 1000); assert.equal(await cache.get("abc"), "hello");
  assert.equal(await readFile(join(dir, "abc.cache"), "utf8"), "hello");
});

test("A2 failed in-flight work is finally deleted", async () => {
  const map = new Map(); await assert.rejects(deduplicate(map, "x", async () => { throw new Error("no"); }));
  assert.equal(map.size, 0); assert.equal(await deduplicate(map, "x", async () => "yes"), "yes");
});
test("the same key can be saved twice at the same moment", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises"), { tmpdir } = await import("node:os"), dir = await mkdtemp(`${tmpdir()}/hebsync-`), cache = new FileCache(dir);
  await Promise.all(Array.from({ length: 20 }, () => cache.set("abc", "x", 1000))); assert.equal(await cache.get("abc"), "x"); await rm(dir, { recursive: true });
});
