/* ELF LEGIONS — Phaser port: STATIC BOARD renderer (Phase 1).
 *
 * This module draws the board EXACTLY like v0.6 does, but onto any 2D canvas
 * context you hand it — using the original canvas-2D code (gradients, soft
 * drop-shadows, clipping) so it's pixel-identical. main.js renders this once to
 * an off-screen canvas and uploads it to Phaser as a single texture.
 *
 * Faithfully ported from elf-legions/js/game.js (v0.6): the draw helpers, the
 * decorative FOREST + TOWN layers, drawLanes / drawWallAndGates / drawWallRoof /
 * drawPortals, and the layer ORDER from draw(). Reads numbers from the shared
 * global CONFIG. NOT ported yet (later phases): idle elf formations, towers,
 * live combat, the night tint — those need game state, so Phase 1 shows the
 * board at game-start with full-HP gates/portals.
 */
(function () {
  const VW = CONFIG.VIRTUAL_W, VH = CONFIG.VIRTUAL_H;

  // --- A minimal start-of-game stub state, mirroring game.js newGame() init ---
  function makeStubState() {
    const portals = Object.values(CONFIG.LEGIONS).map((L) => ({
      legion: L, x: L.home.x, y: L.home.y,
      hp: CONFIG.PORTAL.maxHP, maxHP: CONFIG.PORTAL.maxHP,
      portalLevel: 1, legionLevel: 0, loose: 16, dead: false,
    }));
    const { centersX, widths, width } = CONFIG.LANES;
    const gates = centersX.map((cx, i) => {
      const w = (widths && widths[i]) || width;
      const isCenter = i === 1;
      const maxHP = CONFIG.GATE.maxHP * (isCenter ? (CONFIG.GATE.centerHpMult || 1) : 1);
      return { x: cx, w, hp: maxHP, maxHP };
    });
    return { portals, gates, combat: null };
  }

  ElfBoard_register(makeStubState);

  // The whole renderer is a closure over a single ctx, set per call.
  function ElfBoard_register(makeState) {
    window.ElfBoard = {
      /* Draw the full static board onto `ctx` (expected a 1080x1920 surface). */
      renderStatic(ctx) {
        const state = makeState();
        const R = new Renderer(ctx, state);
        R.draw();
      },
    };
  }

  /* ============================ Renderer ============================ */
  function Renderer(ctx, state) {
    this.ctx = ctx;
    this.state = state;
    this.forest = { shadow: null, canopy: null };
    this.town = { layer: null };
  }

  Renderer.prototype.draw = function () {
    const ctx = this.ctx, T = CONFIG.THEME, Z = CONFIG.ZONES;
    this.buildForest();
    this.buildTown();
    ctx.clearRect(0, 0, VW, VH);

    // Battlefield (green gradient)
    let g = ctx.createLinearGradient(0, 0, 0, Z.battlefield.y1);
    g.addColorStop(0, T.battlefieldTop); g.addColorStop(1, T.battlefieldBot);
    ctx.fillStyle = g; ctx.fillRect(0, Z.battlefield.y0, VW, Z.battlefield.y1);

    // Town base (gold gradient)
    g = ctx.createLinearGradient(0, Z.base.y0, 0, Z.base.y1);
    g.addColorStop(0, T.baseTop); g.addColorStop(1, T.baseBot);
    ctx.fillStyle = g; ctx.fillRect(0, Z.base.y0, VW, Z.base.y1 - Z.base.y0);

    this.drawTown();             // rooftops along base edges (under units)
    this.drawLanes();
    this.drawForestShadows();    // tree shadows on the floor (under units)
    this.drawWallAndGates();
    this.drawPortals();
    this.drawWallRoof();         // wall/gate roof overlay (over units)
    this.drawForestCanopies();   // tree canopies (over units)
  };

  /* ----------------------------- helpers ----------------------------- */
  Renderer.prototype.roundRect = function (x, y, w, h, r) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };
  Renderer.prototype.roundRectFill = function (x, y, w, h, r, fill) {
    this.roundRect(x, y, w, h, r); this.ctx.fillStyle = fill; this.ctx.fill();
  };
  Renderer.prototype.text = function (str, x, y, size, color, align = 'center', weight = 'bold') {
    const ctx = this.ctx;
    ctx.font = `${weight} ${size}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = align; ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(3, size / 7);
    ctx.strokeStyle = CONFIG.THEME.textShadow; ctx.strokeText(str, x, y);
    ctx.fillStyle = color; ctx.fillText(str, x, y);
  };
  Renderer.prototype.hpBar = function (cx, topY, w, h, frac, goodCol, badCol) {
    const ctx = this.ctx, x = cx - w / 2;
    ctx.fillStyle = CONFIG.THEME.hpBack; this.roundRect(x - 3, topY - 3, w + 6, h + 6, 5); ctx.fill();
    ctx.fillStyle = '#3a3a3a'; this.roundRect(x, topY, w, h, 4); ctx.fill();
    ctx.fillStyle = frac > 0.5 ? goodCol : badCol;
    this.roundRect(x, topY, Math.max(0, w * frac), h, 4); ctx.fill();
  };
  function hexToRGBA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  Renderer.prototype.drawNameChip = function (cx, topY, line1, line2) {
    const ctx = this.ctx;
    ctx.font = `bold 22px -apple-system, "Segoe UI", Roboto, sans-serif`;
    const w = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 28;
    this.roundRectFill(cx - w / 2, topY, w, 56, 8, CONFIG.THEME.label);
    this.text(line1, cx, topY + 18, 20, '#fff');
    this.text(line2, cx, topY + 38, 16, '#e9d6ff');
  };

  /* ----------------------------- FOREST ----------------------------- */
  const FOREST_SHADES = ['#356b2e', '#2c5f28', '#27521f', '#1f4a1c', '#173d15'];
  const FOREST = { shadowAlpha: 0.8, shadowBlurK: 1.06, shadowOffK: 0.35, bubble: 14 };

  Renderer.prototype.buildForest = function () {
    const R = CONFIG.RULES, wallY = CONFIG.ZONES.wall.y0;
    const trees = [];
    const cell = 36, fillProb = 0.94;
    const reach = (t) => { let m = t.r; for (const b of t.bumps) m = Math.max(m, Math.hypot(b.dx, b.dy) + b.br); return m; };
    function add(cx, cy, clamp) {
      const r = 15 + Math.random() * 21;
      const t = {
        x: cx + (Math.random() - 0.5) * cell,
        y: cy + (Math.random() - 0.5) * cell,
        r, shade: FOREST_SHADES[(Math.random() * FOREST_SHADES.length) | 0], bumps: [],
      };
      const n = 1 + ((Math.random() * 2) | 0);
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
    const B = FOREST.bubble;
    scatter(0, VW, 0, R.noBuildTopY, (t, e) => { t.y = Math.min(t.y, R.noBuildTopY - e); });
    scatter(0, R.noBuildSideX, R.noBuildTopY, wallY, (t, e) => { t.x = Math.min(t.x, R.noBuildSideX + B - e); });
    scatter(VW - R.noBuildSideX, VW, R.noBuildTopY, wallY, (t, e) => { t.x = Math.max(t.x, VW - R.noBuildSideX - B + e); });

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
    this.forest.shadow = sh;

    const cv = document.createElement('canvas'); cv.width = VW; cv.height = VH;
    const cc = cv.getContext('2d');
    for (const t of trees) {
      cc.fillStyle = t.shade;
      cc.beginPath(); cc.arc(t.x, t.y, t.r, 0, Math.PI * 2); cc.fill();
      for (const b of t.bumps) { cc.beginPath(); cc.arc(t.x + b.dx, t.y + b.dy, b.br, 0, Math.PI * 2); cc.fill(); }
      cc.fillStyle = 'rgba(255,255,255,0.08)';
      cc.beginPath(); cc.arc(t.x - t.r * 0.3, t.y - t.r * 0.3, t.r * 0.45, 0, Math.PI * 2); cc.fill();
    }
    this.forest.canopy = cv;
  };
  Renderer.prototype.drawForestShadows = function () { if (this.forest.shadow) this.ctx.drawImage(this.forest.shadow, 0, 0, VW, VH); };
  Renderer.prototype.drawForestCanopies = function () { if (this.forest.canopy) this.ctx.drawImage(this.forest.canopy, 0, 0, VW, VH); };

  /* ------------------------------ TOWN ------------------------------ */
  const TOWN_ROOFS = ['#7a8390', '#b5532e', '#8a3b2e', '#6b7280', '#5a6b7a', '#9a8458', '#55707a'];
  const TOWN = { shadowAlpha: 0.7, shadowBlurK: 0.35, shadowOffK: 0.16 };

  Renderer.prototype.buildTown = function () {
    const Z = CONFIG.ZONES, by0 = Z.base.y0, leash = CONFIG.PORTAL.leashRadius;
    const portals = this.state.portals.map((p) => ({ x: p.x, y: p.y }));
    const shrine = CONFIG.SHRINE ? CONFIG.SHRINE.pos : null;
    const shrineR = (CONFIG.SHRINE && CONFIG.SHRINE.tapR ? CONFIG.SHRINE.tapR : 70) + 24;
    const hit = (cx, cy, hw, hh, px, py, r) => {
      const dx = Math.max(Math.abs(px - cx) - hw, 0), dy = Math.max(Math.abs(py - cy) - hh, 0);
      return dx * dx + dy * dy < r * r;
    };
    const clear = (cx, cy, hw, hh) => {
      for (const p of portals) if (hit(cx, cy, hw, hh, p.x, p.y, leash + 8)) return false;
      if (shrine && hit(cx, cy, hw, hh, shrine.x, shrine.y, shrineR)) return false;
      if (hit(cx, cy, hw, hh, 1010, 1440, 95)) return false;
      return true;
    };
    const builds = [];
    const make = (cx, cy) => {
      const w = 58 + Math.random() * 66, h = 58 + Math.random() * 82;
      if (clear(cx, cy, w / 2, h / 2)) builds.push({ x: cx, y: cy, w, h, color: TOWN_ROOFS[(Math.random() * TOWN_ROOFS.length) | 0] });
    };
    for (let cy = by0 + 50; cy < VH - 30; cy += 130 + Math.random() * 70) make(-6 + Math.random() * 22, cy);
    for (let cy = by0 + 50; cy < VH - 30; cy += 130 + Math.random() * 70) make(VW + 6 - Math.random() * 22, cy);
    for (let cx = 70; cx < VW - 70; cx += 130 + Math.random() * 70) make(cx, VH + 6 - Math.random() * 22);

    const cv = document.createElement('canvas'); cv.width = VW; cv.height = VH;
    const g = cv.getContext('2d');
    const rr = (x, y, w, h, r) => {
      r = Math.min(r, w / 2, h / 2);
      g.beginPath(); g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
    };
    for (const b of builds) {
      const x = b.x - b.w / 2, y = b.y - b.h / 2, sz = Math.max(b.w, b.h), rad = 9;
      g.save();
      g.shadowColor = `rgba(0,0,0,${TOWN.shadowAlpha})`;
      g.shadowBlur = sz * TOWN.shadowBlurK; g.shadowOffsetY = sz * TOWN.shadowOffK;
      g.fillStyle = b.color; rr(x, y, b.w, b.h, rad); g.fill();
      g.restore();
      g.strokeStyle = 'rgba(0,0,0,0.30)'; g.lineWidth = 3; rr(x, y, b.w, b.h, rad); g.stroke();
      g.save(); rr(x, y, b.w, b.h, rad); g.clip();
      g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 2; g.beginPath();
      if (b.w >= b.h) { g.moveTo(x + 5, b.y); g.lineTo(x + b.w - 5, b.y); }
      else { g.moveTo(b.x, y + 5); g.lineTo(b.x, y + b.h - 5); }
      g.stroke();
      const nd = 1 + ((Math.random() * 3) | 0);
      for (let i = 0; i < nd; i++) {
        const fw = 8 + Math.random() * 14, fh = 8 + Math.random() * 14;
        const fx = x + 6 + Math.random() * Math.max(1, b.w - 12 - fw);
        const fy = y + 6 + Math.random() * Math.max(1, b.h - 12 - fh);
        const k = Math.random();
        if (k < 0.4) {
          g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(fx, fy, fw, fh);
          g.strokeStyle = 'rgba(0,0,0,0.30)'; g.lineWidth = 1; g.strokeRect(fx, fy, fw, fh);
        } else if (k < 0.75) {
          g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(fx, fy, fw, fh);
        } else {
          g.fillStyle = 'rgba(0,0,0,0.20)';
          g.beginPath(); g.arc(fx + fw / 2, fy + fh / 2, Math.min(fw, fh) / 2, 0, Math.PI * 2); g.fill();
        }
      }
      g.restore();
    }
    this.town.layer = cv;
  };
  Renderer.prototype.drawTown = function () { if (this.town.layer) this.ctx.drawImage(this.town.layer, 0, 0, VW, VH); };

  /* ------------------------ lanes / wall / gates ------------------------ */
  Renderer.prototype.drawLanes = function () {
    const ctx = this.ctx, T = CONFIG.THEME, { centersX, widths, width } = CONFIG.LANES;
    const yTop = CONFIG.ZONES.battlefield.y0, yBot = CONFIG.ZONES.wall.y0;
    centersX.forEach((cx, i) => {
      const w = (widths && widths[i]) || width;
      ctx.fillStyle = T.roadColor;
      ctx.fillRect(cx - w / 2, yTop, w, yBot - yTop);
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(cx - w / 2, yTop); ctx.lineTo(cx - w / 2, yBot);
      ctx.moveTo(cx + w / 2, yTop); ctx.lineTo(cx + w / 2, yBot);
      ctx.stroke();
    });
  };
  function wallBarrierY() { const W = CONFIG.ZONES.wall; return W.y0 + (W.roofDepth || 0); }
  Renderer.prototype.wallSolidSegs = function () {
    const gaps = this.state.gates.filter((g) => g.hp <= 0).map((g) => [g.x - g.w / 2, g.x + g.w / 2]).sort((a, b) => a[0] - b[0]);
    let cur = 0; const segs = [];
    for (const [a, b] of gaps) { if (a > cur) segs.push([cur, a]); cur = Math.max(cur, b); }
    if (cur < VW) segs.push([cur, VW]);
    return segs;
  };
  Renderer.prototype.drawWallAndGates = function () {
    const ctx = this.ctx, T = CONFIG.THEME, W = CONFIG.ZONES.wall;
    const nShH = 42, nShA = 0.4;
    const nsg = ctx.createLinearGradient(0, W.y0 - nShH, 0, W.y0);
    nsg.addColorStop(0, 'rgba(0,0,0,0)'); nsg.addColorStop(1, `rgba(0,0,0,${nShA})`);
    ctx.fillStyle = nsg;
    for (const [a, b] of this.wallSolidSegs()) ctx.fillRect(a, W.y0 - nShH, b - a, nShH);

    let g = ctx.createLinearGradient(0, W.y0, 0, W.y1);
    g.addColorStop(0, T.wall); g.addColorStop(1, T.wallShadow);
    ctx.fillStyle = g; ctx.fillRect(0, W.y0, VW, W.y1 - W.y0);
    ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, W.y0); ctx.lineTo(VW, W.y0); ctx.stroke();

    for (const gate of this.state.gates) {
      const gw = gate.w, gh = CONFIG.GATE.height;
      if (gate.hp <= 0) {
        ctx.fillStyle = T.roadColor;
        ctx.fillRect(gate.x - gw / 2, W.y0, gw, W.y1 - W.y0);
        continue;
      }
      this.roundRectFill(gate.x - gw / 2, W.y0, gw, gh, 8, '#5a3a18');
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 3;
      for (let i = 1; i < 4; i++) {
        const px = gate.x - gw / 2 + (gw / 4) * i;
        ctx.beginPath(); ctx.moveTo(px, W.y0 + 6); ctx.lineTo(px, W.y0 + gh - 6); ctx.stroke();
      }
      this.hpBar(gate.x, W.y0 - 26, gw, 12, gate.hp / gate.maxHP, T.gateGood, T.gateLow);
    }
  };
  Renderer.prototype.drawWallRoof = function () {
    const ctx = this.ctx, T = CONFIG.THEME, W = CONFIG.ZONES.wall, by = wallBarrierY(), h = by - W.y0;
    if (h <= 0) return;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, W.y0, VW, h); ctx.clip();
    let g = ctx.createLinearGradient(0, W.y0, 0, W.y1);
    g.addColorStop(0, T.wall); g.addColorStop(1, T.wallShadow);
    ctx.fillStyle = g;
    for (const [a, b] of this.wallSolidSegs()) ctx.fillRect(a, W.y0, b - a, h);
    for (const gate of this.state.gates) {
      if (gate.hp <= 0) continue;
      const gw = gate.w;
      this.roundRectFill(gate.x - gw / 2, W.y0, gw, CONFIG.GATE.height, 8, '#5a3a18');
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 3;
      for (let i = 1; i < 4; i++) {
        const px = gate.x - gw / 2 + (gw / 4) * i;
        ctx.beginPath(); ctx.moveTo(px, W.y0 + 6); ctx.lineTo(px, W.y0 + CONFIG.GATE.height - 6); ctx.stroke();
      }
    }
    ctx.restore();
  };

  /* ----------------------------- portals ----------------------------- */
  Renderer.prototype.drawPortals = function () {
    const ctx = this.ctx;
    for (const p of this.state.portals) {
      if (p.dead) continue;
      const L = p.legion, r = CONFIG.PORTAL.radius;

      ctx.save();
      ctx.setLineDash([10, 12]);
      ctx.strokeStyle = hexToRGBA(L.accent, 0.55); ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p.x, p.y, CONFIG.PORTAL.leashRadius, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();

      // (idle elf formation drawn here in v0.6 — added in Phase 2)

      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 12;
      this.roundRectFill(p.x - r, p.y - r, r * 2, r * 2, 16, hexToRGBA(L.color, 0.95));
      ctx.restore();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 4;
      this.roundRect(p.x - r, p.y - r, r * 2, r * 2, 16); ctx.stroke();

      ctx.strokeStyle = hexToRGBA(L.accent, 0.9); ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.55, 0, Math.PI * 2); ctx.stroke();

      this.text(`L${p.legionLevel}`, p.x, p.y, 30, '#ffffff');
      this.text(`P${p.portalLevel}`, p.x, p.y - r * 0.5, 16, hexToRGBA(L.accent, 1));
      this.hpBar(p.x, p.y - r - 24, r * 2, 12, p.hp / p.maxHP, CONFIG.THEME.gateGood, CONFIG.THEME.gateLow);

      const bx = p.x + r - 4, by = p.y - r + 4;
      ctx.fillStyle = 'rgba(18,18,18,0.92)';
      ctx.beginPath(); ctx.arc(bx, by, 30, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = hexToRGBA(L.accent, 0.95); ctx.lineWidth = 3; ctx.stroke();
      this.text(`${p.loose}`, bx, by, 40, '#fff');

      this.drawNameChip(p.x, p.y + r + 30, L.name, 'PORTAL TOWER');
    }
  };
})();
