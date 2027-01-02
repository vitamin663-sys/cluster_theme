'use strict';
const MEDIA_TYPES = { 1: 'ARTIST', 2: 'ALBUM', 3: 'TITLE' };
function cleanText(v) {
    const t = String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f\ufffd]/g, ' ').replace(/\s+/g, ' ').trim();
    return Array.from(t).slice(0, 64).join('');
}
/** playerMetadata of the front screen -> { title, artist } (two lines tagged TITLE / ARTIST / ALBUM, else three rows), or null. */
function mediaOf(v) {
    if (!v || typeof v !== 'object') return null;
    if (v.sink !== undefined && v.sink !== 0 && v.sink !== 'FRONT') return null;
    const type = (t) => MEDIA_TYPES[t] || String(t || '').toUpperCase();
    const lines = [[cleanText(v.firstLineText), type(v.firstLineType)], [cleanText(v.secondLineText), type(v.secondLineType)]];
    let title = '', artist = '';
    lines.forEach((l) => { if (!l[0]) return; if (l[1] === 'TITLE' && !title) title = l[0]; else if (l[1] === 'ARTIST' && !artist) artist = l[0]; });
    if (!title) { const o = lines.filter((l) => l[0] && l[1] !== 'ARTIST' && l[1] !== 'ALBUM' && l[0] !== artist)[0]; title = o ? o[0] : ''; }
    if (!artist) { const o = lines.filter((l) => l[0] && l[1] !== 'ALBUM' && l[0] !== title)[0]; artist = o ? o[0] : ''; }
    if (!title && v.threeRowText) {
        const rows = String(v.threeRowText).split(/[\r\n]+/).map(cleanText).filter(Boolean);
        title = rows[0] || ''; artist = rows[1] || '';
    }
    return { title: title, artist: artist };
}


// HMI_CID. Keep image data outside the telemetry log. No URL or file fetches.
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

class MediaFeed {
    constructor(now) { this.now = now || Date.now; this.reset(); }
    reset() {
        this.title = this.artist = this.cover = '';
        this.id = this.partial = null;
        this.duration = this.position = this.at = 0;
        this.playing = false;
    }
    feed(field, v) {
        if (!v || typeof v !== 'object' || (v.sink !== undefined && v.sink !== 0 && v.sink !== 'FRONT')) return false;
        const inner = v.coverArt && typeof v.coverArt === 'object' ? v.coverArt : {};
        const raw = [v.trackId, v.trackID, inner.trackId, inner.trackID].find(n => n != null);
        const id = raw == null ? null : String(raw);
        const different = id !== null && this.id !== null && id !== this.id;
        if (field === 'playerMetadata') {
            const md = mediaOf(v);
            if (!md.title || different || (this.title && (this.title !== md.title || this.artist !== md.artist))) this.reset();
            this.title = md.title;
            this.artist = md.artist;
        } else {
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
    art(v, inner) {
        function pick(names, fallback) {
            for (const k of names) {
                if (v[k] != null) return v[k];
                if (inner[k] != null) return inner[k];
            }
            return fallback;
        }
        let bytes = pick(['data','coverArtData','chunk','bytes','imageData'], v.coverArt || v);
        if (bytes && bytes.type === 'Buffer') bytes = bytes.data;
        if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
        const len = bytes && bytes.length;
        const total = Number(pick(['totalSize','totalBytes','coverArtSize'], len));
        const start = Number(pick(['offset','dataOffset','coverArtOffset'], 0));
        if (!Number.isInteger(total) || total <= 0 || total > MAX_ART || !Number.isInteger(start) || start < 0 ||
            !len || start + len > total || !(bytes instanceof Uint8Array || (Array.isArray(bytes) &&
            bytes.every(n => Number.isInteger(n) && n >= 0 && n <= 255)))) {
            this.partial = null; this.cover = ''; return;
        }
        if (len === total) { this.partial = null; this.cover = image(Uint8Array.from(bytes)); return; }
        if (!this.partial || this.partial.data.length !== total || (start === 0 && this.partial.seen[0]))
            this.partial = { data: new Uint8Array(total), seen: new Uint8Array(total), count: 0 };
        const p = this.partial;
        p.data.set(bytes, start);
        for (let i = start; i < start + len; i++) if (!p.seen[i]) { p.seen[i] = 1; p.count++; }
        if (p.count === total) { this.cover = image(p.data); this.partial = null; }
    }
    snapshot() {
        const dt = Math.max(0, this.now() - this.at);
        const position = Math.min(this.duration, this.position + (this.playing ? Math.min(dt, 2000) / 1000 : 0));
        return { title: this.title, artist: this.artist, cover: this.cover, duration: this.duration,
            position, playing: this.playing && dt < 2000 && position < this.duration };
    }
}
module.exports = { MediaFeed, mediaOf, cleanText };
