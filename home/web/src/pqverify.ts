// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The post-quantum verifier bento/home's identity build hands the kernel's
// resolver (kernel/src/pqseal.ts PqVerify) for a browser whose WebCrypto
// cannot verify ML-DSA-65 itself. The kernel prefers the browser's own
// (SubtleCrypto.supports) and calls this only otherwise.
//
// @noble/post-quantum, pinned to exactly 0.7.1 (home/web/package.json and its
// lock), ML-DSA only. It VERIFIES only, and only beside the P-256 checks: a
// flaw here can wrongly refuse a proof, or pass a seal a peer also needs the
// directory's P-256 signatures for, never pass a proof on its own.

import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import type { PqVerify } from '../../../kernel/src/pqseal.ts'

export const noblePqVerify: PqVerify = (alg, pub, msg, sig, context) =>
  alg === 'ML-DSA-65' && ml_dsa65.verify(sig, msg, pub, { context }) === true
