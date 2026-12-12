"""Render the AirConsole and YouTube / Google Play trailers together."""
import json
import math
import os
from functools import lru_cache
from pathlib import Path
import shutil
import subprocess as sp
import tempfile

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUTPUT = HERE.parent / 'output'
RAW = OUTPUT / 'raw/trailer'
DUEL = RAW / 'clip-duel-16x9'
# Start beat, clip name and first source frame for each eight-beat shot.
SHOTS = [(16, 'normal4p', 150), (24, 'pillow4p', 96), (32, 'neon4p', 54)]
MASTER = OUTPUT / 'final-clean-16x9.mp4'
MUSIC = ROOT / 'artwork/music/lunar-joyride-restored.flac'
WELCOME = ROOT / 'public/artwork/trailer.mp4'
EXPORTS = HERE.parent / 'exports'
AIRCONSOLE = 'hexstacker-party-airconsole.mp4'
YOUTUBE = 'hexstacker-party-youtube-play-store.mp4'
W, H, FPS = 1920, 1080, 60
BEAT = 60 / 132  # Lunar Joyride
LENGTH = round(64 * BEAT * FPS)
JOIN_TIMES = (3*BEAT, 4*BEAT)  # Landing chimes, 200 ms after the drop starts
DROP_FRAME = round((JOIN_TIMES[0]-.2)*FPS)
MATCH_FRAME = round(6*BEAT*FPS)
CORAL, TEAL = (107, 107, 255), (196, 205, 78)  # BGR
GOLD = (102, 224, 255)
DUO = (('Emma', CORAL), ('Mia', TEAL))
FOUR = (DUO[0], ('Jake', (66,140,255)), ('Sofia', GOLD), ('Liam', (111,237,123)))
INK = (43, 26, 30)
cv.setNumThreads(4)


def ease(x):
    x = min(1, max(0, x))
    return x*x*(3-2*x)


def pop(x):
    x = min(1, max(0, x)) - 1
    return 1 + x*x*(2.25*x + 1.25)


