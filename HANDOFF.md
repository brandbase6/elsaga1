# ELF LEGIONS — PHASER PORT — Build Handoff

*A living handoff so any new session can pick up exactly where we left off. Read this top-to-bottom and you'll know what this is, how it's built, what's done, what's next, and how we work together.*

**Last locked:** tag **`v0.9`** (2026-06-14) — the **environment ART layer + living elf-movement system**. The board's field/lanes/wall/gates/forest/houses/town-floor are now real PNG art (with code-cast shadows, day-open gates), and the elves *walk* everywhere — out of portals to tasks (off the map and back), and to their towers — instead of popping. See **§9** for the full v0.9 change list. Built on its own `v0.9` branch; prior locks `v0.8` (`f4d9569`) and `v0.7` (`c39d4b1`) remain fully restorable. The remaining *port* phase is still **Capacitor/iOS packaging** (Phase 5, see end).

> **Priors:** **v0.8** = balance overhaul + new legion abilities (Soldier bleed, Dark Doom Mark, Master Elf Tactician Path) — see §8. **v0.7** = the Phaser-port milestone (full v0.6 game in the shell + sprites + 3 late-game enemies + QoL).

---

## 0. HOW TO WORK WITH BRANDON (read first)

- **Brandon is the game designer/director; he is newer to coding.** Explain *what* and *why* in plain language. He has strong, specific design instincts — follow them precisely.
- **Build in small, playable chunks.** After each change he reloads and play-tests. Commit each working step with a clear message + the `Co-Authored-By: Claude Opus 4.8` trailer. Branch is `master`.
- **He likes concrete multiple-choice options before big features**, but if he dismisses the question, proceed with sensible, clearly-stated, tunable defaults.
- **TOOLING:** use sequential tool calls, 1–2 at a time (big parallel Bash+PowerShell batches have jammed and cancelled). `Bash` (git-bash paths) is the primary shell.
- **Always syntax-check after edits:** `node --check js/game.js && node --check js/config.js && node --check js/sprites.js && node --check js/main.js`.
- **Verify visually via the Claude Preview MCP before declaring done** (server `elf-legions-phaser`, port **5734**). `window.EL` exposes internals for console testing; `window.ELGame`, `window.ELShell`, `window.ELSprites`, `window.ELSpriteCfg` are the bridge globals.
- **When Brandon says "lock this as vX," tag it** (`git tag -a vX -m "…"`) and add a row to the VERSION CHECKPOINTS table below.

---

## 1. WHAT THIS IS

**Elf Legions** — a mobile-first, top-down 2D tower-defense / survival game (command 4 Elf Legions tied to 4 Portal Towers; survive 30 days; day = planning, night = real-time auto-battle). This repo (`elf-legions-phaser/`) is the **Phaser 3 port** of the vanilla game, on the road to an **iOS App Store** release via Capacitor.

- **The original vanilla game lives in the SIBLING repo `../elf-legions/`** (its own git repo, tagged `v0.1`–`v0.6`). That `v0.6` is the source-of-truth we ported FROM and is kept 100% intact as the reference. For deep game-design/mechanics history, see `../elf-legions/HANDOFF.md` and `../elf-legions-master-spec.md`.

---

## 2. THE WINNING ARCHITECTURE (validated — don't fight it)

We did NOT rewrite the canvas drawing in Phaser-native shapes. Instead we **reuse v0.6's `game.js` almost verbatim** and bridge it to Phaser:

- **`js/game.js`** (reused from v0.6, ~3500 lines) still runs ALL the rules, UI, audio, save, and combat — and draws the board to a HIDDEN, fixed **1080×1920** `#game` canvas (1:1 virtual pixels, no DPR transform).
- **`js/main.js`** is the Phaser "shell": it owns the visible scale-to-fit canvas, displays `#game` as a texture refreshed every frame, forwards board taps in virtual coords, and aligns the HTML UI overlay.
- Only **3 surgical seams** were edited in `game.js`: (1) `#game` = fixed 1080×1920 off-screen target; (2) `resize()` delegates overlay-align to `window.ELShell.syncOverlay()`; (3) the 2 canvas pointer listeners became `window.ELGame.onBoardPointerDown/Move(x,y)` (virtual coords).
- **Input proof:** the `#board` overlay is `pointer-events:none` (its UI children opt back in), so board taps fall through to the Phaser canvas; Phaser's `scale.transformX/Y` maps them to exact virtual coords. UI buttons keep their own DOM clicks.
- **No-build:** vendored `js/lib/phaser.min.js` (Phaser **3.90**) + plain `<script>` tags. Load order: **phaser → config → sprites → game → main**. Edit → reload → playtest (no npm build).

