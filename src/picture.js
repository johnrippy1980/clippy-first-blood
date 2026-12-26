// How the page enlarges the 256x224 picture.
//
// Stretched by 2.47, some of its pixel columns are two dots of the monitor wide and
// some are three: letters get thick and thin strokes, and figures shimmer while the
// picture scrolls. On an ordinary monitor the page therefore takes the next whole
// multiple below if that costs no more than a tenth of the size. If it would cost
// more, a copy enlarged to the whole multiple above lies over the picture and the
// browser shrinks that one smoothly: even strokes, edges a little softer.
//
// The game's own canvas stays as it is, with the mouse, touches and focus on it.
// Phones and Retina screens stay as they are, and so does a monitor scaled to 150 %
// or more once a pixel is four of its dots wide: there the difference cannot be seen,
// and nothing has to be drawn twice.
import { GAME } from './constants.js';

const WINDOW = 120, LIMIT_MS = 1;

export function initPicture(canvas) {
    const crt = canvas.parentElement, column = canvas.closest('.game-column');
    let copy = null, ctx = null, on = false, frames = 0, slow = 0, tooSlow = false;
    const fit = () => {
        column.style.removeProperty('--even');
        const dots = window.devicePixelRatio || 1, width = crt.getBoundingClientRect().width * dots, whole = Math.floor(width / GAME.W);
        on = false;
        frames = slow = 0;
        // Windows at 150 % still has only two or three dots to a pixel.
        if ((dots < 1.5 || (dots < 2 && width < GAME.W * 4)) && whole >= 1) {
            if (whole * GAME.W >= width * 0.9) {
                const rim = getComputedStyle(crt.parentElement);
                column.style.setProperty('--even', `${whole * GAME.W / dots + parseFloat(rim.paddingLeft) + parseFloat(rim.paddingRight)}px`);
            } else if (!tooSlow) {
                on = true;
                if (!copy) {
                    copy = document.createElement('canvas');
                    copy.id = 'even-picture';
                    copy.setAttribute('aria-hidden', 'true');
                    canvas.after(copy);
                    ctx = copy.getContext('2d', { alpha: false });
                }
                copy.width = GAME.W * (whole + 1);
                copy.height = GAME.H * (whole + 1);
                ctx.imageSmoothingEnabled = false;
            }
        }
        if (copy) copy.hidden = !on;
        show();
    };
    const show = () => {
        if (!on) return;
        const t = performance.now();
        ctx.drawImage(canvas, 0, 0, copy.width, copy.height);
        // A graphics chip makes this copy in passing (0.1 ms). A processor has to do it
        // by hand. Where most frames of two seconds pay for it, the copy goes.
        // Firefox and Safari round their clock to whole milliseconds, hence "or equal".
        if (performance.now() - t >= LIMIT_MS) slow++;
        if (++frames < WINDOW) return;
        if (slow > WINDOW / 2) { tooSlow = true; on = false; copy.hidden = true; }
        frames = slow = 0;
    };
    // Another window size gives a copy that was too slow a second chance.
    const anew = () => { tooSlow = false; fit(); };
    window.addEventListener('resize', anew);     // also a different zoom
    document.addEventListener('fullscreenchange', anew);
    // The window went to a monitor with other dots: that is no resize.
    const watchDots = () => matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
        .addEventListener('change', () => { anew(); watchDots(); }, { once: true });
    watchDots();
    // Nor is the start of play. But then the touch buttons take their room inside the
    // same frame, and with the menu's measure they left a stamp of the picture.
    new MutationObserver(fit).observe(document.body, { attributes: true, attributeFilter: ['data-playing', 'data-touch'] });
    fit();
    return show;
}
