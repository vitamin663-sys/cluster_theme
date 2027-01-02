'use strict';
/**
 * nsk_map.js (0.19.0) - the phone's map in a window of HORIZON, in the left card's place (setting mapWindow, off by default; bench only).
 *
 * The map is another app's video on cluster-render's `map` target (Maps on cluster). cluster-render lets an app that draws the panel with
 * layers only take that target into its own picture (PROTOCOL.md "Hosting from layers"): the video is then drawn UNDER our lowest layer, so it
 * is seen only where our layers are see-through. This module decides when to ask for it and when it may be seen; it draws nothing and asks
 * the car nothing.
 *
 * `hosting` with state `live` says only that the place is ours, not that a picture comes. Whether one comes is read from the service's status text,
 * which the engine asks for twice a second anyway: a line per layer of every app and, under it, a video's counters
 *     layer 7 video of waze-on-cluster on panel, content z 0: shown
 *       412 sent, 3 unchanged, 0 within threshold, 9 superseded, ...
 *   - a frame offered moves one of the four (a repeated picture of a parked car: `unchanged` or `superseded`): the source is alive;
 *   - a new picture moves `sent` (or `within threshold`): the map changes.
 *
 * off -> (a source on `map` whose counters move) -> asking (hosted, the window still closed: the card stays) -> (live, and the same app's video
 * shown on the panel, its counters moving) -> live (the window open) -> lost: the window closes at once, the map goes back to its own target, and
 * it is asked for again only after a wait and only while its counters move there. Anything not understood keeps the window closed.
 *
 * CarPlay Map Mirror (0.2.0 on) copies the centre screen, so it has a map only while CarPlay's Dashboard is there; elsewhere it hides its layer
 * itself. That is no loss: the window closes (state `paused`), the place stays asked for, and it opens again with the first frames.
 *
 * What it cannot see: a source that keeps sending a picture that no longer follows the phone while the car stands (a parked map looks the same).
 * While the car moves, a picture that does not change for FROZEN_MS counts as frozen.
 */
const RECT = [168, 220, 408, 180];        // the window on the panel (the map target's 1088 x 480, 0.375 times)
const ASK_MS = 4000;          // asked for and no picture in our window: given back
const STALE_MS = 3000;        // no frame of any kind for this long: lost (cluster-render itself waits 6 s, its stall_ms)
const FROZEN_MS = 10000;      // the car moving and the same picture for this long: frozen (as Maps on cluster's own freeze_ms)
const MOVING_KMH = 10;
const WAIT_MS = 10000;        // before it is asked for again after a loss; doubled each time in a row
const WAIT_MAX_MS = 60000;
const LOGS = 60;              // lines a Show

const LAYER = /^layer (\d+) video of (.+) on (\w+), [^:]*: (\w+)(?: - .*)?$/;
const STATS = /^\s.*?(\d+) sent, (\d+) unchanged, (\d+) within threshold, (\d+) superseded\b/;

// Keep the host fixed for the whole visit. A host change forces the
// producer to start a new video layer and send an initial whole picture.
function hostOptions(rect, targets, crop) {
    const opts = { target:'map', x:rect[0], y:rect[1], w:rect[2], h:rect[3], shown:true };
    // The stock iDrive 7 map is 1088x480. Select an even, centred region
    // with one source pixel per panel pixel. Leave custom map sizes alone.
    if (crop && /(?:^|[, ])map:1088x480(?:[, ]|$)/.test(targets || '')) {
        opts.src_x = (1088-opts.w)/2;
        opts.src_y = (480-opts.h)/2;
        opts.src_w = opts.w;
        opts.src_h = opts.h;
    }
    return opts;
}

// Optional counters in the same status reply we already use for liveness.
// The write count measures submissions, not the phone or display refresh rate.
const DETAIL = /, (\d+) failed [(]\d+ [^)]+[)], (\d+) KB, .*?, (\d+) packed, (\d+) back to exact, (\d+) budget holds/;
const CAP = /^upload: cap (\d+) KB[/]s/m;
const REPORT_MS = 10000;
/** The videos in the service's status text: [{ id, app, target, state, any, fresh }] (any: frames offered; fresh: pictures that changed). A video
 *  whose counters are not there is left out: nothing is known of it. */
