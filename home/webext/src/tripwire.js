// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The tripwire, background half: takes the content script's observations
// (tripwire-observe.js), adds what only the extension can see (the
// navigation's headers from webRequest, the worker scripts' bytes), fetches
// the signed release list, judges (tripwire-judge.js), RECORDS every verdict,
// and WARNS loudly on a mismatch. It never changes the page, its caches or its
// workers: a tripwire that repairs things also hides them.
//
// Two messages per page. `tripwire.early` leaves from inside the content
// script's observer callback, before each script runs; it is held as PENDING.
// `tripwire.observe` is the full report, which settles it. A pending early
// report that no full report settles within ORPHAN_MS (the page navigated
// away, to a blob: document say, or never finished) is judged on its own
// (judgeEarly), so a page that leaves after a script the observer saw is still
// on record. A script hidden in a declarative shadow root can run before any
// early report exists; that gap is stated, not closed, here.
//
// No state between messages (background.js rule 1): headers and pending
// reports wait in storage.session, the list and the record in storage.local.
// Every read-modify-write of storage goes through ONE promise chain (`serial`),
// so concurrent pages cannot overwrite each other's records.
//
// Loud warnings (a report tab, a sticky notification) come once per origin per
// browser session: the badge and the record come every time. A page anyone can
// link to or frame must not be able to open tabs at will.

import { t } from './i18n.js'
import { acceptServed, verifyServed, SERVED_TYPE, SIGNIN_TYPE, judge, judgeEarly, observed, classOf, workerRequestFailures, pageRequestFailures, navigationFailures, REFRESH_MS } from './tripwire-judge.js'
import { KEY, LIBRARY_ORIGIN, FRAME_ORIGINS, LIST_URL, SIGNIN_ORIGIN, SIGNIN_LIST_URL } from './tripwire-config.js'

export const LOG_KEY = 'tripwireLog'
export const LIST_KEY = 'tripwireList'
export const SIGNIN_LIST_KEY = 'tripwireSigninList'
const UNCHECKED_KEY = 'tripwireUncheckedSince'
const LOG_MAX = 100
const HEADERS_PREFIX = 'twh:'
const PENDING_PREFIX = 'twp:'
const WARNED_PREFIX = 'tww:'
export const NOTE_PREFIX = 'bento-tw-'
export const ORPHAN_MS = 10000
/** How long the list may be unreachable before the person is told nothing is being checked. */
export const NEVER_MS = 3 * 24 * 3600 * 1000
// caps, again here: the content script is ours, but its numbers are the page's doing
const MAX_SCRIPTS = 64, MAX_FLAGS = 64, MAX_CACHE = 200, MAX_WORKERS = 16, MAX_STR = 512, MAX_ELEMENTS = 4096, MAX_TEXT = 4 * 1024 * 1024

const MAX_LOADED = 64

const roleOf = (origin) => (origin === LIBRARY_ORIGIN ? 'library' : FRAME_ORIGINS.includes(origin) ? 'frame' : origin === SIGNIN_ORIGIN ? 'signin' : null)
const patterns = () => [LIBRARY_ORIGIN, ...FRAME_ORIGINS, SIGNIN_ORIGIN].map((o) => `${o}/*`)

/**
 * The two signed lists, each with its own URL, storage and type. The sign-in
 * host is judged ONLY against its own list (and bento/home only against its):
 * the list is chosen by the page's role, never by what a list says it holds.
 * The worker, page-request and navigation rules are bento/home's (its worker);
 * the sign-in host has no worker, and its pages' files are checked as loaded.
 */
const LISTS = {
  home: { name: 'home', url: LIST_URL, key: LIST_KEY, type: SERVED_TYPE, unchecked: UNCHECKED_KEY },
  signin: { name: 'signin', url: SIGNIN_LIST_URL, key: SIGNIN_LIST_KEY, type: SIGNIN_TYPE, unchecked: `${UNCHECKED_KEY}:signin` },
}
const listOf = (role) => (role === 'signin' ? LISTS.signin : LISTS.home)
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
const sha = async (buf) => hex(await crypto.subtle.digest('SHA-256', buf))
const noHash = (u) => String(u).split('#')[0]
const cut = (x) => String(x).slice(0, MAX_STR)
const HEX = /^[0-9a-f]{64}$/

/** Element tag names, bounded; going over the bound is a flag. */
function capElements(list, flags) {
  const src = Array.isArray(list) ? list : []
  if (src.length > MAX_ELEMENTS) flags.push('over-cap:elements')
  return src.slice(0, MAX_ELEMENTS).map((x) => String(x).slice(0, 64))
}

/**
 * The published text of a listed inline script, fetched only to check a script
 * cut short (N4). Pinned by its name: a text whose sha256 is not its name is
 * not used. Kept for the worker's lifetime.
 */
const scriptTexts = new Map()
async function listedScriptText(net, sha256, src = LISTS.home) {
  if (scriptTexts.has(sha256)) return scriptTexts.get(sha256)
  let text = null
  try {
    const r = await net(new URL(`scripts/${sha256}.js`, src.url).href, { cache: 'no-store', credentials: 'omit' })
    if (r.ok) { const t = await r.text(); if (await sha(new TextEncoder().encode(t)) === sha256) text = t }
  } catch { /* unread: no partial passes */ }
  if (text != null) scriptTexts.set(sha256, text)
  return text
}
/** partialOk for the judge: is `partial` an exact, strictly shorter prefix of a listed script it could be? */
async function partialChecker(net, obs, list, origin, src = LISTS.home) {
  const ok = new Set()
  const p = obs.partial
  if (!p || typeof p.text !== 'string' || !Number.isSafeInteger(p.index)) return () => false
  const shas = new Set()
  for (const r of list.releases) for (const d of Object.values(r.origins[origin]?.files ?? {})) { const x = d.scripts?.[p.index]; if (x?.sha256) shas.add(x.sha256) }
  for (const h of shas) { const t = await listedScriptText(net, h, src); if (t != null && p.text.length < t.length && t.startsWith(p.text)) ok.add(h) }
  return (h, text) => ok.has(h) && text === p.text
}

/** One chain for every storage read-modify-write. */
let chain = Promise.resolve()
const serial = (fn) => { const r = chain.then(fn, fn); chain = r.then(() => {}, () => {}); return r }

