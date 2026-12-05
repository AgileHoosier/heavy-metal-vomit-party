// Regression tests for fixed bugs. Each test is named after its finding ID.
// Run against another build with: HMVP_HTML=/path/to/index.html node test/regress.cjs
const assert = require('assert');

const audio = { ctx:null, sources:0 };
const node = () => {
  const store = {};
  return new Proxy(function () {}, {
    get(t, k) { if (k === Symbol.toPrimitive) return () => 0; if (k === 'then') return undefined; if (!(k in store)) store[k] = node(); return store[k]; },
    set(t, k, v) { store[k] = v; return true; },
    apply() { return node(); },
  });
};
global.AudioContext = function () {
  const base = { state:'running', currentTime:0, sampleRate:0, destination:node(),
    createOscillator() { audio.sources++; return node(); }, createBufferSource() { audio.sources++; return node(); },
    resume() { return { catch() {} }; }, suspend() { return { catch() {} }; } };
  const ctx = new Proxy(base, { get(t, k) { if (!(k in t)) t[k] = () => node(); return t[k]; } });
  audio.ctx = base; return ctx;
};
global.setInterval = () => 0;

const { G, step, game, peek, els, events } = require('./headless.cjs');
const T = 16, GROUND = 208;

const combos = L => (L.slots || []).reduce((acc, sl) => acc.flatMap(p => sl.variants.map((_, v) => [...p, v])), [[]]);
const quiet = (n, keys) => { for (let i = 0; i < n; i++) step(keys); };
const drawn = (fn, pick = 'text') => { const out = []; peek(`globalThis.__orig = ${pick}; ${pick} = function (...a) { globalThis.__rec(a); return globalThis.__orig.apply(this, a); }`); global.__rec = a => out.push(a); try { fn(); } finally { peek(`${pick} = globalThis.__orig`); } return out; };

