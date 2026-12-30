// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The byte budgets of bento/home's built pages, in ONE place: every rig that
// weighs a build reads them here (test-home-web, test-home-web-offline,
// test-home-web-writeback, test-home-web-identity), so a raise can't reach one rig and miss another.
//
// library: the library page without the release histories it bundles.
//   32 KB for stage 1; 40 KB from stage 2 (the write-back); 44 KB from the
//   security floor (B5: the boot refresh, the marked-release paths; it measured
//   40.9 KB before them); 46 KB from the live-open floor guards (fresh-history
//   wait, periodic recheck, close on mark; 44.9 KB before them)
// frame: the frame page, with the save polyfill
// sw: the library's service worker
//
// identity: the library page of the build with bento/id in it, without the histories and
//   without the post-quantum keys it pins (about 2.6 KB each; test-home-web-identity.mjs
//   adds the ones of its build).
//   122,046 B is what it was before ML-DSA; 25 KB for the verifier; 27 KB from the look of
//   bento.page: 69 B were left, less than one more sentence takes. The budget is there to
//   catch a library that slips in, tens of KB, and still does.
export const HOME_WEB_BUDGET = Object.freeze({ library: 46 * 1024, frame: 4 * 1024, sw: 3 * 1024, identity: 122_046 + 27 * 1024 })