/** The sender's role, or null. The library is judged only as a top-level page, the frame page only in a frame. */
function senderRole(sender) {
  let origin, scheme
  try { const u = new URL(sender?.url); origin = u.origin; scheme = u.protocol } catch { return null }
  // An about: (or blob:) document has no origin in its URL ("about:blank" parses to "null"); the
  // browser's sender.origin is the one it really runs in, the library's for a popup the library
  // opened. The frame page keeps its URL: it is an opaque origin by design (sender.origin "null").
  if (scheme === 'about:' || scheme === 'blob:') origin = sender.origin
  const role = roleOf(origin)
  if (!role || sender.id !== chrome.runtime.id) return null
  // the library and the sign-in host are top-level pages (frame-ancestors 'none'); the frame page only ever runs framed
  if (role === 'library' && sender.frameId !== 0) return null
  if (role === 'signin' && sender.frameId !== 0) return null
  if (role === 'frame' && sender.frameId === 0) return null
  return { role, origin }
}
const docKey = (sender, obs) => `${PENDING_PREFIX}${sender.documentId ?? `${sender.tab?.id}:${sender.frameId}:${obs?.timeOrigin}`}`

/** Bounded copies of what the page reported; going over a bound is a flag. */
function capScripts(list, flags) {
  const src = Array.isArray(list) ? list : []
  if (src.length > MAX_SCRIPTS) flags.push('over-cap:scripts')
  return src.slice(0, MAX_SCRIPTS).map((s) => (s && s.src != null
    ? (HEX.test(s.sha256 ?? '') ? { src: cut(s.src), sha256: s.sha256 } : { src: cut(s.src) })
    : { sha256: HEX.test(s?.sha256 ?? '') ? s.sha256 : '' }))
}
function capFlags(list) {
  const src = Array.isArray(list) ? list : []
  const out = src.slice(0, MAX_FLAGS).map(cut)
  if (src.length > MAX_FLAGS) out.push('over-cap:flags')
  return out
}

/** This navigation's webRequest record, if it is still the one held for the frame (same URL, in the window). */
const RECORD_WINDOW = 120000
const matches = (r, url, timeOrigin) => !!r && r.url === url && r.at >= timeOrigin - 1000 && r.at <= timeOrigin + RECORD_WINDOW

/** Navigation headers, kept for the content script's report. Observing only: no blocking listener. */
function onHeaders(d) {
  if (d.type !== 'main_frame' && d.type !== 'sub_frame') return
  let origin
  try { origin = new URL(d.url).origin } catch { return }
  if (!roleOf(origin)) return
  const csp = (d.responseHeaders ?? []).filter((h) => h.name.toLowerCase() === 'content-security-policy').map((h) => cut(h.value ?? ''))
  const cacheControl = (d.responseHeaders ?? []).filter((h) => h.name.toLowerCase() === 'cache-control').map((h) => cut(h.value ?? ''))
  // a Refresh header sends the tab elsewhere with no markup to flag; the honest library never sends one (R4)
  const refresh = (d.responseHeaders ?? []).filter((h) => h.name.toLowerCase() === 'refresh').map((h) => cut(h.value ?? ''))
  void chrome.storage.session.set({ [`${HEADERS_PREFIX}${d.tabId}:${d.frameId}`]: { url: noHash(d.url), at: d.timeStamp, status: d.statusCode, csp, cacheControl, refresh } })
}

/**
 * Who started the navigation (its Sec-Fetch-Site). MEASURED: a navigation
 * another site started (a link, a popup) is cached under a key the content
 * script's own fetch cannot reach, so its bytes are never readable there, and
 * that fetch may return an OLDER page instead. That alone must not read as
 * tampering, nor may the stale page be judged. Observing only.
 */
const REQUEST_PREFIX = 'twq:'
function onRequest(d) {
  if (d.type !== 'main_frame' && d.type !== 'sub_frame') return
  let origin
  try { origin = new URL(d.url).origin } catch { return }
  const role = roleOf(origin)
  if (role !== 'library' && role !== 'signin') return
  const hv = (name) => (d.requestHeaders ?? []).find((h) => h.name.toLowerCase() === name)?.value ?? null
  const site = hv('sec-fetch-site')
  // the sign-in host: only who started its navigation (whether its bytes can be read back); the rest is
  // about bento/home's worker
  if (role === 'signin') {
    if (d.type === 'main_frame') void chrome.storage.session.set({ [`${REQUEST_PREFIX}${d.tabId}:${d.frameId}`]: { url: noHash(d.url), at: d.timeStamp, site: site == null ? null : cut(site), preload: null, cookie: false } })
    return
  }
  // the navigation preload header a worker may have set (judged on the page), and the two browser-filled
  // headers the library worker's own requests are held to (security ruling on #983, M1)
  const preload = hv('service-worker-navigation-preload')
  const lang = hv('accept-language'), ua = hv('user-agent')
  // a Cookie on a library navigation: whether one was sent, never its value (security ruling on #983, M4)
  const cookie = hv('cookie') != null
  // the browser-filled values come from any library document request, a framed one included: a library
  // page in a frame registers the worker too, and its install must not read as "no navigation" (measured:
  // the rig's framed row, five false findings before sub_frame counted here)
  const nav = { [NAV_KEY]: { acceptLanguage: lang == null ? null : cut(lang), userAgent: ua == null ? null : cut(ua) } }
  noteNavigation(d)
  if (d.type !== 'main_frame') { void chrome.storage.session.set(nav); return }
  noteLeg(d)
  void chrome.storage.session.set({
    [`${REQUEST_PREFIX}${d.tabId}:${d.frameId}`]: { url: noHash(d.url), at: d.timeStamp, site: site == null ? null : cut(site), preload: preload == null ? null : cut(preload), cookie },
    ...nav,
  })
}
const NAV_KEY = 'twnav'

/**
 * Navigations a library document started (security ruling on #983, M7): a meta refresh or Refresh header
 * on a page the worker rewrote, or the worker's WindowClient.navigate(), sends the tab to a URL of the
 * worker's choosing, and the navigation preload carries that URL to the server. MEASURED (Chromium 149):
 * all three are main_frame requests with initiator = the library origin, as is the honest Reload button's
 * location.reload(); typed, reload, back and forward navigations carry none. So a library-initiated
 * navigation is held to the page-request URL rules, except one to the URL the tab or frame is on now.
 * "Is on now" is the last library navigation webRequest showed for that tab and frame, any initiator.
 * Back and forward made a request every time (measured, headless and headed): a back that restored a
 * page with no request would leave the record stale, and a Reload there would be a finding (loud), never
 * a silent pass.
 */