@lru_cache(maxsize=32)
def title(copy, size, color):
    font = ImageFont.truetype(str(ROOT / 'android/tv/src/main/res/font/baloo2.ttf'), size)
    font.set_variation_by_axes([800])
    layer = Image.new('RGBA', (W, size*3))
    ImageDraw.Draw(layer).text((W//2, size*1.5), copy, font=font, anchor='mm',
                               fill=color[::-1], stroke_width=3, stroke_fill=INK[::-1])
    return cv.cvtColor(np.array(layer.crop(layer.getbbox())), cv.COLOR_RGBA2BGRA)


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

    # Keep fixed hardware above every page, including the camera feed.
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


def phone_name(page, player):
    # Keep the header fixed when the join confirmation becomes the touchpad.
    # The captured touchpad starts 20 pixels from the left on the 2x page.
    name, color = player
    label = title(name, 94, color)
    over(page, label, 20 + label.shape[1]/2, 124)


def controller(pad, players, i, n, gestures):
    page = np.full((1280,640,3), INK, np.uint8)
    phone_name(page, players[i])
    page[200:1236] = cv.resize(pad, (640,1036), interpolation=cv.INTER_AREA)
    touch(page[200:1236], i, n, gestures, players[i][1])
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
        raise ValueError(f'Run npm run ad:trailer to capture {folder.name} at 2x')
    # Board interiors on the 1/4 JPEG decode. Exclude the phone overlays.
    boxes = ([(79, 26, 234, 350), (402, 26, 554, 350)] if duel else
             [(52+240*i, 97, 190+240*i, 331) for i in range(4)])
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
        dy = .44*h if action == 'hardDrop' else 0
        lead = .13 if dy else .075 if dx else 0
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


def phone(frame, shell, screen, i, t, gestures, zoom, *, enter=None):
    side = i*2 - 1
    start = .05+i*BEAT*.65 if enter is None else enter
    rise = pop((t-start)/.55)
    if rise <= 0 or zoom >= .9:
        return
    if gestures is not None:
        screen = controller(screen[104:1258], DUO, i, round(t*FPS), gestures)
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
    over(frame, shadow, x+side*5, y+13, .52)
    over(frame, device, x, y)


def living_room(room, tv, zoom):
    # Keep the board sharp through the push by sampling it directly at
    # output resolution. The room and the video share the same camera.
    if zoom >= 1:
        return cv.resize(tv, (W, H), interpolation=cv.INTER_AREA)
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
    frame[725:] = frame[725:]*(1-amount*shade)
    over(frame, label, 960, 902+32*(1-amount), amount)


def footage(start, count):
    # Seek the 4K master at each cut. Skip the baked-in dissolves.
    cmd = ['ffmpeg', '-v', 'error', '-ss', str(start), '-i', str(MASTER),
           '-frames:v', str(count), '-vf', 'scale=1920:1080:flags=lanczos:in_color_matrix=bt709',
           '-pix_fmt', 'bgr24', '-f', 'rawvideo', '-']
    with sp.Popen(cmd, stdout=sp.PIPE) as proc:
        for _ in range(count):
            data = proc.stdout.read(W*H*3)
            if len(data) != W*H*3:
                raise RuntimeError(f'Short master at {start}s')
            yield np.frombuffer(data, np.uint8).reshape((H, W, 3))
        if proc.wait():
            raise RuntimeError('Master decode failed')


def hexagon(frame, x, y, radius, color):
    angles = np.arange(6)*math.pi/3
    points = np.column_stack((x+radius*np.cos(angles), y+radius*np.sin(angles)))
    cv.fillConvexPoly(frame, np.rint(points).astype(np.int32), color, cv.LINE_AA)


def wipe(frame, t):
    # Three palette colors followed by the dark background fill.
    for i, color in enumerate((TEAL, GOLD, CORAL, INK)):
        r = 1300*ease((t-i*.068)/.42)
        if r > 0:
            hexagon(frame, 960, 470, r, color)


def end_cards(logo, link, tiles, t):
    """Return the AirConsole and YouTube / Google Play frames, in encoder order."""
    frame = np.full((H, W, 3), logo[0, 0], np.uint8)
    # Keep the actual lockup, including the original word spacing and mark.
    scale = pop(t/.55)
    if scale > .005:
        h, w = round(520*scale), round(940*scale)
        y = 425-h//2+round(90*(1-scale))
        frame[y:y+h, 960-w//2:960-w//2+w] = cv.resize(logo, (w, h))
    # Loose falling hexes settle into two stacks outside the type.
    for side in (-1, 1):
        for col, height in enumerate([5, 4, 2, 1]):
            for row in range(height):
                x = 960+side*(916-102*col)
                target = H-22-(row+.5*(col % 2))*118
                dt = t-.12-.25*row-.13*col-.09*side
                if dt < 0:
                    continue
                y = min(target, -84+1480*dt*dt)
                if y == target:
                    y -= 18*math.sin(math.pi*min(1, (dt-math.sqrt((target+84)/1480))/.19))
                tile = tiles[(row*2+col*5+side) % len(tiles)]
                over(frame, tile, x, y)
    # Keep the AirConsole card free of the website call to action.
    a = ease((t-.52)/.36)
    if not a:
        return frame, frame
    youtube = frame.copy()
    over(youtube, link, 960, 822+36*(1-a), a)
    return frame, youtube


def scanner(lobby, i, t):
    """Frame the TV's code in the phone camera."""
    q = ease((t-.18-.27*i)/.78)
    # The QR card is 598px across, centered on (729, 691) in the 2x lobby.
    scale = (300+108*q)/598
    dx = (1-q)*(1-2*i)*103
    matrix = np.float32([[scale, 0, 320+dx-729*scale],
                         [0, scale, 630+75*(1-q)-691*scale]])
    feed = cv.warpAffine(lobby, matrix, (640,1280), borderValue=INK)
    pad = np.full_like(feed, INK)
    pad[197:1063] = feed[197:1063]
    for mx in (-1, 1):
        for my in (-1, 1):
            d = round(239+35*(1-q))
            x, y = 320+mx*d, 630+my*d
            pts = np.int32([[x-60*mx, y], [x, y], [x, y-60*my]])
            cv.polylines(pad, [pts], False, GOLD, 10, cv.LINE_AA)
    cv.circle(pad, (320,1167), 65, (240,240,240), 7, cv.LINE_AA)
    cv.circle(pad, (320,1167), 53, (240,240,240), -1, cv.LINE_AA)
    return pad


def joined(i, t):
    page = np.full((1280,640,3), INK, np.uint8)
    p = pop((t-JOIN_TIMES[i]+.07)/.30)
    color = DUO[i][1]
    if p < 1:
        cv.circle(page, (320,694), 141, tuple(c//2 for c in color), 8, cv.LINE_AA)
    if p > 0:
        cv.circle(page, (320,694), int(142*p), color, -1, cv.LINE_AA)
        pts = np.int32([320,694] + p*np.array([[-64,0], [-13,48], [70,-48]]))
        cv.polylines(page, [pts], False, INK, 24, cv.LINE_AA)
    phone_name(page, DUO[i])
    return page


def duel_frame(room, shells, gestures, n, shade, captions, zoom=0):
    """Render the same recorded inputs and board for both openings."""
    raw = cv.imread(str(DUEL/f'frame-{n:04}.jpg'))
    frame = living_room(room, raw[:1440,:2560], zoom)
    if zoom < 1:
        for label, amount in captions:
            caption(frame, label, amount, shade)
        for i, shell in enumerate(shells):
            screen = raw[:1280,2560+i*640:3200+i*640]
            phone(frame, shell, screen, i, n/FPS, gestures, zoom)
    return frame


def qr_intro(room, shells, shade, control, gestures, *, camera=False):
    lobby = cv.imread(str(RAW/'lobby.png'))
    drops = sorted((RAW/'joins').glob('frame-*.png'), key=lambda p: int(p.stem.split('-')[1]))
    if len(drops) < 70:
        raise ValueError('Missing join animation frames. Run npm run ad:trailer.')
    label = title('Just scan the QR code to play', 70, (232,241,247))
    for n in range(MATCH_FRAME):
        t = n/FPS
        tv = lobby if n < DROP_FRAME else cv.imread(str(drops[min(n-DROP_FRAME, len(drops)-1)]))
        frame = living_room(room, tv, 0)
        caption(frame, label, ease(t/.19)*(1-ease((t-2.51)/.2)), shade)
        for i, shell in enumerate(shells):
            screen = joined(i, t)
            if camera:
                blend = ease((t-JOIN_TIMES[i])/.14)
                if blend < 1:
                    screen = cv.addWeighted(scanner(lobby,i,t), 1-blend, screen, blend, 0)
            enter = None if camera else JOIN_TIMES[i]-.37
            phone(frame, shell, screen, i, t, None, 0, enter=enter)
        yield frame

    # Fade in the same controller caption before rejoining the normal cut.
    for n in range(MATCH_FRAME, MATCH_FRAME+15):
        opacity = ease((n-MATCH_FRAME+1)/15)
        yield duel_frame(room, shells, gestures, n, shade, [(control, opacity)])


def four_player_frame(folder, shells, n, events):
    frame = cv.imread(str(folder/f'frame-{n:04}.jpg'), cv.IMREAD_REDUCED_COLOR_2)
    # Match the 204px CSS frames in composite.css. The last is inset
    # an extra 60px to keep its right edge inside the picture.
    for i, (shell, right) in enumerate(zip(shells, (1410, 930, 450, 30))):
        x = W - right - 102
        # Sample only the touchpad and reuse the original frame's shadow.
        pad = frame[734:1029, x-85:x+85]
        screen = controller(pad, FOUR, i, n, events)
        device = cv.resize(mount_screen(shell, screen), (216,394), interpolation=cv.INTER_AREA)
        over(frame, device, x, 865)
    return frame


def sequence(gestures):
    room = cv.imread(str(RAW/'room.png'))
    if room is None or room.shape[:2] != (1620, 2880):
        raise ValueError('Expected a 2880 × 1620 room render')
    atlas = cv.imread(str(DUEL/'tiles.png'), cv.IMREAD_UNCHANGED)
    tiles = np.hsplit(cv.resize(atlas, (960, 144), interpolation=cv.INTER_AREA), 6)
    shells = [handset(color) for _, color in DUO]
    shade = (np.clip((np.arange(725,H)-725)/142, 0, 1)*.86).astype('float32')[:,None,None]
    play = title('Play on your TV', 90, (235,244,255))
    control = title('Control it with your phone', 77, (235,244,255))
    alternate = qr_intro(room, shells, shade, control, gestures, camera=os.getenv("AD_CAMERA") == "1")
    group = title('Up to 8 players', 96, (235,244,255))
    link = title('hexstacker.com', 64, CORAL)
    # Music has four beats per bar. Round absolute cuts to avoid drift.
    def cut(beat):
        return round(beat*BEAT*FPS)

    for n in range(cut(16)):
        t = n/FPS
        zoom = ease((t/BEAT-10)/2)
        captions = [
            (play, ease(t/.25)*(1-ease((t-1.6)/.22))),
            (control, ease((t-1.82)/.24)*(1-zoom)),
        ]
        frame = duel_frame(room, shells, gestures, n, shade, captions, zoom)
        yield frame, next(alternate, frame)

    # All four pads share the board's source frame number even at a cut.
    small_shells = [handset(color) for _, color in FOUR]
    for beat, name, first in SHOTS:
        folder = RAW/f'clip-{name}-16x9'
        events = align_moves(folder)
        for n in range(first, first+cut(beat+8)-cut(beat)):
            frame = four_player_frame(folder, small_shells, n, events)
            yield frame, frame

    # Eight-player gameplay and logo are from the original clean master.
    last = cut(53)
    for n, tv in enumerate(footage(18.05, last-cut(40)), cut(40)):
        beat = n/FPS/BEAT
        if beat < 46:
            yield tv, tv
            continue
        frame = living_room(room, tv, 1-ease((beat-46)/2))
        caption(frame, group, ease((beat-47.6)/.65), shade)
        if beat > 52:
            wipe(frame, (beat-52)*BEAT)
        yield frame, frame

    logo, = footage(26, 1)
    for n in range(last, LENGTH):
        t = n/FPS-52*BEAT
        if t < .63:
            frame = np.full((H, W, 3), TEAL, np.uint8)
            wipe(frame, t)
            yield frame, frame
        else:
            yield end_cards(logo[178:698,490:1430], link, tiles, t-.63)


def soundtrack(gestures, path, *, qr):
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

    if qr:
        # A single soft note per landing, following the G# and D# in the music.
        t = np.arange(round(.22*rate))/rate
        envelope = .048*np.minimum(1, t/.004)*np.exp(-24*t)
        for i, (at, hz) in enumerate(zip(JOIN_TIMES, (415.3, 622.25))):
            cue(at, envelope*np.sin(2*np.pi*hz*t), i)

    # Feature the controllers during the duel. Leave the multiplayer
    # montage, scene cuts and logo to the music.
    for event in gestures:
        frame = event['frame']
        if frame < (MATCH_FRAME if qr else round(.45*FPS)) or frame >= round(16*BEAT*FPS):
            continue
        effect = drop if event['action'] == 'hardDrop' else tick
        cue(frame/FPS, effect, event['player'])

    mix[:882] *= np.linspace(0, 1, 882)[:,None]
    mix[-rate:] *= np.linspace(1, 0, rate)[:,None]
    mix *= min(1, .9/np.abs(mix).max())
    mix.astype('<f4').tofile(path)


def encoder(movie, sound):
    cmd = ['ffmpeg', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24',
           '-s', '1920x1080', '-r', str(FPS), '-i', '-',
           '-f', 'f32le', '-ar', '44100', '-ac', '2', '-i', str(sound),
           '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
           '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709',
           '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-level:v', '4.2',
           '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
           '-metadata', 'title=HexStacker Party',
           '-metadata', 'comment=Lunar Joyride v0.8 by FoxSynergy, CC BY 3.0, restored and edited. https://opengameart.org/content/lunar-joyride-8-bit',
           str(movie)]
    return sp.Popen(cmd, stdin=sp.PIPE)


def main():
    gestures = align_moves(DUEL, duel=True)
    EXPORTS.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT) as tmp:
        tmp = Path(tmp)
        normal, qr = tmp/AIRCONSOLE, tmp/YOUTUBE
        soundtrack(gestures, tmp/'normal.f32', qr=False)
        soundtrack(gestures, tmp/'qr.f32', qr=True)
        with encoder(normal, tmp/'normal.f32') as ac, encoder(qr, tmp/'qr.f32') as yt:
            for n, (frame, other) in enumerate(sequence(gestures), 1):
                data = frame.tobytes()
                ac.stdin.write(data)
                yt.stdin.write(data if other is frame else other.tobytes())
                if n % 180 == 0:
                    print(f'{n}/{LENGTH}', flush=True)
            ac.stdin.close()
            yt.stdin.close()
            if ac.wait() or yt.wait() or n != LENGTH:
                raise RuntimeError('Incomplete trailer export')

        # Only update the welcome-screen copy after both encoders succeeded.
        welcome = tmp/'trailer.mp4'
        shutil.copyfile(normal, welcome)
        normal.replace(EXPORTS/AIRCONSOLE)
        qr.replace(EXPORTS/YOUTUBE)
        welcome.replace(WELCOME)
        for dest in (EXPORTS/AIRCONSOLE, EXPORTS/YOUTUBE, WELCOME):
            print(f'{dest} ({LENGTH} frames, {dest.stat().st_size/1e6:.2f} MB)')


if __name__ == '__main__':
    main()
