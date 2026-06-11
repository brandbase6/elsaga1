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
    // Phase 1: render the STATIC board with v0.6's exact 2D drawing code onto an
    // off-screen canvas, then upload it to Phaser as one texture. Pixel-identical
    // to v0.6, drawn once. (Live gates/portals/units/combat come in later phases.)
    const off = document.createElement('canvas');
    off.width = VW; off.height = VH;
    ElfBoard.renderStatic(off.getContext('2d'));

    if (this.textures.exists('board')) this.textures.remove('board');
    this.textures.addCanvas('board', off);
    this.add.image(0, 0, 'board').setOrigin(0, 0);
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
