// 1600 × 900 TV studies. The tile, personal mark and lettering are drawn
// once per scene so each SVG can also be inspected on its own.
const styles = [
  {name:'Click', bg:'#102630', well:'#0a1a23', grid:'#19313c', ink:'#fff7dd', sub:'#9cbaba', accent:'#ffca43',
   colors:['#ff6c54','#42dfbf','#ffca43','#ae99ff','#a5df63','#ff90bf','#64bbff','#ff994c'],
   idea:'Give each player a piece they can recognise across the room. A single side rail leaves more space for the stack.'},
  {name:'Cutouts', bg:'#fff3d8', well:'#fff9e9', grid:'#d4c6ae', ink:'#192348', sub:'#665e5e', accent:'#2349ce',
   colors:['#f34d2c','#009f88','#ffba13','#8561d5','#9fbe20','#ff78a8','#3972d6','#f88a2d'],
   idea:'A hand places the first tile. Paper shapes and a few ink marks frame the game, then the drawings get out of the way.'},
  {name:'Hi-Fi', bg:'#2a142b', well:'#1c0d20', grid:'#43223e', ink:'#ffe9bd', sub:'#d7aabd', accent:'#ff843c',
   colors:['#ff8138','#69d9d2','#ffcf59','#b6a1ff','#abdb68','#ff74a1','#7fb3ff','#f95845'],
   idea:'Give every player a record label. The sleeve stripes return on the scoreboards, and the winner gets a gold record.'}
];
const repeat = (n,fn) => Array.from({length:n},(_,i)=>fn(i)).join('');
const group = (x,y,content,k=1,angle=0) =>
  `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${k})">${content}</g>`;
const fade = (v,content) => `<g opacity="${v}">${content}</g>`;
const path = (d,fill,stroke='none',w=1) =>
  `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"/>`;
