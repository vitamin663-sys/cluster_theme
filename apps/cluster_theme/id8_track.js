'use strict';
// ID8 M Track: ID8 M's colours, footer and widget pages over a narrower dial. The still faces come from
// tools/id8_track_art.js. The two rails and the level gauges are lit by the layer's own shader; digits, the widget
// page and the footer are drawn here, into the same packed panel texture as ID8 M's, and only what changed is sent.
const { Canvas } = require('./kit/canvas');
const { inflateSync } = require('zlib');
const M = require('./id8_m');
const N = require('./id8_native');
const { clamp, text, changedBounds, Scene } = require('./idv7');
const { temperatureRows } = require('./temperatures');
const NB = require('./mt_config').CAR.nativeBar;
const gearWindow = require('./mt_config').CAR.gearWindow;
const finite = Number.isFinite;
const W = 1920, H = 720;
const white = '#fffdf7', pale = '#b9e3ff', green = '#caff70', grey = '#a3b2bc';

// The dial is designed in the reference photo's coordinates; the panel shows them so.
const S = 2.089, X = x => S * x - 9, Y = y => S * (y - 58) + 71;
const KM = [[0,308],[30,278],[60,248],[90,218],[120,188],[150,159],[210,130],[270,102],[330,74]];
const RP = [[0,308],[1000,278],[2000,248],[3000,218],[4000,188],[5000,159],[6000,130],[7000,102],[8000,74]];
const NX = [668,686,704,721,737,757,773,792,806];
const yOf = (tab, v) => {
    const q = clamp(v, tab[0][0], tab[tab.length - 1][0]);
    let i = 1;
    while (i < tab.length - 1 && q > tab[i][0]) i++;
    const a = tab[i - 1], b = tab[i];
    return a[1] + (b[1] - a[1]) * (q - a[0]) / (b[0] - a[0]);
};
// The map sits in the wide face's left plate.
const mapRect = [141, 113, 583, 451];
// ID8 M's widget place, moved to the left plate (source pixels of its grid); the temperatures and the setup page
// sit lower, in the middle of the plate.
const SHIFT = -571, DOWN = { temps: 34, setup: 5 };
const WIDGET = { x: 681, y: 96, w: 624, h: 444 }, ROAD = { x: 315, y: 78, w: 1330, h: 524 };

function decode(a, w, h) {
    const d = inflateSync(Buffer.from(a.rgba, 'base64'));
    if (d.length !== w * h * 4) throw Error('Invalid ID8 M Track picture');
    return { w, h, d };
}
// ID8 M's own pictures (footer, widget pages, glyphs), decoded when first asked for.
function borrowed() {
    const art = require('./id8_m_art'), out = {};
    for (const key of Object.keys(art)) {
        Object.defineProperty(out, key, { configurable: true, get() {
            const value = decode(art[key], art[key].w, art[key].h);
            Object.defineProperty(out, key, { value, configurable: true });
            return value;
        } });
    }
    return out;
}

