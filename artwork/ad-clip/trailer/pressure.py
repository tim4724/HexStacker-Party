"""QR opening and multiplayer matches with incoming and rising garbage."""
import json
from functools import lru_cache
from pathlib import Path
import tempfile

import cv2 as cv
import numpy as np

import render as r
from render import BEAT, FPS, RAW, cut, ease, sprite

# How far the first shot's boards move left and down, for the phones.
PHONES_X, PHONES_Y = 36, 26


@lru_cache(maxsize=2)
def room_layer(n):
    return cv.imread(str(RAW/'selected'/f'room-{n}.png'))


def city_glow(n):
    start = n - n % 12
    alpha = (n-start)/12
    return cv.addWeighted(room_layer(start), 1-alpha, room_layer(start+12), alpha, 0)


def expand_boards(frame, raw, amount, plates, following):
    # Glide each board from the first shot's place to the following shot's,
    # without stretching the hexes. The gaps shrink as the boards grow, so
    # each one moves on its own. The last attack finishes crossing before this.
    def mix(a, b):
        return a + amount*(b-a)
    width, gap = plates[0]['w'], plates[1]['x']-plates[0]['x']-plates[0]['w']
    scale = mix(1, following[0]['w']/width)
    top = mix(plates[0]['y']+PHONES_Y, following[0]['y'])
    lefts = [mix(a['x']-PHONES_X, b['x']) for a, b in zip(plates, following)]
    edges = [0] + [round(left+scale*width+3) for left in lefts[:3]] + [r.W]
    for i in range(4):
        source, x, right = plates[i]['x'], *edges[i:i+2]
        matrix = np.float32([[scale/1.5, 0, lefts[i]-x-scale*source], [0, scale/1.5, top-scale*plates[0]['y']]])
        # Cut right after the board before, as the gap shows this one's garbage.
        a, b = max(0, round(1.5*(source-gap+3))), round(1.5*(source+width+3))
        matrix[0, 2] += scale/1.5*a
        frame[:, x:right] = cv.warpAffine(raw[:, a:b], matrix, (right-x, r.H), borderValue=r.INK)


def gameplay(shot, following=None):
    folder = RAW/'pressure'/str(shot['start'])
    phones = shot['start'] == 16
    if phones:
        shells = [r.handset(r.COLORS[i]) for i in r.FOUR]
    for n in range(cut(shot['end'])-cut(shot['start'])):
        raw = cv.imread(str(folder/f'{n}.jpg'))
        if not phones:
            yield cv.resize(raw, (r.W, r.H), interpolation=cv.INTER_AREA)
            continue
        # Match the four-player framing in composite.css. Offset the boards
        # to leave room for the phones over their lower-right corners.
        frame = np.full((r.H, r.W, 3), r.INK, np.uint8)
        # Clear the phones first, then settle the boards before the style cut.
        elapsed = n - (cut(23)-cut(16))
        if elapsed > 0:
            expand_boards(frame, raw, ease(elapsed/22), shot['plates'], following['plates'])
        else:
            frame[PHONES_Y:PHONES_Y+870, :-PHONES_X] = cv.resize(raw, (r.W, 870), interpolation=cv.INTER_AREA)[:, PHONES_X:]
        leave = ease((elapsed+5)/21)
        yield r.overlay_phones(frame, shells, n, shot['gestures'], exit_amount=leave)


def sequence(gestures, shots):
    room = city_glow
    prefix = 'selected/'
    shade = (np.clip((np.arange(725,r.H)-725)/142, 0, 1)*.86).astype('float32')[:,None,None]
    shells = [r.handset(r.COLORS[i]) for i in r.DUO]
    control = sprite(prefix+'control')
    yield from r.qr_intro(room, shells, shade, control, gestures, scan=prefix+'scan')
    for n in range(r.MATCH_FRAME+15, cut(16)):
        zoom = ease((n/FPS/BEAT-10)/2)
        yield r.duel_frame(room, shells, gestures, n, shade, [(control, 1-zoom)], zoom)

    for shot, following in zip(shots, shots[1:]):
        yield from gameplay(shot, following)
    pieces = np.hsplit(sprite('cover')[:300], 5)
    tiles = np.hsplit(sprite('tiles'), 6)
    yield from r.finale(room, shade, sprite(prefix+'group'), sprite('brand'), sprite(prefix+'link'), pieces, tiles,
                          shift=4, wide=gameplay(shots[-1]))


