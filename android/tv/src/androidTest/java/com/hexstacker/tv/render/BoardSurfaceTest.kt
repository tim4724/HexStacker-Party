package com.hexstacker.tv.render

import android.content.Intent
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.PixelCopy
import androidx.activity.ComponentActivity
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.hexstacker.core.model.EngineConstants
import com.hexstacker.core.model.GameSnapshot
import com.hexstacker.core.model.PlayerState
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercise the real render thread and both Surface/SurfaceHolder hardware canvas paths. */
@RunWith(AndroidJUnit4::class)
class BoardSurfaceTest {
    @Test
    fun idleBoardWakesForPanelChangesAndRestoresEmptyPanels() {
        val instr = InstrumentationRegistry.getInstrumentation()
        val activity = instr.startActivitySync(
            Intent(instr.targetContext, ComponentActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        val player = PlayerState(
            id = 0, level = 1, lines = 0, alive = true, pendingGarbage = 0, gridVersion = 0,
            grid = List(EngineConstants.VISIBLE_ROWS) { List(EngineConstants.COLS) { 0 } },
        )
        lateinit var board: BoardSurfaceView
        try {
            instr.runOnMainSync {
                board = BoardSurfaceView(activity)
                board.setViewport(1920, 1080, 1, listOf(SeatMeta(0, "PLAYER", 0)))
                board.submitSnapshot(GameSnapshot(listOf(player), 0.0))
                activity.setContentView(board)
            }
            val empty = awaitFrame(board) { it.getPixel(0, 0) != it.getPixel(it.width / 2, it.height / 2) }
            val held = player.copy(holdPiece = "V3")
            board.submitSnapshot(GameSnapshot(listOf(held), 0.0))
            val holdOnly = awaitFrame(board) { !it.sameAs(empty) }
            val queued = held.copy(nextPieces = listOf("I3", "o", "T3"))
            board.submitSnapshot(GameSnapshot(listOf(queued), 0.0))
            awaitFrame(board) { !it.sameAs(holdOnly) && !it.sameAs(empty) }
            board.submitSnapshot(GameSnapshot(listOf(player), 0.0))
            awaitFrame(board) { it.sameAs(empty) }
        } finally {
            instr.runOnMainSync { activity.finish() }
            instr.waitForIdleSync()
        }
    }

    private fun awaitFrame(board: BoardSurfaceView, matches: (Bitmap) -> Boolean): Bitmap {
        val bitmap = Bitmap.createBitmap(480, 270, Bitmap.Config.ARGB_8888)
        val handler = Handler(Looper.getMainLooper())
        val deadline = SystemClock.uptimeMillis() + 5000
        while (SystemClock.uptimeMillis() < deadline) {
            if (board.holder.surface.isValid) {
                val copied = CountDownLatch(1)
                var result = PixelCopy.ERROR_SOURCE_NO_DATA
                PixelCopy.request(board, bitmap, { result = it; copied.countDown() }, handler)
                assertTrue("PixelCopy timed out", copied.await(2, TimeUnit.SECONDS))
                if (result == PixelCopy.SUCCESS && matches(bitmap)) return bitmap
            }
            Thread.sleep(25)
        }
        error("Board did not post the expected frame")
    }
}
