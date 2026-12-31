// Configure page: Stremio device-link connect (primary) and manual Torrentio/debrid paste (fallback). All dynamic text goes through textContent.
export const CONFIGURE_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>HebSync · Connect</title>
<style>
:root{--bg:#0d0b14;--card:#17131f;--line:#2a2337;--text:#efeaf7;--muted:#a59cb6;--accent:#8a5cf6;--accent2:#c084fc;--ok:#34d399;--err:#f87171;--radius:16px}
*{box-sizing:border-box}
html,body{margin:0;background:radial-gradient(1200px 600px at 50% -200px,#2b1a4d 0%,var(--bg) 60%) fixed;color:var(--text);font:16px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:30rem;margin:0 auto;padding:2.5rem 1.25rem 3rem}
.brand{display:flex;align-items:center;gap:.75rem;margin-bottom:.25rem}
.logo{width:2.8rem;height:2.8rem;filter:drop-shadow(0 8px 18px rgba(138,92,246,.45))}
h1{font-size:1.6rem;margin:0;letter-spacing:-.01em}
.tag{color:var(--muted);margin:.35rem 0 1.75rem}
.tag span{display:block;direction:rtl;text-align:left;font-size:.95rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:1.5rem;margin-bottom:1rem}
.card h2{font-size:1.1rem;margin:0 0 .35rem}
.card p{margin:.25rem 0 1rem;color:var(--muted)}
.btn{appearance:none;border:0;border-radius:12px;padding:.85rem 1.2rem;font-family:inherit;font-weight:600;font-size:1rem;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:.5rem;text-decoration:none;width:100%;color:#fff;background:linear-gradient(135deg,var(--accent),#7c3aed);transition:transform .08s,filter .15s}
.btn:hover{filter:brightness(1.1)}.btn:active{transform:scale(.99)}
.btn.ghost{background:transparent;border:1px solid var(--line);color:var(--text)}
.btn[disabled]{opacity:.6;cursor:default}
.code{font:700 2.4rem/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.3em;text-align:center;padding:1rem 0 .5rem;margin-left:.3em}
.qr{display:block;margin:.5rem auto 1rem;width:168px;height:168px;border-radius:12px;background:#fff;padding:8px}
.wait{display:flex;align-items:center;gap:.6rem;justify-content:center;color:var(--muted);font-size:.95rem;margin-top:1rem}
.spin{width:1rem;height:1rem;border:2px solid var(--line);border-top-color:var(--accent2);border-radius:50%;animation:s 0.8s linear infinite}
@keyframes s{to{transform:rotate(360deg)}}
.done{text-align:center}
.check{width:3.5rem;height:3.5rem;border-radius:50%;margin:.25rem auto 1rem;display:grid;place-items:center;background:rgba(52,211,153,.12);color:var(--ok);font-size:1.8rem}
label{display:block;font-size:.9rem;color:var(--muted);margin-bottom:.4rem}
input{width:100%;padding:.8rem .9rem;border-radius:10px;border:1px solid var(--line);background:#0f0c16;color:var(--text);font:inherit;margin-bottom:.9rem}
input:focus{outline:2px solid var(--accent);outline-offset:1px}
.err{color:var(--err);font-size:.92rem;margin:.25rem 0 .75rem}
.row{display:flex;gap:.6rem}.row .btn{flex:1}
details{margin-top:.5rem}
.mt{margin:1rem 0;padding:.9rem 1rem;border:1px solid rgba(255,255,255,.12);border-radius:12px}.mt h3{font-size:1rem;margin:0 0 .35rem}.mt p{margin:0 0 .75rem}
summary{cursor:pointer;color:var(--muted);padding:.5rem 0;list-style:none}
summary::before{content:"▸ ";}details[open] summary::before{content:"▾ ";}
.fine{color:var(--muted);font-size:.85rem;line-height:1.5;margin-top:1.5rem}
.fine b{color:var(--text);font-weight:600}
.setup{list-style:none;padding:0;margin:.25rem auto 1rem;text-align:left;display:inline-block}.setup li{padding:.15rem 0}.setup .on{color:var(--ok)}.setup .off{color:var(--muted)}
.hidden{display:none}
a{color:var(--accent2)}
</style>
</head>
<body>
<main>
  <div class="brand"><img class="logo" src="/logo.png" alt=""><h1>HebSync</h1></div>
  <p class="tag">Hebrew subtitles timed to the exact file you're playing, TorBox and Real-Debrid streams included.<span>כתוביות בעברית, מסונכרנות בדיוק לקובץ שאתם צופים בו</span></p>

  <section class="card hidden" id="current">
    <h2>Your current install</h2>
    <ul class="setup" id="current-setup"></ul>
    <p>To change something, connect again below. Keys you leave empty stay as they are. HebSync updates itself in your Stremio, so you don't need to reinstall. Restart Stremio afterwards.</p>
  </section>

  <section class="card" id="step-start">
    <h2>Connect your Stremio</h2>
    <p>Sign in once through Stremio and HebSync sets itself up. It takes the TorBox or Real-Debrid key from the Torrentio or Comet addon you already have, so there's nothing to copy. That key is how HebSync opens the file you're watching and times the Hebrew to it.</p>
    <div class="mt" id="mt-box">
      <h3>Translation (optional)</h3>
      <p>When a title has no Hebrew subtitle, HebSync can translate the English one with Gemini. You need your own Gemini API key, which is free from <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a> (Get API key). The translation shows up last in the list as "🤖 תרגום מכונה". It's a key, not your Google password, and you can revoke it there whenever you want.</p>
      <label for="gemini">Gemini API key</label>
      <input id="gemini" autocomplete="off" spellcheck="false" placeholder="AIza… or AQ.…">
    </div>
    <div class="mt" id="sd-box">
      <h3>More Hebrew subtitles from SubDL (optional)</h3>
      <p>SubDL often has Hebrew subtitles the other sources don't. Its API is free but limited per key, so each person uses their own. Sign up at <a href="https://subdl.com" target="_blank" rel="noopener">subdl.com</a>, then copy your key from the <a href="https://subdl.com/panel/api" target="_blank" rel="noopener">API page</a>.</p>
      <label for="subdl">SubDL API key</label>
      <input id="subdl" autocomplete="off" spellcheck="false" placeholder="Your SubDL API key">
    </div>
    <button class="btn" id="connect">Connect Stremio</button>
    <div class="err hidden" id="start-err"></div>
    <p class="fine"><b>On a phone?</b> The key links may open in this same window. Come back to this page within the hour and whatever you've pasted is still here.</p>
    <p class="fine"><b>Already using HebSync?</b> You can come back here any time to add or change a key. Connecting again updates the HebSync you have, so there's nothing to uninstall or reinstall. Restart Stremio afterwards.</p>
  </section>

  <section class="card hidden" id="step-code">
    <h2>Approve on Stremio</h2>
    <p>Open this link on a device that's signed in to <b>the Stremio account you actually watch on</b>, probably the one on your TV. Stremio will say <b>"Remote login to new device succeeded"</b>. That's the approval; there's no button to press. A few seconds later HebSync adds itself to that account, and you don't have to come back here. Restart Stremio to see it.</p>
    <div class="code" id="code"></div>
    <img class="qr" id="qr" alt="QR code for the Stremio approval link">
    <a class="btn" id="link" target="_blank" rel="noopener">Open link.stremio.com</a>
    <div class="wait"><div class="spin"></div><span id="wait-text">Waiting for Stremio. You can leave this page.</span></div>
  </section>

  <section class="card hidden" id="step-key">
    <h2>Add your debrid key</h2>
    <p>You're connected, but none of your addons has a TorBox or Real-Debrid key HebSync can read. It checks Torrentio and Comet; MediaFusion and AIOStreams encrypt theirs. Paste the key here. TorBox has it under <a href="https://torbox.app/settings" target="_blank" rel="noopener">Settings → API Key</a>, Real-Debrid under <a href="https://real-debrid.com/apitoken" target="_blank" rel="noopener">API token</a>.</p>
    <label for="tbkey">TorBox API key or Real-Debrid API token</label>
    <input id="tbkey" autocomplete="off" spellcheck="false" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx">
    <div class="err hidden" id="key-err"></div>
    <button class="btn" id="finish">Finish</button>
    <p class="fine"><b>No TorBox or Real-Debrid?</b> You can still add translation and SubDL. HebSync then times subtitles against a matching English subtitle instead of your exact file. <a href="#" id="skip">Continue without one</a></p>
  </section>

  <section class="card hidden done" id="step-done">
    <div class="check">✓</div>
    <h2 id="done-title">HebSync is in your Stremio</h2>
    <ul class="setup" id="done-setup"></ul>
    <p id="done-account" class="hidden"></p>
    <p id="done-text">Restart Stremio or reopen Addons. Play a stream marked HebSync and the Hebrew subtitle is already timed to that file.</p>
  </section>

  <section class="card hidden" id="step-error">
    <h2>Something went wrong</h2>
    <p id="error-text"></p>
    <button class="btn ghost" id="retry">Try again</button>
  </section>


  <p class="fine"><b>Privacy.</b> You approve on Stremio's own site, so HebSync never sees your password. It uses the Stremio sign-in once to update your addon list and then throws it away. Your debrid key, and your Gemini key if you added one, are stored only inside your encrypted personal addon link. The server doesn't keep a copy.</p>
  <details class="card" id="manual">
    <summary>Can't use Connect? Set it up by hand</summary>
    <p>You only need this if Connect didn't work for you. Paste your Torrentio link (it has <code>torbox=</code> or <code>realdebrid=</code> in it) or your TorBox / Real-Debrid key, and you'll get a link to install yourself. No debrid service? Leave this empty and add a Gemini or SubDL key above.</p>
    <label for="manual-in">Torrentio URL or debrid key</label>
    <input id="manual-in" autocomplete="off" spellcheck="false" placeholder="https://torrentio.strem.fun/…torbox=…/manifest.json">
    <div class="err hidden" id="manual-err"></div>
    <button class="btn ghost" id="manual-go">Get my install link</button>
    <div class="hidden" id="manual-out">
      <ul class="setup" id="manual-setup" style="margin-top:1rem"></ul>
      <p>This is your personal link. Your debrid settings are encrypted inside it, so don't share it. Installing it replaces the HebSync you have now; you don't need to remove it first.</p>
      <div class="row"><a class="btn" id="manual-install">Install in Stremio</a><button class="btn ghost" id="manual-copy">Copy link</button></div>
    </div>
  </details>
</main>
<script>
const $ = id => document.getElementById(id), steps = ["step-start","step-code","step-key","step-done","step-error"];
function show(id){ for (const s of steps) $(s).classList.toggle("hidden", s !== id); $("manual").classList.toggle("hidden", id === "step-done"); if (id === "step-done") $("current").classList.add("hidden"); }
function err(el, text){ $(el).textContent = text || ""; $(el).classList.toggle("hidden", !text); }
async function post(path, body){ const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }); let data = {}; try { data = await r.json(); } catch {} if (!r.ok && !data.status) data = { status: "error", message: r.status === 429 ? "Too many attempts. Wait a minute and try again." : "The server couldn't complete that." }; return data; }
const KQ = new URLSearchParams(location.search), store = (() => { try { return window.sessionStorage; } catch { return null; } })(), KEEP = KQ.get("keep") || (KQ.get("current") ? store?.getItem("hs-keep") : null); if (KQ.get("keep")) { try { store?.setItem("hs-keep", KEEP); } catch {} history.replaceState(null, "", location.pathname + location.search.replace(/[?&]keep=[^&]*/, "")); } // the sealed install link, kept for this tab only, so a reload still keeps the saved keys
function mtBody(){ const g = $("gemini").value.trim(), d = $("subdl").value.trim(); return { ...(g ? { gemini: g } : {}), ...(d ? { subdl: d } : {}), ...(KEEP ? { keep: KEEP } : {}) }; }
// On phones Stremio opens this page in its own browser view, which ignores "new tab", so the key links replace this page.
// The keys typed so far are kept on this device for an hour and removed once HebSync is installed.
const DRAFT = "hs-draft", local = (() => { try { return window.localStorage; } catch { return null; } })();
function forgetDraft(){ try { local?.removeItem(DRAFT); } catch {} }
let draftAt = 0; try { const d = JSON.parse(local?.getItem(DRAFT) || "null"); if (d && Date.now() - d.at < 3600000) { draftAt = d.at; for (const id of ["gemini", "subdl"]) if (d[id] && !$(id).value) $(id).value = d[id]; } else forgetDraft(); } catch { forgetDraft(); }
for (const id of ["gemini", "subdl"]) $(id).addEventListener("input", () => { const gemini = $("gemini").value.trim(), subdl = $("subdl").value.trim(); if (!gemini && !subdl) { draftAt = 0; return forgetDraft(); } draftAt = draftAt || Date.now(); try { local?.setItem(DRAFT, JSON.stringify({ gemini, subdl, at: draftAt })); } catch {} }); // one hour from the first paste, not the last
const MT_BAD = "Google didn't accept that Gemini key. Check it, or clear it to continue without translation.", SD_BAD = "SubDL didn't accept that key. Check it, or clear it to continue without SubDL.";
const DEBRID = { torbox: "TorBox", realdebrid: "Real-Debrid" }, FROM = { torrentio: "found in your Torrentio addon", comet: "found in your Comet addon", pasted: "the key you pasted", kept: "your saved key" };
function setupList(el, s){
  const items = [DEBRID[s.debrid] ? [true, DEBRID[s.debrid] + " key" + (FROM[s.from] ? ", " + FROM[s.from] : "")] : [false, "No TorBox or Real-Debrid, so subtitles are timed against a matching English subtitle"],
    s.translation ? [true, "Translation on, your Gemini key works"] : [false, "Translation off, no Gemini key added"],
    s.subdl ? [true, "SubDL on, your key works"] : [false, "SubDL off, no SubDL key added"]];
  $(el).replaceChildren(...items.map(([on, text]) => { const li = document.createElement("li"); li.className = on ? "on" : "off"; li.textContent = (on ? "✓ " : "– ") + text; return li; }));
}
{ const q = new URLSearchParams(location.search), c = q.get("current"); if (c === "torbox" || c === "realdebrid" || c === "none") { setupList("current-setup", { debrid: c, translation: q.get("mt") === "1", subdl: q.get("sd") === "1" }); $("current").classList.remove("hidden"); } }
function fail(message){ $("error-text").textContent = message || "Please try again."; show("step-error"); }
function installed(d){ forgetDraft(); if (d.setup) setupList("done-setup", d.setup); $("done-title").textContent = d.replaced ? "HebSync is updated in your Stremio" : "HebSync is in your Stremio"; if (d.account) { $("done-account").textContent = "Added to the Stremio account " + d.account + ". Not the right account? Sign in as the right one on link.stremio.com and connect again."; $("done-account").classList.remove("hidden"); } show("step-done"); }
let session = null, polling = null;
async function poll(started){
  if (Date.now() - started > 9 * 60 * 1000) return fail("The approval code expired. Start again.");
  const d = await post("/api/link/poll", { session });
  if (d.status === "pending") { polling = setTimeout(() => poll(started), 2500); return; }
  if (d.status === "installed") return installed(d);
  if (d.status === "need_key") { session = d.session; show("step-key"); $("tbkey").focus(); return; }
  fail(d.message);
}
$("connect").onclick = async () => {
  $("connect").disabled = true; err("start-err");
  const d = await post("/api/link/start", mtBody()); $("connect").disabled = false;
  if (d.status === "bad_gemini") { $("gemini").focus(); return err("start-err", MT_BAD); }
  if (d.status === "bad_subdl") { $("subdl").focus(); return err("start-err", SD_BAD); }
  if (d.status !== "ok") return err("start-err", d.message || "Stremio isn't reachable right now.");
  session = d.session; $("code").textContent = d.code; $("qr").src = d.qrcode; $("link").href = d.link; $("link").textContent = "Open " + d.link.replace("https://", "");
  show("step-code"); poll(Date.now());
};
$("finish").onclick = async () => {
  $("finish").disabled = true; err("key-err");
  const d = await post("/api/link/finish", { session, torbox: $("tbkey").value.trim() }); $("finish").disabled = false;
  if (d.status === "installed") return installed(d);
  if (d.status === "bad_key") return err("key-err", "TorBox / Real-Debrid didn't accept that key. Check it and try again.");
  fail(d.message);
};
$("skip").onclick = async e => {
  e.preventDefault(); err("key-err");
  const d = await post("/api/link/finish", { session, skip: true });
  if (d.status === "installed") return installed(d);
  if (d.status === "no_keys") return err("key-err", "Without TorBox or Real-Debrid, HebSync's personal setup only adds translation and SubDL. Start again and add a Gemini or SubDL key, or keep the plain HebSync.");
  fail(d.message);
};
$("retry").onclick = () => { clearTimeout(polling); session = null; show("step-start"); };
$("manual-go").onclick = async () => {
  err("manual-err"); $("manual-out").classList.add("hidden");
  const d = await post("/api/manual", { torrentio: $("manual-in").value.trim(), ...mtBody() });
  if (d.status === "bad_gemini") { $("gemini").focus(); return err("manual-err", MT_BAD); }
  if (d.status === "bad_subdl") { $("subdl").focus(); return err("manual-err", SD_BAD); }
  if (!d.installUrl) return err("manual-err", d.message || "That isn't a Torrentio URL with torbox= or realdebrid=, or a TorBox / Real-Debrid key.");
  forgetDraft(); if (d.setup) setupList("manual-setup", d.setup); $("manual-install").href = d.installUrl.replace(/^https:/, "stremio:"); $("manual-copy").dataset.url = d.installUrl; $("manual-out").classList.remove("hidden");
};
$("manual-copy").onclick = async e => { try { await navigator.clipboard.writeText(e.target.dataset.url); e.target.textContent = "Copied"; } catch { prompt("Copy your link:", e.target.dataset.url); } };
</script>
</body>
</html>`;
