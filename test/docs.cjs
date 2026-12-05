// Fails when README.md drifts from the code it describes: key bindings, npm scripts and the project layout.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const readme = read('README.md'), game = read('src/game.js'), pkg = JSON.parse(read('package.json'));
let fails = 0;
const check = (name, fn) => { try { fn(); console.log(`  ok   ${name}`); } catch (e) { fails++; console.log(`  FAIL ${name}\n       ${e.message}`); } };

check('controls table matches KEYMAP', () => {
  const group = act => ['left', 'right', 'up', 'down'].includes(act) ? 'move' : act;
  const inCode = {};
  for (const [, code, act] of game.match(/const KEYMAP = \{([^}]*)\}/)[1].matchAll(/(\w+):'(\w+)'/g)) (inCode[group(act)] = inCode[group(act)] || []).push(code);
  const codesOf = k => k === 'WASD' ? ['KeyW', 'KeyA', 'KeyS', 'KeyD'] : [{ Space:'Space', Enter:'Enter', Esc:'Escape' }[k] || 'Key' + k];
  const rows = { Walk:'move', Jump:'jump', Puke:'fire', 'Snot rocket':'snot', Fart:'fart', 'Start and pause':'start' };
  const inReadme = {};
  for (const line of readme.split('\n').filter(l => l.startsWith('| ') && l.split('|').length === 6)) {
    const [, , keys, , action] = line.split('|').map(s => s.trim());
    const row = Object.keys(rows).find(label => action.startsWith(label));
    if (!row) continue;
    const codes = [...keys.matchAll(/`([^`]+)`/g)].flatMap(([, k]) => codesOf(k));
    if (keys.includes('Arrow keys')) codes.push('ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown');
    inReadme[rows[row]] = codes;
  }
  const norm = list => [...new Set(list || [])].sort().join(' ');
  for (const act of new Set([...Object.keys(inCode), ...Object.keys(inReadme)]))
    assert.strictEqual(norm(inReadme[act]), norm(inCode[act]), `"${act}": README has [${norm(inReadme[act])}], KEYMAP has [${norm(inCode[act])}]`);
  assert.ok(/\| +\| `M` \|/.test(readme) && /e\.code === 'KeyM'/.test(game), 'README and game.js must both bind M to sound');
});

check('every npm script is documented, and every documented one exists', () => {
  const documented = new Set([...readme.matchAll(/^npm (?:run )?([\w:]+)/gm)].map(m => m[1]).filter(s => s !== 'install'));
  for (const s of Object.keys(pkg.scripts)) assert.ok(documented.has(s), `package.json script "${s}" is missing from README`);
  for (const s of documented) assert.ok(pkg.scripts[s], `README mentions "npm run ${s}", which package.json doesn't have`);
});

check('project layout lists exactly the files that exist', () => {
  const block = readme.split('### Project layout')[1].split('```')[1];
  let dir = '';
  const listed = new Set();
  for (const line of block.split('\n')) {
    const m = line.match(/^(\s*)([\w.]+\/?)\s/) || line.match(/^(\s*)([\w.]+\/)$/);
    if (!m) continue;
    if (m[2].endsWith('/')) { dir = m[2]; continue; }
    listed.add(m[1] ? dir + m[2] : m[2]);
  }
  const actual = new Set(['build.mjs', 'index.html', ...fs.readdirSync(path.join(root, 'src')).map(f => 'src/' + f),
    ...fs.readdirSync(path.join(root, 'test')).filter(f => f.endsWith('.cjs')).map(f => 'test/' + f)]);
  for (const f of listed) assert.ok(actual.has(f), `README lists ${f}, which doesn't exist`);
  for (const f of actual) assert.ok(listed.has(f), `${f} exists but README's project layout doesn't list it`);
});

check('floors table matches LEVELS', () => {
  const inCode = [...game.matchAll(/label:'([^']+)',\s*name:'([^']+)'/g)].map(([, label, name]) => ({
    label: label === 'RF' ? 'Roof' : label,
    name: name.toLowerCase(),
  }));
  const section = readme.split('## The floors')[1].split('\n\nEvery floor')[0];
  const inReadme = section.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| Floor') && !l.startsWith('| ---')).map(l => {
    const [, floor, setting] = l.split('|').map(s => s.trim());
    const m = setting.match(/\*\*([^*]+)\*\*/);
    return { label: floor, name: (m ? m[1] : setting).toLowerCase() };
  });
  assert.deepStrictEqual(inReadme, inCode, 'README floors table drifted from LEVELS in src/game.js');
});

check('index.html is up to date with src/', () => {
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'hmvp-'));
  try {
    const out = path.join(tmp, 'index.html');
    require('child_process').execFileSync(process.execPath, [path.join(root, 'build.mjs'), out]);
    assert.strictEqual(read('index.html'), fs.readFileSync(out, 'utf8'), 'index.html is stale; run `npm run build`');
  } finally { fs.rmSync(tmp, { recursive:true, force:true }); }
});

console.log(fails ? `Docs checks: ${fails} failing.` : 'Docs checks passed.');
process.exit(fails ? 1 : 0);
