'use strict';
const primary = v => v && typeof v === 'object' && (v.sink == null || v.sink === 0 ||
    v.sink === '0' || v.sink === 'FRONT');
const MEDIA_TYPES = { 1: 'ARTIST', 2: 'ALBUM', 3: 'TITLE' };
function cleanText(v) {
    const t = String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f\ufffd]/g, ' ').replace(/\s+/g, ' ').trim();
    return Array.from(t).slice(0, 64).join('');
}
/** playerMetadata of the front screen -> { title, artist } (two lines tagged TITLE / ARTIST / ALBUM, else three rows), or null. */
function mediaOf(v) {
    if (!primary(v)) return null;
    const type = t => {
        const key = t && typeof t === 'object' ? (t.name || t.value) : t;
        return MEDIA_TYPES[key] || String(key || '').toUpperCase();
    };
    const lines = [[cleanText(v.firstLineText), type(v.firstLineType)],
        [cleanText(v.secondLineText), type(v.secondLineType)], [cleanText(v.thirdLineText), type(v.thirdLineType)]];
    let title = '', artist = '';
    lines.forEach((l) => { if (!l[0]) return; if (l[1] === 'TITLE' && !title) title = l[0]; else if (l[1] === 'ARTIST' && !artist) artist = l[0]; });
    if (!title) { const o = lines.filter((l) => l[0] && l[1] !== 'ARTIST' && l[1] !== 'ALBUM' && l[0] !== artist)[0]; title = o ? o[0] : ''; }
    if (!artist) { const o = lines.filter((l) => l[0] && l[1] !== 'ALBUM' && l[0] !== title)[0]; artist = o ? o[0] : ''; }
    if (!title) title = cleanText(v.title || v.trackTitle);
    if (!artist) artist = cleanText(v.artist || v.artistName);
    if (!title && v.threeRowText) {
        const rows = String(v.threeRowText).split(/[\r\n]+/).map(cleanText).filter(Boolean);
        title = rows.find(r => r !== artist) || '';
        if (!artist) artist = rows.find(r => r !== title) || '';
    }
    return { title: title, artist: artist };
}


// MediaPlayer tags use a different enumeration from the HMI display lines.
function itemOf(value) {
    const rows = Array.isArray(value) ? value : value && value.metadata;
    function stringOf(value, depth) {
        if (typeof value === 'string') return value;
        if (!value || typeof value !== 'object' || depth > 3) return '';
        if (typeof value.stringValue === 'string') return value.stringValue;
        if (ArrayBuffer.isView(value)) return '';
        for (const key of Object.keys(value).slice(0,8)) {
            const text = stringOf(value[key], depth + 1);
            if (text) return text;
        }
        return '';
    }
    const item = {};
    if (!Array.isArray(rows)) return item;
    for (const row of rows.slice(0,128)) {
        if (!row || row.key == null) continue;
        const key = typeof row.key === 'object' ? row.key.name || row.key.value : row.key;
        const slot = {3:'title',5:'artist',17:'file',TITLE:'title',ARTIST:'artist',COVER_FILE:'file'}[String(key).toUpperCase()];
        if (!slot || item[slot]) continue;
        const str = stringOf(row.value, 0);
        if (str) item[slot] = slot === 'file' ? str.replace(/\0/g,'').trim() : cleanText(str);
    }
    return item;
}

// Accept local cover images only. Never put titles, file names or image data in the log.
const MAX_ART = 2 * 1024 * 1024;
function image(bytes) {
    const png = [137,80,78,71,13,10,26,10].every((n,i) => bytes[i] === n);
    if (!png && !(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)) return '';
    let encoded = '';
    if (typeof Buffer !== 'undefined') encoded = Buffer.from(bytes).toString('base64');
    else {
        for (let i = 0; i < bytes.length; i += 8192)
            encoded += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
        /* global btoa */
        encoded = btoa(encoded);
    }
    return 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + encoded;
}

// A phone can publish COVER_FILE instead of HMI cover bytes. Read the
// current local image asynchronously, with a hard limit even if it grows.
function loadCover(name, done) {
    const file = name.replace(/^file:\/\//,'');
    if (!/^\/(?:tmp|var|mnt|run|data|fs)\//.test(file) || file.length > 360 ||
        /[\\\0]/.test(file) || file.split('/').includes('..') || !/\.(?:jpe?g|png)$/i.test(file)) return;
    const fs = require('fs');
    fs.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK, (err, fd) => {
        if (err) return;
        const close = () => fs.close(fd, () => {});
        fs.fstat(fd, (error, stat) => {
            if (error || !stat.isFile() || stat.size < 16 || stat.size > MAX_ART) return close();
            const buf = Buffer.alloc(stat.size);
            function read(at) {
                fs.read(fd, buf, at, buf.length-at, at, (e, n) => {
                    if (e || !n) return close();
                    if (at+n < buf.length) return read(at+n);
                    close();
                    done(buf);
                });
            }
            read(0);
        });
    });
}

