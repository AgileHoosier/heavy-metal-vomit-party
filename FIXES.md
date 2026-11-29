# Builder Fixes — Heavy Metal Vomit Party

Branch: `fix/review-fixes`  
Build: `node build.mjs` (`index.html` rebuilt after all source changes)  
Verification: `npm test`, `npm run test:regress`, `npm run test:demo`, `npm run test:remix`, and targeted repro checks for R1–R22 + CR1–CR4 all passing.

---

### R1 — FIXED
- **Change**:
  1. In `src/game.js` (`resetLevel`), suppressed spawns at or behind the checkpoint respawn point (`x * T <= startX`) so enemies behind/on the checkpoint lamp (e.g., B1 CP3, 1F CP1, 1F CP3 slot-2 Mosher, 3F CP1, 3F CP2, RF CP1, RF CP3) no longer spawn behind or on top of the player on respawn, while still preserving enemies ahead of the checkpoint (per CR4).
  2. Shifted the three level spawns that sat 1–2 tiles onto a checkpoint lamp onto clear nearby floor ahead: `f1` `['ground', 102]` → `106`, `f1` `['aerobic', 137]` → `142`, and `f3` `['pusher', 142]` → `145`.
  3. Kept brief respawn invulnerability (`if (fromCp) P.inv = 90;`, 1.5s).
- **Verification**: Across all 7 reopened checkpoints (1F CP3, 1F CP2, 3F CP3, B1 CP3, RF CP1, RF CP3, 3F CP2), zero enemies spawn within 48px on frame 1, zero damage occurs during the 90-frame grace window, and ahead enemies remain present in the level.

### R2 — FIXED
- **Change**: In `src/audio.js`, gated `sched()` (`AU.ctx.state !== 'running'`) and `sfx()` (`AU.ctx.state === 'running'`) so no music or SFX Web Audio nodes are created or scheduled while the `AudioContext` is suspended (autoplay-blocked demo mode or gamepad start).
- **Verification**: Mock `AudioContext` in `'suspended'` state queued 353 sources over 30s of demo play before fix; 0 sources queued after fix.

### R3 — FIXED
- **Change**: In `src/game.js`, replaced the scalar `screenTouch` with a `screenTouches` `Map` keyed by `pointerId`, clearing any prior mapping for that pointer on `pointerdown` and releasing `touch[action]` on `pointerup`/`pointercancel` only when no remaining screen pointer holds that action (and clearing `screenTouches` on `blur`).
- **Verification**: Multi-touch across Title→Scene (`pointerdown` 1 in `'title'`, `pointerdown` 2 in `'scene'`, release both) previously left `touch.start` stuck and broke `Enter` pause; after fix, `Enter` pauses gameplay normally.

### R4 — FIXED
- **Change**: In `src/game.js`, added `screenEl.focus()` to both the `#snd` and `#crt` button click handlers (matching `#fs`).
- **Verification**: Clicking `#snd` or `#crt` now returns focus to `#screen` so `Space` and `Enter` control gameplay instead of re-toggling the button.

### R5 — FIXED
- **Change**: In `src/game.js` (`killEnemy`), stored a stable `seed: (e.x | 0) + frame` on each created `dazed` entity; in `src/render.js` (`drawDazed`), keyed `seedPick(DAZED_LINES[d.type], ...)` on `d.seed` (falling back to `d.x | 0` if absent) so the dialogue line stays fixed instead of strobing as `d.x` moves.
- **Verification**: Confirmed purged `dazed` entities carry a constant `seed` and render one consistent line throughout `d.t = 11..79`.

### R6 — FIXED
- **Change**: In `src/game.js` (`updateHeli` `'spot'` state), added a per-strike `track` counter to `B.spot`, checked `S.track > 150` instead of `B.t > 150`, and reset `S.track = 0` alongside `S.lock = 0` when starting Phase 2 Strike 2.
- **Verification**: When Strike 1 takes >82 frames, Strike 2 now tracks across the arena (96 tracking frames, locking within 3.9px of the player instead of locking after 1 frame 253.8px away).

