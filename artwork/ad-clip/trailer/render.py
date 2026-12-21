"""Shared trailer compositor and the AirConsole edit."""
import json
import math
from functools import lru_cache
from pathlib import Path
import subprocess as sp
import tempfile

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUTPUT = HERE.parent / 'output'
RAW = OUTPUT / 'raw/trailer'
DUEL = RAW / 'clip-duel-16x9'
# Start beat, clip name and first source frame for each eight-beat shot.
SHOTS = [(16, 'normal4p', 150), (24, 'pillow4p', 96), (32, 'neon4p', 54)]
MUSIC = ROOT / 'artwork/music/lunar-joyride-restored.flac'
WELCOME = ROOT / 'public/artwork/trailer.mp4'
EXPORTS = HERE.parent / 'exports'
AIRCONSOLE = 'hexstacker-party-airconsole.mp4'
# Rebuilt by every web render, so not tracked.
YOUTUBE = OUTPUT / 'hexstacker-party-youtube-play-store.mp4'
W, H, FPS = 1920, 1080, 60
BEAT = 60 / 132  # Lunar Joyride
LENGTH = round(64 * BEAT * FPS)
JOIN_TIMES = (3*BEAT, 4*BEAT)  # Landing chimes, 200 ms after the drop starts
MATCH_FRAME = round(6*BEAT*FPS)
try:
    LAYOUT = json.loads((RAW/'layout.json').read_text())
except FileNotFoundError:
    raise SystemExit('Missing trailer layout. Run npm run ad to capture it.') from None
INK = tuple(map(int, LAYOUT['ink'].split(',')))[::-1]
# Everyone downloads the welcome screen's file, and the AirConsole player the other.
# YouTube encodes its upload again, so that one hides every trace of the first pass.
SMALL = ['-preset', 'medium', '-crf', '24', '-level:v', '4.2', '-b:a', '160k']
# YouTube turns loud uploads down but leaves quiet ones quiet, so aim at its -14 LUFS.
MASTER = ['-preset', 'slow', '-crf', '10', '-level:v', '4.2', '-b:a', '320k',
          '-af', 'volume=8.5dB,alimiter=limit=.75:level=false']
DUO, FOUR = (0, 4), (0, 1, 2, 3)  # Controller color slots


def bgr(color):
    return tuple(bytes.fromhex(color[1:])[::-1])


WIPE = [bgr(color) for color in LAYOUT['wipe']] + [INK]
COLORS = [bgr(phone['color']) for phone in LAYOUT['phones']]
cv.setNumThreads(4)


def ease(x):
    x = min(1, max(0, x))
    return x*x*(3-2*x)


def pop(x):
    x = min(1, max(0, x)) - 1
    return 1 + x*x*(2.25*x + 1.25)


def sprite(name):
    """The web cover and caption layers are captured at double resolution."""
    src = cv.imread(str(RAW/f'{name}.png'), cv.IMREAD_UNCHANGED)
    return cv.resize(src, None, fx=.5, fy=.5, interpolation=cv.INTER_AREA)


def over(dst, src, x, y, opacity=1):
    """Composite a centered BGRA sprite, clipping at the edge of frame."""
    h, w = src.shape[:2]
    l, t = round(x-w/2), round(y-h/2)
    a, b = max(0, l), max(0, t)
    roi = dst[b:max(b, t+h), a:max(a, l+w)]
    if not roi.size:
        return
    fg = src[b-t:b-t+roi.shape[0], a-l:a-l+roi.shape[1]]
    alpha = fg[:, :, 3:4].astype(np.float32) * (opacity / 255)
    roi[:] = roi*(1-alpha) + fg[:, :, :3]*alpha


