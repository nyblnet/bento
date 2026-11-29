// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The library with bento/id AND the identity port (build.mjs --dev --identity
// --directory-keys): documents in the frame may ask bento/id, after this page's
// consent dialog (idport.ts). Never a production build until the security
// floor exists (security ruling ID3, A12): every other build bundles
// main-identity.ts or library.ts, which carry none of it.
import './main-identity.ts'
import './idport.ts'