// its own prefix: 'twh:' is the headers record's (HEADERS_PREFIX), and sharing it let onHeaders overwrite
// this record and tripwireObserve remove it, so after the extension's worker slept an honest Reload read
// as a navigation from nowhere (security ruling on #983, M9). PREFIXES below are checked distinct by the rig.
const HERE_PREFIX = 'twl:'
const HERE = new Map()
/** The navigation to judge, or null when no library document started it (pure: no chrome, so a rig calls it). */
export function navigationOf(d) {
  if (d?.type !== 'main_frame' && d?.type !== 'sub_frame') return null
  if (typeof d.tabId !== 'number' || d.tabId < 0) return null
  let origin
  try { origin = new URL(d.url).origin } catch { return null }
  if (roleOf(origin) !== 'library') return null
  // typed, reload, back and forward carry no initiator; another site's link carries its own; an opaque
  // ("null") document is the page judge's (a sandboxed library page reads loud there, measured): none is judged
  if (d.initiator !== LIBRARY_ORIGIN) return null
  // the WHOLE URL, uncut: the reload test compares it exactly (a cut URL would let a navigation that shares
  // the first MAX_STR characters of the one the tab is on pass as that one); the record keeps a cut copy
  return { url: noHash(d.url), method: cut(d.method ?? ''), type: d.type, initiator: d.initiator, tabId: d.tabId, frameId: typeof d.frameId === 'number' ? d.frameId : 0 }
}
// a URL longer than this is not remembered as the one a tab is on: a reload of it is judged, never excused
const MAX_HERE = 8192
const hereOf = (u) => { const x = noHash(u); return x.length <= MAX_HERE ? x : '' }
function noteNavigation(d) {
  const key = `${HERE_PREFIX}${d.tabId}:${d.frameId}`
  const req = navigationOf(d)
  // the URL the tab or frame is on BEFORE this navigation: memory first; after the worker slept, the session
  // record, read before it is overwritten (the get is issued ahead of the set, and storage keeps that order)
  const mem = HERE.get(key)
  const before = req && mem === undefined ? chrome.storage.session.get(key) : null
  HERE.delete(key)
  HERE.set(key, hereOf(d.url))
  if (HERE.size > 256) HERE.delete(HERE.keys().next().value)
  void chrome.storage.session.set({ [key]: hereOf(d.url) })
  if (!req) return
  void Promise.resolve(before)
    .then((r) => tripwireNavigation(req, undefined, undefined, mem !== undefined ? mem : (typeof r?.[key] === 'string' ? r[key] : null)))
    .catch(() => {})
}

/** Judge a navigation a library document started; a finding is recorded and announced on that tab. */
export async function tripwireNavigation(req, net = (u, o) => fetch(u, o), now = Date.now(), hereUrl = null) {
  const { current, refresh } = await listFor(net, now)
  if (!current) return { ok: false, reason: 'no list' }
  // a redirect is never "a reload of the URL the tab is on": the worker chose where it lands (M8)
  const failures = navigationFailures(req, current.list, LIBRARY_ORIGIN, { hereUrl: req.arrived === 'redirect' ? null : hereUrl })
  if (!failures.length) return { ok: true, verdict: 'ok' }
  const u = (() => { try { return new URL(req.url) } catch { return null } })()
  const shape = `${req.method} ${cut(u ? u.pathname : req.url)}${String(req.url).includes('?') ? '?' : ''} ${req.type}${req.arrived ? ` ${req.arrived}` : ''} ${failures.map((f) => f.why ?? f.rule).join('+')}`
  if (!(await firstTime(`${NREQ_PREFIX}${shape}`))) return { ok: true, verdict: 'mismatch', repeat: true }
  let tab = null
  try { tab = await chrome.tabs.get(req.tabId) } catch { tab = { id: req.tabId, index: 0 } }
  const event = {
    id: newId(now), at: new Date(now).toISOString(), url: cut(req.url), origin: LIBRARY_ORIGIN, role: 'navigation',
    verdict: 'mismatch', release: null, failures,
    serial: current.list.serial ?? null, listAt: current.list.at ?? null,
    list: refresh ? { status: refresh.status, why: refresh.why } : { status: 'held' },
    observed: { request: true },
    page: { role: 'navigation', url: cut(req.url), request: { method: req.method, type: req.type, initiator: req.initiator, ...(req.arrived ? { arrived: req.arrived } : {}), from: hereUrl == null || req.arrived ? null : cut(hereUrl) } },
  }
  await settle(event, tab, refresh, { verdict: 'mismatch' }, now)
  return { ok: true, verdict: 'mismatch', id: event.id }
}
const NREQ_PREFIX = 'twn:'

/**
 * A library document that arrived by a same-origin REDIRECT (security ruling on #983, M8). A worker can
 * answer a typed (no-initiator) navigation with Response.redirect() to a URL of its choosing; MEASURED
 * (Chromium 149): the redirected leg keeps the absent initiator, so navigationOf does not take it, and the
 * navigation preload carries its URL to the server. webRequest shows only an aborted first leg (no
 * onBeforeRedirect). The document that lands knows: its navigation entry's redirectCount, read by the
 * content script (tripwire-observe.js, isolated world: the page cannot change it). So a library document
 * whose redirectCount is above 0 is held to the navigation URL rules on its FINAL URL (sender.url, the
 * browser's) and on every redirect target before it (redirectTargetsOf, M10): GET (a redirect the honest
 * server makes is GET), no query, a path a release serves; never excused as a reload. A real server
 * redirect to a served path with no query stays quiet. Not covered: a redirected leg that commits no
 * document (a 204, a download, a network error page), and a hop through another origin (the browser then
 * reports redirectCount 0, and the bytes reach that origin first): both stated in the README.
 * Pure (no chrome), so a rig calls it.
 */
export function redirectedOf(sender, obs) {
  if (!Number.isSafeInteger(obs?.redirects) || obs.redirects <= 0) return null
  if (typeof sender?.tab?.id !== 'number' || sender.tab.id < 0) return null
  let origin
  try { origin = new URL(sender.url).origin } catch { return null }
  if (roleOf(origin) !== 'library' || sender.frameId !== 0) return null
  return { url: noHash(sender.url), method: 'GET', type: 'main_frame', initiator: null, arrived: 'redirect', redirects: obs.redirects, tabId: sender.tab.id, frameId: 0 }
}

