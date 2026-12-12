package com.hexstacker.tv.testing

import android.graphics.PixelFormat
import android.hardware.HardwareBuffer
import android.media.ImageReader
import android.os.Build

/** Offscreen hardware canvas for TV benchmarks. Explicit buffer usage requires API 29. */
internal fun renderTarget(width: Int, height: Int): ImageReader =
    if (Build.VERSION.SDK_INT >= 29) {
        ImageReader.newInstance(
            width, height, PixelFormat.RGBA_8888, 3,
            HardwareBuffer.USAGE_GPU_COLOR_OUTPUT or HardwareBuffer.USAGE_COMPOSER_OVERLAY,
        )
    } else {
        ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3)
    }
