import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { alignCues } from "../src/align.js";
import { parseSrt, serializeSrt, transformCues } from "../src/srt.js";
test("aligns realistic English and Hebrew SRT fixtures end to end",async()=>{const reference=parseSrt(await readFile(new URL("./fixtures/reference.en.srt",import.meta.url))),raw=await readFile(new URL("./fixtures/shifted.he.srt",import.meta.url)),hebrew=parseSrt(raw),fit=alignCues(reference,hebrew);assert.equal(fit.accepted,true);assert.ok(Math.abs(fit.a-25/23.976)<1e-9);assert.ok(Math.abs(fit.b-2350)<2);const output=serializeSrt(transformCues(hebrew,fit.a,fit.b));assert.match(output,/שורת כתוביות בעברית 1/);assert.ok(Math.abs(parseSrt(output)[0].start-reference[0].start)<=1);});
