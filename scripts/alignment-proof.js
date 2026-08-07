import { readFile } from "node:fs/promises";
import { alignCues } from "../src/align.js";
import { parseSrt } from "../src/srt.js";
const reference=parseSrt(await readFile(new URL("../test/fixtures/reference.en.srt",import.meta.url)));
const hebrew=parseSrt(await readFile(new URL("../test/fixtures/shifted.he.srt",import.meta.url)));
const fit=alignCues(reference,hebrew);
console.log(JSON.stringify({known:{a:25/23.976,b:2350},fitted:{a:fit.a,b:fit.b,residualMs:fit.residualMs,coverage:fit.coverage,anchorOk:fit.anchorOk,accepted:fit.accepted}},null,2));
if(!fit.accepted)process.exitCode=1;