class MediaFeed {
    constructor(now, load) {
        this.now = now || Date.now;
        this.load = load || loadCover;
        this.reset();
    }
    reset() {
        this.title = this.artist = this.cover = '';
        this.id = this.partial = this.nextArt = this.itemData = null;
        this.request = null;
        this.itemTitle = false;
        this.duration = this.position = this.at = 0;
        this.playing = false;
    }
    // Prefer the HMI's song name over per-line lyrics. Only join a
    // secondary source to the active song when its artist/title agree.
    item(v) {
        const meta = itemOf(v);
        if (!meta.title && !meta.artist && !meta.file) return false;
        this.itemData = meta;
        this.enrich();
        return true;
    }
    enrich() {
        const md = this.itemData;
        if (!md || !(this.title || this.artist)) return;
        const sameArtist = md.artist && this.artist && md.artist.toLowerCase() === this.artist.toLowerCase();
        if (md.artist && this.artist && !sameArtist) return;
        if (md.title && this.title && md.title !== this.title) {
            // Keep explicit HMI titles stable when live lyrics change.
            if (!this.itemTitle || !sameArtist) return;
            this.title = md.title;
            this.cover = '';
            this.request = this.partial = null;
        }
        if (md.title && !this.title && sameArtist) {
            this.title = md.title;
            this.itemTitle = true;
        }
        if (!this.artist && md.title === this.title) this.artist = md.artist || '';
        if (!this.cover && md.file && (md.title === this.title || sameArtist)) {
            if (this.request && this.request.path === md.file) return;
            const req = this.request = { path: md.file };
            this.load(md.file, bytes => {
                if (this.request === req && !this.cover && bytes && bytes.length <= MAX_ART) this.cover = image(bytes);
            });
        }
    }
    feed(field, v) {
        if (!primary(v)) return false;
        const inner = v.coverArt && typeof v.coverArt === 'object' ? v.coverArt : {};
        const raw = [v.trackId, v.trackID, inner.trackId, inner.trackID].find(n => n != null);
        const id = raw == null ? null : String(raw);
        const different = id !== null && this.id !== null && id !== this.id;
        if (field === 'playerMetadata') {
            const md = mediaOf(v);
            const next = this.nextArt;
            const partial = id !== null && id === this.id;
            const changed = different || (!partial && ((this.title && md.title && this.title !== md.title) ||
                (this.artist && md.artist && this.artist !== md.artist)));
            if (changed || (!md.title && !md.artist)) this.reset();
            if (!md.title && !md.artist) return true;
            if (md.title) {
                this.title = md.title;
                this.itemTitle = false;
            }
            if (md.artist) this.artist = md.artist;
            if (id !== null && next && next.id === id) {
                this.cover = next.cover;
                this.partial = next.partial;
                this.nextArt = null;
            }
            this.enrich();
        } else {
            // Cover notifications may precede their new track's metadata.
            if (different && field === 'coverArt') {
                if (!this.nextArt || this.nextArt.id !== id) this.nextArt = { id, cover:'', partial:null };
                this.art(v, inner, this.nextArt);
                return true;
            }
            if (different) return false;
            if (field === 'trackProgress') {
                const e = Number(v.elapsed), t = Number(v.total);
                const scale = t > 10800 ? 1000 : 1;
                const valid = v.hasProgress !== false && v.hasProgress !== 0 && v.elapsed != null &&
                    Number.isFinite(t) && Number.isFinite(e) && t > 0 && e >= 0 && e <= t;
                this.playing = valid && this.duration === t / scale && e / scale > this.position;
                this.position = valid ? e / scale : 0;
                this.duration = valid ? t / scale : 0;
                this.at = this.now();
            } else if (field === 'coverArt') this.art(v, inner);
            else return false;
        }
        if (id !== null) this.id = id;
        return true;
    }
    art(v, inner, target = this) {
        function pick(names, fallback) {
            for (const k of names) {
                if (v[k] != null) return v[k];
                if (inner[k] != null) return inner[k];
            }
            return fallback;
        }
        let bytes = pick(['data','coverArtData','chunk','bytes','imageData'], v.coverArt || v);
        if (typeof bytes === 'string' && bytes.length <= 2800000 && typeof Buffer !== 'undefined') {
            const raw = bytes.replace(/^data:image\/(?:png|jpeg|jpg);base64,/i,'');
            if (/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) bytes = Buffer.from(raw,'base64');
        }
        if (bytes && bytes.type === 'Buffer') bytes = bytes.data;
        if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
        if (ArrayBuffer.isView(bytes) && !(bytes instanceof Uint8Array))
            bytes = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const len = bytes && bytes.length;
        const total = Number(pick(['totalSize','totalBytes','coverArtSize'], len));
        const start = Number(pick(['offset','dataOffset','coverArtOffset'], 0));
        const key = pick(['coverArtId','coverArtID'], null);
        if (!Number.isInteger(total) || total <= 0 || total > MAX_ART || !Number.isInteger(start) || start < 0 ||
            !len || start + len > total || !(bytes instanceof Uint8Array || (Array.isArray(bytes) &&
            bytes.every(n => Number.isInteger(n) && n >= 0 && n <= 255)))) {
            target.partial = null; return;
        }
        if (len === total) { target.partial = null; target.cover = image(bytes) || target.cover; return; }
        if (!target.partial || target.partial.data.length !== total || target.partial.key !== key)
            target.partial = { key, data: new Uint8Array(total), seen: new Uint8Array(total), count: 0 };
        const p = target.partial;
        p.data.set(bytes, start);
        for (let i = start; i < start + len; i++) if (!p.seen[i]) { p.seen[i] = 1; p.count++; }
        if (p.count === total) { target.cover = image(p.data) || target.cover; target.partial = null; }
    }
    snapshot() {
        const dt = Math.max(0, this.now() - this.at);
        const position = Math.min(this.duration, this.position + (this.playing ? Math.min(dt, 2000) / 1000 : 0));
        return { title: this.title, artist: this.artist, cover: this.cover, duration: this.duration,
            position, playing: this.playing && dt < 2000 && position < this.duration };
    }
}
module.exports = { MediaFeed, mediaOf, cleanText };
