'use strict';
(() => {
  const $ = sel => document.querySelector(sel);
  const scene=$('section'), art=$('#art'), dialog=$('dialog');
  const tabs=[...document.querySelectorAll('nav button')];
  const ink='#141C33', cream='#FFF5DF';
  const [red, mint, gold, violet, green, pink] = [1,2,3,4,5,6].map(id=>TILE_COLORS[id]);
  const hex = createHexArt([[0,0]]).innerHTML;
  const tile = (x,y,h,color,angle=0) =>
    `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${h/86.6025})" fill="${color}" color="${color}">${hex}</g>`;
  function piece(key,x,y,h,color,angle=0){
    const points=PieceModule.PIECES[key].map(([q,r])=>[.8660254*q,r+q*.5]);
    const mid=i=>(Math.min(...points.map(p=>p[i]))+Math.max(...points.map(p=>p[i])))/2;
    return `<g transform="translate(${x} ${y}) rotate(${angle})">${points.map(([q,r])=>tile((q-mid(0))*h,(r-mid(1))*h,h,color)).join('')}</g>`;
  }
  function confetti(bits){
    return bits.map(([x,y,a,color,size=1,shape='strip'])=>{
      const path=shape==='hex'?'<path d="M-11 0l5.5-9.5h11L11 0 5.5 9.5h-11Z"/>':
        shape==='round'?'<circle r="7"/>':'<rect x="-5.5" y="-13" width="11" height="26" rx="3"/>';
      return `<g transform="translate(${x} ${y}) rotate(${a}) scale(${size})" fill="${color}">${path}</g>`;
    }).join('');
  }
  function phone(x,y,a,name,color,key){
    return `<g transform="translate(${x} ${y}) rotate(${a})">
      <rect x="-126" y="-222" width="252" height="453" rx="48" fill="${ink}"/>
      <rect x="-114" y="-211" width="228" height="430" rx="40" fill="#43516f"/>
      <rect x="-114" y="-218" width="228" height="430" rx="40" fill="${cream}"/>
      <rect x="-103" y="-207" width="206" height="408" rx="31" fill="${color}"/>
      <rect x="-29" y="-193" width="58" height="13" rx="6.5" fill="${ink}"/>
      <text class="phone-name" text-anchor="middle" y="-109">${name}</text>
      <rect x="-87" y="-81" width="174" height="225" rx="24" fill="${ink}" opacity=".115"/>
      ${piece(key,0,20,52,cream)}
      <g stroke="${ink}" opacity=".54" stroke-linecap="round" fill="none" stroke-width="4">
        <path d="M-18 105h-26l9-9m-9 9 9 9M18 105h26l-9-9m9 9-9 9"/>
        <circle cx="0" cy="105" r="6" fill="${ink}"/>
      </g>
      <rect x="-33" y="180" width="66" height="5" rx="2.5" fill="${ink}" opacity=".7"/>
    </g>`;
  }
  function phones(){
    return `<g class="phone-a">${phone(998,333,-13,'Emma',red,'o')}</g>
      <g class="phone-b">${phone(1208,417,13,'Luca',mint,'V3')}</g>
      <g fill="none" stroke="${gold}" stroke-width="11" stroke-linecap="round">
        <path d="M1128 117l-6-35m39 49 18-51m12 73 32-19"/>
      </g>`+confetti([[808,230,-47,mint,.96],[902,91,16,violet,1,'hex'],[1342,159,30,pink,1.3,'hex'],
        [1382,356,30,gold,.9],[847,486,-18,pink,1,'round'],[966,622,38,gold,1.28],[1045,656,-29,violet,1.1,'hex'],[1342,600,59,green,.88]]);
  }
  function ribbons(){
    const ribbon=(d,color,width)=>`<path d="${d}" stroke="${color}" stroke-width="${width}" fill="none" stroke-linecap="butt"/>`;
    return '<g class="festive">'+
      ribbon('M-25 78 Q68 27 136 120 C205 216 85 231 102 160 Q122 89 237 116',mint,29)+
      ribbon('M1465 210 C1384 198 1273 280 1245 183 C1226 114 1328 107 1301 159 C1269 217 1190 120 1226 -22',pink,33)+
      ribbon('M-19 481 C95 478 254 601 185 640 C115 678 106 538 260 453',violet,35)+
      ribbon('M1433 706 C1271 636 1237 501 1296 487 C1376 467 1346 619 1129 530',gold,34)+
      confetti([[41,318,33,gold,1.3],[212,259,20,red,1.3,'hex'],[313,89,-35,gold,1.2],[160,361,-62,mint,.75],[369,419,29,green,.9,'hex'],[254,593,-25,red,1.4],[67,641,11,gold,1,'hex'],[364,653,-23,pink,.95],[480,72,-26,violet,.83,'round'],[989,99,21,mint,.9,'hex'],[1139,143,60,gold,1.24],[1381,64,-39,green,1.1],[1221,326,-52,red,1.12],[1371,420,22,violet,1.12,'hex'],[1133,407,9,mint,1.09,'round'],[1054,566,33,pink,.98],[1215,653,12,mint,1.33,'hex'],[954,652,-22,green,.72,'round']])+'</g>';
  }
  // Use the six playable shapes in their own colours. A shared centre
  // makes it easy to compare the framing with the Streamers study.
  const arrangements = {
    pieces: [
      ['V3',155,157,87,-16], ['b',1283,155,79,9],
      ['T3',272,349,46,16], ['I3',1245,365,45,-49],
      ['o',169,550,99,17], ['d',1252,564,99,-13]
    ],
    corners: [
      ['V3',89,131,143,-12], ['b',1361,186,128,3],
      ['o',114,534,151,19], ['T3',1341,547,145,22]
    ],
    scatter: [
      ['V3',123,146,78,-17], ['o',324,69,34,19],
      ['d',83,351,37,-18], ['I3',277,379,47,12],
      ['o',155,563,91,-13], ['T3',400,620,39,-25],
      ['T3',1095,76,38,19], ['b',1291,166,79,13],
      ['V3',1176,409,44,-12], ['I3',1373,357,31,14],
      ['d',1277,570,91,-18], ['b',1031,631,34,-8]
    ]
  };
  function frame(key){
    const pieces=arrangements[key].map(([type,x,y,h,angle])=>
      piece(type,x,y,h,TILE_COLORS[GameConstants.PIECE_TYPE_TO_ID[type]],angle));
    return '<g class="festive">'+pieces.join('')+'</g>';
  }
  function heart(){
    let result='';
    const ranges=[[2,7],[.5,6.5],[0,6],[-.5,4.5],[0,4],[.5,2.5]];
    for(let i=-5;i<=5;i++){
      const [top,bottom]=ranges[Math.abs(i)];
      for(let j=top;j<=bottom;j++){
        const color = j===bottom||i===5?'#CE4255':j===bottom-1||i===4?'#F5525D':
          (i===-3 && j===.5)||(i===-4&&j===1)?'#FFF0C9':
          j===top||i===-5?'#FF9992':red;
        result+=tile(i*41.5692,(j-3.75)*48,48,color);
      }
    }
    return `<g class="heart-shape"><g transform="translate(1118 368) rotate(-7)">${result}</g></g>`+
      confetti([[950,115,-18,gold,1],[1214,90,35,mint,.86,'hex'],[1356,166,38,gold,1.26],[1405,295,58,violet,.97],[858,433,-52,pink,1.05],[973,565,18,mint,1.18,'hex'],[1281,593,-23,gold,1.29],[1322,488,46,green,.94,'hex']]);
  }
  function poster(){
    return '<g class="poster-shape">'+piece('o',1060,82,160,mint,-15)+piece('T3',1430,46,130,gold,16)+
      piece('b',1190,382,174,violet,-10)+piece('V3',950,696,158,red,6)+piece('d',1422,764,139,pink,23)+'</g>';
  }
  const styles={phones,ribbons,heart,poster,pieces:frame,corners:frame,scatter:frame};
  function show(key){
    scene.className=key;
    art.innerHTML=styles[key](key);
    for(const tab of tabs)tab.setAttribute('aria-pressed',tab.dataset.art===key);
  }
  for(const tab of tabs)tab.onclick=()=>show(tab.dataset.art);
  function lobby(){
    document.body.className='show-lobby';
    $('.lobby').setAttribute('aria-hidden','false');
    $('header').inert=false;
    $('#back').focus();
  }
  $('.new').onclick=()=>{
    $('article').inert=true;
    $('header').inert=true;
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return lobby();
    document.body.className='leaving';
    setTimeout(lobby,370);
  };
  $('#back').onclick=()=>{
    document.body.className='';
    $('.lobby').setAttribute('aria-hidden','true');
    $('article').inert=false;
    $('.new').focus({preventScroll:true});
  };
  $('.trailer').onclick=()=>{dialog.showModal();$('video').play().catch(()=>{})};
  $('dialog button').onclick=()=>dialog.close();
  dialog.onclose=()=>$('video').pause();
  document.onkeydown=e=>{
    if(dialog.open||$('header').inert)return;
    if(document.body.classList.contains('show-lobby')){
      if(e.key==='Escape')$('#back').click();
    }else if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
      const i=tabs.findIndex(el=>el.dataset.art===scene.className);
      const tab=tabs[(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
      tab.click();
      tab.focus({preventScroll:true});
      e.preventDefault();
    }
  };
  const main=$('main');
  new ResizeObserver(()=>scene.style.setProperty('--fit',Math.min(main.clientWidth/1440,main.clientHeight/810))).observe(main);
  show('scatter');
})();