def handset(color):
    """Graphite body, player-colored rim and a separate rounded glass mask."""
    shell = Image.new('RGBA', (720, 1400))
    draw = ImageDraw.Draw(shell)
    rim = color[::-1]
    light = tuple(round(.5*c+126) for c in rim)
    dark = tuple(round(.48*c) for c in rim)
    for x, y, w, h in [(3, 322, 20, 118), (3, 477, 20, 118), (696, 403, 21, 174)]:
        draw.rounded_rectangle((x, y, x+w, y+h), 8, fill=dark, outline=light, width=3)
    for pad, rgb in [(11, dark), (14, light), (17, rim), (25, dark),
                     (28, (9,8,15)), (39, (59,52,68)), (42, INK[::-1])]:
        draw.rounded_rectangle((pad, pad, 719-pad, 1399-pad), 119-pad, fill=rgb)

    # Keep fixed hardware above every page.
    draw.rounded_rectangle((290, 58, 430, 91), 17, fill=(8,7,13))
    draw.ellipse((399,65,417,83), fill=(37,38,53))
    draw.ellipse((403,67,409,73), fill=(92,101,128))
    draw.rounded_rectangle((261, 1326, 459, 1337), 6, fill=(215,211,224))

    # Crop the rounded display out of the case. Composite everything on
    # the glass first, then use this one mask before projecting the device.
    mask = Image.new('L', shell.size)
    m = ImageDraw.Draw(mask)
    m.rounded_rectangle((42,42,677,1357), 77, fill=255)
    m.rounded_rectangle((290,58,430,91), 17, fill=0)
    m.rounded_rectangle((261,1326,459,1337), 6, fill=0)
    return cv.cvtColor(np.array(shell), cv.COLOR_RGBA2BGRA), np.array(mask)


@lru_cache(maxsize=5)
def controller_screen(slot):
    return cv.imread(str(RAW/f'phone-{slot}.png'))


def controller(slot, player, n, gestures):
    page = controller_screen(slot).copy()
    l, t, r, b = LAYOUT['phones'][slot]['pad']
    touch(page[t:b, l:r], player, n, gestures, COLORS[slot])
    return page


def mount_screen(shell, screen):
    body, mask = shell
    case = body.copy()
    glass = cv.copyMakeBorder(screen, 60, 60, 40, 40, cv.BORDER_CONSTANT, value=INK)
    cv.copyTo(cv.cvtColor(glass, cv.COLOR_BGR2BGRA), mask, case)
    return case


def align_moves(folder, duel=False):
    """Match input time to the painted board, including screencast startup latency."""
    meta = json.loads((folder/'meta.json').read_text())
    if meta['scale'] != 2 or meta['fps'] != FPS or not meta.get('gestures'):
        raise ValueError(f'Run npm run ad to capture {folder.name} at 2x')
    # Board interiors on the 1/4 JPEG decode, before projecting the phones.
    boxes = ([(88, 47, 239, 339), (401, 47, 552, 339)] if duel else
             [(54+217*i, 112, 219+217*i, 430) for i in range(4)])
    motion = np.zeros((meta['frameCount'], len(boxes)))
    for n in range(len(motion)):
        thumb = cv.imread(str(folder/f'frame-{n:04}.jpg'), cv.IMREAD_REDUCED_COLOR_4)
        if n:
            for i, (x, y, r, b) in enumerate(boxes):
                diff = cv.absdiff(thumb[y:b,x:r], prev[y:b,x:r])
                motion[n,i] = np.count_nonzero(diff > 31)
        prev = thumb

    events = meta['gestures']
    # Drops give a strong signal. Estimate the common offset first, then
    # refine within one frame to avoid jumping to unrelated gravity ticks.
    offsets = []
    for g in events:
        n = round(g['ms']*FPS/1000)
        if g['action'] == 'hardDrop' and n+8 < len(motion):
            offsets.append(np.argmax(motion[n:n+8,g['player']]))
    delay = round(np.median(offsets)) if offsets else 2
    for g in events:
        n = round(g['ms']*FPS/1000)+delay
        if 1 <= n < len(motion)-1:
            changes = motion[n-1:n+2,g['player']]
            if changes[1] < .35*max(changes):
                n += int(np.argmax(changes))-1
        g['frame'] = n
    print(f'{folder.name}: {len(events)} gestures, capture delay {delay} frames', flush=True)
    return events