### File layout
```
elf-legions-phaser/
├── index.html          # full v0.6 UI shell + #phaser mount + hidden #game canvas
├── js/lib/phaser.min.js# vendored engine (3.90)
├── js/config.js        # EVERY tunable number (global CONFIG) — the design knobs
├── js/sprites.js       # window.ELSprites — top-down sprite loader/drawer + raw images
├── js/game.js          # reused v0.6 game (rules/UI/audio/save/combat) + the 3 seams
├── js/main.js          # Phaser shell: scale, texture, input bridge, audio backend
├── css/styles.css      # the v0.6 UI chrome (unchanged)
├── img/units/          # 256×256 RGBA sprites (see §4)
├── audio/ img/ video/  # assets (music, menu/victory imgs, intro.mp4)
└── tools/              # gen-test-sprite.js (placeholder-art helper)
```

---

## 3. HOW TO RUN / TEST

- **Preview:** Claude Preview MCP, server name `elf-legions-phaser`, **port 5734** (the vanilla game is on 5733). `preview_start` → it serves this folder.
- **Jump to any night** (no need to play 30 days): start a game, then in the browser console:
  `EL.state.day = 30; EL.beginNight()` (use 20/25/28/30 for the special nights). Attack nights: **3,6,9,12,14,16,18,20,21,22,25,26,27,28,30**.
- **Force a fight every night (testing only):** `CONFIG.COMBAT.debugAttackEveryNight = true` (runtime only; a reload clears it — don't leave it on in Brandon's session).
- **Save format** is identical to v0.6 (`localStorage['elfLegionsSave']`, `SAVE_VERSION` 2) — a v0.6 save loads here.

---

## 4. CHARACTER SPRITES (top-down, rotate-to-face, idle/attack)

`js/sprites.js` → `window.ELSprites`. Loads `img/units/<key>.png` (idle) + `<key>_attack.png` (attack) for keys `ranger/high/soldier/dark/grunt/troll/bosstroll/devil`. `ready(key)` is false if art is missing → callers fall back to the original procedural draw (nothing breaks without art). Plus a **raw** loader (`drawRaw`/`readyRaw`) for `caravan_closed`, `caravan_open`, `Explosion_Attack`.

- **Art spec:** forward = UP (face + weapon point to top of image), transparent square PNG (256×256), body centered on the image center = the pivot, ~15–20% padding, consistent scale; idle + attack must share body position/size (only weapon/arms move) or the flip pops.
- **Rotation math:** `ctx.rotate(heading + PI/2)` (art-up → heading). In `drawCombat`, `spriteFacing(u,dt,tx,ty,restHeading)` eases `u._heading` toward target/movement, with a rest heading: **elves rest facing NORTH (toward enemies) at night**, **enemies face SOUTH (marching)**; **day idle elves face SOUTH** (`drawElfAt`). Attack frame auto-detects when `u.atkCd` jumps up (`ATK_FLASH=0.18s`) — no combat-logic change.
- **Day + combat both use sprites:** combat units in `drawCombat`; day idle elves via `drawElfAt` (portals keep their per-legion signature shapes — High rings / Soldier rows [now NORTH of the portal] / Dark octets / Ranger blob; tower garrisons + loose-elf clusters use the shared `clusterPositions` disk). All spacing scales to sprite size via `elfSpacing()`/`dayElfGap()` so big sprites don't clip.
- **Live-tunable sizes** (mutable, console-pokeable): `window.ELSpriteCfg = { elfSize, towerScale, formationGap, enemyScale: { grunt, troll, bosstroll, caravan, devil } }`. Enemy draw px = `def.radius × enemyScale[key]`. `towerScale` scales the tower diamond + glyph + placement ghost (visual only; collision/aura/tap-radius untouched). `formationGap` = explicit elf spacing px; set `null` to auto-scale (~`elfSize × 0.40`).
- **Current locked sizes:** `elfSize 124`, `towerScale 1.25`, `formationGap 20`, `enemyScale { grunt 6.0, troll 6.0, bosstroll 6.0, caravan 5.0, devil 4.0 }`.

---

## 5. LATE-GAME ENEMIES (new in v0.7)

