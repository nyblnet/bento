// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/id for the documents bento/home opens in a browser (security ruling
// ID3): the library's end of the identity port. An IDENTITY-PORT BUILD ONLY
// (build.mjs: --dev --identity with a test key file). A production build
// bundles none of this, and its frame accepts no third port. The security
// floor (B5) is in place: library.ts asks for a port only for a writable open
// above the floor whose history was refreshed this visit, and the hook below
// refuses a marked release again.
//
// For each open, library.ts calls the hook below. It makes a channel, hands one
// end to the frame (frame.ts turns it into the frozen `__bentoIdentity`), and
// answers the other with the kernel's serveIdentity (kernel/src/identityport.ts):
// the closed wire, the caps, consent first, every answer type-checked. The
// capability is POSSESSION of that port: this page adds no window `message`
// listener for identity, ever.
//
//   whoami   asks the person ONCE per open, in this page's own dialog
//            (consent.ts). "Use here" answers the agent's PublicIdentity;
//            "Not here", or no sign-in, answers null, and that is final for the
//            open. Nothing is remembered across opens (R3: per open, keyed on
//            the entry this page minted, never the docId). A countersign that
//            ran out (a browser asleep past a day) is NOT a null: the held
//            sign-in checks in first (identity-ui.ts checkInNow, kill switch
//            first), and if it still has no countersign, the consented open is
//            told the identity it already holds, so the document asks again
//            later instead of ending the identity for the open. Only a switch
//            that did not answer does that: once it has answered "stop"
//            (identityStopped), whoami, sign and resolve all end.
//   sign     routine purposes only (the port refuses the rest), signed with W
//            within the routine session's limits (identity.ts signRoutine,
//            A11). 'reauth' shows "Confirm it's you" in the bar.
//   resolve  a peer's proof, checked OFFLINE under the pinned directory keys by
//            the kernel's resolver (createProofResolver), one per open: no
//            network, no state shared between opens. A pinned post-quantum
//            directory key makes the directory's seals required (the
//            browser's WebCrypto verifies them, else pqverify.ts). When the consented
//            account is DELETED, whoami and sign end as for any account no
//            longer held, but resolve stays, for one answer only: a proof of
//            that same account, marked 'deleted' (ownAccount, A7), so the
//            person's other browsers read "account deleted" (provisional,
//            docs/DECISIONS.md 2026-11-30).
//
// For the rigs, the root element carries data-bento-id: "<served> <dropped>
// <gated> <prompts>" summed over this tab's opens.

import { setIdentityHook, heldHistory } from './library.ts'
import { markOf } from '../../../kernel/src/gate1.ts'
import { agent, checkInNow, confirmItsYou, identityStopped, onSignInChanged } from './identity-ui.ts'
import { askConsent } from './consent.ts'
import { serveIdentity, createProofResolver, type IdentityHost, type IdentitySession } from '../../../kernel/src/identityport.ts'
import type { PublicIdentity } from '../../../kernel/src/identity.ts'
import { ROSTER_RP_ID, ROSTER_WEB_ORIGINS } from '../../../kernel/src/roster.ts'
import { noblePqVerify } from './pqverify.ts'

declare const __DIRECTORY_KEYS__: Record<string, string>
const DIR_KEYS: Readonly<Record<string, string>> = Object.freeze({ ...__DIRECTORY_KEYS__ })
/** the pinned post-quantum directory keys ({"<kid>": {alg, pub}}; empty until one is pinned) */
declare const __DIRECTORY_PQ_KEYS__: Record<string, { alg: string; pub: string }>
const DIR_PQ_KEYS = Object.freeze({ ...__DIRECTORY_PQ_KEYS__ })

const count = { served: 0, dropped: 0, gated: 0, prompts: 0 }
const show = () => document.documentElement.setAttribute('data-bento-id', `${count.served} ${count.dropped} ${count.gated} ${count.prompts}`)

/** "Confirm it's you", in the bar of an open document whose signature needed it. */
function reauthButton(): HTMLButtonElement {
  let b = document.getElementById('id-reauth') as HTMLButtonElement | null
  if (b) return b
  b = document.createElement('button')
  b.id = 'id-reauth'
  b.type = 'button'
  b.hidden = true
  b.textContent = 'Confirm it’s you'
  b.title = 'Your bento/id session in this browser needs you again before this document can sign as you'
  b.addEventListener('click', () => { if (confirmItsYou()) b!.hidden = true })
  document.getElementById('close')!.before(b)
  return b
}

