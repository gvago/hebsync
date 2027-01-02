# stremio-addons.net listing

Submit at https://stremio-addons.net (sign in with a Stremio account, "Submit addon").

- **Manifest URL (base only, never a personal `/u/…` link):** `https://hebsync.vago.co.il/manifest.json`
- **Category:** subtitles
- **Language:** Hebrew
- **Adult:** no
- **Fork:** no
- **Source code:** https://github.com/gvago/hebsync (AGPL-3.0)
- **Logo:** served by HebSync at `https://hebsync.vago.co.il/logo.png` and already in the manifest (`src/logo.png`, made with Gemini)
- **Backdrop:** `https://hebsync.vago.co.il/background.png`, also in the manifest (`src/background.png`, 1280×800)

After approval, use "Claim" on the addon page. Put the `stremioAddonsConfig` object it gives you (`issuer` + `signature`) into the manifest in `src/app.js`, redeploy, and finish the claim.

## Short description

Hebrew subtitles from Wizdom, Ktuvit, OpenSubtitles and SubDL, retimed to the exact file you play (ad-break cuts included), with correct right-to-left punctuation and optional Gemini translation.

## Documentation (paste into the listing)

**HebSync: Hebrew subtitles that actually line up**

Most Hebrew subtitles are timed for one release, and the one you're playing often differs: a few seconds off, or drifting after every ad break. HebSync collects Hebrew subtitles from Wizdom, Ktuvit, OpenSubtitles, Stremio's OpenSubtitles catalog and SubDL, and retimes each one to the file you're actually watching.

**How it syncs**
- **With TorBox or Real-Debrid (via Torrentio):** HebSync identifies the exact file you're playing and reads its embedded English subtitle timing straight from the file's index (a few hundred KB, never the video). It then retimes the Hebrew subtitle in segments, so cuts around ad breaks line up too.
- **Without debrid:** HebSync aligns against an English subtitle for the same title, matched to your exact file when one exists.
- If the evidence isn't strong enough, you get the subtitle unchanged with a short "לא סונכרן" (not synced) note at the start. HebSync never guesses.

Every entry says how it will be timed: ✅ matches your file, 🔧 synced automatically, 🤖 machine translation.

**Also**
- Correct right-to-left punctuation in every player, whichever site the subtitle came from.
- Credit and advert lines removed.
- Optional: add your own free Gemini API key on the Configure page, and HebSync translates the English subtitle to Hebrew when no Hebrew one exists (listed last, as 🤖).

**Setup**
1. Install. Subtitles work right away.
2. For exact-file sync with TorBox / Real-Debrid, tap **Configure** → **Connect Stremio**, and open the link on a device signed in to the Stremio account you watch on. HebSync finds your Torrentio debrid setup and updates itself. No keys to copy.
3. Restart Stremio.

**Privacy**
- You approve on Stremio's own site, so HebSync never sees your password.
- Your debrid key (and Gemini key, if you add one) is kept only inside your own encrypted addon link. The server stores no keys.
- Only TorBox / Real-Debrid files that are already cached are read, and only their index.

**Open source:** https://github.com/gvago/hebsync (AGPL-3.0). Report a subtitle problem there.