All in `CONFIG.COMBAT.enemies`; stats are multiples of troll/grunt so the per-night `hpMul`/`dmgMul` scaling applies. Layered ON TOP of the normal grunt/troll waves. Spawn schedule = `CONFIG.COMBAT.specialSchedule` (nights 20,21,22,25,26,27,28,30), round-robin across the 3 lanes via `appendSpecials` — **night 30 = 1 boss + 3 caravans per lane**. NOTE: the combat queue is `.sort((a,b)=>a.at-b.at)`'d in `startCombat` — specials are appended, so this sort is REQUIRED or they never spawn.

- **Boss Troll** (`bosstroll`): 2× troll size, 50× HP, 10× dmg, 4× slower move+attack. Reuses the `slam` path with `slam.explode:true` → an **exploding hammer** (Explosion sprite at the hammer's forward point, radius 180), via `trollSlam`.
- **War Caravan** (`caravan`, `def.arrow`): slow arrow tank (5× troll HP, 2× dmg, 0.5× move). `updateCaravan` fires a side **arrow** at nearest elf → tower (`nearestTowerTarget` so it can hit tower `.hp` directly); grinds to + bashes the gate. At 50% HP it opens (`caravan_open` sprite), stops, and `releaseDevils` spawns 25; then a stationary turret. **Anti-stalemate self-destruct:** opening starts a **20s fuse** (`selfDestruct {fuseSec:20, blastR:160, warnSec:2}`); kill it in time → nothing; survive → it self-destructs in a big caravan-size, devil-strength blast (shared `blastAt()` helper) and is removed with an explosion flash. A countdown renders over it (red in the final `warnSec`).
- **Red Devil** (`devil`, `def.suicide`): 0.5× grunt HP, 2× grunt move. `updateDevil` sprints straight at the gate and `devilExplode`s on the first elf / OUT-tower / gate / portal it touches (AoE `blastR` 70, 20× troll dmg), then dies. Spawned ONLY by caravans opening.
- **Explosion FX:** `S.explosions` + `spawnExplosion`, drawn with the `Explosion_Attack` sprite (~0.5s fade) in `drawCombat`. Shared by devil + boss + caravan-self-destruct.

---

## 6. QoL & POLISH (new in v0.7)

- **Auto-close menus** when a loose pool hits zero (task-assign-all, garrison/guard fill).
- **Ranger Guard bulk-deploy slider** (Ranger Lv1000 ult): the button opens a stepper (like multi-tower build). Steps by 10 (one tower's worth) + the loose remainder, capped at `min(loose rangers, total open guard slots)`; distributes greedily across eligible towers (tops up partials); shows how many towers it'll fill; auto-closes on empty. Helpers: `rangerGuardEligibleTowers/Capacity/Max`, `rangerGuardStops`, `snapRangerGuard`, `distributeRangerGuard`, `openRangerGuardStepper`. (Old tap-mode `armRangerGuard` left intact but unused.)
- **Tower placement** uses **L1 (diamond) distance** so diagonally-adjacent towers pack flush along walls while vertical spacing is unchanged (towers are 45° diamonds).
- **Shrine & Market:** tap area shrunk to the art (`MARKET.tapR 62`, `SHRINE.tapR 54`) so nearby teleport towers stay selectable; towers are checked BEFORE the shops in tap dispatch; their dotted rings removed; their sheets now clear leftover portal task-chips / steppers (`#sheetAssigned` + `#stepper`).
- **Market art** redrawn as a **top-down striped tent** (pinstripe wedges + center peak; no wagon/side-view, no text) in `drawCaravan`.
- **Elf facing** flipped: south by day (at ease), north by night (toward enemies); still rotates to face whatever they attack.

---

## 7. AUDIO & SAVE

- Music routes through Phaser's sound manager (`window.ELShell.audio`, installed in `main.js`; `game.js`'s `Music` delegates via `Music.useBackend()`, HTML5-Audio fallback for a gap-free handoff). **`audio:{disableWebAudio:true}`** in the Phaser config — Web Audio's `decodeAudioData` choked on some mp3s + the dev-server's 206 responses; HTML5 Audio loads all 6 AND still does the iOS touch-to-unlock.
- Save format: still the v0.6 base, now with **two v0.8 fields** added (`timeGiftDay`, `tacticianPath`). Old saves load fine (missing fields → defaults). `SAVE_VERSION` unchanged.

---

## 8. v0.8 — BALANCE OVERHAUL + NEW ABILITIES (locked `v0.8`, 2026-06-13)

All on the `v0.8` branch (12 commits). Built as an isolated balance layer so v0.7 stays a clean fallback. Almost everything is in `js/config.js`; the new abilities + UI touch `js/game.js` (and the Tactician button touches `index.html` / `css/styles.css`). Every number below is the locked v0.8 value.

### Enemy difficulty
- **Unified night-scaling curve.** HP and damage now scale on ONE identical curve (was HP cranked to 400× while dmg topped 50×). `COMBAT.scaling.hpCurve == dmgCurve ==` `[{day:3,mult:2},{day:20,mult:40},{day:30,mult:75}]` — 2× at the first fight (day 3), smooth climb to 75× at day 30 with a gentle acceleration over the final ~10 days. Kept as two identical arrays so they can diverge again later.
- **Enemy base HP ×2** of the v0.7 originals (grunt 150→**300**, troll 700→**1400**, bosstroll 35000→**70000**, caravan 3500→**7000**, devil 75→**150**). (Briefly tried ×3, dialed back to ×2.) Uniform multiply → all enemy-to-enemy proportions intact (boss 50× / caravan 5× troll HP, devil 0.5× grunt, troll dmg = grunt dmg). The base-stat table is the source of those proportions; only base HP + the curves changed.

### Player power
- **Legion-level scaling 0.5% → 1% per level**, for BOTH HP and damage (`COMBAT.levelDmgPerLevel` / `levelHpPerLevel` = `0.01`). Applies to each legion's elves + towers + **portal nexus** (HP). **Gates scale with the RANGER legion's level at the same +1%/lvl** (gateHpMult/gateDmgMult read these same constants).
- **Portal recurve** (`PORTAL.elvesPerLevel` / `upgradeCost`): L1–L4 unchanged, **L5 70→75**, then a smooth **+15/level ramp L6→L10 ending at 150** (was 95/120/150/200/300). Costs re-scaled so cost-per-added-elf climbs steadily into 100k @ L10. Reachable max (L8) now **120** elves/activation (was 150).
- **Portal levels 9 & 10 DISABLED** via `PORTAL.maxPortalLevel: 8` (the L9/L10 array data is kept intact — set this back to 10 to restore). Enforced in the upgrade gate + the Market free-portal-level bonus.
- **Tower-point budget 150 → 90** (`RULES.towerPointsTotal`); **Dark Teleport tower cost 2 → 2.5** points (High 3 / Soldier 1.5 unchanged).
- **Guard caps cut:** soldier 40→**25**, high 25→**15** (`GUARD_CAP`); dark 20 / Ranger-Guard 10 unchanged.
- **Archer tower:** build cost **8 → 4 elves** (`TASKS.soldier buildG`); aura **188 → 207** (+10%) — the unified radius, so attack range + drawn ring + soldier aggro/leash all grow together.

### Market & Shrine
- **Market track reworked** (kill costs unchanged): the two "+1 portal level" bonuses are gone; Lv2 = **+25% HP**, Lv4 = **+25% dmg**, Lv5 = **+25% HP**, Lv7 = **+50% dmg & +50% HP** (Lv1/3/6/8 unchanged dmg/spd). Full-track total now **+100% dmg / +100% HP / +50% atk speed** (was +100 dmg / +50 spd / +2 portal levels). Market HP also grows the portal nexus.
- **Shrine per-use 1% → 0.5%** (`SHRINE.per = 0.005`) for dmg/HP/atk-speed. Menu + buy banner format fractional percents (a plain `Math.round` would have shown "+0%"). Whole shared pool (400) on one legion now tops out at **+200%** (was +400%).

### Time Blessing
- **Now ONE-USE:** the day you first switch it ON is its last day; from the next day the button **and** effect are gone (`state.timeGiftDay`, `timeBlessingConsumed()`). Persisted in the save. Sheet text spells out the one-use rule.
- **Unlocks earlier:** available as soon as the **Shrine** is (all LIVING legions ≥ `levelMilestone` 300), instead of all at 1000.

### NEW ability — Soldier "Open Wounds" bleed
Every **Soldier-elf hit and Archer-tower shot** applies a stacking bleed: **+40% of the hit's damage per second for 4s** (`COMBAT.bleed = { pctPerSec: 0.40, durationSec: 4 }`). Tuned to rival the High Lightning crit (33% × 5× = +165% avg). Scales with all the elf's/tower's dmg buffs (it's a % of the actual hit). Red drip tell on bleeding enemies (`e.bleeds` array, summed each tick in combatTick).

