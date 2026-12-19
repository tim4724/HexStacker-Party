// Run with Node. The resulting review file works offline, including its typeface.
// data.json holds the boards, results and moves the game's engine once dealt these
// studies. They are frozen: the studies do not follow the game.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const path = name => new URL(name, import.meta.url);
const read = name => readFileSync(path(name), 'utf8');
const { still: data, motion } = JSON.parse(read('data.json'));
const font = '../../../public/shared/fonts/';
const html = read('index.html')
  .replace('/*license*/', () => '/* ' + read(font + 'OFL-Baloo2.txt') + ' */')
  .replace('FONT_DATA', readFileSync(path(font + 'Baloo2-latin.woff2')).toString('base64'))
  .replace('/*studies*/', () => 'const data = ' + JSON.stringify(data) + ';\n' +
    ['art.js','game.js','screens.js','review.js'].map(read).join('\n'));
mkdirSync(path('../shots/'), {recursive:true});
writeFileSync(path('../shots/hex-studies.html'), html);

// Two beats of the same gesture, starting from a full and an empty pocket.
const demo = motion.demo.map(moves => moves.slice(0,2));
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
  .replace('/*studies*/', () => 'const data = ' + JSON.stringify({...data,...motion}) + ';\n' +
    ['art.js','game.js','screens.js','ink.js','midnight.js'].map(read).join('\n'));
writeFileSync(path('../shots/midnight.html'),midnight);

// Keep review links stable while comparing layout options.
for(const [file,layout] of [['board-first','focus'],['hold-next','grouped']]) {
  const option = `<option value="${layout}"`;
  writeFileSync(path('../shots/'+file+'.html'),midnight.replace(option+'>',option+' selected>'));
}