const line = (d,c,w=2) => path(d,'none',c,w);
const box = (x,y,w,h,c,r=0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`;
const dot = (x,y,r,c,stroke='none',w=1) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" stroke="${stroke}" stroke-width="${w}"/>`;
const soft = 'M-14 -42H14Q24 -42 30 -32L44 -9Q49 0 44 9L30 32Q24 42 14 42H-14Q-24 42 -30 32L-44 9Q-49 0 -44 -9L-30 -32Q-24 -42 -14 -42Z';
const hex = 'M-48 0L-24 -41.6H24L48 0L24 41.6H-24Z';
const paper = 'M-48 1L-24 -41L23 -42L48 -1L24 41L-23 42Z';
function stamp(n,c,w=8) {
  return [
    dot(0,0,19,'none',c,w+2),
    line('M-21 12L-7 -12M-5 12L9 -12M11 12L25 -12',c,w),
    path('M0 -23L24 17H-24Z',c,c,4),
    line('M-19 0H19M0 -19V19',c,w+4),
    line('M-23 0L0 -16L23 0M-23 17L0 1L23 17',c,w),
    dot(-11,-9,9,c)+dot(11,-9,9,c)+dot(0,11,9,c),
    path('M0 -24L23 0L0 24L-23 0Z',c),
    line('M-19 -8H19M-19 8H19',c,w+2)
  ][n];
}
function key(c) {
  return path(soft,c)+path(soft,'#07162d55')+
    group(0,-5,path(soft,c),.975)+
    path('M-42 -12L-29 -36Q-24 -45 -14 -45H14Q24 -45 29 -36L40 -17L29 -30Q23 -39 13 -39H-13Q-23 -39 -29 -30Z','#fff7')+
    line('M-26 30Q-21 36 -14 36H14Q21 36 26 30','#fff3',2);
}
function tileArt(i,n) {
  const t=styles[i],c=t.colors[n];
  if(i===0) return key(c);
  if(i===1) return path(paper,c)+path('M-46 2L-22 35L26 37L24 41L-23 42Z','#35151c28');
  return path(hex,c)+path('M-48 0L-24 34H24L48 0L24 41.6H-24Z','#270c2e55')+
    line('M-36 -9L-20 -36H20','#fff5',3);
}
function tokenArt(i,n) {
  const t=styles[i],c=t.colors[n];
  if(i===0) return key(c)+group(0,-4,stamp(n,t.bg),.86);
  if(i===1) return group(0,0,path(paper,t.ink,t.ink,6),1,-7)+
    group(-3,-5,path(paper,c,t.bg,3)+stamp(n,t.ink),1,-7);
  return dot(0,0,47,c)+dot(0,0,36,'none',t.bg,3)+stamp(n,t.bg,7);
}
// A rounded monoline wordmark for the soft keys.
function clickLogo(t) {
  const strokes=[
    [74,'M0 0V74M51 0V74M0 35H51'],
    [65,'M2 50H42C42 18 0 18 0 51Q0 77 25 76Q34 76 41 71'],
    [72,'M0 29L42 74M42 29L0 74'],
    [71,'M45 6C32 -4 1 -3 1 17C1 39 48 30 48 55C48 80 15 79 0 68'],
    [50,'M10 10V59Q10 77 29 74M0 30H29'],
    [68,'M45 29V74M45 52C45 19 0 19 0 52C0 84 45 84 45 52'],
    [60,'M38 31C20 20 0 32 0 51S20 83 38 71'],
    [63,'M0 0V74M39 28L1 56M18 45L41 74'],
    [65,'M2 50H42C42 18 0 18 0 51Q0 77 25 76Q34 76 41 71'],
    [30,'M0 28V74M0 52Q0 29 26 28']
  ];
  let x=-316;
  const word=strokes.map(([advance,d])=>{
    const letter=group(x,-74,line(d,t.ink,18));
    x+=advance;
    return letter;
  }).join('');
  return word+group(190,55,box(-208,-66,416,132,t.colors[0],60)+lettering(0,'PARTY',t.bg),.56,-6);
}
// Cutouts and Hi-Fi use individual paper letters and an offset print.
const caps = {
  H:'M0 0H21V29H39V0H60V80H39V49H21V80H0Z',
  E:'M0 0H56V18H21V31H50V48H21V62H56V80H0Z',
  X:'M0 0H23L32 23L42 0H63L44 39L64 80H40L31 55L21 80H-1L19 39Z',
  S:'M56 5L52 23Q36 16 26 18C17 19 18 26 28 29C53 36 60 41 60 56Q60 82 30 82Q14 82 0 76L5 57Q18 64 31 63C42 63 42 55 31 52Q0 45 0 25Q0 -2 31 -2Q46 -2 56 5Z',
  T:'M0 0H61V20H42V80H20V20H0Z',
  A:'M-2 80L16 0H47L65 80H42L40 66H22L20 80ZM25 49H37L31 17Z',
  C:'M58 6L53 25Q47 20 38 20Q23 20 23 40Q23 60 38 60Q47 60 54 55L59 74Q50 82 34 82Q0 82 0 40Q0 -2 34 -2Q50 -2 58 6Z',
  K:'M0 0H22V32L39 0H63L41 38L65 80H39L22 47V80H0Z',
  R:'M0 0H30Q60 0 60 27Q60 43 47 49L63 80H39L26 54H22V80H0ZM22 17V37H28Q38 37 38 27Q38 17 28 17Z',
  P:'M0 0H30Q60 0 60 28Q60 56 30 56H22V80H0ZM22 18V38H28Q38 38 38 28Q38 18 28 18Z',
  Y:'M0 0H24L33 29L43 0H66L44 50V80H22V50Z'
};
function lettering(i,word,color) {
  const gap=[70,67,66][i];
  return group(-((word.length-1)*gap+60)/2,-40,Array.from(word,(ch,j)=>{
    const uneven=i===1;
    const d=caps[ch], y=uneven?[0,5,-2,3,-4][j%5]:0;
    return group(j*gap,y,path(d,color,color,i===0?4:1),1,uneven?[-3,2,-2,3,-1][j%5]:0);
  }).join(''));
}
function logo(i) {
  const t=styles[i];
  if(i===0) return clickLogo(t);
  if(i===1) return group(-84,-96,lettering(i,'HEX',t.accent),1.42,-4)+
    group(0,21,lettering(i,'STACKER',t.ink),1,-4)+
    group(101,105,lettering(i,'PARTY',t.colors[0]),.65,-9);
  return '<g transform="skewX(-11)">'+
    ['#bf3755','#ff8039','#ffc753',t.ink].map((c,j)=>
      group(0,-6-7*j,lettering(i,'HEXSTACKER',c))).join('')+
    group(170,70,lettering(i,'PARTY',t.accent),.64)+'</g>';
}
function scene(i,screen,prefix='scene') {
  const t=styles[i], id=prefix+screen+i;
  const defs=repeat(8,n=>`<g id="${id}-t${n}">${tileArt(i,n)}</g><g id="${id}-m${n}">${tokenArt(i,n)}</g>`)+
    `<g id="${id}-logo">${logo(i)}</g>`;
  const use=(ref,x,y,k=1,a=0)=>group(x,y,`<use href="#${id}-${ref}"/>`,k,a);
  const label=(x,y,s,size,c=t.ink,align='middle',weight=750,spacing=0)=>
    `<text x="${x}" y="${y+size*.335}" font-family="Baloo, sans-serif" font-weight="${weight}" font-size="${size}" letter-spacing="${spacing}" fill="${c}" text-anchor="${align}">${s}</text>`;
  const tile=(n,x,y,d,a)=>use('t'+n,x,y,d/100,a);
  const mark=(n,x,y,d,a)=>use('m'+n,x,y,d/100,a);
  const brand=(x,y,w)=>use('logo',x,y,w/[640,470,655][i]);
  const ctx={t,i,label,tile,mark,brand};
  const art=data.games[screen]?game(ctx,data.games[screen]):({title,lobby,results,phones})[screen](ctx);
  return `<svg viewBox="0 0 1600 900" role="img" aria-label="${t.name} · ${screens[screen]}" stroke-linejoin="round" stroke-linecap="round" fill-rule="evenodd"><defs>${defs}</defs>${box(0,0,1600,900,t.bg)}${art}</svg>`;
}
