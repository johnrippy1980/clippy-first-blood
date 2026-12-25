// The dev server: static files from the repo, on this machine only.
//
//   npm run dev                      http://localhost:8765/
//   node tools/serve.mjs 9000        another port
//
// Tests start it themselves when nothing is listening (see ensureServer).
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
    '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
    '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
};

export function serve(port = 8765) {
    const server = createServer(async (req, res) => {
        try {
            let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
            if (path.endsWith('/')) path += 'index.html';
            const file = normalize(join(root, path));
            if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
            const info = await stat(file);
            if (!info.isFile()) throw new Error('not a file');
            const headers = { 'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes' };
            const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
            const start = range ? Number(range[1]) : 0;
            const end = range && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
            headers['Content-Length'] = Math.max(0, end - start + 1);
            if (range) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
            res.writeHead(range ? 206 : 200, headers);
            if (req.method === 'HEAD' || !info.size) res.end();
            else createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
        } catch {
            res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');   // includes /api: there is no board here
        }
    });
    return new Promise((ok, fail) => {
        server.once('error', fail);
        server.listen(port, '127.0.0.1', () => ok(server));
    });
}

// Use the server that is already running, or start one for this process.
export async function ensureServer(port = 8765) {
    const up = await fetch(`http://localhost:${port}/src/version.js`, { signal: AbortSignal.timeout(2000) })
        .then((r) => r.ok).catch(() => false);
    if (up) return () => {};
    const server = await serve(port);
    return () => { server.closeAllConnections?.(); server.close(); };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const port = Number(process.argv[2]) || 8765;
    await serve(port).then(
        () => console.log(`Clippy is at http://localhost:${port}/`),
        (err) => { console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use.` : err.message); process.exit(1); },
    );
}
