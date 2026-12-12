// node build-web.js → docs/index.html（全部インラインの1ファイル）
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const result = await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  format: 'iife',
  target: ['es2022', 'safari15'],
  minify: true,
  write: false,
  legalComments: 'inline',
});
const banner = '/*! Ripple Overdrive | 同梱：Trystero 0.22.0 (MIT, Dan Motzenbecker), @noble/secp256k1 (MIT, Paul Miller) */\n';
const js = banner + result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('src/style.css', 'utf8');
const html = readFileSync('src/template.html', 'utf8')
  .replace('/*CSS*/', () => css)
  .replace('/*JS*/', () => js);
if (/\.innerHTML|insertAdjacentHTML|outerHTML/.test(readFileSync('src/app.js', 'utf8'))) throw new Error('app.js で innerHTML を使わないこと');
mkdirSync('docs', { recursive: true });
writeFileSync('docs/index.html', html);
writeFileSync('docs/.nojekyll', '');
console.log('docs/index.html', (html.length / 1024).toFixed(1) + ' KB');
