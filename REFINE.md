# Refiner Log — Heavy Metal Vomit Party

Regression suite: `test/regress.cjs` (`npm run test:regress`). Each test is named after its finding ID. To run only some: `node test/regress.cjs R20 R5`.
Red check: `HMVP_HTML=../heavy-metal-vomit-party-red/index.html node test/regress.cjs`. The red worktree is clean at `226f850`, and I confirmed its `index.html` is byte-identical to a fresh build of its `src/`. Set `REGRESS_VERBOSE=1` for full assertion diffs.
Harness changes in `test/headless.cjs`, all additive: an optional `HMVP_HTML` path, recorded window/document/element listeners (`events`), a focus counter on stub elements, and a `peek(code)` eval hook inside the game's IIFE. Existing suites are unaffected.

Suite results on this folder (2026-11-29): `npm test` ✅ · `npm run test:demo` ✅ · `npm run test:remix` ✅ · `npm run test:regress` ✅ 20/20.
On the red worktree: 20/20 regression tests fail, each on its own finding's assertion.

---

### R20 — REFINED → VERIFIED by breaker (t7), 20/20 `test:regress`
- **Test**: `R20 flood water does not kill unengaged enemies offscreen, but still slips stunned ones`
- **Red**: fails with `b1: free score with no attack`. **Here**: passes.
- **Review of the change** (`src/game.js`, slip loop in `updateEnemy`: `if (p.perm && !e.stun && !e.slimed) continue;`):
  - It's scoped correctly. It only gates permanent flood puddles, and player puke puddles (`!p.perm`) behave as before.
  - `e.stun` is set only through `hitEnemy` (blob 12, snot 6, fart cloud 55, feedback amp 90), and `e.slimed` only by a snot hit. So "engaged" always means the player attacked that enemy. No enemy-only path sets either one; mosher wall-dizzy uses `mode`/`mt`, not `stun`.
  - FLOODS exist only on B1 slot 0 v2 and 1F slot 0 v2. Both are covered by the test.
  - The stunned-enemy half of the test checks that the water isn't inert: a stunned enemy on flood water still slips and loses 1 HP.
  - Minor, no change needed: `e.stun` is decremented earlier in the same frame, so a 6-frame snot stun gives about 5 frames of slip eligibility. The 150-frame `slimed` timer covers snot hits anyway.

---

### R21 — REFINED → VERIFIED by breaker (t7), 21/21 `test:regress`
- **Test**: `R21 song channels stay loop-aligned and stage solos open on the downbeat`
- **Red**: fails with `stage.lead has 127 steps in a 128-step song` (and the same for party, upstairs, attic and roof). **Here**: passes. All four suites pass (`test:regress` 21/21).
- **What it checks**:
  - Every channel of every song (all 11) has a step count that divides the song length. Shorter channels loop on purpose, but a token merge drops one step and breaks that.
  - The five opening solo notes are at the right step with the right pitch and length: stage B4 @48 ×2, party A4 @48 ×1, upstairs D5 / attic C5 / roof B4 @64 ×4.
- **Review of the change** (`src/audio.js`):
  - Padding `rep()` with spaces is safe. `parse()` does `str.trim().split(/\s+/)`, so leading, trailing or doubled spaces never produce empty tokens. I confirmed that no other song's step count changed: title, final, boss, glory, win and over match red exactly.
  - The padding fixes the whole class of bug. The extra literal spaces in the five lead strings are redundant now but harmless.
  - Not a problem: drum tracks now have doubled spaces (`rep(…) + " K …"`), which parse the same.

---

