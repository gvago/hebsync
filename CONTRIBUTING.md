# Contributing to HebSync

Thanks for helping. Hebrew subtitles stay usable because people report what breaks and fix it.

## Reporting a problem

Open an issue with the "Subtitle problem" form. It asks for the title and episode, the source (Wizdom, Ktuvit, OpenSubtitles, SubDL, machine translation) and the release name shown in the subtitle list, your app and device, and what looked wrong. A screenshot of a badly displayed line helps with right-to-left issues.

Never paste your personal addon link (the `/u/...` URL): it holds your encrypted debrid configuration.

## Changing the code

```sh
npm install
npm test
```

- Node 22, no build step. Tests use `node:test` and run offline against fakes; please add one for any behaviour you change.
- Keep changes small and focused. Comments explain why, not what.
- Validate anything that arrives from a request before it reaches a provider or the cache, and never log keys, tokens or personal links.
- A new subtitle source goes in `src/providers.js` with a `search` (and, for English timing references, `english`) method, a strict id format in `validateFixParams`, and a test with a fake `fetch`.

By contributing you agree that your contribution is licensed under the AGPL-3.0, like the rest of the project.