function videos(text, detailed) {
    const out = [], lines = String(text).split(/\r?\n/);
    for (let i = 0; i + 1 < lines.length; i++) {
        const l = LAYER.exec(lines[i]), s = l && STATS.exec(lines[i + 1]);
        if (!s) continue;
        const v = { id:l[1], app:l[2], target:l[3], state:l[4],
            any:Number(s[1])+Number(s[2])+Number(s[3])+Number(s[4]), fresh:Number(s[1])+Number(s[3]) };
        if (detailed) {
            const d = DETAIL.exec(lines[i+1]);
            if (d) v.stats = { sent:+s[1], held:+d[5], failed:+d[1], kb:+d[2], packed:+d[3],
                exact:+d[4], dropped:+s[4], quiet:+s[3] };
        }
        out.push(v);
    }
    return out;
}

class MapWindow {
    /** o: { log, now, host(rect), unhost() } - the last two reach cluster-render's client. */
    constructor(o) {
        this.log = o.log;
        this.now = o.now;
        this.host = o.host;
        this.unhost = o.unhost;
        this.reset();
    }

    /** A new connection, or none: nothing is hosted and nothing is known (the service ends a host with its connection). */
    reset() {
        this.state = 'off';
        this.report = null;
        this.hosting = '';            // the service's word on our host: live, waiting
        this.app = '';                // the source asked for
        this.seen = {};               // layer id -> { any, fresh, anyAt, freshAt, target }
        this.at = 0;                  // when it was asked for
        this.notBefore = 0;
        this.fails = 0;
        this.refusedWhy = '';
        this.stillMs = 0;             // how long the car has moved under an unchanged picture
        this.lastStep = 0;
        this.logs = 0;
        this.samples = 0;
        this.why = 'no source';
    }

    _say(m) { if (this.logs < LOGS) { this.logs++; this.log.info('map window: ' + m + (this.logs === LOGS ? ' (the last such line this Show)' : '')); } }

    /** Whether the window may be open: only while its picture is known to come. */
    open() { return this.state === 'live'; }

    /** The service refused the host: not asked for again this Show (the cluster itself goes on). */
    refused(reason) {
        this.refusedWhy = String(reason || 'refused');
        this.state = 'off';
        this.why = 'refused: ' + this.refusedWhy;
        this._say(this.why);
    }

    onHosting(ev) {
        if (!ev || ev.target !== 'map') return;
        const was = this.hosting;
        this.hosting = this.state === 'off' ? '' : String(ev.state || '');
        if (this.hosting !== was && this.hosting) this._say('host ' + this.hosting + (ev.reason ? ': ' + ev.reason : ''));
        if (this.state === 'live' && this.hosting !== 'live') this._lost('the service no longer hosts it here' + (ev.reason ? ' (' + ev.reason + ')' : ''));
    }

    /** The service's status text. */
    onStatus(text) {
        const now = this.now(), list = videos(text,true), seen = {};
        list.forEach((v) => {
            const w = this.seen[v.id], same = w && w.target === v.target && w.app === v.app;      // (moved to another target: known anew)
            seen[v.id] = { app: v.app, target: v.target, state: v.state, any: v.any, fresh: v.fresh,
                anyAt: same ? (v.any !== w.any ? now : w.anyAt) : -Infinity, freshAt: same ? (v.fresh !== w.fresh ? now : w.freshAt) : -Infinity };
        });
        this.seen = seen;
        if (this.state === 'live') {
            const live = list.find(v => v.app===this.app && v.target==='panel' && v.state==='shown');
            if (live && live.stats) {
                const cap = CAP.exec(text);
                this._report(live.id,live.stats,now,cap && cap[1]);
            } else this.report = null;
        }
    }

    _report(id, stats, now, limit) {
        const last = this.report;
        if (!last || last.id !== id || now < last.at || stats.sent < last.data.sent || stats.kb < last.data.kb) {
            this.report = { id, at:now, data:stats };
            return;
        }
        const ms = now - last.at;
        if (ms < REPORT_MS) return;
        const diff = key => stats[key] - last.data[key];
        this.report = { id, at:now, data:stats };
        if (!diff('sent') && !diff('held') && !diff('failed') && !diff('dropped')) return;
        // Reserve the transition log budget for opens, closes and failures.
        if (this.samples >= LOGS) return;
        this.samples++;
        this.log.info('map window: stats ' + Math.round(ms/1000) + 's sent=' + (diff('sent')*1000/ms).toFixed(1) +
            '/s map=' + Math.round(diff('kb')*1000/ms) + 'KB/s cap=' + (limit||'?') +
            ' packed=' + diff('packed') + ' exact=' + diff('exact') + ' held=' + diff('held') +
            ' replaced=' + diff('dropped') + ' quiet=' + diff('quiet') + ' failed=' + diff('failed'));
    }