/**
 * Every leg of a redirect CHAIN (security ruling on #983, M10). A worker can redirect a typed navigation
 * out to `/?s=…` and straight back to `/`: the bytes reach the server on the middle leg, and the page lands
 * on a clean URL with redirectCount 2. MEASURED (Chromium 149): webRequest sees each leg the network
 * serves (the navigation preload, or the leg itself) as a main_frame request with no initiator. So every
 * library main_frame leg is recorded per tab and frame (bounded, memory first, the session record after
 * the extension's worker slept), and a document that reports N redirects has its last N legs judged by the
 * navigation URL rules: every redirect TARGET, never the first, user-chosen leg. A leg the network never
 * served (the worker answered it) carried nothing to the server. Only legs inside this document's
 * navigation window count. A server 301 /index.html to / has [/] as its only target, and stays quiet.
 *
 * Two ways to push the leg that carried bytes out of "the last N" (security's check of #1012):
 * - M11, a chain longer than the list. Chromium follows at most 20 redirects, so a chain has at most 21
 *   legs: the list holds MAX_LEGS = 24. And a document whose window lost a leg to eviction is judged loud
 *   (`legsEvicted`), never on what is left.
 * - M12, a clean navigation appended after the page landed but before the legs are read (the worker's
 *   WindowClient.navigate('/') the moment the client exists). Such a navigation carries the library origin
 *   as its initiator (measured, M7), and navigationOf judges it on its own. A typed chain's legs carry
 *   none. So the library-initiated legs at the END of the list are not this document's redirect targets.
 * - M13, enough of those padding legs to evict the chain from the bounded list. The list keeps an eviction
 *   marker (when the newest leg it pushed out was sent), and a document whose navigation window holds an
 *   eviction is loud: that is the effect both attacks need. A count would also fire on an honest Reload the
 *   host redirects (F1).
 */
const LEGS_PREFIX = 'twg:'
const LEGS = new Map()
const MAX_LEGS = 24
let legChain = Promise.resolve()
function noteLeg(d) {
  if (typeof d.tabId !== 'number' || d.tabId < 0) return
  const key = `${LEGS_PREFIX}${d.tabId}:${typeof d.frameId === 'number' ? d.frameId : 0}`
  // cut only what is recorded: a cut URL is never served (paths are short), so it can only fail loud
  const leg = { url: noHash(d.url).slice(0, MAX_HERE), at: d.timeStamp, lib: d.initiator === LIBRARY_ORIGIN }
  legChain = legChain.then(async () => {
    let list = LEGS.get(key)
    if (list === undefined) { const r = await chrome.storage.session.get(key); list = Array.isArray(r?.[key]) ? r[key] : [] }
    list = appendLeg(list, leg)
    LEGS.delete(key)
    LEGS.set(key, list)
    if (LEGS.size > 256) LEGS.delete(LEGS.keys().next().value)
    await chrome.storage.session.set({ [key]: list })
  }).catch(() => {})
}
/**
 * A tab's leg list with one more leg: the newest MAX_LEGS legs, after an EVICTION MARKER `{ ev, at }` that
 * says when the newest leg pushed out of the list was sent (M11, M13, F1). Pure, so a rig calls it.
 */
export function appendLeg(list, leg) {
  const prev = Array.isArray(list) ? list : []
  const all = [...prev.filter((l) => !l?.ev), leg]
  const evAt = Math.max(prev.find((l) => l?.ev)?.at ?? 0, 0, ...all.slice(0, -MAX_LEGS).map((l) => Number(l?.at) || 0))
  return [...(evAt ? [{ ev: true, at: evAt }] : []), ...all.slice(-MAX_LEGS)]
}
async function legsOf(tabId) {
  await legChain
  const key = `${LEGS_PREFIX}${tabId}:0`
  const mem = LEGS.get(key)
  if (mem !== undefined) return mem
  const r = await chrome.storage.session.get(key)
  return Array.isArray(r?.[key]) ? r[key] : []
}
/** The navigations to judge for a document that arrived by redirect: its last N legs (pure, so a rig calls it). */
export function redirectTargetsOf(sender, obs, legs) {
  const last = redirectedOf(sender, obs)
  if (!last) return []
  const t0 = Number(obs.timeOrigin) || 0
  const inWindow = (Array.isArray(legs) ? legs : [])
    .filter((l) => !l?.ev && typeof l?.url === 'string' && typeof l.at === 'number' && l.at >= t0 - 1000 && l.at <= t0 + RECORD_WINDOW)
  // M12: navigations the library page started after it landed are judged by navigationOf, not here
  let end = inWindow.length
  while (end > 0 && inWindow[end - 1].lib === true) end--
  const urls = inWindow.slice(0, end).map((l) => l.url)
  // the landing leg itself, if webRequest never showed it (the worker answered it): it is a target too
  if (urls[urls.length - 1] !== last.url.slice(0, MAX_HERE)) urls.push(last.url)
  const targets = urls.slice(-last.redirects)
  const out = [...new Set(targets)].map((url) => ({ ...last, url }))
  // M11, M13: a leg of this navigation was pushed out of the bounded list before it was judged: say so,
  // loud. Guarded on the eviction itself (the marker), never on a count: a redirected chain the library page
  // starts (an honest Reload the host now 301s) has only library-initiated legs, and no count tells those
  // from padding (F1). A leg missing for any other reason was answered by the worker and reached no server.
  const evicted = (Array.isArray(legs) ? legs : []).find((l) => l?.ev === true && typeof l.at === 'number' && l.at >= t0 - 1000)
  if (evicted) out.push({ ...last, legsEvicted: { redirects: last.redirects, legs: inWindow.length } })
  return out
}
function noteRedirected(sender, obs) {
  if (!redirectedOf(sender, obs)) return
  void legsOf(sender.tab.id)
    .then((legs) => Promise.all(redirectTargetsOf(sender, obs, legs).map((req) => tripwireNavigation(req))))
    .catch(() => {})
}

/**
 * The library's own worker's requests (security ruling #954 C5): webRequest
 * reports them with tabId -1 and the library origin as their initiator.
 * MEASURED (Chromium 149): the browser's fetch of the worker script, and its
 * update checks, are type `script` with Service-Worker: script and
 * Sec-Fetch-Dest: serviceworker; the worker's own fetch() calls are
 * `xmlhttprequest` with neither; a page's requests carry its tab id. The
 * extension's own fetches (initiator chrome-extension://) and other sites'
 * (their own origin as initiator) are not the library's worker. A request to
 * another origin is not seen at all: the extension has no host permission
 * there (measured), which is the residual the README states. Observing only.
 */