### R7 — FIXED
- **Change**: In `src/game.js` (`updateWaves`), changed the floor-under-wave check from `!isSolid(tileT(fx, Math.floor((gy + 2) / T)))` to `!isFloor(tileT(fx, Math.floor((gy + 2) / T)))` so shockwaves travel across one-way shelves (tile `3`), matching `edgeAhead()`.
- **Verification**: Floor 2F col 82 Air Guitar Undead shockwave now travels along the shelf and hits the player at col 80 instead of dying on frame 1.

### R8 — FIXED
- **Change**: In `src/game.js`, prevented enemies from leaving a locked boss arena to the left by returning `true` in `edgeAhead()` when `camLock && fx < ARENA_X + 2` and clamping `e.x >= ARENA_X + 2` (with `e.vx = Math.max(0, e.vx); e.hitWall = -1;`) after `moveBody(e)` in `updateEnemy()`.
- **Verification**: Roof boss (`heli`) spawned troops stay inside `x >= ARENA_X` over 300+ frames instead of walking offscreen left.

### R9 — FIXED
- **Change**: In `src/game.js` (`updatePlay`), added `if (state !== 'play') break/return` guards inside the enemy loop and across the subsequent entity update calls so mid-frame player death (`state = 'dying'`) immediately stops processing blobs, TVs, boss hits, pickups, and door transitions for that frame.
- **Verification**: Simultaneous enemy lethal contact and blob-hits-1HP-TV on the same frame now transitions to `'dying'` without destroying the TV.

### R10 — FIXED
- **Change**: In `src/render.js` (`drawTally`), gated `PRESS START` on `tally >= clearBonus` so the prompt never flashes while Start/Jump would be ignored; in `src/game.js` (`update` `'tally'`), pressing Start/Jump during the count-up (`stateT > 40 && tally < clearBonus`) now immediately completes the bonus count-up.
- **Verification**: With `clearBonus = 10,500`, `PRESS START` is hidden while counting up, pressing Start completes the bonus count-up, `PRESS START` then appears, and pressing Start advances cleanly to `'floorcard'`.

### R11 — FIXED
- **Change**: In `src/game.js` (`resetLevel`), restricted permanent `FLOODS` puddles to open floor tiles (`isSolid(tileT(c, 13)) && !isSolid(tileT(c, 12))`) at `y: GROUND`, preventing flood water from being placed on top of the guitar amp at B1 col 25.
- **Verification**: `G.goto('b1', { seed:1, pick:[2,0,0] })` now produces zero permanent puddles above `y = 208`.

### R12 — FIXED
- **Change**: In `src/render.js` (`visibilitychange` handler), cleared `frozenPress` for all actions when auto-pausing on `document.hidden`, matching manual pause in `src/game.js`.
- **Verification**: Pressing/releasing jump during `hitStop`, hiding/showing the tab, and unpausing with no keys held no longer triggers a phantom jump.

### R13 — FIXED
- **Change**: In `src/game.js` (`updateDazed`), reset `d.zap = 0` when `d.tv` is destroyed (`!d.tv.on`), stopping the electrocuted white-flash effect on freed guests.
- **Verification**: Destroying a TV mid-zap immediately clears `d.zap` to `0`.

### R14 — FIXED
- **Change**: In `src/game.js`, tracked held physical key codes in `keysDown = new Set()` and recomputed `kbd[a]` via `syncKbd(a)` on `keyup` (clearing `keysDown` on `blur`), while preserving the `kbd` action map shape used by `pollInput()` and tests.
- **Verification**: Holding `ArrowRight`, tapping and releasing `KeyD` now keeps `kbd.right === 1`.

### R15 — FIXED
- **Change**: In `src/render.js` (`drawProps` `'weathervane'`), kept the 24px crossbar centered on the pole (`x - 11`) regardless of wind direction and positioned the 4px arrowhead symmetrically (`wd > 0 ? x + 10 : x - 12`).
- **Verification**: Verified rendered pixels on Roof during leftward wind (`wind < 0`): crossbar stays centered across the pole with the arrowhead attached at the left tip and no detached bar to the right.

