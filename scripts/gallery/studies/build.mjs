// Run with Node. The resulting review file works offline, including its typeface.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { GalleryFixtures: fixtures } = require('../../../server/GalleryFixtures.js');
const { PIECES } = require('../../../server/Piece.js');
const { PIECE_TYPE_TO_ID } = require('../../../server/constants.js');
const qr = require('../../../public/shared/qrcode-generator.js')(0, 'M');
qr.addData(fixtures.JOIN.qrText);
qr.make();
const size = qr.getModuleCount();
let modules = '';
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    if (qr.isDark(y, x)) modules += 'M' + x + ' ' + y + 'h1v1h-1Z';
  }
}
const data = {
  qr: { size, modules }, pieces: PIECES, types: PIECE_TYPE_TO_ID,
  roster: fixtures.roster(8), results: fixtures.results(4).results,
  games: Object.fromEntries(['2p','4p','8p'].map(id =>
    [id, fixtures.gameSnapshot(fixtures.gameVariant(id))]))
};
const path = name => new URL(name, import.meta.url);
const read = name => readFileSync(path(name), 'utf8');
const font = '../../../public/shared/fonts/';
const html = read('index.html')
  .replace('/*license*/', () => '/* ' + read(font + 'OFL-Baloo2.txt') + ' */')
  .replace('FONT_DATA', readFileSync(path(font + 'Baloo2-latin.woff2')).toString('base64'))
  .replace('/*studies*/', () => 'const data = ' + JSON.stringify(data) + ';\n' +
    ['art.js','game.js','screens.js','review.js'].map(read).join('\n'));
mkdirSync(path('../shots/'), {recursive:true});
writeFileSync(path('../shots/hex-studies.html'), html);

// Two beats of the same gesture, starting from a full and an empty pocket.
// Keep the original three previews and seed the unseen end of the queue.
const { PlayerBoard } = require('../../../server/PlayerBoard.js');
const { BUFFER_ROWS, GARBAGE_DELAY_MS, GARBAGE_TABLE } = require('../../../server/constants.js');
function sample(p, actions, incoming=0) {
  const b = new PlayerBoard(p.id, 4207);
  b.grid.splice(BUFFER_ROWS, p.grid.length, ...structuredClone(p.grid));
  b.nextPieces.unshift(p.currentPiece.type, ...p.nextPieces);
  b.holdPiece = p.holdPiece;
  b.spawnPiece();
  if (incoming) b.addPendingGarbage(incoming,6);
  return actions.map(action => {
    b[action]();
    const { grid, ghost, holdPiece, currentPiece, nextPieces } = b.getState();
    return structuredClone({ grid, ghost: {...ghost, typeId:currentPiece.typeId},
      holdPiece, currentPiece, nextPieces });
  });
}
const demo = data.games['4p'].players.slice(0,2).map(p=>sample(p,['hold','hardDrop']));
const demoPage = (template,scripts) => template
  .replace('/*license*/', () => '/* ' + read(font + 'OFL-Baloo2.txt') + ' */')
  .replace('FONT_DATA', readFileSync(path(font + 'Baloo2-latin.woff2')).toString('base64'))
  .replace('/*studies*/', () => 'const data = ' + JSON.stringify({...data,demo}) + ';\n' +
    ['art.js','game.js','screens.js',...scripts,'demo.js'].map(read).join('\n'));
const template = read('pocket.html');
writeFileSync(path('../shots/pocket.html'), demoPage(template,['pocket.js']));
const ink = template.replaceAll('Pocket','Ink')
  .replace(/<nav aria-label="Style">.*?<\/nav>/, '<nav aria-label="Style"><button data-art="ink">Ink</button><button data-art="click">Original Click</button></nav>');
writeFileSync(path('../shots/ink.html'), demoPage(ink,['ink.js']));
const styles = ink.replaceAll('HexStacker Party · Ink','HexStacker Party · Style studies')
  .replace('<span>/ Ink</span>', '<span>/ Styles</span>')
  .replace('<button data-art="click">Original Click</button>', '')
  .replace('<button data-art="ink">', '<button data-art="pool">Poolside</button><button data-art="pin">Pinball</button><button data-art="metro">Metro</button><button data-art="ink">');
