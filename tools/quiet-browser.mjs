// Loaded ahead of every probe by run-probes.mjs. Browsers under test play into a
// dummy sound device: a few dozen of them can stall the computer's real one, and
// then every sound clock stops and tests that wait for one fail.
import { chromium } from 'playwright';

const launch = chromium.launch.bind(chromium);
chromium.launch = (options = {}) => launch({ ...options, args: [...(options.args || []), '--disable-audio-output'] });
