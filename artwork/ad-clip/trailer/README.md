# HexStacker Party trailers

| Destination | Upload file | Opening |
| --- | --- | --- |
| AirConsole | [hexstacker-party-airconsole.mp4](../exports/hexstacker-party-airconsole.mp4) | Two phones controlling the TV game |
| YouTube and Google Play | [hexstacker-party-youtube-play-store.mp4](../exports/hexstacker-party-youtube-play-store.mp4) | TV lobby QR code and two players joining |

Both MP4s are 1920 × 1080 at 60 fps with stereo AAC. The QR in the video
opens [hexstacker.com](https://hexstacker.com). Live lobbies generate a
different code for each room. Only the YouTube and Google Play end card
shows the website address. The welcome screen uses a byte-for-byte copy
of the AirConsole cut at `public/artwork/trailer.mp4`.

## Regenerate both exports

Run `npm run ad:trailer` from the repository root. This updates both videos
in `artwork/ad-clip/exports/` and the welcome-screen copy. Uploads are separate.
Install the project's Node dependencies, Playwright Chromium, FFmpeg with
libx264 and Python 3 with NumPy, OpenCV and Pillow. In an activated Python
virtual environment you can run `python3 -m pip install numpy opencv-python pillow`.

## Choose a room and opening

Open the [room comparison](rooms/index.html) locally to switch among the
controller, lobby and eight-player shots and compare the two opening clips.
The comparison uses reference frames and short videos from the current edit.
The full render reads the SVGs directly.

| Background | AD_ROOM |
| --- | --- |
| City dusk (default) | `city` |
| Sunlit coast | `coast` |
| Neon lounge | `arcade` |
| Winter cabin | `cabin` |
| Reading nook | `library` |

For example, `AD_ROOM=cabin npm run ad:trailer` renders both cuts in the
winter cabin. The default QR opening shows the code on the TV alone.
Set `AD_CAMERA=1` to include the scanner on both phones. AirConsole always
opens with gameplay.

The QR opening uses the game's gallery lobby. Chromium steps through the
live hex drop, landing ring and card animation at 60 fps. The player slots
and phone checkmarks land on the two join chimes. Both cuts share gameplay
frames after the second caption fades in.

## Sound

The opening uses the controller tick and hard-drop envelopes from
`public/controller/Audio.js`. The two join notes follow the music and land
with the player cards. The four- and eight-player matches and end card use
the music alone. Both exports use the same music level.

## Capture details

The command captures the two- and four-player matches with clean phone
screens. Each shot records the boards and controllers together at double
resolution. The capture log in `meta.json` includes the first and last
successful move of each gesture and the number of columns traveled.
`align_moves()` estimates the capture delay from hard drops and checks the
adjacent frames on each board. `touch()` draws the same marker on every
pad. Downward flicks end as the piece lands.

* Edit `room.svg` or the matching SVG in `rooms/` for the wide shots. The TV screen spans (384, 92) to
  (1536, 740) in 1920 × 1080 coordinates. Chromium renders it on each run.
* Gameplay frames, move logs and the six pillow-style tiles from the game
  renderer are cached under `artwork/ad-clip/output/raw/trailer`. Set
  `AD_FORCE_RECAPTURE=1` to refresh them after game changes.
* The eight-player sequence and logo come from the checked-in
  `artwork/ad-clip/output/final-clean-16x9.mp4` master. The music uses the
  restored [Lunar Joyride master](../../music/README.md). The font comes
  from the Android TV project.
* `npm run ad` renders the gameplay-only master, preview and App Store cut
  separately. If the clip lengths or layout change, check the source offsets
  and logo crop in `sequence()` before regenerating the trailer.

After deployment, the Paper Balloon apps cache the full video URL without
revalidation. Bump `?v=N` on the video in PaperBalloon's games manifest
and its bundled copies in PaperBalloon-Controller only after deployment.