/**
 * The lasting sign that THIS open was given bento/id (security Q6 n3): which account, and "Stop
 * using it", which withdraws the identity for the rest of the open. Library chrome only, so the
 * document can neither draw it nor hide it; it is there exactly while the open holds a consent.
 * A strip of its own under the bar, never inside it: the bar's file name is the sender's to choose
 * and would squeeze it, and the full address must always be readable, on a phone too.
 */
function inUse(): { box: HTMLElement; text: HTMLElement; stop: HTMLButtonElement } {
  let box = document.getElementById('id-in-use')
  if (!box) {
    box = document.createElement('div')
    box.id = 'id-in-use'
    box.className = 'id-in-use'
    box.hidden = true
    box.title = 'This document was given your bento/id when you chose "Use here". Stop using it to take it back until you close the document.'
    const text = document.createElement('span')
    text.id = 'id-in-use-text'
    const stop = document.createElement('button')
    stop.id = 'id-withdraw'
    stop.type = 'button'
    stop.textContent = 'Stop using it'
    box.append(text, stop)
    document.querySelector('header.bar')!.after(box)
  }
  return { box, text: document.getElementById('id-in-use-text')!, stop: document.getElementById('id-withdraw') as HTMLButtonElement }
}

setIdentityHook(({ entry, docId, name, frame, release }) => {
  // the security floor, again here (library.ts already never asks for a marked release): no identity port
  // for code from a release marked as having a known security problem
  const h = heldHistory(release.appId)
  if (!h || markOf(h, release.version) !== null) { count.gated++; show(); return null }
  const { port1, port2 } = new MessageChannel()
  // this open's answer to "may this document know who I am": asked at most once
  let decided: Promise<boolean> | null = null
  // the account the dialog named: consent is for that account only. Another tab may sign in as someone
  // else mid-open, and this open must never hand that account out (or sign as it) under this consent.
  // Compared by the account ANCHOR, not the address (an address can be deleted and set up again).
  let consentedFor: string | null = null
  let consentedAddress = ''
  // "Stop using it" in the bar: no identity for the rest of this open (whoami null, sign declined, resolve null)
  let withdrawn = false
  // the identity this open was last told (whoami), for a countersign that ran out (see current())
  let given: PublicIdentity | null = null
  // this open was closed. The chip is one element, shared by every open in this page: an answer still being
  // worked out (a check-in takes a while) neither shows it again nor hides the NEXT open's, with its Stop
  let closed = false
  const chip = inUse()
  const showInUse = () => {
    if (closed) return
    chip.text.textContent = `Your bento/id here: ${consentedAddress}`
    chip.stop.onclick = () => { withdrawn = true; hideInUse() }
    chip.box.hidden = false
  }
  const hideInUse = () => { if (closed) return; chip.box.hidden = true; chip.stop.onclick = null }
  // The held sign-in changed (another tab signed out or in as someone else, this tab signed out):
  // a consent for an account no longer held ends for good, without waiting for the document to ask.
  // (A sign-out followed by the same account's sign-in does not bring it back: the person signed out.)
  const offChanged = onSignInChanged(() => {
    if (consentedFor === null || withdrawn) return
    void agent.heldAnchor().then(async (a) => {
      if (a === consentedFor) return
      // the account itself was deleted: not withdrawn, so resolve can still say so (whoami and sign
      // end anyway: they need the account held). Any other end withdraws all three.
      const mine = await agent.ownAccount()
      if (!(mine && mine.revoked === 'deleted' && mine.anchor === consentedFor)) withdrawn = true
      hideInUse()
    })
  })
  // (whose sign-in is held, in force or not: a countersign that ran out is the session's answer, 'reauth' or 'unavailable')
  const sameAccount = async () => consentedFor !== null && (await agent.heldAnchor()) === consentedFor
  // Who is signed in, for whoami. A sign-in held here whose countersign ran out (asleep past a day:
  // the document's session can ask before the hourly check-in comes round) checks in first. If it
  // still has none (offline, the kill switch unanswered), an open already given this account is told
  // the same identity again: the document keeps it and asks later, where a null would end it for
  // the open (the port and the document both take a null as final). A switch that answered "stop"
  // is the opposite: nothing is told again, and the stop can land in any of these awaits (a stop
  // keeps the held sign-in, so the account still matches).
  const current = async (): Promise<PublicIdentity | null> => {
    const me = await agent.publicIdentity()
    if (identityStopped()) return null
    if (me) return me
    const a = await agent.heldAnchor()
    if (identityStopped() || a === null) return null
    await checkInNow()
    if (identityStopped()) return null
    const again = await agent.publicIdentity()
    if (identityStopped()) return null
    if (again) return again
    const same = await sameAccount()
    return given && !withdrawn && same && !identityStopped() ? given : null
  }
  let cancel: (() => void) | null = null
  // the agent's own account, read before each resolve (A7): the kernel's option is synchronous
  let own: { anchor: string; revoked: false | 'deleted' } | null = null
  const resolver = createProofResolver({
    directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: ROSTER_WEB_ORIGINS, now: () => Date.now(),
    directoryPqKeys: DIR_PQ_KEYS, pqVerify: noblePqVerify,
    incidents: () => agent.incidents(), own: () => own,
  })
  const host: IdentityHost = {
    async whoami() {
      const me = await current()
      if (!me) return null
      if (!decided) {
        count.prompts++
        show()
        consentedFor = me.accountPub
        consentedAddress = me.email
        const q = askConsent({ name, address: me.email, frame })
        cancel = q.cancel
        decided = q.answer
      }
      if (!(await decided) || withdrawn) return null
      // asked again after the answer: the sign-in may have changed meanwhile ("Confirm it's you" makes a new W;
      // the same account keeps its anchor), but never to another account
      const now = await current()
      if (now && now.accountPub === consentedFor && !withdrawn) { given = now; showInUse(); return now }
      hideInUse()
      return null
    },
    async sign(_ctx, _purpose, payload) {
      if (withdrawn || !(await sameAccount())) { hideInUse(); return { ok: false, reason: 'declined' } }
      const r = await agent.signRoutine(payload)
      // "Stop using it" pressed while this was being signed: the signature is never handed out after it
      if (withdrawn) return { ok: false, reason: 'declined' }
      // (the button is shared by every open, as the chip is: a closed open's late answer never shows it for the next)
      if (!closed && !r.ok && r.reason === 'reauth') reauthButton().hidden = false
      return r
    },
    async resolve(_ctx, query) {
      if (withdrawn) return null
      own = await agent.ownAccount()
      // the consented account deleted (not withdrawn: see the hook above)
      const gone = consentedFor !== null && own?.revoked === 'deleted' && own.anchor === consentedFor
      const r = await resolver.resolve(query)
      if (withdrawn) return null
      // the account is gone: only "this account was deleted" is still said, about this account
      // (the kernel marks 'deleted' only on answers for own.anchor, A7, which `gone` holds to the consented one)
      if (gone) return r && r.revoked === 'deleted' ? r : null
      return r
    },
  }
  // Stopped (the kill switch): every answer ends, also one already being worked out when the stop
  // came. The page closes this open as it stops (library.ts onStop), so this is the second lock.
  const unlessStopped = async <T>(ended: T, answer: () => Promise<T>): Promise<T> => {
    if (identityStopped()) return ended
    const r = await answer()
    return identityStopped() ? ended : r
  }
  const guarded: IdentityHost = {
    whoami: (ctx) => unlessStopped(null, async () => host.whoami(ctx)),
    sign: (ctx, purpose, payload) => unlessStopped({ ok: false, reason: 'declined' }, async () => host.sign(ctx, purpose, payload)),
    resolve: (ctx, query) => unlessStopped(null, async () => host.resolve(ctx, query)),
  }
  const session: IdentitySession = serveIdentity(port1, {
    entry, docId, agent: guarded,
    onEvent: (e) => {
      // an answer finished after the close is counted by the session but never sent: not served here
      if (session?.closed) return
      if (e.kind === 'served') count.served++
      else if (e.kind === 'dropped') count.dropped++
      else if (e.kind === 'gated') count.gated++
      show()
    },
  })
  show()
  return {
    port: port2,
    close() {
      cancel?.()
      session.close()
      const b = document.getElementById('id-reauth')
      if (b) b.hidden = true
      hideInUse()
      closed = true
      offChanged()
    },
  }
})
