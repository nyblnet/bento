// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The look of a block of a kind a NEWER build wrote (model.ts isKnownKind,
// render.ts renderUnknown). Its own module only because render.ts is imported
// by the node rigs, which cannot load a stylesheet; everything that decides
// how such a block behaves lives in model.ts and render.ts.
import './unknownblock.css';
export {};
