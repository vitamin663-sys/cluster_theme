'use strict';
/**
 * Noto Sans KR (Adobe, SIL OFL 1.1, see fonts/OFL-NotoSansSC.txt).
 * tools/bake_hangul.py stores 32 glyphs per page. Only the software canvas
 * reads them; a title or road change never creates a panel texture.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const file = path.join(__dirname, 'fonts', 'hangul.bin');
const cache = new Map();
const size = 32, advance = 30, height = 33, baseline = 28, count = 32;
const syllables = 11172;

function index(code) {
    if (code >= 0xac00 && code <= 0xd7a3) return code - 0xac00;
    if (code >= 0x3131 && code <= 0x3163) return syllables + code - 0x3131;
    return -1;
}

function readPage(number) {
    // The first two offsets give the byte span. Keep the compressed file
    // on disk, too, instead of retaining it in the app's heap.
    const fd = fs.openSync(file, 'r');
    try {
        const pair = Buffer.alloc(8);
        if (fs.readSync(fd, pair, 0, 8, number * 4) !== 8) return null;
        const start = pair.readUInt32LE(0), len = pair.readUInt32LE(4) - start;
        if (len <= 0 || len > 32768) return null;
        const bytes = Buffer.alloc(len);
        if (fs.readSync(fd, bytes, 0, len, start) !== len) return null;
        const alpha = zlib.inflateSync(bytes);
        if (alpha.length === count * advance * height) return { alpha, atlasW: advance };
        return null;
    } finally {
        fs.closeSync(fd);
    }
}

function page(n) {
    const key = Math.floor(n / count);
    if (cache.has(key)) {
        const hit = cache.get(key);
        cache.delete(key);
        cache.set(key, hit);
        return hit;
    }
    let tile = null;
    try { tile = readPage(key); } catch (e) { /* missing or damaged kit data: use the regular fallback */ }
    // At most 495 KiB of uncompressed alpha, including after many BC changes.
    if (cache.size >= 16) cache.delete(cache.keys().next().value);
    cache.set(key, tile);
    return tile;
}
module.exports = { index, page, size, advance, height, baseline, count };
