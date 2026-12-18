// node scripts/gallery/studies/accents.mjs
// Capture the real web screens once per accent, with all other colours fixed.
import {chromium} from 'playwright';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {once} from 'node:events';
const {server}=createRequire(import.meta.url)('../../../server/index.js');
const here=name=>new URL(name,import.meta.url);
const colors={Cream:'#fff5df',Coral:'#ff7666',Mint:'#40dfc7',Yellow:'#ffcf55'};
const scenes=[
  ['Welcome','welcome'],['Lobby','lobby'],['AirConsole','airconsole-lobby'],
  ['Results','results'],['Phone','lobby-host']
];
const browser=await chromium.launch();
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const shots=Object.fromEntries(scenes.map(([name])=>[name,{}]));
  await Promise.all(scenes.map(async ([name,scenario])=>{
    const phone=name==='Phone';
    const page=await browser.newPage({
      viewport:phone?{width:390,height:844}:{width:1440,height:810},
      deviceScaleFactor:phone?2:1, reducedMotion:'reduce'
    });
    try {
      await page.goto(origin+(phone?'/ABCD':'/')+'?test=1&bg=1&scenario='+scenario+
        '&players=4&host=0&lang=en&seed=7&color=5&highscores=1');
      await page.evaluate(async ()=>{
        await document.fonts.ready;
        await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations===1)
          .map(a=>a.finished.catch(()=>{})));
      });
      // Static review only. The controller fixture uses a temporary local port.
      if(phone)await page.locator('#lobby-join-url').evaluate(el=>el.textContent='hexstacker.com/ABCD');
      const images=shots[name];
      for(const [key,value] of Object.entries(colors)){
        await page.evaluate(c=>document.body.style.setProperty('--action-color',c),value);
        images[key]='data:image/png;base64,'+(await page.screenshot({animations:'disabled'})).toString('base64');
      }
    } finally { await page.close(); }
  }));
  const html=readFileSync(here('accents.html'),'utf8').replace('/*DATA*/',()=>
    'const colors='+JSON.stringify(colors)+',shots='+JSON.stringify(shots)+';');
  mkdirSync(here('../shots/'),{recursive:true});
  writeFileSync(here('../shots/accents.html'),html);
} finally {
  server.close();
  await browser.close();
}
