'use strict';
// ID8 M's still art at the panel's own resolution (0.31.0). The live drawing stays in v34's 1920 x 720 grid
// ("source"); the panel shows that grid's dial at 1.05 and its footer 55 px lower at 1. The shader used to enlarge
// it with the nearest texel, which showed steps. Now the texture holds panel pixels: the still art drawn from v34
// at that size, and whatever the app draws on top resampled smoothly from source.
const S = 1.05, TOP = 4, SPLIT = 583, DROP = 55, LAMPS_X = 224, LAMPS_Y = 506;
const W = 1920, H = 720;
// Panel rectangles [x, y, w, h] covering the source faces [315,78,1330,524] and widgets [681,96,624,444].
const face = [282, 85, 1398, 531], widget = [667, 104, 656, 468];

// The source point (pixel-centre coordinates) a panel pixel shows, or null for the bare background.
function sourceAt(x, y) {
    if (y >= SPLIT + DROP || (x < LAMPS_X && y >= LAMPS_Y + DROP)) return [x, y - DROP];
    const sx = (x + .5 - 960) / S + 960 - .5, sy = (y + .5 - TOP) / S - .5;
    if (sy + .5 < 0 || sy + .5 >= SPLIT || (sx + .5 < LAMPS_X && sy + .5 >= LAMPS_Y)) return null;
    return [sx, sy];
}
// The panel rectangle that shows any of a source rectangle (a rectangle across the footer's seam covers both).
function panelRect(r) {
    const xs = [], ys = [];
    const add = (x0, y0, x1, y1) => { xs.push(x0, x1); ys.push(y0, y1); };
    if (r.y < SPLIT) add((r.x - 1 - 960) * S + 960, (r.y - 1) * S + TOP,
        (r.x + r.w + 1 - 960) * S + 960, (Math.min(SPLIT, r.y + r.h + 1)) * S + TOP);
    if (r.y + r.h > LAMPS_Y && r.x < LAMPS_X) add(r.x, Math.max(r.y, LAMPS_Y) + DROP, Math.min(LAMPS_X, r.x + r.w), r.y + r.h + DROP);
    if (r.y + r.h > SPLIT) add(r.x, Math.max(r.y, SPLIT) + DROP, r.x + r.w, r.y + r.h + DROP);
    const x = Math.max(0, Math.floor(Math.min(...xs))), y = Math.max(0, Math.floor(Math.min(...ys)));
    const right = Math.min(W, Math.ceil(Math.max(...xs))), bottom = Math.min(H, Math.ceil(Math.max(...ys)));
    return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
}
// The picture the texture holds. `art` is the app's source canvas; `source` is the still art it was started from
// (base, plus the open face and widget background), `panel` the same still art drawn at the panel's size.
// Where the app has drawn nothing over the still art, the panel's own pixel is used; elsewhere the app's drawing
// is resampled (bilinear). Call ref() when the face or page changes, then compose() the source rectangles redrawn.
const RUN = 48;   // panel pixels compared and copied at once
class Still {
    constructor() {
        const Canvas = require('./kit/canvas').Canvas;
        this.nat = new Canvas(W, H);
        this.source = new Canvas(W, H);
        this.panel = new Canvas(W, H);
        this.key = null;
        this.pictures = {};
    }
    picture(key) {
        let p = this.pictures[key];
        if (p) return p;
        const a = require('./id8_m_art')[key];
        const d = require('zlib').inflateSync(Buffer.from(a.rgba, 'base64'));
        if (d.length !== a.w * a.h * 4) throw Error('Invalid ID8 M picture ' + key);
        p = { w: a.w, h: a.h, d };
        this.pictures = { base: this.pictures.base, n_base: this.pictures.n_base };   // one face kept besides the base
        this.pictures[key] = p;
        return p;
    }
    // layout: 'closed' | 'wide' | 'assisted'; page: the BC page shown.
    ref(layout, page) {
        const key = layout + ' ' + page;
        if (key === this.key) return false;
        this.key = key;
        const put = (to, from, x, y) => {
            for (let j = 0; j < from.h; j++)
                to.d.set(from.d.subarray(j * from.w * 4, (j + 1) * from.w * 4), ((y + j) * to.w + x) * 4);
        };
        put(this.source, this.picture('base'), 0, 0);
        put(this.panel, this.picture('n_base'), 0, 0);
        if (layout !== 'closed') {
            put(this.source, this.picture(layout), 315, 78);
            put(this.panel, this.picture('n_' + layout), face[0], face[1]);
        }
        if (layout === 'wide' && page !== 'default' && page !== 'map' && page !== 'assisted') {
            put(this.source, this.picture(page), 681, 96);
            put(this.panel, this.picture('n_' + page), widget[0], widget[1]);
        }
        return true;
    }
    // r: a panel rectangle.
    compose(art, r) {
        const a = Buffer.from(art.d.buffer, art.d.byteOffset, art.d.length), out = this.nat.d, still = this.panel.d;
        const b = Buffer.from(this.source.d.buffer, this.source.d.byteOffset, this.source.d.length);
        const art32 = new Uint32Array(a.buffer, a.byteOffset, W * H), ref32 = new Uint32Array(b.buffer, b.byteOffset, W * H);
        const out32 = new Uint32Array(out.buffer, out.byteOffset, W * H), still32 = new Uint32Array(still.buffer, still.byteOffset, W * H);
        const blank = 960;
        const paint = (at, from) => {
            const al = a[from + 3];
            out[at] = a[from] * al / 255 + .5; out[at + 1] = a[from + 1] * al / 255 + .5;
            out[at + 2] = a[from + 2] * al / 255 + .5; out[at + 3] = 255;
        };
        // Most of a redrawn rectangle is still art: compare the source rows a run of panel pixels shows (a native
        // memory compare) and copy the panel's own pixels in one go.
        const clean = (row, c0, c1) => a.compare(b, (row * W + c0) * 4, (row * W + c1) * 4, (row * W + c0) * 4, (row * W + c1) * 4) === 0;
        for (let y = r.y; y < r.y + r.h; y++) {
            for (let from0 = r.x; from0 < r.x + r.w; from0 += RUN) {
                const to = Math.min(r.x + r.w, from0 + RUN);
                const footerRow = y >= SPLIT + DROP || (from0 < LAMPS_X && y >= LAMPS_Y + DROP);
                if (footerRow ? y >= SPLIT + DROP || to <= LAMPS_X : true) {
                    let c0 = from0, c1 = to, r0 = y - DROP, r1 = y - DROP;
                    if (!footerRow) {
                        c0 = Math.max(0, Math.floor((from0 + .5 - 960) / S + 959.5));
                        c1 = Math.min(W, Math.floor((to - .5 - 960) / S + 959.5) + 2);
                        const sy = (y + .5 - TOP) / S - .5;
                        r0 = Math.max(0, Math.floor(sy)); r1 = Math.min(H - 1, r0 + 1);
                        if (sy >= SPLIT - .5 || sy < -.5) r0 = -1;
                    }
                    if (r0 >= 0 && c1 > c0 && clean(r0, c0, c1) && (r1 === r0 || clean(r1, c0, c1)) &&
                        (footerRow || c0 >= LAMPS_X || r1 < LAMPS_Y)) {
                        const n = y * W;
                        out32.set(still32.subarray(n + from0, n + to), n + from0);
                        continue;
                    }
                }
                for (let x = from0; x < to; x++) {
                    const n = y * W + x;
                    const footer = y >= SPLIT + DROP || (x < LAMPS_X && y >= LAMPS_Y + DROP);
                    if (footer) {
                        const from = n - DROP * W;
                        if (art32[from] === ref32[from]) out32[n] = still32[n]; else paint(n * 4, from * 4);
                        continue;
                    }
                    const sx = (x + .5 - 960) / S + 959.5, sy = (y + .5 - TOP) / S - .5;
                    if (sy < -.5 || sy >= SPLIT - .5 || (sx < LAMPS_X - .5 && sy >= LAMPS_Y - .5)) {
                        paint(n * 4, blank * 4);
                        continue;
                    }
                    const x0 = Math.max(0, Math.floor(sx)), y0 = Math.max(0, Math.floor(sy));
                    const x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
                    const i = y0 * W + x0, j = y0 * W + x1, k = y1 * W + x0, l = y1 * W + x1;
                    if (art32[i] === ref32[i] && art32[j] === ref32[j] && art32[k] === ref32[k] && art32[l] === ref32[l]) {
                        out32[n] = still32[n];
                        continue;
                    }
                    const fx = Math.max(0, sx - x0), fy = Math.max(0, sy - y0);
                    const wi = (1 - fx) * (1 - fy) * a[i * 4 + 3], wj = fx * (1 - fy) * a[j * 4 + 3];
                    const wk = (1 - fx) * fy * a[k * 4 + 3], wl = fx * fy * a[l * 4 + 3];
                    for (let c = 0; c < 3; c++)
                        out[n * 4 + c] = (a[i * 4 + c] * wi + a[j * 4 + c] * wj + a[k * 4 + c] * wk + a[l * 4 + c] * wl) / 255 + .5;
                    out[n * 4 + 3] = 255;
                }
            }
        }
    }
}

