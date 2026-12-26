// Entry point. Boot the game, set up fixed-timestep loop.

import { GAME } from './constants.js';
import { input } from './input.js';
import { Game } from './game.js';
import { audio } from './audio.js';
import { achievements } from './achievements.js';
import { leaderboard } from './leaderboard.js';
import { ghost } from './ghost.js';
import { options } from './options.js';
import { initShell, PAUSABLE_SCENES } from './shell.js';
import { initPicture } from './picture.js';

// R364: honor persisted display preferences on boot.
//   scanlines — default ON; flip the overlay off if user disabled it
//   crtCurve  — default OFF (until toggled); add body class if user enabled it
if (typeof document !== 'undefined') {
    const slEl = document.getElementById('scanlines');
    if (slEl) slEl.style.display = options.get('scanlines') ? 'block' : 'none';
    if (options.get('crtCurve')) document.body.classList.add('crt-curve');
}

const canvas = document.getElementById('screen');
const game = new Game(canvas);
const syncShell = initShell(game, canvas);
game.showPicture = initPicture(canvas);
// Expose for headless smoke tests + dev console. Achievements is exposed
// so screenshot scripts can simulate post-game state (unlock clear_game)
// without mutating localStorage on the dev machine.
if (typeof window !== 'undefined') {
    window.__game = game;
    window.__audio = audio;
    window.__achievements = achievements;
    window.__leaderboard = leaderboard;
    window.__ghost = ghost;
}

// Kick off async asset loading. Boot scene shows until ready.
game.preload();

let lastTime = performance.now();
let accumulator = 0;
let _crashed = false;
let _renderedOnce = false; // R676: first-paint guard for the zero-tick skip
let nextShellSync = 0; // Wall-clock deadline, independent of batched simulation ticks.
let lastShellScene = game.scene;

// R364: Steam-ship error boundary. If anything in tick/render throws
// uncaught, freeze the loop + paint a friendly "CRASH" overlay so the
// player isn't staring at a stuck canvas. Without this, an exception
// in the game loop silently kills the rAF and the screen just freezes
// with no feedback.
function _paintCrashOverlay(err) {
    try {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#0a0612';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#a82020';
        ctx.fillRect(0, 88, canvas.width, 1);
        ctx.fillRect(0, 124, canvas.width, 1);
        ctx.fillStyle = '#ffe070';
        ctx.font = '16px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('CRASH', canvas.width / 2, 110);
        ctx.fillStyle = '#c0a0d0';
        ctx.font = '8px monospace';
        ctx.fillText('refresh the page to continue', canvas.width / 2, 140);
        ctx.fillStyle = '#9a74a6';
        const msg = (err && err.message ? err.message : String(err)).slice(0, 60);
        ctx.fillText(msg, canvas.width / 2, 156);
        game.showPicture?.();
    } catch (_) { /* even crash painting can fail — give up gracefully */ }
}

function loop(now) {
    if (_crashed) return;
    requestAnimationFrame(loop);
    const dt = Math.min(now - lastTime, 200);
    lastTime = now;
    accumulator += dt;

    try {
        let ticks = 0;
        while (accumulator >= GAME.DT && ticks < GAME.MAX_TICKS_PER_FRAME) {
            input.update();
            game.tick();
            input.endFrame();
            accumulator -= GAME.DT;
            ticks++;
        }
        if (ticks === GAME.MAX_TICKS_PER_FRAME) {
            accumulator = 0; // drop spike, don't spiral
        }
        // R676: skip the render when no tick ran. ticks===0 only happens on
        // displays faster than 60Hz (the accumulator hasn't filled), and with
        // a fixed-timestep, non-interpolated renderer the game state — and
        // therefore every pixel — is identical to the previous frame. The
        // _renderedOnce guard keeps the very first frames painting before
        // the accumulator produces its first tick.
        if (ticks > 0 || !_renderedOnce) {
            game.render();
            _renderedOnce = true;
        }
        // A slow frame can advance across a timer multiple without ever
        // rendering it. Checking divisibility left the cabinet stale until
        // a lucky frame; an elapsed deadline always catches up on the next
        // frame, including frames with no simulation tick on fast displays.
        // Scene changes also resize the touch cabinet. Apply that layout
        // with the new canvas frame so a pause target cannot move after paint.
        if (game.scene !== lastShellScene || now >= nextShellSync) {
            syncShell?.();
            lastShellScene = game.scene;
            nextShellSync = now + 100;
        }
    } catch (err) {
        _crashed = true;
        console.error('Game loop crashed:', err);
        try { audio.stopTrack?.(); } catch (_) {}
        _paintCrashOverlay(err);
    }
}
requestAnimationFrame(loop);