### R16 — FIXED
- **Change**: In `src/render.js` (`PROPS_B1`, `PROPS_F2`, `PROPS_F3`, `PROPS_RF`), repositioned the six reported pit-floating ground props onto adjacent solid floor tiles — plus `recordpile` on 3F (`x: 1500` -> `1620`), which also overlapped slot-2 pit variants:
  - B1 `boxes`: `600` -> `692`
  - 2F `lavalamp`: `2560` -> `2540`; `bgamps`: `2600` -> `2612`
  - 3F `mannequins`: `660` -> `700`; `recordpile`: `1500` -> `1620`; `cashbags`: `2600` -> `2616`
  - Roof `tvantenna`: `1700` -> `1676`
- **Verification**: Programmatic audit of all ground-resting props across all 5 floors and all slot variants confirms zero props overlap any pit column (`tileT(c, 13) === 0`).

---

## Code Review Follow-Ups (CR1–CR4)

### CR1 — FIXED
- **Change**: In `src/game.js` (`update` `'tally'`), when Start/Jump skips the tally count-up (`stateT > 40 && tally < clearBonus`), also advance `stateT = Math.max(stateT, 121)` so the `NEXT` footer and `PRESS START` prompt appear immediately and the next press advances without waiting out `stateT <= 120`. (Note: `src/render.js` already gated `PRESS START` inside `if (stateT > 120)`, so the prompt and input acceptance remain strictly aligned.)
- **Verification**: Pressing Start at `stateT = 50` completes the count-up and makes the next Start press immediately transition to `'floorcard'`.

### CR2 — FIXED
- **Change**: In `src/game.js` (`keydown` handler), ignored `e.repeat` keydowns for actions whose physical key is not already in `keysDown` (`if (e.repeat && !keysDown.has(e.code)) return;`), preventing held `Enter`/`Space` repeats from triggering `kbd.start`/`kbd.jump` after a toolbar button click shifts focus to `#screen`.
- **Verification**: Holding `Enter` on `#snd` (initial `keydown` on `<button>`, `click` moving focus to `#screen`, then `repeat: true` `keydown` on `#screen`) keeps gameplay in `'play'`, while a subsequent fresh `Enter` press pauses normally.

### CR3 — PUSHBACK (ALREADY PRESENT)
- **Reason**: The `#fs` (`FULLSCREEN`) button click handler at `src/game.js:163-166` already calls `screenEl.focus();` (and already did on `HEAD` prior to our edits, as also noted in R4 of `FINDINGS.md`). No code change needed.
- **Verification**: Firing `click` on `#fs` moves focus to `#screen`.

### CR4 — FIXED
- **Change**: In `src/game.js` (`resetLevel`), stopped deleting enemies ahead of a checkpoint on respawn by using `x * T <= startX` (suppressing only spawns at or behind the checkpoint lamp) combined with `if (fromCp) P.inv = 90;` and moving the three checkpoint-overlapping level spawns (`f1` cols 102/137, `f3` col 142) clear of the lamp.
- **Verification**: On 1F CP3 respawn, the ahead Aerobics Undead (`col 142`) remains spawned and fightable, while `P.inv = 90` and `<= startX` suppression prevent any checkpoint ambush.

---

### R17 — FIXED
- **Change**: In `src/game.js` (`updatePlayer`), set `p.bounceT = Math.max(p.bounceT, 18);` on mid-air fart double-jump (`p.vy = -4.6`) so releasing Jump before pressing Fart no longer triggers the variable-jump-height cutoff (`p.vy = -2.2`) on the next frame.
- **Verification**: Jumping from Floor 3F row 10, releasing Jump, and pressing Fart now reaches `minY = 32.0` and lands cleanly on the row-5 VOMITRON Record shelf (`y = 80`); `test:remix` 2F autopilot falls dropped from 5 to 0.

### R18 — FIXED
- **Change**: In `src/game.js` (`screenEl` `pointerdown`), mapped clicks/taps to `'start'` whenever `demo` is active (`const a = demo || state === 'title' ? 'start' : state === 'scene' ? 'jump' : null;`) so clicking/tapping `#screen` exits Demo Mode in every state (`'scene'`, `'floorcard'`, `'play'`, `'fall'`, `'tally'`, `'pause'`).
- **Verification**: Verified clicking `#screen` exits Demo Mode back to `'title'` from `'scene'`, `'floorcard'`, `'play'`, and `'tally'` cleanly without sticking `touch.start`.

