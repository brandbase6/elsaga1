/* ELF LEGIONS — Phaser port (v0.7), main bootstrap.
 *
 * PHASE 0 goal: prove the engine. Boot Phaser into a fixed 1080x1920 portrait
 * space (CONFIG.VIRTUAL_W/H), scale-to-fit any screen, and draw the static board
 * zones + lanes from CONFIG so we can SEE that Phaser, the config file, and the
 * scale mode all work together. No game logic yet — that arrives in later phases.
 *
 * The HTML UI overlay (bottom sheet, buttons, menus) is intentionally NOT here yet;
 * it returns in Phase 2, reused as-is from the vanilla game. Phaser only ever draws
 * the game BOARD; HTML keeps doing the UI.
 */

const VW = CONFIG.VIRTUAL_W;   // 1080
const VH = CONFIG.VIRTUAL_H;   // 1920

class BoardScene extends Phaser.Scene {
  constructor() { super('Board'); }

  create() {
    const Z = CONFIG.ZONES;
    const g = this.add.graphics();

    // --- Board zones (top -> bottom): battlefield (green), wall (grey), base (gold) ---
    g.fillStyle(0x2f5d33, 1);                                   // battlefield green
    g.fillRect(0, Z.battlefield.y0, VW, Z.battlefield.y1 - Z.battlefield.y0);
    g.fillStyle(0x6b6f73, 1);                                   // wall grey
    g.fillRect(0, Z.wall.y0, VW, Z.wall.y1 - Z.wall.y0);
    g.fillStyle(0x8a6d2f, 1);                                   // base gold/brown
    g.fillRect(0, Z.base.y0, VW, Z.base.y1 - Z.base.y0);

    // --- 3 lanes (lighter dirt roads down the battlefield) ---
    g.fillStyle(0x3c6b40, 1);
    CONFIG.LANES.centersX.forEach((cx, i) => {
      const w = CONFIG.LANES.widths[i];
      g.fillRect(cx - w / 2, Z.battlefield.y0, w, Z.battlefield.y1 - Z.battlefield.y0);
    });

    // --- 4 portal markers in their diamond, from CONFIG.LEGIONS home positions ---
    Object.values(CONFIG.LEGIONS).forEach((lg) => {
      g.fillStyle(Phaser.Display.Color.HexStringToColor(lg.color).color, 1);
      g.fillCircle(lg.home.x, lg.home.y, CONFIG.PORTAL.radius);
    });

    // --- Phase-0 banner so we know we're looking at the Phaser build, not v0.6 ---
    this.add.text(VW / 2, 90, 'ELF LEGIONS — Phaser v0.7', {
      fontFamily: 'Arial, sans-serif', fontSize: '52px', color: '#ffffff',
      fontStyle: 'bold',
    }).setOrigin(0.5);
    this.add.text(VW / 2, 150, 'Phase 0 — engine boots, board scales to fit', {
      fontFamily: 'Arial, sans-serif', fontSize: '30px', color: '#cfe0cf',
    }).setOrigin(0.5);

    // A thin frame on the full virtual rect so we can verify scale-to-fit edges.
    g.lineStyle(4, 0xffffff, 0.25);
    g.strokeRect(2, 2, VW - 4, VH - 4);
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  backgroundColor: '#0c140c',
  parent: 'board',
  scale: {
    mode: Phaser.Scale.FIT,          // scale the 1080x1920 design to fit the screen
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: VW,
    height: VH,
  },
  scene: [BoardScene],
});
