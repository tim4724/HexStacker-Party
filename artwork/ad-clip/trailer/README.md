# HexStacker Party trailers

| Destination | Upload file | Opening |
| --- | --- | --- |
| AirConsole | [hexstacker-party-airconsole.mp4](../exports/hexstacker-party-airconsole.mp4) | Two phones controlling the TV game |
| YouTube, Google Play and the welcome screen | [hexstacker-party-youtube-play-store.mp4](../exports/hexstacker-party-youtube-play-store.mp4) | TV lobby QR code and two players joining |
| Apple TV App Store | [hexstacker-party-apple-tv-app-store.mp4](../exports/hexstacker-party-apple-tv-app-store.mp4) | Gameplay only, from `npm run ad` |

Apple only accepts in-app footage, so its preview skips the living room
and `stitch.js` encodes it to Apple's 1080p30 spec.

The two trailers are 1920 × 1080 at 60 fps with stereo AAC. The QR in the
video opens [hexstacker.com](https://hexstacker.com). Live lobbies generate
a different code for each room. Only the QR cut's end card shows the
website address. The welcome screen uses a byte-for-byte copy of the QR
cut at `public/artwork/trailer.mp4`. AirConsole has no welcome screen.

AirConsole's trailer upload showed only "Failed" for this cut while it carried
title and comment metadata and lacked bt709 transfer and primaries tags. It
accepted the same streams with bt709 tags and no title or comment. We
couldn't isolate the cause, so the AirConsole cut omits both metadata
fields. Every cut uses `setparams` to tag bt709, as in `stitch.js`. The
YouTube cut keeps the music credit in its metadata.

## Regenerate the trailers

Run `npm run ad:trailer` from the repository root. This updates both trailers
in `artwork/ad-clip/exports/` and the welcome-screen copy. Uploads are separate.
Install the project's Node dependencies, Playwright Chromium, FFmpeg with
libx264 and Python 3 with NumPy, OpenCV and Pillow. In an activated Python
virtual environment you can run `python3 -m pip install numpy opencv-python pillow`.

## Choose a room

Open the [room comparison](rooms/index.html) locally to switch among the
controller, lobby and eight-player shots. The comparison uses reference
frames from the edit. The full render reads the SVGs directly.

| Background | AD_ROOM |
| --- | --- |
| City dusk (default) | `city` |
| Sunlit coast | `coast` |
| Neon lounge | `arcade` |
| Winter cabin | `cabin` |
| Reading nook | `library` |

For example, `AD_ROOM=cabin npm run ad:trailer` renders both cuts in the
winter cabin.

The QR opening uses the game's gallery lobby. Chromium steps through the
live hex drop, landing ring and card animation at 60 fps. The player slots
and phone checkmarks land on the two join chimes. Both cuts share gameplay
frames after the second caption fades in.

## Sound

The opening uses the controller tick and hard-drop envelopes from
`public/controller/Audio.js`. The two join notes follow the music and land
with the player cards. The four- and eight-player matches and end card use
the music alone. Both trailers use the same music level.

## Capture details

Chromium captures the two-, four- and eight-player matches at double
resolution. `artwork.js` captures the web controller for each color and
records the touchpad bounds. It also renders the Outfit captions and
extracts the wordmark, floating pieces and stack from
[`airconsole-cover.html`](../../airconsole-cover.html) for the animated ending.

The capture log in `meta.json` includes
the first and last successful move of each gesture and the number of
columns traveled.
`align_moves()` estimates the capture delay from hard drops and checks the
adjacent frames on each board. `touch()` draws the same marker on every
pad. Downward flicks end as the piece lands.

* Edit `room.svg` or the matching SVG in `rooms/` for the wide shots. The TV screen spans (384, 92) to
  (1536, 740) in 1920 × 1080 coordinates. Chromium renders it on each run.
* Gameplay frames and move logs are cached under
  `artwork/ad-clip/output/raw/trailer`. Set `AD_FORCE_RECAPTURE=1` after
  game changes. The lobby, controllers and cover are refreshed every run.
* The music uses the restored [Lunar Joyride master](../../music/README.md).
* If the clip lengths or layout change, check the source frames in
  `sequence()` and board bounds in `align_moves()` before rendering.
* `npm run ad` renders the Apple TV preview from its own captures under
  `artwork/ad-clip/output/raw`. Set `AD_MAX=1` for a 4K source.

After deployment, the Paper Balloon apps cache the full video URL without
revalidation. Bump `?v=N` on the video in PaperBalloon's games manifest
and its bundled copies in PaperBalloon-Controller only after deployment.
