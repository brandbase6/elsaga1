/* ELF LEGIONS — CONFIG (all tunable numbers; § = master-spec section) */
const CONFIG = {

  /* Virtual board (§17): design in a fixed 1080x1920 portrait space, then scale
     to fit any screen. Numbers stay identical on PC and phone. */
  VIRTUAL_W: 1080,
  VIRTUAL_H: 1920,

  /* Vertical zones (§17) */
  ZONES: {
    battlefield: { y0: 0,    y1: 1180 },  // green — enemies advance here
    // grey — town wall + gates. `roofDepth` splits the band: the top `roofDepth` px is a visual
    // "roof" overlay drawn OVER units (they walk under it, no collision); the PHYSICAL barrier
    // (collision + where enemies attack the gate/wall) starts at y0 + roofDepth.
    wall:        { y0: 1180, y1: 1270, roofDepth: 40 },
    base:        { y0: 1270, y1: 1920 },  // gold — portals + gathering (thumb zone)
  },

  /* Lanes (§17): 3 vertical roads. Center lane is full width; outer two are
     50% thinner. `widths` is per-lane (index matches centersX); `width` is the
     fallback/default. */
  LANES: { centersX: [180, 540, 900], width: 200, widths: [100, 200, 100], centerDoubleOffset: 55 },

  /* Gates (§12/§17): one per lane, on the wall line. Each gate matches its
     lane's width (so outer gates are 50% thinner too).
     - atk: gates auto-fire a single projectile at the nearest enemy within `range`
       (a beefy, UN-leveled shot — the early-game defense before towers exist).
     - repair: tap a standing gate in the daytime to repair it to full; paid in
       `repairRes` at 1 per `repairPerResource` HP (mirrors tower repair). */
  GATE: {
    y: 1180, width: 200, widths: [100, 200, 100], height: 90, maxHP: 40000,  // ×10 (playtest)
    centerHpMult: 2,                // the CENTER gate gets ×2 again (→ ×20 base) — it eats 2 lanes
    atk: { dmg: 60, rate: 1.2, range: 420, projSpeed: 700, color: '#e8c060' },
    repairRes: 'metal', repairPerResource: 2,   // 1 metal per 2 HP (ceil → last ≤2 HP costs 1)
  },

  /* Portal Towers (§5/§12): the 4 nexuses — all 4 destroyed = game over */
  PORTAL: {
    maxHP: 60000,                                      // ×10 (playtest)
    radius: 46,                                        // smaller nexus — units are the focus
    leashRadius: 220,                                  // dotted defend ring (§8/§17)
    // §5 — index = level 1..10. L9 (135 spawn) & L10 (150 spawn) ONLY unlock once that legion's
    // TASK level hits maxLegionLevel (1000); see openSheet's upgrade gating. (Also disabled by maxPortalLevel:8 in v0.8.)
    elvesPerLevel: [0, 8, 16, 32, 50, 75, 90, 105, 120, 135, 150],          // v0.8 recurve: L5 70→75, then a smooth +15/level ramp L6→L10 (caps at 150, down from 300)
    upgradeCost:   [0, 0, 4000, 8000, 12000, 20000, 30000, 44000, 60000, 78000, 100000],  // cost to reach L2..L10 (v0.8: L6–L9 re-scaled so cost/added-elf climbs steadily to 100k @ L10)
    lateLevelReq:  9,               // portal levels >= this require legionLevel >= maxLegionLevel (1000)
    maxPortalLevel: 8,              // v0.8: HARD cap on portal level — DISABLES L9/L10 (their data above is kept intact). Set back to 10 to restore them.
  },

  /* The four legions (§5/§9). home = Portal Tower placement on the board.
     Diamond formation: Soldier top, Ranger bottom, High left, Dark right. */
  LEGIONS: {
    soldier: { name: 'SOLDIER ELF', color: '#cc4040', accent: '#ff9a9a', resource: 'food',  home: { x: 540, y: 1470 } }, // top  — RED
    high:    { name: 'HIGH ELF',    color: '#6db8e0', accent: '#bce6ff', resource: 'gold',  home: { x: 250, y: 1605 } }, // left — SKY BLUE
    dark:    { name: 'DARK ELF',    color: '#7a3fb0', accent: '#c99bff', resource: 'metal', home: { x: 830, y: 1605 } }, // right— PURPLE
    ranger:  { name: 'RANGER ELF',  color: '#2e2e2e', accent: '#b0b0b0', resource: 'wood',  home: { x: 540, y: 1740 } }, // bot  — BLACK
  },

  /* Buildable tower auras & ranges (§17) — used in later milestones.
     flagAoE doubled (130→260, playtest). darkOutAoE -25% (140→105) to match the IN tower. */
  RADII: { towerAura: 150, lightningRange: 180, flagAoE: 260, darkOutAoE: 105, darkInvis: 150 },

  /* Collision: how solid each obstacle is (units can't walk through). Enemies and
     elves get pushed out of these each combat frame. The wall+standing gates block
     too (a gate becomes a passable GAP the instant it's destroyed). */
  COLLIDE: { towerR: 40 },   // half-size of a tower's solid footprint (diamond is ~34) */

  /* Buildable towers (§9.1/§9.2/§12/§15). Built with 2 elves + a 2-day task; the
     2 builders become garrison slots 1-2; +2/day up to 8. hp is static (§12). */
  // NOTE: each tower's `aura` is the ONE radius for its drawn ring, its attack RANGE, AND
  // the aggro/leash circle of elves assigned to guard it — all three move together.
  // Playtest sizing (from base 150): lightning +50%, cold +35%, archer +25%, teleport -25%.
  TOWERS: {
    cold:      { name: 'Cold-Storm', legion: 'high',    icon: '❄', glyphColor: '#7fd4ff', maxHP: 2000, aura: 203, buildDays: 2, points: 3 },
    lightning: { name: 'Lightning',  legion: 'high',    icon: '⚡', glyphColor: '#ffd24a', maxHP: 2000, aura: 225, buildDays: 2, points: 3 },
    // Archer Tower (Soldier): garrisoned archers fire on enemies; its aura also HEALS
    // nearby Soldier elves (see COMBAT.elfTowerBuff.archerHeal). Collision is general now
    // (all towers are solid via COLLIDE), so the old solid/solidR/aggroR keys are gone.
    archer:    { name: 'Archer',     legion: 'soldier', icon: '🏹', glyphColor: '#cdeccd', maxHP: 2000, aura: 207, buildDays: 2, points: 1.5 },  // v0.8: aura 188→207 (+10%)
    // Dark Elf teleport IN tower (§9.3): 2000 HP — parity with the other towers (was 800). It's the
    // aggro MAGNET that eats concentrated fire, so it needed the same durability to hold the line.
    // Costs 2 dark-elf lives, ignores no-overlap, CAN be placed on lanes (§3). The deployed OUT
    // portal inherits this tower's SCALED maxHP, so it tanks + holds aggro longer too.
    in:        { name: 'Teleport In', legion: 'dark',  icon: 'IN', glyphColor: '#c99bff', maxHP: 2000, aura: 113, buildDays: 2, lives: true, ignoreRules: true, points: 2.5 },  // v0.8: 2→2.5
  },
  GARRISON_MAX: 25,       // §15 — up to 25 garrisoned per tower (also the max ASSIGNED squad)
  GARRISON_PER_DAY: 2,    // §15 — +2/day after the initial 8 builders
  // Per-legion ASSIGNED-GUARD squad cap (the "Fill Guard"/"+1 Guard" elves AROUND a tower).
  // Garrison (inside) still uses GARRISON_MAX. Ranger has no tower; its Lv1000 "Ranger Guard"
  // posts use RANGER_GUARD_CAP instead.
  GUARD_CAP: { high: 15, soldier: 25, dark: 20 },   // v0.8: soldier 40→25, high 25→15 (dark/ranger unchanged)
  RANGER_GUARD_CAP: 10,   // Ranger Lv1000 ult: max rangers posted to guard ONE tower

  // MASTER ELF TACTICIAN PATH (v0.8) — a one-time endgame fork. Unlocks once EVERY living legion is
  // BOTH maxed (legionLevel >= maxLegionLevel) AND at the max portal level. Picking a path is permanent.
  TACTICIAN: {
    advance: { towerPoints: 15, activation: 150 },   // Advance Path: +15 to the shared tower-point budget; every portal activation spawns 150 elves
    fortify: { guardBonus: 5,  activation: 200 },     // Fortify Path: +5 GUARD slots per tower (high/soldier/dark — NOT Ranger Guard); activation spawns 200 elves
  },

  /* Game-wide rules (§1/§6) */
  //   maxLegionLevel    = hard cap on TASK levels gained from actions (1000).
  //   levelMilestone    = the 300 THRESHOLD: reaching 300 TASK levels grants the +maxLevelBonus
  //                       dmg milestone and unlocks the Shrine (all 4 ≥ this). NOT the level cap.
  //   towerLevelBonus   = extra EFFECTIVE legion levels per PLACED attacking/teleport tower
  //                       (uncapped) — High/Soldier/Dark. Ranger gets its loose bonus instead.
  //   maxLoosePerPortal = hard cap on idle/loose elves around one portal.
  //   towerPointsTotal  = a SINGLE shared build budget across all legions (replaces per-type caps).
  //                       Each tower costs `points` (High 3, Dark 2, Soldier 1.5); destroyed towers
  //                       free their points back. Shown per legion as "Tower Points Used: X/total".
  RULES: { totalDays: 30, nightWindowSec: 60, maxLegionLevel: 1000, levelMilestone: 300, towerLevelBonus: 5, maxLoosePerPortal: 300, towerPointsTotal: 90,
    // No-build dead zones — where you CANNOT build a tower, summon an OUT teleport portal, or
    // plant a ranger flag (everything else still works: towers shoot in, auras/aggro reach,
    // enemies march through). `noBuildTopY` = a band across the TOP (y < value). `noBuildSideX`
    // = thin left/right edge margins (x within this of either side), battlefield only — kept
    // narrow so there's still buildable outer grass between the edge treeline and the outer lanes.
    noBuildTopY: 180, noBuildSideX: 50 },

  /* Tower repair (§15). Repair-to-full in one click, DAYTIME ONLY. Cost is paid in the
     tower's own legion resource (high=gold, soldier=food, dark=metal, ranger=wood) at
     1 resource per `hpPerResource` HP restored. */
  REPAIR: { hpPerResource: 2 },   // 1 resource per 2 HP (ceil → last ≤2 HP always costs 1)

  /* MARKET CARAVAN — a day-only merchant (gone at night). Now spends KILLS (enemies slain,
     a persistent currency) on a SINGLE GLOBAL 1→8 bonus track. The market shows the next
     bonus in the sequence + its kill cost; the player taps a legion to apply that bonus to it,
     then the track advances to the next (pricier) bonus. Each bonus is one-time (8 total),
     distributed across legions however the player likes. Bonuses fold into that legion's
     market accumulators (dmg/hp/spd → elves AND towers, additive with Shrine). NO AoE buff
     anymore — tower AoE/range comes ONLY from garrison now. */
  MARKET: {
    pos: { x: 180, y: 1440 },       // caravan spot: above the leftmost gate's lane, between wall & High portal
    tapR: 62,                       // tap radius — sized to the wagon ART only (so nearby towers stay tappable)
    // The global track: bonus[level] is offered at marketLevel; `cost` is in KILLS.
    bonuses: [
      { label: '+25% damage',       buffs: { dmg: 0.25 },                   cost: 100 },
      { label: '+25% HP',           buffs: { hp: 0.25 },                    cost: 200 },   // v0.8: was +1 portal level
      { label: '+10% attack speed', buffs: { spd: 0.10 },                   cost: 300 },
      { label: '+25% damage',       buffs: { dmg: 0.25 },                   cost: 400 },   // v0.8: was +1 portal level
      { label: '+25% HP',           buffs: { hp: 0.25 },                    cost: 550 },   // v0.8: was +25% damage
      { label: '+15% attack speed', buffs: { spd: 0.15 },                   cost: 750 },
      { label: '+50% damage & HP',  buffs: { dmg: 0.50, hp: 0.50 },         cost: 1000 },  // v0.8: added +50% HP
      { label: '+25% attack speed', buffs: { spd: 0.25 },                   cost: 1500 },
    ],
  },

  /* THE SHRINE — a late-game building that only appears once ALL FOUR legions reach the level
     milestone (legionLevel >= RULES.levelMilestone, i.e. 300+). Day-only, like the caravan. Four "[Legion]
     Blessing" buttons; each is buyable INFINITE times, costs `cost` of that legion's resource,
     and grants +`per` to ALL THREE — HP, damage, AND attack speed — for that legion's ELVES
     (loose or tower-assigned) AND its TOWERS. Position: x = right gate, y = Market-Caravan row. */
  SHRINE: {
    pos: { x: 900, y: 1440 },       // right-gate column, Market-Caravan row
    tapR: 54,                       // tap radius — sized to the temple ART only (nearby towers stay tappable)
    cost: 10000,                    // per blessing, in the legion's own resource
    per: 0.005,                     // v0.8: +0.5% HP, +0.5% dmg, +0.5% atk speed per blessing (was +1%, briefly +0.25%)
    totalUses: 400,                 // ONE shared pool of blessings across all 4 legions (no per-legion cap).
                                    // A legion that dies returns its uses (and loses its blessings) to the pool.
  },

  /* ===== COMBAT (§12/§13/§16) — first pass: Grunt Orcs + gates + auto-defense =====
     All damage/HP anchored to the Grunt yardstick (100 HP, 10 DPS). */
  COMBAT: {
    speeds: [1, 2, 3],            // fast-forward options
    debugAttackEveryNight: false, // TESTING override: true = attack EVERY night (ignores attackDays)
    // Nights an army actually attacks. Every other night is "all is quiet" (instant dawn,
    // tasks still bank) so the player gets prep time. Scaling still ramps by absolute day #.
    attackDays: [3, 6, 9, 12, 14, 16, 18, 20, 21, 22, 25, 26, 27, 28, 30],

    // CLUSTERING (§13.x): every spawn occurrence drops a random pack of the SAME type in a
    // lane instead of a single enemy — uniform min..max (2-8, ~14% each; avg 5). Same cadence/
    // lanes as before, just N-per-spawn → naturally many more enemies. Pack trails down the lane
    // in a column spaced by each enemy's own diameter + gap (so trolls don't overlap).
    cluster: { min: 2, max: 8, gap: 8 },

    // Enemy roster. attackRate = seconds between hits. dmg anchored to the Grunt strike.
    // hp set to the §12 yardstick (100); per-day scaling below ramps it up.
    enemies: {
      grunt: { name: 'Grunt Orc', hp: 300, dmg: 20, attackRate: 2.0, speed: 60,
               radius: 26, color: '#6f8a3c', layer: 'ground', meleeRange: 40, sprite: 'grunt' },
      // War Troll (§13): beefy + slow. Instead of a normal hit it casts a SMALL-radius
      // AoE "slam" every `attackRate` sec that does one Grunt-strike of damage (low DPS)
      // but KNOCKS BACK and STUNS (can't attack) every elf caught in the blast.
      troll: { name: 'War Troll', hp: 1400, dmg: 20, attackRate: 3.0, speed: 36,
               radius: 38, color: '#7a5a8c', layer: 'ground', meleeRange: 70, sprite: 'troll',
               slam: { radius: 90, knockback: 26, stunSec: 1.5 } },

      // ===== LATE-GAME THREATS (intro night 20+, see specialSchedule) =====
      // BOSS TROLL: 2× a troll's size; 50× HP, 10× dmg, but attacks & moves 4× slower (75%).
      // Its hammer SLAM is an EXPLODING AoE (uses the Explosion sprite) at the hammer's point.
      bosstroll: { name: 'Boss Troll', hp: 70000, dmg: 200, attackRate: 12, speed: 9,
                   radius: 76, color: '#5a3a6c', layer: 'ground', meleeRange: 110, sprite: 'bosstroll',
                   slam: { radius: 180, knockback: 34, stunSec: 1.5, explode: true } },
      // WAR CARAVAN: a slow siege tank. 5× troll HP, 2× troll dmg, same atk speed, 0.5× troll move.
      // Fires a side ARROW at the nearest elf (then tower). At 50% HP it stops, opens, and
      // releases a swarm of `release.count` Red Devils, then stays as a stationary arrow turret.
      caravan: { name: 'War Caravan', hp: 7000, dmg: 40, attackRate: 3.0, speed: 18,
                 radius: 60, color: '#9a6a2b', layer: 'ground', meleeRange: 55, sprite: 'caravan',
                 arrow: { range: 520, projSpeed: 560, color: '#ff7a3a' },
                 release: { atHpFrac: 0.5, count: 25 },
                 // Anti-stalemate: once OPEN (50% HP), a 20s fuse. Kill it in time → nothing special;
                 // survive the fuse → it self-destructs in a big caravan-size, devil-strength blast.
                 selfDestruct: { fuseSec: 20, blastR: 160, warnSec: 2 } },
      // RED DEVIL: TNT suicide bomber. 0.5× grunt HP, 2× grunt move; sprints straight at the gate
      // and EXPLODES on the first elf / OUT-tower / gate it reaches — a small AoE blast doing 20×
      // a troll's hit. Spawned only by a War Caravan opening (never from the normal queue).
      devil: { name: 'Red Devil', hp: 150, dmg: 400, attackRate: 0.2, speed: 120,
               radius: 22, color: '#d83030', layer: 'ground', meleeRange: 28, sprite: 'devil',
               suicide: { blastR: 70 } },
    },

    // Late-game special spawns by NIGHT (added ON TOP of the normal grunt/troll waves), spread
    // evenly across the 3 lanes (round-robin). Night 30 = 1 boss + 3 caravans per lane.
    specialSchedule: {
      20: { caravan: 1 }, 21: { caravan: 2 }, 22: { caravan: 3 },
      25: { caravan: 5 }, 26: { caravan: 6 }, 27: { caravan: 7 },
      28: { caravan: 8, bosstroll: 1 }, 30: { caravan: 9, bosstroll: 3 },
    },
    // Test wave: base counts on day 1, then they GROW each night (§13.5).
    testWave: { grunt: 6 },
    spawnIntervalSec: 1.0,

    // Each night's spawns split into 3 WAVES with a lull between them (§6/§13.5).
    //   gapSec = quiet seconds between consecutive waves.
    //   trollPerWave = how many Trolls to sprinkle into waves 1/2/3 (grows with day).
    //     base counts here; +trollPerDay added from `day-1`, weighted to later waves.
    waves: {
      count: 3,
      gapSec: 5,
      trollBase: [0, 1, 2],   // day-1 trolls in wave 1 / 2 / 3 (wave 1 stays mostly grunts)
      trollPerDay: 0.5,       // extra trolls/day, split across waves 2 & 3 (rounded)
      trollMax: 10,           // safety cap on total trolls in a night
    },

    // Per-day difficulty scaling.
    //   count = base + countPerDay × (day-1)          → more enemies each night
    //   HP and DAMAGE multiply by enemyMult(day, curve) — a PIECEWISE curve interpolated
    //   linearly between its anchor points. As of v0.8 HP and damage share the SAME curve
    //   (enemies scale up evenly on BOTH, no longer HP-cranked): 2× at the first fight (day 3),
    //   rising smoothly to 75× at day 30 with a gentle acceleration over the final ~10 days
    //   (the day-20 anchor sits at 40, below the straight-line ~48, so days 20→30 are the
    //   steepest stretch). hpCurve & dmgCurve are kept as separate but IDENTICAL arrays so they
    //   can diverge again later if wanted. Every unit (grunt→boss) scales by the same mul, so
    //   all the enemy-to-enemy proportions in the roster above stay intact.
    scaling: {
      countPerDay: 3,     // +3 grunts every night
      hpCurve:  [ { day: 3, mult: 2 }, { day: 20, mult: 40 }, { day: 30, mult: 75 } ],
      dmgCurve: [ { day: 3, mult: 2 }, { day: 20, mult: 40 }, { day: 30, mult: 75 } ],
      maxPerLane: 80,     // safety cap on a single lane's spawn count
    },

    // Per-legion ELF combat stats (§12). range 0 = melee (uses meleeReach).
    elf: {
      high:    { hp: 300, mode: 'ranged', dmg: 12, rate: 1.5, range: 150, projSpeed: 0,   speed: 70, color: '#6db8e0' },
      soldier: { hp: 300, mode: 'melee',  dmg: 20, rate: 2.0, range: 0,   meleeReach: 34, speed: 70, color: '#cc4040' },
      dark:    { hp: 300, mode: 'melee',  dmg: 25, rate: 1.5, range: 0,   meleeReach: 34, speed: 90, color: '#7a3fb0' },
      // range doubled (260→520, playtest) + skyStrike: arrows drop from the sky onto
      // the target so the hit ignores walls/buildings/units in between (§9.4 fire-from-cover).
      ranger:  { hp: 300, mode: 'ranged', dmg: 22, rate: 1.5, range: 520, projSpeed: 700, speed: 95, color: '#2e2e2e', skyStrike: true },
    },
    // Ranger sky-arrows: arch WAY up and rain straight down on the target's head (clears all
    // obstructions, any distance). `flameChance` of shots carry a bright orange flaming tip — random
    // so the variance sprinkles organically through a volley (not strictly every Nth). Arrows are
    // thin black; drawn ABOVE the wall/forest + night filter so they pop. Tunable.
    rangerSky: { height: 680, speedMul: 1.7, flameChance: 0.2, arrowLen: 30 },

    // Tower attacks (§12). Base = 2 garrison; +15% dmg per extra garrison.
    towerAtk: {
      lightning: { mode: 'hitscan', dmg: 45, rate: 1.2, airFirst: true },
      cold:      { mode: 'aoe',     dmg: 20, rate: 1.5, slow: 0.3 },           // hits all ground in aura (rate 0.5→1.5, 3× slower)
      archer:    { mode: 'arrow',   dmg: 18, rate: 1.5, projSpeed: 700, airFirst: true },
      in:        { mode: 'none' },                                            // teleport tower doesn't attack
    },
    garrisonPctPer: 0.01,         // each garrisoned elf: +1% tower DAMAGE and +1% AoE/range (max 25 → +25%)
    // SOLDIER "Open Wounds" BLEED (v0.8): every Soldier-elf hit AND every Archer-tower arrow applies
    // a STACKING bleed — the target takes `pctPerSec` of THAT hit's damage per second for `durationSec`.
    // Stacks accumulate with sustained fire. It's a % of the real hit, so it scales with the attacker's
    // dmg buffs (level/Market/garrison) — built to rival the High lightning-crit (~+165% avg) on a soldier
    // who keeps the target alive a few seconds. Tuned: 40%/sec × 4s. Set pctPerSec:0 to disable.
    bleed: { pctPerSec: 0.40, durationSec: 4 },
    levelDmgPerLevel: 0.01,       // v0.8: +1% damage per legion level (elves+towers; GATES scale with Ranger level via this)
    levelHpPerLevel: 0.01,        // v0.8: +1% MAX HP per legion level (elves+towers+portal nexus; GATES scale with Ranger level via this)
    // MILESTONE: reaching RULES.levelMilestone (300) TASK levels earns this much EXTRA DAMAGE
    // AND HP — a flat bonus added to both level multipliers. Triggered by TASK level only (not
    // the tower/ranger effective-level bonuses), so it never drops if a tower or rangers are lost.
    maxLevelBonus: 0.25,
    // RANGER "strength in numbers": each loose Ranger elf grants the Ranger legion this many
    // EXTRA effective levels for the night, snapshotted at dusk (fixed for that night).
    rangerLooseLevelBonus: 1,
    // DARK teleport tower SLOW: enemies inside a teleport tower's AoE move at this fraction of
    // their speed (0.5 = −50%). They're also force-aggro'd onto the tower (see teleportMagnet).
    teleportSlow: 0.5,
    // DARK teleport OUT "freeze nova": for `duration` sec after an OUT is deployed in combat, its
    // AoE glows purple and freezes any enemy inside (or entering) for `freezeSec` (turns purple).
    // Doesn't stack — won't re-freeze an already-frozen enemy; a NEW OUT cast can re-freeze it.
    outHaze: { duration: 3, freezeSec: 5 },
    outDeployCost: 4,             // Dark elf LIVES per OUT deploy (from the tower's assigned guards; at the Lv1000 special, from LOOSE dark elves first)
    outExplodeBase: 6000,         // base OUT-portal death-explosion damage (×Dark dmg mult), STOCK from level 0 (no longer a Lv1000 ult). At a maxed Dark legion (~10.75×) ≈ 64k — one-shots a day-30 grunt cluster in the AoE.
    // DARK "DOOM MARK" curse (v0.8): each Dark elf, on a long per-elf cooldown, brands the NEAREST
    // enemy with a sigil; after `fuseSec` it DETONATES a big AoE on enemies. Damage = `dmgFrac` of the
    // OUT-portal blast — outExplodeBase × dmgFrac × the caster's full Dark dmg mult (legion level +
    // Market + Shrine via legionDmgMult) × (1 + that elf's guard-damage bonus). One live mark per enemy.
    // A marked enemy killed before the fuse ends still detonates. Light-purple expanding ring FX.
    doomMark: { recastSec: 10, fuseSec: 3, radius: 220, dmgFrac: 0.1 },

    /* Per-legion TOWER PERKS — bonuses an elf gets while assigned to its legion's tower.
       These are lost the moment that tower is destroyed (the elf is just a normal elf again). */
    elfTowerBuff: {
      // HIGH elves assigned to a LIGHTNING tower: each attack has `chance` to deal a bonus
      // strike of `mult`× their normal damage ON TOP of the normal hit (a lightning crit).
      lightningCrit: { chance: 0.33, mult: 5 },
      // ARCHER REGEN AURA: an ALIVE Archer tower heals EVERY elf (any legion) in its aura by
      // `pctPerSec` of that elf's MAX hp per second. Per-tower, so overlapping Archer auras
      // STACK (5 towers over one elf = 25%/sec).
      archerHeal: { pctPerSec: 0.02 },
      // COLD-STORM freeze: every hit from a Cold-Storm tower adds 1 chill stack to the enemy;
      // a High elf assigned to a Cold-Storm tower adds 1 chill stack every `highElfChillEvery`
      // of ITS attacks. At `stacksToFreeze` stacks the enemy FREEZES — turns white and fully
      // stops (no move, no attack) for `frozenSec`. No stacks build while frozen; stacks reset
      // to 0 the instant the freeze ends.
      coldFreeze: { stacksToFreeze: 10, frozenSec: 1.0, highElfChillEvery: 3 },
    },
  },

  /* Starting resources (placeholder amounts so the UI shows real numbers).
     Metal is scarcest by design (§5). */
  START: { resources: { gold: 250, food: 180, wood: 120, metal: 60 } },

  /* DESIGN TOGGLE — when a level-up task (Hunt, Retreat, Mine, etc.) is done by
     N elves, do we grant the level bonus once (false) or once PER elf (true)?
     Spec §7 says levels are per-LEGION and stack flat ("Retreat = +3"), which
     reads as once-per-task. Set true if you want stacking elves = more levels.
     Resource yields are ALWAYS per-elf regardless of this. */
  LEVELS_PER_ELF: true,    // more elves on a level-task = more legion levels (your call)

  /* TASK ECONOMY (§5/§9). All yields are PER ELF. levelAmt = legion levels gained.
     min/max = elf count limits (builds need exactly 2). days = task length.
     Numbers here are starting values — tweak freely. */
  TASKS: {
    high: [
      { id:'trades', name:'Skilled Trades',  min:1, max:99, days:1, res:'gold', amt:300, levelAmt:1 },
      { id:'grow',   name:'Transfiguration', min:1, max:99, days:2, res:'food', amt:200, bonusRes:'metal', bonusAmt:200, levelAmt:2 },
      { id:'buildC', name:'Build Cold-Storm', min:8, max:8, days:2, build:true, towerType:'cold', levelAmt:5 },
      { id:'buildL', name:'Build Lightning',  min:8, max:8, days:2, build:true, towerType:'lightning', levelAmt:5 },
    ],
    soldier: [
      { id:'gather', name:'Guard Contract', min:1, max:99, days:1, res:'food', amt:300, levelAmt:1 },
      { id:'train',  name:'Expedition',     min:1, max:99, days:2, res:'metal', amt:200, bonusRes:'wood', bonusAmt:200, levelAmt:2 },
      // Veteranize: PERMANENTLY sacrifice loose Soldier elves for food. 0 nights (banks at the
      // next dawn like other 0-night tasks), but `sacrifice` means they never come back.
      { id:'veteran', name:'Veteranize', min:1, max:99, days:1, res:'food', amt:1000, levelAmt:1, sacrifice:true,
        desc:'Sacrifice loose elves → 1000 food + 1 level each (gone for good) · 0 nights' },
      { id:'buildG', name:'Build Archer Tower', min:4, max:4,  days:2, build:true, towerType:'archer', levelAmt:5 },  // v0.8: cost 8→4 elves
    ],
    dark: [
      // Button order (Brandon): Iron Market, then Dark Elf Market, then Black Market, then Build.
      { id:'ironmkt',name:'Iron Market',  min:1, max:99, days:1, res:'metal', amt:300, levelAmt:1 },
      { id:'mine',   name:'Dark Elf Market', min:1, max:99, days:2, res:'wood', amt:200, bonusRes:'gold', bonusAmt:200, levelAmt:2 },
      // Black Market gamble: each elf pays a stake up front, then rolls the table below.
      // cost = per-elf stake (charged at assignment, refunded if cancelled).
      // gambleTable = per-elf outcome odds (p must sum to 1): bust / double / jackpot.
      { id:'market', name:'Black Market', min:1, max:99, days:3, gamble:true, levelAmt:3,
        cost: { gold: 300, food: 300, wood: 300, metal: 300 },   // stake: 300 of EACH resource / elf
        // `res` = amount of EVERY resource won; `kind` classifies the roll for the report.
        gambleTable: [ { p:0.10, kind:'bust',    res:0    },     // 10% — nothing
                       { p:0.65, kind:'double',  res:600 },      // 65% — double (2x = 600 each)
                       { p:0.25, kind:'jackpot', res:1200 } ],   // 25% — jackpot (4x = 1200 each)
        desc: 'Stake 300 of each resource. Get back none, 2x, 4x of your stake. +3 levels - 2 nights' },
      { id:'buildI', name:'Build Teleport Tower', min:8, max:8, days:2, build:true, lives:true, towerType:'in', levelAmt:5 },
    ],
    ranger: [
      { id:'farm',    name:'Farm Wood', min:1, max:99, days:1, res:'wood', amt:300, levelAmt:1 },
      { id:'hunt',    name:'Hunts & Contracts', min:1, max:99, days:2, res:'food', amt:200, bonusRes:'gold', bonusAmt:200, levelAmt:2 },
      { id:'retreat', name:'Ritual Retreat', min:1, max:99, days:3, allRes:600, levelAmt:3 },
    ],
  },

  /* Direction each LEVEL task's elves walk OFF the map (and walk back IN for 1-/2-night tasks).
     v0.9 travel animation. Codes: N S E W NE NW SE SW. Build tasks are excluded (no travel). */
  /* Exact off-map TARGET POINT (virtual 1080×1920 coords; pushed past the edge so the blob fully
     leaves frame) each LEVEL task's elves walk straight to — and return from. v0.9 travel paths.
     Tune these to land each path on its intended screen-edge spot (clear of the houses). */
  TASK_EXIT: {
    gather: [540, -90],  train: [540, -90],  veteran: [540, -90],    // Soldier → top-center (off top)
    farm:   [-90, 490],  hunt:  [-90, 490],  retreat: [-90, 490],    // Ranger → left edge, upper (~y675 crossing)
    trades: [290, 2030], grow:  [290, 2030],                         // High → bottom, just right of the corner house
    market:  [1170, 360],                                            // Dark — Black Market → right edge, upper (~y695 crossing)
    mine:    [1170, 1460],                                           // Dark — Dark Elf Market → right edge, mid
    ironmkt: [684, 2030],                                            // Dark — Iron Market → bottom, center-right
  },
  TASK_TRAVEL_SPEED: 240,   // px/sec the task columns march (≈ the Soldiers' pace). Higher = brisker.
  FORMATION_SPEED: 360,     // px/sec loose elves walk between formation slot and the portal center (snappier than the march).

  /* Colors / theme */
  THEME: {
    battlefieldTop: '#3a7d34', battlefieldBot: '#4f9e3e',
    roadColor: '#caa64a',
    wall: '#9a9a9a', wallShadow: '#6f6f6f',
    baseTop: '#caa23a', baseBot: '#b8862a',
    gateGood: '#6cc24a', gateLow: '#d9484a',
    hpBack: 'rgba(0,0,0,0.55)', text: '#ffffff', textShadow: 'rgba(0,0,0,0.6)',
    label: '#7a4fb0',
  },
};
