"""Generate the local browser comparison media from the web trailer captures."""
import base64
import json
import subprocess as sp
from pathlib import Path
import sys

import cv2 as cv
import numpy as np

import render as r
from render import RAW, BEAT, FPS, cut

OUT = r.OUTPUT/'studies'
MOVIE = r.EXPORTS/r.YOUTUBE


def boards():
    from pressure import EIGHT_PLAYER_LIFT
    # Keep one continuous clock. Replace the photographed TV with just
    # its pixels where the visitor can change the living room or caption.
    inputs = [
        ('-framerate', '60', '-i', RAW/'joins/frame-%d.png'),
        ('-framerate', '60', '-start_number', str(r.MATCH_FRAME), '-i', r.DUEL/'frame-%04d.jpg'),
        ('-i', MOVIE),
        ('-framerate', '60', '-i', RAW/'pressure/44/%d.jpg'),
    ]
    edges = [0, r.MATCH_FRAME, cut(12), cut(44), cut(57), r.LENGTH]
    parts = []
    for i, source in enumerate([0,1,2,3,2]):
        start = edges[i] if source == 2 else 0
        stop = start + edges[i+1]-edges[i]
        crop = 'crop=2560:1440:0:0,' if source == 1 else ''
        if source == 3:
            # Use one centered source throughout the eight-player pullback.
            lift = EIGHT_PLAYER_LIFT
            crop = f'crop=iw:ih-{lift}:0:{lift}:exact=1,pad=2880:1620:0:0:color=0x141c33,'
        parts.append(f'[{source}:v]trim=start_frame={start}:end_frame={stop},setpts=PTS-STARTPTS,'
                     f'{crop}scale=1280:720:out_color_matrix=bt709,setsar=1,format=yuv420p[v{i}]')
    parts.append('[v0][v1][v2][v3][v4]concat=n=5:v=1:a=0[v]')
    sp.run(['ffmpeg','-y','-loglevel','error','-filter_complex_threads','3',
            *[s for item in inputs for s in item], '-filter_complex',';'.join(parts),
            '-map','[v]','-c:v','libx264','-preset','veryfast','-crf','17','-threads','4',
            '-g','30','-movflags','+faststart','-colorspace','bt709','-r','60',OUT/'boards.mp4'], check=True)
    # A lower frame rate and an independent decoder for browsers without H.264.
    sp.run(['ffmpeg','-y','-v','error','-i',OUT/'boards.mp4','-an','-vf','fps=30',
            '-c:v','libvpx','-deadline','realtime','-cpu-used','6','-threads','4',
            '-g','15','-crf','10','-b:v','3500k',OUT/'boards-vp8.webm'], check=True)


def phones():
    # The existing perspective renderer places a shadow and phone via over().
    # Retain those layers with alpha to composite over any of the room SVGs.
    gestures = r.align_moves(r.DUEL, duel=True)
    shells = [r.handset(r.COLORS[i]) for i in r.DUO]
    from PIL import Image
    def layer(dst, src, x, y, opacity=1):
        art = Image.fromarray(cv.cvtColor(src, cv.COLOR_BGRA2RGBA))
        if opacity != 1:
            art.putalpha(art.getchannel('A').point(lambda a: a*opacity))
        dst.alpha_composite(art, (round(x-270),round(y-365)))
    for n in range(0, cut(12), 2):
        t = n/FPS
        zoom = r.ease((t/BEAT-10)/2)
        dst = Image.new('RGBA', (1920,1080))
        for i, slot in enumerate(r.DUO):
            lobby = n < r.MATCH_FRAME
            screen = r.joined(i,t) if lobby else r.controller(slot,i,n,gestures)
            r.phone(dst, shells[i], screen, i, t, zoom,
                    enter=r.JOIN_TIMES[i]-.37 if lobby else None, composite=layer)
        # Store only the sides of the frame where phones appear.
        pair = Image.new('RGBA',(960,840))
        pair.paste(dst.crop((0,240,480,1080)))
        pair.paste(dst.crop((1440,240,1920,1080)),(480,0))
        pair.resize((640,560), Image.Resampling.LANCZOS).save(OUT/f'p{n//2}.webp',quality=93,method=2)


def mixes():
    from pressure import load_shots, web_mix
    shots = load_shots()
    gestures = r.align_moves(r.DUEL, duel=True)
    for version in range(3):
        if version == 0:
            mix = r.soundtrack(gestures, qr=True)
        else:
            mix = web_mix(gestures, shots, bright=version==2)
        sp.run(['ffmpeg','-v','error','-y','-f','f32le','-ar','44100','-ac','2','-i','-',
                '-c:a','libopus','-b:a','160k',OUT/f'mix{version}.ogg'],input=mix.tobytes(),check=True)


def bundle():
    here = Path(__file__).parent
    def uri(file, mime):
        return 'data:'+mime+';base64,'+base64.b64encode(file.read_bytes()).decode()
    media = {name:uri(RAW/f'{name}.png','image/png') for name in ('cover','tiles','brand','scan','control','group','link')}
    for name in ('city','cabin','arcade','coast','library'):
        media[name] = uri(here/('room.svg' if name=='city' else f'rooms/{name}.svg'),'image/svg+xml')
    media['phones'] = [uri(OUT/f'p{n}.webp','image/webp') for n in range(164)]
    media['audio'] = [uri(OUT/f'mix{i}.ogg','audio/ogg') for i in range(3)]
    media['video'] = [uri(OUT/'boards.mp4','video/mp4'),uri(OUT/'boards-vp8.webm','video/webm')]
    media['layout'] = r.LAYOUT
    html = (here/'studies.html').read_text().replace('FONT_SOURCE',uri(r.ROOT/'public/shared/fonts/Outfit.woff2','font/woff2'))
    html = html.replace('PRESENTATION_SOURCE',(here/'presentation.js').read_text())
    (r.OUTPUT/'hexstacker-scene-picker.html').write_text(html.replace('MEDIA_SOURCE', json.dumps(media)))


if __name__ == '__main__':
    OUT.mkdir(exist_ok=True)
    for task in sys.argv[1:] or ['boards','phones','mixes','bundle']:
        {'boards':boards,'phones':phones,'mixes':mixes,'bundle':bundle}[task]()