### R19 — FIXED
- **Change**: In `src/render.js`, added `sceneDoneT(sc)` computing `Math.max(Math.ceil(sc.text.length * 1.6), sc.items && sc.items.length ? 30 + (sc.items.length - 1) * 22 + 1 : 0)` and used it in both `updateScene()` (fast-forward target and advance gate) and `drawScene()` (`NEXT ►` prompt gate), so broadcast cutscenes reveal all `sc.items` before flashing `NEXT ►` or advancing.
- **Verification**: On Floor B1 `BROADCAST[0]`, `NEXT ►` stays hidden while item 7 is unrevealed at frame 120, pressing Jump fast-forwards to reveal item 7 immediately without skipping the page, and the next press advances.

### R20 — FIXED
- **Change**: In `src/game.js` (`updateEnemy`), gated permanent flood-water slipping (`p.perm`) on player engagement (`if (p.perm && !e.stun && !e.slimed) continue;`), per both R20 and the referee's ruling in `RULINGS.md` ("stop the free offscreen kills without making the water inert for no reason"). Unengaged enemies patrolling B1/1F flood rooms no longer self-slip offscreen, award free score, or trigger phantom `hitStop`, while enemies stunned/slimed by player attacks (puke, snot rocket, fart cloud, feedback amp) still slip on the wet floor for bonus damage and knockback, and player-created puke puddles (`!p.perm`) remain unchanged.
- **Verification**: Standing still for 300 frames left of the flood room on both B1 (`pick: [2, 0, 0]`, `x = 220`) and 1F (`pick: [2, 0, 0]`, `x = 460`) produces 0 free score, 0 `hitStop` freezes, and all flooded-room enemies remain alive; stunning an enemy on the flood water still triggers `e.slip > 0` and `-1 HP`.

### R21 — FIXED
- **Change**: In `src/audio.js`, padded `rep(s, n)` with surrounding spaces (`' ' + Array(n).fill(s).join(' ') + ' '`) so concatenating `rep(...)` into note strings can never glue adjacent tokens together, and added the missing leading spaces after `rep(...)` in all five stage `lead` channels (`stage`, `party`, `upstairs`, `attic`, `roof`) for consistency with the drum tracks.
- **Verification**: Audited all 11 songs in `SONGS`: 0 invalid tokens, all 5 stage `lead` channels now parse to exact 128 steps matching `s.len === 128`, and every opening solo note (`B4` at step 48 in `stage`, `A4` at step 48 in `party`, `D5`/`C5`/`B4` at step 64 in `upstairs`/`attic`/`roof`) lands on its downbeat with exact pitch and sustain length.

### R22 — FIXED
- **Change**: In `src/game.js`, tagged TV zap beams with `tv: d.tv` (`updateDazed`), filtered `beams` with `(!b.tv || b.tv.on)` (`updatePlay`) so destroying or turning off a TV immediately cuts off its lightning beam without affecting storm beams, and reset `d.t = 0` alongside `d.tv = null; d.zap = 0;` when a dazed guest's TV goes off so rescued guests with `d.t > 150` walk away cleanly, deliver their dialogue, and fade out naturally.
- **Verification**: Destroying B1 TV #0 with a puke blob mid-zap (`d.t = 171`) clears the TV beam on frame 0 while preserving an active storm beam; on the next tick `d.tv === null`, `d.zap === 0`, `d.t === 0`, and the rescued guest walks away for 150 frames before despawning naturally.

---

## Referee Rulings Notes (`RULINGS.md`)
- **CR3**: Upheld — `#fs` already calls `screenEl.focus()` at `src/game.js:165`; no change needed.
- **R3 & R20 severity updates**: Noted (R3 → Medium, R20 → Low).
- **R20 design note**: Updated R20 fix from `if (p.perm) continue;` to `if (p.perm && !e.stun && !e.slimed) continue;` so flood water stays interactive when the player engages enemies in it while eliminating offscreen self-kills and free score.
