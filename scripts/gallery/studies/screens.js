function stripes(x,y,w,h) {
  return ['#c03754','#ff6738','#ffad35','#ffdb71'].map((c,j)=>box(x,y+j*h,w,h,c)).join('');
}
function action(ctx,x,y,w,s,primary=true) {
  const {t,i,label}=ctx;
  if(!primary) return label(x,y,s,31,t.ink);
  const a=w/2;
  if(i===0) return group(x,y,box(-a,-36,w,88,'#ae6320',42)+
    box(-a,-44,w,88,t.accent,42)+line(`M${-a+50} -39H${a-50}`,'#ffec92',4)+label(0,0,s,36,t.bg));
  if(i===1) return group(x,y,path(`M${-a} -46L${a} -41L${a-4} 44L${-a+6} 46Z`,t.accent)+
    label(0,0,s,35,t.bg),1,-1.7);
  return group(x,y,box(-a,-44,w,88,t.accent,44)+label(0,0,s,36,t.bg));
}
function stack({tile},x,y,k,mirror=false) {
  const columns=[[3,3,1,1,0],[3,1,1,2],[5,5,2],[5,4],[4]];
  return group(x,y,columns.map((col,j)=>col.map((n,r)=>
    tile(n,(mirror?-1:1)*j*150,-r*173.2-(j%2)*86.6,200)).join('')).join(''),k);
}
// Two layers of the hand let the thumb wrap in front of the held piece.
function hand(ctx,n) {
  const {t,mark}=ctx, outline=t.ink;
  const arm=path('M-60 -288L124 -449L413 -319L211 -169Z',t.accent,outline,9)+
    line('M-26 -281L130 -404M-1 -264L150 -379',t.bg,10)+
    path('M-96 -214Q-52 -273 20 -303L185 -189L144 -69Q133 -46 105 -54L47 -99L-19 -100L-100 -53Q-142 -38 -161 -64Q-177 -89 -149 -122Z',t.bg,outline,9)+
    path('M-90 -190Q-115 -167 -81 -147L-9 -112Q26 -98 42 -123L61 -163',t.bg,outline,8)+
    path('M-37 -218Q-53 -193 -21 -176L47 -144Q83 -128 100 -158L112 -182',t.bg,outline,8)+
    line('M123 -226Q161 -208 158 -166',outline,8);
  const thumb=path('M183 -190Q221 -156 195 -99L146 7Q129 45 97 30Q64 17 74 -22L90 -84Q28 -83 14 -137',t.bg,outline,9)+
    line('M109 1Q125 8 136 -20M108 -62L134 -51',outline,6);
  return arm+mark(n,0,0,276,-6)+thumb;
}
function ticks(x,y,c,a=0) {
  return group(x,y,line('M-43 -17L-81 -44M-19 -35L-30 -84M-58 9L-91 6',c,10),1,a);
}
function record(ctx,n,gold=false) {
  const {t,mark}=ctx;
  const body=gold?'#ffbf3d':'#170f20', groove=gold?'#c67321':'#513148';
  return dot(0,0,360,body,'#180b1e',6)+
    repeat(35,j=>dot(0,0,172+j*5,'none',groove,j%7===0?4:1.2))+
    repeat(2,j=>group(0,0,path('M-140 -90L-282 -210A352 352 0 0 1 -150 -318L-68 -150Z','#ffffff10')+
      path('M-139 -91L-291 -197L-302 -179L-144 -82Z','#ffffff17'),1,j*180))+
    dot(0,0,162,t.colors[n])+dot(0,0,152,'none',t.bg,3)+
    repeat(48,j=>group(0,0,box(-2,-145,4,10,t.bg),1,j*7.5))+
    group(0,0,path(hex,t.bg),2.85)+mark(n,0,0,171)+dot(0,0,10,t.ink,t.bg,4);
}
function title(ctx) {
  const {t,i,label,brand,mark,tile}=ctx;
  const trailer=(x,y)=>group(x,y,path('M-102 -11L-85 0L-102 11Z',t.ink)+label(15,0,'Watch trailer',27,t.ink,'middle',600));
  if(i===0) return stack(ctx,-32,905,1.02)+stack(ctx,1628,1025,1.04,true)+
    group(163,117,mark(0,0,0,176)+tile(0,132,76,176)+tile(0,132,-76,176),1,-14)+
    group(1400,178,mark(1,0,0,168)+tile(1,-126,-73,168)+tile(1,126,-73,168),1,19)+
    brand(800,361,858)+action(ctx,800,606,378,'Start new game')+trailer(800,727);
  if(i===1) return group(1224,303,hand(ctx,0),1.16,7)+
    ticks(1001,314,t.ink,-25)+ticks(1437,408,t.ink,157)+
    group(1224,783,tile(3,-324,0,216)+tile(3,-162,-93.5,216)+tile(4,-162,93.5,216)+
      tile(4,0,0,216)+tile(2,162,-93.5,216)+tile(2,162,93.5,216)+tile(1,324,0,216)+tile(1,324,-187,216))+
    line('M1104 407l-1 88M1283 464l-2 48',t.ink,6)+
    brand(453,323,694)+action(ctx,441,630,360,'Start new game')+trailer(441,741);
  return stripes(0,423,1600,29)+
    group(1290,459,record(ctx,0),1.19,-15)+
    brand(455,264,731)+action(ctx,453,667,371,'Start new game')+trailer(453,777);
}
function qrCode(x,y,w) {
  const {size,modules}=data.qr;
  return group(x,y,box(-4,-4,size+8,size+8,'white',1.8)+
    '<g shape-rendering="crispEdges">'+path(modules,'#11101d')+'</g>',w/(size+8));
}
function lobby(ctx) {
  const {t,i,label,mark,brand}=ctx;
  const roster=data.roster.slice(0,4);
  const seats=roster.map(({name,slot:n,level},j)=>{
    const c=t.colors[n];
    const back=i===2?stripes(-26,38,552,3):line('M-29 54H526',t.grid,2);
    return group(920,271+j*112,back+mark(n,0,0,80)+
      label(70,0,name,48,i===1?t.ink:c,'start',800)+
      label(514,0,'Level '+level,29,t.sub,'end'));
  }).join('');
  if(i===1) return brand(315,133,298)+
    label(388,323,'Scan to join',57)+qrCode(261,425,336)+label(388,780,'hexstacker.com',31)+
    group(763,68,hand(ctx,2),.56,-8)+seats+action(ctx,1169,778,402,'Start with 4 players');
  return (i===2?stripes(0,0,1600,7):stack(ctx,-20,937,.49))+
    brand(800,130,436)+qrCode(266,355,396)+
    label(416,263,'Scan to join',45)+label(416,755,'hexstacker.com',30,t.sub)+
    seats+action(ctx,1169,778,402,'Start with 4 players');
}
function results(ctx) {
  const {t,i,label,mark}=ctx;
  const winner=data.results[0];
  const head=i===0?stack(ctx,-60,962,.68)+
    group(408,309,mark(0,0,0,363),1,-10)+ticks(232,188,t.accent)+ticks(567,187,t.accent,99):
    i===1?group(422,276,hand(ctx,0),1.13,-13)+ticks(230,320,t.accent,-53)+ticks(624,369,t.ink,150):
    stripes(0,254,624,26)+group(413,291,record(ctx,0,true),.637,-12);
  return head+label(419,603,winner.playerName+' wins!',94,i===1?t.ink:t.colors[0],'middle',800,-3)+
    label(419,685,winner.lines+' lines   ·   Level '+winner.level,36)+
    label(841,163,'Place',25,t.sub,'start')+label(1314,163,'Lines',25,t.sub,'end')+label(1456,163,'Level',25,t.sub,'end')+
    data.results.map(({rank,playerName:name,colorIndex:n,lines,level},j)=>
      group(849,252+101*j,line('M-8 -52H611',t.grid,2)+label(24,0,rank,34)+mark(n,119,0,60)+
        label(175,0,name,42,i===1?t.ink:t.colors[n],'start')+label(465,0,lines,37,t.ink,'end')+label(607,0,level,36,t.sub,'end'))).join('')+
    action(ctx,999,720,308,'Play again')+action(ctx,1327,720,230,'New game',false);
}
function phones(ctx) {
  const {t,i,mark,label}=ctx;
  const phone=(n,x)=>{
    const c=t.colors[n], ink=i===1?t.ink:c;
    const icons=[
      line('M-20 0H20M-12 -8L-20 0L-12 8M12 -8L20 0L12 8',ink,3),
      dot(0,0,5,ink)+dot(0,0,14,'none',ink,3),
      line('M0 -16V15M-9 5L0 15L9 5',ink,3)+dot(0,-15,5,ink),
      line('M0 16V-15M-9 -5L0 -15L9 -5',ink,3)+dot(0,15,5,ink)
    ];
    return group(x,62,box(-188,-6,376,788,'#100e17',52)+box(-180,2,360,772,t.bg,46)+
      box(-48,16,96,23,'#100e17',19)+mark(n,-121,98,63)+
      label(ctx.showMarks===false?-144:-76,98,data.roster[n].name,42,ink,'start')+line('M119 88V108M131 88V108',ink,6)+
      (i===2?stripes(-160,149,320,3):box(-160,149,320,2,t.grid))+
      icons.map((icon,j)=>group(-123+j*82,203,icon+
        label(0,46,['Swipe','Tap','Flick','Flick'][j],21,ink)+
        label(0,70,['Move','Rotate','Drop','Hold'][j],17,t.sub,'middle',550))).join('')+
      box(-160,318,320,414,t.well,29)+
      fade(.26,repeat(12,j=>repeat(9,k=>dot(-128+32*k,348+j*32,1.7,ink))))+
      fade(.22,mark(n,0,520,131))+box(-56,751,112,5,t.ink,3));
  };
  return box(0,0,1600,900,i===1?'#e7d8b8':i===2?'#492442':'#29434a')+
    phone(0,349)+phone(1,800)+phone(2,1251);
}