const tests = {
  'R1 checkpoint respawn has no frame-1 or grace-window ambush (and keeps enemies ahead, CR4)'() {
    const bad = [];
    for (const id of ['b1', 'f1', 'f2', 'f3', 'rf']) {
      G.goto(id, { seed:1 });
      for (const pick of combos(G.L)) {
        G.goto(id, { seed:1, pick });
        const n = G.L.checks.length;
        for (let k = 1; k < n; k++) {
          G.goto(id, { seed:1, pick });
          peek(`cpIndex = ${k}; resetLevel(true); state = 'play'; stateT = 0;`);
          const hearts = G.P.hearts, sx = G.P.x;
          step();
          const near = G.enemies.filter(e => Math.abs(e.x + e.w / 2 - (sx + 6)) < 48);
          if (near.length) bad.push(`${id} ${pick} CP${k}: ${near.map(e => e.type).join(',')} within 48px on frame 1`);
          for (let i = 0; i < 95 && G.state === 'play'; i++) step();
          if (G.P.hearts < hearts) bad.push(`${id} ${pick} CP${k}: hit within 95 frames of respawn`);
        }
      }
    }
    assert.deepStrictEqual(bad, []);
    G.goto('f1', { seed:1 }); peek(`cpIndex = 3; resetLevel(true);`);
    const ahead = peek('spawns').filter(s => s.x > G.P.x + 48);
    assert.ok(ahead.length && ahead.every(s => !s.done), 'CR4: spawns ahead of the checkpoint must still be pending');
  },

  'R2 suspended AudioContext queues no audio sources during demo play'() {
    peek('auInit()'); assert.ok(audio.ctx, 'mock AudioContext was created');
    audio.ctx.state = 'suspended'; audio.ctx.currentTime = 0; audio.sources = 0;
    G.goto('b1', { seed:3 }); G.setDemo(true); peek('playSong(L.song)');
    for (let i = 0; i < 1800; i++) { G.update(); if (i % 2 === 0) peek('sched()'); }
    G.setDemo(false);
    const queued = audio.sources;
    audio.ctx.state = 'running'; peek(`sfx('select')`);
    assert.ok(audio.sources > queued, 'sanity: a running context does create sources');
    assert.strictEqual(queued, 0, `${queued} sources queued on a suspended context`);
  },

  'R3 multi-touch across title->scene leaves no stuck touch.start'() {
    G.goto('b1', { seed:1 });
    G.state = 'title'; events.el('screen', 'pointerdown', { pointerId:1 });
    G.state = 'scene'; events.el('screen', 'pointerdown', { pointerId:2 });
    events.window('pointerup', { pointerId:1 }); events.window('pointerup', { pointerId:2 });
    assert.strictEqual(peek('touch.start'), 0, 'touch.start stuck at 1');
    assert.strictEqual(peek('touch.jump'), 0, 'touch.jump stuck at 1');
  },

  'R4 SOUND, CRT and FULLSCREEN buttons hand focus back to the game screen (CR3)'() {
    for (const id of ['snd', 'crt', 'fs']) {
      const before = els.screen.focusCount;
      events.el(id, 'click'); events.el(id, 'click');
      assert.ok(els.screen.focusCount > before, `#${id} click left focus on the button`);
    }
  },

  'R5 purged enemy away from TVs shows one steady dialogue line'() {
    G.goto('b1', { seed:1 });
    let x = null; for (let c = 10; c < G.L.cols - 10 && x === null; c++) if (!peek(`nearestTV(${c * T}, 400)`)) x = c * T;
    assert.ok(x !== null, 'found a spot with no TV in range');
    peek(`enemies.length = 0; dazed.length = 0; P.x = ${x - 150}; cam = ${x - 160}; { const e = makeEnemy('pusher', ${x}); e.y = ${GROUND} - e.h; killEnemy(e); }`);
    const lines = new Set();
    for (let t = 0; t < 80; t++) {
      peek('updateDazed()');
      const d = G.dazed[0]; if (!d || d.t <= 10) continue;
      for (const [s] of drawn(() => peek('drawDazed(dazed[0], cam)'))) lines.add(s);
    }
    assert.ok(lines.size >= 1, 'a line was drawn');
    assert.strictEqual(lines.size, 1, `dialogue strobed through ${[...lines].join(' / ')}`);
  },

  'R6 Glory One phase-2 second spotlight tracks the player after a slow first strike'() {
    G.goto('rf', { seed:1 });
    const AX = G.L.arena * T;
    peek(`camLock = true; cam = ${AX}; enemies.length = 0; boss.state = 'spot'; boss.t = 0; boss.phase = 2; boss.x = boss.tx = ${AX + 300}; boss.y = 40;`);
    G.P.x = AX + 10; G.P.y = GROUND - G.P.h;
    let moved = false, lockDist = null;
    for (let i = 0; i < 400 && lockDist === null; i++) {
      G.P.inv = 999; peek('enemies.length = 0; sticks.length = 0;');
      const S = G.boss.spot, wasLocked = S && S.lock;
      peek('updateBoss()');
      const S2 = G.boss.spot;
      if (!S2) break;
      if (!moved && S2.strikes === 1) { G.P.x = AX + 290; moved = true; }
      else if (moved && !wasLocked && S2.lock) lockDist = Math.abs(S2.x - (G.P.x + G.P.w / 2));
    }
    assert.ok(moved, 'first strike completed');
    assert.ok(lockDist !== null, 'second strike locked');
    assert.ok(lockDist < 8, `second strike locked ${lockDist.toFixed(1)}px from the player`);
  },

  'R7 2F air-guitar shockwave travels along the one-way shelf'() {
    G.goto('f2', { seed:1 });
    assert.strictEqual(G.tile(81, 10), 3, 'col 81 row 10 is a one-way shelf');
    const top = 10 * T;
    peek(`waves.length = 0; waves.push({ x:${82 * T} + 6 - 8 - 7, y:${top} - 12, w:14, h:12, vx:-2.6, life:80, ground:${top} });`);
    G.P.x = 40; G.P.inv = 999;
    peek('updateWaves()'); peek('updateWaves()');
    assert.strictEqual(peek('waves.length'), 1, 'shockwave died on its first frames on the shelf');
  },

  'R8 enemies cannot walk left out of the locked roof arena'() {
    G.goto('rf', { seed:1 });
    const AX = G.L.arena * T;
    peek(`camLock = true; cam = ${AX}; enemies.length = 0; boss.state = 'wait';`);
    G.P.x = AX + 260; G.P.y = GROUND - G.P.h;
    for (const [type, dx] of [['pusher', 20], ['mosher', 40], ['pusher', 60]]) peek(`{ const e = makeEnemy('${type}', ${AX + dx}); e.y = ${GROUND} - e.h; e.face = -1; e.vx = -1; enemies.push(e); }`);
    let minX = Infinity;
    for (let i = 0; i < 400; i++) { G.P.inv = 999; G.P.x = AX + 260; for (const e of G.enemies) peek(`updateEnemy(enemies[${G.enemies.indexOf(e)}])`); for (const e of G.enemies) minX = Math.min(minX, e.x); }
    assert.ok(minX >= AX + 2, `an enemy reached x=${minX.toFixed(1)} (arena starts at ${AX})`);
  },

  'R9 a mid-frame player death stops the rest of the frame'() {
    G.goto('b1', { seed:1 });
    const tv = G.tvs[0];
    G.P.x = tv.x + 60; G.P.y = GROUND - G.P.h; G.P.hearts = 1; G.P.inv = 0;
    tv.hp = 1; const score = G.score;
    peek(`enemies.length = 0; blobs.length = 0; { const e = makeEnemy('pusher', P.x); e.y = P.y + P.h - e.h; e.onGround = true; enemies.push(e); }`);
    peek(`blobs.push({ x:${tv.x + 12}, y:${tv.y + 12}, w:8, h:8, vx:0, vy:0, life:60 });`);
    step();
    assert.strictEqual(G.state, 'dying', 'player died');
    assert.strictEqual(tv.on, true, 'TV was destroyed after the player died');
    assert.strictEqual(G.score, score, 'score changed after the player died');
  },

  'R10 tally hides PRESS START while counting, and Start skips the count (CR1)'() {
    G.goto('b1', { seed:1 });
    peek(`state = 'tally'; stateT = 130; tally = 0; clearBonus = 10500; frame = 16;`);
    const prompt = drawn(() => peek('drawTally()')).some(([s]) => s === 'PRESS START');
    assert.ok(!prompt, 'PRESS START shown while the bonus is still counting');
    peek(`stateT = 50; tally = 0;`);
    step(); step({ start:1 });
    assert.strictEqual(peek('tally'), 10500, 'Start during count-up did not finish the tally');
    step(); step({ start:1 });
    assert.strictEqual(G.state, 'floorcard', 'the next Start press did not advance');
  },

  'R11 B1 flood water never sits on top of the amp'() {
    G.goto('b1', { seed:1, pick:[2, 0, 0] });
    const perm = G.puddles.filter(p => p.perm);
    assert.ok(perm.length > 0, 'flood puddles exist');
    const off = perm.filter(p => p.y !== GROUND);
    assert.deepStrictEqual(off.map(p => `col ${p.x / T} y ${p.y}`), []);
  },

  'R12 tab-hide during hit-stop clears buffered presses'() {
    G.goto('b1', { seed:1 });
    quiet(5);
    peek('hitStop = 6;'); step({ jump:1 }); step();
    assert.strictEqual(peek('frozenPress.jump'), 1, 'setup: jump buffered during hit-stop');
    document.hidden = true; events.document('visibilitychange'); document.hidden = false; events.document('visibilitychange');
    assert.strictEqual(G.state, 'pause');
    peek('hitStop = 0;'); step({ start:1 }); step();
    assert.strictEqual(G.state, 'play');
    assert.ok(G.P.vy >= 0, `phantom jump on unpause (vy=${G.P.vy})`);
  },

  'R13 destroying the TV ends a purged guest\'s zap flash'() {
    G.goto('b1', { seed:1 });
    const tv = G.tvs.find(t => t.on);
    peek(`dazed.length = 0; dazed.push({ type:'pusher', x:${tv.x + 10}, y:${GROUND - 32}, w:12, h:32, vx:0, vy:0, face:1, t:0, tv:tvs[${G.tvs.indexOf(tv)}], onGround:true, anim:0, seed:1 });`);
    for (let i = 0; i < 8; i++) peek('updateDazed()');
    assert.ok(G.dazed[0].zap > 0, 'setup: zap started');
    tv.on = false; peek('updateDazed()');
    assert.strictEqual(G.dazed[0].zap, 0, 'zap flash kept going after the TV died');
  },

  'R14 releasing a second key for the same action keeps the first held'() {
    for (const k in G.kbd) G.kbd[k] = 0;
    events.window('keydown', { code:'ArrowRight' }); events.window('keydown', { code:'KeyD' }); events.window('keyup', { code:'KeyD' });
    const held = G.kbd.right;
    events.window('keyup', { code:'ArrowRight' });
    assert.strictEqual(held, 1, 'kbd.right dropped while ArrowRight is still held');
    assert.strictEqual(G.kbd.right, 0, 'kbd.right released after both keys up');
  },

  'R15 roof weathervane crossbar stays on its pole in leftward wind'() {
    G.goto('rf', { seed:1 });
    const vx = 1380, cam = vx - 150;
    for (const w of [-0.5, 0.5]) {
      peek(`wind = ${w};`);
      const bars = drawn(() => peek(`drawProps(${cam})`), 'rect').filter(([x, y, bw, bh, c]) => bw === 24 && bh === 2 && c === '#c8a040');
      assert.strictEqual(bars.length, 1, 'found the crossbar');
      const [bx] = bars[0], px = vx - cam;
      assert.ok(bx <= px && bx + 24 >= px + 2, `wind ${w}: crossbar spans ${bx}..${bx + 24}, pole at ${px}`);
    }
  },

  'R16 no ground prop hangs over an open pit on any floor or slot combo'() {
    const ctx = game.getContext('2d'), bad = [];
    for (const id of ['b1', 'f1', 'f2', 'f3', 'rf']) {
      G.goto(id, { seed:1 });
      const props = peek(`PROPS.${id}`), spans = [];
      for (const d of props) {
        if (d.y !== undefined) { spans.push(null); continue; }
        const cx = d.x - 120, solo = Object.assign({}, d); delete solo.when;
        peek(`globalThis.__keep = PROPS.${id}; PROPS.${id} = [globalThis.__solo];`.replace('globalThis.__solo', JSON.stringify(solo)));
        ctx.clearRect(0, 0, 320, 240); peek(`drawProps(${cx})`); peek(`PROPS.${id} = globalThis.__keep;`);
        const img = ctx.getImageData(0, GROUND - 3, 320, 3).data;
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < img.length; i += 4) if (img[i + 3] >= 200) { const x = (i / 4) % 320; lo = Math.min(lo, x); hi = Math.max(hi, x); }
        spans.push(lo === Infinity ? null : [lo + cx, hi + cx]);
      }
      for (const pick of combos(G.L)) {
        G.goto(id, { seed:1, pick });
        props.forEach((d, i) => {
          const s = spans[i]; if (!s) return;
          if (d.when && !peek(`slotIs(${d.when[0]}, ${d.when[1]})`)) return;
          for (let c = Math.floor(s[0] / T); c <= Math.floor(s[1] / T); c++) if (G.tile(c, 13) === 0) { bad.push(`${id} ${pick} ${d.t}@${d.x} over pit col ${c}`); break; }
        });
      }
    }
    assert.deepStrictEqual([...new Set(bad)], []);
  },

  'R17 fart double-jump keeps full height when Jump is released first'() {
    const run = holdJump => {
      G.goto('f3', { seed:1 });
      peek('enemies.length = 0;');
      G.P.x = 103 * T; G.P.y = 10 * T - G.P.h; G.P.vy = 0;
      quiet(4);
      let minY = G.P.y, fartY = null;
      for (let i = 0; i < 120; i++) {
        peek('enemies.length = 0;'); G.P.inv = 999;
        const keys = { jump:holdJump || i < 12 };
        if (fartY === null && i > 6 && G.P.vy >= -0.5) { keys.fart = 1; fartY = G.P.y; }
        step(keys); minY = Math.min(minY, G.P.y);
      }
      assert.ok(fartY !== null, 'fart fired');
      return { minY, rise:fartY - minY };
    };
    const held = run(true), released = run(false);
    assert.ok(released.rise >= held.rise - 1, `releasing Jump cut the fart boost: rose ${released.rise.toFixed(1)}px vs ${held.rise.toFixed(1)}px held`);
    assert.ok(released.minY + G.P.h <= 5 * T + 2, `fart jump can't reach the row-5 record shelf (minY ${released.minY.toFixed(1)})`);
  },

  'R18 tapping the screen exits demo mode from gameplay'() {
    G.goto('b1', { seed:1 }); G.setDemo(true); G.state = 'play';
    events.el('screen', 'pointerdown', { pointerId:7 });
    const pressedStart = peek('touch.start');
    events.window('pointerup', { pointerId:7 });
    G.setDemo(false);
    assert.strictEqual(pressedStart, 1, 'screen tap during demo play was ignored');
    assert.strictEqual(peek('touch.start'), 0, 'touch.start stuck after release');
  },

  'R19 broadcast pages reveal every item before NEXT or advancing'() {
    G.goto('b1', { seed:1 });
    peek('runScenes(BROADCAST, () => {});');
    const sc = peek('BROADCAST[0]'), itemsT = 30 + (sc.items.length - 1) * 22 + 1, textT = Math.ceil(sc.text.length * 1.6) + 1;
    assert.ok(textT < itemsT, 'setup: text finishes before the last item');
    peek(`stateT = ${textT}; frame = 16;`);
    const next = drawn(() => peek('drawScene()')).some(([s]) => /NEXT/.test(s));
    assert.ok(!next, 'NEXT shown while items are still hidden');
    peek('stateT = 5;'); step(); step({ jump:1 });
    assert.strictEqual(peek('sceneIdx'), 0, 'page skipped');
    assert.ok(peek('stateT') >= itemsT, `fast-forward stopped at ${peek('stateT')} before item 7 (${itemsT})`);
    step(); step({ jump:1 });
    assert.strictEqual(peek('sceneIdx'), 1, 'second press advances');
  },

  'R20 flood water does not kill unengaged enemies offscreen, but still slips stunned ones'() {
    for (const [id, x] of [['b1', 220], ['f1', 460]]) {
      G.goto(id, { seed:1, pick:[2, 0, 0] });
      G.P.x = x; G.P.y = GROUND - G.P.h;
      const s0 = G.score; let freeze = 0;
      for (let i = 0; i < 300; i++) { step(); if (G.hitStop) freeze++; }
      assert.strictEqual(G.score - s0, 0, `${id}: free score with no attack`);
      assert.strictEqual(freeze, 0, `${id}: hit-stop with no attack`);
      assert.strictEqual(peek('dazed.length'), 0, `${id}: an enemy was purged with no attack`);
    }
    G.goto('b1', { seed:1, pick:[2, 0, 0] });
    const p = G.puddles.find(q => q.perm);
    peek(`enemies.length = 0; { const e = makeEnemy('pusher', ${p.x + 2}); e.y = ${p.y} - e.h; e.onGround = true; e.stun = 20; enemies.push(e); }`);
    G.P.x = p.x - 200; const hp = G.enemies[0].hp;
    peek('updateEnemy(enemies[0])');
    assert.ok(G.enemies[0].slip > 0 && G.enemies[0].hp === hp - 1, 'a stunned enemy on flood water should still slip');
  },

  'R21 song channels stay loop-aligned and stage solos open on the downbeat'() {
    const S = peek('SONGS'), bad = [];
    for (const k in S) for (const [c, v] of Object.entries(S[k].ch)) if (S[k].len % v.steps.length) bad.push(`${k}.${c} has ${v.steps.length} steps in a ${S[k].len}-step song`);
    assert.deepStrictEqual(bad, []);
    const hz = n => peek(`nfreq(${JSON.stringify(n.slice(0, -1))}, ${n.slice(-1)})`);
    for (const [k, i, n, len] of [['stage', 48, 'B4', 2], ['party', 48, 'A4', 1], ['upstairs', 64, 'D5', 4], ['attic', 64, 'C5', 4], ['roof', 64, 'B4', 4]]) {
      const s = S[k].ch.lead.steps[i];
      assert.ok(s && Math.abs(s.f - hz(n)) < 0.01 && s.len === len, `${k} lead step ${i} should be ${n} for ${len} steps, got ${s ? JSON.stringify(s) : 'a rest'}`);
    }
  },

  'R22 killing a TV mid-zap cuts its beam and lets the rescued guest walk off'() {
    G.goto('b1', { seed:1, pick:[0, 0, 0] });
    const ti = G.tvs.findIndex(t => t.on), tv = G.tvs[ti];
    peek(`enemies.length = 0; spawns.forEach(s => s.done = true); beams.length = 0; dazed.length = 0;
      dazed.push({ type:'pusher', x:${tv.x + 110}, y:${GROUND - 32}, w:12, h:32, vx:0, vy:0, face:-1, t:170, tv:tvs[${ti}], onGround:true, anim:0, seed:1 });`);
    G.P.x = tv.x - 40; G.P.y = GROUND - G.P.h;
    G.P.inv = 999; step();
    assert.ok(G.dazed[0] && G.dazed[0].zap > 0 && peek('beams.length') === 1, 'setup: TV started zapping the guest');
    tv.hp = 1; peek(`hitTVs({ x:${tv.x + 10}, y:${tv.y + 10}, w:8, h:8 })`);
    assert.strictEqual(tv.on, false, 'setup: TV destroyed');
    G.P.inv = 999; step();
    assert.strictEqual(peek('beams.filter(b => b.x0 === ' + (tv.x + 16) + ').length'), 0, 'dead TV is still firing its beam');
    let alive = 0, lines = 0;
    for (let i = 0; i < 120; i++) {
      G.P.inv = 999; step();
      if (!G.dazed.length) break;
      alive++;
      if (drawn(() => peek('drawDazed(dazed[0], cam)')).length) lines++;
    }
    assert.ok(alive >= 100, `rescued guest vanished after ${alive} frames`);
    assert.ok(lines > 0, 'rescued guest never showed a dazed line');
  },

  'R23 offscreen pre-arena TVs cannot re-turn purged guests into the locked boss arena (2F and B1)'() {
    for (const [id, ti] of [['f2', 4], ['b1', 3]]) {
      G.goto(id, { seed:1, pick:id === 'f2' ? [0, 0, 0, 0] : [0, 0, 0] });
      peek(`spawns.forEach(s => s.done = true); enemies = [makeEnemy('pusher', ARENA_X + 20)]; P.x = LOCK_X + 4; P.y = ${GROUND} - 32; cam = ARENA_X;`);
      step();
      assert.strictEqual(G.camLock, true, `${id}: setup: arena locked`);
      const AX = peek('ARENA_X'), tv = G.tvs[ti];
      assert.ok(tv.on && tv.x + tv.w <= AX, `${id}: setup: TV #${ti} is on and left of the arena`);
      peek('killEnemy(enemies[0]);');
      let bound = false, out = false, back = false;
      for (let i = 0; i < 280; i++) {
        peek('P.inv = 100; boss.state = "wait";'); step();
        if (G.dazed.some(d => d.tv && d.tv.x + d.tv.w <= AX)) bound = true;
        if (G.dazed.some(d => d.x < AX)) out = true;
        if (G.enemies.some(e => !e.gone)) back = true;
      }
      assert.deepStrictEqual({ bound, out, back }, { bound:false, out:false, back:false }, `${id}: offscreen TV claimed or re-turned an in-arena guest`);
      assert.strictEqual(tv.on, true, `${id}: offscreen TV must stay on (clear bonus / checkpoint TV state unchanged)`);
    }
    // pre-lock behaviour is untouched: an onscreen TV still claims a nearby purged guest
    G.goto('b1', { seed:1, pick:[0, 0, 0] });
    const tv = G.tvs.find(t => t.on);
    peek(`spawns.forEach(s => s.done = true); enemies = [makeEnemy('pusher', ${tv.x + 40})]; P.x = ${tv.x - 60}; cam = ${Math.max(0, tv.x - 140)};`);
    peek('killEnemy(enemies[0]);');
    for (let i = 0; i < 6; i++) { G.P.inv = 999; step(); }
    assert.ok(G.dazed.some(d => d.tv === tv), 'pre-lock: purged guest near a live TV should still be claimed');
  },

  'R24 Ctrl/Cmd/Alt shortcuts are left to the browser and never drive the game'() {
    G.goto('b1', { seed:1, pick:[0, 0, 0] }); G.update();
    for (const mod of ['ctrlKey', 'metaKey', 'altKey']) {
      for (const k in G.kbd) G.kbd[k] = 0;
      const prevented = [];
      const pd = code => () => prevented.push(code);
      const snd = peek('AU.on'), st = G.state;
      events.window('keydown', { code:'KeyP', [mod]:true, preventDefault:pd('P') }); G.update();
      events.window('keydown', { code:'KeyD', [mod]:true, preventDefault:pd('D') });
      events.window('keydown', { code:'KeyM', [mod]:true, preventDefault:pd('M') });
      assert.deepStrictEqual(prevented, [], `${mod}: shortcut keydown was preventDefault()ed`);
      assert.strictEqual(G.state, st, `${mod}+P changed game state to ${G.state}`);
      assert.strictEqual(G.kbd.right, 0, `${mod}+D set kbd.right`);
      assert.strictEqual(peek('AU.on'), snd, `${mod}+M toggled sound`);
      assert.strictEqual(peek('keysDown.size'), 0, `${mod}: a key was recorded as held`);
    }
    // a game key held before the modifier still releases while the modifier is down
    events.window('keydown', { code:'ArrowRight' });
    assert.strictEqual(G.kbd.right, 1, 'setup: right held');
    events.window('keyup', { code:'ArrowRight', ctrlKey:true });
    assert.strictEqual(G.kbd.right, 0, 'releasing a held key under Ctrl left it stuck');
    // Shift is not a shortcut modifier: game keys still work
    events.window('keydown', { code:'KeyZ', shiftKey:true });
    assert.strictEqual(G.kbd.jump, 1, 'Shift+Z should still jump');
    events.window('keyup', { code:'KeyZ', shiftKey:true });
  },

  'R25 Space/Enter on a focused toolbar button keep their default activation'() {
    G.goto('b1', { seed:1, pick:[0, 0, 0] }); step();
    const btn = { tagName:'BUTTON' };
    for (const code of ['Space', 'Enter']) {
      let down = false, up = false;
      events.window('keydown', { code, target:btn, preventDefault() { down = true; } });
      events.window('keyup', { code, target:btn, preventDefault() { up = true; } });
      assert.deepStrictEqual({ down, up }, { down:false, up:false }, `${code} on a BUTTON was preventDefault()ed`);
    }
    // Space held on the game screen, released after focus moved to a button: still releases, still not prevented
    let up = false;
    events.window('keydown', { code:'Space', target:els.screen });
    assert.strictEqual(G.kbd.jump, 1, 'setup: Space on screen jumps');
    events.window('keyup', { code:'Space', target:btn, preventDefault() { up = true; } });
    assert.strictEqual(G.kbd.jump, 0, 'held Space not released');
    assert.strictEqual(up, false, 'Space keyup on a BUTTON was preventDefault()ed');
    // on the game screen, Space is still claimed by the game
    let sup = false;
    events.window('keydown', { code:'Space', target:els.screen }); events.window('keyup', { code:'Space', target:els.screen, preventDefault() { sup = true; } });
    assert.strictEqual(sup, true, 'Space keyup on the game screen should still be prevented');
  },

  'R26 game-over jingle reaches its guitar resolution before GAMEOVER, without stalling muted deaths'() {
    peek('auInit()');
    const run = (muted) => {
      audio.ctx.state = 'running'; audio.ctx.currentTime = 0; peek(`AU.paused = false; AU.song = null; setSound(${!muted});`);
      G.goto('b1', { seed:1, pick:[0, 0, 0] }); peek('die()');
      let maxStep = -1, f;
      for (f = 1; f <= 400 && G.state !== 'scene'; f++) {
        step(); audio.ctx.currentTime += 1 / 60;
        if (peek('AU.song === SONGS.over')) { peek('sched()'); maxStep = Math.max(maxStep, peek('AU.step')); }
      }
      return { f, maxStep };
    };
    try {
      const on = run(false);
      assert.ok(on.maxStep >= 20, `over jingle cut off at step ${on.maxStep} (guitar chord is steps 12-19)`);
      assert.ok(on.f <= 300, `dying lasted ${on.f} frames with sound on`);
      const off = run(true);
      assert.ok(off.f <= 160, `muted death waited ${off.f} frames for silent music`);
      audio.ctx.state = 'suspended';
      G.goto('b1', { seed:1, pick:[0, 0, 0] }); peek('die()');
      let f = 0; while (G.state !== 'scene' && f < 400) { step(); f++; }
      assert.ok(f <= 160, `suspended-audio death waited ${f} frames`);
    } finally { audio.ctx.state = 'running'; peek('setSound(true); AU.song = null;'); }
  },

  'R27 tank, bunk pillows and kitchen sink sit flush on their tiles'() {
    const rects = (id, pick, cx) => {
      G.goto(id, { seed:1, pick }); G.cam = cx; peek('P.x = cam; P.y = 176;');
      return drawn(() => peek(`drawProps(${cx})`), 'rect').map(([x, y, w, h, c]) => ({ x, y, w, h, c }));
    };
    const tank = rects('f2', [0, 0, 0, 0], 1700).filter(r => r.x >= 120 && r.x <= 155 && r.y >= 150 && r.y <= 208);
    assert.strictEqual(Math.max(...tank.map(r => r.y + r.h)), 12 * T, 'toilet tank bottom must meet the bowl top');
    const pillows = rects('f2', [0, 0, 0, 0], 850).filter(r => r.c === '#ffffff' && r.w === 16 && r.h === 6).map(r => r.y + r.h).sort((a, b) => a - b);
    assert.deepStrictEqual(pillows, [8 * T, 11 * T], 'bunk pillows must rest on the row-8 and row-11 shelves');
    const sink = rects('f1', [0, 0, 0], 320).filter(r => r.x >= 60 && r.x <= 90 && r.y >= 150 && r.y <= 180);
    assert.strictEqual(Math.max(...sink.map(r => r.y + r.h)), 11 * T, 'sink faucet/dish must sit on the counter top');
    assert.ok(sink.filter(r => r.c === '#c8c4d4' && r.w === 4).every(r => r.y + r.h === 11 * T), 'faucet stem must reach the counter');
  },

  'CR2 held Enter/Space repeat after a toolbar button click does not trigger game input'() {
    G.goto('b1', { seed:1, pick:[0, 0, 0] }); G.update();
    const btn = { tagName:'BUTTON' };
    events.window('keydown', { code:'Enter', target:btn });
    events.el('snd', 'click');
    events.window('keydown', { code:'Enter', target:els.screen, repeat:true });
    G.update();
    assert.strictEqual(G.state, 'play', 'repeated Enter after toolbar click paused the game');
    assert.strictEqual(G.kbd.start, 0, 'repeated Enter stuck kbd.start');
    events.window('keyup', { code:'Enter', target:els.screen });
    events.window('keydown', { code:'Enter', target:els.screen });
    G.update();
    assert.strictEqual(G.state, 'pause', 'fresh Enter after release should still pause');
    events.window('keyup', { code:'Enter', target:els.screen });
  },

  'CR5 a bedsheet ghost stunned mid-warning does not swoop the moment the stun ends'() {
    G.goto('f2', { seed:1, pick:[0, 0, 0, 0] }); G.update();
    const e = peek("makeEnemy('sheet', G.P.x + 80)");
    G.enemies.length = 0; G.enemies.push(e);
    e.mode = 'warn'; e.mt = 20; e.stun = 30; e.cd = 0;
    for (let i = 0; i < 31; i++) { G.P.inv = 999; peek('updateSheet')(e); }
    assert.notStrictEqual(e.mode, 'swoop', 'ghost swooped straight out of the stun with no fresh warning');
    assert.strictEqual(e.mode, 'walk', 'a stun during the warning should cancel it');
  },

  'CR6 Cmd chords on macOS cannot leave a movement key stuck down'() {
    G.goto('b1', { seed:1, pick:[0, 0, 0] }); G.update();
    events.window('keydown', { code:'ArrowRight', target:els.screen });
    assert.strictEqual(G.kbd.right, 1);
    events.window('keydown', { code:'MetaLeft', metaKey:true, target:els.screen });
    // macOS drops the ArrowRight keyup while Cmd is held
    events.window('keyup', { code:'MetaLeft', target:els.screen });
    assert.strictEqual(G.kbd.right, 0, 'kbd.right stuck after a Cmd chord');
    assert.strictEqual(peek('keysDown.size'), 0, 'a key stayed recorded as held');
  },
};

const only = process.argv.slice(2);
let fails = 0;
for (const [name, fn] of Object.entries(tests)) {
  if (only.length && !only.some(id => name.startsWith(id + ' '))) continue;
  events.window('blur'); G.setDemo(false); peek('hitStop = 0;');
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { fails++; console.log(`  FAIL ${name}\n       ${(process.env.REGRESS_VERBOSE ? e.message.split("\n").slice(0, 8).join(" | ") : e.message.split("\n")[0])}`); }
}
console.log(fails ? `Regression tests: ${fails} failing.` : 'Regression tests passed.');
process.exit(fails ? 1 : 0);
