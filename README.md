# HebSync

<img src="src/logo.png" alt="HebSync logo" width="96" align="right">

Hebrew subtitles for Stremio, retimed to the exact file you play.

Most Hebrew subtitles are timed for one release, and the one you're playing often differs: a few seconds off, or drifting after every ad break. HebSync collects Hebrew subtitles from Wizdom, Ktuvit, OpenSubtitles, Stremio's OpenSubtitles catalog and SubDL, and retimes each one to your file:

- **With TorBox or Real-Debrid (via Torrentio):** HebSync reads the timing of a subtitle track embedded in the exact file (English if there is one, otherwise any language) you're playing (a few hundred KB of its index, never the video) and retimes the Hebrew subtitle in segments, so cuts around ad breaks line up too.
- **Without debrid:** it aligns against an English subtitle for the same title.

Every subtitle also gets correct right-to-left punctuation and is cleaned of credit and advert lines. With your own free Gemini API key, HebSync can translate the English subtitle to Hebrew when no Hebrew one exists.

## Use it

Install the hosted instance: open **https://hebsync.vago.co.il/configure**, or add `https://hebsync.vago.co.il/manifest.json` in Stremio. Configure connects your Stremio account and takes your TorBox or Real-Debrid key from the Torrentio or Comet addon you already have, so there's nothing to paste; your keys live only inside your encrypted personal addon link.

## Self-host

```sh
npm install
PORT=7000 PUBLIC_BASE_URL=https://your-host.example npm start
```

Stremio needs the subtitle URLs on public HTTPS. The `Dockerfile` builds a small production image. Sources without credentials (OpenSubtitles without an API key, Ktuvit without an account) are simply skipped.

## Configuration

- `PORT`: HTTP port, default 7000
- `PUBLIC_BASE_URL`: public HTTPS origin used in subtitle URLs
- `OPENSUBTITLES_API_KEY`: OpenSubtitles REST API v2 key

Subtitle sources: Wizdom, Ktuvit, OpenSubtitles, Stremio's OpenSubtitles addon (`opensubtitles-v3.strem.io`, the opensubtitles.org catalog with free downloads) and SubDL. SubDL runs only on each user's own free API key, added on Configure: a key allows 2,000 searches a day, so one server key can't serve everyone. Public installs without a key skip SubDL. Timing needs an English reference; HebSync takes one matched to the exact file by hash from OpenSubtitles first, then the free sources, and spends OpenSubtitles' download allowance (5 a day per server without a login) only as a last resort. Downloaded files are cached for a year. OpenSubtitles entries leave the list once that allowance is spent, until it resets at midnight UTC. HebSync never asks for anyone's OpenSubtitles password: their API has no user token, only a username and password login.

Every served subtitle is cleaned (credit and advert lines removed, VTT/ASS converted to SRT) and given one right-to-left layout: punctuation at the end of the line and an RLE mark (U+202B) opening each Hebrew line, the form OpenSubtitles uses. Some sources store "pre-reversed" lines with punctuation typed at the start; those are turned around. List entries are labelled by how they will be timed (✅ matches your file, 🔧 synced automatically, 🤖 machine translation).

Machine translation (optional, per user): on Configure a user can add their own Gemini API key. When they do, an English subtitle is translated to Hebrew with `gemini-flash-lite-latest` (about 10 s an episode) and listed last; hearing-impaired tags are dropped first. Each translation is cached and shared: once anyone has translated an episode, every HebSync user sees that translation in the list, with or without a key. It is prepared ahead of time when no human Hebrew subtitle exists. The key lives only in the user's encrypted personal link.

No TorBox or Real-Debrid: a user can still connect with only a Gemini or SubDL key. The personal install then adds subtitles only, timed against a matching English subtitle instead of the exact file.
- `AI_VERIFY`: `true` enables optional translation verification
- `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`: OpenAI-compatible verification endpoint
- `AI_DAILY_CAP`: maximum AI calls per UTC day, default 100
- `CACHE_DIR`: filesystem cache directory, default `.cache`
- `CACHE_MAX_BYTES`: byte cap, default 256 MiB
- `MAX_CANDIDATES`: list result cap, default 5
- `ALIGN_CONCURRENCY`: concurrent alignment worker cap, default 2
- `SERVE_TIMEOUT_MS`: hard alignment timeout, default 1800 ms
- `RATE_BURST`, `RATE_PER_MINUTE`: per-IP token bucket settings for subtitle work; files already in the cache don't count
- `STATS_DIR`: daily usage counts, one JSON file per UTC day (no titles, keys or IPs), default `CACHE_DIR/stats`. Today's counts are also in `/health`
- `ALERT_TELEGRAM_TOKEN`, `ALERT_TELEGRAM_CHAT`, `ALERT_TELEGRAM_THREAD` (optional): a Telegram bot, chat and forum topic for alerts when a shared source starts refusing HebSync, stops answering, or OpenSubtitles runs out for the day. At most one message per problem every 6 hours
- `KTUVIT_ENABLED`: exposes the current no-result stub when `true`

