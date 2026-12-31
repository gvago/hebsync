// Matroska index reader: bounded HTTP range reads of SeekHead -> Info, Tracks, Cues (RFC 9559). No cluster data is read.
const ID = { EBML: 0x1A45DFA3, DocType: 0x4282, Segment: 0x18538067, SeekHead: 0x114D9B74, Seek: 0x4DBB, SeekID: 0x53AB, SeekPosition: 0x53AC, Info: 0x1549A966, TimestampScale: 0x2AD7B1, Tracks: 0x1654AE6B, TrackEntry: 0xAE, TrackNumber: 0xD7, TrackType: 0x83, CodecID: 0x86, Language: 0x22B59C, LanguageBCP47: 0x22B59D, Name: 0x536E, FlagForced: 0x55AA, FlagHearingImpaired: 0x55AB, Cues: 0x1C53BB6B, CuePoint: 0xBB, CueTime: 0xB3, CueTrackPositions: 0xB7, CueTrack: 0xF7, CueDuration: 0xB2, Cluster: 0x1F43B675 };
const HEAD_BYTES = 64 * 1024, MAX_ELEMENT_BYTES = 4 * 1024 * 1024, TEXT_CODECS = /^S_TEXT\/(UTF8|ASS|SSA|WEBVTT)$/;
export const INDEX_VERSION = "mkv2";

function fail(reason) { const error = new Error(reason); error.reason = reason; throw error; }
function vint(buf, pos, keepMarker) {
  if (pos >= buf.length) return null;
  const first = buf[pos]; let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8) fail("malformed_index");
  if (pos + len > buf.length) return null;
  let value = keepMarker ? first : first & (0xFF >> len), allOnes = (first & (0xFF >> len)) === (0xFF >> len);
  for (let i = 1; i < len; i++) { value = value * 256 + buf[pos + i]; if (buf[pos + i] !== 0xFF) allOnes = false; }
  return { value, len, unknown: !keepMarker && allOnes };
}
export function header(buf, pos) { // null when the header itself is past the buffer
  const id = vint(buf, pos, true); if (!id) return null;
  const size = vint(buf, pos + id.len, false); if (!size) return null;
  return { id: id.value, dataStart: pos + id.len + size.len, size: size.unknown ? Infinity : size.value };
}
function children(buf, start, end) {
  const out = [];
  for (let pos = start; pos < end;) {
    const h = header(buf, pos); if (!h || h.size === Infinity || h.dataStart + h.size > end) fail("malformed_index");
    out.push(h); pos = h.dataStart + h.size;
  }
  return out;
}
const uint = (buf, h) => { if (h.size > 8) fail("malformed_index"); let v = 0; for (let i = 0; i < h.size; i++) v = v * 256 + buf[h.dataStart + i]; return v; };
const str = (buf, h) => buf.subarray(h.dataStart, h.dataStart + h.size).toString("utf8").replace(/\0+$/, "");

export function parseTracks(buf, start, end) {
  return children(buf, start, end).filter(h => h.id === ID.TrackEntry).map(entry => {
    const t = { number: 0, type: 0, codec: "", language: "eng", bcp47: "", name: "", forced: false, hearingImpaired: false };
    for (const h of children(buf, entry.dataStart, entry.dataStart + entry.size)) {
      if (h.id === ID.TrackNumber) t.number = uint(buf, h); else if (h.id === ID.TrackType) t.type = uint(buf, h);
      else if (h.id === ID.CodecID) t.codec = str(buf, h); else if (h.id === ID.Language) t.language = str(buf, h);
      else if (h.id === ID.LanguageBCP47) t.bcp47 = str(buf, h); else if (h.id === ID.Name) t.name = str(buf, h);
      else if (h.id === ID.FlagForced) t.forced = uint(buf, h) === 1; else if (h.id === ID.FlagHearingImpaired) t.hearingImpaired = uint(buf, h) === 1;
    }
    return t;
  });
}
const english = t => /^en(-|$)/i.test(t.bcp47 || "") || (!t.bcp47 && /^(eng|en)$/i.test(t.language));
export function textTracks(tracks) { // any language: only the times are used
  return tracks.filter(t => t.type === 0x11 && TEXT_CODECS.test(t.codec) && !t.forced && !/forced|signs|songs/i.test(t.name));
}
export function parseCues(buf, start, end, scaleNs) { // Map<trackNumber, [{start,end}]> in ms
  const byTrack = new Map();
  for (const point of children(buf, start, end)) {
    if (point.id !== ID.CuePoint) continue;
    let time = null; const positions = [];
    for (const h of children(buf, point.dataStart, point.dataStart + point.size)) {
      if (h.id === ID.CueTime) time = uint(buf, h);
      else if (h.id === ID.CueTrackPositions) { const p = { track: 0, duration: null }; for (const c of children(buf, h.dataStart, h.dataStart + h.size)) { if (c.id === ID.CueTrack) p.track = uint(buf, c); else if (c.id === ID.CueDuration) p.duration = uint(buf, c); } positions.push(p); }
    }
    if (time === null) continue;
    for (const p of positions) { const list = byTrack.get(p.track) || []; const s = time * scaleNs / 1e6; list.push({ start: s, end: p.duration === null ? s + 2000 : s + p.duration * scaleNs / 1e6, hasDuration: p.duration !== null }); byTrack.set(p.track, list); }
  }
  for (const list of byTrack.values()) list.sort((a, b) => a.start - b.start);
  return byTrack;
}

