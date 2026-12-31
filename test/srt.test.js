import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import iconv from "iconv-lite";
import { decodeSubtitle, fixRtl, parseSrt, serializeSrt, transformCues } from "../src/srt.js";

test("parses BOM CRLF missing indices and overlapping cues", () => {
  const text = "\uFEFF00:00:01,000 --> 00:00:03,000\r\nhello\r\n\r\n2\r\n00:00:02,500 --> 00:00:04,000\r\nworld";
  assert.deepEqual(parseSrt(text).map(({ start, end, text }) => ({ start, end, text })), [
    { start: 1000, end: 3000, text: "hello" },
    { start: 2500, end: 4000, text: "world" }
  ]);
});

test("uses strict UTF-8 first and cp1255 fallback", () => {
  assert.equal(decodeSubtitle(Buffer.from("שלום", "utf8")), "שלום");
  assert.equal(decodeSubtitle(iconv.encode("שלום", "win1255")), "שלום");
});

test("keeps valid UTF-8 Hebrew when one byte is invalid", async () => {
  const decoded = decodeSubtitle(await readFile(new URL("./fixtures/mixed-invalid-utf8.he.srt", import.meta.url)));
  assert.match(decoded, /שלום עולם/);
  assert.doesNotMatch(decoded, /׳/);
});

test("decodes a UTF-16LE BOM subtitle", async () => {
  const decoded = decodeSubtitle(await readFile(new URL("./fixtures/utf16le-bom.he.srt", import.meta.url)));
  assert.match(decoded, /שלום עולם/);
  assert.doesNotMatch(decoded, /\u0000/);
});

test("transforms timing while preserving cue text and clamps negatives", () => {
  const cues = [{ start: 100, end: 800, text: "אבג\nDEF" }];
  const output = serializeSrt(transformCues(cues, 1, -500));
  assert.match(output, /00:00:00,000 --> 00:00:00,300/);
  assert.match(output, /אבג\nDEF/);
});

const rtl = lines => fixRtl(lines.map(text => ({ text }))).map(c => c.text.replaceAll("\u202b", ""));

test("a pre-reversed file gets every sign back on the side it is read on", () => {
  const stored = [".שלום לך", ".מה נשמע", "!יופי", "?על מה אתה מדבר -", "?על מה אתה מדבר-", "- ?באמת", "על מה אתה מדבר -", "?אבל למה...", "...אני לא יודע", ".\"שלום\"", ".(צוחק)", "!?מה", "<i>.לא יודע -</i>", "{\\an8}?מי שם -", "♪ שיר יפה ♪", ".לא יודע -\n.גם אני לא -", "Hello."];
  assert.deepEqual(rtl(stored), ["שלום לך.", "מה נשמע.", "יופי!", "- על מה אתה מדבר?", "-על מה אתה מדבר?", "- באמת?", "- על מה אתה מדבר", "...אבל למה?", "אני לא יודע...", "\"שלום\".", "(צוחק).", "מה?!", "<i>- לא יודע.</i>", "{\\an8}- מי שם?", "♪ שיר יפה ♪", "- לא יודע.\n- גם אני לא.", "Hello."]);
});

test("a logical file keeps its lines, and a stray dash or reversed line in it is put right", () => {
  const logical = ["שלום לך.", "מה נשמע?", "יופי!", "- על מה אתה מדבר?", "...אבל למה?", "אני לא יודע...", "\"שלום\".", "- אבל אני-", "5 אנשים באו.", "<i>- לא יודע.</i>"];
  assert.deepEqual(rtl(logical), logical);
  assert.deepEqual(rtl([...logical, "על מה אתה מדבר? -", "?על מה אתה מדבר -"]).slice(-2), ["- על מה אתה מדבר?", "- על מה אתה מדבר?"]);
  assert.ok(fixRtl([{ text: "\u202bשלום.\n\u200f- מה?" }])[0].text === "\u202bשלום.\n\u202b- מה?", "one mark per Hebrew line, whatever marks the source had");
});

test("right-to-left fixes leave what the file does not prove alone, and stay fast on hostile lines", () => {
  assert.deepEqual(rtl([".א", "ב.", "...אבל למה", "אני לא יודע..."]).slice(-2), ["...אבל למה", "אני לא יודע..."], "an ellipsis in an evenly mixed file can open or close a line, so it stays");
  assert.deepEqual(rtl([".א", ".ב", "ג.", "...לצוד דברים", "אני לא יודע..."]).slice(-2), ["לצוד דברים...", "אני לא יודע..."], "a mostly reversed file closes with the leading ellipsis, and a trailing one stays");
  assert.deepEqual(rtl([".א", ".ב", "<i>- בפרקים הקודמים -</i>", "- עוקב -", "- ?מה -", "<i>- !אזהרה -</i>"]).slice(-4), ["<i>- בפרקים הקודמים -</i>", "- עוקב -", "- מה? -", "<i>- אזהרה! -</i>"], "on-screen text framed by dashes keeps both");
  assert.equal(rtl([".א", "?לָךְ"])[1], "לָךְ?", "niqqud stays on its letter");
  assert.equal(fixRtl([{ text: "שלום \u2066ABC!\u2069 לך." }])[0].text, "\u202bשלום \u2066ABC!\u2069 לך.", "an isolated English phrase keeps its marks");
  const start = Date.now();
  fixRtl([{ text: "א" + " .".repeat(32000) + "ב" }, { text: " .".repeat(32000) + "א" + " -".repeat(32000) }]);
  assert.ok(Date.now() - start < 5000, "a long run of punctuation is scanned once, not backtracked"); // a few ms when linear; the backtracking split took over a minute here, so the margin cannot flake
});

test("curly quotes are mirrored with the line, and a private-use glyph in the text survives", () => {
  assert.deepEqual(rtl([".א", ".\u201cשלום\u201d"])[1], "\u201cשלום\u201d.");
  assert.equal(rtl(["שלום \uE000 לך."])[0], "שלום \uE000 לך.");
});
