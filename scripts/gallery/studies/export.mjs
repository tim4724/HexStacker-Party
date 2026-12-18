// Optional export and offline smoke check. Run build.mjs first.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = new URL('../shots/', import.meta.url);
const file = name=>fileURLToPath(new URL(name,here));
const browser=await chromium.launch();
try {
  const page=await browser.newPage({viewport:{width:1900,height:960}});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(new URL('hex-studies.html',here).href);
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:file('hex-overview.png'),fullPage:true});
  for(const key of ['lobby','2p','4p','8p','phones','results','title']) {
    await page.locator('[data-key="'+key+'"]').click();
    await page.waitForSelector('main[data-view="'+key+'"]');
    await page.locator('main').screenshot({path:file('hex-'+key+'.png')});
    errors.push(...await page.evaluate(()=>{
      const svg=[...document.querySelectorAll('main svg')];
      const issues=[];
      for(const s of svg) {
        for(const ref of s.querySelectorAll('use')) {
          if(!s.querySelector(ref.getAttribute('href'))) issues.push(ref.outerHTML);
        }
        for(const el of s.querySelectorAll('text')) {
          const b=el.getBoundingClientRect(),r=s.getBoundingClientRect();
          if(b.x<r.x||b.y<r.y||b.right>r.right||b.bottom>r.bottom) issues.push(el.outerHTML);
        }
      }
      return issues;
    }));
  }
  await page.locator('.preview').first().click();
  await page.waitForSelector('dialog[open]');
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('#zoomtitle1-logo',{state:'attached'});
  await page.keyboard.press('ArrowDown');
  await page.waitForSelector('#zoomlobby1-logo',{state:'attached'});
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog',{state:'hidden'});
  await page.setViewportSize({width:390,height:844});
  await page.locator('[data-key="overview"]').click();
  await page.waitForSelector('main[data-view="overview"]');
  if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)) errors.push('Mobile overflow');
  if(errors.length) throw Error(errors.join('\n'));
  await page.evaluate(()=>{
    document.querySelector('main').replaceChildren();
    document.querySelector('#large').replaceChildren();
    for(const [a,b] of [['title','4p'],['lobby','phones'],['2p','8p'],['results',null]]) {
      const article=document.createElement('article');
      article.innerHTML='<h1>HexStacker Party &nbsp; / &nbsp; '+screens[a]+(b?' &amp; '+screens[b]:'')+'</h1><div>'+
        styles.map((t,i)=>'<section><h2>'+t.name+'</h2>'+scene(i,a)+(b?scene(i,b):'<p>'+t.idea+'</p>')+'</section>').join('')+'</div>';
      document.body.append(article);
    }
  });
  await page.pdf({path:file('hex-studies.pdf'),preferCSSPageSize:true,printBackground:true});
  console.log('Checked 21 studies, zoom controls and mobile width');
} finally { await browser.close(); }