const WREQ_PREFIX = 'twr:'
/** The request to judge, or null when it is not the library worker's (pure: no chrome, so a rig calls it). */
export function workerRequestOf(d) {
  if (d?.tabId !== -1) return null
  let origin
  try { origin = new URL(d.url).origin } catch { return null }
  if (roleOf(origin) !== 'library') return null
  // another initiator (the extension's own fetch, another site) is not the library's worker; an ABSENT one
  // cannot be ruled out as it, so it goes on to be judged (worker-request-unattributed), never dropped
  if (d.initiator != null && d.initiator !== LIBRARY_ORIGIN) return null
  // every header: their names and values are held to the honest worker's (security ruling on #983, M1)
  // a Cookie's value is never recorded: its presence is the finding (security ruling on #983, M4)
  const headers = Array.isArray(d.requestHeaders) ? d.requestHeaders.slice(0, 64).map((h) => ({ name: cut(String(h.name ?? '')), value: String(h.name ?? '').toLowerCase() === 'cookie' ? '(not recorded)' : cut(h.value ?? '') })) : null
  return { url: cut(noHash(d.url)), method: cut(d.method ?? ''), type: cut(d.type ?? ''), initiator: d.initiator == null ? null : cut(d.initiator), headers }
}
function onWorkerRequest(d) {
  const req = workerRequestOf(d)
  if (req) void tripwireWorkerRequest(req).catch(() => {})
}

/** Judge one of the library worker's own requests; a finding is recorded and announced like a page's. */
export async function tripwireWorkerRequest(req, net = (u, o) => fetch(u, o), now = Date.now()) {
  const { current, refresh } = await listFor(net, now)
  // no list, nothing to judge against: the visits that started the worker are on record as unchecked
  if (!current) return { ok: false, reason: 'no list' }
  const nav = (await chrome.storage.session.get(NAV_KEY))[NAV_KEY] ?? null
  const failures = workerRequestFailures(req, current.list, LIBRARY_ORIGIN, { nav })
  if (!failures.length) return { ok: true, verdict: 'ok' }
  // once per kind of request per session, so a chatty worker cannot flood the record
  const u = (() => { try { return new URL(req.url) } catch { return null } })()
  const shape = `${req.method} ${cut(u ? u.pathname : req.url)}${String(req.url).includes('?') ? '?' : ''} ${req.type} ${req.initiator ?? '-'} ${failures.map((f) => f.why ?? f.rule).join('+')}`
  if (!(await firstTime(`${WREQ_PREFIX}${shape}`))) return { ok: true, verdict: 'mismatch', repeat: true }
  const event = {
    id: newId(now), at: new Date(now).toISOString(), url: req.url, origin: LIBRARY_ORIGIN, role: 'worker',
    verdict: 'mismatch', release: null, failures,
    serial: current.list.serial ?? null, listAt: current.list.at ?? null,
    list: refresh ? { status: refresh.status, why: refresh.why } : { status: 'held' },
    observed: { request: true },
    page: { role: 'worker', url: req.url, request: { method: req.method, type: req.type, initiator: req.initiator, headers: req.headers } },
  }
  await settle(event, null, refresh, { verdict: 'mismatch' }, now)
  return { ok: true, verdict: 'mismatch', id: event.id }
}

/**
 * A library PAGE's own non-document requests (security ruling on #983, M6): the requests a tab makes to
 * the library origin that are not a navigation. A cloaked worker can change an attribute value of a page it
 * answers with no request of its own; the browser then fetches what the page names (MEASURED, Chromium 149:
 * its manifest fetch, tabId = the tab, type `other`, initiator the library origin, the rewritten query
 * included). onRequest takes only documents and onWorkerRequest only tabId -1, so this one takes the rest.
 * A page request the worker answers itself never reaches webRequest (measured); one it lets through does.
 */
// not 'twp:', the pending reports' prefix: sweepOrphans would take these markers for settled reports
const PREQ_PREFIX = 'twe:'
/** The request to judge, or null when it is not a library page's own (pure: no chrome, so a rig calls it). */
export function pageRequestOf(d) {
  if (typeof d?.tabId !== 'number' || d.tabId < 0) return null
  if (d.type === 'main_frame' || d.type === 'sub_frame') return null
  let origin
  try { origin = new URL(d.url).origin } catch { return null }
  if (roleOf(origin) !== 'library') return null
  // another site's page asking for a library file is that site's request, not the library page's; an
  // ABSENT initiator cannot be ruled out as the library page, so it is judged (page-request-unattributed)
  if (d.initiator !== undefined && d.initiator !== null && d.initiator !== LIBRARY_ORIGIN) return null
  const headers = Array.isArray(d.requestHeaders) ? d.requestHeaders.slice(0, 64).map((h) => ({ name: cut(String(h.name ?? '')), value: String(h.name ?? '').toLowerCase() === 'cookie' ? '(not recorded)' : cut(h.value ?? '') })) : null
  // the WHOLE URL: the own-URL test compares it exactly, as navigationOf's reload test does (a cut URL let a
  // request sharing the first MAX_STR characters of a long tab URL pass as the tab's own; nit n4); the
  // record keeps a cut copy
  return { url: noHash(d.url), method: cut(d.method ?? ''), type: cut(d.type ?? ''), initiator: d.initiator == null ? null : cut(d.initiator), tabId: d.tabId, frameId: typeof d.frameId === 'number' ? d.frameId : 0, headers }
}
function onPageRequest(d) {
  const req = pageRequestOf(d)
  if (!req) return
  // the tab's navigation record is read NOW, before anything is awaited: by the time the list is in hand
  // the tab may have navigated on (measured: the rig's own-URL row, once, when it was read after the list)
  const key = `${REQUEST_PREFIX}${req.tabId}:${req.frameId}`
  void chrome.storage.session.get(key).then((r) => tripwirePageRequest(req, undefined, undefined, typeof r[key]?.url === 'string' ? r[key].url : null)).catch(() => {})
}

/** Judge one of a library page's own requests; a finding is recorded and announced on that page's tab. */
export async function tripwirePageRequest(req, net = (u, o) => fetch(u, o), now = Date.now(), navUrl = null) {
  const { current, refresh } = await listFor(net, now)
  if (!current) return { ok: false, reason: 'no list' }
  // the URL this tab's library document was navigated to (onRequest's record, read before the first await):
  // the content script's re-read of it is not a request the page named. (webRequest's documentUrl would say
  // this directly, but MEASURED, Chromium 149: it is absent on these requests.)
  const failures = pageRequestFailures(req, current.list, LIBRARY_ORIGIN, { ownUrl: navUrl })
  if (!failures.length) return { ok: true, verdict: 'ok' }
  const u = (() => { try { return new URL(req.url) } catch { return null } })()
  const shape = `${req.method} ${cut(u ? u.pathname : req.url)}${String(req.url).includes('?') ? '?' : ''} ${req.type} ${req.initiator ?? '-'} ${failures.map((f) => f.why ?? f.rule).join('+')}`
  if (!(await firstTime(`${PREQ_PREFIX}${shape}`))) return { ok: true, verdict: 'mismatch', repeat: true }
  let tab = null
  try { tab = await chrome.tabs.get(req.tabId) } catch { tab = { id: req.tabId, index: 0 } }
  const event = {
    id: newId(now), at: new Date(now).toISOString(), url: cut(req.url), origin: LIBRARY_ORIGIN, role: 'page-request',
    verdict: 'mismatch', release: null, failures,
    serial: current.list.serial ?? null, listAt: current.list.at ?? null,
    list: refresh ? { status: refresh.status, why: refresh.why } : { status: 'held' },
    observed: { request: true },
    page: { role: 'page-request', url: cut(req.url), request: { method: req.method, type: req.type, initiator: req.initiator, headers: req.headers } },
  }
  await settle(event, tab, refresh, { verdict: 'mismatch' }, now)
  return { ok: true, verdict: 'mismatch', id: event.id }
}

