// The web render and the offline picker share artwork, wording and colours.
// The host supplies the canvas context and the room images.
const selected = {room:0, light:1, style:1, words:[0,1,0,0,0], logo:0, sfx:[1,1,1,1,1]};
const texts=[
 ['Scan the QR code to join','Scan to join','Scan with your phone'],
 ['Control it with your phone','Your phone is the controller','Play with your phone'],
 [],['Up to 8 players','8 players. One TV.','Up to 8 players on one TV'],
 ['hexstacker.com','Play at hexstacker.com','Play now at hexstacker.com']
];
const clamp=t=>Math.max(0,Math.min(1,t)),ease=t=>clamp(t)**2*(3-2*clamp(t));
function pop(t){const x=clamp(t)-1;return 1+x*x*(2.25*x+1.25)}
const ink='#141c33',cream='#fff5de',mint='#55e5d0',coral='#ff776b',yellow='#ffcf55';
function center(img,x,y,scale=.5){ctx.drawImage(img,x-img.width*scale/2,y-img.height*scale/2,img.width*scale,img.height*scale)}
function halo(x,y,w,h,rgb,alpha){
  ctx.save();ctx.translate(x,y);ctx.scale(w,h);
  const g=ctx.createRadialGradient(0,0,0,0,0,1);
  g.addColorStop(0,'rgba('+rgb+','+alpha+')');g.addColorStop(1,'rgba('+rgb+',0)');
  ctx.fillStyle=g;ctx.fillRect(-1,-1,2,2);ctx.restore()
}
function drawRoom(t,o){
  ctx.drawImage(art[rooms[o.room]],0,0,1920,1080);
  if(o.light){
    const dark=o.light===2;
    ctx.fillStyle=dark?'rgba(9,12,44,.54)':'rgba(18,13,39,.115)';ctx.fillRect(0,0,1920,1080);
    const pulse=.5+.5*Math.sin(t*2.35), power=(dark ? .89 : .53)*(t>21?1.12:1)*(.84+.16*pulse);
    ctx.save();ctx.beginPath();ctx.rect(-1,-1,1922,1082);ctx.roundRect(371,79,1178,680,12);ctx.clip('evenodd');
    ctx.globalCompositeOperation='screen';
    halo(469,327,420,590,'143,124,240',power*.9);halo(1458,380,445,630,'85,229,208',power*.62);
    halo(1030,100,830,231,'112,103,238',power*.80);
    halo(1010,779,619,56,'119,141,255',power*.73);
    if(!o.room){
      halo(151,350,380,380,'255,169,68',(dark ? .77 : .24)+.05*pulse);
      halo(1850,142,146,146,'255,235,172',.33);
      for(const [i,[u,v]] of [[1846,360],[1864,392],[1886,365],[1902,454],[1885,470]].entries()){
        ctx.globalAlpha=.22+.72*ease((t%6-.45*i)*2);ctx.fillStyle='#ffcb74';ctx.fillRect(u,v,9,13);
      }
    }
    ctx.restore();
  }
}
function caption(i,a,o,shade=true){
  if(a<=0)return;
  ctx.save();ctx.globalAlpha=a;
  if(i!==4&&shade){
    const g=ctx.createLinearGradient(0,725,0,867);g.addColorStop(0,'rgba(20,28,51,0)');g.addColorStop(1,'rgba(20,28,51,.86)');
    ctx.fillStyle=g;ctx.fillRect(0,725,1920,355)
  }
  const y=i===4?750+30*(1-a):902+32*(1-a);
  if(!o.style&&!o.words[i])center(art[['scan','control','','group','link'][i]],960,y);
  else{
    const line=texts[i][o.words[i]], token=['Scan','phone','','8','hexstacker.com'][i];
    const colour=[mint,mint,cream,coral,yellow][i];
    ctx.translate(960,y);
    ctx.font='800 '+[80,77,80,96,68][i]+'px Outfit';ctx.letterSpacing='-1.6px';
    const width=ctx.measureText(line).width,factor=Math.min(1,(i===4?730:1000)/width);
    ctx.scale(factor,factor);ctx.textBaseline='middle';
    if(o.style===2){
      ctx.rotate(-.022);ctx.fillStyle=colour;ctx.beginPath();ctx.roundRect(-width/2-36,-63,width+72,126,24);ctx.fill()
    }
    if(o.style===1){
      const at=line.indexOf(token),before=line.slice(0,at),after=line.slice(at+token.length);
      let x=-width/2;
      for(const [j,word] of [before,token,after].entries()){
        ctx.fillStyle=j===1?colour:cream;ctx.fillText(word,x,0);x+=ctx.measureText(word).width
      }
    }else{ctx.fillStyle=o.style===2?ink:cream;ctx.textAlign='center';ctx.fillText(line,0,0)}
  }
  ctx.restore()
}
