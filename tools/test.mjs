// npm test: assets, names that do not exist, a smoke test of every stage, then the
// regression probes.
// Starts the dev server itself if it is not already running. Arguments go to the
// probe runner, e.g. npm test -- --jobs 2
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureServer } from './serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// Not spawnSync: that would freeze the server living in this process.
const step = (file, ...args) => new Promise((done) => {
    console.log(`\n--- ${file}`);
    spawn(process.execPath, [join(here, file), ...args], { stdio: 'inherit' }).on('close', done);
});
const stop = await ensureServer();
let code = await step('validate-assets.mjs');
code ||= await step('undeclared-names.mjs');
code ||= await step('smoke-prod.mjs');
code ||= await step('run-probes.mjs', ...process.argv.slice(2));
stop();
process.exit(code ? 1 : 0);
