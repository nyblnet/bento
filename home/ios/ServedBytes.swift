// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors

import Foundation

/// Gate 1 over a document's BYTES, as this host is about to serve them.
///
/// Gate 1 judges text, and the host serves bytes with `charset=utf-8`. The two
/// readings only agree when the bytes are exactly UTF-8: a browser honours a
/// byte-order mark over the header and would decode a different document from
/// the one judged, and a lenient decode turns what it cannot read into U+FFFD
/// that the gate then reads as text. So anything that is not exact UTF-8, or
/// that starts with a byte-order mark of any kind, is UNKNOWN before gate 1
/// runs, as desktop (`from_utf8`) and home/web (a fatal decoder) already do.
/// Bento never writes a BOM.
enum ServedBytes {
    /// The bytes as text, only when they are exactly UTF-8 with no BOM: the
    /// text re-encodes to the very bytes it came from. nil otherwise.
    static func exactText(_ d: Data) -> String? {
        // A UTF-8 BOM is valid UTF-8 (U+FEFF), so the round trip below keeps it:
        // refused here, by its bytes.
        if d.starts(with: [0xEF, 0xBB, 0xBF]) { return nil }
        // Swift's UTF-8 decoding is strict about overlongs, surrogates and
        // truncation, and repairs each with U+FFFD; a repair never re-encodes
        // to the bytes it replaced, so equality means nothing was repaired.
        // The UTF-16 marks (FF FE, FE FF) are never UTF-8, so they fail here.
        let s = String(decoding: d, as: UTF8.self)
        guard s.utf8.elementsEqual(d) else { return nil }
        return s
    }

    /// The verdict for these bytes against every held history (exactly one must
    /// match; never a history chosen from the file).
    static func judge(_ html: Data, held: [JSON]) -> Gate1.Served {
        guard let s = exactText(html) else { return .unknown("not exact UTF-8 (or it starts with a byte-order mark)") }
        guard !held.isEmpty else { return .unknown("no release history on this device yet") }
        let text = Gate1.u(s)
        let (v, _) = Gate1.verifyServedHeld(text, held)
        // A runtime no held release carries offers "check for updates". It never
        // claims the file IS newer: files carry no version, and a tampered file
        // looks exactly the same. (The words the person sees are the
        // maintainer's to set; this is the reason it carries.)
        if case .unknown = v, !held.contains(where: { Gate1.runtimeKnown(text, history: $0) }) {
            return .unknown("matches no release this app holds: check for updates, it may be from a newer version")
        }
        return v
    }
}
