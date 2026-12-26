// Desktop wrapper for Clippy: First Blood.
//
// The game is a no-build static site that loads ES modules and assets by
// RELATIVE path (src/main.js, assets/sprites/...). Opening those over file://
// trips Chromium's module-CORS rules, so the same files are served through a
// private app protocol instead: clippy://game/index.html.
//
// The address must never change. localStorage (saves, achievements, options,
// ghosts) is keyed by origin, and an origin includes the port. This wrapper
// used to run an HTTP server on an OS-assigned port, so every launch was a new
// origin and every launch started with an empty save file.
//
// The leaderboard's only network call is fetch('/api/runs'); there's no such
// route here, so it 404s and the client's soft-fail path (leaderboard.js) keeps
// the game running offline.

import { app, BrowserWindow, Menu, protocol, shell } from 'electron';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = normalize(join(__dirname, '..')).replace(/[\\/]+$/, ''); // repo root (index.html lives here)

// Changing either of these orphans every existing desktop save.
const SCHEME = 'clippy';
const ORIGIN = `${SCHEME}://game`;

// Must run before the app is ready. `standard` gives the scheme a real origin
// (and so localStorage), `secure` keeps crypto.subtle available, and `stream`
// lets <audio> play from it.
protocol.registerSchemesAsPrivileged([{
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
}]);

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
};

// Answer one clippy:// request from the packaged files. Byte ranges matter for
// music: <audio> asks for them when it seeks or loops.
async function serveFile(request) {
    try {
        let urlPath = decodeURIComponent(new URL(request.url).pathname);
        if (urlPath.endsWith('/')) urlPath += 'index.html';

        // Resolve against ROOT and refuse anything that escapes it.
        const target = normalize(join(ROOT, urlPath));
        if (!target.startsWith(ROOT + sep)) return new Response('Forbidden', { status: 403 });

        const body = await readFile(target);
        const headers = {
            'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
            'Accept-Ranges': 'bytes',
        };
        const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') || '');
        if (range && Number(range[1]) < body.length) {
            const start = Number(range[1]);
            const end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
            headers['Content-Range'] = `bytes ${start}-${end}/${body.length}`;
            headers['Content-Length'] = String(end - start + 1);
            return new Response(body.subarray(start, end + 1), { status: 206, headers });
        }
        headers['Content-Length'] = String(body.length);
        return new Response(body, { status: 200, headers });
    } catch {
        // Includes the leaderboard's /api/runs — there's no API here, so a
        // clean 404 lets leaderboard.js take its soft-fail branch.
        return new Response('Not found', { status: 404 });
    }
}

function createWindow() {
    const win = new BrowserWindow({
        width: 1024,
        height: 896, // 256x224 game scales cleanly to a 4:3.5-ish window
        backgroundColor: '#0a0612',
        title: 'Clippy: First Blood',
        autoHideMenuBar: true,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            backgroundThrottling: false, // keep the game loop running if unfocused
        },
    });

    // Open real external links (if any) in the user's browser, never in-app.
    win.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith('http')) shell.openExternal(url);
        return { action: 'deny' };
    });

    win.loadURL(`${ORIGIN}/index.html`);
    return win;
}

// A minimal menu: Fullscreen toggle + Quit. The in-game UI handles everything
// else, and a bare menu keeps platform shortcuts (Cmd+Q, Cmd+Ctrl+F) working.
function buildMenu() {
    const isMac = process.platform === 'darwin';
    const template = [
        ...(isMac ? [{ role: 'appMenu' }] : []),
        {
            label: 'View',
            submenu: [
                { role: 'togglefullscreen' },
                { type: 'separator' },
                { role: 'reload' },
                { role: 'toggleDevTools' },
            ],
        },
        { role: 'windowMenu' },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// One copy at a time: two would write the same save files over each other. A
// second start brings the first window forward and quits.
if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    app.on('second-instance', () => {
        const [win] = BrowserWindow.getAllWindows();
        if (win) {
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();
        } else if (app.isReady()) {
            createWindow(); // on a Mac the app outlives its window
        }
    });
    app.whenReady().then(() => {
        protocol.handle(SCHEME, serveFile);
        buildMenu();
        createWindow();
        app.on('activate', () => {
            if (BrowserWindow.getAllWindows().length === 0) createWindow();
        });
    });
}

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
