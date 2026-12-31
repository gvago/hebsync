# Contributing to HebSync

Thanks for helping. Hebrew subtitles stay usable because people report what breaks and fix it.

## Reporting a problem

Open an issue with the "Subtitle problem" form. It asks for the title and episode, the source (Wizdom, Ktuvit, OpenSubtitles, SubDL, machine translation) and the release name shown in the subtitle list, your app and device, and what looked wrong. A screenshot of a badly displayed line helps with right-to-left issues.

Never paste your personal addon link (the `/u/...` URL). It holds your encrypted debrid, Gemini and SubDL keys.

## Running it

```sh
npm install
npm test        # offline, about 10 seconds
npm start       # http://localhost:7000
```

Node 22 (the Docker image uses `node:22-alpine`), plain ES modules, no build step. Only two dependencies, `express` and `iconv-lite`; please don't add more for something a few lines can do.

Running locally works without any keys. OpenSubtitles needs `OPENSUBTITLES_API_KEY` and Ktuvit needs `KTUVIT_EMAIL` and `KTUVIT_HASHED_PASSWORD`. Put them in your shell or a `.env` you never commit. Gemini and SubDL keys belong to each user and arrive through the personal link, so the server has no shared key for them.

## Where things live

| File | What it does |
| --- | --- |
| `src/app.js` | Routes, the subtitle list, `/fix` and the Configure API |
| `src/providers.js` | Subtitle sources: search, download, cooldowns |
| `src/srt.js` | SRT parsing, cleanup and right-to-left normalisation |
| `src/align.js`, `src/piecewise.js` | Timing alignment against the English reference |
| `src/mkv.js`, `src/range.js` | Reading the cue index of the exact file being played |
| `src/release.js`, `src/stremio.js` | Personal links, debrid keys, Stremio connect |
| `src/translate.js` | Gemini machine translation |
| `src/configure-page.js` | The Configure page |

## Making a change

- Keep a pull request to one change, with a test for the behaviour you changed. Tests use `node:test` and fakes for `fetch`; none of them touch the network.
- Validate anything that comes from a request before it reaches a provider or the cache. A public request must never make the server fetch an arbitrary URL.
- Never log keys, tokens, playback URLs or personal links, and never put them in fixtures.
- Comments explain why, not what.
- A new subtitle source goes in `src/providers.js` with a `search` method (and `english` for timing references), a strict id format in `validateFixParams`, and a test with a fake `fetch`.

### Subtitle text

Subtitle files come from strangers, and `src/srt.js` runs on the request path, so:

- **Keep it linear.** One subtitle line can be thousands of characters. A regex with a lazy group next to a greedy one, or nested quantifiers, can take seconds on a crafted line and stall every other request. Try your change on a long line full of spaces and punctuation before you open the PR.
- **Test both right-to-left layouts.** Some sources store Hebrew "pre-reversed" (the closing punctuation typed at the start of the line), others store it logically, and some files mix the two. A fix for one layout needs a test showing the other is left alone.
- **Leave what's inside the words alone.** Niqqud stays on its letter, names like `.NET` or `C++` keep their punctuation, and a style tag such as `<i>` keeps wrapping what it wrapped.

## Review

Every pull request gets an automatic review from Qodo, and then a review from me. Please reply to each Qodo finding: fix it, or say why it doesn't apply. Run `npm test` before pushing; the PR should pass on the latest `main`.

By contributing you agree that your contribution is licensed under the AGPL-3.0, like the rest of the project.
