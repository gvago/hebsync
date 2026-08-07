# HebSync

HebSync is a Stremio subtitle addon that lists Hebrew subtitles and retimes the selected subtitle against an OpenSubtitles reference matched to the exact video file.

## Install in Stremio

Run HebSync on a publicly reachable HTTPS origin, set `PUBLIC_BASE_URL` to that origin, then open this URL in Stremio:

```text
https://your-hebsync-host.example/manifest.json
```

For local protocol testing, the manifest is at `http://127.0.0.1:7000/manifest.json`. Stremio playback requires the subtitle URLs to be public HTTPS.

## Local run

```sh
npm install
PORT=7000 PUBLIC_BASE_URL=http://127.0.0.1:7000 npm start
```

OpenSubtitles degrades to no results when no API key is configured. Wizdom errors and timeouts are dropped from the list response. Ktuvit is a disabled stub.

## Configuration

- `PORT`: HTTP port, default 7000
- `PUBLIC_BASE_URL`: public HTTPS origin used in subtitle URLs
- `OPENSUBTITLES_API_KEY`: OpenSubtitles REST API v2 key
- `AI_VERIFY`: `true` enables optional translation verification
- `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`: OpenAI-compatible verification endpoint
- `AI_DAILY_CAP`: maximum AI calls per UTC day, default 100
- `CACHE_DIR`: filesystem cache directory, default `.cache`
- `CACHE_MAX_BYTES`: byte cap, default 256 MiB
- `MAX_CANDIDATES`: list result cap, default 5
- `ALIGN_CONCURRENCY`: concurrent alignment worker cap, default 2
- `SERVE_TIMEOUT_MS`: hard alignment timeout, default 1800 ms
- `RATE_BURST`, `RATE_PER_MINUTE`: per-IP token bucket settings
- `KTUVIT_ENABLED`: exposes the current no-result stub when `true`

## Tests

```sh
npm test
npm run proof
```

## Provider responsibility

HebSync sends an identifying User-Agent. Operators must obtain their own OpenSubtitles credentials and comply with provider terms, rate limits, attribution, and subtitle licensing. HebSync does not log API keys or provider download URLs.

## Known v1 limitations

- A selected subtitle is aligned only against its own request. Failed gates return that same subtitle unmodified and mark the response filename with `[unsynced]`.
- No piecewise alignment for mid-file cut changes.
- No translation or subtitle generation.
- Hebrew is the only target language and is a single code constant.
- Ktuvit authentication and downloads are not implemented.
- In-memory rate and AI counters reset on restart and are single-node only.
- The filesystem cache TTL metadata is process-local. Files survive restart, but their original TTL does not. A production upgrade can store expiry metadata beside each hashed entry.