// --- The digits: v34's own outlines, filled here at the size asked for. ---
const outlines = {};
function outline(c) {
    if (outlines[c]) return outlines[c];
    const d = require('./id8_track_art').glyph[c];
    if (!d) return null;
    const paths = [];
    let path = [], x = 0, y = 0, qx = 0, qy = 0;
    const quad = (cx, cy, ex, ey) => {
        for (let k = 1; k <= 6; k++) {
            const t = k / 6, u = 1 - t;
            path.push([u * u * x + 2 * u * t * cx + t * t * ex, u * u * y + 2 * u * t * cy + t * t * ey]);
        }
        qx = cx; qy = cy; x = ex; y = ey;
    };
    for (const m of d.matchAll(/([MLHVQTZ])([^MLHVQTZ]*)/g)) {
        const n = (m[2].match(/-?(\d+\.?\d*|\.\d+)/g) || []).map(Number);
        const c1 = m[1];
        if (c1 === 'Z') { if (path.length) paths.push(path); path = []; continue; }
        const size = { M: 2, L: 2, H: 1, V: 1, Q: 4, T: 2 }[c1];
        for (let k = 0; k + size <= n.length; k += size) {
            if (c1 === 'Q') { quad(n[k], n[k + 1], n[k + 2], n[k + 3]); continue; }
            if (c1 === 'T') { quad(2 * x - qx, 2 * y - qy, n[k], n[k + 1]); continue; }
            if (c1 === 'M' && k === 0 && path.length) { paths.push(path); path = []; }
            x = c1 === 'V' ? x : n[k];
            y = c1 === 'V' ? n[k] : c1 === 'H' ? y : n[k + 1];
            qx = x; qy = y;
            path.push([x, y]);
        }
    }
    if (path.length) paths.push(path);
    return (outlines[c] = paths);
}
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
// Even-odd fill with four sample rows per pixel and exact horizontal coverage.
function fillPaths(cv, paths, colour, clip) {
    const [r, g, b] = rgb(colour);
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
    for (const p of paths) for (const [x, y] of p) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    x0 = Math.max(clip.x, Math.floor(x0)); x1 = Math.min(clip.x + clip.w, Math.ceil(x1));
    y0 = Math.max(clip.y, Math.floor(y0)); y1 = Math.min(clip.y + clip.h, Math.ceil(y1));
    if (x1 <= x0 || y1 <= y0) return;
    const cover = new Float32Array(x1 - x0);
    for (let y = y0; y < y1; y++) {
        cover.fill(0);
        for (let s = 0; s < 4; s++) {
            const sy = y + (s + .5) / 4, cross = [];
            for (const p of paths) for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
                const a = p[j], c = p[i];
                if ((a[1] <= sy) !== (c[1] <= sy)) cross.push(a[0] + (sy - a[1]) * (c[0] - a[0]) / (c[1] - a[1]));
            }
            cross.sort((a, c) => a - c);
            for (let k = 0; k + 1 < cross.length; k += 2) {
                const from = Math.max(x0, cross[k]), to = Math.min(x1, cross[k + 1]);
                for (let x = Math.floor(from); x < to; x++) cover[x - x0] += (Math.min(to, x + 1) - Math.max(from, x)) / 4;
            }
        }
        for (let x = x0; x < x1; x++) {
            const a = Math.min(1, cover[x - x0]);
            if (a <= 0) continue;
            const at = (y * cv.w + x) * 4;
            cv.d[at] += (r - cv.d[at]) * a; cv.d[at + 1] += (g - cv.d[at + 1]) * a; cv.d[at + 2] += (b - cv.d[at + 2]) * a;
            cv.d[at + 3] = 255;
        }
    }
}
const advance = c => ({ '.': 33, ':': 44, '+': 78, '/': 72, '1': 74 }[c] || 110);
function glyphAt(c, x, y, w, h, skew) {
    if (c === '-') return [[[x, y + h * .44], [x + w * .74, y + h * .44], [x + w * .74, y + h * .58], [x, y + h * .58]]];
    const paths = outline(c);
    const k = Math.tan((skew || 0) * Math.PI / 180);
    return paths ? paths.map(p => p.map(([px, py]) => [x + px * w / 100 + k * py * h / 100, y + py * h / 100])) : [];
}
// A number as the dial writes it: anchor 'l' | 'c' | 'r' at x, top y, cap height h.
function number(list, str, x, y, h, colour, anchor, skew) {
    const chars = String(str).split(''), u = h / 100 * 1.22;
    const total = (chars.reduce((n, c) => n + advance(c), 0) - 8) * u;
    let at = anchor === 'r' ? x - total : anchor === 'c' ? x - total / 2 : x;
    for (const c of chars) {
        list.push({ paths: glyphAt(c, at, y, 100 * u, h, skew), colour });
        at += advance(c) * u;
    }
}
function bounds(shapes) {
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (const s of shapes) for (const p of s.paths) for (const [x, y] of p) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return x1 > x0 ? clipRect({ x: x0 - 1, y: y0 - 1, w: x1 - x0 + 2, h: y1 - y0 + 2 }) : null;
}
function clipRect(r) {
    const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y));
    const right = Math.min(W, Math.ceil(r.x + r.w)), bottom = Math.min(H, Math.ceil(r.y + r.h));
    return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
}
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// A source-grid overlay (premultiplied when sampled) over the panel, placed as ID8 M places that grid.
function over(art, ov, ox, oy, dx, dy, r, clip) {
    const d = art.d, s = ov.d;
    for (let y = r.y; y < r.y + r.h; y++) {
        for (let x = r.x; x < r.x + r.w; x++) {
            const at = N.sourceAt(x - dx, y - dy);
            if (!at || (clip && !clip(x + .5, y + .5))) continue;
            const sx = at[0] - ox, sy = at[1] - oy;
            if (sx < -1 || sy < -1 || sx >= ov.w || sy >= ov.h) continue;
            const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
            let a = 0, cr = 0, cg = 0, cb = 0;
            for (let k = 0; k < 4; k++) {
                const px = x0 + (k & 1), py = y0 + (k >> 1);
                if (px < 0 || py < 0 || px >= ov.w || py >= ov.h) continue;
                const i = (py * ov.w + px) * 4;
                if (!s[i + 3]) continue;
                const q = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy) * s[i + 3] / 255;
                a += q; cr += s[i] * q; cg += s[i + 1] * q; cb += s[i + 2] * q;
            }
            if (a <= 0) continue;
            const n = (y * W + x) * 4;
            d[n] = cr + d[n] * (1 - a) + .5; d[n + 1] = cg + d[n + 1] * (1 - a) + .5; d[n + 2] = cb + d[n + 2] * (1 - a) + .5;
        }
    }
}
// What a page's picture has over ID8 M's bare wide face: its own still art, on transparency.
function still(page, face, ox, oy) {
    const out = new Canvas(page.w, page.h);
    for (let y = 0; y < page.h; y++) {
        for (let x = 0; x < page.w; x++) {
            const i = (y * page.w + x) * 4, j = ((y + oy) * face.w + x + ox) * 4;
            const diff = Math.max(Math.abs(page.d[i] - face.d[j]), Math.abs(page.d[i + 1] - face.d[j + 1]),
                Math.abs(page.d[i + 2] - face.d[j + 2]), Math.abs(page.d[i + 3] - face.d[j + 3]));
            if (diff <= 3) continue;
            out.d.set(page.d.subarray(i, i + 4), i);
        }
    }
    return out;
}
// ID8 M's sport, G-meter, setup and temperature pages carry their own stripes. Their common background is the
// middle value of the four at each pixel (each page's own marks lie elsewhere); ID8 M Track's face has its stripes
// already.
const STRIPED = ['sport', 'gmeter', 'setup', 'temps'];
function striped(s) {
    const four = STRIPED.map(page => s.pictures[page]);
    const out = { w: four[0].w, h: four[0].h, d: Buffer.allocUnsafe(four[0].d.length) };
    for (let i = 0; i < out.d.length; i++) {
        const a = four[0].d[i], b = four[1].d[i], c = four[2].d[i], d = four[3].d[i];
        out.d[i] = (a + b + c + d - Math.max(a, b, c, d) - Math.min(a, b, c, d)) >> 1;
    }
    return out;
}
// The road page: the dark outside of ID8 M's own face is not part of the road.
function keepRoad(art, page) {
    for (let i = 0; i < art.d.length; i += 4)
        if (page.d[i] < 16 && page.d[i + 1] < 16 && page.d[i + 2] < 24) art.d[i + 3] = 0;
}
// The wide face's left plate, in panel pixels.
const PLATE = [[121,77],[411,77],[291,295],[105,295],[48,189]].map(([x, y]) => [X(x), Y(y)]);
function inPlate(x, y) {
    let inside = false;
    for (let i = 0, j = PLATE.length - 1; i < PLATE.length; j = i++) {
        const a = PLATE[i], b = PLATE[j];
        if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
}
// Rows [y0, y1) drawn again at `k` of their size about (cx, cy).
function shrink(cv, y0, y1, k, cx, cy) {
    const src = Buffer.from(cv.d), d = cv.d;
    d.fill(0, y0 * cv.w * 4, y1 * cv.w * 4);
    for (let y = y0; y < y1; y++) {
        const sy = cy + (y + .5 - cy) / k - .5, j = Math.floor(sy), fy = sy - j;
        if (j < y0 || j + 1 >= y1) continue;
        for (let x = 0; x < cv.w; x++) {
            const sx = cx + (x + .5 - cx) / k - .5, i = Math.floor(sx), fx = sx - i;
            if (i < 0 || i + 1 >= cv.w) continue;
            const a = (j * cv.w + i) * 4, b = a + cv.w * 4, to = (y * cv.w + x) * 4;
            const qa = (1 - fx) * (1 - fy) * src[a + 3], qb = fx * (1 - fy) * src[a + 7];
            const qc = (1 - fx) * fy * src[b + 3], qd = fx * fy * src[b + 7], alpha = qa + qb + qc + qd;
            if (alpha <= 0) continue;
            for (let c = 0; c < 3; c++)
                d[to + c] = (src[a + c] * qa + src[a + 4 + c] * qb + src[b + c] * qc + src[b + 4 + c] * qd) / alpha + .5;
            d[to + 3] = alpha + .5;
        }
    }
}

function data() {
    return { lazy: true, packedRGB: true, pages: M.pages, assets: {}, colors: {}, components: [] };
}
function prepare(s) {
    s.pictures = borrowed();
    s.peaks = [0, 0, 0];
    const t = s.track = { faces: {}, items: {}, dirty: [], face: null, key: '', rail: [308, 308, 0, 0], closed: true, cruise: 0 };
    t.foot = new Canvas(W, H);
    t.footScene = { art: t.foot, cache: {}, regions: [], pictures: s.pictures, packedRGB: true, widgets: null,
        patch: Scene.prototype.patch, get: s.get, layout: 'closed' };
    t.widget = null;
    t.still = {};
    t.level = 1;
}
// A face with ID8 M's footer strip and M mark, so that the bottom of the panel is the same in both themes.
function face(s, name) {
    const t = s.track;
    if (t.faces[name]) return t.faces[name];
    const a = require('./id8_track_art').pictures[name];
    const cv = new Canvas(W, H);
    cv.d.set(decode(a, W, H).d);
    const foot = s.pictures.n_base;
    const copy = (x, y, w, h) => {
        for (let row = y; row < y + h; row++)
            cv.d.set(foot.d.subarray((row * W + x) * 4, (row * W + x + w) * 4), (row * W + x) * 4);
    };
    // Below ID8 M's own lower rails (they end at 614), and the M mark left of them.
    copy(0, 630, W, H - 630);
    copy(0, 595, 232, 35);
    // One face of each kind is enough in memory.
    t.faces = { [name]: cv };
    return cv;
}
function sprite(s, name) {
    const t = s.track;
    if (!t.still[name]) {
        const a = require('./id8_track_art').pictures[name];
        t.still[name] = Object.assign({ x: a.x, y: a.y }, decode(a, a.w, a.h));
    }
    return t.still[name];
}
// One dynamic piece: shapes and pictures in panel pixels. A changed stamp redraws its old and new places.
function item(s, id, stamp, make) {
    const t = s.track, old = t.items[id];
    if (old && old.stamp === stamp) return;
    const made = make ? make() : { shapes: [], blits: [] };
    let rect = bounds(made.shapes);
    for (const b of made.blits || []) {
        const r = clipRect({ x: b.x, y: b.y, w: b.w, h: b.h });
        rect = rect && r ? { x: Math.min(rect.x, r.x), y: Math.min(rect.y, r.y),
            w: Math.max(rect.x + rect.w, r.x + r.w) - Math.min(rect.x, r.x),
            h: Math.max(rect.y + rect.h, r.y + r.h) - Math.min(rect.y, r.y) } : rect || r;
    }
    t.items[id] = { stamp, rect, shapes: made.shapes, blits: made.blits || [] };
    if (old && old.rect) t.dirty.push(old.rect);
    if (rect) t.dirty.push(rect);
}
// Every layer of one panel rectangle: the face, the widget page, the footer's words and the digits.
function compose(s, r) {
    const t = s.track, art = s.art, f = t.face;
    for (let y = r.y; y < r.y + r.h; y++)
        art.d.set(f.d.subarray((y * W + r.x) * 4, (y * W + r.x + r.w) * 4), (y * W + r.x) * 4);
    const w = t.widget;
    if (w && w.rect && meets(w.rect, r)) over(art, w.cv, w.x, w.y, SHIFT, w.down, intersection(w.rect, r), w.clip);
    over(art, t.foot, 0, 0, 0, 0, r);
    for (const key of Object.keys(t.items)) {
        const it = t.items[key];
        if (!it.rect || !meets(it.rect, r)) continue;
        const clip = intersection(it.rect, r);
        for (const b of it.blits) blit(art, b, intersection(clip, { x: b.x, y: b.y, w: b.w, h: b.h }));
        for (const shape of it.shapes) fillPaths(art, shape.paths, shape.colour, clip);
    }
}
function intersection(a, b) {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
    return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}
function blit(art, p, r) {
    for (let y = r.y; y < r.y + r.h; y++) {
        for (let x = r.x; x < r.x + r.w; x++) {
            const i = ((y - p.y) * p.w + x - p.x) * 4, a = p.d[i + 3] / 255;
            if (!a) continue;
            const n = (y * W + x) * 4;
            for (let c = 0; c < 3; c++) art.d[n + c] = p.d[i + c] * a + art.d[n + c] * (1 - a) + .5;
        }
    }
}

// The widget page: ID8 M's picture of it and ID8 M's own drawing, on transparency.
function widget(s, i, page) {
    const t = s.track;
    if (page === 'default') {
        if (t.widget) { t.dirty.push(t.widget.rect); t.widget = null; }
        return;
    }
    if (page === 'media') {
        const url = i.media && i.media.cover || '';
        if (s.albumURL !== url) {
            s.albumURL = url;
            s.album = require('./id8_cover').album(url);
            if (t.widget) t.widget.stamp = '';
        }
    } else if (s.albumURL) { s.albumURL = ''; s.album = null; }
    const values = M.contents(i, page);
    const turn = i.route && i.route.active && i.route.turn;
    const stamp = JSON.stringify([page, values, page === 'sport' && s.peaks, (page === 'map' || page === 'assisted') && turn]);
    if (t.widget && t.widget.stamp === stamp) return;
    const box = page === 'assisted' ? ROAD : WIDGET;
    let cache = t.pageStill;
    if (!cache || cache.page !== page) {
        const wide = s.pictures.wide;
        let art;
        if (page === 'map') art = new Canvas(box.w, box.h);
        else if (STRIPED.includes(page)) art = still(s.pictures[page], striped(s), 0, 0);
        else art = still(s.pictures[page], wide, box.x - ROAD.x, box.y - ROAD.y);
        if (page === 'assisted') keepRoad(art, s.pictures[page]);
        cache = t.pageStill = { page, art };
    }
    const cv = new Canvas(box.w, box.h);
    cv.d.set(cache.art.d);
    // ID8 M draws into its own widget box; the road page's drawing sits at the same place of the grid.
    const inner = new Canvas(570, 444);
    const ratio = 1.2, live = liveOf(inner, ratio);
    const m = page === 'media' && i.media || {};
    // The media page's cover and time bar are 80 % of ID8 M's (the owner's choice), so the time is drawn here.
    M.renderWidget(live, s, page, page === 'media' ? Object.assign({}, i, { media: Object.assign({}, m, { duration: 0 }) }) : i, values);
    paste(cv, inner, WIDGET.x - box.x + 17, WIDGET.y - box.y);
    if (page === 'media') {
        shrink(cv, 0, 292, .8, 303, 150);
        shrink(cv, 372, 440, .8, 303, 406);
        timeBar(cv, m);
    }
    if (page === 'trip') shiftRows(cv, 0, 62, 34);
    const down = DOWN[page] || 0;
    const p = N.panelRect(box);
    const rect = clipRect({ x: p.x + SHIFT, y: p.y + down, w: p.w, h: p.h });
    if (t.widget) t.dirty.push(t.widget.rect);
    t.widget = { stamp, cv, x: box.x, y: box.y, down, rect, clip: page === 'assisted' ? inPlate : null };
    t.dirty.push(rect);
}
function timeBar(cv, m) {
    if (!(m.duration > 0 && finite(m.position))) return;
    const x = u => 303 + .8 * (u - 303), left = Math.max(0, Math.ceil(m.duration - m.position));
    text(cv, '- ' + Math.floor(left / 60) + ':' + ('0' + left % 60).slice(-2), x(532), 394, 25, '#b0ddff', 'right', 92);
    const from = x(77), length = Math.round(363 * clamp(m.position / m.duration, 0, 1));
    if (length) cv.quad([[from, 405], [from + length, 405], [from + length - Math.min(length, 4), 412], [from, 412]], '#ff3311');
}
function liveOf(layer, ratio) {
    const px = v => Math.round(v * ratio);
    const pts = list => list.map(([x, y]) => [px(x), px(y)]);
    return {
        canvas: layer, w: layer.w / ratio, h: layer.h / ratio,
        blit: (p, x, y) => layer.blit(p, px(x), px(y)),
        fillRect: (x, y, w, h, k) => layer.fillRect(px(x), px(y), px(w), px(h), k),
        circle: (x, y, r, k) => layer.circle(px(x), px(y), px(r), k),
        quad: (points, k) => layer.quad(pts(points), k),
        convex: (points, k) => layer.convex(pts(points), k),
        line: (x, y, x2, y2, d, k) => layer.line(px(x), px(y), px(x2), px(y2), px(d), k),
        roundRect: (x, y, w, h, r, k) => layer.roundRect(px(x), px(y), px(w), px(h), px(r), k),
        strokeRoundRect: (x, y, w, h, r, d, k) => layer.strokeRoundRect(px(x), px(y), px(w), px(h), px(r), px(d), k),
        polyline: (points, d, k) => layer.polyline(pts(points), px(d), k)
    };
}
// Source-over, keeping what lies outside the destination out.
function paste(to, from, x, y) {
    for (let j = Math.max(0, -y); j < from.h && y + j < to.h; j++) {
        for (let i = Math.max(0, -x); i < from.w && x + i < to.w; i++) {
            const a = (j * from.w + i) * 4, b = ((y + j) * to.w + x + i) * 4, fa = from.d[a + 3] / 255;
            if (!fa) continue;
            const ta = to.d[b + 3] / 255, out = fa + ta * (1 - fa);
            for (let c = 0; c < 3; c++) to.d[b + c] = (from.d[a + c] * fa + to.d[b + c] * ta * (1 - fa)) / out + .5;
            to.d[b + 3] = out * 255 + .5;
        }
    }
}
function shiftRows(cv, y0, y1, by) {
    const row = cv.w * 4, band = Buffer.from(cv.d.subarray(y0 * row, y1 * row));
    cv.d.fill(0, y0 * row, y1 * row);
    paste(cv, { w: cv.w, h: y1 - y0, d: band }, 0, y0 + by);
}

function footer(s, i, page) {
    const t = s.track, f = t.footScene;
    f.regions = [];
    f.layout = page === 'default' ? 'closed' : 'wide';
    M.status(f, i, s.get);
    for (const { rect } of f.regions) {
        const p = N.panelRect(rect);
        if (p) t.dirty.push(p);
    }
}

function right(s, i, page) {
    const unit = i.pUnit || 'bar', fahrenheit = i.tUnit === 'F';
    const tyres = ['FL', 'FR', 'RL', 'RR'].map(c => {
        const p = (i.tyres || {})[c], raw = (i.tyreTemps || {})[c];
        const temp = finite(raw) && fahrenheit ? raw * 1.8 + 32 : raw;
        return [finite(p) ? p.toFixed(unit === 'bar' ? 1 : 0) : '--', finite(temp) ? temp.toFixed(0) : '--'];
    });
    const showTyres = page !== 'tyres';
    item(s, 'tyres', showTyres ? JSON.stringify(tyres) : '', showTyres ? () => {
        const shapes = [], cx = 1785, cy = 246, h = 13.5;
        [[-46,-36],[72,-22],[-70,22],[54,36]].forEach(([dx, dy], k) => {
            number(shapes, tyres[k][0], cx + dx, cy + dy - 18, h, white, 'c');
            number(shapes, tyres[k][1], cx + dx - 4, cy + dy + 5, h, white, 'c');
        });
        return { shapes, blits: [sprite(s, 'tyreBlock')] };
    } : null);
    const wide = page !== 'default';
    const rows = temperatureRows(i), temps = [rows[1].value, rows[2].value];
    const show = page !== 'temps';
    item(s, 'temps', show ? JSON.stringify([wide, temps]) : '', show ? () => {
        const shapes = [];
        temps.forEach((v, n) => {
            const y = wide ? 364 : 322 + n * 42, x = wide ? 1616 + n * 144 : 1640 - n * 42 * .58;
            // The same reduction about the group's place as the icons' picture has.
            const at = (u, w) => [1630 + .8 * (u - 1660), 372 + .8 * (w - 372)];
            const [ax, ay] = at(x + 78, y - 11);
            number(shapes, v === null ? '--' : String(v), ax, ay, 17.6, white, 'r');
        });
        return { shapes, blits: [sprite(s, wide ? 'tempsWide' : 'tempsClosed')] };
    } : null);
}

// A page change on the panel: the left plate goes dark, the picture is changed, and the new one is drawn in from
// the gear outwards, as the plate of ID8 M Track's wide screen opens.
const FADE = { out: 150, in: 300 };
const clock = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
function motion(s, wanted) {
    const t = s.track, now = s.clock ? s.clock() : clock();
    // Nothing moves before the panel's own ticks, or with the motion turned off.
    if (t.page === undefined || !s.liveBC || s.get('id8BCMotion') === false) {
        t.move = null;
        t.level = 1;
        return (t.page = wanted);
    }
    if (wanted !== t.page && !(t.move && t.move.out)) t.move = { out: true, at: now - (1 - t.level) * FADE.out };
    const m = t.move;
    if (!m) return t.page;
    if (m.out) {
        t.level = Math.max(0, 1 - (now - m.at) / FADE.out);
        if (wanted === t.page) t.move = { out: false, at: now - t.level * FADE.in };
        else if (t.level === 0) { t.page = wanted; t.move = { out: false, at: now }; }
    } else {
        t.level = Math.min(1, (now - m.at) / FADE.in);
        if (t.level === 1) t.move = null;
    }
    return t.page;
}
function draw(s, i) {
    const t = s.track, get = s.get;
    const page = motion(s, get('info') === false ? 'default' : s.paintPage || s.page);
    const speed = finite(i.speed) && i.speed >= 0 ? Math.min(999, Math.round(i.speed * (1 + (get('speedCal') || 0) / 100))) : null;
    const rpm = finite(i.dialRpm) ? i.dialRpm : i.rpm;
    const cruise = i.assisted || {};
    const peaks = i.trackData && i.trackData.peaks;
    if (peaks) s.peaks = [peaks[1], peaks[0], peaks[2] * 14.5038];
    else M.contents(i, 'sport').forEach((n, k) => { if (finite(n)) s.peaks[k] = Math.max(n, s.peaks[k]); });
    const closed = page === 'default';
    const name = closed ? 'closed' : ['media', 'trip', 'map', 'assisted'].includes(page) ? 'plain' : 'wide';
    t.dirty = [];
    let fresh = false;
    if (t.key !== name) {
        t.key = name;
        t.face = face(s, name);
        fresh = true;
    }
    s.activePage = s.layout = page;
    t.closed = closed;
    widget(s, i, page);
    footer(s, i, page);

    const cruiseSet = cruise.c && finite(cruise.speed) && cruise.speed > 0 ? cruise.speed : 0;
    const speedY = yOf(KM, speed || 0), rpmY = yOf(RP, finite(rpm) ? rpm : 0);
    const fuel = finite(i.fuel) ? clamp(i.fuel / (get('tankLitres') || 83), 0, 1) : 0;
    const oil = finite(i.oil) ? clamp((i.oil - 50) / 100, 0, 1) : 0;
    t.rail = [speedY, rpmY, fuel, oil];
    t.cruise = cruiseSet && closed ? yOf(KM, cruiseSet) : 0;
    t.cruiseOn = !!cruise.active;

    item(s, 'speed', String(speed), () => {
        const shapes = [];
        let edge = X(509);
        String(speed === null ? '--' : speed).split('').reverse().forEach(c => {
            const w = 60, span = c === '1' ? [22, 65] : [0, 100];
            shapes.push({ paths: glyphAt(c, edge - w * span[1] / 100, Y(221), w, 50), colour: white });
            edge -= w * (c === '1' ? .49 : 1) + 8;
        });
        return { shapes };
    });
    const gear = M.gear(i);
    item(s, 'gear', gear, () => {
        const shapes = [], gx = X(463), gy = Y(143);
        const main = gear === '--' ? '-' : gear.slice(-1), prefix = gear === '--' ? '' : gear.slice(0, -1);
        shapes.push({ paths: glyphAt(main === '1' ? '1b' : main, gx, gy, 136, 106), colour: white });
        prefix.split('').reverse().forEach((c, k) => {
            shapes.push({ paths: glyphAt(c === '1' ? '1b' : c, gx - 144 - k * 128, gy + 5, 118, 100), colour: pale });
        });
        return { shapes };
    });
    item(s, 'cruise', cruiseSet ? cruiseSet + '/' + !!cruise.active : '', cruiseSet ? () => {
        const shapes = [];
        number(shapes, String(Math.round(cruiseSet)), X(509), Y(195), 26, cruise.active ? green : grey, 'r');
        return { shapes };
    } : null);
    // The rev counter's numeral next to the needle is lit.
    const near = finite(rpm) ? clamp(Math.round(rpm / 1000), 0, 8) : -1;
    const lit = near >= 0 && Math.abs(near - rpm / 1000) < .6 ? near : -1;
    item(s, 'tick', String(lit), () => {
        const shapes = [];
        if (lit >= 0) number(shapes, String(lit), X(NX[lit]), Y(RP[lit][1]) - 12, 24, '#ffffff', 'l', -3);
        return { shapes };
    });
    right(s, i, page);

    // A new face repaints everything; only what differs from the frame shown is sent.
    const before = fresh && t.shown ? Buffer.from(s.art.d) : null;
    if (fresh) {
        compose(s, { x: 0, y: 0, w: W, h: H });
        if (before) {
            const old = { w: W, h: H, d: before };
            for (let y = 0; y < H; y += 120) {
                for (let x = 0; x < W; x += 480) {
                    const dirtyRect = changedBounds(old, s.art, 0, 0, y, y + 120, x, x + 480);
                    if (dirtyRect) s.regions.push({ rect: dirtyRect });
                }
            }
        } else s.regions.push({ rect: { x: 0, y: 0, w: W, h: H } });
        t.shown = true;
    } else {
        for (const r of merge(t.dirty.filter(Boolean))) {
            compose(s, r);
            s.regions.push({ rect: r });
        }
    }
}
// Overlapping rectangles are composed and sent once.
function merge(rects) {
    const out = [];
    for (let r of rects) {
        for (let k = 0; k < out.length;) {
            if (!meets(out[k], r)) { k++; continue; }
            const o = out.splice(k, 1)[0];
            const x = Math.min(o.x, r.x), y = Math.min(o.y, r.y);
            r = { x, y, w: Math.max(o.x + o.w, r.x + r.w) - x, h: Math.max(o.y + o.h, r.y + r.h) - y };
            k = 0;
        }
        out.push(r);
    }
    return out;
}

// --- The layer: the packed panel picture, and over it the lit rails and gauges (in the photo's coordinates). ---
function shader() {
    return `precision highp float;
varying vec2 v_uv;
uniform sampler2D u_art;
uniform vec4 u_map, u_light, u_rail, u_mode, u_fx;
float inside(float a){return clamp(a*${S}+.5,0.,1.);}
vec3 mix3(vec3 a,vec3 b,vec3 c,float t,float m){return t<m?mix(a,b,t/m):mix(b,c,(t-m)/(1.-m));}
vec3 gauge(vec3 rgb,vec2 q,float x0,float x1,float y0,float y1,float f){
    float t=(q.y-y0)/(y1-y0);
    if(t<0.||t>.982||fract(t*4.)>.928||t<1.-f)return rgb;
    float x=q.x-mix(x0,x1,t);
    return mix(rgb,vec3(1.,.992,.969),inside(min(x,9.5-x)));
}
void main(){
    vec2 p=v_uv*vec2(1920.,720.);
    if(p.y>=656. && p.x>=u_mode.w && p.x<u_mode.w+90.){gl_FragColor=vec4(0.);return;}
    float x=floor(p.x),group=floor(x*.25),lane=x-4.*group,col=group*3.+max(lane-1.,0.);
    vec4 a=texture2D(u_art,vec2((col+.5)/1440.,v_uv.y));
    vec4 b=texture2D(u_art,vec2((min(col+1.,1439.)+.5)/1440.,v_uv.y));
    vec3 rgb=lane<.5?a.rgb:lane<1.5?vec3(a.a,b.rg):lane<2.5?vec3(a.ba,b.r):a.gba;
    vec2 q=vec2((p.x+9.)/${S},(p.y-71.)/${S}+58.);
    float yr=u_rail.y;
    if(q.y>=yr && q.y<317.5 && q.x>560. && q.x<810.){
        float foot=clamp((q.y-302.)/15.5,0.,1.);foot*=foot;
        float left=q.y<302.?737.-(q.y-60.)*.594+1.:mix(594.,570.,foot);
        float ro=803.-(q.y-59.)*.5865;
        float right=q.y<303.?ro-1.:mix(ro,640.,foot);
        float t=clamp((q.y-59.)/258.,0.,1.);
        vec3 red=q.x<ro-11.?mix3(vec3(1.,.6,.486),vec3(1.,.475,.373),vec3(1.,.263,.176),clamp((q.y-159.)/158.,0.,1.),.45):
            mix3(vec3(1.,.337,.2),vec3(1.,.196,.11),vec3(.988,.243,.157),t,.47);
        rgb=mix(rgb,red,inside(min(q.x-left,right-q.x)));
    }
    float speed=u_rail.x;
    if(u_mode.x>.5 && q.y>=speed && q.y<314.){
        float ll=q.y<157.?331.-(q.y-59.)*.566:q.y<163.?275.5:275.5+(q.y-161.)*.586;
        float edge=min(q.x-min(ll,366.)-1.,ll+17.-q.x);
        float t=clamp((q.y-74.)/234.,0.,1.);
        vec3 blue=t<.58?mix3(vec3(.098,.271,.816),vec3(.024,.365,.957),vec3(0.,.522,1.),t/.58,.55):
            mix3(vec3(0.,.522,1.),vec3(0.,.663,1.),vec3(0.,.753,1.),(t-.58)/.42,.57);
        rgb=mix(rgb,blue,inside(edge));
    }
    // The tips: a white bar across the rail at the reading, dark round it.
    float dy=p.y-((yr-58.)*${S}+71.);
    if(abs(dy)<6.){
        float l=737.-(yr-60.)*.594-2.4,r=803.-(yr-59.)*.5865+2.4,s=q.x+dy*.28;
        if(s>l && s<r)rgb=abs(dy)<3.?vec3(1.,.992,.969):vec3(.012,.016,.035);
    }
    if(u_mode.x>.5){
        float n=q.y<159.?-1.:1.;
        float ll=speed<157.?331.-(speed-59.)*.566:speed<163.?275.5:275.5+(speed-161.)*.586;
        dy=p.y-((speed-58.)*${S}+71.);
        float s=q.x-n*dy*.28;
        if(abs(dy)<6. && s>ll-3. && s<ll+22.)rgb=abs(dy)<3.?vec3(1.,.992,.969):vec3(.012,.016,.035);
        float c=u_mode.y;
        if(c>0.){
            float lc=c<157.?331.-(c-59.)*.566:c<163.?275.5:275.5+(c-161.)*.586;
            float d=p.y-((c-58.)*${S}+71.);
            if(abs(d)<3. && q.x>lc-1. && q.x<lc+17.)rgb=u_mode.z>.5?vec3(.792,1.,.439):vec3(1.,.992,.969);
        }
        rgb=gauge(rgb,q,198.,248.,214.,302.,u_rail.z);
    }else rgb=gauge(rgb,q,862.,812.,216.,304.,u_rail.z);
    rgb=gauge(rgb,q,785.,735.,216.,304.,u_rail.w);
    // The left plate (right edge slanting as the rails do) during a page change: drawn in from the gear outwards.
    float plate=849.-(p.y-115.)*.555-p.x;
    if(u_fx.x<1. && plate>0. && p.y>=104. && p.y<580.){
        float front=u_fx.x*900.;
        rgb=mix(vec3(7.,7.,9.)/255.,rgb,clamp((front-plate)/60.,0.,1.));
        rgb+=vec3(0.,.35,.8)*max(0.,1.-abs(front-plate)/24.)*u_fx.x;
    }
    // A change of look: the picture opens from the middle to both sides, a bright edge running ahead.
    if(u_fx.y<1.){
        float front=u_fx.y*1160.-abs(p.x-960.)-abs(p.y-360.)*.555;
        rgb*=clamp(front/90.,0.,1.);
        rgb+=mix(vec3(0.,.55,1.),vec3(1.,.2,.14),step(960.,p.x))*max(0.,1.-abs(front-45.)/45.)*step(.001,u_fx.y);
    }
    vec2 in_=step(u_map.xy,v_uv)-step(u_map.zw,v_uv);
    vec2 edge=min(v_uv-u_map.xy,u_map.zw-v_uv)*vec2(1920.,720.);
    in_*=smoothstep(vec2(0.),vec2(24.),edge);
    if(u_light.z>.5){float nx=abs(p.x-${NB.cx}.),ns=max(nx-${NB.flat}.,0.);
        if(nx<${NB.half}.&&p.y>=${NB.top}.+${NB.curve}*ns*ns){gl_FragColor=vec4(0.);return;}}
    gl_FragColor=vec4(rgb*u_light.x,u_a*u_light.y*(1.-in_.x*in_.y));
}`.replace('uniform sampler2D u_art;', 'uniform sampler2D u_art;\nuniform float u_a;');
}
function uniforms(s, send) {
    const t = s.track, gearX = s.get('gearWindowX');
    send('u_rail', t.rail);
    send('u_fx', [t.level, s.shade === undefined ? 1 : s.shade, 0, 0]);
    send('u_mode', [t.closed ? 1 : 0, t.cruise, t.cruiseOn ? 1 : 0, finite(gearX) && gearX > 0 ? gearX : gearWindow.x]);
}
// The software preview: the picture with the gauges' fills drawn as plain shapes.
function preview(s) {
    const t = s.track, out = new Canvas(W, H);
    out.d.set(s.art.d);
    const clip = { x: 0, y: 0, w: W, h: H };
    const shape = (pts, colour) => fillPaths(out, [pts.map(([x, y]) => [X(x), Y(y)])], colour, clip);
    const [speed, rpm, fuel, oil] = t.rail;
    const rl = y => 737 - (y - 60) * .594, ro = y => 803 - (y - 59) * .5865;
    const ll = y => y < 157 ? 331 - (y - 59) * .566 : y < 163 ? 275.5 : 275.5 + (y - 161) * .586;
    if (rpm < 302) shape([[rl(rpm) + 1, rpm], [ro(rpm) - 1, rpm], [ro(303), 303], [640, 317.5], [570, 317.5], [rl(302), 302]], '#ff6046');
    const tip = (l, r, y, colour) => shape([[l, y - 1.4], [r, y - 1.4], [r, y + 1.4], [l, y + 1.4]], colour);
    tip(rl(rpm) - 2, ro(rpm) + 2, rpm, white);
    const gauge = (x0, x1, y0, y1, f) => {
        for (let n = 0; n < 4; n++) {
            const a = Math.max(n / 4, 1 - f), b = (n + 1) / 4 - .018;
            if (a >= b) continue;
            const x = k => x0 + (x1 - x0) * k, y = k => y0 + (y1 - y0) * k;
            shape([[x(a), y(a)], [x(a) + 9.5, y(a)], [x(b) + 9.5, y(b)], [x(b), y(b)]], white);
        }
    };
    gauge(785, 735, 216, 304, oil);
    if (t.closed) {
        const ys = [];
        for (let y = speed; y < 314; y += 4) ys.push(y);
        ys.push(314);
        shape(ys.map(y => [Math.min(ll(y), 366) + 1, y]).concat(ys.slice().reverse().map(y => [ll(y) + 17, y])), '#0085ff');
        tip(ll(speed) - 3, ll(speed) + 22, speed, white);
        if (t.cruise) tip(ll(t.cruise) - 1, ll(t.cruise) + 17, t.cruise, t.cruiseOn ? green : white);
        gauge(198, 248, 214, 302, fuel);
    } else gauge(862, 812, 216, 304, fuel);
    return out;
}

module.exports = { id: 'id8-track', name: 'ID8 M Track', view: { panel: { x: 0, y: 0, w: W, h: H }, source: { x: 0, y: 0, w: W, h: H } },
    pages: M.pages, names: M.names, mapRect, nativeMapCrop: true, sweeps: true, data, prepare, draw, values: () => ({}),
    shader, uniforms, preview };
