const screens={'2p':'Two players','4p':'Four players','8p':'Eight players',phones:'Controllers',lobby:'Lobby',results:'Results'};
const toy={...styles[0],name:'Pocket',bg:'#1a1b37',well:'#0f1128',grid:'#222442',
  ink:'#fff6df',sub:'#c1c4e3',colors:['#ff745c','#45dfc2','#ffce46','#b39aff','#b5e56b','#ff90c3','#62caff','#ffa15a']};
const deep='#221935';
function sticker(n) {
  const c=toy.colors[n],milk=toy.ink;
  // Silhouettes for cat, frog, chick, rabbit, bear, pig, owl and dog.
  const shapes=[
    'M-44 4L-41 -38Q-40 -46 -32 -41L-12 -27Q0 -30 12 -27L32 -41Q40 -46 41 -38L44 4Q45 36 0 36Q-45 36 -44 4Z',
    'M-43 0Q-48 -40 -23 -40Q-11 -40 -5 -29H5Q11 -40 23 -40Q48 -40 43 0Q55 39 0 39Q-55 39 -43 0Z',
    'M-44 5Q-44 -29 -10 -32L-14 -43Q-16 -48 -9 -46L0 -39L6 -46Q13 -49 12 -40L9 -32Q44 -29 44 5Q44 38 0 38Q-44 38 -44 5Z',
    'M-26 -21C-52 -68 -14 -75 -6 -23H6C14 -75 52 -68 26 -21C54 -1 46 39 0 39C-46 39 -54 -1 -26 -21Z',
    'M-42 -8C-65 -32 -35 -57 -17 -33Q0 -38 17 -33C35 -57 65 -32 42 -8Q54 37 0 37Q-54 37 -42 -8Z',
    'M-38 -8Q-61 -38 -25 -36L-16 -28Q0 -33 16 -28L25 -36Q61 -38 38 -8Q55 37 0 37Q-55 37 -38 -8Z',
    'M-42 -38L-17 -30Q0 -36 17 -30L42 -38L41 6Q36 41 0 41Q-36 41 -41 6Z',
    'M-37 16Q-60 14 -48 -15Q-40 -40 -15 -31Q0 -35 15 -31Q40 -40 48 -15Q60 14 37 16Q30 38 0 38Q-30 38 -37 16Z'
  ];
  const head=shapes[n];
  const eye=(x,y)=>dot(x,y,4.7,deep);
  const nose=path('M-6 7Q0 3 6 7L0 13Z',deep,deep,2);
  const pair=fn=>[-1,1].map(fn).join('');
  const details=[
    pair(s=>line('M'+s*36+' 8l'+s*9+' -2M'+s*36+' 15l'+s*9+' 2',deep,3))+
      nose+line('M-10 14Q-5 20 0 13Q5 20 10 14',deep,3),
    pair(s=>dot(s*23,-19,13,milk)+eye(s*23,-18))+line('M-16 8Q0 24 16 8',deep,4),
    path('M-12 8L0 1L12 8L0 17Z','#ff6d36',deep,3),
    line('M-20 -34L-25 -45M20 -34L25 -45','#ffb9cf',6)+nose+line('M0 11V17',deep,3),
    dot(0,12,15,milk)+nose,
    box(-18,3,36,23,'#ee5d92',12)+dot(-7,14,3,deep)+dot(7,14,3,deep),
    pair(s=>dot(s*16,-4,15,milk)+eye(s*16,-4))+path('M-7 9H7L0 18Z','#ffbc32',deep,2),
    line('M-31 -26Q-29 -14 -38 14M31 -26Q29 -14 38 14',deep,4)+dot(0,10,7,deep)+line('M-9 18Q0 25 9 18',deep,3)
  ];
  return group(0,4,path(head,deep,deep,13))+path(head,c,milk,12)+path(head,c,deep,4)+
    (n===1||n===6?'':pair(s=>eye(s*17,-3)))+details[n];
}
function plastic(c) {
  return path(soft,c)+path(soft,'#20093f66')+group(0,-6,path(soft,c),.96)+
    path('M-41 -12L-28 -35Q-24 -46 -11 -46H12Q25 -46 30 -34L40 -16Q29 -37 12 -37H-11Q-29 -36 -41 -12Z','#fff6')+
    line('M-28 -22Q-24 -32 -15 -32','#fffc',5)+dot(-7,-32,2.4,'#fffa');
}
function pocket(ctx,p,x,y,k=1) {
  const {label,t}=ctx,c=t.colors[p.id];
  const cloth='M-86 -41Q-75 -46 -59 -43L74 -43Q87 -45 87 -32L83 27Q81 39 68 41L-4 49L-72 41Q-83 39 -83 26Z';
  const rim='M-79 -35L79 -35L76 25Q75 33 65 34L-4 42L-68 34Q-76 33 -76 24Z';
  const held=p.holdPiece?piece(ctx,p.holdPiece,31,-1,27):
    label(31,0,'Empty',20,'#a8adc9');
  const body=group(0,5,path(cloth,'#0e1028'))+path(cloth,'#38395c')+
    '<g stroke-dasharray="5 6">'+line(rim,c,2.4)+'</g>'+
    label(-46,-1,'Hold',25,t.ink)+box(-8,-27,78,54,t.well,15)+held;
  return group(x,y,'<g class="stored">'+body+'</g>',k);
}
function queue(ctx,p,x,y,k=1) {
  const {label,t}=ctx;
  const items=p.nextPieces.map((type,j)=>{
    const preview=piece(ctx,type,[-36,58,136][j],0,[29,21,19][j]);
    return fade([1,.83,.66][j],preview);
  }).join('');
  return group(x,y,label(-129,0,'Next',28)+
    box(-83,-32,94,64,'#3b3d64',19)+
    path('M-46 29H-26L-36 42Z','#3b3d64')+
    '<g class="queued">'+items+'</g>'+
    line('M23 -5L18 0L23 5M101 -5L96 0L101 5','#8085ab',3),k);
}
function compactQueue(ctx,p) {
  return ctx.label(0,225,'Next',21,ctx.t.sub)+
    box(-83,243,62,43,'#3b3d64',12)+
    '<g class="queued">'+p.nextPieces.map((type,j)=>
      fade([1,.83,.66][j],piece(ctx,type,[-52,7,60][j],264,[20,16,15][j]))).join('')+'</g>';
}
function tallQueue(ctx,p) {
  return ctx.label(0,0,'Next',29)+box(-60,30,120,88,'#3b3d64',22)+
    path('M-58 64L-71 74L-58 84Z','#3b3d64')+
    line('M-7 139L0 133L7 139M-7 232L0 226L7 232','#8085ab',4)+
    '<g class="queued">'+p.nextPieces.map((type,j)=>
      fade([1,.83,.66][j],piece(ctx,type,0,[74,182,274][j],[39,30,27][j]))).join('')+'</g>';
}
function playArea(ctx,p,count) {
  const {t,mark,label}=ctx,c=t.colors[p.id];
  const small=count===8, duel=count===2;
  const x=800+(p.id-(count-1)/2)*(small?191:duel?772:385);
  const d=small?24:duel?46:37;
  const top=small?309:duel?179:245;
  const name=label(0,0,data.roster[p.id].name,small?30:41,c,'start',800,-1);
  const head=small?mark(p.id,0,124,80,-6)+label(0,187,data.roster[p.id].name,31,c):
    mark(p.id,-123,114,80,-7)+group(-64,114,name)+label(153,115,'Lv '+p.level,26,t.sub,'end');
  const board=field(ctx,p,0,top,d);
  if(!p.alive) return group(x,0,head+board+label(0,706,p.lines+' lines',26));
  const stats=small?label(0,692,'Lv '+p.level+'  ·  '+p.lines+' lines',22,t.sub):
    label(149,793,p.lines+' lines',31,t.ink,'end')+
    repeat(10,j=>box(32+j*12,820,9,10,j<p.lines%10?c:'#404060',3));
  const content=duel?
    head+board+group(261,210,tallQueue(ctx,p))+pocket(ctx,p,-271,717,1.04)+
      label(261,730,p.lines+' lines',38):
    head+(small?compactQueue(ctx,p):queue(ctx,p,0,185,.95))+board+
      pocket(ctx,p,small?0:-72,small?791:808,small?.94:1)+stats;
  return group(x,0,'<g id="lane'+p.id+'">'+content+'</g>');
}
function toyScene(key,art,step) {
  const t=toy, s=data.games[key];
  const defs=repeat(8,n=>`<g id="cap${n}">${plastic(t.colors[n])}</g><g id="badge${n}">${art==='stickers'?sticker(n):keycap(n)}</g>`);
  function keycap(n) { return plastic(t.colors[n])+group(0,-6,stamp(n,t.bg),.85); }
  const use=(id,x,y,d,a)=>group(x,y,`<use href="#${id}"/>`,d/100,a);
  const label=(x,y,s,size,c=t.ink,align='middle',weight=750,spacing=0)=>
    `<text x="${x}" y="${y+size*.335}" font-family="Baloo, sans-serif" font-weight="${weight}" font-size="${size}" letter-spacing="${spacing}" fill="${c}" text-anchor="${align}">${s}</text>`;
  const ctx={t,i:0,label,tile:(n,x,y,d,a)=>use('cap'+n,x,y,d,a),
    mark:(n,x,y,d,a)=>use('badge'+n,x,y,d,a),brand:(x,y,w)=>group(x,y,clickLogo(t),w/640)};
  let body;
  if(s) {
    const sec=Math.floor(s.elapsed/1000);
    const clock=[Math.floor(sec/60),sec%60].map(n=>String(n).padStart(2,'0')).join(':');
    body=dot(52,42,6,t.colors[1])+label(70,42,'Frankfurt',21,t.sub,'start',600)+label(800,42,clock,41)+
      line('M1426 35V50H1434L1445 58V27L1434 35ZM1452 35Q1462 43 1452 51M1486 38V29H1495M1504 29H1513V38M1513 47V56H1504M1495 56H1486V47M1550 31V54M1561 31V54',t.ink,4)+
      s.players.map((p,j)=>{
        const sample=step&&j<2?{...p,...data.demo[j][step-1]}:p;
        return playArea(ctx,sample,s.players.length);
      }).join('');
  } else body=({phones,lobby,results})[key](ctx);
  return `<svg viewBox="0 0 1600 900" role="img" aria-label="Pocket · ${screens[key]}" stroke-linejoin="round" stroke-linecap="round" fill-rule="evenodd"><defs>${defs}</defs>${box(0,0,1600,900,t.bg)}${body}</svg>`;
}