def touch(pad, player, n, events, color):
    """One touch treatment for both the close-up and four-up phones."""
    h, w = pad.shape[:2]
    k = w/640
    for event in reversed(events):
        age = (n-event['frame'])/FPS
        if player != event['player'] or not -.14 <= age < .32:
            continue
        action = event['action']
        # The flick finishes at lock. Lateral travel spans the actual
        # individual column steps, with a small lead for finger contact.
        distance = min(390, 95+70*event['count'])
        dx = {'swipeLeft': -distance, 'swipeRight': distance}.get(action, 0)
        dy = {'hardDrop': .44*h, 'softDrop': .3*h}.get(action, 0)
        lead = .13 if action == 'hardDrop' else .075 if dx or dy else 0
        if age < -lead:
            continue
        travel = lead + (event['endMs']-event['ms'])/1000
        def point(at):
            m = ease((at+lead)/max(.001, travel))-.5
            return round(w/2+dx*k*m), round(.555*h+dy*m)
        u = (age+lead)/(.32+lead)
        center = point(age)
        # A local halo leaves the pad's dots and header crisp.
        stroke = pad.copy()
        r = round(162*k)
        x, y = center
        y0, x0 = max(0,y-r), max(0,x-r)
        region = stroke[y0:y+r, x0:x+r]
        gy, gx = np.ogrid[y0-y:y0-y+region.shape[0],x0-x:x0-x+region.shape[1]]
        a = (.57*np.maximum(0, 1-(gx*gx+gy*gy)/(r*r))**2)[:,:,None]
        region[:] = region*(1-a)+np.array(color)*a
        cv.line(stroke, point(age-.12), center, color, round(58*k), cv.LINE_AA)
        cv.circle(stroke, center, round((62+91*u)*k), color, round(10*k), cv.LINE_AA)
        cv.circle(stroke, center, round(48*k), (247,247,255), -1, cv.LINE_AA)
        strength = 1-ease((u-.49)/.51)
        pad[:] = cv.addWeighted(pad, 1-strength, stroke, strength, 0)
        break  # Only the newest contact can be active on this pad.


def phone(frame, shell, screen, i, t, zoom, *, enter=None, composite=over):
    side = i*2 - 1
    start = .05+i*BEAT*.65 if enter is None else enter
    rise = pop((t-start)/.55)
    if rise <= 0 or zoom >= .9:
        return
    case = mount_screen(shell, screen)

    # Project the four corners as the device rises, banks and floats.
    phase = t*2.7 + 1.7*i
    angle = side*(.119 + .027*math.sin(phase) + .22*(1-rise))
    yaw = side*(.22 + .1*math.sin(phase*.65))
    x, y = np.float32([[-1,-1], [1,-1], [1,1], [-1,1]]).T
    depth = 1 + .11*x*math.sin(yaw) - .036*y
    x, y = 158*x*math.cos(yaw)/depth, 307*y/depth
    px = x*math.cos(angle)-y*math.sin(angle)
    py = x*math.sin(angle)+y*math.cos(angle)
    dst = np.column_stack((px+270, py+365)).astype('float32')
    transform = cv.getPerspectiveTransform(np.float32([[0,0],[720,0],[720,1400],[0,1400]]), dst)
    # Supersample the slanted hardware and fine dot grid.
    transform[:2] *= 2
    device = cv.warpPerspective(case, transform, (1080,1460))
    device = cv.resize(device, (540,730), interpolation=cv.INTER_AREA)
    x = 960+side*(741+zoom*410)
    y = 630+815*(1-rise)+10*math.cos(phase)
    # A soft contact shadow separates the glass from brighter rooms.
    shadow = np.zeros_like(device)
    small = cv.resize(device[:,:,3], (135,183), interpolation=cv.INTER_AREA)
    shadow[:,:,3] = cv.resize(cv.GaussianBlur(small, (23,23), 4), (540,730))
    composite(frame, shadow, x+side*5, y+13, .52)
    composite(frame, device, x, y)


def living_room(room, tv, zoom, n):
    # Keep the board sharp through the push by sampling it directly at
    # output resolution. The room and the video share the same camera.
    if zoom >= 1:
        return cv.resize(tv, (W, H), interpolation=cv.INTER_AREA)
    if callable(room):
        room = room(n)
    width = 1152 + 768*zoom
    x, y = (W-width)/2, 92*(1-zoom)
    scale = width / (1152*1.5)
    matrix = np.float32([[scale, 0, x-576*scale], [0, scale, y-138*scale]])
    frame = cv.warpAffine(room, matrix, (W, H))
    ix, iy = round(x), round(y)
    h = round(width*9/16)
    frame[iy:iy+h, ix:W-ix] = cv.resize(tv, (W-2*ix, h), interpolation=cv.INTER_AREA)
    return frame


