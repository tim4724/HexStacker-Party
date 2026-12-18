// Alternate art for the Ink layout. Each style draws within the same HUD bounds.
const looks={
  pool:{name:'Poolside',i:0,bg:'#53dce2',ink:'#073c68',panel:'#f3ffff',well:'#006699',grid:'#117da8',
    sub:'#245c7a',button:'#ffde44',colors:['#ff694f','#40ecd1','#ffde44','#bda2ff','#aff354','#ff8ccb','#6fcaff','#ffab42']},
  pin:{name:'Pinball',i:2,bg:'#190f24',ink:'#fff1cd',panel:'#36172d',well:'#100d20',grid:'#3d2c49',
    sub:'#ebc1c8',button:'#ffc251',colors:['#ff5566','#29dfd4','#ffcb42','#a988ff','#8cdf50','#ff7cc3','#42a9ff','#ff8637']},
  metro:{name:'Metro',i:1,bg:'#efece2',ink:'#171d22',panel:'#fffdf8',well:'#fffdf8',grid:'#b2b1ab',
    sub:'#4e5057',button:'#161d22',colors:['#eb492a','#009d89','#ffb900','#7557d4','#87bb13','#ea5295','#1577db','#f48117']}
};
const medal='#ffbf4a', wine='#210d21';
function poolFloat(x,y,k,a) {
  return group(x,y,dot(0,13,105,'none','#00639255',62)+dot(0,0,105,'none','#fffcea',60)+
    repeat(4,n=>group(0,0,path('M-34 -131A135 135 0 0 1 34 -131L19 -73A75 75 0 0 0 -19 -73Z','#ff593e'),1,n*90))+
    line('M-113 -10A114 114 0 0 1 -21 -111','#fff9',8)+
    line('M-13 126A127 127 0 0 0 127 -8','#00639222',13),k,a);
}
function poolBall(x,y,k) {
  return group(x,y,dot(4,16,101,'#00639255')+dot(0,0,100,'#ffffe9')+
    path('M-49 -50Q9 -12 96 -28A100 100 0 0 1 84 54Q19 81 -49 -50','#ff533d')+
    path('M-49 -50Q-12 33 -41 91A100 100 0 0 1 -90 44Q-59 30 -49 -50','#ffc721')+
    path('M-49 -50Q-36 -85 6 -100A100 100 0 0 1 72 -69Q-6 -86 -49 -50','#207bce')+
    dot(-49,-50,17,'#ffffe9')+path('M-85 52Q40 137 95 -29A100 100 0 0 1 -85 52','#19476222'),k);
}
function star4(x,y,r,c) {
  return group(x,y,path('M0 -46Q4 -4 33 0Q4 4 0 46Q-4 4 -33 0Q-4 -4 0 -46Z',c),r/46);
}
function bumper(x,y,k,c) {
  return group(x,y,dot(0,9,83,wine,medal,5)+dot(0,0,73,c,'#fff6da',5)+dot(0,0,57,wine,medal,5)+
    repeat(12,n=>group(0,0,dot(0,-46,3.8,white),1,n*30))+star4(0,0,36,c),k);
}
function rails(k=1) {
  return repeat(2,j=>group(j?1600:0,j?900:0,
    repeat(3,n=>group(0,43*n,line('M-50 67H170L294 191V345L62 577V965',looks.metro.colors[[0,3,1][n]],23)+
      dot(133,67,14,'#fffdf8','#161d22',7)+dot(294,282,14,'#fffdf8','#161d22',7))),k,j*180));
}
function scenery(t,loud=false) {
  const bg=box(0,0,1600,900,t.bg);
  if(t.i===0) return bg+box(0,0,1600,900,'url(#waves)')+(loud?
    poolFloat(62,125,1.41,21)+poolFloat(1472,772,1.68,-17)+poolBall(1463,149,1.13)+poolBall(169,773,1.37):'');
  if(t.i===1) return bg+(loud?rails(.86):box(0,0,1600,900,'url(#papergrid)'));
  const sides=repeat(2,j=>group(j?1600:0,j?900:0,
    repeat(4,n=>group(0,24*n,line('M-30 70H176L310 204V262L68 504V922',[medal,'#e44457','#ad2c54','#6f204b'][n],14)))+
    bumper(146,236,1.03,'#f84366')+bumper(135,701,.8,'#2fdccc')+bumper(227,554,.58,medal),1,j*180));
  return bg+repeat(loud?73:34,j=>fade(j%3?.45:.74,star4((j*373+75)%1600,(j*239+64)%900,j%4?5:13,medal)))+
    (loud?sides:'');
}
function surface(t,n) {
  const c=t.colors[n];
  if(t.i===1) return path(hex,c);
  if(t.i===2) return path(hex,c)+path('M-48 0L-24 -41H24L48 0L31 0L16 -26H-16L-31 0Z','#fff6')+
    path('M-48 0L-24 41H24L48 0L31 0L16 26H-16L-31 0Z','#1b032c66')+
    path('M-24 -41L-16 -26H16L24 -41Z','#fff9')+group(0,0,line(hex,'#41113455',3),.65);
  return path(soft,c,'#06629388',3)+group(0,5,path(soft,'#00426544'),.88)+group(0,-5,path(soft,c),.94)+
    path('M-40 -8L-26 -34Q-24 -42 -10 -42H12Q25 -42 29 -31L37 -17Q21 3 -8 2Q-34 2 -40 -8','#fff4')+
    line('M-30 -18Q-22 -35 -12 -34','#ffffef',7)+dot(-2,-34,3,'#ffffef');
}
function skinFor(t) {
  const pool=t.i===0, metro=t.i===1, pin=t.i===2;
  const titleColor=pin?medal:t.ink;
  const label=(x,y,s,size,c=t.ink,anchor='middle')=>{
    const v=pin?String(s).toUpperCase():s;
    const font=pool?'Baloo, sans-serif':pin?'Georgia, Times New Roman, serif':'Helvetica Neue, Arial, sans-serif';
    return `<text x="${x}" y="${y+size*.34}" text-anchor="${anchor}" font-family="${font}" font-weight="${pool?800:700}" letter-spacing="${metro?-size*.042:0}" font-size="${size}" fill="${c}">${v}</text>`;
  };
  const ctx={t,i:t.i,label:(x,y,s,size,...args)=>label(x,y,s,size,...(pool&&s==='Out'?[white]:args)),tile:(n,x,y,d,a)=>group(x,y,`<use href="#chip${n}"/>`,d/100,a)};
  function panel(x,y,w,h) {
    if(pool) return group(x,y,box(-w/2,-h/2+6,w,h,'#1499bd',18)+box(-w/2,-h/2,w,h,t.panel,18));
    if(pin) return group(x,y,box(-w/2,-h/2,w,h,medal,12)+box(-w/2+2,-h/2+2,w-4,h-4,t.panel,10));
    return group(x,y,box(-w/2,-h/2,w,h,t.panel)+box(-w/2,-h/2,w,4,t.ink));
  }
  function header(p,y,w,small,name) {
    const c=t.colors[p.id],h=small?52:64,a=w/2;
    const body=pool?box(-a,-h/2,w,h,c,22)+box(-a+24,-h/2+5,w-48,4,'#fff7',2):
      metro?box(-a,-h/2,w,h,t.ink)+dot(-a+28,0,16,c):
      box(-a,-h/2,w,h,medal,12)+box(-a+3,-h/2+3,w-6,h-6,wine,10)+
      repeat(2,j=>group(j?1-a:a-1,0,dot(0,0,6,white,medal,3)));
    const fg=metro?t.panel:pin?c:t.ink;
    const nx=metro?-a+53:small?0:-a+20;
    return group(0,y,body+label(nx,0,name,small?26:pin?35:41,fg,small&&!metro?'middle':'start')+
      (small?'':label(a-19,1,'Lv '+p.level,24,metro?white:t.ink,'end')));
  }
  function plate(w,bottom,p) {
    const h=bottom-101;
    return panel(0,120+h/2,w,h)+(metro?box(-w/2,152,w,6,t.colors[p.id]):'');
  }
  function clock(time) {
    return scenery(t)+box(0,0,1600,63,t.panel)+label(800,32,time,38,titleColor)+
      dot(40,31,6,t.colors[1])+label(59,31,'Frankfurt',19,t.ink,'start')+
      line('M1426 23V38H1434L1445 46V15L1434 23ZM1452 23Q1462 31 1452 39M1486 26V17H1495M1504 17H1513V26M1513 35V44H1504M1495 44H1486V35M1550 19V42M1561 19V42',t.ink,4);
  }
  return {ctx,label,panel,header,plate,clock,accent:titleColor,slot:pool?'#c5eff5':metro?'#ebe8dd':'#180e23'};
}
function station(x,y,k,c) {
  return group(x,y,line('M-65 0H65',c,15)+dot(0,0,20,'#fffdf8',looks.metro.ink,8),k);
}
function motif(t,n,x,y,k) {
  if(t.i===0) return poolFloat(x,y,k*.4,19);
  if(t.i===2) return bumper(x,y,k*.65,t.colors[n]);
  return station(x,y,k,t.colors[n]);
}
function logotype(s,x,y,k) {
  const {ctx:{t},label}=s;
  if(t.i===1) return group(x,y,
    group(0,-95,repeat(3,j=>station(120*j-120,0,1.05,t.colors[j])))+
    label(0,23,'HexStacker',125,t.ink)+label(0,126,'Party',89,t.ink),k);
  if(t.i===2) return group(x,y,
    repeat(2,j=>group(0,j?133:-133,repeat(19,n=>dot(n*32-288,0,6,'#fff5b9',medal,2))))+
    group(0,-23,lettering(2,'HEXSTACKER','#b52b4f'),.89)+
    group(0,-31,lettering(2,'HEXSTACKER','url(#brass)'),.89)+
    label(0,60,'Party',66,t.ink)+
    star4(-190,60,26,medal)+star4(190,60,26,medal),k);
  return group(x,y,group(3,12,clickLogo({...t,ink:'#1283ab',bg:'#1283ab'}))+
    clickLogo({...t,ink:'#fffdf1',bg:white}),k,-7);
}
function startBar(s,x,y,msg) {
  const {ctx:{t},label}=s, r=[49,0,12][t.i];
  return group(x,y,(t.i===0?box(-234,-35,468,94,'#1685a3',r):'')+
    box(-234,-47,468,94,t.button,r)+label(0,0,msg,t.i===2?29:38,t.i===1?t.panel:t.i===2?wine:t.ink));
}
function intro(s) {
  const {ctx:{t},label}=s;
  const title=t.i===0?
    group(800,359,line('M-223 190Q-178 157 -133 190T-43 190T47 190T137 190T227 190','#fff9',12)+
      star4(-421,-176,37,white)+star4(394,91,36,white))+logotype(s,800,361,1.63):
    logotype(s,800,350,t.i===1?1.52:1.48);
  return scenery(t,true)+title+startBar(s,800,719,'Start new game')+label(800,824,'Watch trailer',25);
}
function routeCup(x,y) {
  return group(x,y,repeat(2,j=>'<g transform="scale('+(j?-1:1)+' 1)">'+line('M-108 -103H-202V-24L-105 73H-30',looks.metro.colors[1],25)+'</g>')+
    line('M-118 -147H118V6L0 124L-118 6Z',looks.metro.colors[0],26)+
    line('M0 124V191M-93 191H93',looks.metro.colors[3],26)+
    [[-118,-103],[118,-103],[0,124],[0,191]].map(([a,b])=>dot(a,b,18,'#fffdf8',looks.metro.ink,8)).join('')+
    sNumber());
}
function sNumber() {
  return path('M-40 -64L-1 -88H22V19H-13V-48L-40 -33Z',looks.metro.ink);
}
function standings(s,final) {
  const {ctx:{t},label,panel}=s;
  const win=data.results[0];
  const art=final?
    (t.i===1?routeCup(396,298):motif(t,0,396,298,3.54))+label(396,596,win.playerName+' wins!',t.i===2?84:100):
    logotype(s,400,177,t.i===0?.85:.74)+label(400,357,'Scan to join',31)+
      qrCode(263,454,364)+label(400,816,'hexstacker.com',25);
  const rows=data.roster.slice(0,4).map((p,j)=>{
    const score=data.results[j], c=t.colors[j];
    return group(1147,209+121*j,panel(0,0,660,98)+
      (final?dot(-268,0,33,c)+label(-268,0,score.rank,33,black):motif(t,j,-264,0,.58))+
      label(-196,0,p.name,t.i===2?40:48,t.i===2?c:t.ink,'start')+
      (final?label(143,0,score.lines+' lines',26,t.ink,'end'):'')+
      label(293,0,'Lv '+(final?score.level:p.level),26,t.ink,'end'));
  }).join('');
  return scenery(t)+art+rows+startBar(s,1140,744,final?'Play again':'Start with 4 players')+
    (final?label(1140,836,'New game',23):'');
}
function controllers(s) {
  const {ctx:{t},label,header}=s;
  const icons=[line('M-17 0H17M-9 -8L-17 0L-9 8M9 -8L17 0L9 8',t.ink,4),
    dot(0,0,6,t.ink)+dot(0,0,14,'none',t.ink,3),
    line('M0 -15V15M-9 6L0 15L9 6',t.ink,4),line('M0 15V-15M-9 -6L0 -15L9 -6',t.ink,4)];
  return scenery(t)+repeat(3,j=>{
    const c=t.colors[j], p=data.roster[j];
    const pad=t.i===0?box(-163,320,326,399,c,18)+box(-163,320,326,399,'url(#waves)',18)+poolBall(0,519,.84):
      t.i===1?box(-163,320,326,399,t.bg)+line('M-136 372H-65L65 502V669',c,27)+
        [0,1,2].map(n=>dot([-65,65,65][n],[372,502,669][n],18,t.panel,t.ink,8)).join(''):
      box(-163,320,326,399,t.bg,17)+bumper(0,518,1.31,c)+star4(-92,391,23,white)+star4(105,666,21,medal);
    return group(347+453*j,64,box(-191,-9,382,790,black,50)+box(-180,2,360,768,t.panel,42)+
      box(-44,13,88,23,black,15)+header(p,106,323,true,p.name)+
      line('M111 93V117M124 93V117',t.i===1?white:t.ink,6)+
      icons.map((icon,n)=>group(-123+n*82,210,icon+label(0,44,['Swipe','Tap','Flick','Flick'][n],18)+
        label(0,68,['Move','Rotate','Drop','Hold'][n],15))).join('')+
      pad+box(-50,744,100,6,t.ink,4));
  });
}
function styleScene(style,key,step) {
  const t=looks[style],s=skinFor(t);
  const defs='<linearGradient id="brass" x2="0" y2="1"><stop stop-color="#fff5c7"/><stop offset=".48" stop-color="#ffc049"/><stop offset=".49" stop-color="#f29125"/><stop offset="1" stop-color="#ffda59"/></linearGradient>'+
    '<pattern id="waves" width="172" height="130" patternUnits="userSpaceOnUse">'+
    line('M-10 42Q28 21 51 39T110 38M107 111Q129 94 160 109T204 104','#ffffff32',5)+dot(121,33,3,'#ffffff55')+'</pattern>'+
    '<pattern id="papergrid" width="40" height="40" patternUnits="userSpaceOnUse">'+line('M0 40V0H40','#2423161a',2)+'</pattern>'+
    repeat(8,n=>`<g id="chip${n}">${surface(t,n)}</g>`);
  const body=data.games[key]?matchInk(data.games[key],step,s):
    key==='title'?intro(s):key==='phones'?controllers(s):standings(s,key==='results');
  return `<svg viewBox="0 0 1600 900" role="img" aria-label="${t.name} · ${screens[key]}" stroke-linejoin="round" stroke-linecap="round" fill-rule="evenodd"><defs>${defs}</defs>${body}</svg>`;
}
