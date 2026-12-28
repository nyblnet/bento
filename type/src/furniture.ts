// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Does this document draw anything of its own AROUND the text of a page — its
// own running heads, a watermark, line numbers? One answer for every export
// that cannot carry them, so none forgets to say so.

import type { TypeDoc } from './model.ts';
import { liveRunning } from './runhead.ts';
import { liveWatermark } from './wmark.ts';
import { readLineNumbers } from './linenumcore.ts';

export const hasPageFurniture = (doc: TypeDoc): boolean =>
  !!(liveRunning(doc) || liveWatermark(doc) || readLineNumbers(doc.lineNumbers));
