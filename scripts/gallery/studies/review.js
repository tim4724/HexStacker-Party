const screens={title:'Welcome',lobby:'Lobby','2p':'Two players','4p':'Four players','8p':'Eight players',phones:'Controllers',results:'Results'};
const byId=id=>document.getElementById(id);
const dialog=document.querySelector('dialog'), nav=document.querySelector('nav');
const groups={overview:['title','4p'],...Object.fromEntries(Object.keys(screens).map(k=>[k,[k]]))};
let current='overview',style=0,detail='4p';
function render() {
  const [key,which,num]=location.hash.slice(1).split('/');
  current=Object.hasOwn(groups,key)?key:'overview';
  const open=Object.hasOwn(screens,which)&&/^[012]$/.test(num);
  if(open) {
    detail=which;
    style=Number(num);
    byId('which').textContent=styles[style].name+' · '+screens[detail];
    byId('large').innerHTML=scene(style,detail,'zoom');
    if(!dialog.open) dialog.showModal();
  } else if(dialog.open) dialog.close();
  const main=document.querySelector('main');
  if(main.dataset.view===current) return;
  main.dataset.view=current;
  nav.innerHTML=Object.keys(groups).map(k=>
    `<button data-key="${k}" aria-pressed="${k===current}">${screens[k]||'Overview'}</button>`).join('');
  main.innerHTML=styles.map((t,i)=>`<section><h2>${t.name}</h2>`+
    groups[current].map(k=>`<button class="preview" data-id="${i}" data-screen="${k}" aria-label="Enlarge ${t.name} · ${screens[k]}">${scene(i,k)}</button>`).join('')+
    `<p>${t.idea}</p></section>`).join('');
}
function enlarge(i,k) { location.hash=current+'/'+k+'/'+i; }
function step(ds,dk) {
  const keys=Object.keys(screens);
  enlarge((style+ds+3)%3,keys[(keys.indexOf(detail)+dk+keys.length)%keys.length]);
}
nav.onclick=e=>{if(e.target.dataset.key) location.hash=e.target.dataset.key;};
document.querySelector('main').onclick=e=>{
  const b=e.target.closest('button');
  if(b) enlarge(b.dataset.id,b.dataset.screen);
};
byId('enlarge').onclick=()=>enlarge(style,groups[current].at(-1));
byId('prev').onclick=()=>step(-1,0);
byId('next').onclick=()=>step(1,0);
byId('up').onclick=()=>step(0,-1);
byId('down').onclick=()=>step(0,1);
byId('close').onclick=()=>dialog.close();
dialog.onclose=()=>{location.hash=current;};
dialog.onkeydown=e=>{
  const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
  if(delta){e.preventDefault();step(...delta);}
};
window.onhashchange=render;
render();
