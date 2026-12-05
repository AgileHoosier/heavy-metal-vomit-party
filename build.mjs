import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const src = f => readFileSync(new URL(`./src/${f}`, import.meta.url), 'utf8');
const js = ['art.js', 'audio.js', 'game.js', 'demo.js', 'render.js'].map(src).join('\n');
const out = process.argv[2] ? resolve(process.argv[2]) : new URL('./index.html', import.meta.url);
writeFileSync(out, src('shell.html').replace('/*__SCRIPT__*/', () => js));
if (!process.argv[2]) console.log('Built index.html');