### Release-bound sync (any user, their own TorBox)

Stremio subtitle requests carry no playback URL, so exact-file sync also needs HebSync to serve streams. The plain addon is configurable: its Configure button opens `https://your-host/configure`. "Connect Stremio" uses Stremio's device-link approval (`link.stremio.com`). HebSync looks for a Torrentio addon with TorBox or Real-Debrid in their collection, then for a Comet addon (whose config is plain base64 JSON) and builds a Torrentio config from its key. MediaFusion and AIOStreams encrypt their configs, so for those it asks for the key and checks it with the provider, then writes a personal HebSync into their collection in place of the plain one. The Stremio auth key only travels sealed, for at most 10 minutes, and is never stored. A manual fallback turns a pasted Torrentio TorBox URL or TorBox key into a personal install link with the same addon id. Installing it replaces plain HebSync with one that serves subtitles and streams. That config is AES-GCM encrypted inside the install URL and inside every subtitle URL. The server stores no user keys, and only ever contacts `torrentio.strem.fun` plus the allowed TorBox hosts.

The personal addon relists the user's Torrentio TorBox streams with HebSync subtitles bound to each stream's `infoHash` + `fileIdx`. On fetch, HebSync re-resolves that stream with the user's own config. A file played from another addon that Torrentio doesn't list, such as one saved in the user's TorBox or Real-Debrid library, is looked up in that library by exact name and byte size and read through a link from the debrid service. It reads only the Matroska `SeekHead`/`Info`/`Tracks`/`Cues` with bounded range requests and retimes the Hebrew cues piecewise against the English text track's cue onsets. Weak evidence falls back to the OpenSubtitles reference path, matched by this file's hash, then to the unmodified subtitle. File indexes and retimed output are shared across users, keyed by `infoHash` + `fileIdx`.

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

- A selected subtitle is aligned only against its own request. Failed gates return that same subtitle unmodified and mark the response filename with `[unsynced]`. When the sync simply needs longer than the serve timeout, the subtitle says so and asks to pick it again in a minute; the sync keeps running and is cached.
- On the same path, a Hebrew file whose timing drifts irregularly is moved line by line: HebSync finds the English file it was timed to and follows the shared words to the English file that fits the video. The personal list is short: the subtitle that fits the video and covers most of its lines, the machine translation, and up to two others that fit but are cut differently.
- When a Hebrew subtitle is moved onto the playing file through its English, stretches of lines your copy doesn't say, such as betting adverts recorded in another copy, are removed.
- Subtitles HebSync timed to your exact file show a short credit 10 seconds before the first line, or in an empty space in the first 5 minutes.
- Films and episodes already in your TorBox library are listed first in the streams, with a ✅ when a synced Hebrew subtitle is ready.
- A machine translation says so in its own short credit line, since TVs show only the addon name in the subtitle list.
- Lines a synced Hebrew subtitle leaves out are filled in from the machine translation, when there is one or you added a Gemini key.
- Piecewise alignment for mid-file cut changes runs on the release-bound path (MKV files with a text subtitle track, in any language, in `Cues`), and on the regular path only when OpenSubtitles matched the English reference to the exact file by hash.
- No translation or subtitle generation.
- Hebrew is the only target language and is a single code constant.
- Ktuvit authentication and downloads are not implemented.
- In-memory rate and AI counters reset on restart and are single-node only.
- The filesystem cache TTL metadata is process-local. Files survive restart, but their original TTL does not. A production upgrade can store expiry metadata beside each hashed entry.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). For a subtitle that came out wrong, the issue form asks for the details needed to reproduce it.

## License

HebSync is free software under the [GNU Affero General Public License v3.0](LICENSE). You may use, change and run it, including as a service. If you run a modified version for others over a network, you must offer them its source code under the same license.

The name "HebSync" and its logo are not covered by the license. Forks and hosted copies are welcome under another name.
