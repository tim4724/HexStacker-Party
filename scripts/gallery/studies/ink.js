// Action comics. Reserve the heavy outlines and print textures for the margins.
const black='#101021', white='#fff8e4', yellow='#ffdf35', blue='#305ae3';
const palette=['#ff503d','#2ae2bc',yellow,'#b390ff','#9be845','#ff6fbe','#52beff','#ff9531'];
const inks={bg:black,well:'#0c0f22',grid:'#262c47',ink:white,sub:'#bfc3dc',colors:palette};
const screens={title:'Welcome',lobby:'Lobby','2p':'Two players','4p':'Four players','8p':'Eight players',phones:'Controllers',results:'Results'};
const artDefs='<pattern id="dots" width="14" height="14" patternUnits="userSpaceOnUse">'+dot(3,3,2.4,black)+dot(10,10,2.4,black)+'</pattern>'+
  repeat(8,n=>`<g id="flat${n}">${path(hex,palette[n],black,4)}${path('M-46 0L-23 32H23L46 0L23 40H-23Z','#13122e42')}</g>`);
function capLabel(x,y,s,size,c=white,align='middle',weight=900) {
  return group(x,y,`<text transform="skewX(-9) scale(.91 1)" y="${size*.355}" font-family="Helvetica Neue,Arial,sans-serif" font-weight="${weight}" font-size="${size}" letter-spacing="-0.6" fill="${c}" stroke="${c}" stroke-width="${size*.028}" text-anchor="${align}">${String(s).toUpperCase()}</text>`);
}
const ctxInk={i:2,t:inks,label:capLabel,tile:(n,x,y,d,a)=>group(x,y,`<use href="#flat${n}"/>`,d/100,a)};
function burst(x,y,rx,ry,c,edge=black,w=6) {
  return path('M'+repeat(32,j=>{
    const a=j*Math.PI/16, r=j%2?.67:(1+.11*Math.sin(37*j));
    return (j?'L':'')+(x+rx*r*Math.cos(a))+' '+(y+ry*r*Math.sin(a));
  })+'Z',c,edge,w);
}
function ribbon(x,y,w,h,fill,angle=0) {
  const a=w/2,b=h/2;
  const d=`M${-a+11} ${-b}H${a}L${a-11} ${b}H${-a}Z`;
  return group(x,y,group(3,6,path(d,black,black,5))+path(d,fill,black,5),1,angle);
}
function rays(x,y,c) {
  return group(x,y,repeat(28,j=>group(0,0,path('M-12 -1300L0 -'+(280+(j*97)%465)+'L'+(j%3===0?95:39)+' -1300Z',c),1,j*360/28)));
}
function backdrop(loud=false) {
  return box(0,0,1600,900,blue)+
    fade(loud?.4:.18,rays(800,408,'#80e7ff'))+
    fade(loud?.35:.18,box(0,0,1600,900,'url(#dots)'));
}
function wordInk(s,x,y,k,c,tilt) {
  let left=-(s.length*70-10)/2;
  const layer=(fill,edge,w)=>Array.from(s,(ch,j)=>
    group(left+j*70,-40+[3,-2,2,-1,1][j%5],path(caps[ch],fill,edge,w),1,[-3,1,3,-2][j%4])).join('');
  return group(x,y,'<g transform="skewX(-12)">'+group(2,9,layer(black,black,12))+layer(black,black,10)+layer(c,c,1)+'</g>',k,tilt);
}
function headline(x,y,k) {
  return group(x,y,wordInk('HEX',-48,-108,1.44,white,-6)+wordInk('STACKER',0,-2,1.06,yellow,-6)+
    wordInk('PARTY',90,72,.72,'#ff5e43',-9),k);
}
function bolt(x,y,k,a,c=yellow) {
  return group(x,y,path('M-14 -64H38L-2 -10L33 -17L-41 72L-19 9L-48 18Z',c,black,7),k,a);
}
function splash() {
  const blocks=(x,y,n,angle)=>group(x,y,piece(ctxInk,n,0,0,134),1,angle);
  return backdrop(true)+blocks(58,228,'V3',-33)+blocks(1449,693,'b',16)+blocks(1528,124,'d',-34)+
    blocks(85,775,'o',15)+burst(796,360,573,317,white)+burst(796,360,523,288,'#ff5842')+
    fade(.22,burst(796,360,516,286,'url(#dots)','none'))+
    bolt(365,536,1.38,29)+bolt(1147,131,1.23,206)+headline(798,378,1.82)+
    ribbon(800,719,406,89,yellow,-2)+group(800,719,capLabel(0,0,'Start new game',37,black),1,-2)+
    capLabel(800,824,'Watch trailer',24);
}
const inkSkin={
  ctx:ctxInk, label:capLabel, accent:yellow, slot:'#303451',
  panel:(x,y,w,h)=>ribbon(x,y,w,h,black),
  header(p,headY,w,small,name) {
    const c=palette[p.id];
    return ribbon(0,headY,w+10,small?54:63,c,-2)+
    group(0,headY,capLabel(small?0:-w/2+25,0,name,small?29:40,black,small?'middle':'start')+
      (small?'':capLabel(w/2-24,0,'Lv '+p.level,24,black,'end')),1,-2);
  },
  plate(w,bottom) {
    return box(-w/2+6,150,w,bottom-127,black)+box(-w/2,147,w,bottom-131,'#1c2038')+
    box(-w/2,147,w,3,black);
  },
  clock(clock) {
    return backdrop()+fade(.29,box(0,0,1600,900,'#0e1648'))+box(0,0,1600,61,black)+ribbon(800,34,175,60,white)+capLabel(800,34,clock,38,black)+
    dot(43,31,6,palette[1])+capLabel(62,31,'Frankfurt',18,white,'start')+
    line('M1426 23V38H1434L1445 46V15L1434 23ZM1452 23Q1462 31 1452 39M1486 26V17H1495M1504 17H1513V26M1513 35V44H1504M1495 44H1486V35M1550 19V42M1561 19V42',white,4);
  }
};
function nextInk(skin,p,small=false,vertical=false) {
  const {ctx,label,accent}=skin;
  const items=p.nextPieces.map((type,j)=>{
    const x=vertical?0:(small?[-54,7,60]:skin.queueX ?? [-33,56,131])[j];
    const y=vertical?[73,179,269][j]:0;
    const d=(vertical?[37,29,25]:small?[20,16,15]:[29,23,20])[j];
    return fade([1,.85,.67][j],piece(ctx,type,x,y,d));
  }).join('');
  const head=vertical?label(0,0,'Next',28,accent):
    small?label(0,-39,'Next',19,accent):label(skin.nextLabelX ?? -120,0,'Next',24,accent);
  const marker=skin.nextFocus?skin.nextFocus(small,vertical):vertical?path('M-49 57L-66 73L-49 89Z',accent):
    group(small?-54:-33,small?25:32,path('M-11 -5H11L0 5Z',accent));
  return (vertical&&skin.verticalPanel!==false?skin.panel(0,141,148,355):'')+head+marker+'<g class="queued">'+items+'</g>';
}
function holdInk(skin,p,x,y,k) {
  const {ctx,label,accent}=skin;
  return group(x,y,skin.panel(0,0,177,70)+
    label(-44,0,'Hold',23,accent)+box(-6,-26,76,52,skin.slot,skin.slotRadius ?? 3)+
    '<g class="stored">'+(p.holdPiece?piece(ctx,p.holdPiece,32,0,25):label(32,0,'Empty',15,ctx.t.sub))+'</g>',k);
}
function inkLane(skin,p,count) {
  const {ctx,label}=skin;
  const small=count===8, pair=count===2;
  const x=800+(p.id-(count-1)/2)*(small?191:pair?780:385);
  const d=small?23:pair?46:38;
  const top=small?263:pair?184:232, bottom=top+15.5*d*pitch;
  const w=small?176:pair?351:319;
  const name=data.roster[p.id].name;
  const headY=small?128:121;
  const header=skin.header(p,headY,w,small,name);
  const plate=skin.plate(w,bottom,p);
  const board=(skin.field || field)(ctx,p,0,top,d);
  const scores=small?label(0,647,'Lv '+p.level,22)+label(0,687,p.lines+' lines',22):
    group(pair?263:94,pair?746:811,label(0,0,p.lines+' lines',pair?33:27));
  const hud=p.alive?group(pair?266:0,pair?209:small?(skin.queueY ?? 219):193,nextInk(skin,p,small,pair))+
    holdInk(skin,p,pair?-281:small?0:-75,pair?744:small?771:812,pair?1.04:small?.89:1):'';
  return group(x,0,`<g id="lane${p.id}">${plate+board+header+hud+scores}</g>`);
}
function matchInk(s,step,skin=inkSkin) {
  const n=s.players.length, sec=Math.floor(s.elapsed/1000);
  const clock=[Math.floor(sec/60),sec%60].map(j=>String(j).padStart(2,'0')).join(':');
  return skin.clock(clock)+
    s.players.map((p,j)=>(skin.lane || inkLane)(skin,step&&j<2?{...p,...data.demo[j][step-1]}:p,n)).join('');
}
function lineUp(final) {
  const champ=data.results[0];
  const art=final?
    burst(411,359,368,294,white)+burst(411,359,326,249,yellow)+bolt(217,187,1.08,-7)+
    group(405,353,capLabel(0,-38,champ.playerName,115,black)+capLabel(0,66,'Wins!',110,black),1,-7):
    headline(405,193,.87)+ribbon(400,355,322,54,yellow,-3)+capLabel(400,355,'Scan to join',29,black)+
    qrCode(263,454,364)+capLabel(400,816,'hexstacker.com',25);
  const rows=data.roster.slice(0,4).map((p,j)=>{
    const score=data.results[j], c=palette[j];
    return group(1147,209+121*j,ribbon(0,0,660,98,c)+
      (final?capLabel(-266,0,score.rank,46,black):bolt(-262,0,.49,9,white))+
      capLabel(-197,0,p.name,51,black,'start')+
      (final?capLabel(162,0,score.lines+' lines',26,black,'end'):'')+
      capLabel(282,0,'Lv '+(final?score.level:p.level),26,black,'end'),1,-2);
  }).join('');
  return backdrop(true)+art+rows+
    ribbon(1140,744,445,82,yellow,-2)+capLabel(1140,744,final?'Play again':'Start with 4 players',35,black)+
    (final?capLabel(1140,836,'New game',23):'');
}
function padsInk() {
  const icons=[line('M-17 0H17M-9 -8L-17 0L-9 8M9 -8L17 0L9 8',white,4),
    dot(0,0,6,white)+dot(0,0,14,'none',white,3),
    line('M0 -15V15M-9 6L0 15L9 6',white,4),line('M0 15V-15M-9 -6L0 -15L9 -6',white,4)];
  return backdrop()+repeat(3,j=>{
    const c=palette[j];
    return group(347+453*j,64,box(-191,-9,382,790,black,50)+box(-180,2,360,768,'#1c2038',42)+
      box(-44,13,88,23,black,15)+ribbon(0,106,327,76,c,-3)+
      capLabel(-128,110,data.roster[j].name,44,black,'start')+line('M111 83V110M124 83V110',black,7)+
      icons.map((icon,n)=>group(-123+n*82,210,icon+capLabel(0,44,['Swipe','Tap','Flick','Flick'][n],19,c)+
        capLabel(0,68,['Move','Rotate','Drop','Hold'][n],14))).join('')+
      box(-163,320,326,399,c,15)+fade(.56,box(-163,320,326,399,'url(#dots)',15))+
      burst(0,518,131,117,white,black,5)+bolt(0,516,1.18,5,c)+box(-50,744,100,6,white,4));
  });
}
function inkScene(key,step) {
  const s=data.games[key];
  const body=s?matchInk(s,step):key==='title'?splash():key==='phones'?padsInk():lineUp(key==='results');
  return `<svg viewBox="0 0 1600 900" role="img" aria-label="Ink · ${screens[key]}" stroke-linejoin="round" stroke-linecap="round" fill-rule="evenodd"><defs>${artDefs}</defs>${body}</svg>`;
}
