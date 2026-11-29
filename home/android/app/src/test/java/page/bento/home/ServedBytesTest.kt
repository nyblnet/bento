// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors

package page.bento.home

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Gate 1 over BYTES (ReleaseHistory.judge): only exact UTF-8 with no
 * byte-order mark reaches the gate. The rows wrap the frozen real slides 1.2.10
 * shell, judged against its real signed history under the key Android pins.
 * Each refusal row first shows that the LENIENT reading of the same bytes is
 * genuine, so the row is one the strict decode has to catch, not one the gate
 * refuses anyway.
 */
class ServedBytesTest {
    private val dir = File("../../../home/fixtures/gate1/real/slides-1.2.10")
    private val shell = File(dir, "Bento_Slides.bento.html").readBytes()
    private val real = listOf(Gate1.historyOf(
        Gate1.verifyEnvelope(File(dir, "history.json").readText(), Releases.KEY_X, Releases.KEY_Y)
            ?: error("the real history verifies under the pinned key"))!!)
    private val decoy = "<!DOCTYPE html><div id=\"bento-rt\">DECOY</div><div id=\"bento-rt-css\">DECOY</div>"

    private fun even(b: ByteArray) = if (b.size % 2 == 1) b + byteArrayOf(0x20) else b
    private fun lenient(b: ByteArray) = Gate1.verifyServedHeld(String(b, Charsets.UTF_8), real)
    private fun refused(name: String, b: ByteArray) {
        assertTrue("$name: the lenient reading is genuine (the row is live)", lenient(b) is Gate1.Verdict.Genuine)
        val v = ReleaseHistory.judge(b, real)
        assertTrue("$name: unknown before the gate", v is Gate1.Verdict.Unknown)
        assertTrue("$name: says why", (v as Gate1.Verdict.Unknown).reason.startsWith("not exact UTF-8"))
    }

    @Test fun `the real shell as written is genuine 1_2_10 (positive control)`() {
        val v = ReleaseHistory.judge(shell, real)
        assertTrue(v is Gate1.Verdict.Genuine)
        assertEquals("1.2.10", (v as Gate1.Verdict.Genuine).release.version)
    }

    @Test fun `a UTF-16LE byte-order mark ahead of the shell is unknown`() =
        refused("utf-16le", byteArrayOf(0xFF.toByte(), 0xFE.toByte()) + decoy.toByteArray(Charsets.UTF_16LE) + even(shell))

    @Test fun `a UTF-16BE byte-order mark ahead of the shell is unknown`() =
        refused("utf-16be", byteArrayOf(0xFE.toByte(), 0xFF.toByte()) + decoy.toByteArray(Charsets.UTF_16BE) + even(shell))

    @Test fun `a UTF-8 byte-order mark is unknown (Bento writes none)`() =
        refused("utf-8 bom", byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()) + shell)

    @Test fun `a malformed sequence after the shell is unknown`() =
        // an overlong "<" (C0 BC): a lenient decode makes it U+FFFD
        refused("overlong", shell + byteArrayOf(0xC0.toByte(), 0xBC.toByte()))
}
