/* ELF LEGIONS — GAME (board, economy, day/night, towers, UI) */
/* ============================================================================
   PART 2 — GAME
   ========================================================================= */
(() => {
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const VW = CONFIG.VIRTUAL_W, VH = CONFIG.VIRTUAL_H;

  /* Live state — just enough for the board to show real values. Grows later. */
  function freshGameState() { return {
    day: 1,
    phase: 'day',                 // 'day' (planning) | 'night' (combat)
    portalUsedToday: false,       // §5 — only ONE portal activation per day
    timeBlessing: false,          // Time Blessing toggle (all-legions-1000 unlock): 2× tower elf cost, instant builds
    timeGiftDay: null,            // v0.8: the day Time Blessing was first switched ON (ONE-USE). Button + effect gone the NEXT day.
    tacticianPath: null,          // v0.8: 'advance' | 'fortify' once the Master Elf Tactician Path is chosen (permanent, one-time)
    dayWalkers: [],               // v0.9: transient list of task elves walking off-map / back in (cosmetic; not saved)
    selected: null,               // which portal's sheet is open
    resources: { ...CONFIG.START.resources },
    gates: CONFIG.LANES.centersX.map((x, i) => {
      // the CENTER lane's gate is tougher (it now eats two enemy streams) — ×centerHpMult.
      const isCenter = i === Math.floor(CONFIG.LANES.centersX.length / 2);
      const maxHP = CONFIG.GATE.maxHP * (isCenter ? (CONFIG.GATE.centerHpMult || 1) : 1);
      return {
        x, y: CONFIG.GATE.y, hp: maxHP, maxHP,
        w: CONFIG.GATE.widths[i] || CONFIG.GATE.width,   // per-lane width
        atkCd: 0,                                        // gate auto-fire cooldown
      };
    }),
    portals: Object.entries(CONFIG.LEGIONS).map(([key, L]) => ({
      key, legion: L, x: L.home.x, y: L.home.y,
      hp: CONFIG.PORTAL.maxHP, maxHP: CONFIG.PORTAL.maxHP, baseMaxHP: CONFIG.PORTAL.maxHP,
      dead: false,                // once destroyed: explodes, then removed from the map permanently
      portalLevel: 1,             // §5 — how many elves an Activation spawns
      legionLevel: 0,             // §7 — 0-based: Level N = +N% dmg & HP (max 100 → +100%, +capstone)
      loose: 16,                  // loose (idle, defending) elves at the portal — start with 16
      assignments: [],            // [{ task, count }] queued for THIS day's dawn-lock
      away: [],                   // [{ task, count, returnsDay }] elves out on multi-day tasks
      // Market Caravan bonuses applied to this legion (additive). dmg/hp/spd only (no AoE now).
      market: { dmg: 0, hp: 0, spd: 0 },
      // Shrine blessings: +SHRINE.per per buy to each, applied to this legion's elves AND towers.
      // shrineUses = how many of the SHARED pool this legion has spent (0 again if the portal dies).
      blessingHp: 0, blessingDmg: 0, blessingSpd: 0, shrineUses: 0,
    })),
    pendingTask: null,            // the task the stepper is currently configuring
    stepCount: 1,
    kills: 0,                     // persistent KILL currency (enemies slain) — spent at the Market
    marketLevel: 0,               // global Market bonus track 0..bonuses.length (one-time bonuses)
    log: [],                      // dawn resolution messages to show the player
    towers: [],                   // placed towers: {type, legionKey, x, y, hp, maxHP, garrison, building, doneDay}
    placing: null,                // active placement: {portal, task, type} while choosing a spot
    ghost: null,                  // {x, y, valid} preview position during placement
    combat: null,                 // live night-combat sim (null when not fighting)
  }; }
  const state = freshGameState();
  state.screen = 'intro';         // top-level screen: 'intro' | 'menu' | 'game'

  /* --- Display: the PHASER shell owns scaling now. `#game` is a FIXED 1080x1920
     off-screen draw target (1:1 virtual pixels, no DPR transform); Phaser uploads
     it as a texture and scales-to-fit. resize() just keeps #game at native size,
     asks the shell to line the HTML UI overlay up with Phaser's on-screen canvas,
     and repaints. (Was: a DPR-scaled visible canvas + manual board sizing.) --- */
  canvas.width = VW; canvas.height = VH;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  function resize() {
    if (canvas.width !== VW || canvas.height !== VH) {
      canvas.width = VW; canvas.height = VH; ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    if (window.ELShell && window.ELShell.syncOverlay) window.ELShell.syncOverlay();
    draw();
  }
  window.addEventListener('resize', resize);

  /* --- Draw helpers --- */
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function roundRectFill(x, y, w, h, r, fill) { roundRect(x, y, w, h, r); ctx.fillStyle = fill; ctx.fill(); }

  function text(str, x, y, size, color, align = 'center', weight = 'bold') {
    ctx.font = `${weight} ${size}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = align; ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(3, size / 7);
    ctx.strokeStyle = CONFIG.THEME.textShadow; ctx.strokeText(str, x, y);
    ctx.fillStyle = color; ctx.fillText(str, x, y);
  }

  // Health bars are DEFERRED into a queue and flushed (flushHpBars) as the very LAST canvas layer —
  // above all units/wall/forest AND above the night filter — so a unit never buries its own bar and
  // bars stay readable behind the wall / untinted at night. (Only the HTML UI sits above them.)
  let hpBarQueue = [];
  function hpBar(cx, topY, w, h, frac, goodCol, badCol) { hpBarQueue.push([cx, topY, w, h, frac, goodCol, badCol]); }
  function flushHpBars() {
    for (const [cx, topY, w, h, frac, goodCol, badCol] of hpBarQueue) {
      const x = cx - w / 2;
      ctx.fillStyle = CONFIG.THEME.hpBack; roundRect(x - 3, topY - 3, w + 6, h + 6, 5); ctx.fill();
      ctx.fillStyle = '#3a3a3a'; roundRect(x, topY, w, h, 4); ctx.fill();
      ctx.fillStyle = frac > 0.5 ? goodCol : badCol;
      roundRect(x, topY, Math.max(0, w * frac), h, 4); ctx.fill();
    }
    hpBarQueue.length = 0;
  }

  function hexToRGBA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  /* --- Decorative FOREST in the no-build dead zones (top band + side margins). PURELY VISUAL:
     trees never affect movement or collision — enemies and elves walk straight through. Layering:
       • SHADOWS: soft, semi-transparent black halos that render on the grassy floor UNDER the
         units and STACK where trees cluster (denser forest = deeper shade). They're bigger than
         the trees and bleed into the open patches, so a gap reads as a soft shadow glow.
       • CANOPIES: SMALL, SOLID (opaque) tree circles with kept color variation, rendered OVER
         enemies/elves (a unit under a tree is hidden; in a gap it shows) but BELOW the day-only
         buildings (caravan/shrine) and the HTML HUD, which stay clearly on top.
     Trees are CONFINED to the dead zones (canopy never spills past the lane-facing edge). Both
     layers are pre-rendered ONCE to offscreen canvases and blitted each frame (two drawImage
     calls), so it's basically free at runtime. --- */
  const FOREST = {
    // all DARKER than the grassy floor (THEME.battlefield ~ #3a7d34 / #4f9e3e)
    shades: ['#356b2e', '#2c5f28', '#27521f', '#1f4a1c', '#173d15'],
    // Per-tree DROP SHADOW — a canvas shadow, same look as the night button's CSS box-shadow
    // (`0 4px 14px rgba(0,0,0,0.5)`) but ~2x darker, with blur + offset SCALED to each tree's
    // radius. Overlapping trees' shadows STACK, so dense clusters cast a deeper floor shadow.
    shadowAlpha: 0.8,             // ~2x the night button's 0.5
    shadowBlurK: 1.06,            // blur (softness) = K × radius  (~25% more spread)
    shadowOffK: 0.35,             // downward offset (spread distance) = K × radius  (~25% more)
    bubble: 14,                   // px a side canopy may spill PAST the no-build line (edge texture)
    shadow: null, canopy: null,   // offscreen layers, built by buildForest()
  };

  function buildForest() {
    const R = CONFIG.RULES, wallY = CONFIG.ZONES.wall.y0;
    const trees = [];
    const cell = 36, fillProb = 0.94;         // tight grid + high fill → thick clusters, very few gaps
    const reach = (t) => { let m = t.r; for (const b of t.bumps) m = Math.max(m, Math.hypot(b.dx, b.dy) + b.br); return m; };
    // place one tree near (cx,cy); `clamp(t, reach)` nudges it so the whole canopy stays in-zone
    function add(cx, cy, clamp) {
      const r = 15 + Math.random() * 21;       // SMALL trees (~half of v1), still varied
      const t = {
        x: cx + (Math.random() - 0.5) * cell,
        y: cy + (Math.random() - 0.5) * cell,
        r, shade: FOREST.shades[(Math.random() * FOREST.shades.length) | 0], bumps: [],
      };
      const n = 1 + ((Math.random() * 2) | 0); // 1-2 tight rim bumps for a little organic shape
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, d = r * (0.35 + Math.random() * 0.3);
        t.bumps.push({ dx: Math.cos(a) * d, dy: Math.sin(a) * d, br: r * (0.35 + Math.random() * 0.25) });
      }
      clamp(t, reach(t));
      trees.push(t);
    }
    function scatter(x0, x1, y0, y1, clamp) {
      for (let cy = y0; cy < y1; cy += cell)
        for (let cx = x0; cx < x1; cx += cell)
          if (Math.random() <= fillProb) add(cx, cy, clamp);
    }
    // Confine trees to their zone's LANE-FACING edge. The TOP stays fully contained (canopy above
    // the field line). The SIDES may bubble `FOREST.bubble` px past the build line for edge texture,
    // but no further — so the build cutoff stays clean and the outer grass stays plantable.
    const B = FOREST.bubble;
    scatter(0, VW, 0, R.noBuildTopY,                        (t, e) => { t.y = Math.min(t.y, R.noBuildTopY - e); });          // top: above the field
    scatter(0, R.noBuildSideX, R.noBuildTopY, wallY,        (t, e) => { t.x = Math.min(t.x, R.noBuildSideX + B - e); });     // left edge treeline
    scatter(VW - R.noBuildSideX, VW, R.noBuildTopY, wallY,  (t, e) => { t.x = Math.max(t.x, VW - R.noBuildSideX - B + e); });// right edge treeline

    // SHADOW layer — one soft drop shadow per tree via the canvas shadow (same Gaussian look as a
    // CSS box-shadow), with blur + downward offset scaled to the tree's radius. The black SOURCE
    // shape sits exactly under the (later) opaque canopy, so only the cast shadow is ever seen.
    // Overlapping shadows STACK into deeper cluster shade.
    const sh = document.createElement('canvas'); sh.width = VW; sh.height = VH;
    const sc = sh.getContext('2d'); sc.fillStyle = '#000';
    for (const t of trees) {
      sc.save();
      sc.shadowColor = `rgba(0,0,0,${FOREST.shadowAlpha})`;
      sc.shadowBlur = t.r * FOREST.shadowBlurK;
      sc.shadowOffsetX = 0; sc.shadowOffsetY = t.r * FOREST.shadowOffK;
      sc.beginPath();
      sc.moveTo(t.x + t.r, t.y); sc.arc(t.x, t.y, t.r, 0, Math.PI * 2);
      for (const b of t.bumps) { sc.moveTo(t.x + b.dx + b.br, t.y + b.dy); sc.arc(t.x + b.dx, t.y + b.dy, b.br, 0, Math.PI * 2); }
      sc.fill();
      sc.restore();
    }
    FOREST.shadow = sh;

    // CANOPY layer — SOLID opaque trees (gaps stay transparent), blitted at full opacity.
    const cv = document.createElement('canvas'); cv.width = VW; cv.height = VH;
    const cc = cv.getContext('2d');
    for (const t of trees) {
      cc.fillStyle = t.shade;
      cc.beginPath(); cc.arc(t.x, t.y, t.r, 0, Math.PI * 2); cc.fill();
      for (const b of t.bumps) { cc.beginPath(); cc.arc(t.x + b.dx, t.y + b.dy, b.br, 0, Math.PI * 2); cc.fill(); }
      cc.fillStyle = 'rgba(255,255,255,0.08)';               // faint top-left highlight = a touch of form
      cc.beginPath(); cc.arc(t.x - t.r * 0.3, t.y - t.r * 0.3, t.r * 0.45, 0, Math.PI * 2); cc.fill();
    }
    FOREST.canopy = cv;
  }
  // ENVIRONMENT ART layer (v0.9): full-board 1080×1920 transparent PNGs from img/env/, drawn in
  // place of the procedural field / lanes / wall / gates / forest. Each LAYER independently falls
  // back to its procedural draw until its PNG has loaded (or if the file is missing), so the game
  // is fully playable with no art, and improves as each piece arrives. gate1/2/3 = left/center/right.
  const ENV = (function () {
    // internal key → actual filename in img/env/ (the wall file is "walls.png", plural)
    const FILES = { field: 'field', lanes: 'lanes', pebblefloor: 'pebblefloor', houses: 'houses', wall: 'walls',
                    gate1: 'gate1', gate2: 'gate2', gate3: 'gate3',
                    gate1_open: 'gate1_open', gate2_open: 'gate2_open', gate3_open: 'gate3_open',   // day art: gates stand open
                    forest: 'forest' };
    // Per-layer code-cast SHADOW recipes (a key with no entry → that layer draws with NO shadow).
    // Each is PRE-RENDERED ONCE to an offscreen canvas at load time (so there's zero per-frame blur
    // cost — we just blit the baked result). dx/dy = offset, blur = softness, passes = stack count
    // (more passes → darker/thicker cast). Tune these freely.
    const SHADOW = {
      houses: { color: 'rgba(0,0,0,0.5)',  blur: 14, dx: 0, dy: 4,   passes: 1 },   // light + tight (≈ the button box-shadow: 0 4px 14px rgba(0,0,0,.5))
      forest: { color: 'rgba(0,0,0,0.8)',  blur: 26, dx: 0, dy: 0,   passes: 2 },   // thick dark halo bleeding from the forest's INNER edges + the top transparent gaps
      wall:   { color: 'rgba(0,0,0,0.45)', blur: 18, dx: 0, dy: -12, passes: 1 },   // cast NORTH (up) onto the field above the wall
      gate1:  { color: 'rgba(0,0,0,0.45)', blur: 18, dx: 0, dy: -12, passes: 1 },
      gate2:  { color: 'rgba(0,0,0,0.45)', blur: 18, dx: 0, dy: -12, passes: 1 },
      gate3:  { color: 'rgba(0,0,0,0.45)', blur: 18, dx: 0, dy: -12, passes: 1 },
      gate1_open: { color: 'rgba(0,0,0,0.45)', blur: 18, dx: 0, dy: -12, passes: 1 },
      gate2_open: { color: 'rgba(0,0,0,0.45)', blur: 18, dx: 0, dy: -12, passes: 1 },
      gate3_open: { color: 'rgba(0,0,0,0.45)', blur: 18, dx: 0, dy: -12, passes: 1 },
    };
    const recs = {};
    function buildShadowed(k, img) {
      const sh = SHADOW[k]; if (!sh) return img;                 // no recipe → draw the raw image as-is
      const c = document.createElement('canvas'); c.width = VW; c.height = VH;
      const cx = c.getContext('2d');
      cx.shadowColor = sh.color; cx.shadowBlur = sh.blur; cx.shadowOffsetX = sh.dx; cx.shadowOffsetY = sh.dy;
      for (let i = 0; i < (sh.passes || 1); i++) cx.drawImage(img, 0, 0, VW, VH);   // each pass deepens the cast shadow; the last also leaves the art itself
      return c;
    }
    Object.keys(FILES).forEach((k) => {
      const im = new Image();
      recs[k] = { ok: false, draw: im };
      im.onload = () => { recs[k].ok = true; recs[k].draw = buildShadowed(k, im); if (typeof state !== 'undefined' && state) draw(); };
      im.src = `img/env/${FILES[k]}.png`;
    });
    return { ready: (k) => !!(recs[k] && recs[k].ok), img: (k) => recs[k] && recs[k].draw };
  })();

  function drawForestShadows()  { if (ENV.ready('forest')) return; if (FOREST.shadow) ctx.drawImage(FOREST.shadow, 0, 0, VW, VH); }
  function drawForestCanopies() { if (ENV.ready('forest')) { ctx.drawImage(ENV.img('forest'), 0, 0, VW, VH); return; } if (FOREST.canopy) ctx.drawImage(FOREST.canopy, 0, 0, VW, VH); }

  /* --- Decorative TOWN: god's-eye ROOFS of the city buildings the legions guard, along the BASE
     edges only. We're directly overhead, so only roofs are drawn. Each roof is mostly cut off by
     the screen edge (it "extends beyond" the field, like the trees), NEVER reaches into a portal
     tower's aura, and never sits deep in the map. Pre-rendered ONCE (roofs + their drop shadows
     baked together) and blitted on the base each frame. PURELY visual — no collision. --- */
  const TOWN = {
    roofs: ['#7a8390', '#b5532e', '#8a3b2e', '#6b7280', '#5a6b7a', '#9a8458', '#55707a'],  // varied city roofs
    shadowAlpha: 0.7, shadowBlurK: 0.35, shadowOffK: 0.16,   // soft drop shadow, scaled to roof size
    layer: null,                                             // offscreen (roofs + shadows baked)
  };
  function buildTown() {
    const Z = CONFIG.ZONES, by0 = Z.base.y0, leash = CONFIG.PORTAL.leashRadius;
    const portals = state.portals.map((p) => ({ x: p.x, y: p.y }));
    const shrine = CONFIG.SHRINE ? CONFIG.SHRINE.pos : null;
    const shrineR = (CONFIG.SHRINE && CONFIG.SHRINE.tapR ? CONFIG.SHRINE.tapR : 70) + 24;
    // circle (px,py,r) overlaps the rect centred at (cx,cy) with half-extents hw,hh?
    const hit = (cx, cy, hw, hh, px, py, r) => {
      const dx = Math.max(Math.abs(px - cx) - hw, 0), dy = Math.max(Math.abs(py - cy) - hh, 0);
      return dx * dx + dy * dy < r * r;
    };
    const clear = (cx, cy, hw, hh) => {
      for (const p of portals) if (hit(cx, cy, hw, hh, p.x, p.y, leash + 8)) return false;   // never in a portal aura
      if (shrine && hit(cx, cy, hw, hh, shrine.x, shrine.y, shrineR)) return false;          // keep off the Shrine
      if (hit(cx, cy, hw, hh, 1010, 1440, 95)) return false;                                  // reserve open space right of the Shrine for the Time Blessing button
      return true;
    };
    const builds = [];
    const make = (cx, cy) => {
      const w = 58 + Math.random() * 66, h = 58 + Math.random() * 82;     // varied sizes/shapes
      if (clear(cx, cy, w / 2, h / 2)) builds.push({ x: cx, y: cy, w, h, color: TOWN.roofs[(Math.random() * TOWN.roofs.length) | 0] });
    };
    // EDGES only, centres sitting on the edge so ~half the roof is cut off (extends beyond the field)
    for (let cy = by0 + 50; cy < VH - 30; cy += 130 + Math.random() * 70) make(-6 + Math.random() * 22, cy);          // left
    for (let cy = by0 + 50; cy < VH - 30; cy += 130 + Math.random() * 70) make(VW + 6 - Math.random() * 22, cy);      // right
    for (let cx = 70; cx < VW - 70; cx += 130 + Math.random() * 70) make(cx, VH + 6 - Math.random() * 22);            // bottom

    const cv = document.createElement('canvas'); cv.width = VW; cv.height = VH;
    const g = cv.getContext('2d');
    const rr = (x, y, w, h, r) => {   // rounded-rect path on the offscreen ctx
      r = Math.min(r, w / 2, h / 2);
      g.beginPath(); g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
    };
    for (const b of builds) {
      const x = b.x - b.w / 2, y = b.y - b.h / 2, sz = Math.max(b.w, b.h), rad = 9;
      // roof fill + soft drop shadow (slightly rounded corners)
      g.save();
      g.shadowColor = `rgba(0,0,0,${TOWN.shadowAlpha})`;
      g.shadowBlur = sz * TOWN.shadowBlurK; g.shadowOffsetY = sz * TOWN.shadowOffK;
      g.fillStyle = b.color; rr(x, y, b.w, b.h, rad); g.fill();
      g.restore();
      g.strokeStyle = 'rgba(0,0,0,0.30)'; g.lineWidth = 3; rr(x, y, b.w, b.h, rad); g.stroke();   // eaves outline
      // clip to the roof so the ridge + details never spill past the rounded edge
      g.save(); rr(x, y, b.w, b.h, rad); g.clip();
      g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 2; g.beginPath();                   // ridge line
      if (b.w >= b.h) { g.moveTo(x + 5, b.y); g.lineTo(x + b.w - 5, b.y); }
      else { g.moveTo(b.x, y + 5); g.lineTo(b.x, y + b.h - 5); }
      g.stroke();
      // rooftop details (god's-eye): vents/AC (dark), skylights (light), water tanks (round)
      const nd = 1 + ((Math.random() * 3) | 0);
      for (let i = 0; i < nd; i++) {
        const fw = 8 + Math.random() * 14, fh = 8 + Math.random() * 14;
        const fx = x + 6 + Math.random() * Math.max(1, b.w - 12 - fw);
        const fy = y + 6 + Math.random() * Math.max(1, b.h - 12 - fh);
        const k = Math.random();
        if (k < 0.4) {            // dark vent / AC unit
          g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(fx, fy, fw, fh);
          g.strokeStyle = 'rgba(0,0,0,0.30)'; g.lineWidth = 1; g.strokeRect(fx, fy, fw, fh);
        } else if (k < 0.75) {    // light skylight
          g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(fx, fy, fw, fh);
        } else {                  // round water tank
          g.fillStyle = 'rgba(0,0,0,0.20)';
          g.beginPath(); g.arc(fx + fw / 2, fy + fh / 2, Math.min(fw, fh) / 2, 0, Math.PI * 2); g.fill();
        }
      }
      g.restore();
    }
    TOWN.layer = cv;
  }
  function drawTown() {
    if (ENV.ready('houses')) { ctx.drawImage(ENV.img('houses'), 0, 0, VW, VH); return; }   // env houses art (below units) — replaces the old procedural rooftops
    if (TOWN.layer) ctx.drawImage(TOWN.layer, 0, 0, VW, VH);
  }

  /* --- NIGHT cast: during a night FIGHT, a dark-blue tint dims the whole map to read as night.
     Drawn as the last CANVAS layer (the HTML HUD stays above it). --- */
  const NIGHT = {
    tint: 'rgb(70, 110, 225)',   // VIVID blue — multiplied over the scene → a rich blue night (keeps contrast, not a flat grey wash)
    strength: 0.85,              // how strongly the multiply applies (globalAlpha; 1 = full). Lower = lighter night.
  };
  function drawNightOverlay() {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';   // multiply blue → dims warm tones, keeps the blue channel bright = vibrant night
    ctx.globalAlpha = NIGHT.strength;
    ctx.fillStyle = NIGHT.tint;
    ctx.fillRect(0, 0, VW, VH);
    ctx.restore();
  }

  // Flaming arrow TIPS — drawn ABOVE the night filter (so the fire reads BRIGHT — small but vivid).
  // The arrow shafts stay in the combat layer behind the wall/gate; only the fire pops on top.
  function drawArrowFlames() {
    const S = state.combat; if (!S) return;
    ctx.save();
    for (const pr of S.projectiles) {
      if (!pr.arrow || !pr.flame) continue;
      ctx.shadowColor = '#ff7b14'; ctx.shadowBlur = 9;
      ctx.fillStyle = '#ff8a1e'; ctx.beginPath(); ctx.arc(pr.x, pr.y, 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffe27a'; ctx.beginPath(); ctx.arc(pr.x, pr.y, 1.5, 0, Math.PI * 2); ctx.fill();   // hot core
    }
    ctx.restore();
  }

  // Projectiles — drawn in the COMBAT layer (BEHIND the wall/gate/forest). Ranger sky-arrows are a
  // simple thin black line pointing along their fall (no arrowhead); ~1-in-5 carry a small orange
  // fire dot. Kept deliberately cheap (no glow / no head) so big volleys stay light. Else a dot.
  function drawProjectiles() {
    const S = state.combat; if (!S) return;
    for (const pr of S.projectiles) {
      if (!pr.arrow) { ctx.fillStyle = pr.color; ctx.beginPath(); ctx.arc(pr.x, pr.y, 4, 0, Math.PI * 2); ctx.fill(); continue; }
      const gx = pr.orphan ? pr.lx : (pr.tgt ? pr.tgt.x : pr.x), gy = pr.orphan ? pr.ly : (pr.tgt ? pr.tgt.y : pr.y + 1);
      let dx = gx - pr.x, dy = gy - pr.y;
      const m = Math.hypot(dx, dy) || 1; dx /= m; dy /= m;
      const len = pr.len || 26;
      ctx.strokeStyle = '#0c0c0c'; ctx.lineWidth = 1.5; ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.moveTo(pr.x - dx * len, pr.y - dy * len); ctx.lineTo(pr.x, pr.y); ctx.stroke();   // thin shaft only — the bright fire tip is drawn ABOVE the night filter (drawArrowFlames)
    }
  }

  /* --- Draw the whole board --- */
  function draw() {
    const T = CONFIG.THEME, Z = CONFIG.ZONES;
    ctx.clearRect(0, 0, VW, VH);

    // Town base floor FIRST (bottommost): gold fallback, then the pebble town floor over it — so
    // the grass/field below is drawn OVER the pebble and always wins any overlap (Brandon's call).
    let g = ctx.createLinearGradient(0, Z.base.y0, 0, Z.base.y1);
    g.addColorStop(0, T.baseTop); g.addColorStop(1, T.baseBot);
    ctx.fillStyle = g; ctx.fillRect(0, Z.base.y0, VW, Z.base.y1 - Z.base.y0);
    if (ENV.ready('pebblefloor')) ctx.drawImage(ENV.img('pebblefloor'), 0, 0, VW, VH);

    // Battlefield (green) — env art if loaded, else the procedural gradient — drawn OVER the pebble floor
    if (ENV.ready('field')) {
      ctx.drawImage(ENV.img('field'), 0, 0, VW, VH);
    } else {
      g = ctx.createLinearGradient(0, 0, 0, Z.battlefield.y1);
      g.addColorStop(0, T.battlefieldTop); g.addColorStop(1, T.battlefieldBot);
      ctx.fillStyle = g; ctx.fillRect(0, Z.battlefield.y0, VW, Z.battlefield.y1);
    }
    drawTown();           // god's-eye city rooftops along the base edges (decor, under units)

    drawLanes();
    drawForestShadows();  // tree shadows on the grassy floor — UNDER units, stack where clustered
    drawWallAndGates();
    drawTowers();
    drawPortals();
    drawDayWalkers();      // v0.9: task columns marching off / back — UNDER the forest+wall (so they pass behind the trees & wall), day only
    drawGhost();
    drawCombat();   // enemies, fighters, projectiles, night timer (no-op when not fighting)
    drawWallRoof();        // wall/gate roof overlay — OVER units pressed against the barrier
    drawForestCanopies();  // tree canopies — OVER enemies/elves (they get "lost in the forest")
    drawEnvWalls();        // env wall + gates — TOP layer, ABOVE the forest AND the units (gate's transparent slit shows the action below)
    drawCaravan();  // day-only merchant — drawn ABOVE the canopy so the shop stays visible/tappable
    drawShrine();   // day-only blessing temple (only once all legions are maxed) — above the canopy
    if (state.combat) { drawNightOverlay(); drawArrowFlames(); drawCombatStatus(); }   // night tint, then BRIGHT arrow fire tips above it, then the slain
    // counter on TOP of it (and the trees). (Day counter + resources are the HTML UI overlay.)
    flushHpBars();   // ALL health bars — the very TOP canvas layer, above units/wall AND the night filter (only the HTML UI sits higher)
    if (state.phase === 'day' && !state.combat) ensureDayLoop();   // kick the day animation loop if elves need to walk
  }

  /* The Market — a TOP-DOWN striped tent/pavilion roof, drawn ONLY during the day (it leaves at
     night). Alternating red/cream pinstripe wedges radiating from a center peak. Tap it (within
     MARKET.tapR) to open the buff shop. */
  function drawCaravan() {
    if (state.phase !== 'day' || state.combat) return;
    const M = CONFIG.MARKET, x = M.pos.x, y = M.pos.y;
    const R = 56, WEDGES = 12;                 // tent radius (~tap area) + number of pinstripe wedges
    ctx.save();
    // soft drop shadow under the tent (read as a roof seen from above)
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 6;
    ctx.fillStyle = '#cf5544';
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    // alternating red/cream wedges from the peak to the rim
    for (let i = 0; i < WEDGES; i++) {
      const a0 = (i / WEDGES) * Math.PI * 2 - Math.PI / 2;
      const a1 = ((i + 1) / WEDGES) * Math.PI * 2 - Math.PI / 2;
      ctx.fillStyle = (i % 2 === 0) ? '#cf5544' : '#f1e7d2';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, R, a0, a1); ctx.closePath(); ctx.fill();
    }
    // faint seam lines along each wedge edge for that canvas-panel look
    ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 1.5;
    for (let i = 0; i < WEDGES; i++) {
      const a = (i / WEDGES) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R); ctx.stroke();
    }
    // rim outline + center peak/finial (the tent pole, seen from above)
    ctx.strokeStyle = 'rgba(0,0,0,0.30)'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#8a5a2b'; ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f1e7d2'; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /* THE SHRINE — appears only when all 4 legions are maxed; day-only. A small glowing temple
     (stepped base + columns + pediment). Tap (within SHRINE.tapR) to open the blessing shop. */
  function drawShrine() {
    if (state.phase !== 'day' || state.combat || !shrineUnlocked()) return;
    const S = CONFIG.SHRINE, x = S.pos.x, y = S.pos.y;
    ctx.save();
    // glow
    ctx.fillStyle = 'rgba(180,235,255,0.18)';
    ctx.beginPath(); ctx.arc(x, y - 4, 46, 0, Math.PI * 2); ctx.fill();
    // stepped base
    ctx.fillStyle = '#cfd8e6'; roundRect(x - 52, y + 22, 104, 12, 3); ctx.fill();
    ctx.fillStyle = '#e7eef7'; roundRect(x - 44, y + 12, 88, 12, 3); ctx.fill();
    // columns
    ctx.fillStyle = '#f4f8ff';
    for (const cx of [x - 34, x - 11, x + 11, x + 34]) ctx.fillRect(cx - 4, y - 18, 8, 32);
    // pediment (triangle roof)
    ctx.fillStyle = '#dfe8f4';
    ctx.beginPath(); ctx.moveTo(x - 48, y - 18); ctx.lineTo(x, y - 44); ctx.lineTo(x + 48, y - 18); ctx.closePath(); ctx.fill();
    // labels
    text('SHRINE', x, y - 30, 13, '#23405e');
    text('tap to bless', x, y + 50, 13, '#a0e6ff');
    ctx.restore();
  }

  /* Draw all placed towers: building (scaffold) vs active, with aura ring,
     garrison count (2/8) and HP bar — mirrors the diamond icons in the mockup. */
  function drawTowers() {
    for (const t of state.towers) {
      const def = CONFIG.TOWERS[t.type];
      const L = CONFIG.LEGIONS[t.legionKey];

      // aura ring (faint when active, dashed grey while building).
      // This ring is the tower's effect range AND the aggro zone for assigned elves (§16).
      ctx.save();
      const ringSelected = !t.building && state.selectedTower === t;   // its menu is open → highlight its AoE
      if (t.building) {
        ctx.setLineDash([8, 10]); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 3;
      } else if (ringSelected) {
        // SELECTED: same hue, but brighter + thicker + a soft glow so the player reads this tower's AoE.
        ctx.strokeStyle = hexToRGBA(def.glyphColor, 0.95); ctx.lineWidth = 5;
        ctx.shadowColor = def.glyphColor; ctx.shadowBlur = 22;
        ctx.fillStyle = hexToRGBA(def.glyphColor, 0.10);   // faint fill makes the covered area legible
      } else {
        ctx.strokeStyle = hexToRGBA(def.glyphColor, 0.45); ctx.lineWidth = 3;
      }
      ctx.beginPath(); ctx.arc(t.x, t.y, towerAura(t), 0, Math.PI * 2);
      if (ringSelected) ctx.fill();
      ctx.stroke();
      ctx.restore();

      // assigned elves form up around the tower within the AoE (hidden during combat,
      // where live fighters are drawn by drawCombat() instead)
      if (!t.building && !state.combat) drawTowerAssigned(t);

      // tower diamond (visual only; collision/aura are separate). TS scales the whole
      // tower icon — diamond + glyph — without touching gameplay. Live-tunable.
      const TS = (window.ELSpriteCfg && window.ELSpriteCfg.towerScale) || 1;
      const s = 34 * TS;
      ctx.save();
      ctx.translate(t.x, t.y); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = t.building ? '#5a4a3a' : hexToRGBA(L.color, 0.95);
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 4;
      roundRect(-s, -s, s * 2, s * 2, 8); ctx.fill(); ctx.stroke();
      // RANGER GUARD mode: glow every tower that still has open ranger-guard slots, so the
      // player can instantly see which towers to tap (vs. the ones already at the cap).
      if (state.rangerGuarding && !t.building && t.hp > 0 && (t.rangerGuard || 0) < CONFIG.RANGER_GUARD_CAP) {
        ctx.strokeStyle = '#ffe14a'; ctx.lineWidth = 5;
        ctx.shadowColor = '#ffe14a'; ctx.shadowBlur = 20;
        roundRect(-s, -s, s * 2, s * 2, 8); ctx.stroke();
      }
      ctx.restore();

      // glyph (❄ ⚡ 🏹) — drawn upright on top of the diamond.
      // Dark teleport IN tower (when built) shows the "IN" word + its tracking
      // number badge instead, so it reads identically to its OUT copy.
      if (def.ignoreRules && !t.building) {
        text('IN', t.x, t.y - 14 * TS, 24 * TS, def.glyphColor);
        drawTeleportBadge(t.x, t.y + 14 * TS, inTowerNumber(t));
      } else {
        ctx.globalAlpha = t.building ? 0.5 : 1;
        text(def.icon, t.x, t.y - 2 * TS, 30 * TS, t.building ? '#cbb' : def.glyphColor);
        ctx.globalAlpha = 1;
      }

      // status line under the tower:
      //  - building → "building…"
      //  - Dark In-tower → assigned count only (no garrison concept)
      //  - High/Soldier → garrison count "n/8"
      if (t.building) {
        text('building…', t.x, t.y + s + 14, 16, '#f0d9b8');
      } else if (def.ignoreRules) {
        text(`⛺${t.assigned}/${guardCap(t)}`, t.x, t.y + s + 16, 20, '#fff');
      } else {
        text(`${t.garrison}/${CONFIG.GARRISON_MAX}`, t.x, t.y + s + 16, 20, '#fff');
      }
      // Ranger-Guard count (Ranger Lv1000 ult) — shown under the status line when any are posted.
      if (!t.building && t.rangerGuard > 0) text(`🏹${t.rangerGuard}/${CONFIG.RANGER_GUARD_CAP}`, t.x, t.y + s + 34, 16, '#cfcfcf');
      // HP bar above
      hpBar(t.x, t.y - s - 22, s * 2, 10, t.hp / t.maxHP, CONFIG.THEME.gateGood, CONFIG.THEME.gateLow);
    }
  }

  /* Assigned elves gather around the tower inside its AoE, in the legion's
     signature shape (mirrors the loose-elf formations around portals). */
  function drawTowerAssigned(t) {
    ensureTowerGuards(t);
    if (!t.guards.length) return;
    const L = CONFIG.LEGIONS[t.legionKey];
    for (const e of t.guards) drawElfAt(e.x, e.y, t.legionKey, L);   // persistent guard-ring entities (walk in from the center)
  }

  /* Ghost preview during placement: green = valid spot, red = invalid. */
  function drawGhost() {
    if (!state.placing || !state.ghost) return;
    const def = CONFIG.TOWERS[state.placing.type];
    const g = state.ghost;
    const col = g.valid ? '76,200,80' : '217,72,74';
    ctx.save();
    ctx.fillStyle = `rgba(${col},0.18)`; ctx.strokeStyle = `rgba(${col},0.9)`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(g.x, g.y, def.aura, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // diamond — match the PLACED tower's size (towerScale) so the preview isn't smaller
    const TS = (window.ELSpriteCfg && window.ELSpriteCfg.towerScale) || 1;
    const s = 34 * TS;
    ctx.translate(g.x, g.y); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = `rgba(${col},0.5)`;
    roundRect(-s, -s, s * 2, s * 2, 8); ctx.fill(); ctx.stroke();
    ctx.restore();
    text(def.icon, g.x, g.y - 2 * TS, 28 * TS, '#fff');
  }

  function drawLanes() {
    if (ENV.ready('lanes')) { ctx.drawImage(ENV.img('lanes'), 0, 0, VW, VH); return; }
    const T = CONFIG.THEME, { centersX, widths, width } = CONFIG.LANES;
    const yTop = CONFIG.ZONES.battlefield.y0, yBot = CONFIG.ZONES.wall.y0;
    centersX.forEach((cx, i) => {
      const w = (widths && widths[i]) || width;        // per-lane width
      ctx.fillStyle = T.roadColor;
      ctx.fillRect(cx - w / 2, yTop, w, yBot - yTop);
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(cx - w / 2, yTop); ctx.lineTo(cx - w / 2, yBot);
      ctx.moveTo(cx + w / 2, yTop); ctx.lineTo(cx + w / 2, yBot);
      ctx.stroke();
    });
  }

  // y of the PHYSICAL barrier (top of the blue-box collision/target band). Units stop here and
  // enemies attack the gate/wall here; everything in [wall.y0, barrierY) is the walk-under roof.
  function wallBarrierY() { const W = CONFIG.ZONES.wall; return W.y0 + (W.roofDepth || 0); }
  // The standing (solid) x-spans of the wall = full width minus the slots of destroyed gates.
  function wallSolidSegs() {
    const gaps = state.gates.filter((g) => g.hp <= 0).map((g) => [g.x - g.w / 2, g.x + g.w / 2]).sort((a, b) => a[0] - b[0]);
    let cur = 0; const segs = [];
    for (const [a, b] of gaps) { if (a > cur) segs.push([cur, a]); cur = Math.max(cur, b); }
    if (cur < VW) segs.push([cur, VW]);
    return segs;
  }

  function drawWallAndGates() {
    const T = CONFIG.THEME, W = CONFIG.ZONES.wall;

    // ENV ART path: the wall + gates are drawn as the TOP layer instead (drawEnvWalls) — above the
    // forest AND above the units — so the structure covers the fighting at the gate line. Nothing
    // to draw here under the units.
    if (ENV.ready('wall')) return;

    // Drop shadow cast NORTH onto the battlefield by the standing wall + gates (soft, fades up).
    // Drawn only over SOLID spans — a destroyed-gate gap shows no shadow (the lane is open there).
    const nShH = 42, nShA = 0.4;                        // north-shadow height (px) + peak opacity at the wall edge
    const nsg = ctx.createLinearGradient(0, W.y0 - nShH, 0, W.y0);
    nsg.addColorStop(0, 'rgba(0,0,0,0)'); nsg.addColorStop(1, `rgba(0,0,0,${nShA})`);
    ctx.fillStyle = nsg;
    for (const [a, b] of wallSolidSegs()) ctx.fillRect(a, W.y0 - nShH, b - a, nShH);

    let g = ctx.createLinearGradient(0, W.y0, 0, W.y1);
    g.addColorStop(0, T.wall); g.addColorStop(1, T.wallShadow);
    ctx.fillStyle = g; ctx.fillRect(0, W.y0, VW, W.y1 - W.y0);
    ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, W.y0); ctx.lineTo(VW, W.y0); ctx.stroke();

    for (const gate of state.gates) {
      const gw = gate.w, gh = CONFIG.GATE.height;       // per-lane gate width
      if (gate.hp <= 0) {
        // Destroyed gate: remove the gate + HP bar entirely and carve the wall open with
        // the road color, so the lane visibly continues straight through the breach.
        ctx.fillStyle = T.roadColor;
        ctx.fillRect(gate.x - gw / 2, W.y0, gw, W.y1 - W.y0);
        continue;
      }
      roundRectFill(gate.x - gw / 2, W.y0, gw, gh, 8, '#5a3a18');
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 3;
      for (let i = 1; i < 4; i++) {
        const px = gate.x - gw / 2 + (gw / 4) * i;
        ctx.beginPath(); ctx.moveTo(px, W.y0 + 6); ctx.lineTo(px, W.y0 + gh - 6); ctx.stroke();
      }
      hpBar(gate.x, W.y0 - 26, gw, 12, gate.hp / gate.maxHP, T.gateGood, T.gateLow);
    }
  }

  // The wall/gate "ROOF" — the top `roofDepth` strip of the wall band, redrawn OVER the units so
  // they slip under it (partly hidden) as they press against the barrier below. Standing gates show
  // their brown top; destroyed-gate slots are skipped so the open lane + passing units show through.
  // Drawn after combat; the PHYSICAL barrier itself (collision/HP) lives in the lower band.
  function drawWallRoof() {
    const T = CONFIG.THEME, W = CONFIG.ZONES.wall, by = wallBarrierY(), h = by - W.y0;
    if (h <= 0) return;
    if (ENV.ready('wall')) return;   // env art: the FULL wall is drawn on TOP (drawEnvWalls) — no roof strip needed
    ctx.save();
    ctx.beginPath(); ctx.rect(0, W.y0, VW, h); ctx.clip();          // confine to the roof strip
    let g = ctx.createLinearGradient(0, W.y0, 0, W.y1);
    g.addColorStop(0, T.wall); g.addColorStop(1, T.wallShadow);
    ctx.fillStyle = g;
    for (const [a, b] of wallSolidSegs()) ctx.fillRect(a, W.y0, b - a, h);   // grey top, skip breaches
    for (const gate of state.gates) {                              // standing gate tops
      if (gate.hp <= 0) continue;
      const gw = gate.w;
      roundRectFill(gate.x - gw / 2, W.y0, gw, CONFIG.GATE.height, 8, '#5a3a18');
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 3;
      for (let i = 1; i < 4; i++) {
        const px = gate.x - gw / 2 + (gw / 4) * i;
        ctx.beginPath(); ctx.moveTo(px, W.y0 + 6); ctx.lineTo(px, W.y0 + CONFIG.GATE.height - 6); ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ENV ART (v0.9): the wall + gates as the TOP draw layer — ABOVE the forest AND the units/monsters,
  // so the structure covers the fighting at the gate line. The gate PNG's transparent center slit
  // lets some of the action show through. A destroyed gate draws no art (its breach is fully open).
  // HP bars on top. No-op unless the wall art is loaded (procedural wall handles the no-art case).
  function drawEnvWalls() {
    if (!ENV.ready('wall')) return;
    const T = CONFIG.THEME, W = CONFIG.ZONES.wall;
    // Gates draw BEHIND the wall (the wall PNG's gate-slots are transparent, so the gate shows
    // through while the open doors tuck behind the stone pillars). Open art by day, closed at night.
    const dayOpen = state.phase === 'day' && !state.combat;          // gates stand OPEN during the day, CLOSED at night
    state.gates.forEach((gate, i) => {
      if (gate.hp <= 0) return;                                      // destroyed → no gate art (open breach)
      let gk = dayOpen ? `gate${i + 1}_open` : `gate${i + 1}`;       // gate1/2/3 = left/center/right
      if (!ENV.ready(gk)) gk = `gate${i + 1}`;                       // fall back to the closed art if the open one is missing
      if (ENV.ready(gk)) ctx.drawImage(ENV.img(gk), 0, 0, VW, VH);
    });
    ctx.drawImage(ENV.img('wall'), 0, 0, VW, VH);                   // wall ON TOP of the gates
    for (const gate of state.gates) if (gate.hp > 0)               // HP bars on top of everything
      hpBar(gate.x, W.y0 - 26, gate.w, 12, gate.hp / gate.maxHP, T.gateGood, T.gateLow);
  }

  /* DAY TASK TRAVEL (v0.9) — when elves are assigned to a LEVEL task they march off the map toward
     that task's edge (as a two-file column); 1- & 2-night tasks march BACK in at dawn. Cosmetic only:
     loose counts are committed in the game logic (so saves stay correct). The off-map COLUMN and the
     persistent FORMATION ENTITIES hand off at the portal center (incomingTo() couples the two: a
     returner only emerges into the formation as its column reaches home). A tiny day-only rAF loop
     runs while any column travels OR any formation elf is still walking to its slot. */
  let dayRaf = null, dayLast = null;
  // Exact off-map target POINT each level task's elves walk straight to / return from (CONFIG.TASK_EXIT).
  function taskExitPoint(task) {
    const p = CONFIG.TASK_EXIT && CONFIG.TASK_EXIT[task.id];
    return p ? { x: p[0], y: p[1] } : { x: VW / 2, y: -90 };   // default: off the top-center
  }
  // A task "walker" is a TWO-FILE marching column moving in a straight line at a FIXED speed (≈ the
  // Soldiers' pace). We track distance TRAVELED along the path; each elf trails the front by its row.
  // The walker is removed only once the column has FULLY cleared — LEAVING: the tail is off-screen
  // (so nothing pops on-screen); RETURNING: each elf is absorbed into the loose formation the moment
  // it reaches the portal (the formation fills gradually, no pop), removed when the tail is home.
  const OFFSCREEN_M = 70;   // extra margin past an edge before a column counts as fully gone
  // Point + local unit direction at distance `d` along a POLYLINE. d<0 extrapolates behind the start
  // (the column's tail); d>total extrapolates past the end (off-screen overshoot).
  function pointAlong(path, segLens, d) {
    const onSeg = (i, dd) => { const a = path[i], b = path[i + 1], L = segLens[i] || 1, t = dd / L;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dx: (b.x - a.x) / L, dy: (b.y - a.y) / L }; };
    if (d <= 0) return onSeg(0, d);
    let acc = 0;
    for (let i = 0; i < segLens.length; i++) { if (d <= acc + segLens[i] || i === segLens.length - 1) return onSeg(i, d - acc); acc += segLens[i]; }
    return onSeg(segLens.length - 1, d - acc);
  }
  function makeWalker(portal, task, count, mode) {
    const e = taskExitPoint(task), gap = dayElfGap();
    const columnLen = Math.max(0, Math.ceil(count / 2) - 1) * gap;
    // FORWARD path the front follows (portal → off-map exit). RANGERS dogleg THROUGH the left gate
    // (gate1): up to just below the gate, straight up through it, then on to the exit point.
    let pts = [{ x: portal.x, y: portal.y }, { x: e.x, y: e.y }];
    if (portal.key === 'ranger' && state.gates[0]) {
      const W = CONFIG.ZONES.wall, gx = state.gates[0].x;
      pts = [{ x: portal.x, y: portal.y }, { x: gx, y: W.y1 + 40 }, { x: gx, y: W.y0 - 40 }, { x: e.x, y: e.y }];
    }
    if (mode === 'returning') pts.reverse();
    const segLens = []; let totalLen = 0;
    for (let i = 0; i < pts.length - 1; i++) { const L = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) || 0.001; segLens.push(L); totalLen += L; }
    return { portalKey: portal.key, taskId: task.id, legionKey: portal.key, count, mode,
      path: pts, segLens, totalLen, columnLen, gap, clearDist: totalLen + columnLen + OFFSCREEN_M,
      traveled: 0, arrived: 0, emitted: 0, speed: CONFIG.TASK_TRAVEL_SPEED || 240 };
  }
  function spawnLeavingWalker(portal, task, count) {
    (state.dayWalkers || (state.dayWalkers = [])).push(makeWalker(portal, task, count, 'leaving'));
    ensureDayLoop();   // the closest loose elves walk INTO the center (formation reconcile); this is the column OUT
  }
  function spawnReturningWalker(portal, task, count) {
    (state.dayWalkers || (state.dayWalkers = [])).push(makeWalker(portal, task, count, 'returning'));
    // the day loop is kicked off by endNight once the phase flips to 'day'
  }
  function updateDayWalkers(dt) {
    const W = state.dayWalkers; if (!W || !W.length) return;
    for (let i = W.length - 1; i >= 0; i--) {
      const w = W[i];
      w.traveled += w.speed * dt;
      if (w.mode === 'returning') {
        // count how many have reached the portal center — incomingTo() reads w.arrived so the formation
        // spawns a home entity (emerging from the center) for each one as it lands, walking to its slot.
        let arrived = 0;
        for (let k = 0; k < w.count; k++) if (w.traveled - Math.floor(k / 2) * w.gap >= w.totalLen) arrived++;
        w.arrived = arrived;
        if (w.arrived >= w.count) W.splice(i, 1);          // whole column home
      } else {
        if (w.traveled >= w.clearDist) W.splice(i, 1);     // leaving: whole column has marched off-screen
      }
    }
  }
  function drawDayWalkers() {
    if (state.phase !== 'day' || state.combat) return;
    const W = state.dayWalkers; if (!W || !W.length) return;
    for (const w of W) {
      const p = state.portals.find((q) => q.key === w.portalKey), L = p ? p.legion : CONFIG.LEGIONS[w.legionKey];
      for (let k = 0; k < w.count; k++) {
        const along = w.traveled - Math.floor(k / 2) * w.gap;        // this elf's distance along the path
        if (w.mode === 'returning' && along >= w.totalLen) continue; // already home (now in the formation)
        if (w.mode === 'leaving' && along < 0) continue;             // not yet emerged from the portal (still in the pool)
        const pa = pointAlong(w.path, w.segLens, along);
        const ox = -pa.dy * w.gap * 0.7, oy = pa.dx * w.gap * 0.7, side = (k % 2) ? 1 : -1;   // perp → two files w/ a small shoulder gap
        drawElfAt(pa.x + ox * side, pa.y + oy * side, w.legionKey, L);
      }
    }
  }
  function dayBusy() { return (state.dayWalkers && state.dayWalkers.length) || formationsMoving(); }
  function dayLoopStep(ts) {
    const now = ts || performance.now();
    if (dayLast == null) dayLast = now;
    const dt = Math.min((now - dayLast) / 1000, 0.05); dayLast = now;
    updateDayWalkers(dt); updateFormations(dt); draw();
    if (state.phase === 'day' && !state.combat && dayBusy()) dayRaf = requestAnimationFrame(dayLoopStep);
    else { dayRaf = null; dayLast = null; }
  }
  function ensureDayLoop() {
    if (!dayRaf && state.phase === 'day' && !state.combat && dayBusy()) { dayLast = null; dayRaf = requestAnimationFrame(dayLoopStep); }
  }

  function drawPortals() {
    for (const p of state.portals) {
      if (p.dead) continue;                    // destroyed portals are gone from the map entirely
      const L = p.legion, r = CONFIG.PORTAL.radius;

      // dotted leash zone (§8/§17)
      ctx.save();
      ctx.setLineDash([10, 12]);
      ctx.strokeStyle = hexToRGBA(L.accent, 0.55); ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p.x, p.y, CONFIG.PORTAL.leashRadius, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();

      // idle elf figures — drawn BEHIND the card (§8). Hidden during combat:
      // the live fighters are drawn by drawCombat() instead.
      if (!state.combat) drawElfFormation(p);

      // nexus body
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 12;
      roundRectFill(p.x - r, p.y - r, r * 2, r * 2, 16, hexToRGBA(L.color, 0.95));
      ctx.restore();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 4;
      roundRect(p.x - r, p.y - r, r * 2, r * 2, 16); ctx.stroke();

      // portal ring
      ctx.strokeStyle = hexToRGBA(L.accent, 0.9); ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.55, 0, Math.PI * 2); ctx.stroke();

      // Two levels (§5/§7): portal level (spawn size) small top, legion level (power) center
      text(`L${p.legionLevel}`, p.x, p.y, 30, '#ffffff');  // legion power level, big & central
      text(`P${p.portalLevel}`, p.x, p.y - r * 0.5, 16, hexToRGBA(L.accent, 1));  // portal spawn level
      hpBar(p.x, p.y - r - 24, r * 2, 12, p.hp / p.maxHP, CONFIG.THEME.gateGood, CONFIG.THEME.gateLow);

      // loose-elf count badge (top-right corner of the card) — big & readable
      const bx = p.x + r - 4, by = p.y - r + 4;
      ctx.fillStyle = 'rgba(18,18,18,0.92)';
      ctx.beginPath(); ctx.arc(bx, by, 30, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = hexToRGBA(L.accent, 0.95); ctx.lineWidth = 3; ctx.stroke();
      text(`${shownLoose(p)}`, bx, by, 40, '#fff');   // ticks down/up in real time as elves leave/return

      drawNameChip(p.x, p.y + r + 30, L.name, 'PORTAL TOWER');
    }
  }

  /* Each legion forms up in its OWN signature shape, all scalable (§8):
       High    → even ring(s) encircling the tower
       Soldier → straight rows (military ranks)
       Dark    → circular clusters of 8
       Ranger  → one growing circular blob (phyllotaxis pack)
     Drawn behind the portal card so the nexus + label stay readable. */
  // ─── PERSISTENT LOOSE-ELF ENTITIES (v0.9) ────────────────────────────────────────────────────
  // Loose elves are now REAL little dudes: each is a persistent {x,y} that WALKS to its formation
  // slot instead of popping. Per frame the COUNT reconciles toward (committed loose − elves still
  // marching home): when there are extras, the ones CLOSEST to center go "inside" (walk to the portal
  // center, vanish); when short, newcomers spawn AT the center and walk OUT to open slots (activation
  // / returners). Survivors shuffle to fill. The committed p.loose stays the game-logic truth.
  function shownLoose(p) { return p.elves ? p.elves.length : p.loose; }   // VISIBLE count → drives the badge
  // Elves of THIS portal still walking home in a return column (not yet arrived) — held OUT of the
  // formation target so they only emerge from the center as the column reaches it.
  function incomingTo(key) {
    let n = 0;
    for (const w of (state.dayWalkers || [])) if (w.mode === 'returning' && w.portalKey === key) n += (w.count - (w.arrived || 0));
    return n;
  }
  function formationSlots(p, n) {
    return ({ high: slotsEncircle, soldier: slotsRows, dark: slotsClusters, ranger: slotsBlob }[p.key] || slotsEncircle)(p, n);
  }
  // Build a SETTLED formation from scratch (no walk-in) — used on load and at each dawn/dusk so combat
  // losses & multi-day state start clean; returns then animate in via their columns.
  function snapFormation(p) {
    const target = Math.max(0, p.loose - incomingTo(p.key)), slots = formationSlots(p, target);
    p.elves = [];
    for (let i = 0; i < target; i++) { const s = slots[i] || { x: p.x, y: p.y }; p.elves.push({ x: s.x, y: s.y, tx: s.x, ty: s.y, exiting: false }); }
  }
  function ensureElves(p) { if (!p.elves) snapFormation(p); }
  function updateFormations(dt) {
    if (state.phase !== 'day' || state.combat) return;
    const SP = CONFIG.FORMATION_SPEED || 360;   // slot↔door hop — a bit snappier than the off-map march
    for (const p of state.portals) {
      ensureElves(p);
      const desired = Math.max(0, p.loose - incomingTo(p.key));
      const live = p.elves.filter((e) => !e.exiting);
      if (live.length > desired) {
        live.sort((a, b) => dist(a.x, a.y, p.x, p.y) - dist(b.x, b.y, p.x, p.y));   // CLOSEST-to-center go inside
        for (let i = 0; i < live.length - desired; i++) live[i].exiting = true;
      } else for (let i = 0; i < desired - live.length; i++) p.elves.push({ x: p.x, y: p.y, exiting: false });   // newcomer emerges from center
      const home = p.elves.filter((e) => !e.exiting), slots = formationSlots(p, home.length);
      home.forEach((e, i) => { const s = slots[i] || { x: p.x, y: p.y }; e.tx = s.x; e.ty = s.y; });
      for (const e of p.elves) {
        if (e.exiting && e.path) {   // TOWER-bound: follow the gate-routed polyline, then vanish inside at the end
          e.traveled = (e.traveled || 0) + SP * dt;                                                       // (guard-assign elves' arrival is read via guardsIncoming → a guard emerges)
          if (e.traveled >= e.totalLen) e._gone = true;
          else { const pa = pointAlong(e.path, e.segLens, e.traveled); e.x = pa.x; e.y = pa.y; }
          continue;
        }
        const tx = e.exiting ? p.x : e.tx, ty = e.exiting ? p.y : e.ty;   // task leave → portal center; settling → slot
        const dx = tx - e.x, dy = ty - e.y, d = Math.hypot(dx, dy), step = SP * dt;
        if (d <= step) { e.x = tx; e.y = ty; if (e.exiting) e._gone = true; } else { e.x += (dx / d) * step; e.y += (dy / d) * step; }
      }
      p.elves = p.elves.filter((e) => !e._gone);
    }
    // ── tower GUARD RINGS — same reconcile; a guard emerges from the tower center as each loose elf lands ──
    for (const t of state.towers) {
      if (t.building || t.hp <= 0) continue;
      if (!(t.assigned || 0) && !(t.guards && t.guards.length)) continue;
      ensureTowerGuards(t);
      const desired = Math.max(0, (t.assigned || 0) - guardsIncoming(t.id));
      const live = t.guards.filter((e) => !e.exiting);
      if (live.length > desired) { live.sort((a, b) => dist(a.x, a.y, t.x, t.y) - dist(b.x, b.y, t.x, t.y)); for (let i = 0; i < live.length - desired; i++) live[i].exiting = true; }
      else for (let i = 0; i < desired - live.length; i++) t.guards.push({ x: t.x, y: t.y, exiting: false });
      const ghome = t.guards.filter((e) => !e.exiting), gslots = towerGuardSlots(t, ghome.length);
      ghome.forEach((e, i) => { const s = gslots[i] || { x: t.x, y: t.y }; e.tx = s.x; e.ty = s.y; });
      for (const e of t.guards) {
        const tx = e.exiting ? t.x : e.tx, ty = e.exiting ? t.y : e.ty;
        const dx = tx - e.x, dy = ty - e.y, d = Math.hypot(dx, dy), step = SP * dt;
        if (d <= step) { e.x = tx; e.y = ty; if (e.exiting) e._gone = true; } else { e.x += (dx / d) * step; e.y += (dy / d) * step; }
      }
      t.guards = t.guards.filter((e) => !e._gone);
    }
  }
  function formationsMoving() {   // keep the day loop alive while anything is still settling / reconciling
    for (const p of state.portals) {
      if (!p.elves) return true;
      if (p.elves.filter((e) => !e.exiting).length !== Math.max(0, p.loose - incomingTo(p.key))) return true;   // pending reconcile
      for (const e of p.elves) { if (e.exiting) return true; if (Math.abs(e.x - (e.tx ?? e.x)) > 0.5 || Math.abs(e.y - (e.ty ?? e.y)) > 0.5) return true; }
    }
    for (const t of state.towers) {
      if (t.building || t.hp <= 0) continue;
      if ((t.assigned || 0) && !t.guards) return true;
      if (t.guards) {
        if (t.guards.filter((e) => !e.exiting).length !== Math.max(0, (t.assigned || 0) - guardsIncoming(t.id))) return true;
        for (const e of t.guards) { if (e.exiting) return true; if (Math.abs(e.x - (e.tx ?? e.x)) > 0.5 || Math.abs(e.y - (e.ty ?? e.y)) > 0.5) return true; }
      }
    }
    return false;
  }
  function drawElfFormation(p) {
    ensureElves(p);
    const L = p.legion;
    for (const e of p.elves) drawElfAt(e.x, e.y, p.key, L);
  }

  // Polyline TAIL from the wall to a tower: a NORTH tower routes through the gate nearest the tower,
  // up that lane, then across at the tower's row; a SOUTH tower (Dark / base) goes straight.
  function towerPathTail(tower) {
    const W = CONFIG.ZONES.wall;
    if (tower.y >= W.y0) return [{ x: tower.x, y: tower.y }];
    const gate = state.gates.reduce((b, g) => Math.abs(g.x - tower.x) < Math.abs(b.x - tower.x) ? g : b, state.gates[0]);
    return [{ x: gate.x, y: W.y1 + 40 }, { x: gate.x, y: W.y0 - 40 }, { x: gate.x, y: tower.y }, { x: tower.x, y: tower.y }];
  }
  // Send the `count` loose elves CLOSEST to the portal off to a tower: each walks (gate-routed, from
  // wherever it stands) to the tower center, then vanishes — or runs `onArrive` (guard-assign uses it
  // to spawn the guard ring). The caller already debited the committed loose; tagging these as
  // path-exiters keeps the formation reconcile from also sending them to the portal center.
  function sendLooseToTower(portal, count, tower, guardTowerId) {
    ensureElves(portal);
    const cand = portal.elves.filter((e) => !e.exiting).sort((a, b) => dist(a.x, a.y, portal.x, portal.y) - dist(b.x, b.y, portal.x, portal.y));
    const tail = towerPathTail(tower), n = Math.min(count, cand.length);
    for (let i = 0; i < n; i++) {
      const e = cand[i], path = [{ x: e.x, y: e.y }, ...tail], segLens = [];
      let totalLen = 0;
      for (let j = 0; j < path.length - 1; j++) { const L = Math.hypot(path[j + 1].x - path[j].x, path[j + 1].y - path[j].y) || 0.001; segLens.push(L); totalLen += L; }
      e.exiting = true; e.path = path; e.segLens = segLens; e.totalLen = totalLen; e.traveled = 0;
      e.guardTower = guardTowerId || null;   // set for guard-assign → a guard ring entity emerges as this one lands
    }
    ensureDayLoop();
  }

  // ─── TOWER GUARD-RING ENTITIES (v0.9) ─────────────────────────────────────────────────────────
  // The assigned-guard ring around a tower is now persistent entities too (mirror of the portal
  // pools). A guard only emerges (from the tower center, walking out to a ring slot) as its loose
  // elf arrives — guardsIncoming() holds the not-yet-arrived ones out of the ring's target.
  function guardsIncoming(towerId) {
    let n = 0;
    for (const p of state.portals) if (p.elves) for (const e of p.elves) if (e.exiting && e.guardTower === towerId) n++;
    return n;
  }
  function towerGuardSlots(t, n) {
    const TS = (window.ELSpriteCfg && window.ELSpriteCfg.towerScale) || 1, gap = dayElfGap();
    return clusterPositions(t.x, t.y, n, gap, 34 * TS + gap * 0.5);
  }
  function snapTowerGuards(t) {
    const n = t.assigned || 0, slots = towerGuardSlots(t, n);
    t.guards = [];
    for (let i = 0; i < n; i++) { const s = slots[i] || { x: t.x, y: t.y }; t.guards.push({ x: s.x, y: s.y, tx: s.x, ty: s.y, exiting: false }); }
  }
  function ensureTowerGuards(t) { if (!t.guards) snapTowerGuards(t); }

  // spacing between idle elf figures — scales with the sprite size (falls back to ~20 for
  // the small procedural figures when no sprite is loaded). Mirrors the combat elfSpacing.
  function dayElfGap() { return (window.ELSprites && ELSprites.ready('high')) ? elfSpacing() : 20; }

  // HIGH — concentric rings centered on the tower → slot positions.
  function slotsEncircle(p, n) {
    const gap = dayElfGap(), r0 = CONFIG.PORTAL.radius + gap * 0.7, out = [];
    let placed = 0, ring = 0;
    while (placed < n && ring <= 24) {
      const radius = r0 + ring * gap, cap = Math.max(6, Math.floor((2 * Math.PI * radius) / gap)), here = Math.min(cap, n - placed);
      for (let i = 0; i < here; i++) { const a = (2 * Math.PI * i) / here - Math.PI / 2 + ring * 0.4; out.push({ x: p.x + Math.cos(a) * radius, y: p.y + Math.sin(a) * radius }); }
      placed += here; ring++;
    }
    return out;
  }
  // SOLDIER — straight rows NORTH of the tower (ranks fill left→right, then stack UP toward the wall).
  function slotsRows(p, n) {
    const gap = dayElfGap(), perRow = 6, startY = p.y - CONFIG.PORTAL.radius - gap * 0.7, out = [];
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / perRow), inRow = Math.min(perRow, n - row * perRow), col = i % perRow;
      const y = startY - row * gap;
      if (y < CONFIG.ZONES.wall.y0) break;   // don't spill past the wall into the battlefield
      out.push({ x: p.x + (col - (inRow - 1) / 2) * gap, y });
    }
    return out;
  }
  // DARK — clusters of 8 (a ringed octet) orbiting the tower as count grows.
  function slotsClusters(p, n) {
    const gap = dayElfGap(), clusterCount = Math.ceil(n / 8), orbit = CONFIG.PORTAL.radius + gap * 1.2, out = [];
    for (let c = 0; c < clusterCount; c++) {
      const ca = (2 * Math.PI * c) / Math.max(1, clusterCount) - Math.PI / 2, cx = p.x + Math.cos(ca) * orbit, cy = p.y + Math.sin(ca) * orbit, here = Math.min(8, n - c * 8);
      for (let i = 0; i < here; i++) { const a = (2 * Math.PI * i) / here; out.push({ x: cx + Math.cos(a) * gap * 0.7, y: cy + Math.sin(a) * gap * 0.7 }); }
    }
    return out;
  }
  // RANGER — one growing circular blob (sunflower/phyllotaxis spiral).
  function slotsBlob(p, n) {
    const gap = dayElfGap(), golden = Math.PI * (3 - Math.sqrt(5)), base = CONFIG.PORTAL.radius + gap * 0.3, out = [];
    for (let i = 0; i < n; i++) {
      const radius = base + gap * 0.62 * Math.sqrt(i), a = i * golden, y = p.y + Math.sin(a) * radius;
      if (y > VH - 10) continue;
      out.push({ x: p.x + Math.cos(a) * radius, y });
    }
    return out;
  }

  /* One tiny elf: a colored cloaked figure with a head. Cheap to draw en masse. */
  function drawElf(x, y, L) {
    ctx.save();
    ctx.translate(x, y);
    // cloak/body (triangle)
    ctx.fillStyle = L.color;
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(7, 9);
    ctx.lineTo(-7, 9);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    // head
    ctx.fillStyle = '#f0d9b8';                 // skin tone
    ctx.beginPath(); ctx.arc(0, -10, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // accent dot (legion tint) on the chest
    ctx.fillStyle = L.accent;
    ctx.beginPath(); ctx.arc(0, 2, 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // One DAY-phase elf at (x,y): the legion SPRITE (idle, facing up as if on watch toward
  // the battlefield) when loaded, else the small procedural figure. Used by the portal +
  // tower idle formations so they match the combat sprites.
  function drawElfAt(x, y, legionKey, L) {
    if (window.ELSprites && ELSprites.ready(legionKey)) {
      // DAY: elves face DOWN (south, at ease toward town). At night they turn north to fight.
      ELSprites.drawUnit(ctx, legionKey, x, y, Math.PI / 2, false, (window.ELSpriteCfg && window.ELSpriteCfg.elfSize) || 60);
    } else {
      drawElf(x, y, L);
    }
  }

  function drawNameChip(cx, topY, line1, line2) {
    ctx.font = `bold 22px -apple-system, "Segoe UI", Roboto, sans-serif`;
    const w = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 28;
    roundRectFill(cx - w / 2, topY, w, 56, 8, CONFIG.THEME.label);
    text(line1, cx, topY + 18, 20, '#fff');
    text(line2, cx, topY + 38, 16, '#e9d6ff');
  }

  /* --- Input: the Phaser shell forwards board taps here in VIRTUAL (1080x1920)
     coords (Phaser maps screen → game space). HTML UI buttons handle their own
     clicks above the canvas, so this only ever fires for taps on the board. --- */
  function onBoardPointerDown(x, y) {
    if (state.screen !== 'game') return;   // ignore taps while the intro/menu overlay is up
    const pt = { x, y };

    // COMBAT MODE: live direction tools (flag drop, teleport Out deploy/recall).
    if (state.combat) {
      const S = state.combat;
      if (S.flagPlacing) { dropFlag(pt.x, pt.y); return; }
      if (S.outPlacing) { deployOut(S.outPlacing, pt.x, pt.y); return; }
      // tap a Dark In-tower → deploy (or recall) its Out tower
      for (const t of state.towers) {
        if (t.building || !CONFIG.TOWERS[t.type].ignoreRules) continue;
        if (Math.hypot(pt.x - t.x, pt.y - t.y) <= 46) {
          if (t.out) { recallOut(t); }
          else if (S.fighters.some((f) => f.src.kind === 'assigned' && f.src.towerId === t.id)) {
            // arm Out-placement; a small chip over the Dark portal nameplate prompts
            // the tap (drawn in drawCombat while S.outPlacing is set). No big banner.
            S.outPlacing = t; S.flagPlacing = false; draw();
          } else { showBanner('No dark elves assigned to this tower.'); }
          return;
        }
      }
      return;   // taps elsewhere during combat do nothing (combat is automatic)
    }

    // PLACEMENT MODE: tap positions/confirms the tower.
    if (state.placing) {
      state.ghost = { x: pt.x, y: pt.y, valid: false };
      validateGhost();
      if (state.ghost.valid) confirmPlacement(pt.x, pt.y);
      else { showBanner('Can’t build here — auras can’t overlap, keep off roads/edges.'); draw(); }
      return;
    }

    // RANGER GUARD mode (Ranger Lv1000 ult): a tap on a tower sends Ranger Guards there.
    if (state.rangerGuarding) {
      for (const t of state.towers) {
        if (!t.building && t.hp > 0 && Math.hypot(pt.x - t.x, pt.y - t.y) <= 46) { assignRangerGuard(t); return; }
      }
      showBanner('Tap a tower to send Ranger Guards. Tap the ✕ to cancel.'); return;
    }
    // tapped a tower? open its panel — checked BEFORE the Market/Shrine so a teleport tower placed
    // next to them is always selectable (their tap area no longer pre-empts towers).
    for (const t of state.towers) {
      if (Math.hypot(pt.x - t.x, pt.y - t.y) <= 46) { openTowerSheet(t); return; }
    }
    // tapped the Market Caravan? (day only) open the buff shop — tap area = the wagon art only
    if (state.phase === 'day' && Math.hypot(pt.x - CONFIG.MARKET.pos.x, pt.y - CONFIG.MARKET.pos.y) <= CONFIG.MARKET.tapR) {
      openMarketSheet(); return;
    }
    // tapped the Shrine? (day only, once unlocked) open the blessing shop — tap area = the temple art only
    if (state.phase === 'day' && shrineUnlocked() &&
        Math.hypot(pt.x - CONFIG.SHRINE.pos.x, pt.y - CONFIG.SHRINE.pos.y) <= CONFIG.SHRINE.tapR) {
      openShrineSheet(); return;
    }
    // tapped a STANDING gate? open its repair panel (destroyed gates are just open lane)
    const W = CONFIG.ZONES.wall;
    for (const gate of state.gates) {
      if (gate.hp <= 0) continue;
      if (Math.abs(pt.x - gate.x) <= gate.w / 2 && pt.y >= W.y0 - 30 && pt.y <= W.y1 + 10) {
        openGateSheet(gate); return;
      }
    }
    // tapped a portal? open its sheet (destroyed portals are gone — not tappable)
    for (const portal of state.portals) {
      if (portal.dead) continue;
      const r = CONFIG.PORTAL.radius;
      if (Math.abs(pt.x - portal.x) <= r && Math.abs(pt.y - portal.y) <= r) {
        openSheet(portal);
        return;
      }
    }
    closeSheet();   // tapped empty ground → dismiss the sheet
  }

  // While placing, the ghost tower follows the pointer for a live preview.
  function onBoardPointerMove(x, y) {
    if (!state.placing) return;
    state.ghost = { x, y, valid: false };
    validateGhost();
    draw();
  }

  // Bridge: the Phaser shell (main.js) calls these with virtual board coords.
  window.ELGame = { onBoardPointerDown, onBoardPointerMove };

  /* =========================================================================
     UI OVERLAY  (HTML elements layered on the canvas)
     ====================================================================== */
  const resColors = { gold: '#e8c84a', food: '#7ec850', wood: '#b07a3a', metal: '#9aa4b0' };

  const TASKS = CONFIG.TASKS;

  // How many NIGHTS a task keeps elves away (0 = back by dusk to defend tonight).
  function nightsAway(t) { return t.days - 1; }
  function nightsLabel(t) {
    const n = nightsAway(t);
    return `${n} night${n === 1 ? '' : 's'}`;
  }

  // Build a human-readable sub-label for a task from its CONFIG data. `maxed` = the legion is
  // already at the level cap, so its level-granting ability is spent and hidden from the label.
  function taskSub(t, maxed) {
    if (t.desc) return t.desc;   // explicit override (e.g. Black Market gamble copy)
    const lvl = maxed ? 0 : t.levelAmt;
    if (t.build) return (t.lives ? `costs ${t.min} elf lives` : `needs ${t.min} elves`) +
      (lvl ? ` · +${lvl} level` : '') + ` · ${nightsLabel(t)}`;
    if (t.gamble) return `gold gamble · ${nightsLabel(t)}`;
    const parts = [];
    if (t.allRes) parts.push(`${t.allRes} of each resource`);
    if (t.res) {
      let s = `${t.amt} ${t.choice ? 'any res' : t.res}`;
      if (t.bonusRes) s += ` + ${t.bonusAmt} ${t.bonusRes}`;   // e.g. "200 metal + 50 gold"
      parts.push(s + ' each');
    }
    if (lvl) parts.push(`+${lvl} level`);
    parts.push(nightsLabel(t));
    return parts.join(' · ');
  }

  function renderHUD() {
    // At NIGHT, clear the top chrome (day box + currency bar) so the lanes read as fight-time.
    const dayPhase = state.phase === 'day';
    document.getElementById('topbar').style.display = dayPhase ? '' : 'none';
    document.getElementById('phase').innerHTML =
      `${state.phase === 'day' ? 'DAY' : 'NIGHT'}: ${state.day} / ${CONFIG.RULES.totalDays}`;
    document.getElementById('hud').innerHTML = Object.entries(state.resources).map(([k, v]) =>
      `<div class="res" title="${k}"><span class="dot" style="background:${resColors[k]}"></span>${v}</div>`
    ).join('');
    // ⚔ legion-stats button + ⚙ settings: day only (hidden at night / during combat)
    const dayOnly = (state.phase === 'day' && !state.combat) ? 'flex' : 'none';
    document.getElementById('statsBtn').style.display = dayOnly;
    document.getElementById('settingsBtn').style.display = dayOnly;
    // Repair-all button: day only, and only when something is actually damaged.
    document.getElementById('repairAllBtn').style.display =
      (state.phase === 'day' && !state.combat && repairNeeded()) ? 'flex' : 'none';
    // Time Blessing button: day only, once ALL legions are maxed (1000). Red while ON.
    const tbBtn = document.getElementById('timeBlessingBtn');
    tbBtn.style.display = (state.phase === 'day' && !state.combat && timeBlessingUnlocked() && !timeBlessingConsumed()) ? 'flex' : 'none';
    tbBtn.classList.toggle('on', !!state.timeBlessing);
    // Master Elf Tactician Path button: day only, once all living legions are maxed (1000) + max portal level, and no path picked yet.
    const tacBtn = document.getElementById('tacticianBtn');
    tacBtn.style.display = (state.phase === 'day' && !state.combat && tacticianUnlocked()) ? 'flex' : 'none';
    // "next attack" countdown
    const na = document.getElementById('nextAttack');
    const next = nextAttackDay();
    if (next == null) { na.textContent = 'NEXT: —'; na.classList.remove('tonight'); }
    else {
      const n = next - state.day;
      na.textContent = n <= 0 ? 'NEXT: TONIGHT' : `NEXT: ${n} night${n === 1 ? '' : 's'}`;
      na.classList.toggle('tonight', n <= 0);
    }
  }

  // The next day (>= today) an army attacks, or null if none remain.
  function nextAttackDay() {
    if (CONFIG.COMBAT.debugAttackEveryNight) return state.day;
    return CONFIG.COMBAT.attackDays.find((d) => d >= state.day) ?? null;
  }

  function mkBtn(title, sub, { primary = false, disabled = false, onClick = null } = {}) {
    const b = document.createElement('button');
    b.innerHTML = `${title}<span class="sub">${sub}</span>`;
    if (primary) b.className = 'primary';
    if (disabled) b.disabled = true;
    if (onClick) b.onclick = onClick;
    return b;
  }

  function openSheet(portal) {
    state.selected = portal;
    state.selectedTower = null;          // tapping a portal drops any tower AoE highlight
    state.pendingRangerGuard = false;    // a fresh portal view is never the ranger-guard stepper
    const L = portal.legion, plvl = portal.portalLevel;
    const spawnNow = activationYield(portal);   // Tactician path overrides the per-level yield once chosen
    const nextLvl = plvl + 1;
    const maxPLvl = CONFIG.PORTAL.maxPortalLevel || (CONFIG.PORTAL.elvesPerLevel.length - 1);   // v0.8: hard cap (L9/L10 disabled)
    const nextYield = nextLvl <= maxPLvl ? CONFIG.PORTAL.elvesPerLevel[nextLvl] : undefined;
    const upCost = CONFIG.PORTAL.upgradeCost[nextLvl];
    // Portal levels 9 & 10 only unlock once this legion's TASK level is maxed (1000).
    const lateLocked = !!nextYield && nextLvl >= (CONFIG.PORTAL.lateLevelReq || Infinity) && portal.legionLevel < CONFIG.RULES.maxLegionLevel;
    const away = portal.away.reduce((s, a) => s + a.count, 0);
    const maxLoose = CONFIG.RULES.maxLoosePerPortal;
    const atMilestone = portal.legionLevel >= CONFIG.RULES.levelMilestone;   // +25% dmg & HP unlocked
    const atLooseCap = portal.loose >= maxLoose;
    const bonus = towerLevelBonus(portal) + rangerLooseBonus(portal);  // effective levels on top of task level

    document.getElementById('sheetAccent').style.background = L.accent;
    document.getElementById('sheetTitle').textContent = L.name + '  PORTAL TOWER';
    document.getElementById('sheetStats').innerHTML =
      `<span>❤ ${portal.hp.toLocaleString()} / ${portal.maxHP.toLocaleString()}</span>` +
      `<span>Portal Lv ${plvl}</span>` +
      `<span>Legion Lv ${portal.legionLevel}${atMilestone ? ' ⭐' : ''}${bonus > 0 ? ` (+${bonus} ⚔)` : ''}</span>` +
      `<span>Loose: ${portal.loose}${atLooseCap ? ' (MAX)' : ''}</span>` +
      (away ? `<span>Away: ${away}</span>` : '');

    const acts = document.getElementById('sheetActions');
    acts.innerHTML = '';

    // Activate Portal — once per day total (§5); blocked when loose is already at the cap
    acts.appendChild(mkBtn(
      'Activate Portal',
      atLooseCap ? `Loose at max (${maxLoose})` : state.portalUsedToday ? 'Used today (1 per day)' : `Spawn ${spawnNow} elves`,
      { primary: true, disabled: state.phase !== 'day' || state.portalUsedToday || atLooseCap,
        onClick: () => { portal.loose = Math.min(portal.loose + spawnNow, maxLoose); state.portalUsedToday = true; openSheet(portal); draw(); } }
    ));

    // Upgrade Portal — costs the legion's resource (§5)
    acts.appendChild(mkBtn(
      nextYield ? `Upgrade → Portal Lv ${nextLvl}` : 'Max Portal Level',
      !nextYield ? '—'
        : lateLocked ? `🔒 Reach Legion Lv ${CONFIG.RULES.maxLegionLevel} to unlock (${nextYield}/spawn)`
        : `${upCost.toLocaleString()} ${L.resource} · then ${nextYield}/spawn`,
      { disabled: state.phase !== 'day' || !nextYield || lateLocked || state.resources[L.resource] < upCost,
        onClick: () => {
          state.resources[L.resource] -= upCost; portal.portalLevel++;
          renderHUD(); openSheet(portal); draw();
        } }
    ));

    // Day tasks — tapping one opens the count stepper below
    const tbBuild = timeBlessingActive();
    for (const task of TASKS[portal.key]) {
      // Build tasks are blocked once the shared TOWER-POINTS budget can't fit one more.
      const atTowerCap = task.build && task.towerType && towerTypeAtCap(task.towerType);
      const buildCost = (task.build && tbBuild) ? task.min * 2 : task.min;   // Time Blessing doubles build cost
      const canStart = state.phase === 'day' && portal.loose >= buildCost && !atTowerCap;
      const sub = atTowerCap
        ? `No tower points left (${towerPointsTotal()} max)`
        : (task.build && tbBuild)
          ? `${task.lives ? `costs ${buildCost} elf lives` : `needs ${buildCost} elves`} · ⏳ instant`
          : taskSub(task);
      acts.appendChild(mkBtn(task.name, sub, {
        disabled: !canStart,
        onClick: () => openStepper(portal, task),
      }));
    }

    // RANGER GUARD (Ranger Lv1000 ult): send up to 25 loose rangers to guard any tower. Appended
    // LAST so it's the bottom-right button — appearing at Lv1000 doesn't reflow the task buttons.
    if (portal.key === 'ranger' && legionUltimate('ranger')) {
      const cap = rangerGuardCapacity();
      acts.appendChild(mkBtn(
        'Ranger Guard',
        portal.loose < 1 ? 'No loose rangers' : cap < 1 ? 'No towers with open slots'
          : `Bulk-deploy across towers (${CONFIG.RANGER_GUARD_CAP}/tower, flag range)`,
        { disabled: state.phase !== 'day' || portal.loose < 1 || cap < 1, onClick: () => openRangerGuardStepper(portal) }
      ));
    }

    renderAssigned(portal);
    renderStepper();

    document.getElementById('sheetNote').textContent =
      'Tap a task, choose how many elves, then Assign. Assigned elves leave the defense until they return.';
    themeSheet();
  }

  /* --- The count stepper: pick how many loose elves go on the chosen task --- */
  function openStepper(portal, task) {
    state.pendingTask = task;
    state.pendingRangerGuard = false;    // switching to a task stepper leaves ranger-guard mode
    // Build tasks: stepCount = NUMBER OF TOWERS (default 1). Other tasks: number of elves.
    state.stepCount = task.build ? 1 : Math.min(Math.max(task.min, 1), portal.loose);
    renderStepper();
  }

  function renderStepper() {
    const portal = state.selected;
    const step = document.getElementById('stepper');

    // --- RANGER GUARD: bulk-deploy rangers across towers. Steps by RG_STEP (10 = one tower's
    //     worth) then the loose remainder; caps at min(loose rangers, total open guard slots).
    //     The middle shows how many TOWERS the chosen count would fill. ---
    if (state.pendingRangerGuard) {
      if (!portal) { step.classList.remove('open'); return; }
      const max = rangerGuardMax(portal);
      state.stepCount = snapRangerGuard(state.stepCount, max);
      const stops = rangerGuardStops(max);
      const { towersHit } = distributeRangerGuard(portal, state.stepCount, true);   // dry-run for the label
      document.getElementById('stepTitle').textContent = 'Ranger Guard';
      document.getElementById('stepSub').textContent = `${CONFIG.RANGER_GUARD_CAP} per tower · flag range`;
      document.getElementById('stepCount').innerHTML =
        `${state.stepCount}<span class="of">rangers · ${towersHit} tower${towersHit === 1 ? '' : 's'}</span>`;
      document.getElementById('stepMinus').disabled = state.stepCount <= (stops[0] || 0);
      document.getElementById('stepPlus').disabled = state.stepCount >= max;
      const sl = document.getElementById('stepSlider');
      sl.min = stops[0] || 0; sl.max = max; sl.step = 1; sl.value = state.stepCount;
      sl.classList.toggle('hidden', stops.length <= 1);
      const cB = document.getElementById('stepConfirm');
      cB.textContent = `Guard ${state.stepCount} Ranger${state.stepCount === 1 ? '' : 's'} →`;
      cB.disabled = max < 1;
      step.classList.add('open');
      return;
    }

    if (!portal || !state.pendingTask) { step.classList.remove('open'); return; }
    const task = state.pendingTask;

    // --- BUILD tasks: step by NUMBER OF TOWERS (each costs `perCost` elves; 2× under Time Blessing).
    //     Middle shows the ELF TOTAL; the confirm button reads "N Tower(s) - M elves". ---
    if (task.build && task.towerType) {
      const perCost = task.min * (timeBlessingActive() ? 2 : 1);
      const pointRoom = Math.floor(towerPointsLeft() / towerPoints(task.towerType));            // shared-budget headroom
      const maxTowers = Math.max(0, Math.min(pointRoom, Math.floor(portal.loose / perCost)));
      state.stepCount = Math.min(Math.max(state.stepCount, 1), Math.max(1, maxTowers));
      const towers = state.stepCount, elves = towers * perCost;
      document.getElementById('stepTitle').textContent = task.name;
      document.getElementById('stepSub').textContent =
        `${perCost} elves each${timeBlessingActive() ? ' · ⏳ instant' : ''}`;
      document.getElementById('stepCount').innerHTML =
        `${elves}<span class="of">elves · ${Math.min(towers, maxTowers)}/${maxTowers} towers</span>`;
      document.getElementById('stepMinus').disabled = towers <= 1;
      document.getElementById('stepPlus').disabled = towers >= maxTowers;
      const slider = document.getElementById('stepSlider');
      slider.min = 1; slider.max = Math.max(1, maxTowers); slider.value = towers;
      slider.classList.toggle('hidden', maxTowers <= 1);
      const cBtn = document.getElementById('stepConfirm');
      cBtn.textContent = `${towers} Tower${towers > 1 ? 's' : ''} - ${elves} elves`;
      cBtn.disabled = maxTowers < 1;
      step.classList.add('open');
      return;
    }

    const maxAllowed = Math.min(task.max, portal.loose);

    document.getElementById('stepTitle').textContent = task.name;
    document.getElementById('stepSub').textContent = taskSub(task);
    document.getElementById('stepCount').innerHTML =
      `${state.stepCount}<span class="of">of ${portal.loose} loose</span>`;
    document.getElementById('stepMinus').disabled = state.stepCount <= task.min;
    document.getElementById('stepPlus').disabled = state.stepCount >= maxAllowed;
    // quick-set slider: same min..max as the +/- buttons; hidden when there's no range to drag
    const slider = document.getElementById('stepSlider');
    slider.min = task.min; slider.max = maxAllowed; slider.value = state.stepCount;
    slider.classList.toggle('hidden', maxAllowed <= task.min);
    const cBtn = document.getElementById('stepConfirm');
    cBtn.textContent = `Assign ${state.stepCount} →`;
    // can't afford the per-elf stake (Black Market) for this many elves? block it.
    let afford = true;
    if (task.cost) for (const k in task.cost)
      if ((state.resources[k] || 0) < task.cost[k] * state.stepCount) afford = false;
    cBtn.disabled = portal.loose < task.min || !afford;
    step.classList.add('open');
  }

  function renderAssigned(portal) {
    const el = document.getElementById('sheetAssigned');
    el.innerHTML = portal.assignments.map((a, i) =>
      `<span class="chip">${a.count}× ${a.task.name}<button data-i="${i}">✕</button></span>`
    ).join('');
    el.querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        const a = portal.assignments[+b.dataset.i];
        portal.loose = Math.min(portal.loose + a.count, CONFIG.RULES.maxLoosePerPortal);   // return those elves to loose (capped)
        if (a.refund) for (const k in a.refund) state.resources[k] = (state.resources[k] || 0) + a.refund[k];  // give the stake back
        // If this was a build assignment, the tower was already placed (building:true,
        // tagged with towerId). Cancelling the task must also remove that orphan scaffold
        // so it doesn't linger forever (it would never resolve without its assignment).
        if (a.towerId != null) {
          state.towers = state.towers.filter((t) => t.id !== a.towerId);
        }
        portal.assignments.splice(+b.dataset.i, 1);
        state.dayWalkers = (state.dayWalkers || []).filter((w) => !(w.mode === 'leaving' && w.portalKey === portal.key && w.taskId === a.task.id));  // v0.9: cancel the walk-off too
        renderHUD(); openSheet(portal); draw();
      };
    });
  }

  // stepper buttons — ranger-guard mode steps by RG_STEP (10); renderStepper re-snaps to a valid stop.
  document.getElementById('stepMinus').onclick = () => { state.stepCount += state.pendingRangerGuard ? -RG_STEP : -1; renderStepper(); };
  document.getElementById('stepPlus').onclick  = () => { state.stepCount += state.pendingRangerGuard ?  RG_STEP :  1; renderStepper(); };
  // slider: drag straight to any count (incl. all the way to max), updates the same state
  document.getElementById('stepSlider').oninput = (e) => { state.stepCount = +e.target.value; renderStepper(); };
  document.getElementById('stepConfirm').onclick = () => {
    const portal = state.selected;
    // RANGER GUARD: distribute the chosen rangers across eligible towers, then close/refresh.
    if (state.pendingRangerGuard) {
      if (portal) distributeRangerGuard(portal, state.stepCount, false);
      state.pendingRangerGuard = false;
      renderHUD();
      if (portal && portal.loose <= 0) closeSheet(); else if (portal) openSheet(portal);
      draw();
      return;
    }
    const task = state.pendingTask;
    if (!portal || !task) return;
    const n = state.stepCount;
    // Build tasks enter PLACEMENT mode instead of queuing immediately (§15):
    // the 2 elves are committed only once you tap a valid spot on the map.
    if (task.build && task.towerType) {
      enterPlacement(portal, task, n);   // n = number of towers to place
      return;
    }
    // Pay any per-elf resource stake up front (e.g. Black Market). Block if unaffordable;
    // remember the bill on the assignment so cancelling it refunds the stake.
    let refund = null;
    if (task.cost) {
      const bill = {};
      for (const k in task.cost) bill[k] = task.cost[k] * n;
      for (const k in bill) if ((state.resources[k] || 0) < bill[k]) {
        showBanner(`Need ${bill[k]} ${k} to send ${n} — not enough.`); return;
      }
      for (const k in bill) state.resources[k] -= bill[k];
      refund = bill;
    }
    portal.loose -= n;
    portal.assignments.push({ task, count: n, refund });
    if (!task.build) spawnLeavingWalker(portal, task, n);   // v0.9: elves walk off toward the task's edge
    state.pendingTask = null;
    renderHUD();
    // QoL: if that assignment emptied the loose pool, auto-close the menu (one less click —
    // the player almost always just sent everyone). Reopen the portal anytime to add more.
    if (portal.loose <= 0) closeSheet(); else openSheet(portal);
    draw();
  };

  /* =========================================================================
     TOWER PLACEMENT (§3/§15) — tap-to-place with a green/red validity preview.
     ====================================================================== */
  let towerSeq = 0;

  function enterPlacement(portal, task, total) {
    // Multi-tower placement: place `total` towers one at a time. Elves are deducted per tower as
    // it's placed (tracked in refundLoose); the ✕ cancels the WHOLE batch and refunds everything.
    state.placing = { portal, task, type: task.towerType, total: total || 1, placed: 0, placedIds: [], refundLoose: 0 };
    state.pendingTask = null;
    closeSheet();
    // start the ghost near the portal so it's visible immediately
    state.ghost = { x: portal.x, y: portal.y - 150, valid: false };
    validateGhost();
    placementBanner();
    document.getElementById('placeCancel').style.display = 'block';
    draw();
  }
  // The "Deploy <Tower> n/N" prompt shown while placing a batch.
  function placementBanner() {
    const pl = state.placing; if (!pl) return;
    const name = CONFIG.TOWERS[pl.type].name;
    const label = pl.total > 1 ? `Deploy ${name} ${pl.placed + 1}/${pl.total}` : `Tap a spot to build ${name}`;
    showBanner(`${label} · tap to place, ✕ to cancel.`);
  }

  function cancelPlacement() {
    const pl = state.placing;
    if (pl) {
      const portal = pl.portal;
      // Undo the whole batch: remove every tower placed this action, drop their build assignments,
      // and refund all elves consumed back to loose.
      if (pl.placedIds && pl.placedIds.length) {
        const ids = new Set(pl.placedIds);
        state.towers = state.towers.filter((t) => !ids.has(t.id));
        portal.assignments = portal.assignments.filter((a) => !ids.has(a.towerId));
        portal.loose = Math.min(portal.loose + (pl.refundLoose || 0), CONFIG.RULES.maxLoosePerPortal);
      }
    }
    const p = pl ? pl.portal : null;
    state.placing = null; state.ghost = null;
    document.getElementById('placeCancel').style.display = 'none';
    hideBanner();
    if (p) openSheet(p);
    draw();
  }

  /* RANGER GUARD (Ranger Lv1000 ult): a tower-selection mode. Arm it, then tap any tower to
     send up to CONFIG.GARRISON_MAX (25) Ranger elves from loose to guard it. This is a SEPARATE
     count from the tower's own-type guards (so a tower can hold 25 of its type + 25 rangers).
     Ranger guards fire at FLAG range (elf.ranger.range), not the tower's aura. */
  function armRangerGuard() {
    state.rangerGuarding = true;
    state.placing = null; state.ghost = null;
    closeSheet();
    showBanner(`Tap a tower to send Ranger Guards (up to ${CONFIG.RANGER_GUARD_CAP}). Tap the ✕ to cancel.`);
    document.getElementById('placeCancel').style.display = 'block';
    draw();
  }
  function cancelRangerGuard() {
    state.rangerGuarding = false;
    document.getElementById('placeCancel').style.display = 'none';
    hideBanner();
    const r = state.portals.find((p) => p.key === 'ranger');
    if (r) openSheet(r);
    draw();
  }
  function assignRangerGuard(t) {
    const MAX = CONFIG.RANGER_GUARD_CAP;                   // ranger-guard slots per tower (10)
    const r = state.portals.find((p) => p.key === 'ranger');
    const cur = t.rangerGuard || 0;
    if (cur >= MAX) { showBanner(`Tower already full (${MAX} Ranger Guards) — pick another.`); return; }  // stay armed
    const take = Math.min(MAX - cur, r.loose);             // send what's available
    if (take < 1) { showBanner('No loose Ranger elves to send.'); cancelRangerGuard(); return; }
    t.rangerGuard = cur + take;
    r.loose -= take;
    sendLooseToTower(r, take, t);   // v0.9: rangers walk (gate-routed) to the tower and vanish inside (they appear at night)
    state.rangerGuarding = false;
    document.getElementById('placeCancel').style.display = 'none';
    hideBanner();                                          // no "filled" confirmation — just do it
    renderHUD(); draw();
  }

  /* --- RANGER GUARD bulk-deploy (slider): pick a count of rangers (in tens + the loose
     remainder) and spread them across eligible towers, 10 per tower, all at once. --- */
  const RG_STEP = CONFIG.RANGER_GUARD_CAP;   // one tower's worth per step (10)
  function rangerGuardEligibleTowers() {
    return state.towers.filter((t) => !t.building && t.hp > 0 && (t.rangerGuard || 0) < CONFIG.RANGER_GUARD_CAP);
  }
  function rangerGuardCapacity() {           // total open guard slots across eligible towers
    const CAP = CONFIG.RANGER_GUARD_CAP;
    return rangerGuardEligibleTowers().reduce((s, t) => s + (CAP - (t.rangerGuard || 0)), 0);
  }
  function rangerGuardMax(portal) {          // can't deploy more than loose rangers or open slots
    return Math.min(portal.loose, rangerGuardCapacity());
  }
  function rangerGuardStops(max) {           // 27 → [10,20,27]; 8 → [8]; 30 → [10,20,30]
    const stops = [];
    for (let v = RG_STEP; v < max; v += RG_STEP) stops.push(v);
    if (max > 0) stops.push(max);
    return stops;
  }
  function snapRangerGuard(v, max) {         // round a raw value to the nearest valid stop
    const stops = rangerGuardStops(max);
    if (!stops.length) return 0;
    return stops.reduce((b, s) => (Math.abs(s - v) < Math.abs(b - v) ? s : b), stops[0]);
  }
  // Spread `count` rangers across eligible towers (fill each to CAP in order). dryRun = just measure.
  function distributeRangerGuard(portal, count, dryRun) {
    const CAP = CONFIG.RANGER_GUARD_CAP;
    const want = Math.min(count, portal.loose);
    let remaining = want, towersHit = 0;
    for (const t of rangerGuardEligibleTowers()) {
      if (remaining <= 0) break;
      const take = Math.min(CAP - (t.rangerGuard || 0), remaining);
      if (take > 0) { towersHit++; if (!dryRun) { t.rangerGuard = (t.rangerGuard || 0) + take; sendLooseToTower(portal, take, t); } remaining -= take; }
    }
    const placed = want - remaining;
    if (!dryRun) portal.loose -= placed;
    return { towersHit, placed };
  }
  function openRangerGuardStepper(portal) {
    state.pendingTask = null;
    state.pendingRangerGuard = true;
    const max = rangerGuardMax(portal);
    state.stepCount = snapRangerGuard(Math.min(RG_STEP, max), max);   // default to the first stop
    renderStepper();
  }

  // Placement rules (§3):
  //  - High/Soldier towers (Archer, Lightning, Cold-Storm): in the green BATTLEFIELD only,
  //    BESIDE the lanes — never on a lane road, never on the wall, and never in the tan BASE
  //    (where the portals are). (Aura overlap allowed.)
  //  - Dark teleport (In) towers: YELLOW surfaces ONLY — on a lane road, in the tan BASE
  //    (south of the gates), or inside a BROKEN-gate gap. Never on green grass or a standing wall.
  // Unified no-build / no-deploy / no-flag dead zones: the TOP band (y < noBuildTopY) and the
  // left/right SIDE margins (within noBuildSideX of either edge, battlefield only — north of the
  // wall). Towers/auras/enemies still function inside these; you just can't PLACE anything new.
  function inNoBuildZone(x, y) {
    const R = CONFIG.RULES, Z = CONFIG.ZONES;
    if (y < R.noBuildTopY) return true;
    if (y < Z.wall.y0 && (x < R.noBuildSideX || x > VW - R.noBuildSideX)) return true;
    return false;
  }

  function placementValid(x, y, type) {
    const def = CONFIG.TOWERS[type];
    const Z = CONFIG.ZONES;
    const freeform = !!def.ignoreRules;   // dark teleport towers
    const laneWidth = (i) => (CONFIG.LANES.widths && CONFIG.LANES.widths[i]) || CONFIG.LANES.width;

    // must be on the board with room for the footprint
    if (x < 70 || x > VW - 70) return false;
    if (y < 70 || y > VH - 80) return false;
    if (inNoBuildZone(x, y)) return false;   // top band + left/right edge dead zones

    if (!freeform) {
      // Archer/Cold/Lightning: battlefield (green) ONLY, beside the lanes — like the original
      // rule. The tan BASE (where the portals are) and the wall are OFF-LIMITS.
      if (y >= Z.wall.y0 - 36) return false;                 // at/below the wall = base too → no
      let blockedByLane = false;
      CONFIG.LANES.centersX.forEach((cx, i) => {
        if (Math.abs(x - cx) < laneWidth(i) / 2 + 20) blockedByLane = true;   // never on a lane road
      });
      if (blockedByLane) return false;
    } else {
      // Dark teleport IN tower: ONLY in the tan BASE (south of the gates, where the portals
      // live). No longer allowed north of the gates.
      if (y < Z.base.y0) return false;
    }

    // no tower (any kind) may sit on top of a (living) portal card
    for (const p of state.portals) {
      if (p.dead) continue;
      if (Math.hypot(x - p.x, y - p.y) < CONFIG.PORTAL.radius + 40) return false;
    }
    // Keep towers from overlapping — but measure the DIAMOND way. Towers are squares rotated
    // 45°, so use the L1 (|dx|+|dy|) distance, which matches that shape: it lets diagonally-
    // adjacent diamonds pack flush (edges meeting) while keeping the same vertical/horizontal
    // spacing, instead of a circle that reserves a wasteful diagonal gap. Threshold a touch
    // under a full diamond so they kiss like the player likes.
    const TS = (window.ELSpriteCfg && window.ELSpriteCfg.towerScale) || 1;
    const towerGap = Math.max(56, 34 * TS * Math.SQRT2 * 1.8);
    for (const t of state.towers) {
      if (Math.abs(x - t.x) + Math.abs(y - t.y) < towerGap) return false;
    }
    return true;
  }

  function validateGhost() {
    if (!state.ghost || !state.placing) return;
    state.ghost.valid = placementValid(state.ghost.x, state.ghost.y, state.placing.type);
  }

  // A legion's permanent Market-Caravan buffs (zero object if none / unknown legion).
  const ZERO_MKT = { dmg: 0, hp: 0, spd: 0 };
  function mkt(legionKey) {
    const p = state.portals.find((q) => q.key === legionKey);
    return p && p.market ? p.market : ZERO_MKT;
  }
  // Shrine blessings: a legion's accumulated +% for each stat (0 if none). Apply to that
  // legion's ELVES (loose or assigned) AND its TOWERS — folded into the same mults as Market.
  function blessing(legionKey)    { const p = state.portals.find((q) => q.key === legionKey); return p ? (p.blessingSpd || 0) : 0; }
  function blessingHp(legionKey)  { const p = state.portals.find((q) => q.key === legionKey); return p ? (p.blessingHp  || 0) : 0; }
  function blessingDmg(legionKey) { const p = state.portals.find((q) => q.key === legionKey); return p ? (p.blessingDmg || 0) : 0; }
  // The Shrine appears only once every (living) legion is at the milestone level.
  function shrineUnlocked() {
    return state.portals.every((p) => p.dead || p.legionLevel >= CONFIG.RULES.levelMilestone);
  }
  // Shrine blessings are ONE shared pool across all legions. `shrineUsesLeft` = how many of the
  // SHRINE.totalUses remain (dead legions have shrineUses 0, so their uses are back in the pool).
  function shrineUsesLeft() {
    let used = 0; for (const p of state.portals) used += (p.shrineUses || 0);
    return (CONFIG.SHRINE.totalUses || 0) - used;
  }
  // A fallen legion loses ALL its shrine blessings (its existing towers debuff to baseline) and
  // returns its uses to the shared pool. Called the instant a portal is destroyed.
  function clearShrine(p) {
    if (!p.shrineUses && !p.blessingSpd) return;
    p.shrineUses = 0;
    p.blessingHp = p.blessingDmg = p.blessingSpd = 0;
    refreshLegionHP(p.key);   // standing towers lose the +HP (ratio preserved)
  }
  // TIME BLESSING — v0.8: unlocks as soon as the SHRINE does (every LIVING legion at the milestone
  // level, 300+). The toggle then trades 2× tower elf-cost for INSTANT builds (no dawn wait).
  function timeBlessingUnlocked() {
    return shrineUnlocked();
  }
  // ONE-USE (v0.8): the day you first switch it ON is the LAST day it works. From the next day on
  // it's spent — the button is removed and the effect can't be re-enabled. timeGiftDay records that day.
  function timeBlessingConsumed() { return state.timeGiftDay != null && state.day > state.timeGiftDay; }
  function timeBlessingActive() { return timeBlessingUnlocked() && !timeBlessingConsumed() && !!state.timeBlessing; }

  // MASTER ELF TACTICIAN PATH — unlocks once every LIVING legion is BOTH maxed (legionLevel ≥
  // maxLegionLevel) AND at the max portal level, and no path has been chosen yet (chosen → button gone).
  function tacticianUnlocked() {
    if (state.tacticianPath) return false;
    const maxP = CONFIG.PORTAL.maxPortalLevel || (CONFIG.PORTAL.elvesPerLevel.length - 1);
    return state.portals.every((p) => p.dead || (p.legionLevel >= CONFIG.RULES.maxLegionLevel && p.portalLevel >= maxP));
  }
  // A portal activation's elf yield. Once a Tactician path is chosen it overrides the portal-level table.
  function activationYield(p) {
    return state.tacticianPath ? CONFIG.TACTICIAN[state.tacticianPath].activation : CONFIG.PORTAL.elvesPerLevel[p.portalLevel];
  }
  // The effective shared tower-point budget (Advance Path adds to it).
  function towerPointsTotal() {
    return CONFIG.RULES.towerPointsTotal + (state.tacticianPath === 'advance' ? CONFIG.TACTICIAN.advance.towerPoints : 0);
  }

  // The +25% dmg&HP MILESTONE bonus, earned by hitting RULES.levelMilestone (300) TASK levels.
  // Keyed off the portal's TASK level (p.legionLevel, capped at 300) — NOT the effective level —
  // so it never drops when a tower or rangers are lost.
  function legionMilestone(legionKey) {
    const p = state.portals.find((q) => q.key === legionKey);
    return p && p.legionLevel >= CONFIG.RULES.levelMilestone ? C.maxLevelBonus : 0;
  }
  // A legion's LEVEL-1000 ULTIMATE — active once its TASK level reaches the cap (maxLegionLevel).
  // Keyed off p.legionLevel (levels from tasks), NOT the effective level.
  function legionUltimate(legionKey) {
    const p = state.portals.find((q) => q.key === legionKey);
    return !!p && p.legionLevel >= CONFIG.RULES.maxLegionLevel;
  }
  // Legion stat multipliers — ONE source of truth so elves AND towers scale identically:
  //   per-level scaling (callers pass the EFFECTIVE level = task + tower + ranger bonuses) ×
  //   Market buff, plus the flat task-level milestone (dmg AND HP).
  function legionHpMult(level, legionKey)  { return (1 + C.levelHpPerLevel  * level + legionMilestone(legionKey)) * (1 + mkt(legionKey).hp  + blessingHp(legionKey)); }
  function legionDmgMult(level, legionKey) { return (1 + C.levelDmgPerLevel * level + legionMilestone(legionKey)) * (1 + mkt(legionKey).dmg + blessingDmg(legionKey)); }

  // PER-UNIT stats for the stats panel — intrinsic to ONE unit of that type, with the legion's
  // level + Market bonuses baked in, independent of how many are on the field.
  // Single-elf DPS = dmg × legion/market dmg mult × Market attack-speed buff ÷ attack interval.
  function elfDPS(p) {
    const st = C.elf[p.key]; if (!st) return 0;
    return st.dmg * legionDmgMult(effectiveLevel(p), p.key) * (1 + mkt(p.key).spd + blessing(p.key)) / st.rate;
  }
  // Single-elf MAX HP with the legion's level + Market HP bonuses baked in.
  function elfHP(p) {
    const st = C.elf[p.key]; if (!st) return 0;
    return st.hp * legionHpMult(effectiveLevel(p), p.key);
  }
  // The legion's tower TYPES, each with one tower's HP and DPS (NO garrison bonus). [] if none.
  // DPS is single-target; a non-attacking tower (Dark teleport) reports dps 0.
  function legionTowerStats(p) {
    const out = [];
    for (const type in CONFIG.TOWERS) {
      const T = CONFIG.TOWERS[type];
      if (T.legion !== p.key) continue;
      const hp = T.maxHP * legionHpMult(effectiveLevel(p), p.key);
      const atk = C.towerAtk[type];
      const dps = (atk && atk.mode !== 'none')
        ? atk.dmg * legionDmgMult(effectiveLevel(p), p.key) * (1 + mkt(p.key).spd + blessing(p.key)) / atk.rate : 0;
      out.push({ name: T.name, hp, dps });
    }
    return out;
  }

  // A tower's live AoE radius = config aura × Market AoE buff × garrison bonus (+1% per
  // garrisoned elf). Used for the drawn ring, attack range, assigned-elf leash, and the
  // archer-heal radius (all move together).
  // AoE/range now comes ONLY from garrison (+garrisonPctPer per garrisoned elf) — the Market
  // AoE buff was removed, so tower range no longer scales with anything else.
  function towerAura(t) {
    let r = CONFIG.TOWERS[t.type].aura * (1 + C.garrisonPctPer * (t.garrison || 0));
    // HIGH ULT (Lv1000): +25% range & AoE on Lightning and Cold-Storm towers.
    if ((t.type === 'lightning' || t.type === 'cold') && legionUltimate('high')) r *= 1.25;
    return r;
  }

  // A tower's max HP = base HP × legion-level scaling × Market HP buff.
  // baseMaxHP is the unscaled config value; we recompute maxHP from the live legion level.
  function towerScaledMaxHP(tower) {
    const p = state.portals.find((q) => q.key === tower.legionKey);
    const lvl = p ? effectiveLevel(p) : 0;
    return (tower.baseMaxHP || CONFIG.TOWERS[tower.type].maxHP) * legionHpMult(lvl, tower.legionKey);
  }

  // Portal nexus max HP = its base (6000) × the legion's Market HP buff (portals don't take
  // level scaling; the buff is the only thing that grows them). Keeps the current HP ratio.
  function refreshPortalHP(p) {
    const ratio = p.maxHP ? p.hp / p.maxHP : 1;
    p.maxHP = (p.baseMaxHP || CONFIG.PORTAL.maxHP) * (1 + mkt(p.key).hp);
    p.hp = ratio * p.maxHP;
  }
  // Re-apply a legion's Market HP buff to its Portal nexus + all its standing towers at once
  // (called the instant an HP/Radiant buff is purchased, so the boost shows immediately).
  function refreshLegionHP(legionKey) {
    const p = state.portals.find((q) => q.key === legionKey);
    if (p) refreshPortalHP(p);
    for (const t of state.towers) if (t.legionKey === legionKey && !t.building) refreshTowerHP(t);
  }
  // Refresh a tower's maxHP for the current legion level, keeping its damage ratio (so a
  // full tower stays full, a half-dead one stays half). Called at build + each night start.
  function refreshTowerHP(tower) {
    const ratio = tower.maxHP ? tower.hp / tower.maxHP : 1;
    tower.maxHP = towerScaledMaxHP(tower);
    tower.hp = ratio * tower.maxHP;
  }

  // Per-tower ASSIGNED-GUARD cap (soldier 40 / high 25 / dark 20). Garrison (inside) still uses
  // GARRISON_MAX; the Ranger Lv1000 "Ranger Guard" count uses RANGER_GUARD_CAP.
  function guardCap(tower) {
    const base = (CONFIG.GUARD_CAP && CONFIG.GUARD_CAP[tower.legionKey]) || CONFIG.GARRISON_MAX;
    return base + (state.tacticianPath === 'fortify' ? CONFIG.TACTICIAN.fortify.guardBonus : 0);   // Fortify Path: +5 guard slots/tower (not Ranger Guard — that uses RANGER_GUARD_CAP)
  }

  // GUARD DAMAGE BONUS: +1% damage per ASSIGNED guard on a tower (tower.assigned is locked for the
  // night, so this is effectively a night-start snapshot). Applies to the tower's attack, its guard
  // elves' attacks, and (Dark) the IN/OUT explosion. Naturally capped by the guard cap → dark +20%,
  // high +25%, soldier +40%. RANGER is excluded (rangers already get cumulative strength-in-numbers).
  function guardDmgBonus(t) { return (t && t.legionKey !== 'ranger') ? 0.01 * (t.assigned || 0) : 0; }

  // ── TOWER POINTS — a single SHARED budget across all legions (replaces the old per-type caps).
  //    Each buildable tower costs `points`: High cold/lightning = 3, Dark teleport-in = 2,
  //    Soldier archer = 1.5. A destroyed tower frees its points back (only alive/building towers
  //    count), so losing a portal mid-fight doesn't permanently chop your build ceiling — the
  //    points free up to rebuild with whoever's left. Total budget = RULES.towerPointsTotal (150).
  function towerPoints(type) { return (CONFIG.TOWERS[type] && CONFIG.TOWERS[type].points) || 0; }
  function towerPointsUsed() { let s = 0; for (const t of state.towers) if (t.building || t.hp > 0) s += towerPoints(t.type); return s; }
  function legionTowerPoints(key) { let s = 0; for (const t of state.towers) if ((t.building || t.hp > 0) && t.legionKey === key) s += towerPoints(t.type); return s; }
  function towerPointsLeft() { return towerPointsTotal() - towerPointsUsed(); }
  // Can we still fit `n` more towers of this type inside the shared budget?
  function canBuildTowers(type, n) { return towerPoints(type) * n <= towerPointsLeft() + 1e-6; }
  // Tidy points display: whole numbers plain, halves with one decimal (e.g. 1.5, 6, 7.5).
  function fmtPts(n) { return Number.isInteger(n) ? String(n) : n.toFixed(1); }

  // GATES inherit the RANGER legion's TASK-level scaling (NOT its number-of-rangers boon): each
  // ranger legion level adds +levelDmgPerLevel damage and +levelHpPerLevel HP to every gate — the
  // same per-level rate as the elves' level scaling. (Brandon's call.)
  function rangerTaskLevel() { const p = state.portals.find((q) => q.key === 'ranger'); return p ? p.legionLevel : 0; }
  function gateDmgMult() { return 1 + C.levelDmgPerLevel * rangerTaskLevel(); }
  function gateHpMult()  { return 1 + C.levelHpPerLevel  * rangerTaskLevel(); }
  // Unscaled config HP for gate i (center gate is tougher) — recomputed from config so it's
  // save-safe (we never persist a "base", just the live hp/maxHP).
  function gateBaseMaxHP(i) {
    const isCenter = i === Math.floor(CONFIG.LANES.centersX.length / 2);
    return CONFIG.GATE.maxHP * (isCenter ? (CONFIG.GATE.centerHpMult || 1) : 1);
  }
  function refreshGatesHP() {
    state.gates.forEach((g, i) => {
      const ratio = g.maxHP ? g.hp / g.maxHP : 1;       // keep the damage ratio across rescales
      g.maxHP = gateBaseMaxHP(i) * gateHpMult();
      g.hp = ratio * g.maxHP;
    });
  }

  // How many towers of a given TYPE currently exist (under construction OR standing).
  function towerCountOfType(type) {
    return state.towers.filter((t) => t.type === type && (t.building || t.hp > 0)).length;
  }
  // "At cap" now means the shared TOWER-POINTS budget can't fit one more of this type.
  function towerTypeAtCap(type) {
    return !canBuildTowers(type, 1);
  }

  function confirmPlacement(x, y) {
    const { portal, task, type } = state.placing;
    // Hard safety net: never exceed the shared tower-points budget even if a tap slipped through.
    if (towerTypeAtCap(type)) {
      showBanner(`Not enough tower points for another ${CONFIG.TOWERS[type].name} (${towerPointsTotal()} max).`);
      return;
    }
    const T = CONFIG.TOWERS[type];
    // TIME BLESSING on → 2× elf cost, but the tower is built INSTANTLY (no dawn wait).
    const instant = timeBlessingActive();
    const cost = instant ? task.min * 2 : task.min;
    if (portal.loose < cost) { showBanner(`Need ${cost} elves to build${instant ? ' (Time Blessing 2×)' : ''}.`); return; }
    const baseMaxHP = T.maxHP;
    const maxHP = baseMaxHP * legionHpMult(effectiveLevel(portal), portal.key);
    const tower = {
      id: ++towerSeq, type, legionKey: portal.key, x, y,
      baseMaxHP, hp: maxHP, maxHP,
      garrison: 0,                       // INSIDE the tower (permanent), buffs its attack
      assigned: 0,                       // AROUND the tower in the AoE (recallable aggro squad)
      rangerGuard: 0,                    // Ranger Lv1000 ult: rangers guarding (separate count)
      building: !instant,
      doneDay: state.day + (task.days - 1),   // completes at that dawn (§14)
    };
    state.towers.push(tower);
    portal.loose -= cost;
    sendLooseToTower(portal, cost, tower);   // v0.9: the build crew walks (gate-routed) to the tower and vanishes inside
    const pl = state.placing;
    pl.placedIds.push(tower.id); pl.refundLoose += cost; pl.placed++;   // track for batch cancel/refund
    if (instant) {
      // Finish NOW — no away-assignment, no dawn resolution. Crew garrisons (High/Soldier) or is
      // sacrificed (Dark). Build level grant applies immediately (a no-op at the lv1000 cap anyway).
      if (!task.lives) tower.garrison = Math.min(cost, CONFIG.GARRISON_MAX);
      if (task.levelAmt) portal.legionLevel = Math.min(portal.legionLevel + task.levelAmt, CONFIG.RULES.maxLegionLevel);
    } else {
      // Normal: commit the builder elves as an assignment that resolves at dawn.
      portal.assignments.push({ task, count: cost, towerId: tower.id });
    }
    // More towers in this batch? Keep placing. Otherwise finish the action.
    if (pl.placed < pl.total && (portal.loose >= cost) && !towerTypeAtCap(type)) {
      state.ghost = { x, y, valid: false }; validateGhost();
      placementBanner();
      draw();
    } else {
      state.placing = null; state.ghost = null;
      document.getElementById('placeCancel').style.display = 'none';
      hideBanner();
      openSheet(portal);
      draw();
    }
  }

  /* Bottom notification toast — closable, reused for placement hints + messages. */
  function showBanner(msg) {
    document.getElementById('bannerText').textContent = msg;
    document.getElementById('banner').classList.add('show');
  }
  function hideBanner() { document.getElementById('banner').classList.remove('show'); }
  document.getElementById('bannerClose').onclick = hideBanner;
  document.getElementById('placeCancel').onclick = () => { if (state.rangerGuarding) cancelRangerGuard(); else cancelPlacement(); };

  function closeSheet() {
    state.selected = null;
    state.selectedTower = null;          // drop the AoE-ring highlight
    document.getElementById('sheet').classList.remove('open');
    draw();
  }

  // Open the bottom sheet with an optional THEME ('market' | 'shrine' | none). Clears any prior
  // theme first so the brown/stone backgrounds never leak onto the portal/tower/etc. sheets.
  function themeSheet(theme) {
    const s = document.getElementById('sheet');
    s.classList.remove('sheet-market', 'sheet-shrine');
    if (theme) s.classList.add('sheet-' + theme);
    s.classList.add('open');
  }

  /* Gate tap-panel: HP + a repair-to-full button (mirrors tower repair). Gates auto-fire
     in combat and are the early-game defense; repaired with metal (CONFIG.GATE.repairRes),
     daytime only. Reuses the same bottom sheet DOM. */
  function openGateSheet(gate) {
    const G = CONFIG.GATE, laneIdx = state.gates.indexOf(gate) + 1;
    state.selected = null; state.pendingTask = null; state.selectedTower = null;

    document.getElementById('sheetAccent').style.background = '#caa64a';
    document.getElementById('sheetTitle').textContent = `LANE ${laneIdx} GATE`;
    document.getElementById('sheetStats').innerHTML =
      `<span>❤ ${Math.round(gate.hp).toLocaleString()} / ${gate.maxHP.toLocaleString()}</span>` +
      `<span>⚔ ${G.atk.dmg} dmg</span><span>auto-fire</span>`;

    const acts = document.getElementById('sheetActions');
    acts.innerHTML = '';

    const res = G.repairRes;
    const dmg = gate.maxHP - gate.hp;
    const cost = Math.ceil(dmg / G.repairPerResource);
    const canAfford = state.resources[res] >= cost;
    acts.appendChild(mkBtn(
      'Repair',
      dmg <= 0 ? 'Full HP'
        : state.phase !== 'day' ? 'Daytime only'
        : `restore ${Math.round(dmg).toLocaleString()} HP · ${cost} ${res}${canAfford ? '' : ' (not enough)'}`,
      { primary: true, disabled: state.phase !== 'day' || dmg <= 0 || !canAfford,
        onClick: () => {
          const d = gate.maxHP - gate.hp;
          const c = Math.ceil(d / G.repairPerResource);
          if (state.phase !== 'day' || d <= 0 || state.resources[res] < c) return;
          state.resources[res] -= c;
          gate.hp = gate.maxHP;
          openGateSheet(gate); renderHUD(); draw();
        } }
    ));

    document.getElementById('stepper').classList.remove('open');
    document.getElementById('sheetAssigned').innerHTML = '';
    document.getElementById('sheetNote').textContent =
      `This gate auto-fires at the nearest enemy in combat. Repair it with ${res} (daytime only).`;
    themeSheet();
  }

  /* MARKET CARAVAN tap-panel — spend KILLS on a single global 1→8 bonus track. Reuses the
     bottom sheet DOM. Shows the current bonus + its kill cost; one "Give [legion]" button per
     legion applies that bonus to the chosen legion, then the track advances to the next
     (pricier) bonus. Bonuses fold into the legion's market accumulators (dmg/hp/spd → elves
     AND towers, additive with Shrine). No AoE buff anymore. */
  function openMarketSheet() {
    state.selected = null; state.pendingTask = null; state.selectedTower = null; state.pendingRangerGuard = false;
    document.getElementById('sheetAssigned').innerHTML = '';        // no leftover portal task chips
    document.getElementById('stepper').classList.remove('open');    // no leftover elf-count stepper
    const M = CONFIG.MARKET, lvl = state.marketLevel, done = lvl >= M.bonuses.length;
    const bonus = done ? null : M.bonuses[lvl];
    document.getElementById('sheetAccent').style.background = '#e8c84a';
    document.getElementById('sheetTitle').textContent = 'MARKET CARAVAN';
    document.getElementById('sheetStats').innerHTML =
      `<span>💀 ${state.kills.toLocaleString()} kills</span>` +
      (done ? `<span>All bonuses claimed</span>`
            : `<span>Bonus ${lvl + 1}/${M.bonuses.length}: ${bonus.label}</span><span>${bonus.cost.toLocaleString()} kills</span>`);

    const acts = document.getElementById('sheetActions');
    acts.innerHTML = '';
    if (done) {
      acts.appendChild(mkBtn('All bonuses claimed', `${M.bonuses.length}/${M.bonuses.length} spent`, { disabled: true }));
    } else {
      const afford = state.kills >= bonus.cost;
      for (const key of ['soldier', 'ranger', 'dark', 'high']) {
        const L = CONFIG.LEGIONS[key];
        acts.appendChild(mkBtn(
          `Give ${L.name}`,
          afford ? `${bonus.label}` : `Need ${bonus.cost.toLocaleString()} kills`,
          { disabled: state.phase !== 'day' || !afford, onClick: () => buyMarketBonus(key) }
        ));
      }
    }
    document.getElementById('sheetNote').textContent = done
      ? 'Every market bonus has been claimed — kills have no further use here.'
      : `Spend KILLS (earned slaying enemies) to grant the current bonus to ONE legion; the track then advances to the next, pricier bonus. ${M.bonuses.length} bonuses total — spread them across your legions however you like.`;
    themeSheet('market');
  }

  // Spend kills to grant the current GLOBAL bonus to `key`'s legion, then advance the track.
  function buyMarketBonus(key) {
    const M = CONFIG.MARKET, L = CONFIG.LEGIONS[key], lvl = state.marketLevel;
    if (state.phase !== 'day' || lvl >= M.bonuses.length) return;
    const bonus = M.bonuses[lvl];
    if (state.kills < bonus.cost) return;                    // can't afford
    state.kills -= bonus.cost;
    const p = state.portals.find((q) => q.key === key), m = p.market;
    if (bonus.buffs) for (const k in bonus.buffs) m[k] = (m[k] || 0) + bonus.buffs[k];   // dmg/hp/spd %
    if (bonus.portalLevel) {                                                              // free PORTAL level(s)
      // Respect the late-level gate: portal lv 9/10 still require legion lv 1000.
      const hardCap = CONFIG.PORTAL.maxPortalLevel || (CONFIG.PORTAL.elvesPerLevel.length - 1);   // v0.8: L9/L10 disabled
      const maxPortal = Math.min(hardCap, (p.legionLevel >= CONFIG.RULES.maxLegionLevel)
        ? CONFIG.PORTAL.elvesPerLevel.length - 1
        : (CONFIG.PORTAL.lateLevelReq || CONFIG.PORTAL.elvesPerLevel.length) - 1);
      p.portalLevel = Math.min(p.portalLevel + bonus.portalLevel, maxPortal);
    }
    state.marketLevel++;
    if (bonus.buffs && 'hp' in bonus.buffs) refreshLegionHP(key);   // HP bonus grows portal + towers now
    showBanner(`${L.name}: ${bonus.label}  (market bonus ${state.marketLevel}/${M.bonuses.length})`);
    renderHUD(); openMarketSheet(); draw();
  }

  /* THE SHRINE tap-panel — one "[Legion] Elf Blessing" button per legion. Reuses the bottom
     sheet DOM. Each blessing: infinite buys, costs SHRINE.cost of the legion's resource, and
     adds +SHRINE.spdPer ELF attack speed (that legion's elves only). */
  function openShrineSheet() {
    if (!shrineUnlocked()) return;
    state.selected = null; state.pendingTask = null; state.selectedTower = null; state.pendingRangerGuard = false;
    document.getElementById('sheetAssigned').innerHTML = '';        // no leftover portal task chips
    document.getElementById('stepper').classList.remove('open');    // no leftover elf-count stepper
    const SH = CONFIG.SHRINE, pctPer = +(SH.per * 100).toFixed(2);   // 0.0025 → 0.25 (not rounded to 0)
    const left = shrineUsesLeft();
    document.getElementById('sheetAccent').style.background = '#a0e6ff';
    document.getElementById('sheetTitle').textContent = 'THE SHRINE';
    document.getElementById('sheetStats').innerHTML =
      `<span>✨ HP · Damage · Atk speed</span><span>Shrine Uses: ${left}</span><span>Elves AND towers</span>`;
    const acts = document.getElementById('sheetActions');
    acts.innerHTML = '';
    for (const key of ['soldier', 'ranger', 'dark', 'high']) {
      const p = state.portals.find((q) => q.key === key);
      if (p.dead) continue;                                   // fallen legion: no button (uses already returned)
      const L = CONFIG.LEGIONS[key], res = L.resource;
      const have = +(blessing(key) * 100).toFixed(2), afford = (state.resources[res] || 0) >= SH.cost;
      acts.appendChild(mkBtn(
        `${L.name} Blessing`,
        left < 1 ? 'No shrine uses left'
          : `${SH.cost.toLocaleString()} ${res} · +${pctPer}% HP/dmg/spd (now +${have}%)`,
        { disabled: state.phase !== 'day' || !afford || left < 1, onClick: () => buyBlessing(key) }
      ));
    }
    document.getElementById('sheetNote').textContent =
      `Each blessing costs ${SH.cost.toLocaleString()} of that legion's resource and permanently adds +${pctPer}% HP, +${pctPer}% damage AND +${pctPer}% attack speed to that legion's ELVES (loose or assigned) AND its TOWERS. All legions share ${SH.totalUses} shrine uses; a legion whose Portal Tower falls returns its uses (and loses its blessings) to the pool.`;
    themeSheet('shrine');
  }

  function buyBlessing(key) {
    if (!shrineUnlocked() || state.phase !== 'day') return;
    const SH = CONFIG.SHRINE, L = CONFIG.LEGIONS[key], res = L.resource;
    const p = state.portals.find((q) => q.key === key);
    if (p.dead) return;                                       // a fallen legion can't be blessed
    if (shrineUsesLeft() < 1) { showBanner(`All ${SH.totalUses} shrine uses are spent.`); return; }
    if ((state.resources[res] || 0) < SH.cost) return;        // can't afford
    state.resources[res] -= SH.cost;
    p.shrineUses  = (p.shrineUses  || 0) + 1;                 // spend one from the shared pool
    p.blessingHp  = (p.blessingHp  || 0) + SH.per;            // +0.5% HP
    p.blessingDmg = (p.blessingDmg || 0) + SH.per;            // +0.5% damage
    p.blessingSpd = (p.blessingSpd || 0) + SH.per;            // +0.5% attack speed
    refreshLegionHP(key);                                     // HP grew → rescale portal + standing towers
    showBanner(`${L.name}: Blessing +${+(SH.per * 100).toFixed(2)}% (now +${+(p.blessingSpd * 100).toFixed(2)}% each) · ${shrineUsesLeft()} uses left`);
    renderHUD(); openShrineSheet(); draw();
  }

  /* LEGION STATS panel — the ⚔ button (bottom-left, day only). Four cards (one per legion)
     showing the legion-level Dmg/HP bonus (current / +125% max) and the Market Caravan buffs.
     All buffs apply to BOTH elves and towers, so we don't split those out. */
  function openStatsSheet() {
    if (state.phase !== 'day' || state.combat) return;
    state.selected = null; state.pendingTask = null; state.selectedTower = null;
    const milestone = CONFIG.RULES.levelMilestone, pct = (n) => Math.round(n * 100);

    document.getElementById('sheetAccent').style.background = '#cdd2da';
    document.getElementById('sheetTitle').textContent = 'LEGION STATS';
    document.getElementById('sheetStats').innerHTML = '';
    document.getElementById('sheetAssigned').innerHTML = '';
    document.getElementById('stepper').classList.remove('open');

    // Lv1000 "special" blurbs, shown once that legion's ult is unlocked.
    const SPECIAL = { high: '+25% towers aoe', soldier: '2x Archer regen', ranger: 'Can guard towers', dark: 'Out cost: loose 1st' };
    const T_ORDER = ['lightning', 'cold', 'archer', 'in'];   // tower display order
    const acts = document.getElementById('sheetActions');
    acts.innerHTML = '';
    for (const key of ['high', 'soldier', 'ranger', 'dark']) {   // 2×2: High|Soldier / Ranger|Dark
      const L = CONFIG.LEGIONS[key], p = state.portals.find((q) => q.key === key), m = p.market;
      const effLvl = effectiveLevel(p);                     // full scaling (task + boons) for DPS/HP numbers
      const fmt = (v) => Math.round(v).toLocaleString();
      const name = L.name.replace('ELF', 'ELVES');

      // Lvl line = TASK levels only (no boons / market / milestone).
      const taskDmgP = pct(C.levelDmgPerLevel * p.legionLevel);
      const taskHpP  = pct(C.levelHpPerLevel  * p.legionLevel);
      // Boon line = the effective-level bonus: from placed towers (High/Soldier/Dark) or from
      // rangers in the field (Ranger). dmg & hp per-level are equal, so one % covers both.
      const boonP = pct(C.levelDmgPerLevel * (towerLevelBonus(p) + rangerLooseBonus(p)));
      const boonLabel = key === 'ranger' ? 'Ranger Boon' : 'Tower Boon';

      // Tower hp/dps lines. Teleport In has no attack → show its Lv1000 explosion DAMAGE instead.
      let towerLines = '';
      for (const type of T_ORDER) {
        const Tt = CONFIG.TOWERS[type];
        if (!Tt || Tt.legion !== key) continue;
        const thp = Tt.maxHP * legionHpMult(effLvl, key);
        let dLabel = 'dps', dVal;
        if (type === 'in') {
          dLabel = 'blast';   // OUT-death explosion (stock from level 0)
          dVal = (C.outExplodeBase || 100) * legionDmgMult(effLvl, 'dark');
        } else {
          const atk = C.towerAtk[type];
          dVal = (atk && atk.mode !== 'none') ? atk.dmg * legionDmgMult(effLvl, key) * (1 + m.spd + blessing(key)) / atk.rate : 0;
        }
        towerLines += `<div class="sc-row">${Tt.name} hp: <b>${fmt(thp)}</b></div>` +
                      `<div class="sc-row">${Tt.name} ${dLabel}: <b>${fmt(dVal)}</b></div>`;
      }

      const boonTxt = p.legionLevel >= milestone ? '+25% Dmg+HP' : 'None';      // Legion Boon (Lv300)
      const specialTxt = legionUltimate(key) ? SPECIAL[key] : 'None';            // Legion Special (Lv1000)
      const mDmg = pct(m.dmg + blessingDmg(key)), mHp = pct(m.hp + blessingHp(key)), mSpd = pct(m.spd + blessing(key));

      const card = document.createElement('div');
      card.className = 'statcard';
      card.style.borderColor = L.accent;
      card.innerHTML =
        `<div class="sc-title" style="color:${L.accent}">${name}</div>` +
        `<div class="sc-row">Elf dps: <b>${fmt(elfDPS(p))}</b></div>` +
        `<div class="sc-row">Elf hp: <b>${fmt(elfHP(p))}</b></div>` +
        `<div class="sc-row">Lvl ${p.legionLevel} Dmg/HP: <b>+${taskDmgP}%/+${taskHpP}%</b></div>` +
        (key === 'ranger' ? `<div class="sc-row">Gate Dmg/HP: <b>+${taskDmgP}%/+${taskHpP}%</b></div>` : '') +
        `<div class="sc-row">${boonLabel} Dmg/HP: <b>+${boonP}%</b></div>` +
        towerLines +
        `<div class="sc-sub">Market + Shrine buffs</div>` +
        `<div class="sc-row">Dmg +<b>${mDmg}%</b> · HP +<b>${mHp}%</b> · Spd +<b>${mSpd}%</b></div>` +
        `<div class="sc-row">Legion Boon: <b>${boonTxt}</b></div>` +
        `<div class="sc-row">Legion Special: <b>${specialTxt}</b></div>` +
        `<div class="sc-row">Tower Points Used: <b>${fmtPts(legionTowerPoints(key))}/${towerPointsTotal()}</b></div>`;
      acts.appendChild(card);
    }
    document.getElementById('sheetNote').innerHTML =
      `<b>All stats are per-unit.</b> Increase each Legion Lvl by assigning tasks to your elves; ` +
      `each level grants +${C.levelDmgPerLevel * 100}% Dmg+HP to that legion's elves and towers ` +
      `(Ranger levels also add +${C.levelHpPerLevel * 100}% Dmg/HP to the GATES). ` +
      `Unlock Legion Boons at Lvl ${milestone} and Legion Specials at Lvl ${CONFIG.RULES.maxLegionLevel} (MAX); ` +
      `the Shrine unlocks when all Legions reach Level ${milestone}.`;
    themeSheet();
  }
  document.getElementById('statsBtn').onclick = () => { if (state.phase === 'day' && !state.combat) openStatsSheet(); };

  /* REPAIR ALL (🔧 button, day only). Restores every built tower + every STANDING gate to full
     HP in one click, paying each building's own repair cost (tower → its legion resource at
     REPAIR.hpPerResource; gate → GATE.repairRes at GATE.repairPerResource). All-or-nothing:
     if any resource is short, nothing repairs and an error pops. */
  function repairNeeded() {
    for (const t of state.towers) if (!t.building && t.hp > 0 && t.hp < t.maxHP) return true;
    for (const g of state.gates) if (g.hp > 0 && g.hp < g.maxHP) return true;
    return false;
  }
  function repairAllCost() {
    const cost = {};   // resource → total amount needed
    for (const t of state.towers) {
      if (t.building || t.hp <= 0 || t.hp >= t.maxHP) continue;
      const res = CONFIG.LEGIONS[t.legionKey].resource;
      cost[res] = (cost[res] || 0) + Math.ceil((t.maxHP - t.hp) / CONFIG.REPAIR.hpPerResource);
    }
    for (const g of state.gates) {
      if (g.hp <= 0 || g.hp >= g.maxHP) continue;
      const res = CONFIG.GATE.repairRes;
      cost[res] = (cost[res] || 0) + Math.ceil((g.maxHP - g.hp) / CONFIG.GATE.repairPerResource);
    }
    return cost;
  }
  function repairAll() {
    if (state.phase !== 'day' || state.combat) return;
    const cost = repairAllCost();
    for (const res in cost) if ((state.resources[res] || 0) < cost[res]) { showBanner('Not enough resources to repair all'); return; }
    for (const res in cost) state.resources[res] -= cost[res];
    for (const t of state.towers) if (!t.building && t.hp > 0) t.hp = t.maxHP;
    for (const g of state.gates) if (g.hp > 0) g.hp = g.maxHP;
    renderHUD(); draw();
  }
  document.getElementById('repairAllBtn').onclick = repairAll;

  /* Tower tap-panel (§15): garrison count, +2/day garrison climb, HP, repair stub.
     Reuses the same bottom sheet DOM as the portal sheet. */
  function openTowerSheet(tower) {
    const def = CONFIG.TOWERS[tower.type];
    const L = CONFIG.LEGIONS[tower.legionKey];
    const portal = state.portals.find((p) => p.key === tower.legionKey);
    state.selected = null;                  // not a portal selection
    state.selectedTower = tower;             // highlight this tower's AoE ring while its menu is up
    state.pendingTask = null;

    const isDark = !!def.ignoreRules;          // Dark teleport In-tower = assign-only
    const MAX = CONFIG.GARRISON_MAX;           // garrison (inside) cap
    const GMAX = guardCap(tower);              // assigned-guard (around it) cap — per legion

    document.getElementById('sheetAccent').style.background = def.glyphColor;
    document.getElementById('sheetTitle').textContent = `${def.name.toUpperCase()} TOWER`;
    // The last stats chip used to just echo the legion name (SOLDIER ELF / HIGH ELF…).
    // For the perk towers it now shows what the tower actually DOES, so the bottom
    // note can go away entirely. Dark/generic still falls back to the legion name.
    const effectChip = {
      archer:    'Heals all elves in its aoe +2% HP/second',
      cold:      'Hits from Tower & High elves assigned will occasionally freeze enemies.',
      lightning: 'Hits from Tower & High elves assigned will occasionally crit.',
      in:        'Elves teleport on the lanes with a tower that initially dazes enemies.',
    }[tower.type] || L.name;
    document.getElementById('sheetStats').innerHTML =
      `<span>❤ ${tower.hp.toLocaleString()} / ${tower.maxHP.toLocaleString()}</span>` +
      (tower.building ? `<span>Building…</span>`
        : isDark ? `<span>Assigned ${tower.assigned}/${GMAX}</span>`
        : `<span>Garrison ${tower.garrison}/${MAX}</span><span>Assigned ${tower.assigned}/${GMAX}</span>`) +
      (!tower.building && tower.rangerGuard > 0 ? `<span>🏹 Rangers ${tower.rangerGuard}/${CONFIG.RANGER_GUARD_CAP}</span>` : '') +
      `<span>${effectChip}</span>`;

    const acts = document.getElementById('sheetActions');
    acts.innerHTML = '';

    if (tower.building) {
      acts.appendChild(mkBtn('Under construction', `completes dawn day ${tower.doneDay + 1}`, { disabled: true }));
    } else {
      // Helper: look the portal up FRESH at click time (avoids any stale closure
      // capture) and move N loose elves into a tower field, then re-render.
      const moveElves = (field, n, andClose) => {
        const pp = state.portals.find((p) => p.key === tower.legionKey);
        const take = Math.min(n, pp.loose);
        pp.loose -= take;
        tower[field] += take;
        if (field === 'garrison') sendLooseToTower(pp, take, tower);                  // v0.9: walk (gate-routed) to the tower and vanish inside
        else if (field === 'assigned') sendLooseToTower(pp, take, tower, tower.id);   // v0.9: walk in, then emerge as the guard ring (joins existing guards)
        renderHUD();
        // QoL: close the tower menu when told to (tower filled) OR when the loose pool is now
        // empty (nothing left to send) — saves the extra click.
        if (andClose || pp.loose <= 0) closeSheet();
        else { openTowerSheet(tower); draw(); }
      };

      // --- Garrison (INSIDE the tower) — High/Soldier only, permanent, buffs attack (§15) ---
      if (!isDark) {
        const addG = Math.min(CONFIG.GARRISON_PER_DAY, MAX - tower.garrison, portal.loose);
        acts.appendChild(mkBtn(
          'Add Garrison',
          tower.garrison >= MAX ? `Full (${MAX}/${MAX})`
            : portal.loose < 1 ? 'No loose elves' : `+${addG} inside · +1% dmg & AoE each`,
          { disabled: state.phase !== 'day' || addG < 1,
            onClick: () => moveElves('garrison', addG) }
        ));
      }

      // --- Assign to Tower (AROUND it, in the AoE) — all towers, recallable aggro squad (§16).
      //     Two side-by-side buttons: "Fill Guard" (fill to max) and "+1 Guard" (one at a time). ---
      const addA = Math.min(GMAX - tower.assigned, portal.loose);
      const guardFull = tower.assigned >= GMAX, noLoose = portal.loose < 1, notDay = state.phase !== 'day';
      acts.appendChild(mkBtn(
        'Fill Guard',
        guardFull ? `Full (${GMAX}/${GMAX})` : noLoose ? 'No loose elves' : `+${addA} guard the AoE`,
        { primary: true, disabled: notDay || addA < 1,
          onClick: () => moveElves('assigned', addA, true) }            // fill → nothing more to do → close
      ));
      acts.appendChild(mkBtn(
        '+1 Guard',
        guardFull ? `Full (${GMAX}/${GMAX})` : noLoose ? 'No loose elves' : `${tower.assigned}/${GMAX} · add one`,
        { disabled: notDay || guardFull || noLoose,
          onClick: () => moveElves('assigned', 1, tower.assigned + 1 >= GMAX) }   // close only if this fills it
      ));

      // (Assigned elves are now PERMANENT — no recall back to loose. Once stationed at a
      //  tower they stay there. Tower-destroyed orphans still drift home to loose at dawn.)

      // --- Repair to full (§15) — DAYTIME ONLY. Costs the legion's portal resource
      //     (high=gold, soldier=food, dark=metal, ranger=wood) at 1 per 50 HP repaired. ---
      const dmg = tower.maxHP - tower.hp;
      const cost = Math.ceil(dmg / CONFIG.REPAIR.hpPerResource);
      const res = L.resource;                              // the legion's own resource
      const canAfford = state.resources[res] >= cost;
      acts.appendChild(mkBtn(
        'Repair',
        dmg === 0 ? 'Full HP'
          : state.phase !== 'day' ? 'Daytime only'
          : `restore ${dmg.toLocaleString()} HP · ${cost} ${res}${canAfford ? '' : ' (not enough)'}`,
        { disabled: state.phase !== 'day' || dmg === 0 || !canAfford,
          onClick: () => {
            const d = tower.maxHP - tower.hp;
            const c = Math.ceil(d / CONFIG.REPAIR.hpPerResource);
            if (state.phase !== 'day' || d === 0 || state.resources[res] < c) return;
            state.resources[res] -= c;
            tower.hp = tower.maxHP;
            openTowerSheet(tower); renderHUD(); draw();
          } }
      ));
    }

    // hide stepper/assigned strips that belong to the portal sheet
    document.getElementById('stepper').classList.remove('open');
    document.getElementById('sheetAssigned').innerHTML = '';
    // Bottom note intentionally blank for towers — the key effect now lives in the
    // stats chip above the buttons, so the sheet rises to the (shorter) teleport height.
    document.getElementById('sheetNote').textContent = '';
    themeSheet();
    draw();   // repaint so the selected tower's AoE ring lights up right away
  }

  document.getElementById('sheetClose').onclick = closeSheet;

  /* =========================================================================
     DAY / NIGHT STATE MACHINE (§14)
     Flow: DAY planning → [Begin Night] → lock assignments, elves depart →
           NIGHT (combat will go here later) → [End Night] → DAWN resolves:
           returning elves come home, gather pays out, level-ups apply.
     ====================================================================== */
  const bn = document.getElementById('beginNight');

  // END DAY → NIGHT: lock this day's assignments and send elves away (§14 step 7).
  function beginNight() {
    state.dayWalkers = [];                                  // v0.9: stop any in-flight task travel — night takes over
    for (const p of state.portals) snapFormation(p);
    for (const t of state.towers) if (!t.building && t.hp > 0) snapTowerGuards(t);        // settle the loose formation (finalize any in-flight day animation)
    for (const p of state.portals) {
      for (const a of p.assignments) {
        const nights = a.task.days - 1;            // 0 = back by dusk to defend tonight
        // 0-night, non-build tasks: elves rejoin loose NOW so they defend this night.
        // We still track them in `away` (with alreadyLoose) so the yield banks at dawn.
        // SACRIFICE tasks (Veteranize): the elves are spent for good — they do NOT rejoin
        // loose to defend, and do NOT return at dawn (only the yield banks).
        const defendsTonight = nights === 0 && !a.task.build && !a.task.sacrifice;
        if (defendsTonight) p.loose = Math.min(p.loose + a.count, CONFIG.RULES.maxLoosePerPortal);
        p.away.push({ ...a, returnsDay: state.day + nights, alreadyLoose: defendsTonight });
      }
      p.assignments = [];
    }
    state.phase = 'night';
    closeSheet();

    // Quiet night? No army marches — bank the day's tasks and roll straight to dawn.
    if (!isAttackNight()) {
      state._quietNight = true;
      renderHUD();
      endNight();
      return;
    }

    bn.textContent = '☀';   // sun: click to end the night / bring dawn
    renderHUD();
    startCombat();   // begin the real-time fight (§14 step 10-11)
  }

  // Does an army attack tonight? debug flag forces every night; else the fixed schedule.
  function isAttackNight() {
    return CONFIG.COMBAT.debugAttackEveryNight || CONFIG.COMBAT.attackDays.includes(state.day);
  }

  // END NIGHT → DAWN: advance the day, resolve everything that returns/pays out.
  function endNight() {
    state.day++;
    state.portalUsedToday = false;
    const lines = [];
    if (state._quietNight) { lines.push('🌙 All is quiet tonight — no attack came.'); state._quietNight = false; }
    if (state._combatSummary) {
      if (Array.isArray(state._combatSummary)) lines.push(...state._combatSummary);
      else lines.push(state._combatSummary);
      state._combatSummary = null;
    }

    for (const p of state.portals) {
      const L = p.legion;
      const staying = [];
      for (const a of p.away) {
        if (a.returnsDay <= state.day) {
          // ---- Resolve this returning task ----
          const t = a.task, n = a.count;

          if (t.build) {
            // A tower build completed — flip it from "building" to active (§15).
            const tower = state.towers.find((tw) => tw.id === a.towerId);
            if (tower) {
              tower.building = false;
              if (t.lives) {
                // Dark In-tower: the builders were SACRIFICED (§9.3) — no garrison.
                lines.push(`${L.name}: ${CONFIG.TOWERS[tower.type].name} tower raised (${n} elves sacrificed).`);
              } else {
                tower.garrison = n;       // High/Soldier: the builders become the starting garrison
                lines.push(`${L.name}: ${CONFIG.TOWERS[tower.type].name} tower built! (${n}/${CONFIG.GARRISON_MAX} garrison)`);
              }
            }
            // Building a tower also trains the legion: flat +levelAmt. TASK levels cap at 300
            // (tower/ranger bonuses add on top of this, uncapped, elsewhere).
            if (t.levelAmt && p.legionLevel < CONFIG.RULES.maxLegionLevel) {
              const before = p.legionLevel;
              p.legionLevel = Math.min(p.legionLevel + t.levelAmt, CONFIG.RULES.maxLegionLevel);
              lines.push(`${L.name}: ${t.name} → Legion Level +${p.legionLevel - before} (now ${p.legionLevel}).`);
            }
            // NOTE: builders do NOT return to loose (garrisoned or sacrificed).
          } else if (t.gamble) {
            // Black Market: each elf already paid its stake at assignment (t.cost). Now roll
            // the per-elf outcome table independently — bust / double / jackpot. We only ADD
            // winnings here; the net = winnings minus the up-front stake already spent.
            const tbl = t.gambleTable;
            let perRes = 0, jack = 0, dbl = 0, bust = 0;   // `res` won is the SAME for every resource
            for (let i = 0; i < n; i++) {
              let r = Math.random(), acc = 0, pick = tbl[tbl.length - 1];
              for (const o of tbl) { acc += o.p; if (r < acc) { pick = o; break; } }
              perRes += pick.res || 0;
              if (pick.kind === 'jackpot') jack++; else if (pick.kind === 'double') dbl++; else bust++;
            }
            for (const k in state.resources) state.resources[k] += perRes;   // pay every resource
            lines.push(`${L.name}: ${t.name} (${n} ${n === 1 ? 'elf' : 'elves'}) → +${perRes} of each resource  [${jack} jackpot · ${dbl} double · ${bust} bust].`);
            // Black Market is also a 0-night LEVEL task now (+levelAmt per elf). Capped at 300.
            if (t.levelAmt && p.legionLevel < CONFIG.RULES.maxLegionLevel) {
              const gain = CONFIG.LEVELS_PER_ELF ? t.levelAmt * n : t.levelAmt;
              const before = p.legionLevel;
              p.legionLevel = Math.min(p.legionLevel + gain, CONFIG.RULES.maxLegionLevel);
              lines.push(`${L.name}: ${t.name} → Legion Level +${p.legionLevel - before} (now ${p.legionLevel}).`);
            }
          } else {
            // All-resource yield (per elf) — Soldier Gather Nature: 10 of EACH per elf
            if (t.allRes) {
              const each = t.allRes * n;
              for (const k of Object.keys(state.resources)) state.resources[k] += each;
              lines.push(`${L.name}: ${t.name} → +${each} of each resource (${n} elves).`);
            }
            // Single-resource yield (per elf)
            if (t.res) {
              const gained = t.amt * n;
              state.resources[t.res] += gained;
              lines.push(`${L.name}: ${t.name} → +${gained} ${t.res} (${n} elves).`);
            }
            if (t.bonusRes) {
              const b = t.bonusAmt * n;
              state.resources[t.bonusRes] += b;
              lines.push(`${L.name}: ${t.name} → +${b} ${t.bonusRes} (bonus).`);
            }
            // Legion level-up (§7) — flat per task, or per elf if toggled. TASK levels cap at 300.
            if (t.levelAmt && p.legionLevel < CONFIG.RULES.maxLegionLevel) {
              const gain = CONFIG.LEVELS_PER_ELF ? t.levelAmt * n : t.levelAmt;
              const before = p.legionLevel;
              p.legionLevel = Math.min(p.legionLevel + gain, CONFIG.RULES.maxLegionLevel);
              lines.push(`${L.name}: ${t.name} → Legion Level +${p.legionLevel - before} (now ${p.legionLevel}).`);
            }
          }
          // Return elves to loose — EXCEPT build crews (now garrisoned), 0-night task elves
          // who already rejoined loose at dusk (alreadyLoose), and SACRIFICE tasks (gone for good).
          if (!t.build && !a.alreadyLoose && !t.sacrifice) {
            const before = p.loose;
            p.loose = Math.min(p.loose + n, CONFIG.RULES.maxLoosePerPortal);
            if (p.loose - before > 0) spawnReturningWalker(p, t, p.loose - before);   // v0.9: walk them back in from the task's edge
          }
        } else {
          staying.push(a);  // still away (e.g. day 1 of a 2-day task)
        }
      }
      p.away = staying;
    }

    // v0.9: settle each portal's loose formation to its base (loose − those still marching home);
    // the returning columns then animate their elves in, emerging from the center to their slots.
    for (const p of state.portals) snapFormation(p);
    for (const t of state.towers) if (!t.building && t.hp > 0) snapTowerGuards(t);

    // Sweep orphaned scaffolds: a still-"building" tower whose build assignment no longer
    // exists (e.g. an old cancelled build from before the cancel-also-removes-tower fix)
    // would never resolve — remove it so stale build markers don't linger forever.
    const backed = new Set();
    for (const p of state.portals)
      for (const a of [...p.assignments, ...p.away])
        if (a.towerId != null) backed.add(a.towerId);
    state.towers = state.towers.filter((t) => !t.building || backed.has(t.id));

    // Legion levels may have changed this dawn → rescale every standing tower's HP now (not
    // just at night-start) so the +1%/level (& capstone) shows live during day planning.
    for (const t of state.towers) if (!t.building) refreshTowerHP(t);
    refreshGatesHP();   // Ranger level may have changed → rescale gate HP too

    state.phase = 'day';
    bn.textContent = '🌙';   // moon: click to begin the night

    // Victory check (§14 step 1) FIRST — survived the final night → the victory screen. We check
    // before starting the day track so a win plays ONLY the victory song (no day-music clash).
    if (state.day > CONFIG.RULES.totalDays) {
      renderHUD(); draw();
      showVictory();
      return;
    }
    gameDayMusic();          // dawn → day track (fight-tonight vs calm, by the new day)
    saveGame();              // autosave the new day's start
    showReport(`Dawn — Day ${state.day}`, lines.length ? lines : ['A quiet night. Nothing to report.']);
    renderHUD(); draw();
    ensureDayLoop();         // v0.9: animate returning task elves walking back in
  }

  bn.onclick = () => {
    if (state.phase === 'day') beginNight();
    else finishCombat();   // "End Night" during combat → resolve now
  };

  /* =========================================================================
     NIGHT COMBAT (§4/§12/§13/§16) — first pass: Grunt Orcs + gates + auto-defense.
     Real-time sim driven by requestAnimationFrame, with 1x/2x/3x speed.
     ====================================================================== */
  const C = CONFIG.COMBAT;
  const ELF_R = 10;   // elf collision radius (their drawn body is ~8-10px)

  // Extra EFFECTIVE legion levels from loose count — Rangers only (strength in numbers):
  // +rangerLooseLevelBonus per loose ranger, CAPPED at the level cap (1000). 0 otherwise.
  function rangerLooseBonus(p) {
    if (p.key !== 'ranger') return 0;
    // Strength-in-numbers counts EVERY ranger in the field: loose defenders PLUS rangers posted
    // as tower guards (Lv1000 ult). So sending rangers to guard towers keeps their +level value.
    let rangers = p.loose;
    for (const t of state.towers) rangers += (t.rangerGuard || 0);
    return Math.min(rangers * (C.rangerLooseLevelBonus || 0), CONFIG.RULES.maxLegionLevel);
  }
  // Extra EFFECTIVE legion levels from PLACED towers — 5 each (RULES.towerLevelBonus), UNCAPPED.
  // High/Soldier/Dark only (Rangers have no towers → 0). Live count of alive towers of the legion.
  function towerLevelBonus(p) {
    return CONFIG.RULES.towerLevelBonus * state.towers.filter((t) => t.legionKey === p.key && t.hp > 0).length;
  }
  // EFFECTIVE legion level for the +1%/level scaling = TASK level (≤300) + tower bonus + ranger bonus.
  function effectiveLevel(p) {
    return p.legionLevel + towerLevelBonus(p) + rangerLooseBonus(p);
  }

  // Spacing between formed-up elves — scales with the elf SPRITE size so big elves don't
  // pile on top of each other (tunable live via ELSpriteCfg.elfSize).
  function elfSpacing() {
    const cfg = window.ELSpriteCfg;
    if (cfg && cfg.formationGap != null) return cfg.formationGap;            // explicit override (live-tunable)
    return Math.max(28, ((cfg && cfg.elfSize) || 60) * 0.40);                // default: auto-scales with sprite size
  }
  // Even-spaced positions filling a DISK around (cx,cy): concentric rings starting at r0,
  // each ring spaced `spacing` apart and holding as many as fit. Used so N elves surround a
  // portal/tower as a tidy cluster sized to the units (instead of one overcrowded ring).
  function clusterPositions(cx, cy, n, spacing, r0) {
    const pts = []; let placed = 0, ring = 0;
    while (placed < n) {
      const r = r0 + ring * spacing;
      const cap = Math.max(1, Math.floor((2 * Math.PI * r) / spacing));
      const count = Math.min(cap, n - placed);
      for (let i = 0; i < count; i++) {
        const a = (2 * Math.PI * i) / count - Math.PI / 2 + ring * 0.4;   // stagger rings a touch
        pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
      placed += count; ring++;
    }
    return pts;
  }

  // Build fighter units from each portal's loose elves and each tower's assigned squad.
  function makeFighters() {
    const fighters = [];
    const add = (legionKey, hx, hy, ax, ay, leash, level, src, guardDmg) => {
      const st = C.elf[legionKey];
      const maxHp = st.hp * legionHpMult(level, legionKey);   // level scaling × Market HP buff
      fighters.push({
        legionKey, st, x: hx, y: hy, hx, hy, ax, ay, leash, level,
        // baselines so flag/teleport can send them home again
        hx0: hx, hy0: hy, ax0: ax, ay0: ay, leash0: leash,
        transit: false, stunCd: 0, guardDmg: guardDmg || 0,
        hp: maxHp, maxHp, atkCd: Math.random() * st.rate, src,
      });
    };
    for (const p of state.portals) {
      // NOTE: do NOT skip destroyed portals — existing loose elves keep fighting
      // even if their Portal Tower is gone (spec §5). They just can't spawn NEW ones.
      // EFFECTIVE level (task + tower bonus + ranger loose bonus), snapshotted HERE at dusk.
      const lvl = effectiveLevel(p);
      const psp = elfSpacing();
      const ppos = clusterPositions(p.x, p.y, p.loose, psp, CONFIG.PORTAL.radius + psp * 0.7);
      for (let i = 0; i < p.loose; i++) {
        add(p.key, ppos[i].x, ppos[i].y, p.x, p.y,
            CONFIG.PORTAL.leashRadius, lvl, { kind: 'loose', portalKey: p.key });
      }
    }
    for (const t of state.towers) {
      if (t.building || !t.assigned) continue;
      const lvl = effectiveLevel(state.portals.find((p) => p.key === t.legionKey));
      const gd = guardDmgBonus(t);   // +1% dmg per guard on THIS tower (night-start snapshot)
      const tsp = elfSpacing();
      const towerR = 34 * ((window.ELSpriteCfg && window.ELSpriteCfg.towerScale) || 1);
      const apos = clusterPositions(t.x, t.y, t.assigned, tsp, towerR + tsp * 0.6);
      for (let i = 0; i < t.assigned; i++) {
        add(t.legionKey, apos[i].x, apos[i].y, t.x, t.y,
            towerAura(t), lvl, { kind: 'assigned', towerId: t.id, towerType: t.type }, gd);
      }
    }
    // RANGER GUARD fighters (Ranger Lv1000 ult): ranger elves guarding a tower. Their leash is
    // the RANGER FLAG range (elf.ranger.range), NOT the tower's aura — they cover a wide area
    // and sky-strike over walls. Scaled by the Ranger legion's effective level.
    const rp = state.portals.find((p) => p.key === 'ranger');
    const rgLeash = C.elf.ranger.range, rgLvl = effectiveLevel(rp);
    for (const t of state.towers) {
      if (t.building || !t.rangerGuard) continue;
      // Ranger guards gather in a TIGHT phyllotaxis BALL at the bottom point of the tower's
      // diamond — the same tight-circle look as the flag blob, clean to read in heavy combat.
      const TS = (window.ELSpriteCfg && window.ELSpriteCfg.towerScale) || 1;
      const bcx = t.x, bcy = t.y + 34 * TS * 1.55;        // just below the diamond's bottom vertex
      for (let i = 0; i < t.rangerGuard; i++) {
        const a = i * 2.399963;                            // golden angle → even pack
        const r = Math.sqrt(i) * 5;                        // tight ball, matches the ranger flag blob
        add('ranger', bcx + Math.cos(a) * r, bcy + Math.sin(a) * r, t.x, t.y,
            rgLeash, rgLvl, { kind: 'rangerguard', towerId: t.id, towerType: t.type });
      }
    }
    return fighters;
  }

  // Random pack size for one spawn occurrence: uniform over [cluster.min, cluster.max].
  function clusterCount() {
    const cl = C.cluster;
    return cl.min + Math.floor(Math.random() * (cl.max - cl.min + 1));
  }

  // Build a night's spawn queue as 3 WAVES separated by a quiet gap (§6/§13.5).
  // Grunts split evenly across the waves; Trolls sprinkled in, weighted to waves 2 & 3.
  // Each wave's spawns are time-offset by the prior waves' duration + the inter-wave gap.
  function buildWaveQueue(gruntCount, hpMul, dmgMul, dayN) {
    const cx = CONFIG.LANES.centersX, off = CONFIG.LANES.centerDoubleOffset || 0;
    // 4 spawn STREAMS: each outer lane once, the wide CENTER lane TWICE (two parallel
    // columns offset within its road) — effectively a 4-lane attack. Each stream's `lane`
    // is the lane CENTER (used for gate pathing); `x` is where the column actually spawns.
    const streams = [
      { lane: cx[0], x: cx[0] },
      { lane: cx[1], x: cx[1] - off },     // center-left column
      { lane: cx[1], x: cx[1] + off },     // center-right column
      { lane: cx[2], x: cx[2] },
    ];
    // scale the grunt count so the extra center stream is ADDITIVE (outer lanes keep their
    // density, the center doubles): ×(streams / lanes) = ×4/3.
    gruntCount = Math.round(gruntCount * streams.length / cx.length);

    const W = C.waves, nW = W.count;

    // grunts per wave (even split, remainder to the front)
    const gruntPer = Array.from({ length: nW }, (_, w) =>
      Math.floor(gruntCount / nW) + (w < gruntCount % nW ? 1 : 0));

    // trolls per wave: base table + per-day growth split across the LATER waves (2 & 3)
    const extra = Math.min(W.trollMax, Math.round(W.trollPerDay * (dayN - 1)));
    const trollPer = W.trollBase.slice(0, nW);
    for (let k = 0; k < extra; k++) trollPer[1 + (k % (nW - 1))] += 1;   // alternate into waves 2,3…

    const queue = [];
    let waveStart = 0, li = 0;                     // running clock + stream round-robin
    for (let w = 0; w < nW; w++) {
      // order this wave's units with trolls spread through the grunts (not clumped)
      const ordered = interleaveTrolls(gruntPer[w], trollPer[w]);
      for (let i = 0; i < ordered.length; i++) {
        const s = streams[li++ % streams.length];
        queue.push({ type: ordered[i], lane: s.lane, x: s.x,
                     at: waveStart + i * C.spawnIntervalSec, hpMul, dmgMul,
                     n: clusterCount() });   // pack size: random min..max of this type
      }
      // advance the clock past this wave, then add the quiet gap before the next
      waveStart += ordered.length * C.spawnIntervalSec + W.gapSec;
    }
    return queue;
  }

  // Late-game specials (night 20+): add caravans + bosstrolls ON TOP of the normal waves,
  // spread evenly across the 3 lanes (round-robin) and staggered in time. n=1 each (no packs),
  // spawned early since they grind down slowly. Night 30 → 1 boss + 3 caravans per lane.
  function appendSpecials(queue, dayN, hpMul, dmgMul) {
    const plan = (CONFIG.COMBAT.specialSchedule || {})[dayN];
    if (!plan) return;
    const cx = CONFIG.LANES.centersX;
    const add = (type, count, t0, gap) => {
      for (let i = 0; i < count; i++) {
        const lx = cx[i % cx.length];                // round-robin across lanes (even spread)
        queue.push({ type, lane: lx, x: lx, at: t0 + i * gap, hpMul, dmgMul, n: 1 });
      }
    };
    add('bosstroll', plan.bosstroll || 0, 2, 4);     // each group restarts at lane 0 → even per lane
    add('caravan', plan.caravan || 0, 3, 2.2);
  }

  // Order a wave's units so trolls are spread through the grunts (not clumped).
  function interleaveTrolls(nGrunt, nTroll) {
    const total = nGrunt + nTroll;
    if (nTroll === 0) return Array(nGrunt).fill('grunt');
    const out = [];
    let placed = 0;
    const step = total / nTroll;                  // ideal spacing between trolls
    for (let i = 0; i < total; i++) {
      // drop a troll when we've passed the next spacing mark (and have trolls left)
      if (placed < nTroll && i >= Math.round(placed * step + step / 2)) { out.push('troll'); placed++; }
      else out.push('grunt');
    }
    // if rounding left trolls unplaced, append them
    while (placed < nTroll) { out.push('troll'); placed++; }
    return out;
  }

  // Enemy multiplier for a given day from a piecewise-linear curve (array of {day,mult}
  // anchors), clamped to the first/last anchor outside the range. HP and damage use
  // separate curves (sc.hpCurve / sc.dmgCurve).
  function enemyMult(day, pts) {
    if (day <= pts[0].day) return pts[0].mult;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (day <= b.day) return a.mult + (b.mult - a.mult) * (day - a.day) / (b.day - a.day);
    }
    return pts[pts.length - 1].mult;
  }

  function startCombat() {
    const lanes = CONFIG.LANES.centersX;
    const sc = C.scaling;
    const dayN = state.day;                       // day 1 = baseline
    // count grows each night; HP & damage scale on SEPARATE piecewise curves (§13.5)
    let count = C.testWave.grunt + sc.countPerDay * (dayN - 1);
    count = Math.min(count, sc.maxPerLane * lanes.length);
    const hpMul = enemyMult(dayN, sc.hpCurve);
    const dmgMul = enemyMult(dayN, sc.dmgCurve);

    const queue = buildWaveQueue(count, hpMul, dmgMul, dayN);
    appendSpecials(queue, dayN, hpMul, dmgMul);   // late-game caravans/bosstrolls (night 20+)
    queue.sort((a, b) => a.at - b.at);            // spawner reads the queue in time order
    const fighters = makeFighters();
    state.combat = {
      t: 0, timeLeft: CONFIG.RULES.nightWindowSec, speed: 1,
      enemies: [], fighters, fighters0: fighters.length, projectiles: [], flashes: [], explosions: [],
      queue, spawned: 0, last: null, raf: null,
      // --- per-round tallies (for the HUD + the dawn report) ---
      enemiesSlain: 0,        // enemies killed this round (shown top-center during the fight)
      elfDeaths: {},          // per-legion elves slain BY ENEMIES this round
      darkSacrificed: 0,      // Dark elves spent on OUT-portal deploys (the 2-life toll)
      towerDeaths: {},        // per-type buildable/teleport towers destroyed this round
      hpMul, dmgMul,
      flag: null,        // {x,y} Ranger flag, or null
      flagPlacing: false,// true while waiting for a flag-drop tap
      outPlacing: null,  // the Dark In-tower waiting for an Out-deploy tap
    };
    for (const t of state.towers) { t.atkCd = Math.random(); t.out = null; if (!t.building) refreshTowerHP(t); }
    refreshGatesHP();                                           // scale gate HP to the Ranger level
    for (const g of state.gates) { g.atkCd = Math.random(); }   // stagger gate fire
    updateSpeedBtn();
    document.getElementById('speedBtn').style.display = 'block';
    document.getElementById('flagBtn').style.display = 'block';
    updateFlagBtn();
    gameNightMusic();   // switch to the night battle track
    loopStep();
  }

  function loopStep(ts) {
    const S = state.combat; if (!S) return;
    const now = ts || performance.now();
    if (S.last == null) S.last = now;
    let dt = (now - S.last) / 1000; S.last = now;
    dt = Math.min(dt, 0.05) * S.speed;
    combatTick(dt);
    draw();
    if (state.combat) state.combat.raf = requestAnimationFrame(loopStep);
  }

  const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

  function combatTick(dt) {
    const S = state.combat;
    S.t += dt; S.timeLeft -= dt;

    // spawn from the queue — each occurrence is a PACK of `n` same-type enemies that
    // trail down the lane in a column (spaced by each enemy's diameter + cluster.gap).
    while (S.spawned < S.queue.length && S.queue[S.spawned].at <= S.t) {
      const q = S.queue[S.spawned++];
      const def = C.enemies[q.type];
      const step = def.radius * 2 + C.cluster.gap;
      let trail = 0;
      for (let k = 0; k < (q.n || 1); k++) {
        const hp = def.hp * (q.hpMul || 1);
        S.enemies.push({ def, lane: q.lane, x: q.x ?? q.lane, y: -10 - trail, hp, maxHp: hp, atkCd: 0,
                         dmgMul: q.dmgMul || 1, freezeStacks: 0, frozenCd: 0 });
        trail += step;
      }
    }

    // age flashes + explosion bursts
    S.flashes = S.flashes.filter((f) => (f.life -= dt) > 0);
    S.explosions = (S.explosions || []).filter((x) => (x.life -= dt) > 0);

    applyOutHaze();    // OUT freeze-nova window (must run before updateEnemies so frozen this frame)
    updateEnemies(dt);
    updateFighters(dt);
    updateTowers(dt);
    updateGates(dt);
    updateProjectiles(dt);

    // SOLDIER "Open Wounds" bleed: sum each enemy's active bleed stacks and apply the DoT here,
    // BEFORE the cull, so a bleed-out counts toward kills/tallies. `e.bleeding` drives the red tell.
    for (const e of S.enemies) {
      if (!e.bleeds || !e.bleeds.length) { e.bleeding = false; continue; }
      let dps = 0;
      for (const bl of e.bleeds) if (bl.until > S.t) dps += bl.dps;
      if (dps > 0) e.hp -= dps * dt;
      e.bleeding = dps > 0;
      e.bleeds = e.bleeds.filter((bl) => bl.until > S.t);
    }

    // DARK "Doom Mark": detonate any mark whose fuse has elapsed (big purple AoE) BEFORE the cull
    // so its kills count this frame. (A marked enemy that DIES early detonates in the cull below.)
    for (const e of S.enemies) if (e.doom && S.t >= e.doom.at) { detonateDoom(e.x, e.y, e.doom.dmg, e.doom.r); e.doom = null; }

    // cull the dead — tally each kind first so the HUD + dawn report can show counts.
    for (const e of S.enemies) if (e.hp <= 0) {
      if (e.doom) { detonateDoom(e.x, e.y, e.doom.dmg, e.doom.r); e.doom = null; }   // a marked enemy that died early still booms
      S.enemiesSlain++; state.kills++;                                                // kills bank as currency
    }
    S.enemies = S.enemies.filter((e) => e.hp > 0);
    for (const f of S.fighters) if (f.hp <= 0) {
      if (f.sacrificed) S.darkSacrificed++;                                  // OUT-deploy toll, not an enemy kill
      else S.elfDeaths[f.legionKey] = (S.elfDeaths[f.legionKey] || 0) + 1;   // slain by an enemy
    }
    S.fighters = S.fighters.filter((f) => f.hp > 0);
    // a destroyed OUT portal sends its squad home (recall behavior — the spec only
    // defines IN-destruction, so OUT-destruction = teleport the elves back).
    // A destroyed OUT portal EXPLODES first (AoE damage), then its squad teleports home.
    // Stock from level 0 now — no longer gated behind the Lv1000 ult.
    for (const t of state.towers) {
      if (t.out && t.out.hp <= 0) { outExplode(t.out, t); recallOut(t); }
    }
    // destroyed buildable/teleport towers leave the board entirely (no rubble) the
    // instant their HP hits 0 — which also removes their collision. A destroyed TELEPORT IN
    // tower ALSO detonates (same blast as its OUT portal) at its own position before it's culled.
    for (const t of state.towers) if (!t.building && t.hp <= 0) {
      S.towerDeaths[t.type] = (S.towerDeaths[t.type] || 0) + 1;
      if (t.type === 'in') outExplode({ x: t.x, y: t.y }, t);
    }
    state.towers = state.towers.filter((t) => t.building || t.hp > 0);

    // A Portal Tower that hits 0 HP EXPLODES once (radius = its leash ring, damage = 10× a Dark
    // OUT explosion at this portal's own legion power), then is PERMANENTLY removed from the map.
    for (const p of state.portals) if (!p.dead && p.hp <= 0) { portalExplode(p); p.dead = true; clearShrine(p); }

    // end conditions: timer up, all portals lost, or wave cleared
    // Night ends ONLY when the wave is wiped out, or all portals fall. No timer.
    // (The "End Night" sun button still lets the player resolve early by choice.)
    const allPortalsDead = state.portals.every((p) => p.hp <= 0);
    const waveDone = S.spawned >= S.queue.length && S.enemies.length === 0;
    if (allPortalsDead || waveDone) finishCombat(allPortalsDead);
  }

  // Enemy goal — enemies advance down their OWN lane and only cross the wall through their
  // OWN lane's gap (§4). This avoids the old bug where a breached outer-lane enemy beelined
  // cross-map to the nearest portal and jammed against a solid wall section.
  //  • On the battlefield (above the wall): batter its own lane's gate while it stands;
  //    once that gate is breached, head straight DOWN through its lane's gap (no portal yet).
  //  • Through the wall (in the base): go to the nearest living Portal Tower.
  function enemyGoal(e) {
    const W = CONFIG.ZONES.wall;
    if (e.y < W.y1) {                                  // still on the battlefield / in the wall
      const gate = state.gates.find((g) => Math.abs(g.x - e.lane) < 6);
      // Aim at the gate's SOUTH edge so the generous melee standoff lands the enemy pressed up
      // UNDER the roof overhang (near the barrier), where the roof partly covers it, instead of
      // stopping short out in the open. They still get collision-stopped at the barrier line.
      if (gate && gate.hp > 0) return { x: gate.x, y: W.y1, r: 44, obj: gate };
      // Gate down → a waypoint straight down through this lane's gap (obj:null = don't attack).
      return { x: e.lane, y: W.y1 + 50, r: 0, obj: null };
    }
    // Past the wall → the nearest living portal (no wall to block down here, so retargeting
    // to a new nearest portal if one dies is safe).
    let best = null, bd = Infinity;
    for (const p of state.portals) {
      if (p.hp <= 0) continue;
      const d = dist(e.x, e.y, p.x, p.y);
      if (d < bd) { bd = d; best = p; }
    }
    return best ? { x: best.x, y: best.y, r: CONFIG.PORTAL.radius, obj: best } : null;
  }

  /* ---- COLLISION (units can't walk through towers, the wall, or standing gates) ----
     Design: move a unit freely, THEN push it back out of any obstacle it now overlaps.
     - Towers: only ALIVE ones (in state.towers) are solid, so a destroyed tower stops
       blocking the frame it's removed — no rubble, no leftover collision.
     - Wall band (ZONES.wall): solid EXCEPT where a gate still stands — a standing gate
       reads as wall, a destroyed gate (hp<=0) becomes a passable gap. So "gate falls"
       automatically opens a hole, and rangers can't cross until one does. */

  // All solid tower-structures for a frame: every alive tower BODY plus every live OUT
  // portal. Returned as uniform { x, y, hit(dmg) } so collision, steering, and enemy
  // targeting all treat IN towers, buildable towers, and OUT portals the same way.
  // hit(dmg) routes damage to the right HP field (tower.hp or tower.out.hp).
  function solidStructures() {
    const out = [];
    for (const t of state.towers) {
      if (t.building || t.hp <= 0) continue;
      out.push({ x: t.x, y: t.y, kind: 'tower', ref: t, hit: (d) => { t.hp = Math.max(0, t.hp - d); } });
      if (t.out && t.out.hp > 0) {
        const o = t.out;
        out.push({ x: o.x, y: o.y, kind: 'out', ref: t, hit: (d) => { o.hp = Math.max(0, o.hp - d); } });
      }
    }
    return out;
  }

  // Is x-position blocked by the wall? Solid everywhere unless it lines up with a
  // gate-gap (a gate whose HP has hit 0 — its slice is now open). Returns false = passable.
  function wallSolidAt(x) {
    for (const g of state.gates) {
      if (Math.abs(x - g.x) <= g.w / 2) return g.hp > 0;   // inside a gate slot: solid only if gate stands
    }
    return true;                                            // between gates: always solid wall
  }

  // Steering: given a unit and a desired heading (dx,dy, unit length), deflect it so it
  // goes AROUND the nearest solid tower in its way instead of jamming into it. We steer
  // along the tower's TANGENT (around one side) rather than straight at it — the standard
  // obstacle-avoidance trick — picking the side that best keeps the unit's heading, with a
  // fixed fallback when the unit is dead-behind the tower (so it never stalls).
  function steerAroundTowers(u, dx, dy, r, structs) {
    const tr = CONFIG.COLLIDE.towerR;
    // find the closest blocking structure within an early look-ahead radius
    let best = null, bd = Infinity;
    for (const t of (structs || solidStructures())) {
      const d = Math.hypot(u.x - t.x, u.y - t.y);
      if (d < tr + r + 30 && d < bd) { bd = d; best = t; }
    }
    if (!best || bd === 0) return { dx, dy };
    const nx = (u.x - best.x) / bd, ny = (u.y - best.y) / bd;   // outward normal (tower → unit)
    const into = dx * (-nx) + dy * (-ny);                       // heading-into-tower amount
    if (into <= 0) return { dx, dy };                           // already heading away → no change
    // two tangents around the tower; pick the one closest to the desired heading,
    // defaulting to the left tangent when perfectly head-on (breaks the symmetry).
    const t1x = -ny, t1y = nx, t2x = ny, t2y = -nx;
    const dot1 = dx * t1x + dy * t1y, dot2 = dx * t2x + dy * t2y;
    const useFirst = dot1 >= dot2;
    const tx = useFirst ? t1x : t2x, ty = useFirst ? t1y : t2y;
    // blend toward the tangent proportional to how hard we're blocked (smooth turn)
    let rx = dx + (tx - dx) * into, ry = dy + (ty - dy) * into;
    const m = Math.hypot(rx, ry);
    return m > 0 ? { dx: rx / m, dy: ry / m } : { dx: tx, dy: ty };
  }

  // Push a moving unit out of any obstacle it overlaps. `r` = unit radius.
  // `skipStructures` (elves): only resolve the WALL, not towers — so guard elves can sit
  // right on/around their tower without getting pinched, while rangers still can't cross
  // the wall until a gate falls. Enemies pass it false so they still can't walk through towers.
  function resolveCollision(u, r, structs, skipStructures) {
    const W = CONFIG.ZONES.wall, by = wallBarrierY();
    // 1) Wall BARRIER: the physical boundary starts at `by` (below the walk-under roof). If the
    //    unit's circle reaches into the barrier band AND it's a solid spot, clamp it to whichever
    //    side it came from (above = battlefield/roof, below = base). The roof strip [y0, by) is
    //    freely walkable, so units slip under the overhang before stopping at the barrier.
    if (wallSolidAt(u.x) && u.y + r > by && u.y - r < W.y1) {
      const fromTop = u.y < (by + W.y1) / 2;
      u.y = fromTop ? by - r : W.y1 + r;
    }
    if (skipStructures) return;                    // elves don't collide with towers
    // 2) Structures: shove out of each alive tower body / OUT portal footprint.
    const tr = CONFIG.COLLIDE.towerR;
    for (const t of (structs || solidStructures())) {
      let dx = u.x - t.x, dy = u.y - t.y;
      let d = Math.hypot(dx, dy);
      const min = tr + r;
      if (d < min) {
        if (d === 0) { dx = 0; dy = -1; d = 1; }   // dead-center: nudge straight up (deterministic)
        const k = min / d; u.x = t.x + dx * k; u.y = t.y + dy * k;
      }
    }
  }

  // A Dark TELEPORT tower is an irresistible aggro MAGNET: any enemy inside an IN tower's aura
  // (or an OUT portal's AoE) drops all other aggro and attacks that structure. Returns the
  // nearest teleport structure whose AoE contains the enemy, or null.
  function teleportMagnet(e, structs) {
    let best = null, bd = Infinity;
    for (const s of structs) {
      const isTele = (s.kind === 'tower' && s.ref.type === 'in') || s.kind === 'out';
      if (!isTele) continue;
      const aura = s.kind === 'out' ? CONFIG.RADII.darkOutAoE : towerAura(s.ref);
      const d = dist(e.x, e.y, s.x, s.y);
      if (d <= aura && d < bd) { bd = d; best = s; }
    }
    return best;
  }

  function updateEnemies(dt) {
    const S = state.combat;
    const structs = solidStructures();          // alive tower bodies + live OUT portals
    for (const e of S.enemies) {
      // --- FROZEN (Cold-Storm): total stop — no move, no attack — until the timer ends.
      //     When it ends, stacks are already 0 (zeroed at freeze time). ---
      if (e.frozenCd > 0) { e.frozenCd -= dt; if (e.frozenCd <= 0) e.hazeFrozen = false; continue; }

      // --- SPECIALS: Red Devils (suicide rush) and War Caravans (slow arrow tank) run their
      //     own behavior and skip the normal grunt/troll/magnet logic. ---
      if (e.def.suicide) { updateDevil(e, dt, structs); continue; }
      if (e.def.arrow)   { updateCaravan(e, dt, structs); continue; }

      // --- PRIORITY 0 — TELEPORT MAGNET: inside a Dark teleport tower's AoE, ignore ALL other
      //     aggro/goal and beeline to smash that tower (it forces aggro within its ring). ---
      const magnet = teleportMagnet(e, structs);
      if (magnet) {
        const d = dist(e.x, e.y, magnet.x, magnet.y);
        const reach = e.def.meleeRange + CONFIG.COLLIDE.towerR;
        if (d <= reach) {
          e.atkCd -= dt;
          if (e.atkCd <= 0) { e.atkCd = e.def.attackRate; magnet.hit(e.def.dmg * e.dmgMul); }
        } else {
          // inside the teleport AoE → move at reduced speed (teleportSlow) toward the tower
          const sp = e.def.speed * C.teleportSlow;
          const others = structs.filter((s) => s !== magnet);
          const st = steerAroundTowers(e, (magnet.x - e.x) / d, (magnet.y - e.y) / d, e.def.radius, others);
          e.x += st.dx * sp * dt; e.y += st.dy * sp * dt;
          resolveCollision(e, e.def.radius, structs);
        }
        continue;
      }

      // --- TROLL SLAM: a beefy slow caster. Every attackRate sec, if any elf is within
      //     its slam radius, it casts a small AoE: one Grunt-strike of damage + knockback
      //     + stun (can't attack) to EVERY elf in the blast. Low DPS, big disruption. ---
      if (e.def.slam) {
        e.atkCd -= dt;
        const sl = e.def.slam;
        const anyNear = S.fighters.some((f) => dist(e.x, e.y, f.x, f.y) <= sl.radius);
        if (anyNear && e.atkCd <= 0) {
          e.atkCd = e.def.attackRate;
          trollSlam(e, sl);
          continue;                         // slammed this frame; hold position
        }
        if (anyNear) continue;              // winding up / on cooldown but elves in range → stay put
        // else: no elf in slam range → fall through and keep marching toward the goal
      } else {
        // --- PRIORITY 1 (normal enemies): an elf in melee range baits it off-path ---
        let foe = null, fd = e.def.meleeRange;
        for (const f of S.fighters) {
          const d = dist(e.x, e.y, f.x, f.y);
          if (d < fd) { fd = d; foe = f; }
        }
        if (foe) {
          e.atkCd -= dt;
          if (e.atkCd <= 0) { e.atkCd = e.def.attackRate; foe.hp -= e.def.dmg * e.dmgMul; }
          continue;
        }
      }

      const goal = enemyGoal(e);

      // --- PRIORITY 2: a tower to smash (retaliation target OR one blocking the path) ---
      const block = towerToAttack(e, goal, structs);
      if (block) {
        const d = dist(e.x, e.y, block.x, block.y);
        const reach = e.def.meleeRange + CONFIG.COLLIDE.towerR;
        if (d <= reach) {                         // in range → hit it
          e.atkCd -= dt;
          if (e.atkCd <= 0) { e.atkCd = e.def.attackRate; block.hit(e.def.dmg * e.dmgMul); }
        } else {                                   // close in on it (still avoid OTHER structures)
          const others = structs.filter((s) => s !== block);
          const st = steerAroundTowers(e, (block.x - e.x) / d, (block.y - e.y) / d, e.def.radius, others);
          e.x += st.dx * e.def.speed * dt; e.y += st.dy * e.def.speed * dt;
          resolveCollision(e, e.def.radius, structs);
        }
        continue;
      }

      // --- PRIORITY 3: march to the goal (gate / down-the-gap waypoint / portal) ---
      if (!goal) continue;
      const d = dist(e.x, e.y, goal.x, goal.y);
      if (goal.obj && d <= e.def.meleeRange + goal.r) {   // obj:null waypoints are just move-targets
        e.atkCd -= dt;
        if (e.atkCd <= 0) { e.atkCd = e.def.attackRate; goal.obj.hp = Math.max(0, goal.obj.hp - e.def.dmg * e.dmgMul); }
      } else {
        // head toward the goal, but slide around any structure in the way, then resolve overlaps
        const s = steerAroundTowers(e, (goal.x - e.x) / d, (goal.y - e.y) / d, e.def.radius, structs);
        e.x += s.dx * e.def.speed * dt; e.y += s.dy * e.def.speed * dt;
        resolveCollision(e, e.def.radius, structs);
      }
    }
  }

  // Which tower (if any) should this enemy break off to attack? Order = NEAREST first,
  // then what-hit-it (so enemies don't wander off their target to chase a distant shooter):
  //   (a) BLOCKING THE PATH — the nearest structure close by that sits roughly between the
  //       enemy and its goal (a genuine roadblock right in front of it). Highest priority.
  //   (b) RETALIATION — only when the path is clear: the structure that damaged it
  //       (e.aggroId), held until that structure dies or the enemy strays too far from it.
  // Returns the chosen structure (from `structs`) or null.
  function towerToAttack(e, goal, structs) {
    // (a) blocking the path FIRST: nearest structure within bump range whose direction from
    //     the enemy is close to its heading toward the goal (i.e. it's IN the way right now).
    if (goal) {
      const gx = goal.x - e.x, gy = goal.y - e.y, gm = Math.hypot(gx, gy) || 1;
      const blockRange = CONFIG.COLLIDE.towerR + e.def.radius + 16;
      let best = null, bd = Infinity;
      for (const s of structs) {
        const sx = s.x - e.x, sy = s.y - e.y, sm = Math.hypot(sx, sy) || 1;
        if (sm > blockRange) continue;                      // not close enough to be "bumping" it
        const ahead = (sx / sm) * (gx / gm) + (sy / sm) * (gy / gm);   // is it in front of me?
        if (ahead > 0.3 && sm < bd) { bd = sm; best = s; }  // ~within a 70° cone toward the goal
      }
      if (best) return best;
    }
    // (b) retaliation SECOND: nothing blocking → go after the tower that hit us, while it's
    //     still alive & within patience range. The target is sticky (set in aggroOnTower).
    if (e.aggroId != null) {
      const tgt = structs.find((s) => s.ref.id === e.aggroId && s.kind === (e.aggroKind || s.kind));
      if (tgt && dist(e.x, e.y, tgt.x, tgt.y) < CONFIG.RADII.lightningRange) return tgt;
      e.aggroId = null; e.aggroKind = null;     // gone or out of patience → drop it
    }
    return null;
  }

  // Mark an enemy to retaliate against the tower that just damaged it. Garrison/cold
  // attacks come from the tower BODY; we don't aggro onto OUT portals (they don't attack).
  // STICKY: if it's already committed to a (still-tracked) retaliation target, keep that one
  // — don't flip to whatever just hit it. That per-hit flipping is what made enemies wobble
  // between multiple shooters. The commitment releases in towerToAttack (target dies / strays).
  function aggroOnTower(e, tower) {
    if (!e || !tower) return;
    if (e.aggroId != null && e.aggroId !== tower.id) return;   // already locked on — no wobble
    e.aggroId = tower.id; e.aggroKind = 'tower';
  }

  // COLD-STORM freeze stack: called on every hit from a Cold-Storm tower or a High elf
  // assigned to one. No stacks build while the enemy is already frozen. Reaching the
  // threshold triggers the freeze (full stop, white) for frozenSec; stacks zero out then.
  function applyColdStack(e) {
    const cf = C.elfTowerBuff.coldFreeze;
    if (e.frozenCd > 0) return;                        // immune to new stacks while frozen
    e.freezeStacks = (e.freezeStacks || 0) + 1;
    if (e.freezeStacks >= cf.stacksToFreeze) {
      e.frozenCd = cf.frozenSec;                       // freeze now
      e.freezeStacks = 0;                              // (also re-zeroed when the freeze ends)
    }
  }

  // SOLDIER "Open Wounds" bleed: a STACKING damage-over-time. Each call adds one stack dealing
  // `bleed.pctPerSec` of the triggering HIT's damage per second for `bleed.durationSec`. Stacks
  // accumulate (sustained fire ramps the DoT). Ticked in combatTick BEFORE the cull so bleed
  // kills count. Applied by every Soldier-elf hit and every Archer-tower arrow.
  function applyBleed(e, hitDmg) {
    const b = C.bleed; if (!b || !b.pctPerSec || hitDmg <= 0) return;
    (e.bleeds || (e.bleeds = [])).push({ dps: hitDmg * b.pctPerSec, until: state.combat.t + b.durationSec });
  }

  // War Troll slam: AoE around the troll. Every elf inside takes one Grunt-strike of
  // damage, gets knocked back a little, and is STUNNED (stunCd > 0 = can't attack).
  function trollSlam(e, sl) {
    const S = state.combat;
    // Boss hammer (sl.explode): the blast centers at the hammer's FORWARD point (toward where
    // the boss faces) and shows the explosion sprite. A normal troll slams centered on itself.
    const fwd = sl.explode ? e.def.radius * 0.8 : 0;
    const h = (e._heading == null) ? Math.PI / 2 : e._heading;
    const cx = e.x + Math.cos(h) * fwd, cy = e.y + Math.sin(h) * fwd;
    for (const f of S.fighters) {
      const dx = f.x - cx, dy = f.y - cy, d = Math.hypot(dx, dy);
      if (d > sl.radius) continue;
      f.hp -= e.def.dmg * e.dmgMul;
      f.stunCd = Math.max(f.stunCd || 0, sl.stunSec);     // can't attack for stunSec
      if (d > 0) { f.x += (dx / d) * sl.knockback; f.y += (dy / d) * sl.knockback; }  // shove outward
      else { f.y -= sl.knockback; }
      resolveCollision(f, ELF_R, null, true);            // keep inside the wall (elves skip tower collision)
    }
    if (sl.explode) spawnExplosion(cx, cy, sl.radius);
    else S.flashes.push({ ring: true, x: e.x, y: e.y, r: sl.radius, life: 0.22, color: '#c89bff' });
  }

  // Spawn a transient explosion BURST (the Explosion sprite, ~0.5s, fading) for the devil
  // suicide blast + the boss hammer. Purely visual — damage is applied where it's triggered.
  function spawnExplosion(x, y, r) {
    const S = state.combat; if (!S) return;
    (S.explosions || (S.explosions = [])).push({ x, y, r, life: 0.5, max: 0.5 });
  }

  /* ===== RED DEVIL — TNT suicide bomber: sprint straight at the gate; explode on the first
     elf / OUT-tower / gate / portal it reaches (small AoE), then die. ===== */
  function updateDevil(e, dt, structs) {
    const S = state.combat;
    structs = structs || solidStructures();
    const touch = e.def.radius + 10;
    for (const f of S.fighters) if (dist(e.x, e.y, f.x, f.y) <= touch + ELF_R) return devilExplode(e, structs);
    for (const s of structs) if (dist(e.x, e.y, s.x, s.y) <= touch + CONFIG.COLLIDE.towerR) return devilExplode(e, structs);
    const goal = enemyGoal(e);
    if (goal && goal.obj && dist(e.x, e.y, goal.x, goal.y) <= touch + (goal.r || CONFIG.PORTAL.radius)) return devilExplode(e, structs);
    const gx = goal ? goal.x : e.lane, gy = goal ? goal.y : 2000;   // sprint straight down the lane
    const d = dist(e.x, e.y, gx, gy) || 1;
    e.x += ((gx - e.x) / d) * e.def.speed * dt;
    e.y += ((gy - e.y) / d) * e.def.speed * dt;
  }
  // Shared AoE blast: damage elves, tower bodies/OUT portals, the lane gate, and portals within
  // `r`, then show the explosion burst. Used by the devil suicide AND the caravan self-destruct.
  function blastAt(x, y, r, dmg, structs) {
    const S = state.combat, W = CONFIG.ZONES.wall;
    structs = structs || solidStructures();
    for (const f of S.fighters) if (dist(x, y, f.x, f.y) <= r + ELF_R) f.hp -= dmg;
    for (const s of structs) if (dist(x, y, s.x, s.y) <= r + CONFIG.COLLIDE.towerR) s.hit(dmg);
    for (const g of state.gates) {
      if (g.hp <= 0) continue;
      if (Math.abs(g.x - x) <= g.w / 2 + r && Math.abs(W.y0 - y) <= r + 50) g.hp = Math.max(0, g.hp - dmg);
    }
    for (const p of state.portals) {
      if (p.dead || p.hp <= 0) continue;
      if (dist(x, y, p.x, p.y) <= r + CONFIG.PORTAL.radius) p.hp = Math.max(0, p.hp - dmg);
    }
    spawnExplosion(x, y, r);
  }
  function devilExplode(e, structs) {
    blastAt(e.x, e.y, e.def.suicide.blastR, e.def.dmg * e.dmgMul, structs);
    e.hp = 0; e._spent = true;   // suicide → remove
  }
  // Caravan survived its fuse → self-destruct: a big caravan-size, devil-strength blast, then gone.
  function caravanSelfDestruct(e, structs) {
    const sd = e.def.selfDestruct;
    blastAt(e.x, e.y, sd.blastR, C.enemies.devil.dmg * e.dmgMul, structs);   // devil-strength damage
    e.hp = 0; e._spent = true;
  }

  /* ===== WAR CARAVAN — slow siege tank: grind toward the gate (bashing it), fire side ARROWS
     at the nearest elf (then tower); at 50% HP open, stop, and release a devil swarm. ===== */
  function updateCaravan(e, dt, structs) {
    const S = state.combat;
    const rel = e.def.release, ar = e.def.arrow, sd = e.def.selfDestruct;
    if (rel && !e.opened && e.hp <= e.maxHp * rel.atHpFrac) {
      e.opened = true; releaseDevils(e, rel.count);
      if (sd) e.fuse = S.t + sd.fuseSec;       // start the 20s self-destruct fuse on opening
    }
    // Survived the fuse (wasn't killed in time)? Blow up now — clears the stalemate with a bang.
    if (e.fuse != null && S.t >= e.fuse) { caravanSelfDestruct(e, structs); return; }

    // ARROW: nearest elf in range first, else nearest tower/OUT body in range
    e.atkCd -= dt;
    if (ar && e.atkCd <= 0) {
      let tgt = null, bd = ar.range;
      for (const f of S.fighters) { const d = dist(e.x, e.y, f.x, f.y); if (d <= bd) { bd = d; tgt = f; } }
      if (!tgt) tgt = nearestTowerTarget(e, ar.range);
      if (tgt) { e.atkCd = e.def.attackRate; fireCaravanArrow(e, tgt); }
    }

    if (e.opened) return;   // opened caravan is a stationary turret
    // MOVE toward the gate; bash it when adjacent
    const goal = enemyGoal(e);
    if (!goal) return;
    const d = dist(e.x, e.y, goal.x, goal.y);
    if (goal.obj && d <= e.def.meleeRange + (goal.r || 0)) {
      e._gateCd = (e._gateCd == null ? 0 : e._gateCd) - dt;
      if (e._gateCd <= 0) { e._gateCd = e.def.attackRate; goal.obj.hp = Math.max(0, goal.obj.hp - e.def.dmg * e.dmgMul); }
    } else {
      const st = steerAroundTowers(e, (goal.x - e.x) / d, (goal.y - e.y) / d, e.def.radius, structs);
      e.x += st.dx * e.def.speed * dt; e.y += st.dy * e.def.speed * dt;
      resolveCollision(e, e.def.radius, structs);
    }
  }
  function releaseDevils(e, n) {
    const S = state.combat;
    const dd = C.enemies.devil, hp = dd.hp * (S.hpMul || 1);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, rr = Math.random() * e.def.radius;
      S.enemies.push({ def: dd, lane: e.lane,
        x: e.x + Math.cos(a) * rr, y: e.y + e.def.radius * 0.4 + Math.random() * 30,
        hp, maxHp: hp, atkCd: 0, dmgMul: e.dmgMul, freezeStacks: 0, frozenCd: 0 });
    }
    S.flashes.push({ ring: true, x: e.x, y: e.y, r: e.def.radius, life: 0.3, color: '#ff7a3a' });
  }
  function fireCaravanArrow(e, tgt) {
    const S = state.combat, ar = e.def.arrow;
    const side = (tgt.x >= e.x) ? 1 : -1;                 // launch from the side facing the target
    S.projectiles.push({ x: e.x + side * e.def.radius * 0.7, y: e.y, tgt,
      dmg: e.def.dmg * e.dmgMul, speed: ar.projSpeed, color: ar.color });
  }
  // nearest tower body / live OUT portal with an .hp field (for caravan arrows to damage directly)
  function nearestTowerTarget(e, range) {
    let best = null, bd = range == null ? Infinity : range;
    for (const t of state.towers) {
      if (t.building || t.hp <= 0) continue;
      const d = dist(e.x, e.y, t.x, t.y); if (d <= bd) { bd = d; best = t; }
      if (t.out && t.out.hp > 0) { const d2 = dist(e.x, e.y, t.out.x, t.out.y); if (d2 <= bd) { bd = d2; best = t.out; } }
    }
    return best;
  }

  function nearestEnemyInZone(f) {
    const S = state.combat;
    let best = null, bd = Infinity;
    for (const e of S.enemies) {
      if (dist(e.x, e.y, f.ax, f.ay) > f.leash) continue;   // outside the leash/aura
      const d = dist(e.x, e.y, f.x, f.y);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  function clampToLeash(f) {
    const d = dist(f.x, f.y, f.ax, f.ay);
    if (d > f.leash) { const k = f.leash / d; f.x = f.ax + (f.x - f.ax) * k; f.y = f.ay + (f.y - f.ay) * k; }
  }

  // Extra melee stand-off vs BIG slam bruisers (Trolls): their SPRITE is far larger than
  // their collision radius, so melee elves would walk under it and vanish. Stop them at the
  // troll's visible body edge instead — but still INSIDE its slam reach, so the troll still
  // slams them and the fight is unchanged. Scales with the troll's sprite size. Returns 0 for
  // everything else (grunts keep engaging at their normal range so they still get blocked).
  function enemyStandoff(tgt) {
    if (!tgt.def || !tgt.def.slam) return 0;
    const key = tgt.def.sprite || 'troll';
    const esc = (window.ELSpriteCfg && window.ELSpriteCfg.enemyScale && window.ELSpriteCfg.enemyScale[key]) || 4;
    const bodyR = tgt.def.radius * esc * 0.35;          // ~ visible sprite-body radius
    return Math.min(bodyR, tgt.def.slam.radius - 8);    // never beyond slam reach
  }

  function updateFighters(dt) {
    const S = state.combat;
    const rangerReachMult = 1;   // ranger bow reach is fixed now (Market AoE buff removed)
    for (const f of S.fighters) {
      const st = f.st;

      // Troll-slam stun: count it down. While stunned the elf can't ATTACK (its atk
      // cooldown won't fire below), though it still holds position / gets pushed.
      if (f.stunCd > 0) f.stunCd -= dt;

      // IN TRANSIT (galloping to a fresh flag / teleporting home): ignore everything
      // until arrival, then resume normal behavior (§9.4 / §9.3).
      if (f.transit) {
        const d = dist(f.x, f.y, f.hx, f.hy);
        if (d <= 5) { f.transit = false; }
        else { const k = (st.speed * 1.5 * dt) / d; f.x += (f.hx - f.x) * k; f.y += (f.hy - f.y) * k; }
        resolveCollision(f, ELF_R, null, true);  // wall-blocked only (rangers can't cross until a gate falls; no tower pinch)
        continue;
      }

      const tgt = nearestEnemyInZone(f);
      f._tgt = tgt || null;        // remembered so the sprite can face its target while firing

      // DARK "Doom Mark": on a long per-elf cooldown, brand the nearest enemy (one live mark each).
      // Detonates after a fuse (see combatTick) for 1/10 the OUT blast, scaled by THIS elf's dmg
      // bonuses (legion level + Market + Shrine via legionDmgMult, plus its guard-damage bonus).
      if (f.legionKey === 'dark') {
        const dm = C.doomMark;
        if (f.doomCd == null) f.doomCd = Math.random() * dm.recastSec;   // stagger first casts so they don't all fire at once
        f.doomCd -= dt;
        if (f.doomCd <= 0 && tgt && !tgt.doom) {
          const dmg = C.outExplodeBase * dm.dmgFrac * legionDmgMult(f.level, 'dark') * (1 + (f.guardDmg || 0));
          tgt.doom = { at: S.t + dm.fuseSec, dmg, r: dm.radius };
          f.doomCd = dm.recastSec;
        }
      }
      if (tgt) {
        const baseReach = (st.mode === 'ranged' ? st.range : st.meleeReach) * (f.legionKey === 'ranger' ? rangerReachMult : 1);
        // melee: keep clear of a big troll's sprite (stand at its edge), else the base reach
        const reach = st.mode === 'ranged' ? baseReach : Math.max(baseReach, enemyStandoff(tgt));
        const d = dist(f.x, f.y, tgt.x, tgt.y);
        if (d <= reach) {
          if (f.stunCd > 0) continue;                 // stunned by a Troll slam → can't attack
          f.atkCd -= dt;
          if (f.atkCd <= 0) { f.atkCd = st.rate / (1 + mkt(f.legionKey).spd + blessing(f.legionKey)); elfAttack(f, tgt, st); }
        } else {
          const k = (st.speed * dt) / d;
          f.x += (tgt.x - f.x) * k; f.y += (tgt.y - f.y) * k;
          clampToLeash(f);
          resolveCollision(f, ELF_R, null, true);
        }
      } else {
        // return to home formation slot
        const d = dist(f.x, f.y, f.hx, f.hy);
        if (d > 2) { const k = Math.min(1, (st.speed * dt) / d); f.x += (f.hx - f.x) * k; f.y += (f.hy - f.y) * k; resolveCollision(f, ELF_R, null, true); }
      }
    }
  }

  /* =========================================================================
     LIVE DIRECTION TOOLS (§9.4 Ranger flag · §9.3 Dark teleport Out)
     ====================================================================== */

  // RANGER FLAG — drop: loose rangers gallop to the flag and hold its AoE.
  function dropFlag(x, y) {
    const S = state.combat;
    // no-flag dead zones (top band + side margins) — reject, keep the flag armed for another tap
    if (inNoBuildZone(x, y)) { showBanner('Flag: that spot is a no-drop zone.'); return; }
    S.flagPlacing = false;
    // Flag AoE == the rangers' actual bow REACH, so the circle shows exactly how far they
    // can shoot (no wasted range). Both use elf.ranger.range × (1 + Market "Focus" AoE buff),
    // so the buff grows the flag and the reach together and they stay matched. (The Ranger
    // legion builds no tower, so this is what that AoE buff scales.)
    const aoe = CONFIG.COMBAT.elf.ranger.range;   // flag AoE = bow reach, fixed (no Market AoE buff)
    S.flag = { x, y, aoe };
    const rangers = S.fighters.filter((f) => f.legionKey === 'ranger' && f.src.kind === 'loose');
    rangers.forEach((f, i) => {
      // BLOB to the CENTER of the flag (tight cluster, NOT a ring on the AoE edge — that edge
      // overlaps walls/gates and snags them). They still attack anything within the AoE (leash).
      const a = i * 2.399963;                       // golden angle → even tiny spread
      const r = Math.min(aoe * 0.12, Math.sqrt(i) * 5);   // small radius → stays near center
      f.ax = x; f.ay = y; f.leash = aoe;
      f.hx = x + Math.cos(a) * r; f.hy = y + Math.sin(a) * r;
      f.transit = true;                 // gallop there, ignoring enemies en route
    });
    document.getElementById('flagHint').classList.remove('show');
    hideBanner(); updateFlagBtn(); draw();
  }

  // RANGER FLAG — lift: rangers stop attacking and ride home (ignore enemies en route).
  function liftFlag() {
    const S = state.combat;
    S.flag = null;
    for (const f of S.fighters) {
      if (f.legionKey === 'ranger' && f.src.kind === 'loose') {
        f.ax = f.ax0; f.ay = f.ay0; f.leash = f.leash0;
        f.hx = f.hx0; f.hy = f.hy0; f.transit = true;
      }
    }
    updateFlagBtn(); draw();
  }

  // DARK TELEPORT OUT — deploy: assigned dark elves appear at point B and hold it.
  // Costs 1 dark-elf life per deploy (§9.3) — we remove one assigned fighter.
  // OUT freeze-nova: while an OUT portal is within its `hazeUntil` window (3s after deploy), its
  // AoE freezes any enemy inside it (or entering) for outHaze.freezeSec, turning them purple.
  // No stacking — an already-frozen enemy is skipped (a NEW OUT cast can re-freeze it later).
  function applyOutHaze() {
    const S = state.combat;
    const aoe = CONFIG.RADII.darkOutAoE, fz = C.outHaze.freezeSec;
    for (const t of state.towers) {
      const o = t.out;
      if (!o || o.hp <= 0 || !(o.hazeUntil > S.t)) continue;       // only during the live window
      for (const e of S.enemies) {
        if (e.frozenCd > 0) continue;                              // don't stack on a frozen enemy
        if (dist(e.x, e.y, o.x, o.y) <= aoe) { e.frozenCd = fz; e.hazeFrozen = true; }
      }
    }
  }

  // Where an OUT portal may be summoned: a lane road NORTH of the gates, or a broken-gate gap.
  // NEVER south of the gates (the base). Returns true if the tap point is legal.
  function outDeployValid(x, y) {
    const Z = CONFIG.ZONES, laneW = (i) => (CONFIG.LANES.widths && CONFIG.LANES.widths[i]) || CONFIG.LANES.width;
    if (inNoBuildZone(x, y)) return false;   // top band + left/right edge dead zones
    const onLane = y > 60 && y < Z.wall.y0 && CONFIG.LANES.centersX.some((cx, i) => Math.abs(x - cx) < laneW(i) / 2);
    const inBrokenGate = y >= Z.wall.y0 && y <= Z.wall.y1 &&
      state.gates.some((g) => g.hp <= 0 && Math.abs(x - g.x) < (g.w || CONFIG.GATE.width) / 2);
    return onLane || inBrokenGate;
  }

  function deployOut(tower, x, y) {
    const S = state.combat;
    // OUT can only land on a lane (north of the gates) or a fallen-gate gap — not the base.
    if (!outDeployValid(x, y)) { showBanner('Out portal: tap a lane or a broken gate (north of the gates).'); return; }
    S.outPlacing = null;
    const cost = C.outDeployCost || 1;
    const squad = S.fighters.filter((f) => f.src.kind === 'assigned' && f.src.towerId === tower.id && f.hp > 0);
    // Lv1000 SPECIAL "Out cost: loose 1st" — pay the toll from LOOSE dark elves first, then from
    // this tower's assigned guards (so the guards survive to man the OUT). Otherwise the toll comes
    // only from this tower's guards.
    const looseFirst = legionUltimate('dark');
    const loose = looseFirst ? S.fighters.filter((f) => f.legionKey === 'dark' && f.src.kind === 'loose' && f.hp > 0) : [];
    if ((looseFirst ? loose.length + squad.length : squad.length) < cost) {
      showBanner(looseFirst ? `Need ${cost} Dark elves to deploy Out (loose or this tower's guards).`
                            : `Need ${cost} assigned Dark elves to deploy Out.`);
      return;
    }
    // pay the toll (sacrificed, not enemy kills): loose dark first (killed in place), then guards
    let remaining = cost;
    for (let i = 0; i < loose.length && remaining > 0; i++) { loose[i].sacrificed = true; loose[i].hp = 0; remaining--; }
    for (let i = 0; i < remaining; i++) { const toll = squad.shift(); toll.sacrificed = true; toll.hp = 0; }
    // The OUT portal is a real, destructible structure (same HP as its IN tower, incl. the
    // legion-level HP bump) so it collides and can be attacked. Destroyed → squad teleports home.
    // hazeUntil: a 3s "freeze nova" window starts now (see applyOutHaze).
    const outMax = tower.maxHP || CONFIG.TOWERS.in.maxHP;
    tower.out = { x, y, hp: outMax, maxHP: outMax, hazeUntil: S.t + C.outHaze.duration };
    const aoe = CONFIG.RADII.darkOutAoE;
    squad.forEach((f, i) => {
      const a = (2 * Math.PI * i) / Math.max(1, squad.length);
      const r = Math.min(aoe - 12, 12 + i * 6);
      f.x = x; f.y = y;                  // appear at the Out tower (teleport, instant)
      f.ax = x; f.ay = y; f.leash = aoe;
      f.hx = x + Math.cos(a) * r; f.hy = y + Math.sin(a) * r;
      f.transit = false;
    });
    hideBanner(); draw();
  }

  // DARK TELEPORT OUT — recall: squad teleports back to the In tower's AoE.
  function recallOut(tower) {
    const S = state.combat;
    tower.out = null;
    for (const f of S.fighters) {
      if (f.src.kind === 'assigned' && f.src.towerId === tower.id) {
        f.x = f.ax0; f.y = f.ay0;
        f.ax = f.ax0; f.ay = f.ay0; f.leash = f.leash0;
        f.hx = f.hx0; f.hy = f.hy0; f.transit = false;
      }
    }
    draw();
  }

  // A destroyed OUT portal explodes (STOCK from level 0). Damage = outExplodeBase × the Dark
  // legion's tower-damage multiplier (legion level + Market + Shrine + milestone all fold in
  // via legionDmgMult). Blast radius = the OUT's own AoE ring (darkOutAoE).
  function outExplode(o, tower) {
    const S = state.combat; if (!S) return;
    const dark = state.portals.find((p) => p.key === 'dark');
    // +1% per dark guard on the source tower (up to +20%), same as the dark elves' attack bonus.
    const dmg = (C.outExplodeBase || 100) * legionDmgMult(effectiveLevel(dark), 'dark') * (1 + guardDmgBonus(tower));
    const radius = CONFIG.RADII.darkOutAoE;
    for (const e of S.enemies) if (dist(e.x, e.y, o.x, o.y) <= radius) e.hp -= dmg;
    S.flashes.push({ ring: true, x: o.x, y: o.y, r: radius, life: 0.35, color: '#c99bff' });
  }

  // DARK "Doom Mark" detonation: a big AoE that damages every enemy in `radius`, with a light-purple
  // EXPANDING ring FX. `dmg` was computed at cast time (1/10 the OUT blast, scaled by the caster's
  // dmg bonuses) and stored on the mark, so it reflects the Dark legion's power when it was cast.
  function detonateDoom(x, y, dmg, radius) {
    const S = state.combat; if (!S) return;
    for (const e of S.enemies) if (dist(e.x, e.y, x, y) <= radius) e.hp -= dmg;
    S.flashes.push({ ring: true, expand: true, x, y, r: radius, life: 0.45, life0: 0.45, color: '#d9a8ff' });
  }

  // A destroyed PORTAL detonates: radius = its leash ring, damage = 10× a Dark OUT explosion
  // scaled by THIS portal's own legion power. Then the portal is removed for the rest of the game.
  function portalExplode(p) {
    const S = state.combat; if (!S) return;
    const dmg = 10 * (C.outExplodeBase || 6000) * legionDmgMult(effectiveLevel(p), p.key);
    const radius = CONFIG.PORTAL.leashRadius;
    for (const e of S.enemies) if (dist(e.x, e.y, p.x, p.y) <= radius) e.hp -= dmg;
    S.flashes.push({ ring: true, x: p.x, y: p.y, r: radius, life: 0.6, color: (p.legion && p.legion.accent) || '#fff' });
  }

  // Flag toggle button (drop ↔ lift)
  function updateFlagBtn() {
    const b = document.getElementById('flagBtn');
    if (!state.combat) { b.style.display = 'none'; return; }
    b.textContent = state.combat.flag ? '🚩 Lift' : '🚩 Flag';
    b.style.background = state.combat.flagPlacing ? '#5a2030' : '#2b1a4a';
  }
  document.getElementById('flagBtn').onclick = () => {
    const S = state.combat; if (!S) return;
    if (S.flag) { liftFlag(); return; }
    S.flagPlacing = !S.flagPlacing;
    S.outPlacing = null;
    document.getElementById('flagHint').classList.toggle('show', S.flagPlacing);
    updateFlagBtn();
  };

  function elfAttack(f, tgt, st) {
    const dmg = st.dmg * legionDmgMult(f.level, f.legionKey) * (1 + (f.guardDmg || 0));
    if (st.mode === 'ranged' && st.projSpeed > 0) {
      // skyStrike (rangers): arrow falls from the sky straight onto the target, so the
      // shot ignores walls/towers/units between shooter and target. We spawn it ABOVE
      // the target and let it home in — visually a top-down plunge, mechanically un-blockable.
      if (st.skyStrike) {
        // Ranger sky-arrow: spawn WAY up directly above the target → rains straight down on its head,
        // clearing every obstruction. Thin black arrow; ~flameChance carry a bright flaming tip.
        const RS = C.rangerSky || { height: 680, speedMul: 1.7, flameChance: 0.2, arrowLen: 30 };
        state.combat.projectiles.push({ x: tgt.x, y: tgt.y - RS.height, tgt, dmg, speed: st.projSpeed * RS.speedMul,
          color: '#0c0c0c', sky: true, arrow: true, len: RS.arrowLen, flame: Math.random() < RS.flameChance });
      } else {
        state.combat.projectiles.push({ x: f.x, y: f.y, tgt, dmg, speed: st.projSpeed, color: st.color });
      }
    } else {
      tgt.hp -= dmg;                                   // melee + hitscan mages = instant
      state.combat.flashes.push({ x1: f.x, y1: f.y, x2: tgt.x, y2: tgt.y, life: 0.1, color: st.color });
    }
    // SOLDIER "Open Wounds": every Soldier-elf hit applies a stacking bleed (% of this hit).
    if (f.legionKey === 'soldier') applyBleed(tgt, dmg);
    // PERKS for High elves ASSIGNED to a tower, based on WHICH tower they guard. The buff
    // PERSISTS for the rest of the night even if the tower is destroyed (we key off the
    // type stored on the fighter, not a live tower lookup), so the elves fight on as if it
    // were still standing.
    //  • Lightning tower → chance for a bonus +mult× strike (lightning crit)
    //  • Cold-Storm tower → +1 freeze stack every Nth attack
    if (f.legionKey === 'high' && f.src.kind === 'assigned') {
      const type = f.src.towerType;
      if (type === 'lightning') {
        const cr = C.elfTowerBuff.lightningCrit;
        if (Math.random() < cr.chance) {
          tgt.hp -= dmg * cr.mult;
          state.combat.flashes.push({ x1: f.ax, y1: f.ay, x2: tgt.x, y2: tgt.y, life: 0.16, color: '#ffd24a' });
        }
      } else if (type === 'cold') {
        // High elf at a Cold-Storm tower: 1 chill stack every Nth of its own attacks.
        const every = C.elfTowerBuff.coldFreeze.highElfChillEvery || 1;
        f.coldHits = (f.coldHits || 0) + 1;
        if (f.coldHits >= every) { f.coldHits = 0; applyColdStack(tgt); }
      }
    }
  }

  function updateTowers(dt) {
    const S = state.combat;
    for (const t of state.towers) {
      if (t.building || t.hp <= 0) continue;

      // ARCHER REGEN AURA: an ALIVE Archer tower heals EVERY elf (any legion) in its aura by
      // pctPerSec of that elf's MAX hp each second. Per-tower, so overlapping Archer auras
      // STACK the heal on the same elf (5 towers = 25%/sec).
      // SOLDIER ULT (Lv1000): double the Archer regen rate.
      const heal = C.elfTowerBuff.archerHeal.pctPerSec * (legionUltimate('soldier') ? 2 : 1);
      if (t.type === 'archer' && heal > 0) {
        const aura = towerAura(t);
        for (const f of S.fighters) {
          if (f.hp >= f.maxHp) continue;
          if (dist(f.x, f.y, t.x, t.y) <= aura) f.hp = Math.min(f.maxHp, f.hp + f.maxHp * heal * dt);
        }
      }

      const atk = C.towerAtk[t.type];
      if (!atk || atk.mode === 'none') continue;
      const lvl = effectiveLevel(state.portals.find((p) => p.key === t.legionKey));
      const scale = (1 + C.garrisonPctPer * t.garrison) * (1 + guardDmgBonus(t)) * legionDmgMult(lvl, t.legionKey);
      const aura = towerAura(t);
      const fireRate = (r) => r / (1 + mkt(t.legionKey).spd + blessing(t.legionKey));   // Market + Shrine attack-speed
      t.atkCd -= dt;

      if (atk.mode === 'aoe') {                        // Cold-Storm: hit ALL ground in aura
        if (t.atkCd <= 0) {
          t.atkCd = fireRate(atk.rate);
          let hit = false;
          for (const e of S.enemies) if (dist(e.x, e.y, t.x, t.y) <= aura) {
            e.hp -= atk.dmg * scale; aggroOnTower(e, t); applyColdStack(e);   // +1 freeze stack
            hit = true;
          }
          if (hit) S.flashes.push({ ring: true, x: t.x, y: t.y, r: aura, life: 0.18, color: '#7fd4ff' });
        }
      } else {                                          // Lightning (hitscan) / Archer (arrow)
        if (t.atkCd <= 0) {
          let tgt = null, bd = Infinity;
          for (const e of S.enemies) { const d = dist(e.x, e.y, t.x, t.y); if (d <= aura && d < bd) { bd = d; tgt = e; } }
          if (tgt) {
            t.atkCd = fireRate(atk.rate);
            // tag the source tower so the hit makes the enemy retaliate (arrow tags on impact)
            if (atk.mode === 'arrow') S.projectiles.push({ x: t.x, y: t.y, tgt, dmg: atk.dmg * scale, speed: atk.projSpeed, color: '#cdeccd', srcTower: t, bleed: t.type === 'archer' });
            else { tgt.hp -= atk.dmg * scale; aggroOnTower(tgt, t); S.flashes.push({ x1: t.x, y1: t.y, x2: tgt.x, y2: tgt.y, life: 0.12, color: atk.airFirst ? '#ffd24a' : '#fff' }); }
          }
        }
      }
    }
  }

  // Gates auto-fire: each STANDING gate lobs a single beefy projectile at the nearest
  // enemy within range on its cooldown. Un-leveled, no garrison — the early-game defense
  // before any towers exist. All numbers live in CONFIG.GATE.atk.
  function updateGates(dt) {
    const S = state.combat;
    const ga = CONFIG.GATE.atk;
    if (!ga) return;
    for (const g of state.gates) {
      if (g.hp <= 0) continue;                          // destroyed gates don't shoot
      g.atkCd -= dt;
      if (g.atkCd > 0) continue;
      let tgt = null, bd = Infinity;
      for (const e of S.enemies) { const d = dist(e.x, e.y, g.x, g.y); if (d <= ga.range && d < bd) { bd = d; tgt = e; } }
      if (tgt) {
        g.atkCd = ga.rate;
        S.projectiles.push({ x: g.x, y: g.y, tgt, dmg: ga.dmg * gateDmgMult(), speed: ga.projSpeed, color: ga.color });
      }
    }
  }

  function updateProjectiles(dt) {
    const S = state.combat;
    for (const pr of S.projectiles) {
      // Target died → ORPHAN the arrow: keep falling to its last spot to finish the animation (lands
      // on the ground, deals NO damage). Otherwise home in on the live target normally.
      if (!pr.orphan && (!pr.tgt || pr.tgt.hp <= 0)) { pr.orphan = true; pr.lx = pr.tgt ? pr.tgt.x : pr.x; pr.ly = pr.tgt ? pr.tgt.y : pr.y; }
      const gx = pr.orphan ? pr.lx : pr.tgt.x, gy = pr.orphan ? pr.ly : pr.tgt.y;
      const d = dist(pr.x, pr.y, gx, gy);
      if (d <= 10) {
        if (!pr.orphan) { pr.tgt.hp -= pr.dmg; if (pr.srcTower) aggroOnTower(pr.tgt, pr.srcTower); if (pr.bleed) applyBleed(pr.tgt, pr.dmg); }
        pr.dead = true;
      } else { const k = (pr.speed * dt) / d; pr.x += (gx - pr.x) * k; pr.y += (gy - pr.y) * k; }
    }
    S.projectiles = S.projectiles.filter((pr) => !pr.dead);
  }

  // Write survivors back to portals/towers, then run the normal dawn resolution.
  function finishCombat(gameOver) {
    const S = state.combat;
    if (!S) return;
    if (S.raf) cancelAnimationFrame(S.raf);

    // recount survivors by source. Assigned elves whose tower was DESTROYED (no longer in
    // state.towers) are ORPHANED — they return to their portal as loose elves next day.
    const aliveTowers = new Set(state.towers.filter((t) => !t.building).map((t) => t.id));
    const initialFighters = S.fighters0 || S.fighters.length;   // for the casualty tally
    const looseCount = {}, assignedCount = {}, orphanLoose = {}, rangerGuardCount = {};
    for (const f of S.fighters) {
      if (f.src.kind === 'loose') looseCount[f.src.portalKey] = (looseCount[f.src.portalKey] || 0) + 1;
      else if (f.src.kind === 'rangerguard') {
        // Ranger guards: survivors on a LIVE tower stay; if the tower died, they return to loose.
        if (aliveTowers.has(f.src.towerId)) rangerGuardCount[f.src.towerId] = (rangerGuardCount[f.src.towerId] || 0) + 1;
        else orphanLoose.ranger = (orphanLoose.ranger || 0) + 1;
      }
      else if (aliveTowers.has(f.src.towerId)) assignedCount[f.src.towerId] = (assignedCount[f.src.towerId] || 0) + 1;
      else orphanLoose[f.legionKey] = (orphanLoose[f.legionKey] || 0) + 1;   // tower gone → back to loose
    }
    const maxLoose = CONFIG.RULES.maxLoosePerPortal;
    for (const p of state.portals) {
      p.loose = Math.min((looseCount[p.key] || 0) + (orphanLoose[p.key] || 0), maxLoose);
    }
    for (const t of state.towers) {
      if (t.building) continue;
      // Clamp to caps as a safety net: if two towers ever shared an id, the survivor count would
      // be the SUM of both — clamping stops that from snowballing past the limit each night.
      if (t.assigned) t.assigned = Math.min(assignedCount[t.id] || 0, guardCap(t));
      if (t.rangerGuard) t.rangerGuard = Math.min(rangerGuardCount[t.id] || 0, CONFIG.RANGER_GUARD_CAP);
    }
    // Dawn-report combat breakdown — per-type losses, ZERO stats omitted (skip the line).
    const rl = [];
    for (const key of ['high', 'soldier', 'dark', 'ranger']) {
      const n = S.elfDeaths[key] || 0;
      if (n > 0) rl.push(`${CONFIG.LEGIONS[key].name} slain: ${n}`);
    }
    if (S.darkSacrificed > 0) rl.push(`${CONFIG.LEGIONS.dark.name} sacrificed: ${S.darkSacrificed}`);
    for (const type in CONFIG.TOWERS) {
      const n = S.towerDeaths[type] || 0;
      if (n > 0) rl.push(`${CONFIG.TOWERS[type].name} tower${n === 1 ? '' : 's'} destroyed: ${n}`);
    }
    state._combatSummary = rl;     // array of lines (empty → nothing shown for a loss-free fight)
    state.combat = null;
    for (const t of state.towers) t.out = null;   // teleport Outs are live-only
    document.getElementById('speedBtn').style.display = 'none';
    document.getElementById('flagBtn').style.display = 'none';
    document.getElementById('flagHint').classList.remove('show');
    hideBanner();

    if (gameOver) { showDefeat(); return; }
    endNight();
  }

  // Speed toggle (1x → 2x → 3x → 1x)
  const speedBtn = document.getElementById('speedBtn');
  function updateSpeedBtn() { speedBtn.textContent = (state.combat ? state.combat.speed : 1) + '×'; }
  speedBtn.onclick = () => {
    if (!state.combat) return;
    const arr = C.speeds, i = arr.indexOf(state.combat.speed);
    state.combat.speed = arr[(i + 1) % arr.length];
    updateSpeedBtn();
  };

  /* Live build-order number for a Teleport In tower, among ALL standing (hp>0)
     In towers, ordered by when they were built (id). Destroying an In tower makes
     every later one slide down a number, so the labels stay 1..N with no gaps. */
  function inTowerNumber(tower) {
    const ins = state.towers
      .filter((t) => CONFIG.TOWERS[t.type].ignoreRules && t.hp > 0)
      .sort((a, b) => a.id - b.id);
    return ins.indexOf(tower) + 1;   // 0 → not found (e.g. destroyed) → falsy
  }

  /* The small "IN"/"OUT" tracking badge — a slightly smaller sibling of the portal
     loose-elf counter, centered on the tower just below the IN/OUT word. */
  function drawTeleportBadge(cx, cy, num) {
    if (!num) return;
    const r = 22;                              // portal counter is 30; this is a touch smaller
    ctx.fillStyle = 'rgba(18,18,18,0.92)';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = hexToRGBA('#c99bff', 0.95); ctx.lineWidth = 3; ctx.stroke();
    text(`${num}`, cx, cy, 28, '#fff');
  }

  /* Draw a Dark teleport tower body (the diamond + IN/OUT word + number badge).
     Used for the live OUT portal so it's an exact copy of the IN tower, and shared
     by the IN tower draw so the two always match. */
  function drawTeleportTower(x, y, label, num) {
    const def = CONFIG.TOWERS.in, L = CONFIG.LEGIONS.dark, s = 34;
    ctx.save();
    ctx.translate(x, y); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = hexToRGBA(L.color, 0.95);
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 4;
    roundRect(-s, -s, s * 2, s * 2, 8); ctx.fill(); ctx.stroke();
    ctx.restore();
    text(label, x, y - 14, 24, def.glyphColor);   // IN / OUT word, upper half of the diamond
    drawTeleportBadge(x, y + 14, num);             // number just below the word
  }

  /* --- Draw combat entities (called from draw() when a fight is live) --- */
  // Per-unit facing + attack-flip for sprites (no effect on gameplay). Eases the
  // unit's heading toward its target (or its movement direction), and lights the
  // _attack frame for a short beat whenever its attack cooldown resets (= it just
  // struck). Returns { angle, attacking }. Stashes its own bookkeeping on the unit.
  const ATK_FLASH = 0.18;          // seconds the attack frame shows per strike
  // Sprite display sizes — mutable so they can be tuned live from the console, e.g.
  // ELSpriteCfg.elfSize = 110  ·  ELSpriteCfg.enemyScale.grunt = 6. elfSize = elf draw px;
  // an enemy's draw px = its def.radius × enemyScale[spriteKey] (per-type so grunt/troll size apart).
  // formationGap: explicit elf spacing in px (set to see/tune it); remove it (set null) to
  // go back to auto-spacing that scales with elfSize (~elfSize×0.40).
  window.ELSpriteCfg = window.ELSpriteCfg || { elfSize: 124, towerScale: 1.25, formationGap: 20,
    enemyScale: { grunt: 6.0, troll: 6.0, bosstroll: 6.0, caravan: 5.0, devil: 4.0 } };
  function spriteFacing(u, dt, tx, ty, restHeading) {
    const S = state.combat;
    const rest = (restHeading == null) ? Math.PI / 2 : restHeading;   // idle/default facing
    let th = (u._heading == null) ? rest : u._heading;
    if (tx != null && (tx !== u.x || ty !== u.y)) {
      th = Math.atan2(ty - u.y, tx - u.x);                      // face an explicit target
    } else {
      const dx = u.x - (u._px == null ? u.x : u._px);
      const dy = u.y - (u._py == null ? u.y : u._py);
      if (dx * dx + dy * dy > 0.09) th = Math.atan2(dy, dx);    // face movement
      else th = rest;                                          // idle → face the rest direction
    }
    if (u._heading == null) u._heading = th;
    let d = th - u._heading; d = Math.atan2(Math.sin(d), Math.cos(d));   // shortest turn
    u._heading += d * Math.min(1, 12 * dt);
    u._px = u.x; u._py = u.y;
    if (u._prevAtkCd != null && u.atkCd > u._prevAtkCd + 0.001) u._atkUntil = S.t + ATK_FLASH;
    u._prevAtkCd = u.atkCd;
    return { angle: u._heading, attacking: S.t < (u._atkUntil || 0) };
  }

  function drawCombat() {
    const S = state.combat; if (!S) return;
    const dt = Math.max(0, Math.min(0.05, S.t - (S._lastDrawT == null ? S.t : S._lastDrawT)));
    S._lastDrawT = S.t;

    // Dark teleport Out markers: an exact copy of the In tower (diamond + "OUT" +
    // matching number badge), plus the AoE ring and the link line to its In tower.
    for (const t of state.towers) {
      if (!t.out) continue;
      const num = inTowerNumber(t);
      ctx.strokeStyle = 'rgba(201,155,255,0.5)'; ctx.setLineDash([6, 8]); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(t.out.x, t.out.y); ctx.stroke(); ctx.setLineDash([]);
      // AoE ring (the Out tower's effect/leash zone). During the freeze-nova window it glows
      // a 50%-opacity purple haze instead of the faint normal fill.
      const hazing = t.out.hazeUntil > S.t;
      ctx.fillStyle = hazing ? 'rgba(122,63,176,0.5)' : 'rgba(122,63,176,0.16)';
      ctx.strokeStyle = hazing ? 'rgba(180,90,230,1)' : 'rgba(201,155,255,0.9)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(t.out.x, t.out.y, CONFIG.RADII.darkOutAoE, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      drawTeleportTower(t.out.x, t.out.y, 'OUT', num);
      hpBar(t.out.x, t.out.y - 34 - 22, 68, 10, t.out.hp / t.out.maxHP, CONFIG.THEME.gateGood, CONFIG.THEME.gateLow);
    }

    // Out-placement prompt: a small flag-hint-style chip over the Dark portal's
    // nameplate, telling the player to tap a spot to summon the Out portal.
    if (S.outPlacing) {
      const dp = state.portals.find((p) => p.key === 'dark');
      if (dp) {
        const fs = 15;
        ctx.font = `bold ${fs}px -apple-system, "Segoe UI", Roboto, sans-serif`;
        const msg = `click summon out portal & (lose ${C.outDeployCost} dark elves)`;
        const w = ctx.measureText(msg).width + 22;
        const cy = dp.y + CONFIG.PORTAL.radius + 58;               // ~over the nameplate
        // center on the Dark portal, but clamp so the chip stays fully on-screen
        const cx = Math.max(w / 2 + 8, Math.min(VW - w / 2 - 8, dp.x));
        ctx.fillStyle = 'rgba(20,12,30,0.92)';
        roundRect(cx - w / 2, cy - 15, w, 30, 8); ctx.fill();
        ctx.strokeStyle = '#6cc24a'; ctx.lineWidth = 2; ctx.stroke();
        text(msg, cx, cy, fs, '#cdeccd');
      }
    }

    // Ranger flag (AoE + pole)
    if (S.flag) {
      ctx.fillStyle = 'rgba(176,176,176,0.14)'; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(S.flag.x, S.flag.y, S.flag.aoe || CONFIG.RADII.flagAoE, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(S.flag.x, S.flag.y + 14); ctx.lineTo(S.flag.x, S.flag.y - 22); ctx.stroke();
      ctx.fillStyle = '#d94a4a';
      ctx.beginPath(); ctx.moveTo(S.flag.x, S.flag.y - 22); ctx.lineTo(S.flag.x + 18, S.flag.y - 16); ctx.lineTo(S.flag.x, S.flag.y - 10); ctx.closePath(); ctx.fill();
    }

    // flashes (attack lines + AoE rings)
    for (const fl of S.flashes) {
      ctx.globalAlpha = Math.max(0, fl.life * 6);
      if (fl.ring) { const rr = fl.expand ? fl.r * (1 - Math.max(0, fl.life) / fl.life0) : fl.r; ctx.strokeStyle = fl.color; ctx.lineWidth = fl.expand ? 4 : 6; ctx.beginPath(); ctx.arc(fl.x, fl.y, rr, 0, Math.PI * 2); ctx.stroke(); }
      else { ctx.strokeStyle = fl.color; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(fl.x1, fl.y1); ctx.lineTo(fl.x2, fl.y2); ctx.stroke(); }
    }
    ctx.globalAlpha = 1;

    // fighters (live elves) — sprite (rotated to face its target, attack frame while
    // firing) when art is present, else the original procedural elf.
    for (const f of S.fighters) {
      const tg = (f._tgt && f._tgt.hp > 0) ? f._tgt : null;
      // elves rest facing NORTH (up) at night — turned to watch the incoming enemies
      const fc = spriteFacing(f, dt, tg ? tg.x : null, tg ? tg.y : null, -Math.PI / 2);
      if (!ELSprites.drawUnit(ctx, f.legionKey, f.x, f.y, fc.angle, fc.attacking, window.ELSpriteCfg.elfSize)) {
        drawElf(f.x, f.y, CONFIG.LEGIONS[f.legionKey]);
      }
      if (f.hp < f.maxHp) hpBar(f.x, f.y - 16, 22, 4, f.hp / f.maxHp, '#6cc24a', '#d9484a');
      if (f.stunCd > 0) text('✦', f.x, f.y - 20, 16, '#ffe27a');   // Troll-slam stun marker
    }

    // enemies — sprite (rotated to face its march/target, attack frame while striking)
    // when art is present and the enemy isn't frozen; else the original circle (which
    // also carries the freeze recolor). Slam ring + HP bar are always-on gameplay tells.
    for (const e of S.enemies) {
      const frozen = e.frozenCd > 0;
      const key = e.def.sprite || (e.def.slam ? 'troll' : 'grunt');
      // enemies rest facing SOUTH (down) — marching toward / striking the base
      const ec = spriteFacing(e, dt, null, null, Math.PI / 2);
      const esc = window.ELSpriteCfg.enemyScale;
      const escale = (esc && esc[key] != null) ? esc[key] : 4.0;
      const size = e.def.radius * escale;
      let drew = false;
      if (!frozen) {
        if (e.def.arrow) {           // CARAVAN: closed rolling body, or OPEN once it drops its gate
          drew = ELSprites.drawRaw(ctx, e.opened ? 'caravan_open' : 'caravan_closed', e.x, e.y, size, ec.angle);
        } else {
          drew = ELSprites.drawUnit(ctx, key, e.x, e.y, ec.angle, ec.attacking, size);
        }
      }
      if (!drew) {
        // procedural body — also the frozen recolor: PURPLE = OUT freeze-nova, white = Cold-Storm.
        ctx.fillStyle = frozen ? (e.hazeFrozen ? '#a04fd0' : '#eaf6ff') : e.def.color;
        ctx.strokeStyle = frozen ? (e.hazeFrozen ? '#d9a8ff' : '#9fd8ff') : 'rgba(0,0,0,0.6)'; ctx.lineWidth = e.def.slam ? 4 : 2;
        ctx.beginPath(); ctx.arc(e.x, e.y, e.def.radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        if (e.def.slam) {       // heavy inner core so the troll reads as a bruiser
          ctx.fillStyle = 'rgba(0,0,0,0.25)';
          ctx.beginPath(); ctx.arc(e.x, e.y, e.def.radius * 0.5, 0, Math.PI * 2); ctx.fill();
        }
      }
      // Slam-radius ring (troll + boss) — a gameplay tell, drawn with the sprite or circle alike.
      if (e.def.slam) {
        ctx.strokeStyle = 'rgba(200,155,255,0.35)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(e.x, e.y, e.def.slam.radius, 0, Math.PI * 2); ctx.stroke();
      }
      if (frozen) text('❄', e.x, e.y, 18, e.hazeFrozen ? '#6a1f9a' : '#3a6ea5');   // frost mark
      if (e.bleeding && !frozen) {   // "Open Wounds" bleed tell — a small red drip on the enemy
        ctx.fillStyle = '#c0202a';
        ctx.beginPath(); ctx.arc(e.x + e.def.radius * 0.5, e.y + e.def.radius * 0.5, Math.max(4, e.def.radius * 0.18), 0, Math.PI * 2); ctx.fill();
      }
      if (e.doom) {   // Doom Mark tell — a light-purple dot hovering above the enemy's head
        ctx.fillStyle = '#b66cff';
        ctx.beginPath(); ctx.arc(e.x, e.y - size * 0.4 - 24, 8, 0, Math.PI * 2); ctx.fill();
      }
      // HP bar sits above the SPRITE (scaled to its size), wider for the big units.
      const bw = Math.max(30, Math.min(size * 0.6, 160));
      hpBar(e.x, e.y - size * 0.4 - 10, bw, (size > 200 ? 8 : 4), e.hp / e.maxHp, '#6cc24a', '#d9484a');
      // Caravan self-destruct fuse: a countdown over it, going urgent-red in the final warnSec.
      if (e.def.arrow && e.fuse != null && !frozen) {
        const left = Math.max(0, e.fuse - S.t);
        const urgent = left <= ((e.def.selfDestruct && e.def.selfDestruct.warnSec) || 2);
        text(`💥 ${Math.ceil(left)}`, e.x, e.y - size * 0.4 - 36, urgent ? 34 : 26, urgent ? '#ff4a2a' : '#ffd24a');
      }
    }

    drawProjectiles();   // arrows/dots — in the combat layer, BEHIND the wall/gate/forest

    // explosion bursts (devil suicide + boss hammer) — the Explosion sprite, fading over ~0.5s
    for (const x of (S.explosions || [])) {
      const a = Math.max(0, x.life / x.max);
      if (!ELSprites.drawRaw(ctx, 'Explosion_Attack', x.x, x.y, x.r * 2.4, 0, a)) {
        ctx.fillStyle = `rgba(255,150,50,${a * 0.6})`;
        ctx.beginPath(); ctx.arc(x.x, x.y, x.r, 0, Math.PI * 2); ctx.fill();
      }
    }
    // (the "enemies slain" status is drawn by drawCombatStatus() as the TOPMOST canvas layer)
  }

  // Combat status (top-center): enemies slain so far this round. Drawn LAST so the forest canopies
  // and the night tint never bury it — it's the topmost canvas layer during a fight.
  function drawCombatStatus() {
    const S = state.combat; if (!S) return;
    roundRectFill(VW / 2 - 130, 36, 260, 64, 14, 'rgba(0,0,0,0.5)');
    text(`⚔ ${S.enemiesSlain} enem${S.enemiesSlain === 1 ? 'y' : 'ies'} slain`, VW / 2, 68, 28, '#fff');
  }

  /* --- Resolution report modal --- */
  function showReport(title, lines) {
    document.getElementById('reportTitle').textContent = title;
    document.getElementById('reportBody').innerHTML =
      lines.map((l) => `<div class="line${l.includes('quiet') ? ' muted' : ''}">${l}</div>`).join('');
    document.getElementById('report').classList.add('open');
  }
  document.getElementById('reportOk').onclick = () =>
    document.getElementById('report').classList.remove('open');

  /* =========================================================================
     SCREENS · MUSIC · MENU   (opening intro → main menu → game)
     ====================================================================== */

  // Music manager — one track at a time; switching stops the previous. Volume 0..1.
  // The Phaser shell (main.js) installs a Phaser-sound backend via useBackend(); once
  // it's in, all audio routes through Phaser, which unlocks Web Audio on the first
  // touch (the iOS fix). Until then (or standalone in a browser), an HTML5-Audio
  // fallback plays, and useBackend() hands off seamlessly with no double audio.
  const Music = (() => {
    const SRC = {
      menu: 'audio/menu.mp3',     // intro audio is baked into video/intro.mp4 (no separate track)
      day_calm: 'audio/day_calm.mp3', day_fight: 'audio/day_fight.mp3',
      night: 'audio/night.mp3', victory: 'audio/victory.mp3', defeat: 'audio/defeat.mp3',
    };
    const cache = {};
    let cur = null, curKey = null, vol = 0.7;
    const get = (k) => (cache[k] || (cache[k] = Object.assign(new Audio(SRC[k]), { preload: 'auto' })));
    function fbPreloadAll() { for (const k in SRC) { try { get(k).load(); } catch (e) {} } }
    function fbStart(a) {                            // robust play: tolerate a not-yet-loaded element
      try { a.currentTime = 0; } catch (e) {}        // setting currentTime pre-load can throw → ignore
      const p = a.play();
      if (p && p.catch) p.catch(() => { a.addEventListener('canplay', () => { a.play().catch(() => {}); }, { once: true }); });
    }
    function fbPlay(key, { loop = false, restart = false } = {}) {
      if (!SRC[key]) return;
      if (curKey === key && cur && !cur.paused && !restart) return;   // already playing this track
      fbStop();
      const a = get(key); a.loop = loop; a.volume = vol;
      cur = a; curKey = key;
      fbStart(a);
    }
    function fbStop() { if (cur) cur.pause(); cur = null; curKey = null; }

    let backend = null;       // Phaser sound backend (preferred when present)
    let intent = null;        // last play() request, so a late backend can resume it

    function play(key, opts = {}) {
      intent = { key, opts };
      if (backend) backend.play(key, opts); else fbPlay(key, opts);
    }
    function stop() {
      intent = null;
      if (backend) backend.stop(); else fbStop();
    }
    function setVolume(v) {
      vol = Math.max(0, Math.min(1, v));
      if (cur) cur.volume = vol;             // keep the fallback element in sync too
      if (backend) backend.setVolume(vol);
    }
    function getVolume() { return backend ? backend.getVolume() : vol; }
    function preloadAll() { if (backend) backend.preloadAll(); else fbPreloadAll(); }

    // Phaser shell hands its sound backend here: silence any early fallback track and
    // re-issue the current one through Phaser so the swap is seamless.
    function useBackend(b) {
      backend = b;
      try { b.setVolume(vol); } catch (e) {}
      fbStop();
      if (intent) b.play(intent.key, intent.opts);
    }

    return { play, stop, setVolume, getVolume, preloadAll, useBackend, get key() { return backend ? backend.key : curKey; } };
  })();

  // Only the active overlay shows; the game UI shows when screen === 'game'.
  function showScreen(s) {
    state.screen = s;
    document.getElementById('introScreen').style.display   = (s === 'intro')   ? 'flex' : 'none';
    document.getElementById('menuScreen').style.display    = (s === 'menu')    ? 'flex' : 'none';
    document.getElementById('victoryScreen').style.display = (s === 'victory') ? 'flex' : 'none';
    document.getElementById('defeatScreen').style.display  = (s === 'defeat')  ? 'flex' : 'none';
  }

  // In-game music for the day/night transitions.
  function gameDayMusic()   { if (state.screen === 'game') Music.play(isAttackNight() ? 'day_fight' : 'day_calm', { loop: true }); }
  function gameNightMusic() { if (state.screen === 'game') Music.play('night', { loop: true }); }

  /* --- SAVE SYSTEM (single slot, localStorage). We autosave the START of each day, so
     "Resume Game" / "Restart Day" both drop you back at the last dawn (before that day's
     planning). Config-object refs (a portal's `legion`, a task's object) are stored by key/id
     and re-linked on load. ------------------------------------------------------------- */
  const SAVE_KEY = 'elfLegionsSave', SAVE_VERSION = 2;
  const findTask = (portalKey, id) => (CONFIG.TASKS[portalKey] || []).find((t) => t.id === id) || null;
  const packAssigns = (arr) => (arr || []).map((a) => ({ ...a, task: a.task ? a.task.id : null }));
  const unpackAssigns = (arr, key) => (arr || []).map((a) => ({ ...a, task: findTask(key, a.task) })).filter((a) => a.task);

  function serializeState() {
    return {
      v: SAVE_VERSION, day: state.day, portalUsedToday: state.portalUsedToday, timeBlessing: state.timeBlessing, timeGiftDay: state.timeGiftDay, tacticianPath: state.tacticianPath,
      resources: { ...state.resources }, kills: state.kills, marketLevel: state.marketLevel,
      gates: state.gates.map((g) => ({ x: g.x, y: g.y, hp: g.hp, maxHP: g.maxHP, w: g.w })),
      towers: state.towers.filter((t) => !t.building).map((t) => ({ ...t, out: null, guards: undefined })),  // built towers only (guards = cosmetic entities, not saved)
      portals: state.portals.map((p) => ({
        key: p.key, hp: p.hp, maxHP: p.maxHP, baseMaxHP: p.baseMaxHP, dead: p.dead,
        portalLevel: p.portalLevel, legionLevel: p.legionLevel, loose: p.loose,
        assignments: packAssigns(p.assignments), away: packAssigns(p.away),
        market: { ...p.market }, blessingHp: p.blessingHp, blessingDmg: p.blessingDmg, blessingSpd: p.blessingSpd, shrineUses: p.shrineUses,
      })),
    };
  }
  function applySnapshot(s) {
    Object.assign(state, freshGameState());     // clean slate, then overlay the snapshot
    state.day = s.day; state.phase = 'day'; state.portalUsedToday = !!s.portalUsedToday; state.timeBlessing = !!s.timeBlessing;
    state.timeGiftDay = (s.timeGiftDay == null ? null : s.timeGiftDay);   // v0.8: one-use Time Blessing (old saves lack it → null = unused)
    state.tacticianPath = s.tacticianPath || null;                        // v0.8: Master Elf Tactician Path choice (old saves → null = unchosen)
    state.resources = { ...s.resources }; state.kills = s.kills || 0; state.marketLevel = s.marketLevel || 0;
    s.gates.forEach((sg, i) => { if (state.gates[i]) Object.assign(state.gates[i], sg, { atkCd: 0 }); });
    state.towers = (s.towers || []).map((t) => ({ ...t, out: null }));
    // Keep the tower-id counter AHEAD of every loaded id, so a newly-built tower can't reuse one
    // (an id collision made the dawn write-back double a tower's assigned/guard counts each night).
    for (const t of state.towers) if ((t.id || 0) > towerSeq) towerSeq = t.id;
    // Heal any over-cap counts a pre-fix corrupted save may carry, so a broken save self-repairs.
    for (const t of state.towers) {
      t.garrison = Math.min(t.garrison || 0, CONFIG.GARRISON_MAX);
      t.assigned = Math.min(t.assigned || 0, guardCap(t));
      t.rangerGuard = Math.min(t.rangerGuard || 0, CONFIG.RANGER_GUARD_CAP);
    }
    for (const sp of s.portals) {
      const p = state.portals.find((q) => q.key === sp.key); if (!p) continue;
      Object.assign(p, {
        hp: sp.hp, maxHP: sp.maxHP, baseMaxHP: sp.baseMaxHP, dead: !!sp.dead,
        portalLevel: sp.portalLevel, legionLevel: sp.legionLevel, loose: sp.loose,
        market: { ...sp.market }, blessingHp: sp.blessingHp, blessingDmg: sp.blessingDmg, blessingSpd: sp.blessingSpd, shrineUses: sp.shrineUses || 0,
        assignments: unpackAssigns(sp.assignments, sp.key), away: unpackAssigns(sp.away, sp.key),
      });
    }
  }
  function saveGame()   { try { localStorage.setItem(SAVE_KEY, JSON.stringify(serializeState())); } catch (e) {} }
  function deleteSave() { try { localStorage.removeItem(SAVE_KEY); } catch (e) {} }
  function readSave() {
    try {
      const raw = localStorage.getItem(SAVE_KEY); if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s || s.v !== SAVE_VERSION) { deleteSave(); return null; }   // stale/old format → ignore
      return s;
    } catch (e) { return null; }
  }
  function hasSave() { return !!readSave(); }

  // Load the save and drop into the game at that day's start (used by Resume Game + Restart Day).
  function loadGame() {
    const s = readSave(); if (!s) return;
    applySnapshot(s);
    showScreen('game');
    for (const t of state.towers) if (!t.building) refreshTowerHP(t);
    refreshGatesHP();
    for (const p of state.portals) refreshPortalHP(p);
    renderHUD(); draw();
    gameDayMusic();
  }

  // INTRO: tap to begin → play the intro VIDEO (music baked in) → on end, the main menu.
  // One asset / one clock = no image pop-in, no timer drift, audio always in sync.
  const INTRO = { menuFade: 2000 };
  let introDone = false, introWired = false;
  function startIntro() {
    introDone = false;
    try { new Image().src = 'img/menu_bg.png'; } catch (e) {}   // preload so the menu shows instantly
    showScreen('intro');
    document.getElementById('introTap').style.display = 'flex';
    document.getElementById('introSkip').style.display = 'none';
    const v = document.getElementById('introVideo');
    try { v.pause(); v.currentTime = 0; } catch (e) {}
  }
  function runIntroSequence() {                 // tap-to-begin → start the video (with sound)
    Music.preloadAll();                         // first gesture: warm every track (incl. the defeat sting)
    document.getElementById('introTap').style.display = 'none';
    document.getElementById('introSkip').style.display = 'block';
    const v = document.getElementById('introVideo');
    if (!introWired) { introWired = true; v.addEventListener('ended', finishIntro); }
    v.muted = false; v.volume = Music.getVolume(); v.currentTime = 0;
    const p = v.play();
    if (p && p.catch) p.catch(() => finishIntro());   // playback blocked → straight to the menu
  }
  function endIntro() {
    if (introDone) return; introDone = true;
    const v = document.getElementById('introVideo'); try { v.pause(); } catch (e) {}
    goToMenu();                                 // instant cut to the menu
  }
  const finishIntro = () => endIntro();         // video ended → menu
  const skipIntro   = () => endIntro();         // skip button → menu

  // MAIN MENU
  function updateMenuButtons() {
    const has = hasSave();
    document.getElementById('btnNewGame').style.display = has ? 'none' : 'block';
    document.getElementById('btnResume').style.display  = has ? 'block' : 'none';
    document.getElementById('btnRestart').style.display = has ? 'block' : 'none';
    document.getElementById('confirmPopup').style.display = 'none';
  }
  function goToMenu() {
    const m = document.getElementById('menuScreen');
    m.style.transition = 'none'; m.style.opacity = '1';    // INSTANT — no fade, no gap
    showScreen('menu');
    updateMenuButtons();
    Music.play('menu', { loop: false });
  }

  // NEW GAME — reset state and drop into the game.
  function newGame() {
    Object.assign(state, freshGameState());
    document.getElementById('menuScreen').style.opacity = '1';   // clear any leftover fade
    showScreen('game');
    saveGame();                                                   // autosave the Day 1 start
    renderHUD(); draw();
    gameDayMusic();
  }

  // SETTINGS (gear, day only) — music volume, Restart Day, Main Menu. Reuses the bottom sheet.
  function openSettingsSheet() {
    if (state.phase !== 'day' || state.combat || state.screen !== 'game') return;
    state.selected = null; state.pendingTask = null; state.selectedTower = null;
    document.getElementById('sheetAccent').style.background = '#b48ae0';
    document.getElementById('sheetTitle').textContent = 'SETTINGS';
    document.getElementById('sheetStats').innerHTML =
      `<span>🎵 Music</span><input id="musicSlider" type="range" min="0" max="100" value="${Math.round(Music.getVolume() * 100)}">`;
    document.getElementById('sheetAssigned').innerHTML = '';
    document.getElementById('stepper').classList.remove('open');
    const acts = document.getElementById('sheetActions'); acts.innerHTML = '';
    acts.appendChild(mkBtn('Restart Day', 'back to the start of today', { onClick: () => { closeSheet(); loadGame(); } }));
    acts.appendChild(mkBtn('Main Menu', 'leave to the title screen',   { onClick: () => { closeSheet(); goToMenu(); } }));
    document.getElementById('sheetNote').textContent = 'Day-only. Music: 0 = off, 100 = max.';
    themeSheet();
    const sl = document.getElementById('musicSlider');
    sl.oninput = () => { Music.setVolume(sl.value / 100); try { localStorage.setItem('elfLegionsVol', sl.value); } catch (e) {} };
  }
  document.getElementById('settingsBtn').onclick = () => { if (state.phase === 'day' && !state.combat && state.screen === 'game') openSettingsSheet(); };

  // TIME BLESSING sheet — portal-styled; a single OFF(purple)/ON(red) toggle. ON = 2× tower elf
  // cost but towers build instantly (no dawn wait). Unlocks once all legions are maxed (1000).
  function openTimeBlessingSheet() {
    if (state.phase !== 'day' || state.combat || !timeBlessingUnlocked() || timeBlessingConsumed()) return;
    state.selected = null; state.pendingTask = null; state.selectedTower = null;
    const on = !!state.timeBlessing;
    document.getElementById('sheetAccent').style.background = on ? '#e06a6a' : '#b48ae0';
    document.getElementById('sheetTitle').textContent = 'TIME BLESSING';
    document.getElementById('sheetStats').innerHTML = `<span>Status: <b>${on ? 'ON' : 'OFF'}</b></span>`;
    document.getElementById('sheetAssigned').innerHTML = '';
    document.getElementById('stepper').classList.remove('open');
    const acts = document.getElementById('sheetActions'); acts.innerHTML = '';
    const btn = document.createElement('button');
    btn.className = 'tbToggle' + (on ? ' on' : '');
    btn.innerHTML = `Time Blessing<span class="sub">${on ? 'ON' : 'OFF'}</span>`;
    btn.onclick = () => {
      state.timeBlessing = !state.timeBlessing;
      // ONE-USE: the FIRST time it's switched on, lock today as its last day (button gone tomorrow).
      if (state.timeBlessing && state.timeGiftDay == null) state.timeGiftDay = state.day;
      openTimeBlessingSheet(); renderHUD(); draw();
    };
    acts.appendChild(btn);
    const spent = state.timeGiftDay === state.day;   // already activated today → remind it's the last day
    document.getElementById('sheetNote').textContent = spent
      ? '⏳ SPENT — today is its LAST day; the button is gone tomorrow. 2× elf cost while ON; towers build instantly (no dawn wait). Tower actions cannot be undone.'
      : '⏳ ONE USE: switching it on makes TODAY the last day you can use it — the button is gone tomorrow. 2× elf cost while ON; towers build instantly (no dawn wait). Tower actions cannot be undone.';
    themeSheet();
  }
  document.getElementById('timeBlessingBtn').onclick = () => { if (state.phase === 'day' && !state.combat && timeBlessingUnlocked() && !timeBlessingConsumed()) openTimeBlessingSheet(); };

  // MASTER ELF TACTICIAN PATH sheet — a permanent one-time fork between two endgame builds. Picking
  // either applies it at once (effects read live from state.tacticianPath) and removes the option.
  function openTacticianSheet() {
    if (state.phase !== 'day' || state.combat || !tacticianUnlocked()) return;
    state.selected = null; state.pendingTask = null; state.selectedTower = null; state.pendingRangerGuard = false;
    document.getElementById('sheetAssigned').innerHTML = '';
    document.getElementById('stepper').classList.remove('open');
    document.getElementById('sheetAccent').style.background = '#f0c040';
    document.getElementById('sheetTitle').textContent = 'Master Elf Tactician Path';
    document.getElementById('sheetStats').innerHTML = '<span>Choose ONE path — permanent.</span>';
    const acts = document.getElementById('sheetActions'); acts.innerHTML = '';
    const T = CONFIG.TACTICIAN;
    acts.appendChild(mkBtn('Advance Path', `+${T.advance.towerPoints} Tower Points · ${T.advance.activation} elves per portal activation`,
      { primary: true, onClick: () => choosePath('advance') }));
    acts.appendChild(mkBtn('Fortify Path', `+${T.fortify.guardBonus} Legion elves per tower · ${T.fortify.activation} elves per portal activation`,
      { onClick: () => choosePath('fortify') }));
    document.getElementById('sheetNote').textContent =
      'A one-time choice. Picking a path applies it permanently and removes this option.';
    themeSheet();
  }
  function choosePath(which) {
    if (state.tacticianPath || !tacticianUnlocked()) return;
    state.tacticianPath = which;          // effects are read live (guardCap / towerPointsTotal / activationYield), so they apply at once and survive a reload via the save
    closeSheet(); renderHUD(); draw();
  }
  document.getElementById('tacticianBtn').onclick = () => { if (state.phase === 'day' && !state.combat && tacticianUnlocked()) openTacticianSheet(); };

  // VICTORY — survived night 30. Victory image fades in over 3s; song LOOPS; hold until Main Menu.
  function showVictory() {
    deleteSave();                                    // a win clears the save
    showScreen('victory');
    Music.play('victory', { loop: true });
    const img = document.getElementById('victoryImg');
    img.style.transition = 'none'; img.style.opacity = '0';
    void img.offsetWidth;
    img.style.transition = 'opacity 3000ms ease-in';
    img.style.opacity = '1';
  }
  // DEFEAT — all portals fell. Stop the night song; play the defeat song ONCE (no loop).
  function showDefeat() {
    deleteSave();                                    // a loss clears the save
    showScreen('defeat');
    Music.play('defeat', { loop: false });
  }

  // Wire intro / menu / end-screen controls.
  document.getElementById('introTap').onclick  = runIntroSequence;
  document.getElementById('introSkip').onclick = skipIntro;
  document.getElementById('btnNewGame').onclick = newGame;
  document.getElementById('btnResume').onclick  = loadGame;                          // resume last autosaved day
  document.getElementById('btnRestart').onclick = () => { document.getElementById('confirmPopup').style.display = 'flex'; };
  document.getElementById('confirmNo').onclick  = () => { document.getElementById('confirmPopup').style.display = 'none'; };   // back to menu (save kept)
  document.getElementById('confirmYes').onclick = () => { deleteSave(); updateMenuButtons(); };   // delete save → menu shows New Game
  document.getElementById('btnVictoryMenu').onclick = goToMenu;
  document.getElementById('btnDefeatMenu').onclick  = goToMenu;

  /* --- Boot --- */
  try { const v = localStorage.getItem('elfLegionsVol'); if (v != null) Music.setVolume(v / 100); } catch (e) {}
  buildForest();  // pre-render the decorative dead-zone forest (static → built once)
  buildTown();    // pre-render the decorative city rooftops along the base edges (static)
  resize();
  renderHUD();
  startIntro();   // open on the intro screen (tap to begin)
  // expose a few internals for console testing (collision geometry, a manual tick)
  window.EL = { state, draw, renderHUD, openSheet, openTowerSheet, openGateSheet, openMarketSheet, openStatsSheet, openShrineSheet, buyBlessing, buyMarketBonus, shrineUnlocked, dropFlag, liftFlag, deployOut, outDeployValid, armRangerGuard, beginNight, endNight, CONFIG,
                Music, showScreen, startIntro, runIntroSequence, skipIntro, goToMenu, newGame, freshGameState,
                saveGame, loadGame, deleteSave, hasSave, serializeState, openSettingsSheet, showVictory, showDefeat,
                buildForest, FOREST, buildTown, TOWN, openTimeBlessingSheet, timeBlessingUnlocked, timeBlessingActive, timeBlessingConsumed, openTacticianSheet, choosePath, tacticianUnlocked, guardCap, spawnLeavingWalker, spawnReturningWalker, ensureDayLoop, sendLooseToTower, towerPathTail, confirmPlacement, openStepper, renderStepper, cancelPlacement,
                _test: { wallSolidAt, resolveCollision, combatTick, solidStructures, towerToAttack, updateGates, aggroOnTower, placementValid, buyMarketBonus, mkt, towerAura, legionHpMult, legionDmgMult, assignRangerGuard, armRangerGuard, applyBleed, updateDayWalkers } };  // tinker in console
})();
