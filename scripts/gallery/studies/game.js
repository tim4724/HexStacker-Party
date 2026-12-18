const pitch=Math.sqrt(3)/2;
function piece({tile,t},type,x,y,d) {
  if(!type) return box(x-11,y-2,22,4,t.sub,2);
  const pts=data.pieces[type].map(([q,r])=>[.75*q,pitch*(r+q/2)]);
  const mid=axis=>{
    const v=pts.map(p=>p[axis]);
    return (Math.min(...v)+Math.max(...v))/2;
  };
  return pts.map(([a,b])=>tile(data.types[type]-1,x+(a-mid(0))*d,y+(b-mid(1))*d,d)).join('');
}
function field(ctx,p,cx,y,d) {
  const {t,i,tile,label}=ctx, h=d*pitch;
  const cell=([col,row],draw)=>draw(cx+(col-4)*d*.75,y+(row+.5+(col&1)*.5)*h);
  const width=7*d, height=15.5*h;
  const bg=box(cx-width/2-5,y-6,width+10,height+12,t.well,i===0?16:3);
  const stack=p.grid.map((row,r)=>row.map((v,c)=>cell([c,r],(x,y)=>{
    if(v) return tile(v-1,x,y,d);
    if(i===1) return dot(x,y,d*.043,t.grid);
    if(i===2) return group(x,y,line(hex,t.grid,2),d/100);
    return group(x,y,path(soft,t.grid),d/100);
  })).join('')).join('');
  if(!p.alive) return bg+fade(.23,stack)+label(cx,y+height/2,'Out',d*1.6);
  // Sample the falling piece a few rows below spawn so the full shape is visible.
  const g=p.ghost, color=t.colors[g.typeId-1];
  const distance=Math.min(3,Math.min(...g.blocks.map(b=>b[1])));
  const ghost=g.blocks.map(b=>cell(b,(x,y)=>group(x,y,
    path([soft,paper,hex][i],color+'30',i===1?t.ink:color,3),d/100))).join('');
  const falling=g.blocks.map(([c,r])=>cell([c,r-distance],(x,y)=>tile(g.typeId-1,x,y,d))).join('');
  const alert=p.pendingGarbage?group(cx,y+height+29,
    box(-48,-14,96,28,t.ink,14)+label(0,0,'+'+p.pendingGarbage+' rows',20,t.bg)):'';
  return bg+stack+ghost+falling+alert;
}
function status({t,i,label,mark},p,x,y,w) {
  const c=t.colors[p.id];
  const name=data.roster[p.id].name;
  if(i===2) return group(x,y,box(-w/2,-29,w,58,c,3)+
    repeat(3,n=>box(-w/2+6,-18+14*n,37,8,t.bg))+
    mark(p.id,-w/2+59,0,49)+label(-w/2+94,0,name,37,t.bg,'start',800)+
    label(w/2-14,0,'Lv '+p.level,26,t.bg,'end'));
  return group(x,y,mark(p.id,-w/2+29,0,55)+
    label(-w/2+69,0,name,43,i===1?t.ink:c,'start',800,-1)+
    label(w/2-7,1,'Lv '+p.level,27,t.sub,'end'));
}
function side(ctx,p,x,y,h) {
  const {t,label}=ctx;
  return group(x,y,label(0,12,'Hold',23,t.sub)+piece(ctx,p.holdPiece,0,63,23)+
    box(-25,119,50,2,t.grid)+label(0,155,'Next',23,t.sub)+
    p.nextPieces.map((type,j)=>fade(j===0?1:.76,piece(ctx,type,0,212+83*j,j===0?26:21))).join('')+
    label(0,h-59,'Lines',22,t.sub)+label(0,h-20,p.lines,41));
}
function shelf(ctx,p,x,y,w,small=false) {
  const {t,label}=ctx, s=small?16:21;
  return group(x,y,label(-w*.5,0,'Hold',s+2,t.sub,'start')+
    piece(ctx,p.holdPiece,-w*.245,0,s)+box(-w*.11,-18,2,36,t.grid)+
    label(-w*.064,0,'Next',s+2,t.sub,'start')+
    p.nextPieces.map((type,j)=>piece(ctx,type,w*(.19+.141*j),0,s*(j===0?.85:.73))).join(''));
}
function lane(ctx,p,x) {
  const {t,i,label}=ctx;
  if(i===0) return status(ctx,p,x,135,366)+
    field(ctx,p,x-38,192,41)+side(ctx,p,x+149,192,550)+
    box(x-179,777,358,5,t.grid,3)+box(x-179,777,358*(p.lines%10)/10,5,t.colors[p.id],3)+
    label(x,818,(10-p.lines%10)+' lines to level '+(p.level+1),23,t.sub);
  if(i===1) return status(ctx,p,x,131,328)+
    line(`M${x-162} 172l324 -4`,t.ink,4)+
    field(ctx,p,x,190,40)+shelf(ctx,p,x,775,334)+label(x,839,p.lines+' lines',35);
  return status(ctx,p,x,132,338)+shelf(ctx,p,x,208,334)+field(ctx,p,x,257,38)+
    repeat(10,n=>box(x-163+n*33,809,28,15,n<p.lines%10?t.colors[p.id]:t.grid,2))+
    label(x,854,p.lines+' lines',27);
}
function compact(ctx,p,x) {
  const {t,i,label,mark}=ctx, c=t.colors[p.id];
  return mark(p.id,x,157,63)+label(x,222,data.roster[p.id].name,35,i===1?t.ink:c)+
    field(ctx,p,x,265,25)+
    label(x-80,667,'Lv '+p.level,22,t.sub,'start')+label(x+80,667,p.lines+' lines',22,t.ink,'end')+
    box(x-80,698,160,2,t.grid)+label(x-55,732,'Hold',20,t.sub)+label(x+33,732,'Next',20,t.sub)+
    piece(ctx,p.holdPiece,x-55,779,16)+p.nextPieces.map((type,j)=>piece(ctx,type,x-6+39*j,779,14)).join('');
}
function duel(ctx,p,x) {
  const {label,t,mark,i}=ctx, c=t.colors[p.id];
  return field(ctx,p,x-84,132,52)+mark(p.id,x+212,181,86)+
    label(x+212,262,data.roster[p.id].name,46,i===1?t.ink:c)+
    label(x+212,314,'Level '+p.level,28,t.sub)+
    label(x+212,377,p.lines+' lines',34)+box(x+135,429,154,2,t.grid)+
    label(x+212,485,'Hold',26,t.sub)+piece(ctx,p.holdPiece,x+212,546,34)+
    label(x+212,644,'Next',26,t.sub)+
    p.nextPieces.map((type,j)=>piece(ctx,type,x+140+j*72,709,25)).join('');
}
function game(ctx,s) {
  const {t,label,i}=ctx;
  const seconds=Math.floor(s.elapsed/1000);
  const clock=[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
  const controls=line('M1426 43V58H1434L1445 66V35L1434 43ZM1452 43Q1462 51 1452 59M1486 46V37H1495M1504 37H1513V46M1513 55V64H1504M1495 64H1486V55M1550 39V62M1561 39V62',t.ink,4);
  return (i===2?stripes(0,0,1600,5):'')+dot(48,52,6,i===1?t.accent:t.colors[1])+
    label(65,52,'Frankfurt',21,t.sub,'start',600)+label(800,51,clock,44)+controls+
    s.players.map((p,j)=>{
      if(s.players.length===8) return compact(ctx,p,135+190*j);
      if(s.players.length===2) return duel(ctx,p,450+j*700);
      return lane(ctx,p,224+j*384);
    }).join('');
}
