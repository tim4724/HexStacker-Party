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

## Web and store trailer

Run `npm run ad:trailer:web` for just the YouTube / Google Play export and
the welcome-screen copy. With a cached intro, `npm run ad:selected` starts
at the multiplayer captures. To reuse all captures and just re-encode, run
`python3 -B artwork/ad-clip/trailer/pressure.py`.

[The review player](selected.html) plays the checked-in export and can
loop the phone transition or the eight-player shot. The web edit uses
City with TV glow, colour accents, the Together logo animation and the
Soft mix. `presentation.js` defines the lettering and lighting shared by
the offline picker and `selected.js`, which captures the export layers.

`pressure.js` plays four moments of the engine's recorded bench match and
steps the display at 60 Hz. `shots` picks the moment, level and speed of each.
Every shot must include a new attack and a garbage rise, or the capture fails.
The edit uses the recorded events to time the audio cues. The phones leave
the screen as the four boards expand to match the next shot, so the first shot
needs its last attack to land before that.

## Compare individual scenes

After building the web trailer, run `python3 -B artwork/ad-clip/trailer/studies.py`.
The preview encoders need FFmpeg with libvpx and libopus.
Open [Trailer studio](../output/hexstacker-scene-picker.html) in Chrome. It
embeds the footage, phones, rooms, lettering and audio for offline playback.
Select a scene to loop it, then use **Current cut** and **My version** to
compare settings. **Play** starts the selected loop with sound.
**Play full trailer** plays the whole edit and **My picks** lists the
choices to copy.

The browser preview uses 720p H.264 gameplay with a VP8 fallback and 30 fps
phone overlays. Open the picker with `#attacks` to start at that scene.
Selections are local to the browser and do not change the MP4s.
To rebuild only the interface after editing `studies.html`, run
`python3 -B artwork/ad-clip/trailer/studies.py bundle`.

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
and phone checkmarks land on the two join chimes. The AirConsole cut opens
directly on the duel and keeps its own montage.

## Sound

The opening uses the controller tick and hard-drop envelopes from
`public/controller/Audio.js`. The Soft mix adds join chimes, sounds for
garbage attacks and rising rows, camera sweeps and a short chord on the end
card. The AirConsole montage and ending use the music alone.

## Capture details

The duel and the AirConsole and Apple TV matches are moments of the same bench
match, picked by `CLIPS` in `../composite/clips/gameplay-clip.js`. After a change
there, raise `TAKE` in `../capture.js`, or the cached frames are used again.
`../composite/gestures.js` reads the presses off the pieces.

Chromium captures the duel and AirConsole matches at double
resolution and the web multiplayer shots at 1.5×. `artwork.js` captures
the web controller for each color and records the touchpad bounds. It also
renders the Outfit captions and extracts the wordmark, floating pieces and stack from
[`airconsole-cover.html`](../../airconsole-cover.html) for the animated ending.

The capture log in `meta.json` includes the first and last successful move
of each gesture and the number of columns traveled.
`align_moves()` estimates the capture delay from hard drops and checks the
adjacent frames on each board. `touch()` draws the same marker on every
pad. Downward flicks end as the piece lands.

* Edit `room.svg` or the matching SVG in `rooms/` for the wide shots. The TV screen spans (384, 92) to
  (1536, 740) in 1920 × 1080 coordinates. Chromium renders it on each run.
* The duel and AirConsole footage and move logs are cached under
  `artwork/ad-clip/output/raw/trailer`. Set `AD_FORCE_RECAPTURE=1` after
  game changes. The lobby, controllers, cover and web multiplayer shots are refreshed every run.
* The music uses the restored [Lunar Joyride master](../../music/README.md).
* If the clip lengths or layout change, check the source frames in
  `sequence()` and board bounds in `align_moves()` before rendering.
* `npm run ad` renders the Apple TV preview from its own captures under
  `artwork/ad-clip/output/raw`. Set `AD_MAX=1` for a 4K source.

After deployment, the Paper Balloon apps cache the full video URL without
revalidation. Bump `?v=N` on the video in PaperBalloon's games manifest
and its bundled copies in PaperBalloon-Controller only after deployment.
