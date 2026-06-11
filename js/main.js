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

// Music tracks (same set the v0.6 Music manager used). Routed through Phaser's
// sound manager, which unlocks Web Audio on the first user gesture — the iOS fix.
// (The intro VIDEO has its own baked-in audio on the <video> element.)
const AUDIO = {
  menu: 'audio/menu.mp3',
  day_calm: 'audio/day_calm.mp3', day_fight: 'audio/day_fight.mp3',
  night: 'audio/night.mp3', victory: 'audio/victory.mp3', defeat: 'audio/defeat.mp3',
};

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

  preload() {
    for (const k in AUDIO) this.load.audio(k, AUDIO[k]);
  }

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

    this.installAudioBackend();
  }

  // A Phaser-sound-backed implementation of the game's Music interface. game.js's
  // Music manager delegates here when present (and falls back to HTML5 Audio if not).
  // Only one music track plays at a time; switching stops the previous one. Phaser
  // auto-unlocks the audio context on the first input, which is what makes audio
  // reliable inside the iOS WebView (the whole reason for the Phaser port).
  installAudioBackend() {
    const scene = this;
    const sounds = {};
    let curKey = null;
    // Initial volume from the same localStorage key the v0.6 settings slider uses.
    let vol = 0.7;
    try { const v = localStorage.getItem('elfLegionsVol'); if (v != null) vol = Math.max(0, Math.min(1, v / 100)); } catch (e) {}
    const stopCur = () => { if (curKey && sounds[curKey]) { try { sounds[curKey].stop(); } catch (e) {} } curKey = null; };
    window.ELShell.audio = {
      play(key, opts = {}) {
        const { loop = false, restart = false } = opts;
        if (!scene.cache.audio.exists(key)) return;
        if (curKey === key && sounds[key] && sounds[key].isPlaying && !restart) return;
        stopCur();
        const s = sounds[key] || (sounds[key] = scene.sound.add(key));
        try { s.play({ loop, volume: vol }); } catch (e) {}
        curKey = key;
      },
      stop() { stopCur(); },
      setVolume(v) { vol = Math.max(0, Math.min(1, v)); for (const k in sounds) { try { sounds[k].setVolume(vol); } catch (e) {} } },
      getVolume() { return vol; },
      preloadAll() { /* tracks are loaded in preload(); nothing to warm */ },
      get key() { return curKey; },
    };
    // Hand the backend to the game's Music manager. It stops any HTML5-fallback
    // track and re-issues the current one through Phaser — a clean, gap-free swap.
    if (window.EL && window.EL.Music && window.EL.Music.useBackend) {
      window.EL.Music.useBackend(window.ELShell.audio);
    }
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
  // Use HTML5 Audio (the <audio> element) rather than Web Audio: it's the lenient
  // decoder v0.6 used (all our mp3s decode), it handles partial/range responses, and
  // Phaser's HTML5 sound manager still does the iOS touch-to-unlock. Web Audio's
  // stricter decodeAudioData choked on some of these mp3s + dev-server 206 responses.
  audio: { disableWebAudio: true },
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: VW,
    height: VH,
  },
  scene: [BoardScene],
});

window.addEventListener('resize', syncOverlay);
