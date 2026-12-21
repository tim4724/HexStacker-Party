"""The Apple TV App Store preview, out of the web trailer's captures.

Apple takes footage of the app only: no room, no TV and no web address. The phones
stay for the one shot that explains the controls.
"""
from pathlib import Path
import tempfile

import cv2 as cv
import numpy as np

import pressure
import render as r
from render import FPS, cut, sprite

PREVIEW = 'hexstacker-party-apple-tv-app-store.mp4'
# https://developer.apple.com/help/app-store-connect/reference/app-preview-specifications/
SPEC = ['-r', '30', '-profile:v', 'high', '-level:v', '4.0', '-preset', 'slow',
        '-b:v', '11M', '-maxrate', '12M', '-bufsize', '24M', '-ar', '48000', '-b:a', '256k']
DUEL_BEATS = 12


def sequence(shots):
    for n in range(cut(DUEL_BEATS)):
        raw = cv.imread(str(r.DUEL/f'frame-{n:04}.jpg'))
        yield cv.resize(raw[:1440, :2560], (r.W, r.H), interpolation=cv.INTER_AREA)
    for shot, following in zip(shots, shots[1:]):
        yield from pressure.gameplay(shot, following)

    # Wiped over the last beat of the eight boards, as at the end of the web trailer.
    first = cut(shots[-1]['start']) - cut(shots[0]['start']) + cut(DUEL_BEATS)
    count = cut(shots[-1]['end']) - cut(shots[-1]['start'])
    wiped = count - cut(1)
    for n, frame in enumerate(pressure.gameplay(shots[-1])):
        r.wipe(frame, (n-wiped)/FPS)
        yield frame

    logo = sprite('brand')
    pieces = np.hsplit(sprite('cover')[:300], 5)
    tiles = np.hsplit(sprite('tiles'), 6)
    for n in range(first+count, r.LENGTH):
        t = (n-first-wiped)/FPS
        if t < .63:
            frame = np.full((r.H, r.W, 3), r.WIPE[0], np.uint8)
            r.wipe(frame, t)
            yield frame
        else:
            yield r.end_cards(logo, None, pieces, tiles, t-.63)


def main():
    with tempfile.TemporaryDirectory(dir=r.OUTPUT) as tmp:
        movie = Path(tmp)/PREVIEW
        r.write_movie([(movie, SPEC)], sequence(pressure.load_shots()), r.soundtrack([], qr=False), tags=False)
        movie.replace(r.OUTPUT/PREVIEW)


if __name__ == '__main__':
    main()