/** The held list (re-verified), or null. */
async function heldList(src = LISTS.home) {
  const held = (await chrome.storage.local.get(src.key))[src.key]
  if (!held?.payload) return null
  try { return { held, list: await verifyServed(JSON.stringify({ payload: held.payload, sig: held.sig }), KEY, src.type) } } catch { return null }
}

/** Fetch the list and decide what it means. Returns { status, list?, held? }. */
async function refreshList(net, current, src = LISTS.home) {
  let raw
  try {
    const res = await net(src.url, { cache: 'no-store', credentials: 'omit' })
    if (!res.ok) return { status: 'unreachable', why: `HTTP ${res.status}` }
    raw = await res.text()
  } catch (e) { return { status: 'unreachable', why: String(e?.message ?? e) } }
  const r = await acceptServed(current?.held ?? null, raw, KEY, src.type)
  if (r.status === 'ok') {
    await serial(() => chrome.storage.local.set({ [src.key]: { ...r.held, fetchedAt: Date.now() } }))
    return { status: 'ok', list: r.list, held: r.held }
  }
  if (r.status === 'same' && current) await serial(() => chrome.storage.local.set({ [src.key]: { ...current.held, fetchedAt: Date.now() } }))
  return r
}

/** Append to the record. If the event cannot be stored whole, a compact copy is (never nothing). */
function record(event) {
  return serial(async () => {
    const log = (await chrome.storage.local.get(LOG_KEY))[LOG_KEY] ?? []
    try {
      await chrome.storage.local.set({ [LOG_KEY]: [event, ...log].slice(0, LOG_MAX) })
    } catch {
      const { page, ...compact } = event
      compact.compact = true
      compact.failures = (event.failures ?? []).slice(0, 8).map((f) => ({ rule: f.rule }))
      await chrome.storage.local.set({ [LOG_KEY]: [compact, ...log].slice(0, LOG_MAX / 2) })
    }
  })
}

/** Has this finding been announced this session? Marks it as announced. */
const firstTime = (key) => serial(async () => {
  if ((await chrome.storage.session.get(key))[key]) return false
  await chrome.storage.session.set({ [key]: Date.now() })
  return true
})

/** The badge every time; the tab and the notification once per `onceKey` per session. */
async function warn(event, tab, kind, onceKey) {
  const warned = []
  try {
    if (tab?.id != null) {
      await chrome.action.setBadgeText({ tabId: tab.id, text: '!' })
      await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#B3261E' })
      await chrome.action.setTitle({ tabId: tab.id, title: t('twBadgeTitle') })
      warned.push('badge')
    }
  } catch { /* the tab is gone */ }
  if (!(await firstTime(`${WARNED_PREFIX}${onceKey}`))) return [...warned, 'repeat']
  const page = chrome.runtime.getURL(`src/tripwire.html?id=${encodeURIComponent(event.id)}`)
  const loud = kind === 'mismatch' || kind === 'invalid'
  try {
    const title = kind === 'invalid' ? t('twListTitle') : kind === 'outdated' ? t('twOldTitle') : kind === 'never' ? t('twNeverTitle') : t('twMismatchTitle')
    const message = kind === 'invalid' ? t('twListBody') : kind === 'outdated' ? t('twOldBody') : kind === 'never' ? t('twNeverBody') : t('twMismatchBody')
    await chrome.notifications.create(`${NOTE_PREFIX}${event.id}`, {
      type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title, message,
      requireInteraction: loud, priority: loud ? 2 : 0,
    })
    warned.push('notification')
  } catch { /* notifications off: the tab still says it */ }
  if (loud) {
    try {
      await chrome.tabs.create({ url: page, active: true, ...(tab?.id != null ? { openerTabId: tab.id, index: tab.index + 1 } : {}) })
      warned.push('tab')
    } catch { /* no window */ }
  }
  return warned
}

const newId = (now) => `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`

/** A list could not be had: count how long, and say so once it has been too long (R3). */
async function noteUnchecked(event, tab, now, src = LISTS.home) {
  const since = await serial(async () => {
    const s = (await chrome.storage.local.get(src.unchecked))[src.unchecked]
    if (s) return s
    await chrome.storage.local.set({ [src.unchecked]: now })
    return now
  })
  if (now - since > NEVER_MS) event.warned.push(...await warn(event, tab, 'never', src === LISTS.home ? 'never' : `never:${src.name}`))
}

/** Settle the outcome of a judged event: record it, and warn as its verdict and list status ask. */
async function settle(event, tab, refresh, v, now) {
  event.warned = []
  const src = listOf(event.role)
  if (refresh?.status === 'invalid' || refresh?.status === 'conflict') {
    event.warned.push(...await warn({ ...event, failures: [{ rule: `list-${refresh.status}` }] }, tab, 'invalid', src === LISTS.home ? 'list' : `list:${src.name}`))
  }
  // once per CLASS per origin per session (N4): a finding that only says "could not tell" never
  // silences one that says "this is not a release"
  event.class = v?.verdict === 'mismatch' ? classOf(event.failures) : null
  if (v?.verdict === 'mismatch') event.warned.push(...await warn(event, tab, 'mismatch', `loud:${event.class}:${event.origin}`))
  else if (v?.verdict === 'outdated' && v.notify) event.warned.push(...await warn(event, tab, 'outdated', `old:${event.origin}`))
  if (!v) await noteUnchecked(event, tab, now, src)
  else await serial(() => chrome.storage.local.remove(src.unchecked))
  await record(event)
}

/** The held list, refreshed when missing or older than REFRESH_MS. */
async function listFor(net, now, src = LISTS.home) {
  let current = await heldList(src)
  let refresh = null
  if (!current || now - (current.held.fetchedAt ?? 0) > REFRESH_MS) {
    refresh = await refreshList(net, current, src)
    if (refresh.status === 'ok') current = await heldList(src)
  }
  return { current, refresh }
}

