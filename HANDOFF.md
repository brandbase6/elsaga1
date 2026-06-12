# ELF LEGIONS — PHASER PORT — Build Handoff

*A living handoff so any new session can pick up exactly where we left off. Read this top-to-bottom and you'll know what this is, how it's built, what's done, what's next, and how we work together.*

**Last locked:** tag **`v0.7`** — the Phaser port milestone. The complete v0.6 game now runs inside a Phaser 3 shell, PLUS top-down character sprites, three new late-game enemies (War Caravan / Red Devil swarm / Boss Troll), and a QoL pass. The only remaining port phase is **Capacitor/iOS packaging** (Phase 5).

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
- Save = v0.6 format, untouched.

---

## ⭐ VERSION CHECKPOINTS (Brandon's locked snapshots)

| Version | Git tag | What it is |
|---|---|---|
| **v0.7** | `v0.7` | **Phaser port milestone.** Full v0.6 game running in a Phaser 3 shell (no-build), + top-down character sprites (day & combat, rotate-to-face, idle/attack), + 3 new late-game enemies (War Caravan, Red Devil swarm, Boss Troll, explosion FX, night 20–30 schedule), + QoL (auto-close menus, Ranger Guard slider, flush tower placement, Shrine/Market tap+menu fixes, top-down Market tent). iOS-friendly audio + v0.6 save format. *Remaining: Phase 5 Capacitor/iOS.* |

*(v0.1–v0.6 are the vanilla game, tagged in the sibling repo `../elf-legions/`.)*

---

## ▶ NEXT UP — PHASE 5: CAPACITOR → iOS APP STORE

The game logic is done; the rest is packaging, all doable on Windows EXCEPT the final build:
- Install Capacitor, point `webDir` at this static folder; set bundle id, app name, version.
- App icon + splash; portrait-lock; status-bar + safe-area handling (CSS `env()` already carried over).
- **Brandon is on Windows** — the final `npx cap add ios` → Xcode → build/sign/TestFlight must run on a **Mac** (he'll take this PC to a friend's Mac). Needs an **Apple Developer account ($99/yr)**. Stage everything else here first so the Mac trip is just the build.

> Tip for the next session: read this top-to-bottom, then `preview_start` `elf-legions-phaser` (port 5734) and `EL.state.day=30; EL.beginNight()` to see the finale. Keep `config.js` as the single tunables file. Don't break the reuse architecture (§2).