// Errors from outside the game loop (a click handler, a browser extension, a
// ResizeObserver notice) are not proof that the game is broken, and stopping
// here would throw away a healthy run. Log them. A tick or render that really
// throws is caught by the loop above.
window.addEventListener('error', (ev) => {
    console.error('Window error (non-fatal):', ev.error || ev.message);
});
// R660: unhandled promise rejections are NOT fatal. A failed async asset
// fetch or audio decode used to paint the full CRASH overlay over a
// perfectly healthy game loop. Log it and keep playing — the loop's own
// try/catch is the real crash detector.
window.addEventListener('unhandledrejection', (ev) => {
    console.error('Unhandled rejection (non-fatal):', ev.reason);
});

// Tab/window visibility — auto-pause the game and suspend music when
// the player switches away. Browsers will throttle the rAF loop on hidden
// tabs but won't pause the GAME state, so we do it explicitly to avoid
// the player coming back to a dead Clippy.
// Scenes that should auto-pause when the tab loses focus. Includes BOSS_INTRO
// so the cinematic doesn't drain its 150f timer while throttled in the
// background — coming back to a finished cinematic and an already-spawned
// boss with no warning was a real glitch path.
// R377: scenes that should auto-pause on tab/window blur. Added
// fpsPlay + beatPlay — without these the player could switch tabs
// mid-FPS-corridor or mid-beat-em-up and the game would silently keep
// ticking enemies/timers/boss attacks in the background. Came back to
// a dead Clippy.
const AUTO_PAUSE_SCENES = PAUSABLE_SCENES;

function autoPauseFromCurrentScene() {
    if (!AUTO_PAUSE_SCENES.has(game.scene)) return;
    input.pressed.delete('pause');   // the Esc that caused this must not resume at once
    // Use the existing pause-entry helper so the return-scene is
    // captured (resume routes back to whichever play scene we paused
    // from, not blindly to 'play').
    if (typeof game._enterPauseFrom === 'function') {
        game._enterPauseFrom(game.scene);
    } else {
        game.scene = 'pause';
        game.pauseIndex = 0;
        game._pauseArmed = null;
    }
}

document.addEventListener('visibilitychange', () => {
    // Returning after throttling must not fast-forward a handful of combat ticks.
    lastTime = performance.now();
    accumulator = 0;
    if (document.hidden) {
        autoPauseFromCurrentScene();
        if (audio._fileEl) try { audio._fileEl.pause(); } catch (_) {}
        if (audio.ctx) try { audio.ctx.suspend(); } catch (_) {}
    } else {
        if (audio.ctx) try { audio.ctx.resume(); } catch (_) {}
        // Resume file-backed music we paused on hide. Scenes in
        // AUTO_PAUSE_SCENES recover via the unpause→playTrack path, but
        // non-pausing scenes (title, soundtrack jukebox, gameOver, etc.)
        // have no such path — without this the track stays silently paused
        // until the next track change. A non-null _fileEl means we paused it
        // for the tab-hide (stopTrack/playTrack null it), so resuming is safe.
        if (audio._fileEl && audio._fileEl.paused) {
            try { audio._fileEl.play().catch(() => {}); } catch (_) {}
        }
    }
});

window.addEventListener('blur', autoPauseFromCurrentScene);
// In fullscreen, and with the mouse captured in the first-person stages, the
// browser keeps the Esc key for itself. The player pressed it to stop, so stop.
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) autoPauseFromCurrentScene(); });
document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && game.scene === 'doomPlay') autoPauseFromCurrentScene();
});
// A controller that runs out of battery mid-fight should not cost a life.
input.onPadLost = autoPauseFromCurrentScene;

// Sound may only start from inside a real key press, click or tap, and browsers
// can take it away again later, so every one of them checks (cheaply), not just
// the first. The scenes choose their own music; this never picks a track.
for (const type of ['keydown', 'pointerup', 'touchend', 'click']) {
    window.addEventListener(type, () => audio.unlock(), { capture: true, passive: true });
}
