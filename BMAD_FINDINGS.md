# bmad red-team findings for SPEC.md (gate verdict: APPROVED WITH FIXES)

B1-B6 are MANDATORY and part of the build. A1-A9 fold in where cheap.

## BLOCKING

B1 — Filesystem cache key is a path-traversal primitive. All four /fix route params are public input. Never let a raw param touch a path: derive the on-disk filename from sha256(videoHash|videoSize|provider|subId).

B2 — Unvalidated route params enable SSRF / arbitrary fetch via provider.download(subId). The /fix route is directly reachable; "we generated the URL" is not a trust boundary. Validate at the route boundary before any use: videoHash = ^[0-9a-f]{16}$, videoSize = ^[0-9]{1,15}$, provider in enum, subId = per-provider charset (numeric for OpenSubtitles/Wizdom; reject /, ., :, @, schemes). 400 on failure, never fetch.

B3 — No rate limiting on a public service that spends money. Add (a) per-IP token bucket (in-memory, single-node), (b) global AI-call daily budget (env AI_DAILY_CAP) that fails open to correlation-only when exceeded.

B4 — Serve phase is CPU-amplification DoS (seconds of FFT per anonymous GET). Add a global semaphore capping concurrent alignment jobs (2-4), a hard per-serve timeout returning [unsynced] on expiry, and downsample the global-offset FFT (coarser step; refine only the linear fit).

B5 — Product-logic contradiction resolved as follows: MAX_CANDIDATES and candidate ranking apply to the LIST phase only. The serve phase aligns solely its own subId; on quality/anchor gate failure it serves that same sub unmodified with [unsynced] appended. Never substitute a different sub than the one the user clicked.

B6 — List handler must never blow the 3s hard constraint on a slow provider. Promise.allSettled with ~1s per-provider timeout; a provider error is a dropped source, never a failed response.

## ADVISORY (fold in where cheap)

A1 — Add a short ALGO_VERSION constant to the hashed cache key so an algorithm bump self-invalidates 30-day cached SRTs.
A2 — In-flight dedup map: finally-delete the entry (rejection and timeout included), or one failure poisons the key forever.
A3 — Send a proper identifying User-Agent per provider; document provider ToS/attribution stance in README.
A4 — Cache writes: temp file + rename (atomic); LRU cap byte-based with eviction.
A5 — In-memory counters (AI calls, provider 429s, cache hit ratio, reject reasons) exposed on /health; scrub API keys from logged URLs.
A6 — Encoding: try UTF-8 strict first, fall back to cp1255; don't trust chardet as sole authority for Hebrew.
A7 — Add PUBLIC_BASE_URL env; build /fix URLs from it, not the request Host header.
A8 — AI-verify: structured JSON output, cue text strictly as data fields (prompt-injection resistance).
A9 — /fix error paths: Content-Type text/plain, never echo raw params (reflected XSS).