// reader.read(start, length) -> Buffer; reader.size is the verified total length after the first read.
export async function readMkvIndex(reader) {
  const head = await reader.read(0, HEAD_BYTES), ebml = header(head, 0);
  if (!ebml || ebml.id !== ID.EBML || ebml.dataStart + ebml.size > head.length) fail("not_matroska");
  const docType = children(head, ebml.dataStart, ebml.dataStart + ebml.size).find(h => h.id === ID.DocType);
  if (!docType || !/^(matroska|webm)$/.test(str(head, docType))) fail("not_matroska");
  const segment = header(head, ebml.dataStart + ebml.size);
  if (!segment || segment.id !== ID.Segment) fail("malformed_index");
  const base = segment.dataStart, found = new Map(), seekHeads = [];
  for (let pos = base; pos < head.length;) { // level-1 elements inside the first block
    const h = header(head, pos); if (!h || h.id === ID.Cluster) break;
    found.set(h.id, pos); if (h.id === ID.SeekHead) seekHeads.push(pos);
    if (h.size === Infinity) break; pos = h.dataStart + h.size;
  }
  const element = async pos => { // returns {buf, start, end} for the element at absolute pos, with bounded reads
    let buf = pos + 16 <= head.length ? head.subarray(pos) : await reader.read(pos, Math.min(HEAD_BYTES, reader.size - pos));
    const h = header(buf, 0); if (!h || h.size === Infinity) fail("malformed_index");
    if (h.size > MAX_ELEMENT_BYTES) fail("index_too_large");
    if (h.dataStart + h.size > buf.length) buf = await reader.read(pos, h.dataStart + h.size);
    if (h.dataStart + h.size > buf.length) fail("partial_index");
    return { id: h.id, buf, start: h.dataStart, end: h.dataStart + h.size };
  };
  const visited = new Set();
  for (let i = 0; i < seekHeads.length && i < 3; i++) { // one SeekHead may point at a second one at the end
    if (visited.has(seekHeads[i])) continue; visited.add(seekHeads[i]);
    const sh = await element(seekHeads[i]); if (sh.id !== ID.SeekHead) fail("malformed_index");
    for (const seek of children(sh.buf, sh.start, sh.end)) {
      if (seek.id !== ID.Seek) continue; let id = null, position = null;
      for (const c of children(sh.buf, seek.dataStart, seek.dataStart + seek.size)) { if (c.id === ID.SeekID) id = c.size <= 4 ? uint(sh.buf, c) : null; else if (c.id === ID.SeekPosition) position = uint(sh.buf, c); }
      if (id === null || position === null) continue;
      const abs = base + position; if (abs >= reader.size) fail("malformed_index");
      if (id === ID.SeekHead) seekHeads.push(abs); else if (!found.has(id)) found.set(id, abs);
    }
  }
  if (!found.has(ID.Tracks)) fail("no_tracks");
  if (!found.has(ID.Cues)) fail("no_cues");
  let scaleNs = 1e6;
  if (found.has(ID.Info)) { const info = await element(found.get(ID.Info)); const ts = children(info.buf, info.start, info.end).find(h => h.id === ID.TimestampScale); if (ts) scaleNs = uint(info.buf, ts); }
  if (!(scaleNs > 0)) fail("malformed_index");
  const tracksEl = await element(found.get(ID.Tracks)); if (tracksEl.id !== ID.Tracks) fail("malformed_index");
  const candidates = textTracks(parseTracks(tracksEl.buf, tracksEl.start, tracksEl.end));
  if (!candidates.length) fail("no_text_track");
  const cuesEl = await element(found.get(ID.Cues)); if (cuesEl.id !== ID.Cues) fail("malformed_index");
  const byTrack = parseCues(cuesEl.buf, cuesEl.start, cuesEl.end, scaleNs);
  const sdh = t => t.hearingImpaired || /sdh|\bhi\b|hearing/i.test(t.name);
  const ranked = candidates.map(t => ({ t, cues: byTrack.get(t.number) || [] })).filter(x => x.cues.length >= 30).sort((a, b) => Number(english(b.t)) - Number(english(a.t)) || Number(sdh(a.t)) - Number(sdh(b.t)) || b.cues.length - a.cues.length);
  if (!ranked.length) fail("text_track_not_indexed");
  const { t, cues } = ranked[0];
  return { size: reader.size, track: { number: t.number, language: t.bcp47 || t.language, codec: t.codec, name: t.name, sdh: sdh(t) }, cues: cues.map(c => ({ start: c.start, end: c.end })) };
}

// OpenSubtitles hash of the exact file (size + first/last 64 KiB as uint64 LE sums), for the existing file-matched fallback.
export async function openSubtitlesHash(reader) {
  const head = await reader.read(0, HEAD_BYTES), size = reader.size; // the first read is what learns the size
  if (!(size >= HEAD_BYTES)) fail("too_small");
  let sum = BigInt(size); const add = buf => { for (let i = 0; i + 8 <= HEAD_BYTES; i += 8) sum += buf.readBigUInt64LE(i); };
  add(head); add(await reader.read(size - HEAD_BYTES, HEAD_BYTES));
  return (sum & 0xFFFFFFFFFFFFFFFFn).toString(16).padStart(16, "0");
}