    /** The source on `map` whose frames come, or null. Shown or not: under the panel its own target may be anything but stalled. */
    _source() {
        const now = this.now(), k = Object.keys(this.seen).filter((id) => {
            const v = this.seen[id];
            return v.target === 'map' && (v.state === 'shown' || v.state === 'waiting') && now - v.anyAt < STALE_MS;
        })[0];
        return k === undefined ? null : this.seen[k];
    }
    /** The asked source's video in our window, drawn, its frames coming; or null. */
    _picture() {
        const now = this.now(), k = Object.keys(this.seen).filter((id) => {
            const v = this.seen[id];
            return v.target === 'panel' && v.app === this.app && v.state === 'shown' && now - v.anyAt < STALE_MS;
        })[0];
        return k === undefined ? null : this.seen[k];
    }

    /** The asked source's video is in our window but hidden by its own app (Mirror off the Dashboard): it has nothing to show just now. */
    _hiddenByApp() {
        return Object.keys(this.seen).some((id) => { const v = this.seen[id]; return v.target === 'panel' && v.app === this.app && v.state === 'hidden'; });
    }

    _end(why) {
        this.report = null;
        this.state = 'off';
        this.hosting = '';
        this.stillMs = 0;
        this.why = why;
        this.unhost();
    }
    _lost(why) {
        this._end(why);
        const wait = Math.min(WAIT_MAX_MS, WAIT_MS * Math.pow(2, this.fails));
        this.fails = Math.min(this.fails + 1, 10);
        this.notBefore = this.now() + wait;
        this._say('closed: ' + why + '; asked for again in ' + wait / 1000 + ' s at the earliest');
    }

    /** Every tick. want: the setting is on and HORIZON shows, settled and not giving way; speed: km/h or null. */
    step(want, speed, rect = RECT, nativeCrop) {
        const now = this.now(), dt = this.lastStep ? Math.min(1000, Math.max(0, now - this.lastStep)) : 0;
        this.lastStep = now;
        if (!want) {
            if (this.state !== 'off') { this._end('not wanted now'); this._say('closed: the look, a pop-up or the setting'); }
            return;
        }
        if (this.state === 'off') {
            if (this.refusedWhy || now < this.notBefore) return;
            const s = this._source();
            if (!s) { if (!this.fails) this.why = 'no source'; return; }
            this.app = s.app;
            this.state = 'asking';
            this.hosting = '';
            this.at = now;
            this.why = 'asking';
            this._say('asking for the map of ' + s.app);
            if (this.host(rect, nativeCrop && this.app === 'waze-on-cluster') === false) this.refused('the client did not take it');
            return;
        }
        const p = this._picture();
        if (this.state !== 'live' && !p && this._hiddenByApp()) { this.state = 'paused'; this.why = 'its app has no map to show now'; return; }
        if (this.state === 'paused' && !p) { this.state = 'asking'; this.at = now; }        // shown again, or gone: its frames have the usual time
        if (this.state === 'asking' || this.state === 'paused') {
            if (this.hosting === 'live' && p) {
                this.state = 'live';
                this.why = 'live';
                this.stillMs = 0;
                this.liveAt = now;
                this._say('open: ' + this.app + '\'s frames come');
            } else if (now - this.at >= ASK_MS) this._lost('no picture of ' + this.app + ' in the window after ' + ASK_MS / 1000 + ' s (host ' + (this.hosting || 'not answered') + ')');
            return;
        }
        if (!p && this._hiddenByApp()) {
            this.state = 'paused';
            this.why = 'its app has no map to show now';
            this._say('closed: ' + this.app + ' has no map to show now; it opens again with the next one');
            return undefined;
        }
        if (!p) return this._lost('no frame for ' + STALE_MS / 1000 + ' s, or its layer is not shown');
        if (p.freshAt === now || now - p.freshAt < 1000) this.stillMs = 0;
        else if (typeof speed === 'number' && speed >= MOVING_KMH) this.stillMs += dt;
        if (this.stillMs >= FROZEN_MS) return this._lost('the picture has not changed for ' + FROZEN_MS / 1000 + ' s while the car moves');
        if (now - this.liveAt >= WAIT_MAX_MS) this.fails = 0;      // a minute of map: the next loss waits the shortest time again
        return undefined;
    }

    status() { return 'map window ' + this.state + (this.state === 'live' ? ' (' + this.app + ')' : ' (' + this.why + ')'); }
}

module.exports = { MapWindow, hostOptions, videos, RECT, ASK_MS, STALE_MS, FROZEN_MS, WAIT_MS };
