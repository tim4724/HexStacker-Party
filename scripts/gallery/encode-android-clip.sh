#!/usr/bin/env bash
# Encode the Android gallery clip: the frames ComposeScreenshotTest's
# resultsTransitionClip writes (two 16ms frames apart, 31.25 fps) become
# results-transition.mp4 beside the PNGs, where collect-shots.mjs picks it up.
# Needs ffmpeg.
#
#   encode-android-clip.sh [roborazzi-dir]   (default android/tv/build/outputs/roborazzi)
set -euo pipefail

DIR="${1:-android/tv/build/outputs/roborazzi}"
ffmpeg -v error -y -framerate 31.25 -i "$DIR/results_transition/%03d.png" \
  -vf "fps=30,format=yuv420p" -c:v libx264 -crf 23 -movflags +faststart \
  "$DIR/results-transition.mp4"
echo "encoded $DIR/results-transition.mp4"