def web_mix(gestures, shots, *, bright=False):
    """Time the join, attack and logo cues against the current captures."""
    def effects(mix, rate):
        rng = np.random.default_rng(42)
        def add(at, signal, pan=0):
            k = round(at*rate)
            mix[k:k+len(signal)] += signal[:,None]*np.array([1-pan,1+pan])
        def ping(at, hz, vol, pan=0, decay=13):
            t = np.arange(round(.5*rate))/rate
            a = 2*np.pi*hz*t
            wave = np.sin(a) + (.24 if bright else .09)*np.sin(2*a) + .08*np.sin(3*a)
            add(at, wave*vol*np.minimum(1,t/.004)*np.exp(-decay*t),pan)
        def pop(at, hz, gain, pan=0):
            t = np.arange(round(.22*rate))/rate
            wave = np.sin(2*np.pi*hz*(t*.35+.032*(1-np.exp(-34*t))))
            add(at, gain*(wave*np.exp(-30*t)+.18*rng.normal(size=len(t))*np.exp(-110*t)),pan)
        def air(at, length, gain, pan=0):
            t = np.arange(round(length*rate))/rate
            noise = rng.normal(size=len(t))
            wind = np.convolve(noise,np.ones(10)/4,'same')-np.convolve(noise,np.ones(40)/16,'same')
            add(at, gain*wind*np.sin(np.pi*t/length)**2,pan)
        def duck(at, length, depth):
            i, j = round((at-.06)*rate), round((at+length)*rate)
            mix[i:j] *= np.interp(np.arange(i,j)/rate-at,[-.06,0,length*.47,length],[1,1-depth,1-depth,1])[:,None]
        for i,at in enumerate(r.JOIN_TIMES):
            pan = (i-.5)*.54
            duck(at,.38,.14)
            pop(at,320+100*i,.105,pan)
            ping(at,523.25 if i==0 else 622.25,.118,pan)
            if bright:
                ping(at+.091,831 if i==0 else 1046.5,.098,pan)
        air(4.57,.79,.047 if bright else .032)
        if bright:
            for i,hz in enumerate((415,523,622)):
                ping(4.86+.091*i,hz,.068,decay=18)
        for shot in shots:
            for e in shot['events']:
                at = (cut(shot['start'])+e['frame'])/FPS
                if at > 24.7:
                    continue
                pan = (e['player']%4-1.5)*.2
                if e['type']=='rise':
                    pop(at,168,.23,pan)
                    if bright:
                        pop(at+.075,220,.13,pan)
                else:
                    if bright:
                        for i,hz in enumerate((831,622,415)):
                            ping(at+i*.062,hz,.087,pan,22)
                    else:
                        pop(at,415,.14,pan)
                        air(at+.035,.38,.018,-pan)
        air(22.75,.85,.028)
        if bright:
            for i,hz in enumerate((415,523,622,831)):
                ping(23.41+i*.067,hz,.071,decay=18)
        end = 56*BEAT+.63
        duck(end,.93,.24)
        air(end-.64,.63,.039)
        for i in range(5 if bright else 3):
            pop(end+.06+i*.073,265+i*79,.105,(-1)**i*.19)
        pop(end+.52,218,.19)
        for i,hz in enumerate((415.3,523.25,622.25,830.61) if bright else (415.3,622.25)):
            ping(end+.51+i*.085,hz,.105,decay=6.5)

    return r.soundtrack(gestures, qr=True, effects=effects)


def load_shots():
    return [json.loads((RAW/'pressure'/str(b)/'meta.json').read_text()) for b in (16, 24, 34, 44)]


def main():
    gestures = r.align_moves(r.DUEL, duel=True)
    shots = load_shots()
    with tempfile.TemporaryDirectory(dir=r.OUTPUT) as tmp:
        welcome, youtube = Path(tmp)/'welcome.mp4', Path(tmp)/'youtube.mp4'
        r.write_movie([(welcome, r.SMALL), (youtube, r.MASTER)], sequence(gestures, shots),
                      web_mix(gestures, shots), tags=True)
        welcome.replace(r.WELCOME)
        youtube.replace(r.YOUTUBE)


if __name__ == '__main__':
    main()
