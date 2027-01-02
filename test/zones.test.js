'use strict';
// The real fragment shaders, rendered in headless Chrome (software WebGL), layer by layer onto a transparent canvas:
// nothing paints BMW's bottom strip, no reading sits in any factory zone, the readings stay in the visible area, no layer is cut off
// by its own rectangle.
// Scenes: every mode with realistic signals, stale signals, night, the start-up frames and 40 mid-morph states.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { test, run } = require('./harness');
const { ROOT, PYTHON } = require('./helpers');

const chromePaths = process.platform === 'win32'
    ? [path.join(ROOT, '..', 'chrome-win', 'headless_shell.exe')]
    : ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const CHROME = process.env.NSK_CHROME || chromePaths.find((file) => fs.existsSync(file));
let toolsOk = null;
function haveTools() {
    if (toolsOk === null) {
        try {
            cp.execFileSync(PYTHON, ['-I', '-c', 'import playwright, numpy, PIL'], { stdio: 'ignore' });
            toolsOk = Boolean(CHROME && fs.existsSync(CHROME));
        } catch (e) { toolsOk = false; }
    }
    return toolsOk;
}
function check(args) {
    try {
        const out = cp.execFileSync(PYTHON, ['-I', path.join(ROOT, 'tools/zone_check.py')].concat(args), {
            cwd: ROOT, env: Object.assign({}, process.env, { NSK_CHROME: CHROME }),
            encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26
        });
        console.log(out.split('\n').find((line) => line.startsWith('zone check:')));
        return out.split('\n').filter((l) => !/^console:/.test(l)).join('\n');
    } catch (e) {
        throw new Error('zone check failed:\n' + String(e.stdout || '').split('\n').filter((l) => !/^console:/.test(l)).join('\n') + String(e.stderr || '').slice(0, 800));
    }
}

test('every preview scene: nothing in a zone, readings visible, nothing cut off', () => {
    if (!haveTools()) { console.log('       (no Chrome or no playwright / numpy / PIL here: pixel zone check skipped)'); return; }
    cp.execFileSync('node', [path.join(ROOT, 'tools/make_preview.js')], { cwd: ROOT });
    const out = check([]);
    assert.ok(/0 violations/.test(out), out);
}, 240000);

test('mode changes caught in the middle (every ordered pair of base modes, 35 % and 65 %)', () => {
    if (!haveTools()) return;
    cp.execFileSync('node', [path.join(ROOT, 'tools/make_preview.js'), '--morphs'], { cwd: ROOT });
    const out = check(['--file', 'scenes_morph.json']);
    assert.ok(/0 violations/.test(out), out);
}, 240000);

run('zones.test.js').then((n) => process.exit(n ? 1 : 0));