def caption(frame, label, amount, shade):
    if amount <= 0:
        return
    frame[725:] = frame[725:]*(1-amount*shade) + np.float32(INK)*amount*shade
    over(frame, label, 960, 902+32*(1-amount), amount)


def footage(name, first, count):
    folder = RAW/f'clip-{name}-16x9'
    for n in range(first, first+count):
        frame = cv.imread(str(folder/f'frame-{n:04}.jpg'), cv.IMREAD_REDUCED_COLOR_2)
        if frame is None:
            raise ValueError(f'Missing {folder.name} frame {n}. Run npm run ad.')
        yield frame


def hexagon(frame, x, y, radius, color):
    angles = np.arange(6)*math.pi/3
    points = np.column_stack((x+radius*np.cos(angles), y+radius*np.sin(angles)))
    cv.fillConvexPoly(frame, np.rint(points).astype(np.int32), color, cv.LINE_AA)


def wipe(frame, t):
    # Three palette colors followed by the dark background fill.
    for i, color in enumerate(WIPE):
        r = 1360*ease((t-i*.068)/.42)
        if r > 0:
            hexagon(frame, 960, 470, r, color)


def end_cards(logo, link, pieces, tiles, t):
    """Assemble the social cover on the beat, keeping the URL off AirConsole."""
    frame = np.full((H, W, 3), INK, np.uint8)
    # Each column lands from the bottom up, starting at the outer edges.
    columns = LAYOUT['columns']
    pitch = W / (len(columns)-1)
    step = pitch * 2 / math.sqrt(3)
    for col, stack in enumerate(columns):
        for row, tile in enumerate(stack):
            delay = .04 * min(col, len(columns)-1-col) + .11 * row
            amount = pop((t-delay)/.42)
            if amount > 0:
                target = H-(row + .5*(col % 2))*step
                y = target + (1-amount)*(H + step - target)
                over(frame, tiles[int(tile)-1], pitch*col, y)

    # The five pieces settle above the wordmark and float on the last bars.
    for i, piece in enumerate(pieces):
        progress = pop((t-.18-abs(i-2)*.08)/.55)
        if progress > 0:
            y = piece.shape[0]/2 + 9*math.sin(3*t + i*1.7)
            over(frame, piece, (i+.5)*W/len(pieces), y-(1-progress)*310)

    scale = pop((t-.06)/.52)
    if scale > .005:
        w, h = round(logo.shape[1]*scale), round(logo.shape[0]*scale)
        brand = logo if scale == 1 else cv.resize(logo, (w,h))
        over(frame, brand, 960, 490+70*(1-scale))
    a = ease((t-.69)/.36)
    if a and link is not None:
        over(frame, link, 960, 750+30*(1-a), a)
    return frame