### R22 — REFINED → VERIFIED by breaker (t7), 22/22 `test:regress`
- **Test**: `R22 killing a TV mid-zap cuts its beam and lets the rescued guest walk off`
- **Red**: fails with `dead TV is still firing its beam`. With that assertion removed, it also fails with `rescued guest vanished after 0 frames`, so both halves of the finding are covered. **Here**: passes. All four suites pass (`test:regress` 22/22).
- **Review of the change** (`src/game.js`):
  - **Beam filter** (`!b.tv || b.tv.on`): it runs at the end of `updatePlay`, after `updateBlobs` and `updateSnots` have hit TVs, so the beam is gone on the same frame the TV dies. Storm/smite beams (`src/game.js:605`) have no `tv` field and are untouched. `resetLevel` already clears `beams`, and nothing turns a TV back on mid-level, so a linked beam can't come back.
  - **`d.t = 0` on rescue**: `d.t` is only read by the zap fallback (`d.t > 170`, which can't happen once `d.tv` is null), the despawn timer (`d.t > 150`) and the dialogue window in `drawDazed` (`10 < d.t < 80`). Resetting it gives the rescued guest the full walk-off and dialogue, as intended. The R5 dialogue seed is a separate field and isn't affected.
  - Nothing missed nearby: a TV that is hit but not destroyed keeps its beam, which is correct. A guest who finishes the zap is turned back as before.

---

## Backfill (already VERIFIED by the breaker; recorded here, not handed back)

| ID | Status | Test | Fails on red with |
|---|---|---|---|
| R1 | REFINED | `R1 checkpoint respawn has no frame-1 or grace-window ambush (and keeps enemies ahead, CR4)` | e.g. `b1 0,0,0 CP1: rat within 48px on frame 1` (sweeps all floors × slot combos × checkpoints; also asserts CR4 ahead-spawns stay pending) |
| R2 | REFINED | `R2 suspended AudioContext queues no audio sources during demo play` | `562 sources queued on a suspended context` (mock AudioContext; also checks that a running context still makes sound) |
| R3 | REFINED | `R3 multi-touch across title->scene leaves no stuck touch.start` | `touch.start stuck at 1` |
| R4 | REFINED | `R4 SOUND and CRT buttons hand focus back to the game screen` | `#snd click left focus on the button` |
| R5 | REFINED | `R5 purged enemy away from TVs shows one steady dialogue line` | `dialogue strobed through WHY AM I IN A TIE? / MY GLASSES ARE FAKE / …` |
| R6 | REFINED | `R6 Glory One phase-2 second spotlight tracks the player after a slow first strike` | `second strike locked 274.2px from the player` |
| R7 | REFINED | `R7 2F air-guitar shockwave travels along the one-way shelf` | `shockwave died on its first frames on the shelf` |
| R8 | REFINED | `R8 enemies cannot walk left out of the locked roof arena` | `an enemy reached x=2304.0 (arena starts at 2432)` |
| R9 | REFINED | `R9 a mid-frame player death stops the rest of the frame` | `TV was destroyed after the player died` |
| R10 | REFINED | `R10 tally hides PRESS START while counting, and Start skips the count (CR1)` | `PRESS START shown while the bonus is still counting` (also covers CR1: the next press advances to the floor card) |
| R11 | REFINED | `R11 B1 flood water never sits on top of the amp` | `col 25 y 192` |
| R12 | REFINED | `R12 tab-hide during hit-stop clears buffered presses` | `phantom jump on unpause (vy=-1.94)` |
| R13 | REFINED | `R13 destroying the TV ends a purged guest's zap flash` | `zap flash kept going after the TV died` |
| R14 | REFINED | `R14 releasing a second key for the same action keeps the first held` | `kbd.right dropped while ArrowRight is still held` |
| R15 | REFINED | `R15 roof weathervane crossbar stays on its pole in leftward wind` | `wind -0.5: crossbar spans 162..186, pole at 150` |
| R16 | REFINED | `R16 no ground prop hangs over an open pit on any floor or slot combo` | e.g. `b1 0,0,0 boxes@600 over pit col 37` (pixel-measured prop spans × every slot combo) |
| R17 | REFINED | `R17 fart double-jump keeps full height when Jump is released first` | `releasing Jump cut the fart boost: rose 8.4px vs 38.6px held` |
| R18 | REFINED | `R18 tapping the screen exits demo mode from gameplay` | `screen tap during demo play was ignored` |
| R19 | REFINED | `R19 broadcast pages reveal every item before NEXT or advancing` | `NEXT shown while items are still hidden` |

Not covered by their own tests: CR2 (Enter repeat after a toolbar click) and CR3 (pushback upheld, no change). CR1 and CR4 are covered inside R10 and R1.
