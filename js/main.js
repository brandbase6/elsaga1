/* ELF LEGIONS — Phaser shell (v0.7). The bridge between Phaser and the reused
 * v0.6 game (js/game.js), which still runs ALL the rules, UI, audio and save logic
 * and draws the board to its hidden 1080x1920 #game canvas.
 *
 * Phaser's job here:
 *   1) Own the visible, scale-to-fit canvas (Scale.FIT, portrait 1080x1920).
 *   2) Display #game as a texture, refreshed each frame so it always reflects state.
 *   3) Forward board taps/moves to the game in VIRTUAL coords (pointer.worldX/Y are
 *      already in 1080x1920 space, so no manual unproject needed).
 *   4) Mirror the on-screen canvas rect onto the HTML #board overlay so the UI lines up.
 * (Phaser's iOS-friendly sound manager replaces the custom Music manager in Phase 4.)
 */

const VW = CONFIG.VIRTUAL_W, VH = CONFIG.VIRTUAL_H;
let GAME = null, boardTex = null;

// Position the HTML UI overlay (#board) exactly over Phaser's letterboxed canvas,
// and scale the UI font with it (same em-based sizing the v0.6 layout expects).
function syncOverlay() {
  if (!GAME || !GAME.canvas) return;
  const r = GAME.canvas.getBoundingClientRect();
  const board = document.getElementById('board');
  board.style.left = `${r.left}px`;
  board.style.top = `${r.top}px`;
  board.style.width = `${r.width}px`;
  board.style.height = `${r.height}px`;
  document.getElementById('ui').style.fontSize = `${Math.max(11, r.width / 26)}px`;
}
// game.js's resize() calls this so dawn/menu transitions re-align the overlay too.
window.ELShell = { syncOverlay };

class BoardScene extends Phaser.Scene {
  constructor() { super('Board'); }

  create() {
    // Use the game's hidden #game canvas directly as our board texture source.
    const src = document.getElementById('game');
    if (this.textures.exists('board')) this.textures.remove('board');
    boardTex = this.textures.addCanvas('board', src);
    this.add.image(0, 0, 'board').setOrigin(0, 0);

    // Forward board input to the reused game (virtual 1080x1920 coords).
    this.input.on('pointerdown', (p) => window.ELGame && window.ELGame.onBoardPointerDown(p.worldX, p.worldY));
    this.input.on('pointermove', (p) => window.ELGame && window.ELGame.onBoardPointerMove(p.worldX, p.worldY));

    // Align the HTML overlay now and whenever Phaser re-fits the canvas.
    syncOverlay();
    this.scale.on('resize', syncOverlay);
  }

  update() {
    // Re-upload #game so the screen always reflects the latest draw() (day actions
    // and the per-frame combat loop both paint into #game).
    if (boardTex) boardTex.refresh();
  }
}

GAME = new Phaser.Game({
  type: Phaser.AUTO,
  backgroundColor: '#0a0f0a',
  parent: 'phaser',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: VW,
    height: VH,
  },
  scene: [BoardScene],
});

window.addEventListener('resize', syncOverlay);