### NEW ability — Dark "Doom Mark" curse
Each **Dark elf**, on a ~10s personal cooldown, brands the nearest enemy; after a **3s fuse** it **detonates a big AoE (radius 220)** on enemies. Damage = **1/10 the OUT-portal blast**: `outExplodeBase × 0.1 × legionDmgMult(elf level,'dark') × (1 + elf guardDmg)` — legion level + Market + Shrine + guard bonus all fold in (verified = exactly OUT/10). One live mark per enemy; a marked enemy killed before the fuse still booms (detonation runs before the cull so kills count). Visuals: a light-purple dot above a marked enemy's head + an **expanding** light-purple ring on detonation (new `expand` flash type). Config: `COMBAT.doomMark = { recastSec:10, fuseSec:3, radius:220, dmgFrac:0.1 }`.

### NEW system — Master Elf Tactician Path
A one-time endgame fork. A **brown circular button (golden-yellow stroke + golden compass glyph)** appears below the Time Blessing button (space above the 🌙) once **every LIVING legion is BOTH maxed (Lv 1000) AND at max portal level**. Opens the "Master Elf Tactician Path" menu — pick ONE (permanent; the button then vanishes):
- **Advance Path** — **+15 Tower Points**; **150** elves per portal activation.
- **Fortify Path** — **+5 guard slots per tower** (high/soldier/dark — **NOT** Ranger Guard); **200** elves per portal activation.

