/* ELF LEGIONS — character sprite system (top-down, rotate-to-face, idle/attack).
 *
 * Loads two PNGs per unit type from img/units/:
 *   <key>.png         — idle / not-attacking
 *   <key>_attack.png  — attacking / weapon-active   (optional; falls back to idle)
 *
 * Sprites are authored facing UP (forward = top of the image, weapon up). drawUnit()
 * rotates them to a heading so they face whatever they're moving toward / attacking.
 *
 * Keys: the 4 legions (ranger/high/soldier/dark) + enemies (grunt/troll). If a sprite
 * isn't present yet, ready(key) is false and callers fall back to the old procedural
 * drawing — so the game keeps working with whatever art exists. Drop new PNGs in and
 * reload; same filenames = drop-in replacement.
 */
(function () {
  const KEYS = ['ranger', 'high', 'soldier', 'dark', 'grunt', 'troll', 'bosstroll', 'devil'];
  const recs = {};   // key -> { idle, attack, idleOk, attackOk }

  // Standalone images that don't follow the idle/attack pattern: the caravan's closed/open
  // body states and the shared explosion blast. Loaded by exact filename.
  const RAW_NAMES = ['caravan_closed', 'caravan_open', 'Explosion_Attack'];
  const raws = {};   // name -> { img, ok }
  RAW_NAMES.forEach((n) => {
    const rec = { img: new Image(), ok: false };
    rec.img.onload = () => { rec.ok = true; };
    rec.img.onerror = () => { rec.ok = false; };
    rec.img.src = `img/units/${n}.png`;
    raws[n] = rec;
  });

  function load(key) {
    if (recs[key]) return recs[key];
    const rec = { idle: new Image(), attack: new Image(), idleOk: false, attackOk: false };
    rec.idle.onload = () => { rec.idleOk = true; };
    rec.idle.onerror = () => { rec.idleOk = false; };
    rec.attack.onload = () => { rec.attackOk = true; };
    rec.attack.onerror = () => { rec.attackOk = false; };
    rec.idle.src = `img/units/${key}.png`;
    rec.attack.src = `img/units/${key}_attack.png`;
    recs[key] = rec;
    return rec;
  }
  KEYS.forEach(load);   // preload all known unit sprites up front

  window.ELSprites = {
    // Is an idle sprite loaded for this unit type? (callers fall back if not)
    ready(key) { const r = recs[key]; return !!(r && r.idleOk); },

    /* Draw a unit sprite centered at (x,y), rotated so its UP edge points along
       `heading` (a math angle = atan2(dy,dx)). `attacking` shows the _attack frame
       when available. `size` = on-screen px (width = height; art is square). */
    drawUnit(ctx, key, x, y, heading, attacking, size) {
      const r = recs[key];
      if (!r || !r.idleOk) return false;
      const img = (attacking && r.attackOk) ? r.attack : r.idle;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(heading + Math.PI / 2);   // art faces up (-Y); align that to heading
      ctx.drawImage(img, -size / 2, -size / 2, size, size);
      ctx.restore();
      return true;
    },

    // Is a raw (caravan_closed/open, Explosion_Attack) image loaded?
    readyRaw(name) { const r = raws[name]; return !!(r && r.ok); },

    // Draw a raw image centered at (x,y), `size` px square, optionally rotated to `heading`
    // (art faces up) and faded to `alpha`. Used for the caravan body + explosion bursts.
    drawRaw(ctx, name, x, y, size, heading, alpha) {
      const r = raws[name];
      if (!r || !r.ok) return false;
      ctx.save();
      if (alpha != null) ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      if (heading != null) ctx.rotate(heading + Math.PI / 2);
      ctx.drawImage(r.img, -size / 2, -size / 2, size, size);
      ctx.restore();
      return true;
    },
  };
})();
