// Loaded ahead of every probe by run-probes.mjs.
//
// Sound: browsers under test play into a dummy device. A few dozen of them can stall the
// computer's real one, and then every sound clock stops and tests that wait for one fail.
//
// Errors: most of the older probes only play a scene and print what they see, so they
// passed whatever happened. Here an error the game did not catch fails every one of them.
// A probe that provokes one on purpose says so with a line `// @page-errors-expected`.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const expected = /@page-errors-expected/.test(readFileSync(process.argv[1], 'utf8'));
const seen = [];

const launch = chromium.launch.bind(chromium);
chromium.launch = async (options = {}) => {
    const browser = await launch({ ...options, args: [...(options.args || []), '--disable-audio-output'] });
    // browser.newPage() goes through newContext() as well.
    const open = browser.newContext.bind(browser);
    browser.newContext = async (...args) => {
        const context = await open(...args);
        context.on('page', (page) => page.on('pageerror', (e) => seen.push(e.stack || e.message)));
        return context;
    };
    return browser;
};
process.on('exit', (code) => {
    if (code || expected || !seen.length) return;
    console.log(`\n${seen.length} uncaught error(s) in the game:\n${[...new Set(seen)].slice(0, 5).join('\n')}`);
    process.exitCode = 1;
});