def joined(i, t):
    page = np.full((1280,640,3), INK, np.uint8)
    p = pop((t-JOIN_TIMES[i]+.07)/.30)
    slot = DUO[i]
    color = COLORS[slot]
    if p < 1:
        cv.circle(page, (320,694), 141, tuple(c//2 for c in color), 8, cv.LINE_AA)
    if p > 0:
        cv.circle(page, (320,694), int(142*p), color, -1, cv.LINE_AA)
        pts = np.int32([320,694] + p*np.array([[-64,0], [-13,48], [70,-48]]))
        cv.polylines(page, [pts], False, INK, 24, cv.LINE_AA)
    header = LAYOUT['phones'][slot]['header']
    page[:header] = controller_screen(slot)[:header]
    return page


def duel_frame(room, shells, gestures, n, shade, captions, zoom=0):
    """Render the same recorded inputs and board for both openings."""
    raw = cv.imread(str(DUEL/f'frame-{n:04}.jpg'))
    frame = living_room(room, raw[:1440,:2560], zoom, n)
    if zoom < 1:
        for label, amount in captions:
            caption(frame, label, amount, shade)
        for i, shell in enumerate(shells):
            screen = controller(DUO[i], i, n, gestures)
            phone(frame, shell, screen, i, n/FPS, zoom)
    return frame


def qr_intro(room, shells, shade, control, gestures, *, scan='scan'):
    label = sprite(scan)
    for n in range(MATCH_FRAME):
        t = n/FPS
        tv = cv.imread(str(RAW/'joins'/f'frame-{n}.png'))
        if tv is None:
            raise ValueError('Missing lobby animation. Run npm run ad.')
        frame = living_room(room, tv, 0, n)
        caption(frame, label, ease(t/.19)*(1-ease((t-2.51)/.2)), shade)
        for i, shell in enumerate(shells):
            phone(frame, shell, joined(i, t), i, t, 0, enter=JOIN_TIMES[i]-.37)
        yield frame

    # Fade in the same controller caption before rejoining the normal cut.
    for n in range(MATCH_FRAME, MATCH_FRAME+15):
        opacity = ease((n-MATCH_FRAME+1)/15)
        yield duel_frame(room, shells, gestures, n, shade, [(control, opacity)])


def four_player_frame(folder, shells, n, events):
    frame = cv.imread(str(folder/f'frame-{n:04}.jpg'), cv.IMREAD_REDUCED_COLOR_2)
    return overlay_phones(frame, shells, n, events)


def overlay_phones(frame, shells, n, events, *, exit_amount=0):
    if exit_amount >= 1:
        return frame
    for i, shell in enumerate(shells):
        screen = controller(FOUR[i], i, n, events)
        device = cv.resize(mount_screen(shell, screen), (162,315), interpolation=cv.INTER_AREA)
        over(frame, device, 388+434*i, 899+350*exit_amount)
    return frame


def cut(beat):
    return round(beat*BEAT*FPS)


def sequence(gestures):
    room = cv.imread(str(RAW/'room.png'))
    if room is None or room.shape[:2] != (1620, 2880):
        raise ValueError('Expected a 2880 × 1620 room render')
    tiles = np.hsplit(sprite('tiles'), 6)
    pieces = np.hsplit(sprite('cover')[:300], 5)
    logo = sprite('brand')
    shells = [handset(COLORS[slot]) for slot in DUO]
    shade = (np.clip((np.arange(725,H)-725)/142, 0, 1)*.86).astype('float32')[:,None,None]
    play, control, group = map(sprite, ('play', 'control', 'group'))
    # Music has four beats per bar. Round absolute cuts to avoid drift.
    for n in range(cut(16)):
        t = n/FPS
        zoom = ease((t/BEAT-10)/2)
        captions = [
            (play, ease(t/.25)*(1-ease((t-1.6)/.22))),
            (control, ease((t-1.82)/.24)*(1-zoom)),
        ]
        frame = duel_frame(room, shells, gestures, n, shade, captions, zoom)
        yield frame

    # All four pads share the board's source frame number even at a cut.
    small_shells = [handset(COLORS[slot]) for slot in FOUR]
    for beat, name, first in SHOTS:
        folder = RAW/f'clip-{name}-16x9'
        events = align_moves(folder)
        for n in range(first, first+cut(beat+8)-cut(beat)):
            frame = four_player_frame(folder, small_shells, n, events)
            yield frame

    yield from finale(room, shade, group, logo, None, pieces, tiles)


def finale(room, shade, group, logo, link, pieces, tiles, *, shift=0, wide=None):
    # Shift the pullback and wipe together, borrowing time from the end card.
    first = round((40+shift)*BEAT*FPS)
    last = round((53+shift)*BEAT*FPS)
    if wide is None:
        wide = footage('chaos8p', 24, last-first)
    for n, tv in enumerate(wide, first):
        beat = n/FPS/BEAT-shift
        if beat < 46:
            yield tv
            continue
        frame = living_room(room, tv, 1-ease((beat-46)/2), n)
        caption(frame, group, ease((beat-47.6)/.65), shade)
        if beat > 52:
            wipe(frame, (beat-52)*BEAT)
        yield frame

    for n in range(last, LENGTH):
        t = n/FPS-(52+shift)*BEAT
        if t < .63:
            frame = np.full((H, W, 3), WIPE[0], np.uint8)
            wipe(frame, t)
            yield frame
        else:
            yield end_cards(logo, link, pieces, tiles, t-.63)


def soundtrack(gestures, *, qr, effects=None):
    rate = 44100
    count = round(LENGTH*rate/FPS)
    audio = sp.check_output(['ffmpeg', '-v', 'error', '-i', str(MUSIC),
                            '-t', '30', '-ar', str(rate), '-ac', '2', '-f', 'f32le', '-'])
    mix = np.frombuffer(audio, '<f4').reshape(-1, 2)[:count]*.64

    def cue(at, wave, player):
        # Front-load the attack on the actual contact frame. Keep the
        # stereo image narrow enough to work on a TV or phone speaker.
        offset = round(at*rate)
        pan = -.22 if player == 0 else .22
        mix[offset:offset+len(wave)] += wave[:,None]*np.array([1-pan, 1+pan])

    # Match the controller's tick() and drop() envelopes (public/controller/Audio.js).
    # The controller reuses one noise buffer. Seed ours for repeatable exports.
    t = np.arange(round(.04*rate))/rate
    tick = .105*np.sin(2*np.pi*150*t)*.001**(t/.04)
    t = np.arange(round(.1*rate))/rate
    k = np.log(30/120)/.1
    phase = 2*np.pi*120*np.expm1(k*t)/k
    drop = .9*np.sin(phase)*(.001/.9)**(t/.1)
    t = np.arange(round(.05*rate))/rate
    noise = np.random.default_rng(42).uniform(-1, 1, len(t))
    drop[:len(t)] += .36*noise*(1-t/.05)*(.001/.36)**(t/.05)
    drop *= .17

    if qr and effects is None:
        # A single soft note per landing, following the G# and D# in the music.
        t = np.arange(round(.22*rate))/rate
        envelope = .048*np.minimum(1, t/.004)*np.exp(-24*t)
        for i, (at, hz) in enumerate(zip(JOIN_TIMES, (415.3, 622.25))):
            cue(at, envelope*np.sin(2*np.pi*hz*t), i)

    # The QR cut hands off from the controllers to the camera sweep.
    first = MATCH_FRAME if qr else round(.45*FPS)
    last = cut(10 if qr and effects else 16)
    for event in gestures:
        frame = event['frame']
        if not first <= frame < last:
            continue
        effect = drop if event['action'] == 'hardDrop' else tick
        cue(frame/FPS, effect, event['player'])

    if effects:
        effects(mix, rate)
    mix[:882] *= np.linspace(0, 1, 882)[:,None]
    mix[-rate:] *= np.linspace(1, 0, rate)[:,None]
    mix *= min(1, .9/np.abs(mix).max())
    return mix.astype('<f4')


def encoder(outputs, sound, *, tags):
    # setparams, not just the output flags: the scale filter's frames would
    # otherwise leave transfer and primaries unspecified.
    cmd = ['ffmpeg', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24',
           '-s', '1920x1080', '-r', str(FPS), '-i', '-',
           '-f', 'f32le', '-ar', '44100', '-ac', '2', '-i', str(sound)]
    common = [
           '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,'
                  'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709',
           '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709',
           '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart']
    if tags:
        common += ['-metadata', 'title=HexStacker Party',
                '-metadata', 'comment=Lunar Joyride v0.8 by FoxSynergy, CC BY 3.0, restored and edited. https://opengameart.org/content/lunar-joyride-8-bit']
    for movie, quality in outputs:
        cmd += common + quality + [str(movie)]
    return sp.Popen(cmd, stdin=sp.PIPE)


def write_movie(outputs, frames, mix, *, tags):
    sound = outputs[0][0].with_suffix('.f32')
    mix.tofile(sound)
    with encoder(outputs, sound, tags=tags) as enc:
        count = 0
        for count, frame in enumerate(frames, 1):
            enc.stdin.write(frame.tobytes())
            if count % 180 == 0:
                print(f'{count}/{LENGTH}', flush=True)
        enc.stdin.close()
        if enc.wait() or count != LENGTH:
            raise RuntimeError('Incomplete trailer export')


def main():
    gestures = align_moves(DUEL, duel=True)
    EXPORTS.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT) as tmp:
        movie = Path(tmp)/AIRCONSOLE
        # The AirConsole upload accepted this cut only without tags (see README).
        write_movie([(movie, SMALL)], sequence(gestures), soundtrack(gestures, qr=False), tags=False)
        movie.replace(EXPORTS/AIRCONSOLE)


if __name__ == '__main__':
    main()
