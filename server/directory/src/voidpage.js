// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The VOID PAGE: the one HTML page id.bento.page serves (G3, G4, G9′.6a).
//
// A mailed void link (links.js voidLink) opens it with everything in the
// fragment: the address, a 256-bit single-use token and the kind of link.
// The rules it keeps, each of which the rigs check in a real browser:
//
// - Opening it changes nothing and sends nothing. The page loads its own
//   script and stylesheet, reads the fragment, and takes the fragment out of
//   the address bar before anything else. A mail scanner that fetches the URL
//   gets this fixed page and never the token; only a button press POSTs.
// - It is fixed text. The only thing it shows from the link is the address,
//   through textContent. Which buttons it shows comes from the link's kind,
//   but the directory decides from its own record what the token may do.
// - It runs no WebAuthn and calls no WebAuthn Signal API (the
//   Permissions-Policy stops the first; nothing stops the second, which is why
//   no other page on id.bento.page runs script at all).
// - Its headers: script and style from this origin only, nothing inline, no
//   framing, no referrer, Trusted Types with no policy, nothing cached. A
//   response that lost them would let a page that frames it or injects into
//   it press the buttons, so the rig loads it framed and injected.
//
// The wording is a DRAFT for the maintainer.

export const VOID_PATHS = Object.freeze({ page: '/void', script: '/void.js', style: '/void.css' })

/** The page's own headers. Every other id.bento.page answer keeps worker.js's BASE. */
export const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join('; ')

export const PAGE_HEADERS = Object.freeze({
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': PAGE_CSP,
  'permissions-policy': 'publickey-credentials-get=(), publickey-credentials-create=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
})