writeFileSync(path('../shots/styles.html'),demoPage(styles,['ink.js','styles.js']));

// Sample a real triple for the motion preview. The centre column stays
// empty until the vertical I3 lands. No game code runs in the review page.
function tripleSample() {
  const b = new PlayerBoard(0,4207);
  const p = structuredClone(data.games['4p'].players[0]);
  for (const [r,row] of p.grid.entries()) {
    row[4] = 0;
    if (r >= 12) row.forEach((v,c) => { if (!v && c !== 4) row[c] = 1 + c % 6; });
  }
  b.grid.splice(BUFFER_ROWS,p.grid.length,...p.grid);
  b.lines = p.lines;
  b.holdPiece = p.holdPiece;
  b.nextPieces.unshift('I3',...p.nextPieces);
  b.spawnPiece();
  b.rotateCW();
  const state = () => {
    const s = b.getState();
    return structuredClone({...s,id:0,ghost:{...s.ghost,typeId:s.currentPiece.typeId}});
  };
  const before = state();
  const result = b.hardDrop();
  if (result.linesCleared !== 3) throw Error('Expected a triple clear');
  b.tick(500);
  return {before,after:state(),clear:result.clearCells};
}
const moves = data.games['4p'].players.slice(0,2).map((p,i)=>[...demo[i],...sample(p,['hardDrop'])]);
const standings = Object.fromEntries([2,4,8].map(n=>[n+'p',fixtures.results(n).results]));
const records = Object.fromEntries([2,4,8].map(n=>[n+'p',fixtures.localBoard(n)]));
// Use a lower starting stack for the attack so the raised rows and the
// next falling piece are both visible after the scripted lock.
const receiver = structuredClone(data.games['4p'].players[1]);
const rows = GARBAGE_TABLE[3];
receiver.grid = receiver.grid.slice(0,-rows);
for (let i=0;i<rows;i++) receiver.grid.unshift(receiver.grid[0].map(()=>0));
// The two- and eight-player samples already have a pending attack.
// Bake both ways to lock the piece, with or without a preceding swap.
receiver.ghost.blocks.forEach(cell=>{ cell[1]+=rows; });
const attackSample = { rows, delay:GARBAGE_DELAY_MS, receiver,
  moves: [...sample(receiver,['hold','hardDrop'],rows), ...sample(receiver,['hardDrop'],rows)] };
// Fontsource variable Latin subsets. Include the licenses in the offline file.
const extraFaces = [
  ['outfit', font+'Outfit.woff2', font+'OFL-Outfit.txt'],
  ['space-grotesk', 'fonts/space-grotesk.woff2', 'fonts/space-grotesk-LICENSE.txt']
].map(([face,file,license])=>{
  const bytes=readFileSync(path(file)).toString('base64');
  return '/* '+read(license)+' */\n'+
    '@font-face{font-family:'+face+';src:url(data:font/woff2;base64,'+bytes+');font-weight:'+
    (face==='outfit'?'100 900':'300 700')+'}';
}).join('\n');
const midnight = read('midnight.html')
  .replace('/*extraFaces*/', () => extraFaces)
  .replace('/*license*/', () => '/* ' + read(font + 'OFL-Baloo2.txt') + ' */')
  .replace('FONT_DATA', readFileSync(path(font + 'Baloo2-latin.woff2')).toString('base64'))
  .replace('/*studies*/', () => 'const data = ' + JSON.stringify({...data,demo:moves,standings,records,attackSample,triple:tripleSample()}) + ';\n' +
    ['art.js','game.js','screens.js','ink.js','midnight.js'].map(read).join('\n'));
writeFileSync(path('../shots/midnight.html'),midnight);

// Keep review links stable while comparing layout options.
for(const [file,layout] of [['board-first','focus'],['hold-next','grouped']]) {
  const option = `<option value="${layout}"`;
  writeFileSync(path('../shots/'+file+'.html'),midnight.replace(option+'>',option+' selected>'));
}
