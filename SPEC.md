# Build spec: Stremio addon "HebSync" — Hebrew subtitle timing fixer

## Goal

A Stremio subtitle addon that serves Hebrew subtitles retimed to match the exact video file the user is playing. Hebrew subs from public sources are frequently mistimed (wrong release, PAL 25fps timing on a 23.976 rip, hardcoded intro offsets). The addon aligns them against a timing reference that is guaranteed to match the file, and serves corrected SRTs.

## Hard constraints (protocol facts, do not fight these)

- Stremio subtitle handlers receive only: type, id (videoId, e.g. tt1234567 or tt1234567:1:2), and extra with videoHash (OpenSubtitles hash), videoSize, filename. No stream URL, no access to the video file or its embedded subtitle tracks.
- The subtitle list response must return in under ~3 seconds or Stremio ignores the addon. Heavy work cannot happen in the list handler.
- Served subtitle URLs must be HTTPS and publicly reachable.

## Architecture

Node.js. Either stremio-addon-sdk or plain Express implementing the addon protocol manually (prefer Express, we need custom routes anyway).

Two-phase design:

1. List phase (/subtitles/:type/:id/:extra.json): fetch candidate Hebrew subtitle metadata from providers, respond immediately with entries whose URLs point at our own server: /fix/:videoHash/:videoSize/:provider/:subId.srt. Zero alignment work here. Target under 1.5s.
2. Serve phase (/fix/...): triggered only when the user actually selects a Hebrew subtitle. Do the alignment, serve the corrected SRT. Target under 2s cold, instant from cache.

## Timing reference

The reference is a subtitle matched to the file by videoHash (+ videoSize) from OpenSubtitles, any language, prefer English. A hash match means it was uploaded for this exact file, so its timings are ground truth.

Fallback chain when no hash match exists:
1. Filename match: parse release group / source / resolution from filename and find a reference sub tagged with the same release.
2. No reference at all: serve the best Hebrew candidate unmodified, with [unsynced] appended to its display name.

## Hebrew subtitle sources

Provider interface (search(imdbId, season?, episode?) -> [{id, downloadUrl, release, fps?}], download(id) -> srtText). Implement:
- OpenSubtitles REST API v2 (needs API key, respect rate limits)
- Wizdom (wizdom.xyz JSON API, keyed by IMDb id)
- Ktuvit (optional, behind a flag, requires login)

Rank candidates by release-name similarity to filename before alignment so the first attempt usually succeeds.

## Alignment algorithm (core)

Given reference SRT R (correct timing) and Hebrew SRT H (unknown timing):

1. Signal correlation (primary, no AI): convert each SRT to a binary speech-activity signal sampled at 10ms (1 while a cue is on screen, 0 otherwise). Cross-correlate (FFT-based) to find the best global offset. Then match individual cues (nearest neighbor within a window after applying the offset) and fit a robust linear regression t' = a*t + b over matched cue start times (RANSAC or Theil-Sen, resistant to outlier cues like translator credits). The slope a handles framerate drift; expect values like 1.0 (same), 25/23.976, 23.976/25. If a known fps ratio is within 0.1% of the fitted slope, snap to the exact ratio.
2. Quality gate: accept if median absolute residual of matched cues < 300ms and match coverage > 60% of Hebrew cues. Reject means try the next Hebrew candidate.
3. AI verification (secondary, one call max per candidate): after a passing fit, sample 3 cues from the start, 3 from the middle, 3 from the end of H. For each, take the reference cue nearest to the transformed timestamp. Send all 9 pairs in a single prompt to a cheap model (config: model name + API endpoint; default claude-haiku via Anthropic API) asking for a per-pair yes/no "is this Hebrew line a plausible translation of this English line" plus overall verdict, JSON output. Require 7/9. This catches the case where two different movies or cuts correlate by accident. Make this step optional via env flag AI_VERIFY=true|false; the correlation gate alone should be usable free-tier.
4. Multi-anchor consistency: the start/middle/end anchor pairs from step 3 must all sit within 300ms after transform. If start matches but end drifts, the source has a mid-file discontinuity (different cut). Reject the candidate; do not attempt piecewise fixes in v1 (note as v2: segment the file at large residual jumps and fit per segment).
5. Apply t' = a*t + b to every cue in H, clamp negatives, re-serialize SRT (UTF-8, preserve RTL text exactly, never touch cue text), serve.

## Caching

- Key: videoHash + videoSize + provider + subId. Store the final SRT. TTL 30 days, LRU cap.
- Also cache: reference sub per videoHash (24h), provider search results per imdbId+episode (6h), negative results (1h).
- Storage: filesystem or SQLite, single-node. Redis optional behind an interface.

## Config (env)

PORT, OPENSUBTITLES_API_KEY, AI_VERIFY, AI_API_KEY, AI_MODEL, AI_BASE_URL, CACHE_DIR, MAX_CANDIDATES (default 5, how many Hebrew subs to try before giving up).

## Edge cases

- videoHash missing from the request (some clients/streams): skip hash reference, go straight to filename fallback.
- Hebrew sub encoding: many are Windows-1255. Detect encoding (chardet), convert to UTF-8 before parsing.
- SRT parsing must tolerate malformed files: overlapping cues, missing indices, BOM, \r\n variance.
- Series: id format ttXXXXXXX:season:episode; providers must search per episode.
- Reference sub may itself be Hebrew (hash-matched Hebrew sub exists): in that case serve it directly, skip everything.
- Two Stremio requests for the same uncached SRT arriving concurrently: deduplicate in-flight work per cache key.

## Manifest

{
  "id": "org.hebsync",
  "version": "1.0.0",
  "name": "HebSync",
  "description": "Hebrew subtitles, retimed to your exact file",
  "resources": ["subtitles"],
  "types": ["movie", "series"],
  "idPrefixes": ["tt"],
  "catalogs": []
}

## Deliverables

- src/ with: addon routes, provider implementations, align.js (correlation + robust fit, pure functions, no IO), verify.js (AI call), srt.js (parse/serialize), cache layer.
- Unit tests for align.js: synthetic cases for pure offset, 25→23.976 drift, offset+drift, non-matching file (must reject), credits-cue outliers.
- Integration test with two real SRT fixtures (English reference + shifted Hebrew).
- Dockerfile, README with install URL instructions (/manifest.json).
- Structured logging per request: candidate tried, fit params (a, b), residual, verdict, timing per phase.

## Non-goals (v1)

Piecewise alignment for different cuts, translation/generation of subtitles, non-Hebrew target languages (but keep language configurable in code so it is a one-line change), user configuration UI.

## Build style (mandatory, "ponytail mode")

Lazy-senior-dev discipline: minimum code that works, fewest files, no unrequested abstractions, no scaffolding "for later", stdlib/already-installed deps before new ones, deletion over addition, boring over clever. Deliberate simplifications marked with a `// ponytail:` comment naming the ceiling and upgrade path. Everything in Deliverables above IS requested — do not simplify those away. No em dashes in any generated text.