export const VOID_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>bento/id</title>
<link rel="stylesheet" href="/void.css">
<script src="/void.js" defer></script>
</head>
<body>
<main>
<p class="brand">bento/id</p>
<noscript><p>This page needs JavaScript. Nothing has changed.</p></noscript>
<section id="loading" data-view><p>One moment.</p></section>
<section id="change" data-view hidden>
<h1>Stop this change?</h1>
<p>A change to the passkeys on the bento/id account for <strong data-address></strong> is waiting. The email that brought you here says what it is.</p>
<p id="hint-c" hidden>If you did not ask for this, your passkey was used for something you did not intend. Choose Cancel: it is always safe. Choose Remove only if you do not recognise the passkey that asked (the email names it).</p>
<p id="hint-o" hidden>If you did not ask for this, choose Cancel.</p>
<p class="buttons"><button id="cancel" type="button">Cancel this change</button>
<button id="remove" type="button" class="danger" hidden>Cancel, and remove the passkey that asked for it</button></p>
</section>
<section id="deletion" data-view hidden>
<h1>Stop the deletion of this account?</h1>
<p>Someone asked to DELETE the bento/id account for <strong data-address></strong>. When it takes effect, every passkey on it stops working and people can no longer check new work against it. The email that brought you here says when, and which key asked.</p>
<p id="hint-d" hidden>If you did not ask for this, a key on your account was used for something you did not intend. Choose Cancel: it is always safe, and the key that asked cannot ask for anything again for 72 hours. Choose Remove only if you do not recognise the key that asked (the email names it).</p>
<p id="hint-e" hidden>If you did not ask for this, choose Cancel.</p>
<p class="buttons"><button id="cancel-del" type="button">Cancel this deletion</button>
<button id="remove-del" type="button" class="danger" hidden>Cancel, and remove the key that asked for it</button></p>
</section>
<section id="reset" data-view hidden>
<h1>Stop this reset?</h1>
<p>A reset of the bento/id account for <strong data-address></strong> is waiting. When it takes effect, every passkey on the account is replaced by one new passkey.</p>
<p>If you did not ask for it, stop it. Your passkeys stay as they are.</p>
<p class="buttons"><button id="cancel-reset" type="button">Cancel this reset</button></p>
</section>
<section id="undo" data-view hidden>
<h1>Put the passkey back?</h1>
<p>A passkey on the bento/id account for <strong data-address></strong> was suspended, and will be removed. If it was the wrong passkey, put it back: it works again at once.</p>
<p class="buttons"><button id="undo-btn" type="button">Put the passkey back</button></p>
</section>
<section id="revert" data-view hidden>
<h1>Revert this change?</h1>
<p>During a security incident, a change through bento/home added a passkey to the bento/id account for <strong data-address></strong>. The email that brought you here names it.</p>
<p>If you did not ask for it, revert the change: that passkey is suspended at once and removed 72 hours later. The passkey that asked for the change is not affected.</p>
<p class="buttons"><button id="revert-btn" type="button" class="danger">Revert this change</button></p>
</section>
<section id="reverted" data-view hidden>
<h1>Reverted</h1>
<p>The passkey the change added can no longer be used. It will be removed at <span id="revert-removes"></span>. We sent an email with a link that puts it back, in case it was the wrong one.</p>
</section>
<section id="gone" data-view hidden>
<h1>Nothing to revert</h1>
<p>The passkey this change added is no longer on the account, or is already suspended. Nothing changed.</p>
</section>
<section id="incident" data-view hidden>
<h1>Stopped during a security incident</h1>
<p>This change was stopped at <span id="incident-at"></span>, during a security incident. Nothing changed. The email “Security incident: what bento/id did on your account” says more.</p>
</section>
<section id="cancelled" data-view hidden>
<h1>Cancelled</h1>
<p>Nothing changed. <span id="cool"></span></p>
<p id="back" hidden>The removal of the suspended passkey, which the reset had set aside, is waiting again: it takes effect at <span id="back-at"></span>. The link in the email that said it was suspended can still put it back until then.</p>
</section>
<section id="suspended" data-view hidden>
<h1>Cancelled, and the passkey is suspended</h1>
<p>The passkey that asked for the change can no longer be used. It will be removed at <span id="removes"></span>. We sent an email with a link that puts it back, in case it was the wrong one.</p>
</section>
<section id="restored" data-view hidden>
<h1>The passkey is back</h1>
<p>It can be used again, and it will not be removed.</p>
<p id="reset-again" hidden>The reset that is waiting now takes effect at <span id="reset-at"></span>: putting the passkey back starts its 72 hours again. The link in the email about the reset still stops it.</p>
</section>
<section id="late" data-view hidden>
<h1>Too late</h1>
<p id="late-text"></p>
</section>
<section id="used" data-view hidden>
<h1>This link was already used</h1>
<p>It was used at <span id="used-at"></span>. The email sent then says what it did.</p>
</section>
<section id="preempted" data-view hidden>
<h1>This was cancelled</h1>
<p>A reset of this account was asked for at <span id="preempted-at"></span>, or the account changed, and it cancelled <span id="preempted-what">this change</span>. The latest email about your bento/id account says more.</p>
</section>
<section id="deleted" data-view hidden>
<h1>This account was deleted</h1>
<p>It was deleted at <span id="deleted-at"></span>. Nothing on this page can bring it back. You can set up a new account for this address; it starts new.</p>
</section>
<section id="stopped" data-view hidden>
<h1>A passkey stopped this reset</h1>
<p>A passkey on this account stopped the reset at <span id="stopped-at"></span>. Its new passkey was not added. The email “The reset of your bento/id account was stopped” names the passkey that stopped it.</p>
</section>
<section id="unknown" data-view hidden>
<h1>This link no longer works</h1>
<p>It may have been used already, or the change it was for may have been stopped or replaced. The latest email about your bento/id passkeys lists them as they are now.</p>
</section>
<section id="bad" data-view hidden>
<h1>This link is incomplete</h1>
<p>Open it again from the email, without changing it. Nothing changed.</p>
</section>
<p id="msg" role="status"></p>
</main>
</body>
</html>
`

export const VOID_CSS = `body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;color:#1e2a3a;background:#fff}
.brand{font-weight:600;letter-spacing:.02em;color:#5a6472}
.buttons{display:flex;flex-wrap:wrap;gap:.75rem}
button{font:inherit;padding:.6rem 1.1rem;border-radius:.4rem;border:1px solid #1e2a3a;background:#1e2a3a;color:#fff;cursor:pointer}
button.danger{background:#fff;color:#b3261e;border-color:#b3261e}
button:disabled{opacity:.5;cursor:default}
#msg:empty{display:none}
#msg{padding:.6rem .8rem;border-radius:.4rem;background:#fdf3e1}
@media (prefers-color-scheme:dark){body{background:#14181f;color:#e8ebef}.brand{color:#9aa4b2}button{background:#e8ebef;color:#14181f;border-color:#e8ebef}button.danger{background:#14181f;color:#ff8a80;border-color:#ff8a80}#msg{background:#3a2f1a}}
`

export const VOID_JS = `(() => {
  'use strict'
  const $ = (id) => document.getElementById(id)
  const show = (id) => { for (const el of document.querySelectorAll('[data-view]')) el.hidden = el.id !== id }
  const say = (t) => { $('msg').textContent = t }
  const f = new URLSearchParams(location.hash.slice(1))
  // the token leaves the address bar (and the history entry) before anything else
  if (location.hash) history.replaceState(null, '', location.pathname)
  const keys = [...f.keys()]
  const valid = keys.length === 4 && new Set(keys).size === 4 && ['v', 'e', 't', 'k'].every((k) => f.has(k)) &&
    f.get('v') === '1' && /^[A-Za-z0-9_-]{43}$/.test(f.get('t')) && ['c', 'o', 'r', 'u', 'v', 'd', 'e'].includes(f.get('k')) &&
    f.get('e').length > 0 && f.get('e').length <= 254
  if (!valid) return show('bad')
  const email = f.get('e'), token = f.get('t'), kind = f.get('k')
  for (const el of document.querySelectorAll('[data-address]')) el.textContent = email
  if (kind === 'r') show('reset')
  else if (kind === 'u') show('undo')
  else if (kind === 'v') show('revert')
  else if (kind === 'd' || kind === 'e') {
    show('deletion')
    $(kind === 'd' ? 'hint-d' : 'hint-e').hidden = false
    $('remove-del').hidden = kind !== 'd'
  } else {
    show('change')
    $(kind === 'c' ? 'hint-c' : 'hint-o').hidden = false
    $('remove').hidden = kind !== 'c'
  }
  const buttons = () => document.querySelectorAll('button')
  const at = (t) => new Date(t).toLocaleString()
  const late = (j) => j.by === 'reset'
    ? 'This account was reset at ' + at(j.at) + '. The email “Your bento/id account was reset” lists its passkeys now.'
    : kind === 'r' ? 'The reset took effect at ' + at(j.at) + '. The email “Your bento/id account was reset” lists its passkeys now.'
      : kind === 'u' ? 'The passkey was removed at ' + at(j.at) + '. The email “Your bento/id passkeys changed” lists the passkeys now.'
        : kind === 'v' ? 'This link expired at ' + at(j.at) + '. Nothing changed.'
        : kind === 'd' || kind === 'e' ? 'The deletion was settled at ' + at(j.at) + '. The latest email about your bento/id account says how.'
        : 'This change took effect at ' + at(j.at) + '. The email “Your bento/id passkeys changed” lists the passkeys now.'
  let busy = false
  async function send(choice) {
    if (busy) return
    busy = true
    say('')
    for (const b of buttons()) b.disabled = true
    let r = null, j = {}
    try {
      r = await fetch('/v1/void', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, token, choice }), credentials: 'omit', cache: 'no-store' })
      j = await r.json()
    } catch { /* shown below */ }
    const again = (t) => { say(t); busy = false; for (const b of buttons()) b.disabled = false }
    if (r && r.ok && j.done === 'cancelled') {
      $('cool').textContent = j.until ? 'The passkey that asked for it can still sign in, but cannot ask for another change until ' + at(j.until) + '.' : ''
      if (typeof j.removesAt === 'number') { $('back-at').textContent = at(j.removesAt); $('back').hidden = false }
      return show('cancelled')
    }
    if (r && r.ok && j.done === 'reverted') { $('revert-removes').textContent = at(j.removesAt); return show('reverted') }
    if (r && r.ok && j.done === 'suspended') { $('removes').textContent = at(j.removesAt); return show('suspended') }
    if (r && r.ok && j.done === 'restored') {
      if (typeof j.resetAt === 'number') { $('reset-at').textContent = at(j.resetAt); $('reset-again').hidden = false }
      return show('restored')
    }
    // the request may have arrived, so the page cannot say nothing changed
    if (!r) return again('Could not reach bento/id, or its answer was lost. Press the button again: if it already worked, this page will say so.')
    if (j.error === 'busy') return again('This link is being used in another tab or window right now. Wait a moment, then press the button again.')
    // C8: the mailer did not answer in time, so its mail may still arrive and say something that did not happen
    if (r.status === 503 && j.error === 'closed') return again('bento/id is closed for a while, to repair something. Nothing changed, and what is waiting does not go on meanwhile: once it is open again you have at least a day to stop it, and an email tells you.')
    if (r.status === 503 && j.error === 'mail-timeout') return again('Sending the email that confirms this took too long, so nothing changed. The email may still arrive. If it says a passkey was suspended, it was not: this page is right. Try again in a few minutes, or choose Cancel.')
    if (r.status === 503) return again('We could not send the email that confirms this, so nothing changed. Try again in a few minutes, or choose Cancel.')
    if (r.status === 429) return again('Too many tries from this network. Try again later. Nothing changed.')
    if (j.error === 'choice') return again('That choice is not offered for this link. Nothing changed.')
    if (j.error === 'pending') return again('Another change to this account is waiting. Try again once it has taken effect or been stopped. Nothing changed.')
    if (j.error === 'last-live') return again('That passkey is the only usable one on this account, so it cannot be removed from here. If you do not recognise it, reset the account. Nothing changed.')
    if (j.error === 'gone') return show('gone')
    if (j.error === 'incident' && typeof j.at === 'number') { $('incident-at').textContent = at(j.at); return show('incident') }
    // a link whose life has ended: the directory says how, and the page says it plainly
    if (j.error === 'late' && typeof j.at === 'number') { $('late-text').textContent = late(j); return show('late') }
    if (j.error === 'used' && typeof j.at === 'number') { $('used-at').textContent = at(j.at); return show('used') }
    if (j.error === 'preempted' && typeof j.at === 'number') {
      $('preempted-at').textContent = at(j.at)
      if (kind === 'd' || kind === 'e') $('preempted-what').textContent = 'this deletion. The account was not deleted'
      return show('preempted')
    }
    if (j.error === 'stopped' && typeof j.at === 'number') { $('stopped-at').textContent = at(j.at); return show('stopped') }
    if (j.error === 'deleted' && typeof j.at === 'number') { $('deleted-at').textContent = at(j.at); return show('deleted') }
    show('unknown')
  }
  $('cancel').addEventListener('click', () => send('cancel'))
  $('remove').addEventListener('click', () => send('remove'))
  $('cancel-reset').addEventListener('click', () => send('cancel'))
  $('cancel-del').addEventListener('click', () => send('cancel'))
  $('remove-del').addEventListener('click', () => send('remove'))
  $('undo-btn').addEventListener('click', () => send('undo'))
  $('revert-btn').addEventListener('click', () => send('revert'))
})()
`
