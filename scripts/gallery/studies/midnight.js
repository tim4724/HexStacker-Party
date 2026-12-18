(() => {
// A self-contained, scripted design review. Nothing here creates a room.
const navy = {
  bg:'#141c33', panel:'#233050', well:'#0b1328', grid:'#1b2844',
  ink:'#fff5df', sub:'#b7c4df', accent:'#ffcf55',
  colors:['#ff7666','#40dfc7','#ffcf55','#ac95ff','#a2e66c','#ff91c9','#62bbff','#ffa055']
};
const byId=id=>document.getElementById(id);
const stage=byId('stage');
let face=byId('font').value;
let framing=byId('frame').value;
let screenKey='4p', design='midnight', step=0, motion=!matchMedia('(prefers-reduced-motion: reduce)').matches;
let matchKey='4p', sequence=0, tripleFrame='', icons=false;
let incoming='', remaining=0;
const sample=data.attackSample;
const wrap=(cls,content,attrs='')=>`<g class="${cls}" ${attrs}>${content}</g>`;
function button(screen,x,y,w,label,primary=true) {
  const shape=box(-w/2,-44,w,88,primary?navy.accent:navy.panel,44);
  const text=type(0,0,label,primary?36:31,primary?navy.bg:navy.ink);
  return wrap('link',group(x,y,shape+text),`data-goto="${screen}" role="button" tabindex="0" aria-label="${label}"`);
}
const midnightDefs=repeat(8,n=>`<g id="cap${n}">${key(navy.colors[n])}</g>`);
const cap=(n,x,y,d,a)=>group(x,y,`<use href="#cap${n}"/>`,d/100,a);
const symbol=(n,x,y,d,a)=>group(x,y,cap(n,0,0,100)+group(0,-5,stamp(n,navy.bg),.86),d/100,a);
function type(x,y,s,size,c=navy.ink,anchor='middle',weight=750,tracking=0) {
  const fontSize=face==='Baloo'?size:size*.91;
  const gap=tracking-(face==='Baloo'?0:fontSize*.006);
  return `<text x="${x}" y="${y+fontSize*.335}" font-family="${face}, sans-serif" font-weight="${weight}" font-size="${fontSize}" letter-spacing="${gap}" fill="${c}" text-anchor="${anchor}">${s}</text>`;
}
const mid={i:0,t:navy,label:type,tile:cap,mark:(...args)=>icons?symbol(...args):'',
  get showMarks(){return icons;}};
function panel(x,y,w,h) {
  return box(x-w/2,y-h/2,w,h,navy.panel,18);
}
function nameplate(p,y,w,small,name) {
  const c=navy.colors[p.id], a=w/2,h=small?55:59;
  return group(0,y,box(-a,-h/2,w,h,c,18)+
    (icons?group(-a+(small?27:33),0,stamp(p.id,navy.bg),small?.51:.63):'')+
    type(icons?-a+(small?52:63):small?0:22-a,0,name,small?32:42,navy.bg,small&&!icons?'middle':'start',780,-.55)+
    (small?'':type(a-20,1,'Lv '+p.level,25,navy.bg,'end')));
}
function clockBand(time) {
  return box(0,0,1600,900,navy.bg)+type(800,38,time,43)+
    dot(43,37,6,navy.colors[1])+type(60,37,'Frankfurt',21,navy.sub,'start',600)+
    line('M1426 29V44H1434L1445 52V21L1434 29ZM1452 29Q1462 37 1452 45M1486 32V23H1495M1504 23H1513V32M1513 41V50H1504M1495 50H1486V41M1550 25V48M1561 25V48',navy.ink,4);
}
// A timer describes the delay queue only. Once delivered, the rows
// remain pending until lock and can still be defended by a clear.
const warningHeight=38;
function warning(p,y,w) {
  const counting=p.id===1&&incoming==='delay';
  const color=counting?navy.accent:'#ff8d79';
  const detail=counting?(Math.ceil(remaining/100)/10).toFixed(1)+'s':'On lock';
  const edge=w/2-14, small=w<200;
  return group(0,y,wrap('warning',
    box(-w/2,0,w,warningHeight,color,11)+
    type(-edge,17,'+'+p.pendingGarbage+' rows',small?20:23,navy.well,'start',800)+
    wrap('deadline',type(edge,17,detail,small?18:21,navy.well,'end',700))+
    (counting?box(-edge,30,edge*2,4,'#141c3338',2)+
      group(-edge,30,wrap('delay-fill',box(0,0,edge*2,4,navy.well,2),'transform="scale('+(remaining/sample.delay)+' 1)"')):''),
    'data-phase="'+(counting?'delay':'lock')+'"'));
}

// Both previews use the same label, outer surface and rounded first slot.
// The queue extends beyond the first slot, with smaller, quieter pieces.
function previewBox(p,hold,mode,w) {
  const vertical=mode==='side', compact=mode==='compact';
  const stacked=vertical||compact;
  const h=vertical?(hold?153:329):compact?85:68;
  const size=vertical?37:compact?19:25;
  const y=vertical?96:compact?54:h/2;
  const x=vertical||(compact&&hold)?0:compact?-w*.302:-w/2+110;
  const sw=vertical?114:compact?58:78, sh=vertical?86:compact?46:52;
  const title=type(stacked?0:-w/2+36,stacked?(vertical?27:16):y,
    hold?'Hold':'Next',vertical?28:compact?20:23);
  const items=hold?
    (p.holdPiece?piece(mid,p.holdPiece,x,y,size):type(x,y,'Empty',vertical?22:compact?15:16,navy.sub)):
    p.nextPieces.map((kind,j)=>{
      const dx=vertical?0:j*(compact?w*.316:(w-149)/2);
      const dy=vertical?j*93:0;
      return fade([1,.84,.68][j],piece(mid,kind,x+dx,y+dy,size*[1,.82,.76][j]));
    }).join('');
  return wrap(hold?'hold-panel':'next-panel',
    panel(0,h/2,w,h)+title+box(x-sw/2,y-sh/2,sw,sh,navy.well,sh*.31)+
    wrap(hold?'stored':'queued',items));
}
// Keep the moving piece, stack and landing guide separate for motion studies.
function motionField(ctx,p,x,top,d) {
  const {t,tile}=ctx, pitchY=pitch*d, h=pitchY*15.5;
  const cell=(c,r,body)=>group((c-4)*d*.75,top+(r+.5+(c&1)*.5)*pitchY,body);
  // Hold + Next uses the same hex silhouette as the landing guide. Keep
  // the dotted field available in the original Board first comparison.
  const fill=framing==='player'||framing==='single'?'#111c33':'#23304c';
  const empty=ctx.i===0&&framing==='focus'?dot(0,0,d*.043,'#27324a'):
    group(0,0,ctx.i===0?path(soft,fill):line(hex,t.grid,2),d/100);
  const base=(ctx.i===0?'':box(x-3.5*d-5,top-6,7*d+10,h+12,t.well,15))+
    wrap('grid',repeat(15,r=>repeat(9,c=>cell(c,r,empty))));
  const locked=p.grid.map((row,r)=>row.map((v,c)=>v?
    cell(c,r,wrap('block',v===9?group(0,0,key('#8995ae'),d/100):tile(v-1,0,0,d),`data-cell="${c},${r}"`)):'').join('')).join('');
  if(!p.alive) return base+fade(.23,locked)+ctx.label(0,top+h/2,'Out',d*1.6);
  const g=p.ghost, color=t.colors[g.typeId-1];
  const distance=Math.min(p===data.triple.before?10:3,Math.min(...g.blocks.map(b=>b[1])));
  const guide=g.blocks.map(([c,r])=>cell(c,r,group(0,0,
    path(ctx.i===0?soft:hex,color+'38',color,3),d/100))).join('');
  const falling=g.blocks.map(([c,r])=>cell(c,r-distance,tile(g.typeId-1,0,0,d))).join('');
  return base+wrap('stack',locked)+wrap('guide',guide)+
    wrap('moving',falling,`data-fall="${distance*pitchY}" data-height="${pitchY}"`)+
    (ctx.i!==0&&p.pendingGarbage?warning(p,top+h+19,7*d):'');
}
// Board-first alternative. Keep all moving cells and preview hooks shared
// with Midnight, so a layout switch can be made on the same board state.
function boardFirst() {
  return framing==='focus'||framing==='grouped';
}
function focusLane(p,count) {
  const pair=count===2, small=count===8;
  const x=800+(p.id-(count-1)/2)*(pair?744:small?194:386);
  const d=pair?48:small?24:43;
  const top=pair?157:small?285:238;
  const pad=small?7:13;
  const half=3.5*d+pad, end=top+15.5*d*pitch+pad;
  const c=navy.colors[p.id];
  const name=data.roster[p.id].name;
  const nameX=small?0:-half;
  const nameY=pair?107:small?134:95;
  const mark=icons?group(small?-half+14:nameX+14,nameY,stamp(p.id,c),small?.44:.64):'';
  const heading=mark+type(nameX+(icons?(small?11:37):0),nameY,name,
    pair?56:small?39:48,c,small?'middle':'start',820,-1.2);
  const stats=small?
    type(0,180,'Lv '+p.level+'\u2002·\u2002'+p.lines+' lines',22,navy.sub,'middle',540):
    type(half,nameY+4,'Lv '+p.level+'\u2002·\u2002'+p.lines+' lines',pair?28:24,navy.sub,'end',550);
  const drawPreviews=framing==='grouped'?groupedPieces:focusPieces;
  const previews=p.alive?drawPreviews(p,half,pair,small):'';
  const well=box(-half,top-pad,2*half,end-top+pad,'#090f20',small?17:25);
  const field=motionField(mid,p,0,top,d);
  const floor=focusFloor(p,half,end,small);
  return group(x,small?91:0,`<g id="lane${p.id}">${heading+stats+previews+well+field+floor}</g>`);
}

function focusPieces(p,half,pair,small) {
  const side=half+78, y=pair?177:small?224:146;
  const size=pair?39:small?15.6:27;
  const heldX=pair?-side:small?-half+23:-half+43;
  const nextX=pair?side:small?-half+78:-half+147;
  const stride=small?40:71;
  const offset=pair?74:small?33:42;
  const held=p.holdPiece?piece(mid,p.holdPiece,0,0,size):line('M-10 0H10','#7385a6',3);
  const queue=p.nextPieces.map((kind,j)=>
    fade([1,.64,.42][j],piece(mid,kind,pair?0:j*stride,pair?j*94:0,size*[1.06,.83,.76][j]))).join('');
  const labelSize=pair?30:small?20:23;
  const hold=type(heldX,y,'Hold',labelSize,navy.sub,'middle',600)+
    group(heldX,y+offset,wrap('stored',held));
  const next=type(small?nextX+stride:nextX,y,'Next',labelSize,navy.sub,'middle',600)+
    group(nextX,y+offset,wrap('queued',queue));
  const divider=pair?'':box((heldX+nextX)*.5-1,y-6,2,offset+size*.9,'#35415b',1);
  return wrap('hold-panel',hold)+divider+wrap('next-panel',next);
}

// Two matching trays share the width of the well. Only the space for
// the pieces differs, with one saved slot and three queue positions.
function groupedPieces(p,half,pair,small) {
  const gap=pair?10:small?6:10;
  const holdW=pair?136:small?52:92;
  const nextW=pair?holdW:2*half-holdW-gap;
  const holdX=pair?-half-gap-holdW/2:-half+holdW/2;
  const nextX=pair?-holdX:half-nextW/2;
  const top=pair?144:small?204:128;
  const h=pair?146:small?68:87;
  const labelY=pair?30:small?17:20;
  const tileY=pair?92:small?46:56;
  const size=pair?39:small?15.6:26;
  const labelSize=pair?29:small?19:23;
  const radius=pair?22:small?12:17;
  function tray(x,w,height,title,body) {
    return group(x,top,box(-w/2,0,w,height,navy.panel,radius)+
      box(-w/2,0,w,height,navy.colors[p.id]+'0b',radius)+
      type(0,labelY,title,labelSize,navy.ink,'middle',660)+body);
  }
  const held=p.holdPiece?piece(mid,p.holdPiece,0,tileY,size):
    type(0,tileY,'Empty',pair?23:small?14:19,navy.sub,'middle',540);
  const queue=p.nextPieces.map((kind,j)=>{
    // The leading piece is larger. Offset its centre so both ends
    // of the queue have equal padding.
    const x=pair?0:(j-1)*nextW/3+(2-j)*size*.15;
    const y=tileY+(pair?j*89:0);
    return fade([1,.76,.55][j],piece(mid,kind,x,y,size*[1.05,.86,.78][j]));
  }).join('');
  return wrap('hold-panel',tray(holdX,holdW,h,'Hold',wrap('stored',held)))+
    wrap('next-panel',tray(nextX,nextW,h+(pair?178:0),'Next',wrap('queued',queue)));
}

function focusFloor(p,half,end,small) {
  const pending=p.alive&&p.pendingGarbage>0;
  if(!pending)return '';
  const counting=p.id===1&&incoming==='delay';
  const color=counting?navy.accent:'#ff826c';
  const detail=counting?(Math.ceil(remaining/100)/10).toFixed(1)+'s':'On lock';
  const a=half-(small?12:19);
  const fill=box(-a,-3,a*2,6,color,3);
  const bar=counting?box(-a,-3,a*2,6,'#45404b',3)+
    wrap('delay-fill',fill,'transform="scale('+(remaining/sample.delay)+' 1)"'):fill;
  const size=small?20:25;
  const label=type(-a,26,'+'+p.pendingGarbage+' rows',size,color,'start',760)+
    wrap('deadline',type(a,26,detail,size,color,'end',680));
  return group(0,end,wrap('warning',bar+label,'data-phase="'+(counting?'delay':'lock')+'"'));
}

// A single player surface. The two preview labels and the player stats
// are fixed in the layout, including while an attack counts down.
function unboxedPreview(p,hold,mode) {
  const side=mode==='side', compact=mode==='compact';
  const size=side?38:compact?19:28;
  const x=side?0:compact?(hold?34:-53):hold?97:-36;
  const y=side?66:compact&&!hold?40:0;
  const labelX=side?0:compact?(hold?-34:0):hold?0:-119;
  const heading=type(labelX,0,hold?'Hold':'Next',side?30:compact?23:26,navy.ink);
  const items=hold?
    (p.holdPiece?piece(mid,p.holdPiece,x,y,size):type(x,y,'Empty',size*.84,navy.sub,'middle',600)):
    p.nextPieces.map((kind,j)=>{
      const dx=side?0:j*(compact?54:74);
      return fade([1,.76,.55][j],piece(mid,kind,x+dx,y+(side?j*89:0),size*[1,.8,.72][j]));
    }).join('');
  return wrap(hold?'hold-panel':'next-panel',heading+wrap(hold?'stored':'queued',items));
}

// Mark each row at its actual pitch. A fixed footer gives the queue delay
// and changes to "On lock" once delivered. Nothing moves to make room.
function edgeWarning(p,d,bottom,small) {
  const counting=p.id===1&&incoming==='delay';
  const color=counting?navy.accent:'#ff9077';
  const h=d*pitch, tickWidth=small?5:8;
  const ticks=repeat(p.pendingGarbage,j=>box(3.5*d+(small?4:9),
    bottom-(j+1)*h+2,tickWidth,h-4,color,tickWidth/2));
  const size=small?18:22;
  const time=counting?(Math.ceil(remaining/100)/10).toFixed(1)+'s':'On lock';
  const half=small?71:99;
  const status=group(0,small?639:830,type(-half,0,'+'+p.pendingGarbage+' rows',size,color,'start')+
    wrap('deadline',type(half,0,time,size,color,'end'))+
    (counting?group(-half,17,box(0,0,2*half,4,'#41506a',2)+
      wrap('delay-fill',box(0,0,2*half,4,color,2),'transform="scale('+(remaining/sample.delay)+' 1)"')):''));
  return wrap('warning',wrap('row-ticks',ticks)+status,
    'data-phase="'+(counting?'delay':'lock')+'"');
}
function singleLane(p,count) {
  const small=count===8, pair=count===2;
  const width=small?182:pair?720:352;
  const x=800+(p.id-(count-1)/2)*(small?191:pair?770:384);
  const d=small?22.5:pair?47:40, top=small?249:pair?170:216;
  const bottom=top+15.5*d*pitch, left=-width/2;
  const color=navy.colors[p.id];
  const radius=small?18:26, head=small?59:66;
  const body=box(left,82,width,small?695:784,navy.panel,radius);
  // Only the two outside corners are rounded where the header meets the body.
  const band=path(`M${left} ${82+head}V${82+radius}q0 ${-radius} ${radius} ${-radius}H${-left-radius}q${radius} 0 ${radius} ${radius}V${82+head}Z`,color);
  const y=82+head/2;
  const heading=(icons?group(left+31,y,stamp(p.id,navy.bg),small?.5:.66):'')+
    type(small&&!icons?0:left+(icons?57:26),y,data.roster[p.id].name,small?32:42,navy.bg,
      small&&!icons?'middle':'start',780,-.55)+
    (small?'':type(-left-26,y,'Lv '+p.level,26,navy.bg,'end'));
  const board=motionField(mid,p,0,top,d);
  let controls='';
  if(p.alive) {
    if(pair) {
      const side=d*3.5+88;
      controls=group(-side,204,unboxedPreview(p,true,'side'))+
        group(side,204,unboxedPreview(p,false,'side'));
    } else {
      const mode=small?'compact':'row';
      controls=group(0,small?171:182,unboxedPreview(p,false,mode))+
        group(small?0:-115,bottom+40,unboxedPreview(p,true,mode));
    }
  }
  const pending=p.alive&&p.pendingGarbage>0;
  const scores=small?
    (pending?'':line('M-67 641H67','#3b4966',2))+type(0,692,'Lv '+p.level,24,navy.sub)+type(0,735,p.lines+' lines',28):
    type(pair?d*3.5+88:d*3.5,pair?bottom-25:bottom+40,p.lines+' lines',pair?32:27,navy.ink,pair?'middle':'end');
  const alert=pending?edgeWarning(p,d,bottom,small):'';
  return group(x,small?40:0,`<g id="lane${p.id}">${body+band+heading+board+controls+scores+alert}</g>`);
}
// Measure everything from the same grid edges. Alerts attach to the
// receiving board, below its last hex and above any lower controls.
function midnightLane(skin,p,count) {
  if(boardFirst()) return focusLane(p,count);
  if(framing==='single') return singleLane(p,count);
  const small=count===8, pair=count===2;
  const framed=framing!=='open', joined=framing==='player';
  const d=small?24:pair?47:39;
  const pad=framed?d*.25:0, width=7*d+2*pad;
  const x=800+(p.id-(count-1)/2)*(small?191:pair?780:385);
  const gap=small?6:8;
  const y=small?116:112;
  const headerBottom=y+(small?55:59)/2;
  const previewTop=headerBottom+gap;
  const gridTop=pair?headerBottom+20:previewTop+(small?85:68)+gap;
  const top=gridTop+pad;
  const gridBottom=top+15.5*d*pitch+pad;
  const edge=joined?y:gridTop;
  const frame=framed?wrap('board-surface',box(-width/2,edge,width,gridBottom-edge,
    joined?navy.panel:navy.well,small?14:20)):'';
  const heading=nameplate(p,y,width,small,data.roster[p.id].name);
  const cells=motionField(mid,p,0,top,d);
  const pending=p.alive&&p.pendingGarbage>0;
  const alert=pending?warning(p,gridBottom,width):'';
  const below=gridBottom+(pending?warningHeight:0)+gap;
  let controls='';
  if(pair) {
    const rail=140, side=(width+rail)/2+gap;
    if(p.alive) {
      controls=group(-side,gridTop,previewBox(p,true,'side',rail))+
        group(side,gridTop,previewBox(p,false,'side',rail));
    }
    controls+=type(side,gridBottom-24,p.lines+' lines',32);
  } else {
    const mode=small?'compact':'row';
    const holdWidth=small?width:158;
    if(p.alive) controls=group(0,previewTop,previewBox(p,false,mode,width))+
      group((holdWidth-width)/2,below,previewBox(p,true,mode,holdWidth));
    controls+=small?type(0,756,'Lv '+p.level,24,navy.sub)+type(0,797,p.lines+' lines',27):
      type(width/2,below+34,p.lines+' lines',27,navy.ink,'end');
  }
  return group(x,0,`<g id="lane${p.id}">${frame+heading+cells+alert+controls}</g>`);
}
const nightSkin={clock:clockBand,lane:midnightLane};
function menuPieces() {
  const groups=[[66,98,'d',-12,112],[1461,165,'V3',18,111],[147,692,'o',17,119],
    [1496,727,'b',-18,141],[459,851,'I3',-21,63],[1192,54,'T3',15,68]];
  return groups.map(([x,y,n,a,d],j)=>group(x,y,
    wrap('drift',piece(mid,n,0,0,d)),1,a)).join('');
}
function brand(x,y,w) {
  if(face==='Baloo')return group(x,y,clickLogo(navy),w/640);
  // A compact, upright wordmark. Only the small Party tab tips off the baseline.
  const text=`<text x="0" y="0" text-anchor="middle" fill="${navy.ink}" font-family="${face},sans-serif" font-size="168" font-weight="810" letter-spacing="-4" textLength="920" lengthAdjust="spacingAndGlyphs">HexStacker</text>`;
  return group(x,y,text+group(282,76,box(-124,-42,248,84,navy.colors[0],26)+
    type(0,0,'PARTY',62,navy.bg,'middle',850,1),1,-7),w/920);
}
function welcome() {
  return menuPieces()+brand(800,365,905)+
    button('lobby',800,606,364,'Start new game')+
    type(800,732,'1–8 players   ·   Use your phone to play',28,navy.sub);
}
function lobbySeat(p,j) {
  const c=navy.colors[j], x=819+390*(j%2), y=393+188*Math.floor(j/2);
  // Each player's colour fills a miniature section of a hex board.
  const blocks=[[1,2,2],[2,1,2],[1,1,3],[2,2,1]][j];
  const inlay=blocks.map((height,col)=>repeat(height,r=>
    group(94+45*col,74-52*r-26*(col%2),path(soft,navy.bg),.6))).join('');
  return group(x,y,wrap('join',
    box(-184,-89,368,168,c,26)+
    '<g clip-path="url(#seatEdge)">'+fade(.12,inlay)+'</g>'+
    (icons?group(-133,-23,stamp(j,navy.bg),.69):'')+
    type(icons?-101:-150,-23,p.name,55,navy.bg,'start',820,-1)+
    type(-149,34,'Level '+p.level,28,navy.bg,'start',600)));
}
function room() {
  const roster=data.roster.slice(0,4);
  return '<defs><clipPath id="seatEdge">'+box(-184,-89,368,168,'white',26)+'</clipPath></defs>'+
    group(46,102,wrap('drift',piece(mid,'V3',0,0,126)),1,19)+
    group(1576,779,wrap('drift',piece(mid,'o',0,0,122)),1,-14)+
    brand(800,115,488)+type(388,247,'Scan to join',41)+
    type(1014,247,roster.length+' players',41)+
    qrCode(254,347,356)+roster.map(lobbySeat).join('')+
    type(388,768,'hexstacker.com',36,navy.ink)+
    button('4p',1014,768,392,'Start game');
}
function podium() {
  const scores=data.standings[matchKey], records=data.records[matchKey];
  const win=scores[0], dense=scores.length===8;
  const color=navy.colors[win.colorIndex];
  const caption=(x,s)=>type(x,188,s,34,navy.ink,'start',800);
  const winTitle=wrap('medal',type(800,83,win.playerName+' wins!',80,color,'middle',800,-2)+
    group(574,91,ticks(0,0,navy.accent,-10),.69)+group(1026,91,ticks(0,0,navy.accent,98),.69));
  const places=scores.map(({rank,playerName:name,colorIndex:n,lines,level},j)=>{
    const y=dense?256+j*63:284+j*106;
    return group(440,y,wrap('join',panel(0,0,680,dense?55:89)+type(-297,0,rank,30,navy.sub)+
      mid.mark(n,-224,0,dense?44:57)+type(icons?-178:-245,0,name,dense?32:41,navy.colors[n],'start',800)+
      type(175,0,lines+' lines',27,navy.ink,'end')+type(301,0,'Lv '+level,26,navy.sub,'end')));
  }).join('');
  const entries=records.map(({rank,name,lines,playerId,best},j)=>{
    const y=253+Math.min(69,496/records.length)*j;
    const c=playerId===null?navy.sub:navy.colors[playerId];
    return group(1182,y,wrap('record',
      (best?box(-318,-24,636,48,'#ffcf551c',12):'')+
      type(-278,0,rank,24,best?navy.accent:navy.sub)+
      type(-227,0,name,30,c,'start')+
      (best?box(10,-16,140,32,navy.accent,16)+type(80,0,'New record',21,navy.well):'')+
      type(282,0,lines+' lines',26,navy.ink,'end')));
  }).join('');
  return winTitle+caption(100,'This round')+caption(864,'Local highscores')+
    line('M100 217H780M864 217H1500',navy.panel,3)+places+entries+
    button(matchKey,652,815,328,'Play again')+button('lobby',974,815,262,'New game',false);
}
function sceneArt() {
  const game=data.games[screenKey], ink=design==='ink';
  if(!game&&ink) return inkScene(screenKey,0);
  let body;
  if(game) {
    const players=game.players.slice();
    if(tripleFrame) players[0]=data.triple[tripleFrame];
    if(step) players[0]={...players[0],...data.demo[0][step-1]};
    if(incoming||players[1].pendingGarbage) {
      const move=incoming==='raised'?3:step;
      players[1]={...players[1],grid:sample.receiver.grid,ghost:sample.receiver.ghost,
        ...sample.moves[move-1],pendingGarbage:move>=2?0:sample.rows};
    } else if(step) players[1]={...players[1],...data.demo[1][step-1]};
    body=matchInk({...game,players},0,ink?{...inkSkin,field:motionField}:nightSkin);
  } else body=({title:welcome,lobby:room,results:podium,phones:()=>phones(mid)})[screenKey]();
  return `<svg viewBox="0 0 1600 900" role="img" aria-label="${design} · ${screens[screenKey]}" stroke-linejoin="round" stroke-linecap="round" fill-rule="evenodd"><defs>${ink?artDefs:midnightDefs}</defs>${box(0,0,1600,900,navy.bg)}${body}</svg>`;
}
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
function animate(el,frames,duration,delay=0,fill='both') {
  if(!motion||!el) return;
  return el.animate(frames,{duration,delay,fill,easing:'ease-out'});
}
const lift=[{transform:'translateY(17px)',opacity:0},{transform:'translateY(-5px)',opacity:1,offset:.7},{transform:'none',opacity:1}];
function draw(hint) {
  stage.innerHTML=sceneArt();
  document.querySelectorAll('button[data-view],button[data-style]').forEach(b=>{
    b.setAttribute('aria-pressed',String(b.dataset.view===screenKey||b.dataset.style===design));
  });
  const playing=!!data.games[screenKey];
  byId('frame').hidden=!playing||design!=='midnight';
  byId('font').hidden=design!=='midnight';
  byId('icons').hidden=design!=='midnight'||screenKey==='title';
  byId('icons').textContent=icons?'Icons on':'Icons off';
  byId('icons').setAttribute('aria-pressed',String(icons));
  for(const id of ['hold','drop','clear','incoming','finish','reset']) byId(id).hidden=!playing;
  byId('run').hidden=!motion;
  byId('run').textContent=playing?'Play sequence':'Replay';
  byId('pause').textContent=motion?'Motion on':'Motion off';
  byId('pause').setAttribute('aria-pressed',String(motion));
  byId('hint').textContent=hint||(playing?'Preview the moves on Emma’s and Jake’s boards.':{
    title:'An offline preview. Start a game to see the lobby.',
    lobby:'Sample room. The QR code goes to the homepage.',
    results:'Sample standings for a '+(design==='ink'?4:parseInt(matchKey))+'-player round.',
    phones:'Match each phone to the name and colour on the TV.'
  })[screenKey];
  if(!motion) return;
  stage.querySelectorAll('.join').forEach((el,j)=>animate(el,lift,325,125*j));
  stage.querySelectorAll('.drift').forEach((el,j)=>el.animate([
    {transform:'translate(0,0) rotate(-4deg)'},{transform:'translate(12px,36px) rotate(5deg)'}
  ],{duration:2800+310*j,iterations:Infinity,direction:'alternate',easing:'ease-in-out',delay:-j*970}));
  animate(stage.querySelector('.medal'),lift,440);
}
function visit(key) {
  ++sequence;
  screenKey=key;
  if(data.games[key])matchKey=key;
  step=0;
  tripleFrame='';
  incoming='';
  draw();
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,motion?ms:0));
const lane=(j,selector)=>stage.querySelector('#lane'+j+' '+selector);
function hold() {
  tripleFrame='';
  incoming='';
  step=1;
  draw('Emma swaps her piece. Jake fills an empty slot and takes the next piece.');
  for(let n=0;n<2;n++) {
    animate(lane(n,'.stored'),lift,265);
    animate(lane(n,'.moving'),lift,290);
  }
  slideQueue(1);
}
function slideQueue(n) {
  animate(lane(n,'.queued'),[{transform:screenKey==='2p'?'translateY(26px)':'translateX(26px)',opacity:.43},
    {transform:'none',opacity:1}],235);
}
function land(n) {
  const piece=lane(n,'.moving');
  piece.style.transformBox='fill-box';
  piece.style.transformOrigin='center bottom';
  const end='translateY('+piece.dataset.fall+'px)';
  animate(lane(n,'.guide'),[{opacity:1},{opacity:0}],160);
  animate(piece,[{transform:'translateY(0)',easing:'ease-in'},
    {transform:end,offset:.57},{transform:end+' scale(1.055,.84)',offset:.7},
    {transform:end+' scale(.98,1.04)',offset:.86},{transform:end}],330);
}
async function drop(id) {
  if(step>1||tripleFrame||incoming) {step=0;tripleFrame='';incoming='';draw();}
  land(0);land(1);
  await wait(340);
  if(sequence!==id)return;
  step=step===1?2:3;
  draw('Both queues advance. The saved pieces stay in Hold.');
  if(data.games[screenKey].players[1].pendingGarbage) riseRows();
  slideQueue(0);slideQueue(1);
}
function attack() {
  if(!motion)return;
  const svg=stage.querySelector('svg');
  const centres=[0,1].map(n=>lane(n,'.moving').parentElement.getCTM().e);
  const sx=svg.getCTM().a;
  const [from,to]=centres.map(x=>(x-svg.getCTM().e)/sx);
  const color=design==='ink'?palette[0]:navy.colors[0];
  const floor=lane(1,'.warning')?.parentElement;
  const focus=design==='midnight'&&boardFirst()&&floor;
  const y=focus?(floor.getCTM().f-svg.getCTM().f)/sx:screenKey==='8p'?345:425;
  for(let j=0;j<3;j++) {
    const particle=document.createElementNS(svg.namespaceURI,'g');
    particle.innerHTML=group(0,0,path(soft,color,white,4),.34);
    svg.append(particle);
    animate(particle,Array.from({length:25},(_,i)=>{
      const p=i/24,x=from+(to-from)*p,h=y-(focus?65:140)*4*p*(1-p);
      return {transform:'translate('+x+'px,'+h+'px) rotate('+p*180+'deg)',opacity:Math.min(1,8*p,8*(1-p))};
    }),510,j*65);
  }
}
async function clearTriple(id) {
  step=0; incoming=''; tripleFrame='before';
  draw('Triple clear demo. Emma drops a straight piece into the centre gap.');
  await wait(520);
  if(sequence!==id)return;
  land(0);
  await wait(335);
  if(sequence!==id)return;
  const falling=lane(0,'.moving');
  const dy=3*Number(falling.dataset.height);
  animate(falling,[{opacity:1},{opacity:0}],150,80);
  const clearCells=new Set(data.triple.clear.map(pair=>pair.join(',')));
  stage.querySelectorAll('#lane0 .block').forEach(el=>{
    if(clearCells.has(el.dataset.cell)){
      el.style.transformOrigin='center';
      el.style.transformBox='fill-box';
      animate(el,[{transform:'scale(1)'},{transform:'scale(1.13)',offset:.32},{transform:'scale(0)'}],205,22*Number(el.dataset.cell[0]));
    }
  });
  animate(lane(0,'.stack'),[{transform:'translateY(0)'},{transform:'translateY('+dy+'px)'}],150,360);
  await wait(520);
  if(sequence!==id)return;
  tripleFrame='after';
  await sendRows(id);
}
async function sendRows(id) {
  step=0;
  incoming='delay';
  remaining=sample.delay;
  draw('Jake can clear lines to cancel incoming rows.');
  slideQueue(0);
  attack();
  // Start the delay at send, including travel time. Changing screen or
  // resetting invalidates the sequence, including any pending timer work.
  const deadline=performance.now()+sample.delay;
  while(remaining>0) {
    await new Promise(resolve=>setTimeout(resolve,50));
    if(sequence!==id)return;
    remaining=Math.max(0,deadline-performance.now());
    lane(1,'.deadline text').textContent=(Math.ceil(remaining/100)/10).toFixed(1)+'s';
    lane(1,'.delay-fill').setAttribute('transform','scale('+(remaining/sample.delay)+' 1)');
  }
  incoming='lock';
  draw('The delay is over. Uncancelled rows rise when Jake locks his piece.');
  await new Promise(resolve=>setTimeout(resolve,900));
  if(sequence!==id)return;
  return applyRows(id);
}
async function applyRows(id){
  land(1);
  await wait(340);
  if(sequence!==id)return;
  incoming='raised';
  draw('Jake locked his piece. Three grey rows rose from the bottom.');
  riseRows();
  slideQueue(1);
}
function riseRows() {
  const rise=sample.rows*Number(lane(1,'.moving').dataset.height);
  animate(lane(1,'.stack'),[
    {transform:'translateY('+rise+'px)',clipPath:'inset(0 0 '+rise+'px 0)'},
    {transform:'none',clipPath:'inset(0 0 0px 0)'}],210,0,'none');
}
async function finish(id) {
  byId('hint').textContent='Emma wins the round.';
  if(motion) {
    const cells=stage.querySelectorAll('#lane0 .block');
    cells.forEach((el,j)=>{
      const [c,r]=el.dataset.cell.split(',').map(Number);
      const dx=(c-4)*62+Math.sin(j*19)*119, speed=245+(j*67)%280;
      animate(el,Array.from({length:17},(_,i)=>{
        const t=i/16;
        return {opacity:1-t*t,transform:'translate('+dx*t+'px,'+(420*t*t-speed*t)+'px) rotate('+(c-4)*78*t+'deg)'};
      }),795,(14-r)*13);
    });
  }
  await wait(945);
  if(sequence===id)visit('results');
}
async function run(action) {
  const id=++sequence;
  if(!data.games[screenKey]||action==='reset')return visit(screenKey);
  if(action==='run'&&!motion)return visit(screenKey);
  if(action==='hold')return hold();
  if(action==='drop'&&incoming==='lock')return applyRows(id);
  if(action==='drop')return drop(id);
  if(action==='clear')return clearTriple(id);
  if(action==='incoming'){tripleFrame='';return sendRows(id);}
  if(action==='finish')return finish(id);
  hold();await wait(1100);
  if(sequence!==id)return;
  await drop(id);await wait(1050);
  if(sequence!==id)return;
  await clearTriple(id);await wait(1050);
  if(sequence===id)await finish(id);
}
byId('frame').addEventListener('change',e=>{
  framing=e.target.value;
  draw(byId('hint').textContent);
});
byId('font').addEventListener('change',e=>{
  face=e.target.value;
  draw();
});
byId('views').innerHTML=Object.entries(screens).map(([v,s])=>`<button data-view="${v}">${s}</button>`).join('');
document.addEventListener('click',e=>{
  const target=e.target.closest('button,[data-goto]');
  if(!target)return;
  const {view,goto,style}=target.dataset;
  if(view||goto)return visit(view||goto);
  if(target.id==='icons'){
    icons=!icons;
    draw();
    return;
  }
  if(style||target.id==='pause'){
    ++sequence;
    incoming='';
    if(style) design=style;
    else motion=!motion;
    draw();
    return;
  }
  run(target.id);
});
reduced.addEventListener('change',()=>{motion=!reduced.matches; ++sequence;incoming='';draw();});
document.addEventListener('keydown',e=>{
  if(e.metaKey||e.ctrlKey||e.altKey||e.target.tagName==='SELECT')return;
  if(e.target.dataset.goto&&(e.key==='Enter'||e.key===' ')) {
    e.preventDefault();
    visit(e.target.dataset.goto);
    return;
  }
  if(!data.games[screenKey])return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault();
    run(e.key==='ArrowUp'?'hold':'drop');
  }
});
draw();
})();
