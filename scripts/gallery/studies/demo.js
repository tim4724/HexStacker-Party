const comic=typeof inkScene==='function';
const initialArt=typeof styleScene==='function'?'pool':comic?'ink':'stickers';
const $=id=>document.getElementById(id);
let view='4p', art=initialArt, beat=0;
function render() {
  const playing=Boolean(data.games[view]), original=art==='click';
  document.querySelectorAll('button[data-view],button[data-art]').forEach(b=>{
    b.setAttribute('aria-pressed',String(b.dataset.view===view||b.dataset.art===art));
  });
  if(art==='ink') $('stage').innerHTML=inkScene(view,beat);
  else if(original) $('stage').innerHTML=scene(0,view);
  else if(typeof styleScene==='function') $('stage').innerHTML=styleScene(art,view,beat);
  else $('stage').innerHTML=toyScene(view,art,beat);
  $('demo').hidden=!playing||original;
  $('action').textContent=['Try Hold ↑','Drop ↓','Reset'][beat];
  $('explain').textContent=[
    'Emma has a piece saved. Jake’s Hold slot is empty. Try Hold on both boards.',
    'Emma swapped pieces. Jake saved his first piece, so the first piece in Next came into play.',
    'Both queues moved forward. The saved pieces stayed in Hold.'
  ][beat];
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b) return;
  if(b.id==='action') beat=(beat+1)%3;
  if(b.dataset.view) {view=b.dataset.view;beat=0;}
  if(b.dataset.art) {art=b.dataset.art;if(art==='click') beat=0;}
  render();
  if(b.id==='action'&&beat&&!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for(const n of [0,1]) {
      const lane=$('lane'+n);
      const moving=lane.querySelector(beat===1?'.stored':'.queued');
      moving.animate(beat===1?
        [{transform:'translateY(-13px)'},{transform:'translateY(5px)',offset:.6},{transform:'none'}]:
        [{transform:view==='2p'?'translateY(26px)':'translateX(26px)',opacity:.4},{transform:'none',opacity:1}],
        {duration:280,easing:'ease-out'});
    }
  }
});
$('views').innerHTML=Object.entries(screens).map(([v,s])=>`<button data-view="${v}">${s}</button>`).join('');
render();