/** Pending early reports no full report settled in time: judge each on its own. */
export async function sweepOrphans(net = (u, o) => fetch(u, o), now = Date.now()) {
  const due = await serial(async () => {
    const all = await chrome.storage.session.get(null)
    const keys = Object.keys(all).filter((k) => k.startsWith(PENDING_PREFIX) && typeof all[k] === 'object' && now - all[k].at >= ORPHAN_MS)
    const done = Object.keys(all).filter((k) => k.startsWith(PENDING_PREFIX) && typeof all[k] === 'number' && now - all[k] > 10 * ORPHAN_MS)
    if (keys.length || done.length) await chrome.storage.session.remove([...keys, ...done])
    return keys.map((k) => all[k])
  })
  for (const p of due) {
    const src = listOf(p.role)
    const { current, refresh } = await listFor(net, now, src)
    const obsE = { ...p.obs, partial: p.tail ? { index: p.tail.index, text: p.tail.text } : null }
    const v = current ? judgeEarly(obsE, current.list, p.origin, await partialChecker(net, obsE, current.list, p.origin, src)) : null
    const event = {
      id: newId(now), at: new Date(now).toISOString(), url: p.url, origin: p.origin, role: p.role, early: true,
      verdict: v ? v.verdict : 'unchecked', release: null, failures: v?.failures ?? [],
      serial: current?.list.serial ?? null, listAt: current?.list.at ?? null,
      list: refresh ? { status: refresh.status, why: refresh.why } : { status: 'held' },
      observed: { scripts: true, flags: true, elements: true, bytes: false, size: false, csp: false, workers: false, cache: false },
      page: { ...p.obs, partial: obsE.partial ? { index: obsE.partial.index, length: obsE.partial.text.length } : null },
    }
    let tab = null
    try { tab = p.tabId != null ? await chrome.tabs.get(p.tabId) : null } catch { /* closed */ }
    await settle(event, tab ?? (p.tabId != null ? { id: p.tabId, index: p.tabIndex ?? 0 } : null), refresh, v, now)
  }
  return due.length
}

/** An early report: the parse so far, held until the full report settles it. */
export async function tripwireEarly(sender, obs) {
  const who = senderRole(sender)
  if (!who || !obs || obs.v !== 1) return { ok: false, reason: 'not watched' }
  const key = docKey(sender, obs)
  await serial(async () => {
    if ((await chrome.storage.session.get(`${key}:done`))[`${key}:done`]) return // the full report came first
    const prev = (await chrome.storage.session.get(key))[key]
    const flags = capFlags(obs.flags)
    // the element sequence arrives in pieces, in order: each report carries what is new
    let elements = prev?.obs.elements ?? []
    const delta = Array.isArray(obs.elements) ? obs.elements : []
    if (Number(obs.elementsFrom) !== elements.length) flags.push('early-gap')
    elements = capElements([...elements, ...delta], flags)
    // and the last script's text, while it may still be arriving
    let tail = prev?.tail ?? null
    const tn = obs.tail
    if (tn && Number.isSafeInteger(tn.index) && typeof tn.text === 'string') {
      const base = tail && tail.index === tn.index && tail.text.length === tn.from ? tail.text : (tn.from === 0 ? '' : null)
      tail = base == null || base.length + tn.text.length > MAX_TEXT ? null : { index: tn.index, text: base + tn.text }
    }
    // a Refresh header can take the page away before its full report leaves (MEASURED, row refresh-header-now),
    // and the next navigation then overwrites the frame's record: the first early report, sent at
    // document_start, reads it while it is still this navigation's, and the full report inherits it (R4)
    let refresh = prev?.obs.refresh ?? null
    if (!prev) {
      const hk = `${HEADERS_PREFIX}${sender.tab?.id}:${sender.frameId}`
      const h = (await chrome.storage.session.get(hk))[hk]
      if (matches(h, cut(noHash(sender.url)), Number(obs.timeOrigin) || 0) && Array.isArray(h.refresh) && h.refresh.length) refresh = h.refresh
    }
    const pending = {
      at: Date.now(), url: cut(noHash(sender.url)), origin: who.origin, role: who.role,
      tabId: sender.tab?.id ?? null, tabIndex: sender.tab?.index ?? 0, tail,
      obs: { role: who.role, url: cut(noHash(sender.url)), timeOrigin: Number(obs.timeOrigin) || 0, scripts: capScripts(obs.scripts, flags), flags: [...new Set([...(prev?.obs.flags ?? []), ...flags])], elements, refresh },
    }
    await chrome.storage.session.set({ [key]: pending })
    // the first report of this document: did it arrive by a redirect? (M8; the full report covers a page
    // whose early report never came)
    if (!prev) noteRedirected(sender, obs)
  })
  setTimeout(() => { void sweepOrphans().catch(() => {}) }, ORPHAN_MS + 500)
  // the sign-in host's pages also report the files they loaded with no <script> naming them (its modules'
  // imports, its stylesheet): the observer asks here, so bento/home's pages read back nothing more
  return { ok: true, loaded: who.role === 'signin' }
}

/**
 * One full observation from tripwire-observe.js. `sender` is the browser's
 * (its url and frame cannot be forged by the page); the payload is the content
 * script's, from the isolated world, bounded again here.
 */
