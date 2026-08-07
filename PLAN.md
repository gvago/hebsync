# HebSync Implementation Plan

> For Hermes: execute this plan task by task with strict TDD and an independent final review.

**Goal:** Build a complete local Express Stremio subtitle addon that lists Hebrew subtitle candidates quickly, safely aligns the selected subtitle to a matching reference, and serves corrected or explicitly unsynced SRT.

**Architecture:** Plain Express exposes manifest, list, fix, and health routes. Provider modules use built-in fetch with bounded timeouts. Pure SRT and alignment modules parse cues, estimate a coarse FFT offset on a downsampled signal, robustly fit `tCorrected = a * tHebrew + b`, enforce quality and anchor gates, and serialize corrected text without modifying cue text. A filesystem cache uses hashed keys, atomic writes, TTLs, byte-bounded LRU eviction, and in-flight deduplication.

**Tech stack:** Node.js 22 LTS compatible JavaScript using ES modules, Express, iconv-lite, and Node's built-in test runner and fetch.

**Dependencies:**
- `express`: requested plain HTTP framework for Stremio and custom routes.
- `iconv-lite`: deterministic Windows-1255 decoding, which Node's standard TextDecoder does not provide reliably.

No FFT dependency will be added. A small radix-2 FFT implementation in `src/align.js` keeps the alignment pure and avoids another package.

## Assumptions and decisions

- The route provider names are `opensubtitles`, `wizdom`, and optional `ktuvit`.
- OpenSubtitles serves as both Hebrew candidate source and hash or filename reference source. Without its API key, it returns no results rather than failing the request.
- Wizdom endpoint behavior is isolated in its provider module and degrades to no results on HTTP or payload errors.
- Ktuvit remains a disabled stub behind `KTUVIT_ENABLED=true`, as explicitly permitted.
- The display-name suffix `[unsynced]` is represented in list metadata when no reference can be known there, and the served fallback SRT includes a harmless leading SRT note cue so direct `/fix` callers can see the state. The selected subtitle text is otherwise unchanged.
- AI verification uses an OpenAI-compatible JSON response endpoint configured by `AI_BASE_URL`, `AI_MODEL`, and `AI_API_KEY`. It is optional and fails open to the correlation result on unavailable service or exhausted daily budget.
- `PUBLIC_BASE_URL` defaults to `http://127.0.0.1:PORT` for local smoke use. Production Stremio installation must configure a public HTTPS URL.
- B5 wins over the spec's earlier serve-phase candidate retry wording. `/fix` processes only the clicked `subId`.

## Risks and controls

- CPU and memory amplification: B4 coarse sampling, bounded FFT size, global semaphore, and hard serve timeout.
- Public-input abuse: B1 hashed filenames and B2 strict route validation before cache or provider use.
- Paid AI abuse: B3 per-IP token bucket and global daily AI cap.
- Slow providers: B6 independent one-second timeouts and `Promise.allSettled`.
- Cache poisoning and races: algorithm-versioned key, atomic rename, and `finally` cleanup of in-flight work.
- Encoding damage: strict UTF-8 first, cp1255 fallback, cue text preserved byte-for-character after decoding.

## Task 1: Initialize the minimal Node project

**Files:** create `package.json`, `.gitignore`.

1. Run `git init` without adding a remote.
2. Define `npm test` with `node --test` and an alignment proof script.
3. Install only Express and iconv-lite.
4. Verify package metadata and dependency tree.

## Task 2: Build tolerant SRT handling with TDD

**Files:** create `test/srt.test.js`, then `src/srt.js`.

1. Write tests for BOM, CRLF, missing indices, overlap tolerance, strict UTF-8, cp1255 fallback, clamping, and text preservation.
2. Run the focused test and confirm RED.
3. Implement parse, decode, transform, and serialize helpers.
4. Run the focused test and full suite for GREEN.

## Task 3: Build pure alignment with TDD