Tunables in `CONFIG.TACTICIAN`. The choice is stored in `state.tacticianPath` and read LIVE by `guardCap()` / `towerPointsTotal()` / `activationYield()` (no CONFIG mutation), so it applies instantly and survives a reload via the save. Button: `#tacticianBtn` (index.html), styled in styles.css; logic + menu in game.js (`tacticianUnlocked` / `openTacticianSheet` / `choosePath`).

---

## 9. v0.9 — ENVIRONMENT ART + LIVING ELF MOVEMENT (locked `v0.9`, 2026-06-14)

All on the `v0.9` branch. Two big threads: (A) replace the procedurally-drawn world with PNG art, and (B) make the loose elves persistent "little dudes" that walk instead of pop. Almost everything is in `js/game.js`; assets live in `img/env/`.

### A. Environment art layer (`ENV` loader in game.js)
- **Assets** (full-board **1080×1920** transparent PNGs, each drawn at 0,0 — alignment is baked into the art): `field`, `lanes`, `pebblefloor` (town floor), `houses`, `walls` (note plural filename, mapped to key `wall`), `gate1/2/3` + `gate1_open/2_open/3_open`, `forest`. The `ENV` loader (a small IIFE) preloads them and exposes `ready(k)`/`img(k)`.
- **Per-layer procedural FALLBACK:** every layer independently falls back to its old procedural draw until its PNG loads (or if missing), so the game is fully playable with no art and improves as pieces arrive. Same philosophy as the unit sprites.
- **Code-cast shadows, PRE-RENDERED once per layer** to an offscreen canvas at load (zero per-frame blur cost), via the `SHADOW` recipe map in the loader (`ENV.img()` returns the shadowed version transparently): **forest** = thick dark inner-edge halo (blur 26, ×2 passes, no offset); **wall + gates** = soft cast NORTH (offset −12); **houses** = light + tight (≈ the button box-shadow). field/lanes/pebblefloor get none.
- **Layering / behavior:** field → pebble floor (over the gold base) → houses (below units) → lanes → forest (over units) → **wall + gates as the TOP layer** (above forest AND units, so the structure covers the fight at the gate line; the gate PNG's transparent center slit shows some action). Gates draw BEHIND the wall (open day-doors tuck behind the stone pillars), are **open by day / closed at night**, and a destroyed gate draws no art (open breach). HP bars on top. Procedural `drawTown` now serves the houses; `drawWallAndGates`/`drawWallRoof` env paths no-op in favor of `drawEnvWalls`.

### B. Living elf movement (persistent formation entities)
The loose pool is no longer stateless — each portal has `p.elves` (entities with `{x,y}` that ease toward formation slots) and each tower has `t.guards` (the guard ring). A per-frame **reconcile** in `updateFormations` (driven by the day rAF loop, kept alive by `formationsMoving()`) nudges the entity lists toward the true counts; a snap (`snapFormation`/`snapTowerGuards`) settles them at dawn/dusk/load. Entities are **cosmetic** (not serialized; committed `loose`/`assigned`/`garrison` stay the source of truth, so saves are correct).
- **Task travel:** assigning a LEVEL task spawns a **two-file marching column** that FORMS OUT of the portal center rank-by-rank while the loose pool (formation + number badge, via `shownLoose = loose − _incoming + _outgoing`) depletes in real time; the column marches off the map toward the task's exit point (`CONFIG.TASK_EXIT`, fixed speed `CONFIG.TASK_TRAVEL_SPEED`), drawn UNDER the forest/wall, removed only once the tail is off-screen (no pop). 1- & 2-night tasks **walk back in at dawn** and are absorbed into the pool as each elf lands. **Rangers dogleg through the left gate** (`gate1`); the walker follows a **polyline** (`pointAlong`), other tasks go straight.
- **Tower walks:** build / Add-Garrison / Ranger-Guard / legion-Guard all `sendLooseToTower()` — the closest loose elves walk (gate-routed via `towerPathTail`: NORTH towers go through the nearest gate, up the lane, across at the tower's row; SOUTH/Dark towers straight) to the tower center and vanish inside. **Guard-assign** additionally re-emerges the elves from the tower center into the guard ring (joining existing guards, who shuffle) — coupled via `guardsIncoming(towerId)` so a guard only appears as its loose elf lands.

---

## ⭐ VERSION CHECKPOINTS (Brandon's locked snapshots)

| Version | Git tag | What it is |
|---|---|---|
| **v0.9** | `v0.9` | **Environment ART layer + living elf movement.** The board is now real PNG art from `img/env/` (field, lanes, pebble town floor, houses, wall, gates incl. day-open variants, forest) drawn as full-board overlays with **code-cast shadows** (forest inner-edge, wall north-cast, light house) and correct layering (wall+gates ON TOP, gate slit shows the fight; gates open by day). The elves are now **persistent entities that WALK** everywhere instead of popping: task elves form out of the portal in two-file columns and march off-map (Rangers route through the left gate), return at dawn; loose pools fill/deplete in real time; and build / garrison / Ranger-guard / legion-guard elves walk (gate-routed) to their towers — guards re-emerge from the tower center into the ring. Each layer/animation has a procedural fallback. Full detail in **§9**. |
| **v0.8** | `v0.8` | **Balance overhaul + new legion abilities** (built on the `v0.8` branch). Unified enemy HP/dmg night-scaling (one 2×→75× curve), enemy base HP ×2, legion-level scaling **+1%/lvl** for HP & dmg (elves/towers/portal nexus; gates scale with Ranger level), portal recurve (max **150**/activation, L9–L10 disabled), tower-point budget **150→90** (Dark tower 2→2.5 pts), guard caps cut (soldier 40→25, high 25→15), Market reworked (now grants **+HP**, no free portal levels; full track +100% dmg/+100% HP/+50% spd), Shrine per-use **1%→0.5%**, **one-use** Time Blessing unlocking at Shrine threshold (300), cheaper+bigger Archer towers. **NEW abilities:** Soldier "Open Wounds" bleed, Dark "Doom Mark" curse, and the "Master Elf Tactician Path" endgame fork. Full detail in **§8**. |
| **v0.7** | `v0.7` | **Phaser port milestone.** Full v0.6 game running in a Phaser 3 shell (no-build), + top-down character sprites (day & combat, rotate-to-face, idle/attack), + 3 new late-game enemies (War Caravan, Red Devil swarm, Boss Troll, explosion FX, night 20–30 schedule), + QoL (auto-close menus, Ranger Guard slider, flush tower placement, Shrine/Market tap+menu fixes, top-down Market tent). iOS-friendly audio + v0.6 save format. *Remaining: Phase 5 Capacitor/iOS.* |

*(v0.1–v0.6 are the vanilla game, tagged in the sibling repo `../elf-legions/`.)*

---

## ▶ NEXT UP — PHASE 5: CAPACITOR → iOS APP STORE

The game logic is done; the rest is packaging, all doable on Windows EXCEPT the final build:
- Install Capacitor, point `webDir` at this static folder; set bundle id, app name, version.
- App icon + splash; portrait-lock; status-bar + safe-area handling (CSS `env()` already carried over).
- **Brandon is on Windows** — the final `npx cap add ios` → Xcode → build/sign/TestFlight must run on a **Mac** (he'll take this PC to a friend's Mac). Needs an **Apple Developer account ($99/yr)**. Stage everything else here first so the Mac trip is just the build.

> Tip for the next session: read this top-to-bottom, then `preview_start` `elf-legions-phaser` (port 5734) and `EL.state.day=30; EL.beginNight()` to see the finale. Keep `config.js` as the single tunables file. Don't break the reuse architecture (§2).
