# Referee Rulings — Heavy Metal Vomit Party

Reviewed: `FINDINGS.md` (R1–R20), `FIXES.md` (R1–R19, CR1–CR4), the uncommitted diff on `fix/review-fixes`, and a headless repro. `npm test`, `npm run test:demo` and `npm run test:remix` all pass on the current working tree (2026-11-29).

Nothing is currently REOPENED, and R1–R19 are all FIXED and VERIFIED, so those have no open dispute. This round covers the builder's one pushback and the severities that look wrong.

---

### CR3 — UPHELD (builder's pushback stands)
`git show HEAD:src/game.js` already has `screenEl.focus()` in the `#fs` click handler, and the current tree still has it (`src/game.js:165`). The finding asks for a change that is already there, so no fix is needed. CR3 is not in `FINDINGS.md`; it came from the builder's code-review follow-ups.

### R20 — SEVERITY CHANGED to Low (finding stands, and it is still OPEN for the builder)
I reproduced it in the headless harness. On B1 with `pick:[2,0,0]`, standing at x≈200 for 300 frames, the pusher and the rat slip themselves to death on the permanent flood puddles while offscreen. That gives +300 score, 3 frames of hit-stop and an empty room. On 1F it also gives +300 and 3 hit-stop frames. The behaviour is real: permanent puddles (`src/game.js:469`) go through the same slip-damage path as puke puddles (`src/game.js:804-813`), and both remix slots spawn enemies inside their flood range. But it only makes the game easier. The player takes no damage, and there's no softlock or lost progress. Three frames of hit-stop is about 50 ms, which nobody will notice. The README says puddles make the Undead slip, so slipping in water is close to intended. What looks wrong is the offscreen self-kill and the free score. That is a polish or balance issue, not Medium. Whether it should be fixed at all is a design call: flood water slipping the Undead fits the puddle mechanic. A fix should stop the free offscreen kills without making the water inert for no reason.

### R3 — SEVERITY CHANGED to Medium
The pre-fix bug was real: `touch.start` stayed stuck, so `pressed.start` never fired again. But you need two pointers down across the title→scene change to trigger it, and a window blur clears it. While stuck, it mainly takes away pause/start, because jump still advances scenes and the tally. That is an input bug with a workaround and a narrow trigger, which is Medium, not High. The fix is VERIFIED either way, so this changes only how it's recorded.

### Severities reviewed and left unchanged
- **R1 (High)**: unavoidable damage on respawn at a checkpoint is a core fairness failure. High is right.
- **R2 (High)**: hundreds of audio nodes queued at t=0 all play at once on the first input. That is a loud burst the user can't avoid. High is right.
- **R17 (High)**: a normal input order (let go of Jump, then fart) cuts the fart double-jump short. That cost a collectible and also caused pit deaths: in `test:remix`, 2F autopilot falls went from 5 to 0 after the fix. High is right.
- R4–R16, R18, R19: the severities match the impact described. No change.

---

### Process note (not a ruling)
While I was reviewing, the builder added `if (p.perm) continue;` to the enemy slip loop in `src/game.js`. That looks like the start of an R20 fix, but `FIXES.md` doesn't log it yet. My R20 repro may have run against a build from before that line went in. The severity ruling doesn't depend on which build it was. When the builder logs R20, the breaker should verify it against a fresh `npm run build`.
