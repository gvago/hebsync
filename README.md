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
- `SUBDL_API_KEY` (optional): a free [SubDL](https://subdl.com/panel/api) key. Adds SubDL as a Hebrew source and an English reference source (2,000 searches a day).

Subtitle sources: Wizdom, Ktuvit, OpenSubtitles, Stremio's OpenSubtitles addon (`opensubtitles-v3.strem.io`, the opensubtitles.org catalog with free downloads) and SubDL. Timing needs an English reference; HebSync takes one matched to the exact file by hash from OpenSubtitles first, then the free sources, and spends OpenSubtitles' download allowance (5 a day per server without a login) only as a last resort. Downloaded files are cached for a year. OpenSubtitles entries leave the list once that allowance is spent, until it resets at midnight UTC. HebSync never asks for anyone's OpenSubtitles password: their API has no user token, only a username and password login.

Every served subtitle is cleaned (credit and advert lines removed, VTT/ASS converted to SRT) and given one right-to-left layout: punctuation at the end of the line and an RLE mark (U+202B) opening each Hebrew line, the form OpenSubtitles uses. Some sources store "pre-reversed" lines with punctuation typed at the start; those are turned around. List entries are labelled by how they will be timed (✅ matches your file, 🔧 synced automatically, 🤖 machine translation).

Machine translation (optional, per user): on Configure a user can add their own Gemini API key. When they do, an English subtitle is translated to Hebrew with `gemini-flash-lite-latest` (about 10 s an episode) and listed last; hearing-impaired tags are dropped first. Each translation is cached and shared, and it is prepared ahead of time when no human Hebrew subtitle exists. The key lives only in the user's encrypted personal link.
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

### Release-bound sync (any user, their own TorBox)

Stremio subtitle requests carry no playback URL, so exact-file sync also needs HebSync to serve streams. The plain addon is configurable: its Configure button opens `https://your-host/configure`. "Connect Stremio" uses Stremio's device-link approval (`link.stremio.com`). HebSync finds the user's Torrentio TorBox addon in their collection, or asks for a TorBox key checked against TorBox, then writes a personal HebSync into their collection in place of the plain one. The Stremio auth key only travels sealed, for at most 10 minutes, and is never stored. A manual fallback turns a pasted Torrentio TorBox URL or TorBox key into a personal install link with the same addon id. Installing it replaces plain HebSync with one that serves subtitles and streams. That config is AES-GCM encrypted inside the install URL and inside every subtitle URL. The server stores no user keys, and only ever contacts `torrentio.strem.fun` plus the allowed TorBox hosts.

The personal addon relists the user's Torrentio TorBox streams with HebSync subtitles bound to each stream's `infoHash` + `fileIdx`. On fetch, HebSync re-resolves that stream with the user's own config. It reads only the Matroska `SeekHead`/`Info`/`Tracks`/`Cues` with bounded range requests and retimes the Hebrew cues piecewise against the English text track's cue onsets. Weak evidence falls back to the OpenSubtitles reference path, matched by this file's hash, then to the unmodified subtitle. File indexes and retimed output are shared across users, keyed by `infoHash` + `fileIdx`.

- `RELEASE_SYNC_SECRET`: 24+ character server secret; rotating it invalidates every issued install link. Disabled when unset.
- `RELEASE_SYNC_HOSTS`: host suffixes allowed after the Torrentio redirect, default `torbox.app,tb-cdn.st,real-debrid.com`.
- `INDEX_TIMEOUT_MS` (default 4000), `TORRENTIO_TIMEOUT_MS` (default 8000).

## Tests

```sh
npm test
npm run proof
```

## Provider responsibility

HebSync sends an identifying User-Agent. Operators must obtain their own OpenSubtitles credentials and comply with provider terms, rate limits, attribution, and subtitle licensing. HebSync does not log API keys or provider download URLs.

## Known v1 limitations

- A selected subtitle is aligned only against its own request. Failed gates return that same subtitle unmodified and mark the response filename with `[unsynced]`.
- Piecewise alignment for mid-file cut changes runs on the release-bound path (MKV files whose English text track is in `Cues`), and on the regular path only when OpenSubtitles matched the English reference to the exact file by hash.
- No translation or subtitle generation.
- Hebrew is the only target language and is a single code constant.
- Ktuvit authentication and downloads are not implemented.
- In-memory rate and AI counters reset on restart and are single-node only.
- The filesystem cache TTL metadata is process-local. Files survive restart, but their original TTL does not. A production upgrade can store expiry metadata beside each hashed entry.
