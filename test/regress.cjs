// Regression tests for fixed bugs. Each test is named after its finding ID.
// Run against another build with: HMVP_HTML=/path/to/index.html node test/regress.cjs
const assert = require('assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const { createCanvas } = require('@napi-rs/canvas');
const HTML_PATH = process.env.HMVP_HTML || path.join(__dirname, '..', 'index.html');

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

  'R28 confirming RESUME on pause does not immediately puke or launch on a waterbed'() {
    G.goto('b1', { seed:1, pick:[0, 0, 0] });
    for (let i = 0; i < 4; i++) G.update();
    events.window('keydown', { code:'Enter' }); G.update();
    events.window('keyup', { code:'Enter' }); G.update();
    assert.strictEqual(G.state, 'pause', 'setup: paused');
    const belly0 = G.P.belly;
    events.window('keydown', { code:'KeyX' }); G.update(); G.update();
    assert.strictEqual(G.state, 'play', 'KeyX resumed play');
    assert.strictEqual(G.blobs.length, 0, 'confirming RESUME with KeyX puked immediately');
    assert.ok(G.P.belly >= belly0, 'confirming RESUME with KeyX spent belly');
    events.window('keyup', { code:'KeyX' }); G.update();
    // fresh KeyX press and continuous hold still puke normally
    events.window('keydown', { code:'KeyX' }); G.update();
    assert.ok(G.blobs.length > 0, 'fresh KeyX after release should puke');
    const b1 = G.blobs.length;
    for (let i = 0; i < 16; i++) G.update();
    assert.ok(G.blobs.length > b1, 'holding KeyX during play should still auto-puke');
    events.window('keyup', { code:'KeyX' }); G.update();
    // sibling: touch fire confirm also waits for release
    events.window('keydown', { code:'Enter' }); G.update();
    events.window('keyup', { code:'Enter' }); G.update();
    peek('blobs.length = 0; P.cool = 0; touch.fire = 1;');
    G.update(); G.update();
    assert.strictEqual(G.state, 'play', 'touch.fire resumed play');
    assert.strictEqual(G.blobs.length, 0, 'touch.fire RESUME puked immediately');
    peek('touch.fire = 0;'); G.update();
    // Case 2: confirming RESUME with KeyZ on 2F waterbed does not launch
    events.window('blur');
    G.goto('f2', { seed:1, pick:[0, 0, 0, 0] });
    G.P.x = 138 * T; G.P.y = 12 * T - G.P.h; G.P.vy = 0; G.P.onGround = true;
    G.update(); G.update();
    events.window('keydown', { code:'Enter' }); G.update();
    events.window('keyup', { code:'Enter' }); G.update();
    events.window('keydown', { code:'KeyZ' }); G.update(); G.update();
    assert.strictEqual(G.state, 'play', 'KeyZ resumed play');
    assert.ok(G.P.vy >= -0.5 && G.P.bounceT === 0, `KeyZ RESUME on waterbed launched (vy=${G.P.vy}, bounceT=${G.P.bounceT})`);
    events.window('keyup', { code:'KeyZ' }); G.update();
    events.window('keydown', { code:'KeyZ' }); G.update();
    assert.ok(G.P.vy < -1, 'fresh KeyZ after release should jump normally');
    events.window('keyup', { code:'KeyZ' }); G.update();
  },

  'R29 tapping Fire during hitStop buffers and fires on the first active frame'() {
    G.goto('b1', { seed:1, pick:[0, 0, 0] });
    for (let i = 0; i < 4; i++) G.update();
    peek('hitStop = 3;');
    const belly0 = G.P.belly;
    events.window('keydown', { code:'KeyX' }); G.update();
    events.window('keyup', { code:'KeyX' }); G.update();
    G.update(); G.update();
    assert.ok(G.blobs.length > 0 && G.P.belly < belly0, 'buffered Fire tap during hitStop was dropped');
    // interaction with R28: resuming with KeyX during hitStop must not buffer or fire while still held
    peek('blobs.length = 0; P.cool = 0; hitStop = 3;');
    events.window('keydown', { code:'Enter' }); G.update();
    events.window('keyup', { code:'Enter' }); G.update();
    events.window('keydown', { code:'KeyX' }); G.update();
    for (let i = 0; i < 5; i++) G.update();
    assert.strictEqual(G.blobs.length, 0, 'holding KeyX from pause RESUME fired after hitStop');
    events.window('keyup', { code:'KeyX' }); G.update();
  },

  'R30 non-primary mouse buttons on screen or pad do not trigger or stick touch inputs'() {
    G.state = 'title'; G.update();
    for (const button of [1, 2]) {
      events.el('screen', 'pointerdown', { pointerId:1, button }); G.update();
      assert.strictEqual(G.state, 'title', `button ${button} on title changed state to ${G.state}`);
      assert.strictEqual(peek('touch.start'), 0, `button ${button} on title stuck touch.start`);
    }
    G.goto('b1', { seed:1, pick:[0, 0, 0] }); G.update();
    events.window('keydown', { code:'Enter' }); G.update();
    events.window('keyup', { code:'Enter' }); G.update();
    assert.strictEqual(G.state, 'pause', 'keyboard Enter still pauses after non-primary click on title');
    events.window('blur');
    peek('runScenes(INTRO, () => {})'); G.update();
    events.el('screen', 'pointerdown', { pointerId:2, button:2 }); G.update();
    assert.strictEqual(peek('touch.jump'), 0, 'right-click on scene stuck touch.jump');
    assert.strictEqual(peek('isPrimaryBtn({ button:0 })'), true, 'primary button allowed');
    assert.strictEqual(peek('isPrimaryBtn({})'), true, 'synthetic event without button allowed');
    assert.strictEqual(peek('isPrimaryBtn({ button:2 })'), false, 'right-click rejected');
    events.window('blur');
    G.state = 'title'; G.update();
    events.el('screen', 'pointerdown', { pointerId:3, button:0 }); G.update();
    events.window('pointerup', { pointerId:3, button:0 }); G.update();
    assert.strictEqual(G.state, 'scene', 'primary left-click on title should start game');
  },

  'R31 hiding the tab via visibilitychange clears held keys and active touches'() {
    G.goto('b1', { seed:1, pick:[0, 0, 0] });
    for (let i = 0; i < 4; i++) G.update();
    events.window('keydown', { code:'ArrowRight' }); G.update();
    document.hidden = true; events.document('visibilitychange');
    document.hidden = false; events.document('visibilitychange');
    assert.strictEqual(G.state, 'pause', 'tab hide paused gameplay');
    assert.strictEqual(G.kbd.right, 0, 'kbd.right stuck after visibilitychange hide');
    assert.strictEqual(peek('keysDown.size'), 0, 'keysDown not cleared on visibilitychange hide');
    const x0 = G.P.x;
    events.window('keydown', { code:'Enter' }); G.update();
    events.window('keyup', { code:'Enter' }); G.update();
    for (let i = 0; i < 12; i++) G.update();
    assert.ok(G.P.x <= x0 + 1.5 && G.P.vx <= 0.1, `player drifted right after unpause (vx=${G.P.vx})`);
    events.window('blur');
    G.state = 'title'; G.update();
    events.el('screen', 'pointerdown', { pointerId:5, button:0 }); G.update();
    document.hidden = true; events.document('visibilitychange');
    document.hidden = false; events.document('visibilitychange');
    assert.strictEqual(peek('touch.start'), 0, 'touch.start stuck after visibilitychange hide');
    assert.strictEqual(peek('screenTouches.size'), 0, 'screenTouches not cleared on visibilitychange hide');
  },

  'R32 slow frames cap accumulator debt and visibilitychange resets loop timing'() {
    const loop = peek('loop');
    try {
      G.goto('b1', { seed:1, pick:[0, 0, 0] });
      peek('last = 0; acc = 0;');
      let ts = 1000;
      loop(ts);
      for (let i = 0; i < 30; i++) { ts += 100; loop(ts); }
      assert.ok(peek('acc') < 1000 / 60, `unbounded acc debt after slow frames (${peek('acc')})`);
      const f0 = peek('frame');
      for (let i = 0; i < 10; i++) { ts += 1000 / 60; loop(ts); }
      const ran = peek('frame') - f0;
      assert.ok(ran <= 12, `fast-forward burst after slow frames: ${ran} updates in 10 frames`);
      peek('toFloorCard(); last = 0; acc = 0;');
      ts = 10000; loop(ts); ts += 1000 / 60; loop(ts);
      document.hidden = true; events.document('visibilitychange');
      ts += 5000;
      document.hidden = false; events.document('visibilitychange');
      const f1 = peek('frame');
      loop(ts); ts += 1000 / 60; loop(ts);
      const ret = peek('frame') - f1;
      assert.ok(ret <= 2, `tab-return catch-up burst: ${ret} updates in 2 frames`);
    } finally {
      document.hidden = false;
      peek('last = 0; acc = 0; auResume();');
    }
  },

  'R33 auResume recovers iOS interrupted AudioContext and async suspend races'() {
    peek('auInit()');
    const origResume = audio.ctx.resume, origSuspend = audio.ctx.suspend, origTimeout = global.setTimeout;
    const timers = [];
    let resumeCalls = 0, pendingSuspend = null;
    try {
      audio.ctx.suspend = () => new Promise(resolve => { pendingSuspend = () => { audio.ctx.state = 'suspended'; resolve(); }; });
      audio.ctx.resume = () => { resumeCalls++; pendingSuspend = null; audio.ctx.state = 'running'; return Promise.resolve(); };
      global.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
      audio.ctx.state = 'running'; audio.ctx.currentTime = 5.0; peek('auResume();');
      G.goto('b1', { seed:1, pick:[0, 0, 0] });
      peek('openDoor("stage", "GO UPSTAIRS", "#c8ff3c", 138, 120)');
      peek('sched()');
      audio.ctx.state = 'interrupted'; resumeCalls = 0;
      events.document('visibilitychange');
      assert.ok(resumeCalls >= 1 && audio.ctx.state === 'running', `iOS interrupted not recovered (calls=${resumeCalls}, state=${audio.ctx.state})`);
      for (let i = 0; i < 60; i++) { audio.ctx.currentTime += 0.1; peek('sched()'); }
      while (timers.length) timers.shift().fn();
      assert.strictEqual(G.doorOpen, true, 'boss exit door softlocked after interrupted AudioContext');
      // async suspend() race on quick tab hide -> show
      audio.ctx.state = 'running'; pendingSuspend = null; resumeCalls = 0;
      peek('runScenes(INTRO, () => {})');
      document.hidden = true; events.document('visibilitychange');
      document.hidden = false; events.document('visibilitychange');
      if (pendingSuspend) pendingSuspend();
      assert.strictEqual(audio.ctx.state, 'running', `async suspend race left ctx in ${audio.ctx.state}`);
      assert.ok(resumeCalls >= 1, 'resume() was not called to cancel in-flight suspend()');
    } finally {
      document.hidden = false;
      audio.ctx.resume = origResume; audio.ctx.suspend = origSuspend; global.setTimeout = origTimeout;
      audio.ctx.state = 'running'; peek('AU.suspending = null; stopSong(); auResume();');
    }
  },

  'R34 sched never schedules past steps after a brief pause or timer hitch'() {
    peek('auInit()');
    const origOsc = audio.ctx.createOscillator, origBuf = audio.ctx.createBufferSource;
    const starts = [];
    const wrap = fn => function () {
      const n = fn.call(this);
      n.start = t => starts.push(t);
      return n;
    };
    try {
      audio.ctx.createOscillator = wrap(origOsc);
      audio.ctx.createBufferSource = wrap(origBuf);
      audio.ctx.state = 'running'; audio.ctx.currentTime = 10.0;
      peek('auResume(); playSong("final"); sched();');
      peek('auHold();');
      audio.ctx.currentTime = 10.30;
      peek('auResume();');
      starts.length = 0;
      peek('sched();');
      assert.ok(starts.length > 0, 'sanity: sched() scheduled notes after unpause');
      const past = starts.filter(t => t < 10.30 - 0.001);
      assert.deepStrictEqual(past, [], `scheduled ${past.length} past steps at ${past.join(', ')}`);
    } finally {
      audio.ctx.createOscillator = origOsc; audio.ctx.createBufferSource = origBuf;
      peek('stopSong(); auResume();');
    }
  },

  'R35 auHold silences music only, and stopSong/playSong cut active music voices'() {
    peek('auInit()');
    const origOsc = audio.ctx.createOscillator, origBuf = audio.ctx.createBufferSource;
    const mGain = peek('AU.mGain.gain'), origTarget = mGain.setTargetAtTime;
    const gainTargets = [], active = [];
    const wrap = fn => function () {
      const n = fn.call(this);
      const rec = { stopAt:Infinity };
      n.stop = t => { rec.stopAt = Math.min(rec.stopAt, t); };
      active.push(rec);
      return n;
    };
    try {
      audio.ctx.createOscillator = wrap(origOsc);
      audio.ctx.createBufferSource = wrap(origBuf);
      mGain.setTargetAtTime = v => gainTargets.push(v);
      audio.ctx.state = 'running'; audio.ctx.currentTime = 1.0;
      peek('auResume();');
      // 1. stopSong() cuts sustained title voices and swaps music bus
      active.length = 0;
      const bus0 = peek('AU.bus');
      peek('playSong("title"); sched();');
      const titleSrcs = active.slice();
      assert.ok(titleSrcs.length > 0, 'setup: title scheduled voices');
      audio.ctx.currentTime = 1.2;
      peek('stopSong();');
      assert.ok(titleSrcs.every(s => s.stopAt <= 1.25), 'stopSong() did not stop active title voices');
      assert.notStrictEqual(peek('AU.bus'), bus0, 'stopSong() did not replace the music bus');
      // 2. auHold() mutes mGain, auResume(true) keeps it muted, SFX stays untracked, auResume() restores
      gainTargets.length = 0;
      audio.ctx.currentTime = 5.0;
      peek('playSong("attic"); sched();');
      audio.ctx.currentTime = 5.2;
      peek('auHold();');
      assert.strictEqual(gainTargets[gainTargets.length - 1], 0, 'auHold() did not silence AU.mGain');
      peek('auInit();'); // calls auResume(true) while paused
      assert.strictEqual(gainTargets[gainTargets.length - 1], 0, 'auResume(true) unmuted AU.mGain while paused');
      const vCount = peek('AU.voices.length');
      const beforeSfx = active.length;
      peek('sfx("select");');
      assert.ok(active.length > beforeSfx, 'SFX did not play while paused');
      assert.strictEqual(peek('AU.voices.length'), vCount, 'SFX was mistakenly tracked as a music voice');
      peek('auResume();');
      assert.strictEqual(gainTargets[gainTargets.length - 1], 0.55, 'auResume() did not restore AU.mGain');
      // 3. playSong() switching cuts old voices; re-calling same looping song keeps them alive
      active.length = 0;
      audio.ctx.currentTime = 10.0;
      peek('playSong("title"); sched();');
      const oldSrcs = active.slice();
      audio.ctx.currentTime = 10.2;
      peek('playSong("glory");');
      assert.ok(oldSrcs.every(s => s.stopAt <= 10.25), 'playSong() switch did not cut previous song voices');
      const beforeNew = active.length;
      peek('sched();');
      const newSrcs = active.slice(beforeNew);
      assert.ok(newSrcs.length > 0 && newSrcs.every(s => s.stopAt > 10.5), 'new song voices were not scheduled');
      peek('playSong("glory");');
      assert.ok(newSrcs.every(s => s.stopAt > 10.5), 're-calling same looping song cut active voices');
    } finally {
      audio.ctx.createOscillator = origOsc; audio.ctx.createBufferSource = origBuf;
      mGain.setTargetAtTime = origTarget;
      peek('stopSong(); auResume();');
    }
  },

  'R36 conga-line dancers slip on puddles, respect stun/knockback, and keep breakout intact'() {
    // 1. Puddle slip: slips, takes damage, stays in conga mode, harmless while slipping
    G.goto('f1', { seed:1, pick:[0, 0, 0] });
    peek('spawns.forEach(s => { if (s.x < 88 * 16) s.done = true; }); enemies = []; dazed = []; puddles = [];');
    G.P.x = 83 * T; G.P.y = GROUND - 32; G.cam = G.P.x - 100;
    step();
    const c0 = G.enemies.find(e => e.conga === 'A' && e.idx === 0);
    assert.ok(c0 && c0.mode === 'conga', 'setup: conga dancer 0 spawned in conga mode');
    const hp0 = c0.hp;
    peek(`puddles.push({ x:${c0.x - 4}, y:${GROUND}, w:16, life:480 })`);
    let slipped = false;
    for (let i = 0; i < 30; i++) { G.P.inv = 999; step(); if (c0.slip > 0) { slipped = true; break; } }
    assert.ok(slipped && c0.hp === hp0 - 1, `conga dancer ignored vomit puddle (slip=${c0.slip}, hp=${c0.hp}/${hp0})`);
    assert.strictEqual(c0.mode, 'conga', 'puddle slip should keep conga mode intact');
    // 2. Stun/knockback: gassed dancer moves away from player instead of marching through stun
    G.goto('f1', { seed:1, pick:[0, 0, 0] });
    peek('spawns.forEach(s => { if (s.x < 88 * 16) s.done = true; }); enemies = []; dazed = []; clouds = [];');
    G.P.x = 83 * T; G.P.y = GROUND - 32; G.cam = G.P.x - 100;
    step();
    const g0 = G.enemies.find(e => e.conga === 'A' && e.idx === 0);
    peek(`clouds.push({ x:${g0.x - 8}, y:${g0.y + 16}, r:20, max:20, life:60, hit:new Set() })`);
    step();
    const xAfterHit = g0.x;
    for (let i = 0; i < 12; i++) { G.P.inv = 999; step(); }
    assert.ok(g0.x > xAfterHit, `gassed conga dancer moved ${(g0.x - xAfterHit).toFixed(1)}px instead of knocking back right`);
    assert.strictEqual(g0.mode, 'conga', 'stun should keep conga mode intact');
    // 3. Breakout when player gets within 46px still switches the whole line to walk
    G.goto('f1', { seed:1, pick:[0, 0, 0] });
    peek('spawns.forEach(s => { if (s.x < 88 * 16) s.done = true; }); enemies = []; dazed = [];');
    G.P.x = 83 * T; G.P.y = GROUND - 32; G.cam = G.P.x - 100;
    step();
    const b0 = G.enemies.find(e => e.conga === 'A' && e.idx === 0);
    G.P.x = b0.x - 30; G.P.inv = 999;
    step();
    assert.ok(G.enemies.filter(e => e.conga === 'A').every(e => e.mode === 'walk'), 'conga line failed to break out to walk within 46px');
  },

  'R37 puddle slips and stuns cancel enemy attack/charge windups'() {
    const setup = (expr) => {
      G.goto('b1', { seed:1, pick:[0, 0, 0] });
      peek('spawns.forEach(s => s.done = true); enemies = []; dazed = []; puddles = []; waves = []; tracts = []; clouds = [];');
      G.P.x = 80; G.P.y = GROUND - 32; G.cam = 0;
      return peek(`(() => { ${expr} })()`);
    };
    // 1. Mosher charge & bang cancelled by puddle slip (and hitEnemy still makes it dizzy)
    for (const startMode of ['charge', 'bang']) {
      const m = setup(`const e = makeEnemy('mosher', 180); e.y = ${GROUND} - e.h; e.mode = '${startMode}'; e.mt = 50; e.hp = 3; e.face = -1; e.onGround = true; enemies.push(e); puddles.push({ x:174, y:${GROUND}, w:16, life:480 }); return e;`);
      let modeAfter = null;
      for (let f = 0; f < 65; f++) { G.P.inv = 999; const ps = m.slip; step(); if (ps > 0 && m.slip === 0) { modeAfter = m.mode; break; } }
      assert.strictEqual(modeAfter, 'walk', `mosher ${startMode} kept mode='${modeAfter}' after puddle slip`);
    }
    const md = setup(`const e = makeEnemy('mosher', 180); e.y = ${GROUND} - e.h; e.mode = 'charge'; e.mt = 50; e.hp = 3; e.face = -1; e.onGround = true; enemies.push(e); hitEnemy(e, 12, 40, 1.3); return e;`);
    assert.strictEqual(md.mode, 'dizzy', 'hitEnemy on charging mosher should still trigger dizzy');
    // 2. Air Guitarist mid-strum cancelled by puddle slip and by stun
    {
      const ag = setup(`const e = makeEnemy('airg', 180); e.y = ${GROUND} - e.h; e.mode = 'strum'; e.mt = 14; e.hp = 2; e.face = -1; e.onGround = true; enemies.push(e); puddles.push({ x:174, y:${GROUND}, w:16, life:480 }); return e;`);
      let slipEnd = -1, waveAt = -1;
      for (let f = 0; f < 65; f++) { G.P.inv = 999; const ps = ag.slip; step(); if (ps > 0 && ag.slip === 0) slipEnd = f; if (peek('waves.length') > 0 && waveAt < 0) waveAt = f; }
      assert.ok(slipEnd >= 0, 'setup: airg slipped');
      assert.ok(waveAt < 0 || waveAt > slipEnd + 10, `airg fired shockwave at f=${waveAt} right after slip ended at f=${slipEnd}`);
    }
    {
      const ag = setup(`const e = makeEnemy('airg', 180); e.y = ${GROUND} - e.h; e.mode = 'strum'; e.mt = 13; e.hp = 2; e.face = -1; e.onGround = true; enemies.push(e); hitEnemy(e, 55, 70, 1.6); return e;`);
      let stunEnd = -1, waveAt = -1;
      for (let f = 0; f < 75; f++) { G.P.inv = 999; const ps = ag.stun; step(); if (ps > 0 && ag.stun === 0) stunEnd = f; if (peek('waves.length') > 0 && waveAt < 0) waveAt = f; }
      assert.ok(stunEnd >= 0, 'setup: airg stunned');
      assert.ok(waveAt < 0 || waveAt > stunEnd + 10, `airg fired shockwave at f=${waveAt} right after stun ended at f=${stunEnd}`);
    }
    // 3. Pusher mid-wind cancelled by puddle slip and by stun
    for (const via of ['slip', 'stun']) {
      const pu = setup(`const e = makeEnemy('pusher', 180); e.y = ${GROUND} - e.h; e.mode = 'wind'; e.mt = 2; e.hp = 2; e.face = -1; e.onGround = true; enemies.push(e); ${via === 'slip' ? `puddles.push({ x:174, y:${GROUND}, w:16, life:480 });` : 'hitEnemy(e, 55, 70, 1.6);'} return e;`);
      let recEnd = -1, tractAt = -1;
      for (let f = 0; f < 75; f++) { G.P.inv = 999; const p = via === 'slip' ? pu.slip : pu.stun; step(); const c = via === 'slip' ? pu.slip : pu.stun; if (p > 0 && c === 0) recEnd = f; if (peek('tracts.length') > 0 && tractAt < 0) tractAt = f; }
      assert.ok(recEnd >= 0, `setup: pusher ${via}`);
      assert.ok(tractAt < 0 || tractAt > recEnd + 10, `pusher tossed tract at f=${tractAt} right after ${via} ended at f=${recEnd}`);
    }
    // 4. Aerobic mid-squat cancelled by puddle slip and by stun
    for (const via of ['slip', 'stun']) {
      const ae = setup(`const e = makeEnemy('aerobic', 180); e.y = ${GROUND} - e.h; e.mode = 'squat'; e.mt = 2; e.hops = 3; e.hp = 2; e.face = -1; e.onGround = true; enemies.push(e); ${via === 'slip' ? `puddles.push({ x:174, y:${GROUND}, w:16, life:480 });` : 'hitEnemy(e, 55, 70, 1.6);'} return e;`);
      let modeAfter = null;
      for (let f = 0; f < 75; f++) { G.P.inv = 999; const p = via === 'slip' ? ae.slip : ae.stun; step(); const c = via === 'slip' ? ae.slip : ae.stun; if (p > 0 && c === 0) { modeAfter = ae.mode; break; } }
      assert.strictEqual(modeAfter, 'walk', `aerobic kept mode='${modeAfter}' after ${via} mid-squat`);
    }
  },

  'R38 1F conga line spawns atomically so purging the lead dancer domino-purges all 4'() {
    G.goto('f1', { seed:1, pick:[0, 0, 0] });
    peek('spawns.forEach(s => { if (s.x < 88 * 16) s.done = true; }); enemies = []; dazed = []; tvs.forEach(t => t.on = false);');
    G.P.x = 72 * T; G.P.y = GROUND - 32; G.cam = G.P.x - 140 + 24;
    let sawLead = false;
    for (let f = 0; f < 200; f++) {
      step({ right:1 });
      const c0 = G.enemies.find(e => e.conga === 'A' && e.idx === 0);
      if (c0 && c0.x < G.cam + 300) { sawLead = true; break; }
    }
    assert.ok(sawLead, 'setup: lead conga dancer came onscreen');
    assert.deepStrictEqual(G.enemies.filter(e => e.conga === 'A').map(e => e.idx), [0, 1, 2, 3], 'all 4 conga dancers should spawn together');
    for (let f = 0; f < 100; f++) { G.P.inv = 999; step(f === 0 || f === 45 ? { snot:1 } : {}); }
    for (let f = 0; f < 80; f++) { G.P.inv = 999; step({ right:1 }); }
    assert.deepStrictEqual(G.enemies.filter(e => e.conga === 'A' && !e.gone).map(e => e.idx), [], 'trailing conga dancers survived lead purge');
    assert.deepStrictEqual(peek('spawns').filter(s => s.o && s.o.conga === 'A' && !s.done).map(s => s.o.idx), [], 'trailing conga spawns left pending');
    // Checkpoint past conga line (CP2 at col 100) still suppresses all 4 spawns
    G.goto('f1', { seed:1, pick:[0, 0, 0] });
    peek('cpIndex = 2; resetLevel(true); state = "play"; stateT = 0;');
    assert.ok(peek('spawns').filter(s => s.o && s.o.conga === 'A').every(s => s.done), 'CP2 should suppress conga spawns behind the player');
  },

  'R39 roof rain drifts smoothly during wind gusts instead of teleporting'() {
    G.goto('rf', { seed:1, pick:[0, 0, 0] });
    peek('frame = 3600; windT = 359; windDir = 1; camLock = false; boltT = 9999; enemies = []; P.x = 120; P.y = 176; P.onGround = true;');
    let prev = null, maxJump = 0;
    for (let i = 0; i < 15; i++) {
      step(); peek('windDir = 1; P.x = 120;');
      const drops = drawn(() => peek('drawRain()'), 'rect').filter(([, , w, h, c]) => w === 1 && h === 4 && c === '#6a78a8');
      assert.ok(drops.length >= 20, 'setup: rain drops drawn');
      if (prev !== null) {
        let dx = drops[0][0] - prev;
        if (dx > 180) dx -= 360; else if (dx < -180) dx += 360;
        maxJump = Math.max(maxJump, Math.abs(dx));
      }
      prev = drops[0][0];
    }
    assert.ok(maxJump <= 12, `raindrops jumped ${maxJump.toFixed(1)}px/frame during wind gust`);
  },

  'R40 wide wall decor, roof signs, mirrorball sparkles and graffiti never pop while onscreen'() {
    const ctx = game.getContext('2d');
    const countRGB = (rgb, x0, y0, x1, y1) => {
      const d = ctx.getImageData(0, 0, 320, 240).data; let n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = (y * 320 + x) * 4;
        if (d[i] === rgb[0] && d[i + 1] === rgb[1] && d[i + 2] === rgb[2]) n++;
      }
      return n;
    };
    // 1. 2F bedroom stars (w=820) stay visible across the full room
    G.goto('f2', { seed:1, pick:[0, 0, 0, 0] });
    peek('P.x = 1100; P.y = 176; frame = 10; trash = []; globalThis.__oL = drawLighting; drawLighting = () => {};');
    try {
      const counts = [1020, 1021, 1280].map(c => { peek(`cam = ${c};`); G.render(); return countRGB([200, 255, 176], 0, 35, 320, 115); });
      assert.ok(counts.every(n => n > 10), `2F stars vanished mid-bedroom: ${JSON.stringify(counts)}`);
    } finally { peek('drawLighting = globalThis.__oL;'); }
    // 2. Roof crowd sign stays drawn while onscreen at right edge
    G.goto('rf', { seed:1, pick:[0, 0, 0] });
    let sSeed = 1, sIdx = 0;
    findSign: for (let s = 1; s <= 200; s++) {
      peek(`runSeed = ${s};`);
      for (let i = 0; i < 6; i++) if (peek(`seedPick(SIGNS, ${i})`) === 'DEWEY OWES ME $40') { sSeed = s; sIdx = i; break findSign; }
    }
    peek(`runSeed = ${sSeed}; frame = 0;`);
    const base = sIdx * 260 + 120;
    for (const nx of [340, 341]) {
      const cx = (((base - (nx + 100)) % 1560) + 1560) % 1560 / 0.4;
      const hit = drawn(() => peek(`drawRoofSky(${cx})`)).some(([s, x]) => s === 'DEWEY OWES ME $40' && x - s.length * 4 < 320 && x + s.length * 4 > 0);
      assert.ok(hit, `roof sign popped out at nx=${nx}`);
    }
    // 3. B1 mirrorball sparkles stay drawn at x=441
    G.goto('b1', { seed:1, pick:[0, 0, 0] });
    let mbF = 0;
    for (let f = 0; f < 300; f++) {
      let ok = false;
      for (let i = 0; i < 18; i++) if ((((i * 53 + f * (i % 2 ? 0.7 : -0.5)) % 300 + 300) % 300 - 150) <= -130) { ok = true; break; }
      if (ok) { mbF = f; break; }
    }
    peek(`frame = ${mbF};`);
    for (const cx of [1000, 999]) {
      const n = drawn(() => peek(`drawProps(${cx})`), 'rect').filter(([x, , w, h, c]) => w === 2 && h === 2 && (c === '#ffffff' || c === '#a8d8ff') && x >= 0 && x < 320).length;
      assert.ok(n > 0, `mirrorball sparkles popped out at cx=${cx}`);
    }
    // 4. B1 graffiti stays drawn at x=-121 while tail is onscreen
    let gSeed = 1;
    for (let s = 1; s <= 500; s++) { peek(`runSeed = ${s};`); if (peek('seedPick(GRAFFITI, 540)') === 'NOT A GATEWAY FOOD') { gSeed = s; break; } }
    peek(`runSeed = ${gSeed}; frame = 0;`);
    for (const cx of [1100, 1102]) {
      const hit = drawn(() => peek(`drawBasementWall(${cx})`)).some(([s, x]) => s === 'NOT A GATEWAY FOOD' && x + s.length * 8 > 0);
      assert.ok(hit, `B1 graffiti popped out at cx=${cx}`);
    }
  },

  'R41 floor props on 1F, 2F, 3F and RF are unobstructed by solid tiles and TVs'() {
    const ctx = game.getContext('2d'), PROPS = peek('PROPS'), LEVELS = peek('LEVELS');
    const targets = [
      { fid:'rf', pick:[0, 0, 0], types:['dish', 'glorydish'], minPct:80 },
      { fid:'f2', pick:[0, 0, 0, 0], types:['nightlight'], minPct:80 },
      { fid:'f3', pick:[0, 0, 0], types:['recordpile', 'cashbags', 'rocker'], minPct:80 },
      { fid:'f1', pick:[0, 0, 0], types:['stove'], minPct:90 },
    ];
    for (const tg of targets) {
      const arr = PROPS[tg.fid];
      for (let i = 0; i < arr.length; i++) {
        if (!tg.types.includes(arr[i].t)) continue;
        G.goto(tg.fid, { seed:1, pick:tg.pick });
        const d = arr[i], cx = Math.max(0, Math.min(LEVELS[tg.fid].cols * T - 320, Math.round(d.x - 140)));
        const px = cx + (d.x - cx > 160 ? 16 : 290);
        peek(`cam = ${cx}; P.x = ${px}; P.y = 176; frame = 100; trash = []; enemies = []; globalThis.__oL = drawLighting; drawLighting = () => {};`);
        let dp = 0, vp = 0;
        try {
          G.render();
          const withFull = new Uint8ClampedArray(ctx.getImageData(0, 0, 320, 240).data);
          const saved = arr.splice(i, 1)[0];
          G.render();
          const withoutFull = new Uint8ClampedArray(ctx.getImageData(0, 0, 320, 240).data);
          ctx.clearRect(0, 0, 320, 240);
          const orig = arr.slice(); arr.length = 0; arr.push(saved); peek(`drawProps(${cx});`);
          const propOnly = new Uint8ClampedArray(ctx.getImageData(0, 0, 320, 240).data);
          arr.length = 0; arr.push(...orig); arr.splice(i, 0, saved);
          for (let k = 0; k < propOnly.length; k += 4) if (propOnly[k + 3] > 0) {
            dp++;
            if (withFull[k] !== withoutFull[k] || withFull[k + 1] !== withoutFull[k + 1] || withFull[k + 2] !== withoutFull[k + 2]) vp++;
          }
        } finally { peek('drawLighting = globalThis.__oL;'); }
        const pct = dp ? Math.round((vp / dp) * 100) : 100;
        assert.ok(pct >= tg.minPct, `${tg.fid} ${d.t}@${d.x} only ${pct}% visible (${vp}/${dp}px, expected >= ${tg.minPct}%)`);
      }
    }
  },

  'R42 screen shake keeps lighting full-viewport with no bright border strips'() {
    const ctx = game.getContext('2d');
    const px = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
    const lum = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
    G.goto('f3', { seed:1, pick:[0, 0, 2] });
    peek('P.x = 90 * 16; P.y = 176; cam = 85 * 16; enemies = []; trash = [];');
    let fPos = -1, fNeg = -1;
    for (let f = 1; f < 300 && (fPos < 0 || fNeg < 0); f++) {
      const sx = Math.round((peek(`vhash(${f} * 13 + 1)`) * 2 - 1) * 3);
      if (sx === 3 && fPos < 0) fPos = f;
      if (sx === -3 && fNeg < 0) fNeg = f;
    }
    assert.ok(fPos > 0 && fNeg > 0, 'found sx=+3 and sx=-3 frames');
    for (const [f, ex] of [[fPos, 0], [fNeg, 319]]) {
      peek(`frame = ${f}; shake = 0;`); G.render();
      const norm = lum(px(ex, 100));
      peek(`frame = ${f}; shake = 6;`); G.render();
      const shkn = lum(px(ex, 100));
      assert.ok(shkn <= norm + 15, `edge x=${ex} flashed bright during shake (lum ${shkn.toFixed(1)} vs ${norm.toFixed(1)})`);
    }
  },

  'R43 BMP_FONT covers every glyph in game text pools including a two-bar ='() {
    const keys = new Set(Object.keys(peek('BMP_FONT')));
    const pools = [
      ...peek('GRAFFITI'), ...peek('BANNED'), ...peek('LABELS'), ...peek('BANDS'), ...peek('MIRRORS').flat(),
      ...peek('SIGNS'), ...peek('TV_SLOGANS'), ...Object.values(peek('DAZED_LINES')).flat(),
      ...Object.values(peek('LINES')).flat(), ...peek('LINES_DOLL'), ...peek('COMBO_NAMES'),
      ...Object.values(peek('PHASE2_TEXT')), ...peek('PAUSE_MENU'), ...peek('PAUSE_KEYS').flat(),
      ...peek('FILTH_ROWS'), ...peek('INTRO').map(s => s.text),
      ...peek('BROADCAST').flatMap(s => [s.text, ...(s.items || [])]),
      ...peek('BROADCAST_F1').flatMap(s => [s.text, ...(s.items || [])]),
      ...peek('BROADCAST_F2').flatMap(s => [s.text, ...(s.items || [])]),
      ...peek('BROADCAST_F3').flatMap(s => [s.text, ...(s.items || [])]),
      ...peek('ENDING').map(s => s.text), ...peek('GAMEOVER').map(s => s.text),
      ...Object.values(peek('LEVELS')).flatMap(l => [l.label, l.name, l.tagline, ...l.bossName, ...(l.doorSign || [])]),
    ];
    const missing = [];
    for (const s of pools) if (s) for (const ch of String(s)) if (!keys.has(ch.toUpperCase())) missing.push(`${ch} in ${s}`);
    assert.deepStrictEqual(missing, [], `missing BMP_FONT glyphs: ${missing.join(', ')}`);
    const d = peek('gimg')('=', '#c8ff3c').getContext('2d').getImageData(0, 0, 8, 8).data;
    let bands = 0, inBand = false;
    for (let y = 0; y < 8; y++) {
      let cnt = 0; for (let x = 0; x < 8; x++) if (d[(y * 8 + x) * 4 + 3] > 0) cnt++;
      if (cnt > 0 && !inBand) { bands++; inBand = true; } else if (cnt === 0) inBand = false;
    }
    assert.ok(bands >= 2, `= glyph rendered as ${bands} band(s) instead of 2 horizontal bars`);
  },

  'R44 toilet tank, boyband poster, merch sign and Xmas box text fit inside their frames'() {
    const spanOf = ([str, x, y, , o]) => {
      const s = String(str), sc = (o && o.scale) || 1, w = s.length * 8 * sc;
      const x0 = o && o.align === 'center' ? Math.round(x - w / 2) : o && o.align === 'right' ? Math.round(x - w) : x;
      return { str:s, x0, x1:x0 + w, y };
    };
    // 1. 2F toilet tank pamphlet
    G.goto('f2', { seed:1, pick:[0, 0, 0, 0] });
    const tankT = drawn(() => peek('drawProps(1700)')).map(spanOf).find(t => t.x0 >= 80 && t.x0 <= 160 && t.y >= 160 && t.y <= 185);
    const tankR = drawn(() => peek('drawProps(1700)'), 'rect').filter(([x, y]) => x >= 120 && x <= 160 && y >= 165 && y <= 195);
    assert.ok(tankT && tankR.length, 'found 2F tank text and rects');
    const tMin = Math.min(...tankR.map(([x]) => x)), tMax = Math.max(...tankR.map(([x, , w]) => x + w));
    assert.ok(tankT.x0 >= tMin && tankT.x1 <= tMax, `tank text "${tankT.str}" [${tankT.x0}..${tankT.x1}] overflows [${tMin}..${tMax}]`);
    // 2. 2F boyband poster
    const boyT = drawn(() => peek('drawHouseWall(1200)')).map(spanOf).find(t => t.str === 'THE GOOD');
    const boyF = drawn(() => peek('drawHouseWall(1200)'), 'rect').find(([, y, , , c]) => c === '#40c0ff' && y === 62);
    assert.ok(boyT && boyF, 'found boyband text and frame');
    assert.ok(boyT.x0 >= boyF[0] && boyT.x1 <= boyF[0] + boyF[2], `boyband text [${boyT.x0}..${boyT.x1}] overflows frame [${boyF[0]}..${boyF[0] + boyF[2]}]`);
    // 3. B1 merch sign & Xmas box siblings
    G.goto('b1', { seed:1, pick:[0, 0, 0] });
    const merchT = drawn(() => peek('drawProps(1860)')).map(spanOf).find(t => t.str === 'XXL ONLY');
    const merchF = drawn(() => peek('drawProps(1860)'), 'rect').find(([, y, , h, c]) => c === '#f8f4e4' && h === 18 && y === GROUND - 62);
    assert.ok(merchT && merchF && merchT.x0 >= merchF[0] && merchT.x1 <= merchF[0] + merchF[2], 'merch sign text overflows sign');
    const xmasT = drawn(() => peek('drawProps(600)')).map(spanOf).find(t => t.str === 'XMAS');
    const xmasB = drawn(() => peek('drawProps(600)'), 'rect').find(([, y, w, h, c]) => c === '#c07840' && w === 22 && h === 20 && y === GROUND - 42);
    assert.ok(xmasT && xmasB && xmasT.x0 >= xmasB[0] && xmasT.x1 <= xmasB[0] + xmasB[2], 'XMAS box text overflows box');
  },

  'R45 same-frame taps on screen and keyboard register, chain across adjacent frames, and clear on blur'() {
    G.startDemo(); G.update();
    assert.strictEqual(G.demo, true);
    events.el('screen', 'pointerdown', { pointerId:1, button:0 });
    events.window('pointerup', { pointerId:1, button:0 });
    G.update();
    assert.strictEqual(G.demo, false, 'same-frame #screen tap did not exit demo');
    assert.strictEqual(G.state, 'title', 'expected title after exiting demo');
    // Adjacent-frame #screen tap on title starts game (prevHeld must not stay latched from tapLatch)
    peek('startFloor = "b1";');
    events.el('screen', 'pointerdown', { pointerId:2, button:0 });
    events.window('pointerup', { pointerId:2, button:0 });
    G.update();
    assert.strictEqual(G.state, 'scene', 'adjacent-frame #screen tap on title did not start INTRO');
    // Same-frame #screen tap during INTRO fast-forwards, and next adjacent-frame tap advances page
    G.update();
    const doneT = peek('sceneDoneT(INTRO[0])');
    events.el('screen', 'pointerdown', { pointerId:3, button:0 });
    events.window('pointerup', { pointerId:3, button:0 });
    G.update();
    assert.ok(peek('stateT') >= doneT, 'same-frame #screen tap during INTRO did not fast-forward');
    events.el('screen', 'pointerdown', { pointerId:4, button:0 });
    events.window('pointerup', { pointerId:4, button:0 });
    G.update();
    assert.strictEqual(peek('sceneIdx'), 1, 'adjacent-frame #screen tap did not advance to next cutscene page');
    // Same-frame keyboard tap during play triggers jump, and blur clears pending tapLatch
    G.goto('b1', { seed:1, pick:[0, 0, 0] }); G.update();
    events.window('keydown', { code:'Space', target:els.screen });
    events.window('keyup', { code:'Space', target:els.screen });
    G.update();
    assert.ok(G.P.vy < 0, 'same-frame Space tap did not make Dewey jump');
    G.goto('b1', { seed:1, pick:[0, 0, 0] }); G.update();
    events.window('keydown', { code:'Space', target:els.screen });
    events.window('keyup', { code:'Space', target:els.screen });
    events.window('blur');
    G.update();
    assert.strictEqual(G.P.vy, 0, 'blur did not clear pending tapLatch');
  },

  'R46 rgbOf expands 3-digit hex so DEWEY_SMALL and BLAAAARGH shadow render white'() {
    assert.deepStrictEqual(peek("rgbOf('#fff')"), [255, 255, 255]);
    assert.deepStrictEqual(peek("rgbOf('#000')"), [0, 0, 0]);
    assert.deepStrictEqual(peek("rgbOf('#3a8')"), [0x33, 0xaa, 0x88]);
    const ds = peek('DEWEY_SMALL').getContext('2d').getImageData(0, 0, 20, 15).data;
    for (const [label, x, y] of [['teeth', 9, 10], ['hair shine', 13, 1]]) {
      const i = (y * 20 + x) * 4;
      assert.ok(ds[i] >= 240 && ds[i + 1] >= 240 && ds[i + 2] >= 240, `DEWEY_SMALL ${label} at (${x},${y}) not white: rgb(${ds[i]},${ds[i + 1]},${ds[i + 2]})`);
    }
    peek('sceneList = INTRO; sceneIdx = 1; state = "scene"; stateT = 250; frame = 32;');
    G.render();
    const d = game.getContext('2d').getImageData(0, 0, 320, 240).data;
    let blue = 0;
    for (let y = 24; y < 48; y++) for (let x = 118; x < 270; x++) {
      const i = (y * 320 + x) * 4;
      if (d[i] === 0 && d[i + 1] === 15 && d[i + 2] === 255) blue++;
    }
    assert.strictEqual(blue, 0, `BLAAAARGH shadow rendered ${blue} electric-blue pixels`);
  },

  'R47 sceneWreck does not stamp an opaque #2a1a40 mask rectangle over cabin and Dewey'() {
    peek('sceneList = ENDING; sceneIdx = 2; state = "scene"; stateT = 250; frame = 32;');
    G.render();
    const d = game.getContext('2d').getImageData(0, 0, 320, 240).data;
    const isMask = (r, g, b) => (Math.abs(r - 42) <= 2 && Math.abs(g - 26) <= 2 && Math.abs(b - 64) <= 2) ||
      (Math.abs(r - 34) <= 2 && Math.abs(g - 21) <= 2 && Math.abs(b - 51) <= 2);
    let cnt = 0;
    for (let y = 78; y < 92; y++) for (let x = 140; x < 180; x++) {
      const i = (y * 320 + x) * 4;
      if (isMask(d[i], d[i + 1], d[i + 2])) cnt++;
    }
    assert.ok(cnt <= 100, `sceneWreck stamped ${cnt}/560 #2a1a40 mask pixels over cabin and Dewey`);
  },

  'R48 INTRO[0] bass drum VTRN text fits inside the white drumhead'() {
    peek('sceneList = INTRO; sceneIdx = 0; state = "scene"; stateT = 250; frame = 32;');
    const vtrn = drawn(() => G.render()).find(([str]) => str === 'VTRN');
    assert.ok(vtrn, 'could not find VTRN text call in sceneBasement');
    const [str, x, , , o = {}] = vtrn;
    const w = str.length * 8 * (o.scale || 1);
    const x0 = o.align === 'center' ? Math.round(x - w / 2) : o.align === 'right' ? Math.round(x - w) : x;
    assert.ok(x0 >= 148 && x0 + w <= 172, `VTRN spans [${x0}..${x0 + w}], overflowing drumhead [148..172]`);
  },

  'R49 snot rockets trigger all 5 floor gags (including 3F dice refill)'() {
    const cases = [
      { id:'b1', x:91 * T, y:13 * T - 32, face:1 },
      { id:'f1', x:23 * T + 4, y:11 * T - 32, face:1 },
      { id:'f2', x:72 * T + 4, y:13 * T - 32, face:-1 },
      { id:'f3', x:28 * T + 4, y:13 * T - 32, face:-1 },
      { id:'rf', x:63 * T + 4, y:13 * T - 32, face:-1 },
    ];
    for (const c of cases) {
      G.goto(c.id, { seed:1 });
      peek('for (const s of spawns) s.done = true;'); G.enemies.length = 0;
      G.P.x = c.x; G.P.y = c.y; G.P.vx = 0; G.P.vy = 0; G.P.face = c.face;
      if (c.id === 'f3') { G.P.belly = 0; G.P.hearts = 2; }
      G.cam = Math.max(0, Math.min(G.P.x - 140, G.L.cols * T - 320));
      step(); G.P.face = c.face;
      for (let f = 0; f < 30 && !G.gag.done; f++) step(f === 0 ? { snot:1 } : {});
      assert.strictEqual(G.gag.done, true, `${c.id} gag "${G.gag.kind}" was not triggered by snot rocket`);
      if (c.id === 'f3') assert.ok(G.P.hearts === 3 && G.P.belly >= 99, `f3 dice gag did not refill hearts/belly (${G.P.hearts}, ${G.P.belly})`);
    }
  },

  'R50 no pickup overlaps a checkpoint lamp or auto-collects on continue'() {
    const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    for (const id of ['b1', 'f1', 'f2', 'f3', 'rf']) {
      G.goto(id, { seed:1 });
      for (const pick of combos(G.L)) {
        G.goto(id, { seed:1, pick });
        const lamps = peek('lamps');
        for (let i = 0; i < lamps.length; i++) {
          const lb = { x:lamps[i].x, y:GROUND - 22, w:12, h:22 };
          for (const k of G.pickups) assert.ok(!hit(lb, k), `${id} ${pick}: ${k.type} overlaps checkpoint #${i} lamp`);
          if (i > 0) {
            G.goto(id, { seed:1, pick });
            peek(`cpIndex = ${i}; cpScore = 0; cpRecord = false; cpTvsOff = []; cpGag = false; resetLevel(true);`);
            step();
            assert.ok(G.P.punch === 0 && G.P.turbo === 0 && !G.pickups.some(k => k.taken), `${id} ${pick}: continue at CP${i} auto-collected pickup`);
          }
        }
      }
    }
  },

  'R51 3F jack-in-the-box spring and clown head center on the 2-tile seam regardless of parity'() {
    for (const c of [
      { name:'slot 0 var 2 (cols 18..19)', pick:[2, 0, 0], c0:18, c1:19, camCol:14 },
      { name:'slot 2 var 2 (cols 91..92)', pick:[0, 0, 2], c0:91, c1:92, camCol:85 },
    ]) {
      G.goto('f3', { pick:c.pick, seed:1 });
      G.cam = c.camCol * T;
      const boxLeft = (c.c0 - c.camCol) * T, boxRight = (c.c1 + 1 - c.camCol) * T, center = (boxLeft + boxRight) / 2;
      const head = drawn(() => G.render(), 'disc').find(([x, y, r, col]) => r === 4 && col === '#f8f0f0' && y >= 170 && y <= 192 && x >= boxLeft - T && x <= boxRight + T);
      assert.ok(head, `3F ${c.name}: clown head disc not found`);
      assert.ok(Math.abs(head[0] - center) <= 4, `3F ${c.name}: clown head at x=${head[0]} instead of center=${center}`);
    }
  },

  'R52 fresh tapLatch presses register when prevHeld is 1 (same-frame repress, alt key, post-hide resume, demo exit)'() {
    // 1. Same-frame release + re-press of Jump after holding Jump through landing
    G.goto('b1', { seed:1, pick:[0, 0, 0] });
    events.window('keydown', { code:'KeyZ', repeat:false });
    for (let i = 0; i < 80; i++) G.update();
    assert.ok(G.P.onGround, 'setup: player landed while holding KeyZ');
    events.window('keyup', { code:'KeyZ' });
    events.window('keydown', { code:'KeyZ', repeat:false });
    G.update();
    assert.ok(G.P.vy < 0, 'same-frame KeyZ release+repress dropped jump');
    events.window('keyup', { code:'KeyZ' });
    G.update();
    // 2. Holding KeyZ across floorcard -> play, then tapping alternate jump key Space
    G.goto('b1', { seed:1, pick:[0, 0, 0] });
    peek('state = "floorcard"; stateT = 35;');
    events.window('keydown', { code:'KeyZ', repeat:false });
    G.update(); G.update();
    events.window('keydown', { code:'Space', repeat:false });
    G.update();
    assert.ok(G.P.vy < 0, 'tapping Space while holding KeyZ across floorcard dropped jump');
    events.window('keyup', { code:'KeyZ' });
    events.window('keyup', { code:'Space' });
    G.update();
    // 3. Tab-hide while holding Space -> return -> press Space on first frame resumes play
    G.goto('b1', { seed:1, pick:[0, 0, 0] });
    events.window('keydown', { code:'Space', repeat:false });
    G.update();
    document.hidden = true; events.document('visibilitychange');
    document.hidden = false; events.document('visibilitychange');
    events.window('keydown', { code:'Space', repeat:false });
    G.update();
    assert.strictEqual(G.state, 'play', 'Space tap immediately after tab-hide did not resume from pause');
    events.window('keyup', { code:'Space' });
    G.update();
    // 4. Demo mode: same-frame release+repress while prevHeld=1 exits demo cleanly
    events.window('keydown', { code:'KeyZ', repeat:false });
    G.update();
    G.startDemo();
    G.update();
    assert.strictEqual(G.demo, true, 'setup: held KeyZ stays in demo');
    events.window('keyup', { code:'KeyZ' });
    events.window('keydown', { code:'KeyZ', repeat:false });
    G.update();
    assert.strictEqual(G.demo, false, 'same-frame KeyZ release+repress did not exit demo');
    assert.strictEqual(G.state, 'title', 'expected title after exiting demo');
    events.window('keyup', { code:'KeyZ' });
    G.update();
  },

  'R53 multi-touch on #pad .pb, #screen/#pad overlap, and non-primary pointerup keep held touch inputs'() {
    const html = fs.readFileSync(HTML_PATH, 'utf8');
    const js = html.split('<script>')[1].split('</script>')[0].replace(/\}\)\(\);\s*$/, 'window.__peek = code => eval(code);\n})();\n');
    const padKeys = [...html.matchAll(/<div class="pb[^"]*" data-k="([^"]+)"/g)].map(m => m[1]);
    const on = store => (t, fn) => { (store[t] = store[t] || []).push(fn); };
    const fire = (store, t, ev = {}) => { const e = Object.assign({ preventDefault() {}, target:null }, ev); for (const fn of store[t] || []) fn(e); };
    const mkEl = (extra = {}) => {
      const ls = {}, cls = new Set(extra.classes || []);
      return Object.assign({ addEventListener:on(ls), classList:{ toggle(c, v) { (v == null ? !cls.has(c) : v) ? cls.add(c) : cls.delete(c); }, add:c => cls.add(c), remove:c => cls.delete(c), contains:c => cls.has(c) }, setAttribute() {}, focus() {}, setPointerCapture() {}, dataset:extra.dataset || {}, textContent:'', fire:(t, ev) => fire(ls, t, ev) }, extra);
    };
    const mEls = { game:createCanvas(320, 240), screen:mkEl({ classes:['screen', 'crt'] }), snd:mkEl(), crt:mkEl(), fs:mkEl(), pad:mkEl() };
    const padEls = padKeys.map(k => mkEl({ dataset:{ k } }));
    const winLs = {};
    const sb = {
      console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, Float32Array, Uint8Array, Uint8ClampedArray, Error, TypeError, Promise,
      setTimeout:() => 0, setInterval:() => 0, requestAnimationFrame:() => {}, addEventListener:on(winLs),
      document:{ getElementById:id => mEls[id], createElement:() => createCanvas(1, 1), querySelectorAll:sel => sel === '#pad .pb' ? padEls : [], addEventListener() {}, hidden:false },
      localStorage:{ getItem:() => null, setItem:() => {} }, navigator:{}, location:{ hash:'' },
    };
    sb.window = sb; sb.globalThis = sb;
    vm.runInNewContext(js, sb);
    const g = sb.__HMVP, pk = sb.__peek;
    g.goto('b1', { seed:1, pick:[0, 0, 0] });
    // 1. Two fingers on same #pad .pb button
    const rightBtn = padEls.find(e => e.dataset.k === 'right');
    rightBtn.fire('pointerdown', { pointerId:1, button:0 }); g.update();
    rightBtn.fire('pointerdown', { pointerId:2, button:0 }); g.update();
    rightBtn.fire('pointerup', { pointerId:1, button:0 });
    rightBtn.fire('lostpointercapture', { pointerId:1, button:0 }); g.update();
    assert.strictEqual(pk('touch.right'), 1, '2-finger release of finger 1 dropped touch.right');
    assert.strictEqual(pk('held.right'), 1, '2-finger release of finger 1 dropped held.right');
    assert.strictEqual(rightBtn.classList.contains('on'), true, '2-finger release of finger 1 dropped .on');
    rightBtn.fire('pointerup', { pointerId:2, button:0 }); g.update();
    assert.strictEqual(pk('touch.right'), 0, 'releasing last finger should clear touch.right');
    assert.strictEqual(rightBtn.classList.contains('on'), false, 'releasing last finger should remove .on');
    // 2. Simultaneous #screen and #pad hold on 'jump' (both release orders)
    pk('state = "scene"; sceneList = INTRO; sceneIdx = 0; stateT = 500;');
    const jumpBtn = padEls.find(e => e.dataset.k === 'jump');
    mEls.screen.fire('pointerdown', { pointerId:10, button:0 });
    jumpBtn.fire('pointerdown', { pointerId:11, button:0 });
    fire(winLs, 'pointerup', { pointerId:10, button:0 });
    assert.strictEqual(pk('touch.jump'), 1, 'releasing #screen cleared touch.jump while pad button held');
    mEls.screen.fire('pointerdown', { pointerId:12, button:0 });
    jumpBtn.fire('pointerup', { pointerId:11, button:0 });
    assert.strictEqual(pk('touch.jump'), 1, 'releasing pad button cleared touch.jump while #screen held');
    fire(winLs, 'pointerup', { pointerId:12, button:0 });
    assert.strictEqual(pk('touch.jump'), 0, 'releasing both #screen and pad should clear touch.jump');
    // 3. Non-primary pointerup does not cancel active primary hold
    const fireBtn = padEls.find(e => e.dataset.k === 'fire');
    fireBtn.fire('pointerdown', { pointerId:20, button:0 });
    fireBtn.fire('pointerdown', { pointerId:21, button:2 });
    fireBtn.fire('pointerup', { pointerId:21, button:2 });
    fireBtn.fire('pointerup', { pointerId:20, button:2 });
    assert.strictEqual(pk('touch.fire'), 1, 'non-primary pointerup dropped touch.fire');
    assert.strictEqual(fireBtn.classList.contains('on'), true, 'non-primary pointerup dropped .on');
    // 4. Blur clears both screen and pad tracked pointers
    fire(winLs, 'blur');
    assert.strictEqual(pk('touch.fire'), 0, 'blur should clear touch.fire');
    assert.strictEqual(fireBtn.classList.contains('on'), false, 'blur should clear .on');
  },

  'R54 fullscreen button #fs toggles enter and exit via document.fullscreenElement'() {
    const prevReq = els.screen.requestFullscreen, prevEl = document.fullscreenElement, prevExit = document.exitFullscreen;
    let reqs = 0, exits = 0;
    try {
      els.screen.requestFullscreen = () => { reqs++; document.fullscreenElement = els.screen; return Promise.resolve(); };
      document.fullscreenElement = null;
      document.exitFullscreen = () => { exits++; document.fullscreenElement = null; return Promise.resolve(); };
      const f0 = els.screen.focusCount;
      events.el('fs', 'click');
      assert.strictEqual(reqs, 1, 'first #fs click should requestFullscreen');
      assert.strictEqual(exits, 0, 'first #fs click should not exitFullscreen');
      assert.strictEqual(document.fullscreenElement, els.screen);
      events.el('fs', 'click');
      assert.strictEqual(reqs, 1, 'second #fs click while fullscreen should not call requestFullscreen again');
      assert.strictEqual(exits, 1, 'second #fs click while fullscreen should call exitFullscreen');
      assert.strictEqual(document.fullscreenElement, null);
      assert.strictEqual(els.screen.focusCount, f0 + 2, '#fs click must keep returning focus to #screen');
    } finally {
      els.screen.requestFullscreen = prevReq;
      document.fullscreenElement = prevEl;
      document.exitFullscreen = prevExit;
    }
  },

  'R55 gamepad button press calls auInit on title floor-select and resumes suspended AudioContext'() {
    const html = fs.readFileSync(HTML_PATH, 'utf8');
    const js = html.split('<script>')[1].split('</script>')[0].replace(/\}\)\(\);\s*$/, 'window.__peek = code => eval(code);\n})();\n');
    const bootGp = startState => {
      const mkEl = () => ({ addEventListener() {}, classList:{ toggle() {}, add() {}, remove() {}, contains:() => true }, setAttribute() {}, focus() {}, dataset:{}, textContent:'' });
      const mEls = { game:createCanvas(320, 240), screen:mkEl(), snd:mkEl(), crt:mkEl(), fs:mkEl(), pad:mkEl() };
      let created = 0, resumed = 0, acState = startState, pads = [];
      function FakeAC() {
        created++;
        const p = () => ({ value:0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
        const n = () => ({ gain:p(), frequency:p(), detune:p(), Q:p(), delayTime:p(), connect() {}, start() {}, stop() {} });
        return { get state() { return acState; }, currentTime:0, sampleRate:44100, destination:{}, createGain:n, createWaveShaper:n, createBiquadFilter:n, createDelay:n, createOscillator:n, createBufferSource:n, createBuffer:() => ({ getChannelData:() => new Float32Array(44100) }), suspend() { acState = 'suspended'; return Promise.resolve(); }, resume() { resumed++; acState = 'running'; return Promise.resolve(); } };
      }
      const sb = {
        console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, Float32Array, Uint8Array, Uint8ClampedArray, Error, TypeError, Promise,
        setTimeout:() => 0, setInterval:() => 0, requestAnimationFrame:() => {}, addEventListener() {},
        document:{ getElementById:id => mEls[id], createElement:() => createCanvas(1, 1), querySelectorAll:() => [], addEventListener() {}, hidden:false },
        localStorage:{ getItem:() => null, setItem:() => {} }, navigator:{ getGamepads:() => pads }, location:{ hash:'' }, AudioContext:FakeAC,
      };
      sb.window = sb; sb.globalThis = sb;
      vm.runInNewContext(js, sb);
      return { g:sb.__HMVP, pk:sb.__peek, setPad:btns => { pads = [{ axes:[0, 0], buttons:Array.from({ length:16 }, (_, i) => ({ pressed:btns.includes(i) })) }]; }, stats:() => ({ created, resumed, acState }) };
    };
    // 1. Cold title floor-select via gamepad D-pad Right initializes AudioContext
    const a = bootGp('running');
    a.g.update();
    assert.strictEqual(a.stats().created, 0, 'idle polling without gamepad press must not create AudioContext');
    a.setPad([15]); a.g.update();
    assert.strictEqual(a.pk('startFloor'), 'f1', 'gamepad D-pad right selects next floor');
    assert.strictEqual(a.stats().created, 1, 'gamepad press on title must call auInit()');
    // 2. Suspended AudioContext resumes on new gamepad press during play, without spamming while held
    const b = bootGp('suspended');
    b.g.goto('b1', { seed:1, pick:[0, 0, 0] });
    b.pk('auInit()'); b.g.update();
    b.setPad([0]); b.g.update();
    assert.strictEqual(b.stats().resumed, 1, 'gamepad press during play must resume suspended AudioContext');
    assert.strictEqual(b.stats().acState, 'running');
    b.g.update();
    assert.strictEqual(b.stats().resumed, 1, 'holding gamepad button must not spam resume()');
  },

  'R56 touch pad purple X/Y .on highlight is not overridden by .ab .pb.on'() {
    const css = fs.readFileSync(HTML_PATH, 'utf8').split('<style>')[1].split('</style>')[0];
    const stripped = css.replace(/@media[^{]+\{[\s\S]*?\}\s*\}/g, '');
    const rules = [];
    for (const m of stripped.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      const decls = {};
      for (const d of m[2].split(';')) { const i = d.indexOf(':'); if (i > 0) decls[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).trim().toLowerCase(); }
      for (const sel of m[1].split(',').map(s => s.trim()).filter(Boolean)) rules.push({ sel, decls, order:rules.length });
    }
    const resolveBg = cls => {
      let best = null;
      for (const r of rules) {
        const bg = r.decls['background-color'] || r.decls['background'];
        if (!bg) continue;
        const parts = r.sel.split(/\s+/), last = parts[parts.length - 1], prev = parts.slice(0, -1);
        if (prev.length > 1 || (prev.length === 1 && prev[0] !== '.ab')) continue;
        const req = last.match(/\.[a-z0-9_-]+/gi);
        if (!req || req.join('') !== last || !req.every(c => cls.includes(c.slice(1)))) continue;
        const sp = (r.sel.match(/#[a-z0-9_-]+/gi) || []).length * 1000 + (r.sel.match(/\.[a-z0-9_-]+/gi) || []).length;
        if (!best || sp > best.sp || (sp === best.sp && r.order > best.order)) best = { sp, order:r.order, bg };
      }
      return best && best.bg;
    };
    assert.strictEqual(resolveBg(['pb', 'x', 'on']), '#6a50c0', 'X button .on should highlight purple');
    assert.strictEqual(resolveBg(['pb', 'y', 'on']), '#6a50c0', 'Y button .on should highlight purple');
    assert.strictEqual(resolveBg(['pb', 'a', 'on']), '#c8306a', 'A button .on should highlight pink');
    assert.strictEqual(resolveBg(['pb', 'b', 'on']), '#c8306a', 'B button .on should highlight pink');
  },

  'R57 fullscreen preserves 4:3 canvas aspect ratio via object-fit:contain and :fullscreen rule'() {
    const css = fs.readFileSync(HTML_PATH, 'utf8').split('<style>')[1].split('</style>')[0];
    assert.ok(/\.screen\s+canvas[^{]*\{[^}]*object-fit\s*:\s*contain/i.test(css), '.screen canvas missing object-fit:contain');
    assert.ok(/\.screen:fullscreen[^{]*\{[^}]*aspect-ratio\s*:\s*auto/i.test(css), '.screen:fullscreen missing aspect-ratio:auto');
    assert.ok(/\.screen:fullscreen\s+canvas[^{]*\{[^}]*object-fit\s*:\s*contain/i.test(css), '.screen:fullscreen canvas missing object-fit:contain');
  },

  'R58 narrow-screen responsive .pad rule fits inside 360px portrait smartphones'() {
    const css = fs.readFileSync(HTML_PATH, 'utf8').split('<style>')[1].split('</style>')[0];
    const mq = /@media\s*\(\s*max-width\s*:\s*(\d+)px\s*\)\s*\{([\s\S]*?\})\s*\}/i.exec(css);
    assert.ok(mq, 'missing @media (max-width:...) rule for narrow portrait screens');
    assert.ok(Number(mq[1]) >= 452, `@media max-width (${mq[1]}px) must cover overflow below 452px`);
    const body = mq[2];
    const dpad = /\.dpad\{[^}]*grid-template-columns\s*:\s*repeat\(\s*3\s*,\s*(\d+)px\s*\)/i.exec(body);
    const ab = /\.ab\{[^}]*grid-template-columns\s*:\s*repeat\(\s*3\s*,\s*(\d+)px\s*\)/i.exec(body);
    const mid = /\.mid\s+\.pb\{[^}]*width\s*:\s*(\d+)px/i.exec(body);
    const gap = /\.pad\{[^}]*gap\s*:\s*(\d+)px/i.exec(body);
    const cabPad = /\.cab\{[^}]*padding\s*:\s*(\d+)px/i.exec(body);
    const bodyPad = /body\{[^}]*padding-left\s*:\s*max\(\s*(\d+)px/i.exec(body);
    assert.ok(dpad && ab && mid && gap && cabPad && bodyPad, 'narrow @media block missing compact pad sizing rules');
    const padW = Number(dpad[1]) * 3 + 4 + Number(mid[1]) + Number(ab[1]) * 3 + 4 + Number(gap[1]) * 2;
    const chromeW = Number(bodyPad[1]) * 2 + Number(cabPad[1]) * 2 + 4;
    assert.ok(padW + chromeW <= 360, `narrow .pad total width ${padW + chromeW}px exceeds 360px portrait viewport`);
  },

  'R59 waterbed and jack-in-the-box bounces reset fartJumped and coyote without clobbering launch'() {
    // 1. 2F waterbed held-jump bounce unlocks post-bounce air-fart and clears coyote
    G.goto('f2', { seed:1, pick:[0, 0, 0, 0] });
    const P1 = G.P;
    P1.x = 135 * T; P1.y = 13 * T - 32; P1.vx = 0; P1.vy = 0; P1.onGround = true;
    step({});
    step({ right:1, jump:1 });
    for (let i = 0; i < 10; i++) step({ right:1, jump:1 });
    step({ right:1, fart:1 });
    assert.strictEqual(P1.fartJumped, true, 'setup: initial air-fart should set fartJumped');
    let bounced = false;
    for (let i = 0; i < 60; i++) {
      step({ right:P1.x < 138 * T ? 1 : 0, jump:1 });
      if (P1.bounceT === 24) { bounced = true; break; }
    }
    assert.ok(bounced, 'setup: should bounce on 2F waterbed');
    assert.strictEqual(P1.fartJumped, false, 'waterbed bounce must reset P.fartJumped');
    assert.strictEqual(P1.coyote, 0, 'waterbed bounce must clear P.coyote');
    let farts = 0;
    for (let i = 0; i < 40; i++) {
      step({ jump:1 });
      if (P1.fartCd === 0 && !P1.onGround && P1.vy > 0) {
        const before = G.clouds.length;
        step({ fart:1 });
        assert.ok(G.clouds.length > before && P1.vy <= -3.5, `post-bounce air-fart failed (vy=${P1.vy})`);
        farts++; break;
      }
    }
    assert.strictEqual(farts, 1, 'should reach airborne post-bounce air-fart window');
    // 2. 3F jack-in-the-box auto-bounce (no jump held) also resets fartJumped and coyote
    G.goto('f3', { seed:1, pick:[0, 0, 2] });
    const P2 = G.P;
    P2.x = 87 * T; P2.y = 13 * T - 32; P2.vx = 0; P2.vy = 0; P2.onGround = true;
    step({});
    step({ right:1, jump:1 });
    for (let i = 0; i < 6; i++) step({ right:1, jump:1 });
    for (let i = 0; i < 16; i++) step({ right:1 });
    step({ fart:1 });
    bounced = false;
    for (let i = 0; i < 60; i++) {
      step({ right:P2.x < 91.2 * T ? 1 : 0, left:P2.x > 92 * T ? 1 : 0 });
      if (P2.bounceT === 24) { bounced = true; break; }
    }
    assert.ok(bounced, 'setup: should auto-bounce on 3F jack-in-the-box');
    assert.strictEqual(P2.fartJumped, false, '3F auto-bounce must reset P.fartJumped');
    assert.strictEqual(P2.coyote, 0, '3F auto-bounce must clear P.coyote');
  },

  'R60 toilet geyser launch clears coyote, jumpBuf and fartJumped so jump does not cancel launch'() {
    // 1. Pressing jump immediately after geyser launch still reaches row-4 shelf (P.y <= 32)
    G.goto('f2', { seed:1, pick:[0, 0, 0, 0] });
    const P1 = G.P, t1 = G.toys.find(t => t.kind === 'toilet');
    assert.ok(t1, 'f2 must have toilet toy');
    P1.x = t1.x - 16; P1.y = 13 * T - 32; P1.vx = 0; P1.vy = 0; P1.face = 1;
    step({}); step({ fire:1 });
    let launched = false;
    for (let i = 0; i < 30; i++) { step({}); if (t1.launched) { launched = true; break; } }
    assert.ok(launched, 'setup: toilet geyser should launch player');
    assert.strictEqual(P1.coyote, 0, 'geyser launch must clear P.coyote');
    assert.strictEqual(P1.jumpBuf, 0, 'geyser launch must clear P.jumpBuf');
    step({ jump:1 });
    let minY = P1.y;
    for (let i = 0; i < 60; i++) { step({ jump:1 }); if (P1.y < minY) minY = P1.y; }
    assert.ok(minY <= 32, `jump press on geyser launch clobbered height (minY=${minY.toFixed(1)} > 32)`);
    // 2. Air-farting into the geyser resets P.fartJumped on launch
    G.goto('f2', { seed:1, pick:[0, 0, 0, 0] });
    const P2 = G.P, t2 = G.toys.find(t => t.kind === 'toilet');
    P2.x = t2.x - 16; P2.y = 13 * T - 32; P2.vx = 0; P2.vy = 0; P2.face = 1;
    step({}); step({ fire:1 });
    for (let i = 0; i < 8; i++) step({});
    step({ jump:1 }); step({}); step({ fart:1 });
    launched = false;
    for (let i = 0; i < 20; i++) { step({}); if (t2.launched) { launched = true; break; } }
    assert.ok(launched, 'setup: geyser should launch airborne player');
    assert.strictEqual(P2.fartJumped, false, 'geyser launch must reset P.fartJumped');
  },

  'R61 roof pit-fall respawn resets windT so wind does not resume immediately without warning'() {
    G.goto('rf', { seed:1, pick:[0, 0, 0] });
    const P = G.P;
    P.x = 200; P.y = 13 * T - 32; P.vx = 0; P.vy = 0;
    step({});
    peek('windT = 400; windDir = 1;');
    P.y = 270;
    step({});
    assert.strictEqual(G.state, 'fall', 'setup: pit drop should enter fall state');
    for (let i = 0; i < 71; i++) step({});
    assert.strictEqual(G.state, 'play', 'setup: should resume play after respawn');
    assert.strictEqual(P.fartJumped, false, 'respawn must reset P.fartJumped');
    assert.strictEqual(P.coyote, 0, 'respawn must reset P.coyote');
    assert.strictEqual(P.jumpBuf, 0, 'respawn must reset P.jumpBuf');
    const x0 = P.x;
    step({});
    assert.ok(Math.abs(peek('wind')) < 0.001, `wind resumed immediately after respawn (wind=${peek('wind')})`);
    assert.ok(peek('windT') <= 2, `windT was not reset on respawn (windT=${peek('windT')})`);
    assert.ok(Math.abs(P.x - x0) < 0.001, `player pushed by wind on frame 1 after respawn (dx=${Math.abs(P.x - x0)})`);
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

  'R62 a chorded mouse click on the screen releases its hold (title and scene), and never leaks Jump into play'() {
    const chord = (id = 1) => {
      events.el('screen', 'pointerdown', { pointerId:id, button:0, buttons:1 }); G.update();
      events.window('pointermove', { pointerId:id, button:2, buttons:3 });
      events.window('pointermove', { pointerId:id, button:0, buttons:2 });
      events.window('pointerup', { pointerId:id, button:2, buttons:0 }); G.update();
    };
    // scene: left down, right down, left up, right up
    G.goto('f2', { seed:1, pick:[0, 0, 0, 0] }); peek('runScenes(INTRO, () => {})'); G.update();
    chord();
    assert.deepStrictEqual([peek('touch.jump'), peek('screenTouches.size')], [0, 0], 'scene: chorded click left Jump held');
    G.goto('f2', { seed:1, pick:[0, 0, 0, 0] });
    G.P.x = 138 * T; G.P.y = 12 * T - G.P.h; G.P.vy = 0; G.P.onGround = true;
    G.update(); G.update();
    assert.ok(peek('held.jump') === 0 && G.P.vy > -0.5, `held Jump leaked into play (held.jump=${peek('held.jump')}, vy=${G.P.vy})`);
    // title: Start must release too
    events.window('blur'); peek("state = 'title'; stateT = 100;"); G.update();
    chord();
    assert.deepStrictEqual([peek('touch.start'), peek('screenTouches.size')], [0, 0], 'title: chorded click left Start held');
    // the hold ends as soon as the left button lifts, before the right is released
    events.window('blur'); peek("state = 'title'; stateT = 100;");
    events.el('screen', 'pointerdown', { pointerId:1, button:0, buttons:1 });
    events.window('pointermove', { pointerId:1, button:2, buttons:3 });
    assert.strictEqual(peek('touch.start'), 1, 'hold dropped while left still down');
    events.window('pointermove', { pointerId:1, button:0, buttons:2 });
    assert.strictEqual(peek('touch.start'), 0, 'hold kept after the left button lifted');
    events.window('pointerup', { pointerId:1, button:2, buttons:0 });
    // right released first: the left hold stays until the left lifts
    events.window('blur'); peek("state = 'title'; stateT = 100;");
    events.el('screen', 'pointerdown', { pointerId:1, button:0, buttons:1 });
    events.window('pointermove', { pointerId:1, button:2, buttons:3 });
    events.window('pointerup', { pointerId:1, button:2, buttons:1 });
    assert.strictEqual(peek('touch.start'), 1, 'releasing only the right button dropped the left hold');
    events.window('pointerup', { pointerId:1, button:0, buttons:0 });
    assert.strictEqual(peek('touch.start'), 0, 'left release did not clear');
    // other pointers never release a tracked one (hover with no buttons, a second pointer's up)
    events.window('blur'); peek("state = 'title'; stateT = 100;");
    events.el('screen', 'pointerdown', { pointerId:10, button:0, buttons:1 });
    events.window('pointermove', { pointerId:11, button:-1, buttons:0 });
    events.window('pointerup', { pointerId:11, button:2, buttons:0 });
    assert.strictEqual(peek('touch.start'), 1, 'an untracked pointer released the hold');
    events.window('pointerup', { pointerId:10, button:0, buttons:0 });
    assert.strictEqual(peek('touch.start'), 0, 'tracked release did not clear');
    events.window('blur');
  },

  'R63 gamepad-only play with an autoplay-blocked AudioContext shows an unlock prompt, and a key/click unlocks it'() {
    peek('auInit()');
    const c = audio.ctx, origResume = c.resume, nav = global.navigator.getGamepads;
    let gesture = false;
    c.resume = () => { if (gesture) c.state = 'running'; return { catch() {} }; };
    const pad = btns => { global.navigator.getGamepads = () => [{ axes:[0, 0], buttons:Array.from({ length:16 }, (_, i) => ({ pressed:btns.includes(i) })) }]; };
    const hint = () => drawn(() => G.render()).some(([s]) => /CLICK FOR SOUND/.test(String(s)));
    const gest = fn => { gesture = true; try { fn(); } finally { gesture = false; } };
    try {
      peek('setSound(true)'); c.state = 'suspended';
      G.goto('f1', { seed:1, pick:[0, 0, 0] });
      pad([0]); G.update(); pad([]); G.update();
      assert.strictEqual(c.state, 'suspended', 'setup: gamepad input must not unlock audio');
      assert.ok(hint(), 'no on-screen prompt while gamepad play is silent');
      assert.strictEqual(els.snd.textContent, 'ENABLE SOUND', `#snd says "${els.snd.textContent}" while audio is blocked`);
      // muted: no prompt, button says SOUND OFF
      peek('setSound(false)'); G.update();
      assert.ok(!hint(), 'prompt shown while muted'); assert.strictEqual(els.snd.textContent, 'SOUND OFF');
      peek('setSound(true)'); G.update();
      // demo: no prompt
      G.setDemo(true); assert.ok(!hint(), 'prompt shown in demo mode'); G.setDemo(false);
      // first click on #snd while blocked unlocks and keeps sound on (no double-click)
      gest(() => events.el('snd', 'click', {}));
      assert.deepStrictEqual([c.state, peek('AU.on'), els.snd.textContent], ['running', true, 'SOUND ON'], '#snd click while blocked should unlock, not mute');
      G.update(); assert.ok(!hint(), 'prompt still shown after unlock');
      gest(() => events.el('snd', 'click', {}));
      assert.strictEqual(peek('AU.on'), false, 'second #snd click should mute');
      peek('setSound(true)');
      // M while blocked unlocks and keeps sound on; any unmapped key also unlocks
      c.state = 'suspended'; G.update();
      gest(() => events.window('keydown', { code:'KeyM' }));
      assert.deepStrictEqual([c.state, peek('AU.on')], ['running', true], 'M while blocked should unlock, not mute');
      c.state = 'suspended'; G.update();
      gest(() => events.window('keydown', { code:'KeyQ' }));
      assert.strictEqual(c.state, 'running', 'an unmapped key did not unlock audio');
      // a click on the game screen unlocks too
      c.state = 'suspended'; G.update();
      gest(() => events.el('screen', 'pointerdown', { pointerId:1, button:0, buttons:1 }));
      events.window('pointerup', { pointerId:1, button:0, buttons:0 });
      assert.strictEqual(c.state, 'running', 'clicking the screen did not unlock audio');
      G.update(); assert.ok(!hint(), 'prompt stayed after unlock'); assert.strictEqual(els.snd.textContent, 'SOUND ON');
    } finally { c.resume = origResume; c.state = 'running'; global.navigator.getGamepads = nav; peek('setSound(true)'); events.window('blur'); }
  },

  'R67 attic jack-in-the-box runs wider than 2 tiles pair up from the run start (latent)'() {
    const W = 320;
    const heads = (c0, c1, camCol) => {
      G.goto('f3', { seed:1, pick:[0, 0, 0] });
      peek(`for (let x = ${c0}; x <= ${c1}; x++) map[12 * COLS + x] = 7;`);
      G.cam = camCol * T;
      return drawn(() => G.render(), 'disc').filter(([x, y, r, col]) => r === 4 && col === '#f8f0f0' && y >= 170 && y <= 192 && x >= -8 && x <= W + 8).map(([x]) => x).sort((a, b) => a - b);
    };
    const seams = (c0, c1, camCol) => { const out = []; for (let c = c0 + 1; c <= c1; c += 2) out.push((c - camCol) * T); return out.filter(x => x >= -8 && x <= W + 8); };
    for (const [c0, c1, camCol] of [[40, 43, 36], [40, 45, 36], [40, 43, 41]]) {
      const got = heads(c0, c1, camCol), want = seams(c0, c1, camCol);
      assert.deepStrictEqual(got, want, `run cols ${c0}..${c1} at camCol ${camCol}: heads at [${got}] instead of [${want}]`);
    }
  },

  'R68 CRT and FULLSCREEN clicks unlock autoplay-blocked audio like the other toolbar buttons'() {
    peek('auInit()');
    const c = audio.ctx, origResume = c.resume;
    let gesture = false;
    c.resume = () => { if (gesture) c.state = 'running'; return { catch() {} }; };
    const hint = () => drawn(() => G.render()).some(([s]) => /CLICK FOR SOUND/.test(String(s)));
    try {
      peek('setSound(true)');
      G.goto('b1', { seed:1, pick:[0, 0, 0] });
      for (const id of ['crt', 'fs']) {
        c.state = 'suspended'; G.update();
        assert.ok(hint(), `setup: prompt shown before clicking #${id}`);
        gesture = true; try { events.el(id, 'click', {}); } finally { gesture = false; }
        G.update();
        assert.deepStrictEqual([c.state, peek('AU.on'), els.snd.textContent, hint()], ['running', true, 'SOUND ON', false], `#${id} click did not unlock audio`);
      }
      events.el('crt', 'click', {});
    } finally { c.resume = origResume; c.state = 'running'; peek('setSound(true)'); }
  },

  'R69 tab return hides the sound prompt only while resume() is in flight, and not forever'() {
    peek('auInit()');
    const c = audio.ctx, origResume = c.resume, origSuspend = c.suspend;
    let pending = [];
    c.suspend = () => { c.state = 'suspended'; return { then() {}, catch() {} }; };
    c.resume = () => { const t = { cbs:[], then(ok, bad) { this.cbs.push([ok, bad]); return this; }, catch() { return this; } }; pending.push(t); return t; };
    const settle = (ok = true) => { const ps = pending; pending = []; for (const t of ps) for (const [a, b] of t.cbs) (ok ? a : b)(); };
    const hint = () => drawn(() => G.render()).some(([s]) => /CLICK FOR SOUND/.test(String(s)));
    const tab = () => { document.hidden = true; events.document('visibilitychange'); document.hidden = false; events.document('visibilitychange'); };
    try {
      peek('setSound(true)'); c.state = 'running';
      G.goto('b1', { seed:1, pick:[0, 0, 0] }); G.update();
      // normal return: no flash while resume is in flight, prompt never appears once it lands
      tab(); G.update();
      assert.ok(!hint() && els.snd.textContent === 'SOUND ON', `tab return flashed the blocked-sound UI (#snd="${els.snd.textContent}")`);
      c.state = 'running'; settle(); G.update();
      assert.ok(!hint() && els.snd.textContent === 'SOUND ON', 'UI wrong after resume landed');
      // resume settles but the context is still suspended: prompt must show
      tab(); c.state = 'suspended'; settle(); G.update();
      assert.ok(hint() && els.snd.textContent === 'ENABLE SOUND', 'resume settled suspended but no prompt');
      c.state = 'running'; G.update();
      // resume rejects: prompt must show
      c.state = 'running'; tab(); settle(false); G.update();
      assert.ok(hint(), 'resume rejected but no prompt');
      c.state = 'running'; G.update();
      // resume never settles (blocked without a gesture): prompt must appear within 2s, not be hidden forever
      tab();
      let shown = false;
      for (let i = 0; i < 120 && !shown; i++) { G.update(); shown = hint(); }
      assert.ok(shown, 'a resume() that never settles hides the sound prompt forever');
      // gamepad-style blocked resume (no tab return) still shows the prompt at once
      pending = []; peek('AU.resuming = null; AU.tabSuspended = false;'); c.state = 'suspended';
      peek('auInit()'); G.update();
      assert.ok(hint(), 'non-tab blocked resume hid the prompt');
    } finally { c.resume = origResume; c.suspend = origSuspend; c.state = 'running'; document.hidden = false; peek('AU.resuming = null; AU.tabSuspended = false; AU.suspending = null; setSound(true);'); }
  },

  'R70 web embed safety: editable inputs ignored, CRT persists, screen taps advance floorcard/tally, unsupported fullscreen hidden'() {
    G.goto('b1', { seed:1, pick:[0, 0, 0] }); G.update();
    for (const target of [{ tagName:'INPUT' }, { tagName:'TEXTAREA' }, { tagName:'DIV', isContentEditable:true }]) {
      let pd = false;
      events.window('keydown', { code:'Space', target, preventDefault() { pd = true; } });
      assert.strictEqual(pd, false, `${target.tagName} keydown was prevented`);
      assert.strictEqual(G.kbd.jump, 0, `${target.tagName} keydown set kbd.jump`);
    }
    const saved = {};
    const origSet = localStorage.setItem;
    localStorage.setItem = (k, v) => { saved[k] = v; };
    try {
      const startOn = peek('crtOn');
      events.el('crt', 'click');
      assert.strictEqual(saved.hmvp_crt, startOn ? '0' : '1', 'CRT click did not persist to localStorage');
      events.el('crt', 'click');
      assert.strictEqual(saved.hmvp_crt, startOn ? '1' : '0', 'second CRT click did not restore localStorage');
    } finally { localStorage.setItem = origSet; }
    // screen tap advances floorcard and tally
    peek('state = "floorcard"; stateT = 35;');
    events.el('screen', 'pointerdown', { pointerId:1, button:0 });
    events.window('pointerup', { pointerId:1, button:0 });
    G.update();
    assert.strictEqual(G.state, 'play', 'screen tap did not advance floorcard');
    peek('state = "tally"; stateT = 130; tally = clearBonus = 2000;');
    events.el('screen', 'pointerdown', { pointerId:2, button:0 });
    events.window('pointerup', { pointerId:2, button:0 });
    G.update();
    assert.strictEqual(G.state, 'floorcard', 'screen tap did not advance tally');
    assert.strictEqual(els.fs.hidden, true, '#fs should hide when Fullscreen API is unavailable');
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
