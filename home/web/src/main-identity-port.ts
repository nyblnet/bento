// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The library with bento/id AND the identity port (build.mjs --identity):
// documents in the frame may ask bento/id, after this page's consent dialog
// (idport.ts), above the security floor (B5/M1). A build without --identity
// bundles library.ts alone, which carries none of it.
import './main-identity.ts'
import './idport.ts'