// The shared BC faces live in the texture's spare columns beside the live widget, on the face's rows. Texel
// columns of the whole panel (3 texels hold 4 pixels); the middle rows also leave out the cruise speed and the
// missing gear, which the app draws.
const texels = (x0, x1) => [Math.floor(x0 / 4) * 3, Math.ceil(x1 / 4) * 3];
const live = panelRect({ x: 681, y: 96, w: 624, h: 444 });
const cruise = panelRect({ x: 536, y: 276, w: 160, h: 144 });
const gearBox = panelRect({ x: 1428, y: 276, w: 128, h: 144 });
const faceT = [Math.ceil(face[0] / 4) * 3, Math.floor((face[0] + face[2]) / 4) * 3];
const liveT = texels(live.x, live.x + live.w), cruiseT = texels(cruise.x, cruise.x + cruise.w), gearT = texels(gearBox.x, gearBox.x + gearBox.w);
const spans = [[faceT[0], liveT[0]], [liveT[1], faceT[1]]];
const midRows = [cruise.y - face[1], cruise.y + cruise.h - face[1]];
const midSpans = [[faceT[0], cruiseT[0]], [liveT[1], gearT[0]], [gearT[1], faceT[1]]];
const shared = { spans, midRows, midSpans, cruise, gear: gearBox, live };

module.exports = { Still, shared, S, TOP, SPLIT, DROP, LAMPS_X, LAMPS_Y, face, widget, sourceAt, panelRect };
