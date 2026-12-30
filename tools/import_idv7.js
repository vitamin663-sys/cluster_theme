'use strict';
// Offline importer for trusted Studio v1 files. Packages are never executed.
const fs = require('fs'), z = require('zlib');
function check(ok, reason) { if (!ok) throw Error('IDV7: ' + reason); }
function decode(data) {
    check(/^data:image\/png;base64,/.test(data), 'embedded PNG required');
    const b = Buffer.from(data.split(',')[1], 'base64');
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    check(w && h && w <= 1920 && h <= 720 && b[24] === 8 && b[25] === 6 && !b[28], 'expected 8-bit RGBA');
    const parts = [];
    for (let i = 8; i + 12 <= b.length;) {
        const n = b.readUInt32BE(i);
        check(i + n + 12 <= b.length, 'PNG chunk');
        if (b.toString('ascii', i + 4, i + 8) === 'IDAT') parts.push(b.slice(i + 8, i + 8 + n));
        i += n + 12;
    }
    const stride = w * 4, raw = z.inflateSync(Buffer.concat(parts), { maxOutputLength: h * (stride + 1) });
    check(raw.length === h * (stride + 1), 'PNG length');
    const out = Buffer.alloc(h * stride);
    let p = 0, i = 0;
    for (let y = 0; y < h; y++) {
        const f = raw[p++];
        check(f < 5, 'PNG filter');
        for (let x = 0; x < stride; x++, i++) {
            const a = x >= 4 ? out[i - 4] : 0, u = y ? out[i - stride] : 0, c = x >= 4 && y ? out[i - stride - 4] : 0;
            const da = Math.abs(u - c), db = Math.abs(a - c), dc = Math.abs(a + u - 2 * c);
            const pred = da <= db && da <= dc ? a : db <= dc ? u : c;
            out[i] = raw[p++] + (f === 4 ? pred : f === 3 ? (a + u) >> 1 : f === 2 ? u : f === 1 ? a : 0);
        }
    }
    return { w, h, rgba: z.deflateSync(out, { level: 9 }).toString('base64') };
}
function compile(t) {
    check(t.schemaVersion === 1 && t.target.renderer === 'cluster-render' &&
        t.layout.width === 1920 && t.layout.height === 720, 'unsupported display');
    check(t.components.length <= 64 && !Object.keys(t.animations || {}).length, 'layer or animation support');
    const assets = {}, colors = t.palettes[t.palette.default].colors;
    const components = t.components.filter(c => c.visible !== false).map(c => {
        const { id, type, x, y, width, height, binding, props } = c;
        check(['gauge.bar','image','text','rect','clock'].includes(type) && !c.rotation &&
            c.opacity === 1 && c.anchor === 'top-left' && !c.animations.length, 'unsupported component ' + id);
        check(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1920 && y + height <= 720, 'bounds ' + id);
        if (type === 'gauge.bar') check(props.orientation === 'vertical' && props.direction === 'forward' &&
            props.fill.mode === 'solid' && binding.max > binding.min, 'bar ' + id);
        if (type === 'image') {
            const key = props.asset;
            if (!assets[key]) assets[key] = decode(t.assets[key].data);
            check(assets[key].w === width && assets[key].h === height, 'image size ' + id);
        }
        // A theme adapter provides dynamic visibility and measurement conversions.
        return { id, type, x: Math.round(x), y: Math.round(y), w: width, h: height,
            binding, conditional: !!c.visibleWhen, props };
    });
    return { id: t.id, name: t.name, author: t.author, version: t.version, license: t.license, colors, assets, components };
}
module.exports = { compile };
if (require.main === module) {
    const t = compile(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
    fs.writeFileSync(process.argv[3], '// Generated with tools/import_idv7.js. See NOTICE for attribution.\nmodule.exports = ' + JSON.stringify(t) + ';\n');
}