**Files:** create `test/align.test.js`, then `src/align.js`.

1. Add one failing synthetic test at a time for pure offset, 25 to 23.976 drift, offset plus drift, unrelated files, and translator-credit outliers.
2. Implement coarse binary-signal FFT correlation at a downsampled interval.
3. Implement nearest-neighbor cue pairing and a robust Theil-Sen fit with residual filtering.
4. Snap fitted slope to known FPS ratios within 0.1 percent.
5. Enforce median residual below 300 ms, coverage above 60 percent, and start/middle/end anchor consistency.
6. Keep all functions pure and export fit diagnostics.

## Task 4: Build cache and trust-boundary controls with TDD

**Files:** create `test/cache.test.js`, `test/security.test.js`, then `src/cache.js` and route helpers in `src/app.js`.

1. Test B1 path-safe SHA-256 keys with algorithm versioning.
2. Test B2 exact route validation and rejection before provider download.
3. Test atomic writes, TTL read expiry, byte-based eviction, and A2 in-flight cleanup on rejection.
4. Test B3 token bucket behavior and AI daily-cap fail-open behavior.
5. Implement the minimal cache and counters required by `/health`.

## Task 5: Implement providers and optional AI verification

**Files:** create `src/providers.js`, `src/verify.js`, and focused tests.

1. Implement the provider interface for OpenSubtitles and Wizdom with identifying User-Agent and bounded built-in fetch.
2. Add the disabled Ktuvit stub.
3. Implement reference lookup by hash first and filename metadata fallback.
4. Implement one structured AI request containing nine cue pairs as data, requiring 7 of 9, with no prompt instructions sourced from cue text.
5. Keep API keys out of URLs and logs.

## Task 6: Implement Express routes and operational controls

**Files:** create `src/app.js`, `src/server.js`, `test/routes.test.js`.

1. Implement `/manifest.json`.
2. Implement B6 list handling with per-provider timeout and `Promise.allSettled`; rank and cap candidates in list phase only.
3. Implement `/fix/:videoHash/:videoSize/:provider/:subId.srt` with B2 validation before use.
4. Implement B4 global alignment semaphore, coarse FFT, and hard timeout fallback.
5. Implement B5 selected-sub-only semantics and unmodified fallback marking.
6. Add B1-B6 comments at their enforcement sites.
7. Add JSON per-request and per-candidate logs with phase timing and scrubbed data.
8. Implement `/health` counters and status.

## Task 7: Add real fixtures and end-to-end integration proof

**Files:** create `test/fixtures/reference.en.srt`, `test/fixtures/shifted.he.srt`, `test/integration.test.js`, `scripts/alignment-proof.js`.

1. Use realistic English and Hebrew cue text with a known affine timing transform.
2. Verify parse, fit, gates, transform, serialize, and text preservation together.
3. Print known and fitted `a`, `b`, residual, and coverage from the proof script.

## Task 8: Package and document

**Files:** create `Dockerfile`, `.dockerignore`, `README.md`.

1. Use a small Node LTS image, production install, non-root runtime, cache volume, and health check.
2. Document `/manifest.json` install URL, required public HTTPS base URL, env configuration, provider key behavior, ToS and attribution responsibility, local run, tests, and known v1 limitations.
3. Verify generated files contain no em dash characters.

## Task 9: Final verification and independent review

1. Run `npm test` fresh and retain full output.
2. Run syntax checks and inspect the complete git diff.
3. Run static secret and dangerous-code scans.
4. Dispatch an independent reviewer against the spec, B1-B6, security boundaries, and diff. Fix true blocking issues and rerun verification.
5. Start the server locally and capture real output from `/manifest.json`, a `/subtitles` route without API keys, and `/health`.
6. Run the alignment proof and retain real output.
7. Verify no remote exists, no em dash exists in generated files, all deliverables exist, and the external volume is still mounted.
