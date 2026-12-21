'use strict';

// Draw the shared caption and lighting layers at export resolution.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const dir = path.join(__dirname, '../output/raw/trailer/selected');
const uri = (name, type) => 'data:' + type + ';base64,' +
  fs.readFileSync(path.resolve(__dirname, name)).toString('base64');

async function capture() {
  fs.mkdirSync(dir, {recursive:true});
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const name = process.env.AD_ROOM || 'midnight';
    const rooms = ['midnight', 'coast', 'arcade', 'cabin', 'library'];
    if (!rooms.includes(name)) throw Error('Unknown AD_ROOM');
    const room = uri(name === 'midnight' ? 'room.svg' : 'rooms/' + name + '.svg', 'image/svg+xml');
    const font = uri('../../../public/shared/fonts/Outfit.woff2','font/woff2');
    await page.setContent(`<style>@font-face{font-family:Outfit;src:url(${font});font-weight:100 900}</style>
      <canvas></canvas><script>
      const ctx=document.querySelector('canvas').getContext('2d');
      const rooms=${JSON.stringify(rooms)}, art={${name}: new Image()};
      </script>`);
    await page.addScriptTag({path:path.join(__dirname,'presentation.js')});
    await page.evaluate(async ({room,name}) => {
      selected.room = rooms.indexOf(name);
      art[name].src = room;
      await Promise.all([art[name].decode(), document.fonts.load('800 80px Outfit')]);
    }, {room,name});
    function write(name, url) {
      fs.writeFileSync(path.join(dir,name+'.png'), Buffer.from(url.split(',')[1],'base64'));
    }
    for (const [i,name] of [[0,'scan'],[1,'control'],[3,'group'],[4,'link']]) {
      const png = await page.evaluate(i => {
        ctx.canvas.width = 2160;
        ctx.canvas.height = 320;
        ctx.scale(2,2);
        ctx.translate(540-960,80-(i===4?750:902));
        caption(i,1,selected,false);
        return ctx.canvas.toDataURL();
      },i);
      write(name, png);
    }
    // Sample the slow lighting changes at 5 Hz. The camera, screens and
    // handsets still run at 60 Hz. Only the two room shots need layers.
    for (const [first,last] of [[0,336],[1356,1560]]) {
      for (let frame=first;frame<=last;frame+=12) {
        const png = await page.evaluate(frame => {
          ctx.canvas.width=2880;
          ctx.canvas.height=1620;
          ctx.scale(1.5,1.5);
          drawRoom(frame/60, selected);
          return ctx.canvas.toDataURL();
        },frame);
        write('room-'+frame,png);
      }
    }
  } finally { await browser.close(); }
}
capture().catch(err=>{console.error(err);process.exitCode=1});
