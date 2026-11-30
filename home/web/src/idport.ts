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
//            the entry this page minted, never the docId).
//   sign     routine purposes only (the port refuses the rest), signed with W
//            within the routine session's limits (identity.ts signRoutine,
//            A11). 'reauth' shows "Confirm it's you" in the bar.
//   resolve  a peer's proof, checked OFFLINE under the pinned directory keys by
//            the kernel's resolver (createProofResolver), one per open: no
//            network, no state shared between opens.
//
// For the rigs, the root element carries data-bento-id: "<served> <dropped>
// <gated> <prompts>" summed over this tab's opens.

import { setIdentityHook, heldHistory } from './library.ts'
import { markOf } from '../../../kernel/src/gate1.ts'
import { agent, confirmItsYou, onSignInChanged } from './identity-ui.ts'
import { askConsent } from './consent.ts'
import { serveIdentity, createProofResolver, type IdentityHost, type IdentitySession } from '../../../kernel/src/identityport.ts'
import { ROSTER_RP_ID, ROSTER_WEB_ORIGINS } from '../../../kernel/src/roster.ts'

declare const __DIRECTORY_KEYS__: Record<string, string>
const DIR_KEYS: Readonly<Record<string, string>> = Object.freeze({ ...__DIRECTORY_KEYS__ })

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
  const chip = inUse()
  const showInUse = () => {
    chip.text.textContent = `Your bento/id here: ${consentedAddress}`
    chip.stop.onclick = () => { withdrawn = true; hideInUse() }
    chip.box.hidden = false
  }
  const hideInUse = () => { chip.box.hidden = true; chip.stop.onclick = null }
  // The held sign-in changed (another tab signed out or in as someone else, this tab signed out):
  // a consent for an account no longer held ends for good, without waiting for the document to ask.
  // (A sign-out followed by the same account's sign-in does not bring it back: the person signed out.)
  const offChanged = onSignInChanged(() => {
    if (consentedFor === null || withdrawn) return
    void agent.heldAnchor().then((a) => { if (a !== consentedFor) { withdrawn = true; hideInUse() } })
  })
  // (whose sign-in is held, in force or not: a countersign that ran out is the session's answer, 'reauth' or 'unavailable')
  const sameAccount = async () => consentedFor !== null && (await agent.heldAnchor()) === consentedFor
  let cancel: (() => void) | null = null
  // the agent's own account, read before each resolve (A7): the kernel's option is synchronous
  let own: { anchor: string; revoked: false | 'deleted' } | null = null
  const resolver = createProofResolver({
    directoryKeys: DIR_KEYS, rpId: ROSTER_RP_ID, origins: ROSTER_WEB_ORIGINS, now: () => Date.now(),
    incidents: () => agent.incidents(), own: () => own,
  })
  const host: IdentityHost = {
    async whoami() {
      const me = await agent.publicIdentity()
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
      const now = await agent.publicIdentity()
      if (now && now.accountPub === consentedFor && !withdrawn) { showInUse(); return now }
      hideInUse()
      return null
    },
    async sign(_ctx, _purpose, payload) {
      if (withdrawn || !(await sameAccount())) { hideInUse(); return { ok: false, reason: 'declined' } }
      const r = await agent.signRoutine(payload)
      // "Stop using it" pressed while this was being signed: the signature is never handed out after it
      if (withdrawn) return { ok: false, reason: 'declined' }
      if (!r.ok && r.reason === 'reauth') reauthButton().hidden = false
      return r
    },
    async resolve(_ctx, query) {
      if (withdrawn) return null
      own = await agent.ownAccount()
      const r = await resolver.resolve(query)
      return withdrawn ? null : r
    },
  }
  const session: IdentitySession = serveIdentity(port1, {
    entry, docId, agent: host,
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
      offChanged()
    },
  }
})
