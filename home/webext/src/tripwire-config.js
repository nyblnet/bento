// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What the tripwire watches, where it reads the signed release list, and the
// key that list must be signed with. Constants, with no runtime override: a
// setting a page or a message could change is a way to point the tripwire at
// a list someone else signed. The browser rig swaps this FILE in its own copy
// of the extension (scripts/test-webext-tripwire-browser.mjs), and
// scripts/test-webext-tripwire.ts pins the shipped values and checks that
// manifest.json grants exactly these origins and nothing more.

export { RELEASE_KEY as KEY } from './release.js'

/** bento/home in the browser. */
export const LIBRARY_ORIGIN = 'https://home.bento.page'

/**
 * The frame site (home/web/build.mjs --frame-origin). Its domain is the
 * maintainer's to choose and is not chosen yet; until it is named here AND in
 * manifest.json (host_permissions, and the tripwire's content-script matches),
 * the frame page is not checked, and the extension's report says so.
 */
export const FRAME_ORIGINS = []

/** Published with each home/web release, on the release channel (not on home.bento.page). */
export const LIST_URL = 'https://bento.page/releases/home-web/served.json'

/**
 * The bento/id sign-in host. It deploys on its own credentials and cadence, so
 * it has its own signed list (type bento/id-signin/served, same key), never an
 * entry in bento/home's. Watched as a top-level page only (frame-ancestors
 * 'none'), with no worker (worker-src 'none').
 */
export const SIGNIN_ORIGIN = 'https://signin.id.bento.page'

/** Published with each sign-in host release, on the release channel (not on the host it describes). */
export const SIGNIN_LIST_URL = 'https://bento.page/releases/id-signin/served.json'
