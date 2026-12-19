// Bounded HTTP byte-range reader for one already-authorized playback URL. Every hop must stay on an approved host.
function fail(reason) { const error = new Error(reason); error.reason = reason; throw error; }
export function hostAllowed(url, suffixes) {
  let u; try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const host = u.hostname.toLowerCase();
  return suffixes.some(s => host === s || host.endsWith(`.${s}`));
}
export function createRangeReader(url, { allowHosts, fetchImpl = fetch, maxRequests = 8, maxBytes = 4.5 * 1024 * 1024, deadlineMs = 4000, maxRedirects = 3, expectedSize } = {}) {
  if (!allowHosts?.length || !hostAllowed(url, allowHosts)) fail("unsafe_url");
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), deadlineMs), chunks = new Map();
  timer.unref?.();
  const stats = { requests: 0, bytes: 0 };
  let current = url, resolved = false;
  const reader = {
    size: undefined, stats,
    close() { clearTimeout(timer); controller.abort(); },
    async read(start, length) {
      const key = `${start}:${length}`; if (chunks.has(key)) return chunks.get(key);
      if (!(start >= 0 && length > 0) || (reader.size !== undefined && start + length > reader.size)) fail("range_out_of_bounds");
      let response;
      for (let hop = 0; ; hop++) {
        if (++stats.requests > maxRequests) fail("request_budget");
        try { response = await fetchImpl(current, { redirect: "manual", signal: controller.signal, headers: { Range: `bytes=${start}-${start + length - 1}`, "User-Agent": "HebSync/1.3" } }); }
        catch (error) { fail(controller.signal.aborted ? "deadline" : "network_error"); }
        if (response.status < 300 || response.status >= 400) break;
        const location = response.headers.get("location"); await response.body?.cancel?.();
        if (resolved || hop >= maxRedirects || !location) fail("redirect_rejected");
        const next = new URL(location, current).toString();
        if (!hostAllowed(next, allowHosts)) fail("unsafe_redirect");
        current = next;
      }
      resolved = true; // later reads go straight to the final URL, never re-resolving
      if (response.status !== 206) { await response.body?.cancel?.(); fail(response.status === 200 ? "range_ignored" : `http_${response.status}`); }
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") || "");
      if (!m || Number(m[1]) !== start || Number(m[2]) > start + length - 1 || Number(m[2]) < Number(m[1])) { await response.body?.cancel?.(); fail("bad_content_range"); }
      const total = Number(m[3]);
      if (expectedSize !== undefined && total !== expectedSize) { await response.body?.cancel?.(); fail("size_mismatch"); }
      if (reader.size !== undefined && total !== reader.size) { await response.body?.cancel?.(); fail("size_changed"); }
      reader.size = total;
      const want = Number(m[2]) - start + 1, parts = []; let got = 0;
      try { for await (const part of response.body) { got += part.length; stats.bytes += part.length; if (got > want || stats.bytes > maxBytes) fail("byte_budget"); parts.push(part); } }
      catch (error) { if (error.reason) throw error; fail(controller.signal.aborted ? "deadline" : "network_error"); }
      if (got !== want) fail("short_read");
      const buf = Buffer.concat(parts, got); chunks.set(key, buf); return buf;
    }
  };
  return reader;
}