export async function tripwireObserve(sender, obs, net = (u, o) => fetch(u, o)) {
  const who = senderRole(sender)
  if (!who || !obs || obs.v !== 1) return { ok: false, reason: 'not watched' }
  const { role, origin } = who
  const key = docKey(sender, obs)
  // settle this document's early report first, in the same chain it was written in (keeping the Refresh it read)
  const { earlyRefresh, hadEarly } = await serial(async () => {
    const p = (await chrome.storage.session.get(key))[key]
    await chrome.storage.session.remove(key)
    await chrome.storage.session.set({ [`${key}:done`]: Date.now() })
    return { earlyRefresh: Array.isArray(p?.obs?.refresh) ? p.obs.refresh : null, hadEarly: !!p }
  })
  // a document that arrived by a redirect, when no early report judged it (M8)
  if (!hadEarly) noteRedirected(sender, obs)
  void sweepOrphans(net).catch(() => {})
  const now = Date.now()
  const url = cut(noHash(sender.url))

  // the navigation's headers, if webRequest saw THIS navigation (a worker's answer it does not see)
  const hk = `${HEADERS_PREFIX}${sender.tab?.id}:${sender.frameId}`
  const h = (await chrome.storage.session.get(hk))[hk]
  const fresh = matches(h, url, obs.timeOrigin)
  if (h) await chrome.storage.session.remove(hk)
  const qk = `${REQUEST_PREFIX}${sender.tab?.id}:${sender.frameId}`
  const q = (await chrome.storage.session.get(qk))[qk]
  const crossSite = matches(q, url, obs.timeOrigin) && q.site === 'cross-site'
  if (q) await chrome.storage.session.remove(qk)
  const flags = capFlags(obs.flags)
  const scripts = capScripts(obs.scripts, flags)
  // a page with its own origin (the library, the sign-in host): its bytes, caches and workers are readable
  const own = role === 'library' || role === 'signin'
  const cacheIn = own && Array.isArray(obs.cache) ? obs.cache : null
  if (cacheIn && cacheIn.length > MAX_CACHE) flags.push('over-cap:cache')
  const workersIn = own && Array.isArray(obs.workers) ? obs.workers : null
  if (workersIn && workersIn.length > MAX_WORKERS) flags.push('over-cap:workers')
  const loadedIn = role === 'signin' && Array.isArray(obs.loaded) ? obs.loaded : null
  if (loadedIn && loadedIn.length > MAX_LOADED) flags.push('over-cap:loaded')
  const page = {
    role, url, timeOrigin: Number(obs.timeOrigin) || 0, size: Number(obs.size) || 0, scripts, flags,
    elements: capElements(obs.elements, flags), aborted: obs.aborted === true,
    partial: obs.partial && Number.isSafeInteger(obs.partial.index) && typeof obs.partial.text === 'string' && obs.partial.text.length <= MAX_TEXT ? { index: obs.partial.index, text: obs.partial.text } : null,
    // a cross-site navigation's own response is not what the content script read (an older one may be)
    bytes: own && !crossSite && HEX.test(obs.bytes?.sha256 ?? '') ? { sha256: obs.bytes.sha256 } : null,
    csp: fresh ? h.csp : own && obs.bytes && !crossSite ? (obs.bytes.csp == null ? [] : [cut(obs.bytes.csp)]) : null,
    cspFrom: fresh ? 'navigation' : own && obs.bytes && !crossSite ? 'cache' : null,
    cacheControl: fresh && Array.isArray(h.cacheControl) ? h.cacheControl : null, crossSite,
    preload: matches(q, url, obs.timeOrigin) && typeof q.preload === 'string' ? q.preload : null,
    cookie: matches(q, url, obs.timeOrigin) && q.cookie === true,
    refresh: fresh && Array.isArray(h.refresh) && h.refresh.length ? h.refresh : earlyRefresh,
    workers: workersIn ? [] : null,
    cache: cacheIn ? cacheIn.slice(0, MAX_CACHE).map((c) => ({ url: cut(c.url), sha256: cut(c.sha256) })) : null,
    ...(role === 'signin' ? { loaded: loadedIn ? loadedIn.slice(0, MAX_LOADED).map((x) => ({ url: cut(x?.url), sha256: HEX.test(x?.sha256 ?? '') ? x.sha256 : null })) : null } : {}),
    viaWorker: !!obs.viaWorker, complete: obs.complete === true, errors: Array.isArray(obs.errors) ? obs.errors.slice(0, 10).map(cut) : [],
  }
  // each worker script, as the network serves it now (the installed copy is not readable)
  for (const w of (workersIn ?? []).slice(0, MAX_WORKERS)) {
    let digest = null
    try {
      if (new URL(w.scriptURL).origin === origin) {
        const r = await net(w.scriptURL, { cache: 'no-store', credentials: 'omit' })
        if (r.ok) digest = await sha(await r.arrayBuffer())
      }
    } catch { /* unread: judged by URL */ }
    page.workers.push({ scriptURL: cut(w.scriptURL), sha256: digest })
  }

  const src = listOf(role)
  let { current, refresh } = await listFor(net, now, src)
  let v = current ? judge(page, current.list, origin, now, await partialChecker(net, page, current.list, origin, src)) : null
  // a mismatch, or an older release, is checked against a fresh list before anyone is told
  if (current && v.verdict !== 'ok' && v.verdict !== 'unlisted' && !refresh) {
    refresh = await refreshList(net, current, src)
    if (refresh.status === 'ok') { current = await heldList(src); v = judge(page, current.list, origin, now, await partialChecker(net, page, current.list, origin, src)) }
  }

  const event = {
    id: newId(now), at: new Date(now).toISOString(),
    url, origin, role, verdict: v ? v.verdict : 'unchecked', release: v?.release ?? null, failures: v?.failures ?? [],
    serial: current?.list.serial ?? null, listAt: current?.list.at ?? null,
    list: refresh ? { status: refresh.status, why: refresh.why } : { status: 'held' },
    observed: observed(page), page: { ...page, partial: page.partial ? { index: page.partial.index, length: page.partial.text.length } : null },
  }
  await settle(event, sender.tab, refresh, v, now)
  return { ok: true, verdict: event.verdict, id: event.id }
}

/** Every storage key prefix the tripwire uses: each names its own records (the rig checks no two overlap, M9). */
export const PREFIXES = [HEADERS_PREFIX, PENDING_PREFIX, WARNED_PREFIX, REQUEST_PREFIX, HERE_PREFIX, NREQ_PREFIX, WREQ_PREFIX, PREQ_PREFIX, LEGS_PREFIX, NAV_KEY]

/** Listeners that must be registered at the top level of the worker. */
export function installTripwire() {
  if (typeof chrome === 'undefined') return
  chrome.webRequest?.onHeadersReceived.addListener(onHeaders, { urls: patterns(), types: ['main_frame', 'sub_frame'] }, ['responseHeaders', 'extraHeaders'])
  chrome.webRequest?.onSendHeaders.addListener(onRequest, { urls: patterns(), types: ['main_frame', 'sub_frame'] }, ['requestHeaders', 'extraHeaders'])
  chrome.webRequest?.onSendHeaders.addListener(onWorkerRequest, { urls: [`${LIBRARY_ORIGIN}/*`], tabId: -1 }, ['requestHeaders', 'extraHeaders'])
  // every other request to the library origin; pageRequestOf keeps a tab's non-document ones (M6)
  chrome.webRequest?.onSendHeaders.addListener(onPageRequest, { urls: [`${LIBRARY_ORIGIN}/*`] }, ['requestHeaders', 'extraHeaders'])
  chrome.notifications?.onClicked?.addListener((id) => {
    if (!id.startsWith(NOTE_PREFIX)) return
    void chrome.tabs.create({ url: chrome.runtime.getURL(`src/tripwire.html?id=${encodeURIComponent(id.slice(NOTE_PREFIX.length))}`) })
  })
  // a worker that restarted mid-wait still settles what was pending
  void sweepOrphans().catch(() => {})
}
