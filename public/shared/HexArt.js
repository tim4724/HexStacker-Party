'use strict';

// Static menu artwork stays vector at any display scale. The animated
// game board still blits its small, cached canvas stamps.
var pickerFillId = 0;
// Engine pieces rotate around an anchor, which may be off-centre.
// Frame the same tile geometry around its visual centre on menu surfaces.
function centeredPieceArt(cells, width, height) {
  const art = createHexArt(cells);
  const xs = cells.map(([q]) => 75*q);
  const ys = cells.map(([q,r]) => 50*Math.sqrt(3)*(r+q/2));
  const left = (Math.min(...xs)+Math.max(...xs)-width)/2;
  const top = (Math.min(...ys)+Math.max(...ys)-height)/2;
  art.setAttribute('viewBox', [left,top,width,height].join(' '));
  return art;
}

function createHexArt(cells) {
  const ns = 'http://www.w3.org/2000/svg';
  function element(tag, attributes) {
    const node = document.createElementNS(ns, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  const svg = element('svg', {
    viewBox: cells ? '-200 -200 400 400' : '-51 -44 102 88',
    'aria-hidden': 'true', focusable: 'false', fill: 'currentColor'
  });
  const outline = 'M-15 -41H15Q23 -41 27 -34L43 -7Q47 0 43 7L27 34Q23 41 15 41H-15Q-23 41 -27 34L-43 7Q-47 0 -43 -7L-27 -34Q-23 -41 -15 -41Z';
  for (const [q,r] of cells || [[0,0]]) {
    const tile = element('g', {transform: 'translate(' + 75*q + ' ' + 50*Math.sqrt(3)*(r+q/2) + ')'});
    tile.appendChild(element('path', {d: outline}));
    tile.appendChild(element('path', {d: outline, fill: '#081126', opacity: .28}));
    tile.appendChild(element('path', {d: outline, transform: 'translate(0 -3) scale(.93)'}));
    tile.appendChild(element('path', {
      d: 'M-39 -12L-25 -35Q-21 -41 -14 -41H14Q21 -41 25 -35L39 -12L25 -30Q20 -36 13 -36H-13Q-20 -36 -25 -30Z',
      fill: '#fff', opacity: .4
    }));
    if (!cells) tile.setAttribute('class', 'picker-bevel');
    svg.appendChild(tile);
  }
  if (!cells) {
    // Each swatch needs its own gradient reference when the rose is mounted.
    const id = 'pillow-dome-' + pickerFillId++;
    // The cushion path uses 47 SVG units per canvas tile radius.
    const gradient = element('radialGradient', {
      id, gradientUnits:'userSpaceOnUse', cx:0, cy:-4.7, fx:-12.22, fy:-18.8, r:47
    });
    for (const [offset,paint,opacity] of PILLOW_STOPS) {
      gradient.appendChild(element('stop', {offset, 'stop-color':paint, 'stop-opacity':opacity}));
    }
    const defs = element('defs', {});
    defs.appendChild(gradient);
    svg.appendChild(defs);

    const dome = element('g', {class:'picker-pillow'});
    const cushion = 'M0 -41C20 -41 26 -38 36 -20C46 -3 46 3 36 20C26 38 20 41 0 41C-20 41 -26 38 -36 20C-46 3 -46 -3 -36 -20C-26 -38 -20 -41 0 -41Z';
    dome.appendChild(element('path', {d:cushion}));
    dome.appendChild(element('path', {d:cushion, fill:'url(#'+id+')'}));
    dome.appendChild(element('path', {d:'M-26 -18Q-20 -30 -6 -30', fill:'none',
      stroke:'white', 'stroke-width':6, 'stroke-linecap':'round', opacity:.71}));
    dome.appendChild(element('circle', {cx:4, cy:-30, r:3.2, fill:'white', opacity:.84}));
    svg.appendChild(dome);

    const neon = element('g', {class:'picker-neon'});
    const tube = 'M-17 -33H17Q21 -33 23 -29L38 -4Q40 0 38 4L23 29Q21 33 17 33H-17Q-21 33 -23 29L-38 4Q-40 0 -38 -4L-23 -29Q-21 -33 -17 -33Z';
    neon.appendChild(element('path', {d:tube, fill:'#09091b'}));
    neon.appendChild(element('path', {d:tube, opacity:.21}));
    for (const [width,opacity] of [[23,.19],[17,.34],[11,1],[4,.9]]) {
      neon.appendChild(element('path', {d:tube, fill:'none', stroke:width===4?'white':'currentColor',
        'stroke-width':width, opacity}));
    }
    svg.appendChild(neon);
    svg.appendChild(element('path', {class:'picker-cross', d:'M-16 -16L16 16M-16 16L16 -16',
      stroke:'currentColor', 'stroke-width':7, 'stroke-linecap':'round'}));
  }
  return svg;
}
