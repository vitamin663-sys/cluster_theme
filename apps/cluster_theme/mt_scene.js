'use strict';
// M Track is a panel adapter. The cluster owns subscriptions, routing,
// signal age, telemetry snapshots and the only active panel timer.
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const C = require('./mt_config');
const D = require('./mt_decode');
const R = require('./mt_rpm');
const M = require('./mt_modes');
const Gd = require('./mt_guard');
const Slots = require('./mt_slots');
const { BcButton, BcPages, Peek, trackProfile } = require('./mt_bc');
const { Glide, Lead, Pace, SignPop } = require('./mt_smooth');
const { Frost } = require('./mt_frost');
const Sg = require('./cluster_vehicle');
const Probe = require('./mt_probe');
const Inspector = require('./mt_inspector');
const { flashOff } = require('./mt_sign');
const { mono } = require('./mt_clock');
let Targets = [];
try { Targets = require('./mt_probe_targets'); if (!Array.isArray(Targets)) Targets = []; } catch (e) { Targets = []; }


const num = (v) => typeof v === 'number' && isFinite(v);
const T = C.TIMING;
const HANDOVER_MS = 1500;        // the most the scene before this one stays, frozen

/** How often something happened over the last 5 s. */
const RATE_MS = 5000;
class Rate {
    constructor() { this.w = []; }
    clear() { this.w = []; }
    _drop(now) { const w = this.w; let i = 0; while (i < w.length && (now - w[i][0] > RATE_MS || now < w[i][0])) i++; if (i) w.splice(0, i); }
    add(n, now) { this.w.push([now, n]); this._drop(now); }
    per(now) { this._drop(now); return this.w.reduce((a, m) => a + m[1], 0) / (RATE_MS / 1000); }
    /** The longest time between two of them, ms. */
    gap(now) { this._drop(now); let g = 0; for (let i = 1; i < this.w.length; i++) g = Math.max(g, this.w[i][0] - this.w[i - 1][0]); return g; }
}

class TrackScene extends EventEmitter {
    constructor(o) {
        super();
        this.log = o.log;
        this.settings = o.settings;
        this.dataDir = o.dataDir || process.cwd();
        this.now = o.now || mono;       // every age and hold; Date only for the times shown
        this.mono = o.mono || mono;
        this.source = o.signals;
        this.OutClass = o.Out;
        this.socketPath = o.socket || null;
        this.get = (k) => this.settings.get(k);
        this.data = o.data;
        this.tele = this.data.tele; // Same object used by the inspector and theme controls.
        this.inspector = new Inspector(this, Targets.diagnostics);
        this.bc = new BcButton();
        this.pages = new BcPages();
        this.peek = new Peek();
        this.lights = new R.ShiftLights(C.SHIFT.perSide);
        this.glide = new Glide(this.get('revFeel'));
        this.glideAt = 0;
        this.lead = new Lead();
        this.sup = new Gd.Supervisor(T.showHoldMs);
        this.guard = Gd.createErrorGuard({ log: this.log, now: this.now });
        this.guard.onTrip(() => { if (this.stopped) return; this.log.error('M Track stopped after repeated errors'); this._tick(); });
        // any error: the theme goes at once (the 'error' hold keeps BMW's display for a moment after)
        this.guard.onError((name) => { this._noteSlots('an error in ' + name); if (this.out) { try { this.out.setShown(false); this.out.testPattern(false); } catch (e) { /* hiding anyway */ } } });
        const data = this.data;
        data.guard = this.guard.guard;
        data.onDiagnostic = (field, value) => this.inspector.feed(field, value);
        data.onRpmSample = (polled, now) => this.rate[polled ? 'read' : 'sent'].add(1, now);
        data.onRpm = (rpm, now) => {
            if (!this.panelActive || this.demo) return;
            this.lead.feed(rpm, now, 0);
            this.glide.feed(rpm, now);
        };
        data.onButton = (method, value, now) => {
            if (this.bc[method](value, now) && this.panelActive) this._bcClick();
        };
        data.onNotice = text => this._noteSlots(text);
        this.loopGuarded = this.guard.guard('tick', () => this._loop());
        this.out = null;
        this.lateUntil = null;     // after one: until when the car may still answer with its speed (_stoodStill)
        this.killed = false;
        this.restoreOn = false;
        this.demo = null;          // { start, sim } while a demo plays
        this.test = false;
        this.heldUntil = null;
        this.away = null;          // while BMW has the panel: { at, from: its latest taking, list: its list there or null, open, goneAt }
        this.lastAway = null;      // the last time it had: { at (clock), ms, list }
        this.table = null;         // the cluster's slots as last reported, and what changed in them ({ at (clock), text })
        this.tableLog = [];
        this.coldAt = null;        // when BMW's display last began to warn of 3 °C or colder
        this.hid = null;           // while hidden after having shown: { at, reason }
        this.still = { n: 0, max: 0, last: null };     // the app late with a frame while M Track shows: how often, the longest (ms)
        this.loopAt = null;
        this.nightNow = null; this.nightNext = null;   // the car's day or night as M Track follows it, and a new one with since when
        this.tableQuiet = null;    // the contents that were there while M Track showed, and ...
        this.tableRest = {};       // ... those reported for longer than a list stays open: no reason to wait
        this.slotAskAt = -1e12; this.slotWatch = -1e12; this.slotQuietAt = null;
        this.lastMode = undefined;
        this.shownAt = null;       // since when M Track shows
        this.started = 0;
        this.tickAt = null;        // the last whole tick, and when the next frame is due (monotonic ms)
        this.lastArm = 0;
        this.warnAt = null;       // when BMW last warned about the car ahead
        this.pace = new Pace();   // the cruise control's picture in motion
        this.pop = new SignPop(); // M Track's speed-limit sign in motion
        this.frost = new Frost(); // BMW's warning at 3 °C or colder, and whether its bar may be there now
        this.frostNow = false;
        this.decision = { show: false, reason: 'starting', close: false };
        this.ticks = 0;
        this.rate = { msgs: new Rate(), frames: new Rate(), sent: new Rate(), read: new Rate() };
        this.statusKey = '';
        this.stopped = false;
        this.started = this.data.started;
        this.ccSubAt = undefined;
        this._enterPages();
        this.applySetting = this.guard.guard('settings', k => this._setting(k));
        this.killPath = path.join(this.dataDir, C.FILES.kill);
    }

    /** The kill file. Only "no such file" counts as absent: a check that fails any other way counts as found. */
    _checkKill() {
        let k;
        try { fs.statSync(this.killPath); k = true; } catch (e) { k = !(e && e.code === 'ENOENT'); }
        if (k !== this.killed) {
            this.killed = k;
            this.log.warn(k ? 'kill file found (or the data folder cannot be read): M Track off' : 'kill file gone');
            if (!this.stopped) this._tick();
        }
    }

    /** crashed: the app is ending on an error (main.js), not because it was asked to. */
    stop(crashed) {
        this.inspector.close();
        this.stopped = true;
        if (this.probeTimer) clearTimeout(this.probeTimer);
        this.probeTimer = null;
        if (this.probe) this.probe.stop();
        // ended in good order while the speed-limit signals were being subscribed: nothing went wrong with them
        if (!crashed) this._probeUnmark();
        else if (this.probeMarked) this._probeWrite('error');
        if (this.out) this.out.stop();
        this.out = null;
    }

    /* ---------------- the car's speed-limit signals (read and recorded, for Diagnostics > Car signals) ---------------- */
    /**
     * The signals the build added on this head unit are read in the background, once M Track shows (probeShownMs) or a while
     * after the start (probeDelayMs), the speed limit's first, and their changes recorded (mt_probe.Live). M Track's own
     * speed-limit sign is read from two of them (mt_sign.js).
     * A mark is left in the data folder while subscribing. What a start that finds one does:
     *   'error'      the app crashed while subscribing: the signals are left alone until Car signals is opened
     *   'cut 1'      the app was cut off (the head unit switched off, most likely; or it hung): left alone this time
     *   'rested 1'   that start has been: they are subscribed again
     *   'cut 2'      cut off again: left alone until Car signals is opened
     */
    _probeSetup() {
        const targets = this.probeTargets || Targets;
        this.probe = new Probe.Live({ signals: this.source, targets, now: this.now, log: this.log, file: path.join(this.dataDir, C.FILES.history), speed: () => this.tele.get('speed'), gear: (n) => this.data._dataGear(n) });
        this.probeMark = path.join(this.dataDir, C.FILES.probeMark);
        this.probeOff = '';
        this.probeMarked = false;
        this.probeCuts = 0;
        if (!targets.length || !this.source || typeof this.source.watch !== 'function') return;
        let mark = '';
        try { mark = fs.readFileSync(this.probeMark, 'utf8').trim(); } catch (e) { mark = e && e.code === 'ENOENT' ? '' : 'error'; }
        if (mark) {
            const m = /^(cut|rested) (\d+)$/.exec(mark) || (/^\d+$/.test(mark) ? [mark, 'cut', '1'] : null);     // (a number: before 0.4.1)
            this.probeCuts = m ? Number(m[2]) : 2;
            const again = this.probeCuts < 2;
            if (!again || m[1] === 'cut') {
                this.probeOff = 'Not read since the start: the app ended last time while these were being subscribed. ' + (again ? 'The next start reads them again; opening' : 'Opening') + ' this list reads them.';
                this.log.warn('car signals: not subscribed at this start (the last one ended while subscribing them: ' + mark + ')');
                if (again) this._probeWrite('rested ' + this.probeCuts);
                return;
            }
        }
        this.probeTimer = setTimeout(this.guard.guard('car signals', () => { this.probeTimer = null; this.startProbe(); }), T.probeDelayMs);
        if (this.probeTimer.unref) this.probeTimer.unref();
    }
    /** Subscribes them now (also from Diagnostics > Car signals). */
    startProbe() {
        if (!this.probe || this.probe.running || this.stopped || !this.probe.targets.length) return;
        if (this.probeTimer) { clearTimeout(this.probeTimer); this.probeTimer = null; }
        this.probeMarked = true;
        this._probeWrite('cut ' + (this.probeCuts + 1));
        this.probeOff = '';
        const done = () => {
            if (this.stopped) return;
            this.probeTimer = setTimeout(() => { this.probeTimer = null; this._probeUnmark(); }, T.probeSettleMs);
            if (this.probeTimer.unref) this.probeTimer.unref();
        };
        this.probe.start().then(done, (e) => { this.log.warn('car signals: ' + e); done(); });
    }
    /** Takes away the mark this start left (never one it found). */
    _probeWrite(text) { try { fs.writeFileSync(this.probeMark, text); } catch (e) { /* no mark: read anyway */ } }
    _probeUnmark() {
        if (!this.probeMarked) return;
        this.probeMarked = false;
        this.probeCuts = 0;
        try { fs.unlinkSync(this.probeMark); } catch (e) { /* gone */ }
    }
    _frameMs() { return this.get('frameRate') === '60' ? T.frameMs : 2 * T.frameMs; }
    // Only the gallery controller calls this when our panel is mounted.
    _loop() {
        const t = this.mono(), f = this._frameMs();
        if (this.loopAt !== null && this.decision.show && t - this.loopAt >= T.stallMs) this._stoodStill(t - this.loopAt);
        this.loopAt = t;
        if (this.tickAt === null || t - this.tickAt >= T.tickMs - f / 2) { this.tickAt = t; this._tick(); } else this._motion();
    }

    /**
     * The app came late with a frame (the head unit busy): the cluster stood still, and from watchdogHoldMs on it faded.
     * Kept for Diagnostics > Car signals > Display, several in a row as one line.
     * At a steady speed the car says it only when asked, and nobody asked meanwhile: this tick does, and the answer has
     * lateMs. Only after a speed that was fresh when it began, and while the theme has not begun to fade.
     */
    _stoodStill(ms) {
        const now = this.now(), a = this.tele.validAt('speed');
        this.lateUntil = ms < T.watchdogHoldMs && a !== null && now - a - ms <= T.stallMs ? now + T.lateMs : null;
        const s = this.still, at = this._clock(new Date()), sec = (x) => (x / 1000).toFixed(1) + ' s';
        s.n++; s.max = Math.max(s.max, ms);
        const l = this.tableLog[this.tableLog.length - 1];
        if (l && l === s.last) { l.n++; l.max = Math.max(l.max, ms); l.at = at; l.text = 'M Track stood still ' + l.n + ' times since ' + l.from + ', for ' + sec(l.max) + ' at most'; return; }
        this._noteSlots('M Track stood still for ' + sec(ms));
        s.last = Object.assign(this.tableLog[this.tableLog.length - 1], { n: 1, max: ms, from: at });
    }
    /** M Track gone or back: with the reason, and for how long. (BMW taking the display is noted by _giveWay.) */
    _noteShown(was, d, now) {
        if (was && !d.show) {
            this.hid = { at: now, reason: d.reason };
            const why = Gd.REASONS[d.reason] || d.reason, o = d.reason === 'layerError' && this.out ? this.out.state().layerError : '';
            if (d.reason !== 'held') this._noteSlots('M Track hides: ' + why + (o ? ' (' + o + ')' : ''));
        } else if (!was && d.show) {
            const h = this.hid;
            this.hid = null;
            if (!h || h.reason !== 'held') this._noteSlots(h ? 'M Track shows again after ' + ((now - h.at) / 1000).toFixed(1) + ' s' : 'M Track shows');
        }
    }

    /* ---------------- the car's signals ---------------- */
    /**
     * What the message bar says: an open door (while it is open), else a Check Control message's own name for
     * TIMING.msgShowMs after M Track came back from giving way to it. The triangle: 2 (amber) or 3 (red, while a red
     * one is among them) while any Check Control message is active, else 1 (white) with a door open. cold: BMW's
     * own warning that it is 3 °C or colder has the bar (_frost), through the window BMW's "Door open." has; a door is
     * before it, a message's name after it.
     */
    _message(now) {
        if (this.nativeBar) return { text: '', doors: 0, triangle: 0, view: 'native' };
        const mask = D.doorMask(this.data.doorState);
        const active = num(this.tele.get('ccCount')) && this.tele.get('ccCount') > 0;
        const cc = active ? this.data._ccActive() : null;
        // a door (setting doorView): BMW's own door picture through M Track's windows, or M Track's bar alone (the demo
        // keeps its own middle). BMW takes its picture away while the door is still open and nothing says when: the
        // window onto the car closes doorSec after the last door opened, before what is behind it shows. Then M
        // Track's gear and speed are back until everything is closed: over BMW's own bar, whose window stays open
        // ('bmwbar'), or over M Track's notice ('after') where that is the choice
        const choice = this.get('doorView') || 'window', since = num(this.data.doorOpenAt) ? now - this.data.doorOpenAt : -1;
        const fresh = since >= 0 && since < Math.max(1, Math.min(60, Number(this.get('doorSec')) || 8)) * 1000;
        const view = mask && !this.demo && (choice === 'window' || choice === 'notice') ? (fresh ? choice : choice === 'window' ? 'bmwbar' : 'after') : 'bar';
        let text = '';
        if (mask) text = 'Door open';
        else if (active && (cc.red || this.overlayHandledAt !== this.data.ccNewAt) && num(this.data.ccNewAt) && now - this.data.ccNewAt >= 0 && now - this.data.ccNewAt < T.ccHoldMs + T.msgShowMs) text = cc.m ? cc.m.name : 'Check Control message';
        const triangle = active ? (cc.red ? 3 : 2) : (mask ? 1 : 0);
        if (!mask && this.frostNow && !this.demo) return { text: '', doors: 0, triangle, view: 'bmwbar', cold: true };
        return { text, doors: mask, triangle, view };
    }
    /** BMW's warning that it is 3 °C or colder: its bar is seen through M Track for coldSec (mt_frost.js). */
    _frost(now) {
        const t = this.tele, rpm = t.get('rpm'), speed = t.get('speed'), stage = t.get('stage'), was = this.frostNow;
        const running = (num(rpm) && rpm > 0) || (num(speed) && speed > T.parkedKmh);
        const showMs = Math.max(1, Math.min(60, Number(this.get('coldSec')) || 20)) * 1000;
        this.frostNow = this.frost.at({ outside: t.get('outside'), running, parked: !running && (stage === 'P' || !stage) }, now, showMs);
        if (this.frostNow === was) return;
        if (this.frostNow) this.coldAt = now;
        this._noteSlots(this.frostNow ? t.get('outside') + ' \u00b0C outside: BMW\'s cold warning now, its bar is seen through M Track' : 'the window onto BMW\'s cold warning closes');
    }
    /**
     * The speed limit M Track draws itself: { limit: km/h, off: in the dark part of the flash of BMW's speed warning }, or
     * null: BMW's own sign shows through its window (none to draw, or not a plain one), or { limit: 0, none: true } when
     * the car says there is no sign at all: the window has nothing to show. The demo has samples of its own.
     */
    _limit(now) {
        if (this.get('carSign') === false) return null;
        if (this.demo) return { limit: [50, 90, 120][Math.floor(Math.max(0, now - this.demo.start) / 6000) % 3], off: false };
        const r = this.probe ? this.probe.limit(now) : null;
        // after the start, until the car has said its limit: no sign rather than BMW's by the rev bracket and then M Track's at its
        // own place
        if (r && !r.limit && !r.none && (this.probe.running ? this.probe.signDue(now) : this.probeTimer && this.probe.signs().length)) return { limit: 0, none: true };
        return r && r.limit ? { limit: r.limit, off: flashOff(r.warn, now) } : r && r.none ? { limit: 0, none: true } : null;
    }
    /** The same in motion while it changes: with its size and glow (mt_smooth.js SignPop). */
    _sign(now) {
        const s = this._limit(now), p = this.pop.at(s ? s.limit : null, now);
        return s ? Object.assign({}, s, p) : null;
    }
    /**
     * LIM ASSIST as M Track draws it itself: { state: 0 off | 1 standby | 2 active, assist, set: the speed it is set to
     * or 0, off: in the dark part of the limiter's warning flash }, or null when the car does not say (or the setting
     * leaves it out). The demo has samples.
     */
    _lim(now) {
        if (this.get('limSymbol') === false) return null;
        if (this.demo) {      // (standing by, active, then off for the cruise control's two samples: _acc)
            const n = Math.floor(Math.max(0, now - this.demo.start) / 6000) % 4;
            return { state: this.get('accLook') === 'off' ? 1 + n % 2 : n < 2 ? 1 + n : 0, assist: true, set: 80, off: false };
        }
        const r = this.probe ? this.probe.limiter(now) : null;
        return r && r.known ? { state: r.state, assist: r.assist, set: r.set, off: r.warn && flashOff(1, now) } : null;
    }

    /**
     * The active cruise control as M Track draws it in the tyre block's place while it is on: { state: 1 on, not holding the
     * speed | 2 active, car: one ahead, bars: the distance set (1..4, 0 not known), sym: its symbol's colour, assist, set },
     * or null: off, not known, or left out by the setting. The demo has samples.
     */
    _acc(now) {
        if (this.get('accLook') === 'off') return null;
        if (this.demo) {
            const n = Math.floor(Math.max(0, now - this.demo.start) / 6000) % 4;
            return n < 2 ? null : { state: 2, car: n === 3, bars: n === 3 ? 2 : 3, sym: 2, assist: true, set: 90 };
        }
        const r = this.probe ? this.probe.cruise(now) : null;
        return r && r.known && r.state ? { state: r.state, car: r.car, bars: r.bars, sym: r.sym, assist: r.assist, set: r.set } : null;
    }
    /** Whether BMW warns about the car ahead (LDM_CRITICAL), or did a moment ago: its own display then, whatever the settings say. */
    _warnAhead(now) {
        const r = this.probe ? this.probe.cruise(now) : null;
        if (r && r.critical) { if (this.warnAt === null) this.log.warn('BMW warns about the car ahead: ' + r.why); this.warnAt = now; }
        if (this.warnAt !== null && !(now - this.warnAt >= 0 && now - this.warnAt < T.accWarnMs)) this.warnAt = null;
        return this.warnAt !== null;
    }

    /**
     * The gearbox programme as the car says it, for Diagnostics > Signals: the programme's own signal, and the number the
     * cluster's display data has for the gear (on the G21 1 in P, 2 in R, 4 in D; what it is in S and M is not known yet).
     */

    _bcClick() {
        if (this.get('bcButton') === false || this.get('info') === false) return;
        const mode = this.get('bcMode') || 'mtrack', now = this.now();
        this.lastBc = now;
        if (mode === 'peek') {
            this.peek.press(now, Math.max(3, Math.min(60, Number(this.get('bcPeekSec')) || 10)) * 1000);
            this.log.info('BC button: BMW display for ' + Math.round(this.peek.left(now) / 1000) + ' s');
        } else if (mode === 'mtrack') {
            const page = this.pages.next();
            const p = this.get('mtWidgets') || {};
            if (page && p.remember !== false && p.last !== page)
                this.settings.set('mtWidgets', Object.assign({}, p, { last: page }));
            this.log.info('BC button: page ' + page);
        }
    }

    _enterPages() {
        const p = trackProfile(this.get);
        this.pages.set(p.enabled, p.remember ? p.last : p.start);
    }

    _setting(key) {
        if (this.stopped) return;
        if (key === 'mtWidgets' || /^bcPage_/.test(key)) this._enterPages();
        if (key === 'bcMode' || key === 'info' || key === 'bcButton') this.peek.cancel();
        if (key === 'revFeel') this.glide.feel(this.get('revFeel'));
        if (key === 'enabled' && this.get('enabled') !== false) { this.guard.reset(); }
        // the watchdog off: the fade already armed must not play out
        if (key === 'watchdog' && this.get('watchdog') === false && this.out) { this.out.watchdog(false); this.lastArm = 0; }
        this._tick();
    }

    /* ---------------- decisions ---------------- */
    _parked() {
        const sp = this.tele.get('speed'), stage = this.tele.get('stage');
        const fresh = this.tele.status('speed', 1500) === 'present';
        return fresh && num(sp) && sp <= T.parkedKmh && (stage === 'P' || stage === 'N');
    }

    _state(now) {
        const t = this.tele, get = this.get;
        const mode = t.held('mode', T.gapHoldMs);
        // "BMW display now" lasts until the driver picks another mode: a mode missing for a moment is no change
        if (mode !== null && mode !== this.lastMode) {
            if (this.lastMode !== undefined && this.restoreOn) { this.restoreOn = false; this.log.info('drive mode changed: BMW display restore ends'); }
            this.lastMode = mode;
        }
        const th = this.panelActive !== undefined ? { theme: 'mtrack', why: 'fixed' } : M.themeFor(mode, get);
        const ccRule = get('ccGuard') === 'active' ? 'active' : 'new';
        const ccRecent = num(this.data.ccNewAt) && now - this.data.ccNewAt >= 0 && now - this.data.ccNewAt < T.ccHoldMs;
        const native = this.nativeNotice && this.nativeNotice();
        const red = !!(native || ccRecent) && this.data._ccActive().red;
        this.nativeBar = native === 'overlay' && !red;
        if (this.nativeBar) this.overlayHandledAt = this.data.ccNewAt;
        const recent = ccRecent && (red || this.overlayHandledAt !== this.data.ccNewAt || get('notificationMode') !== 'overlay');
        const assist = get('assistView') !== false && num(this.assistAt) &&
            now >= this.assistAt && now - this.assistAt < 1500;
        const ccActive = native === 'full' || (native === 'overlay' && red) || (!this.nativeBar && (recent || (ccRule === 'active' && num(t.get('ccCount')) && t.get('ccCount') > 0)));
        const o = this.out ? this.out.state() : { link: 'off', target: 'idle' };
        this._giveWay(now, o);
        // the Check Control list is awaited until it comes, or a moment after its interface subscribed, or ccWaitMs
        if (this.ccSubAt === undefined) {
            const st = this.data.status()[Sg.CC_IFACE];
            if (st && st !== 'waiting') this.ccSubAt = now;
        }
        const ccWaiting = !this.data.ccSeen && now - this.started >= 0 && now - this.started < T.ccWaitMs
            && !(num(this.ccSubAt) && (now - this.ccSubAt > T.ccReadMs || now < this.ccSubAt));
        const sp = t.get('speed');
        // a door open above walking pace, or at any speed when the setting says so: BMW's whole display
        const doorMoving = D.doorMask(this.data.doorState) > 0 && ((num(sp) && sp > T.doorMovingKmh) || this.get('doorView') === 'bmw');
        const parked = this._parked();
        if (this.demo && (!parked || now - this.demo.start > T.demoMaxMs)) this.stopDemo(parked ? 'finished' : 'the car moved');
        if (this.test && !parked) { this.test = false; this.log.warn('test pattern stopped: the car moved'); }
        return {
            enabled: this.panelActive === true || get('enabled') !== false,
            killed: this.killed,
            tripped: this.guard.tripped(),
            link: o.link === 'off' ? 'connecting' : o.link,
            quarantined: !!o.quarantine,
            layerError: !!o.layerError,
            restore: this.restoreOn && !this.demo && !this.test,       // (asked for after it: they show, then BMW's display again)
            ccActive, assist,
            ccWaiting,
            warnAhead: this._warnAhead(now),
            doorMoving,
            target: o.target,
            heldUntil: this.heldUntil,
            // a value the car marks invalid releases at once (not after the staleness timeout)
            speedAt: t.get('speed') === null ? null : t.validAt('speed'),
            rpmAt: t.get('rpm') === null ? null : t.validAt('rpm'),
            speedStaleMs: get('speedTimeout'),
            lateUntil: this.lateUntil,
            lastErrorAt: this.guard.lastErrorAt(),
            demo: !!(this.demo || this.test),
            moving: !parked,
            bcPeek: get('info') !== false && get('bcButton') !== false && (get('bcMode') === 'peek') && this.peek.active(now),
            theme: th.theme,
            themeWhy: th.why,
            mode,
        };
    }

    /* ---------------- BMW's list, and what else the cluster shows ---------------- */
    /**
     * The panel taken by BMW: M Track hides (the guard's 'held') and asks again after heldBackoffMs. For BMW's list
     * (the steering wheel's roller) that is the wrong time: asking while it is open pushes it away, and waiting on when it
     * has closed leaves BMW's gauges there for nothing. So the service is asked what the cluster shows, the list keeps the
     * display for as long as it is open, and M Track is back when it has closed. Anything else keeps the fixed time.
     */
    _giveWay(now, o) {
        const out = this.out;
        if (!out) return;
        const shown = out.shown || out.test;            // the test pattern has the panel as the theme does
        if ((o.target === 'waiting' || o.target === 'parked') && shown) {
            this.heldUntil = now + T.heldBackoffMs;
            this.slotAskAt = -1e12;
            if (!this.away) { this.away = { at: now, list: null }; this._noteSlots('BMW takes the display from M Track'); }
            Object.assign(this.away, { from: now, open: false, goneAt: null });
        }
        const a = this.away, off = a && now > a.from && ['', 'held', 'hold'].indexOf(this.decision.reason) < 0;
        if (a && (off || (shown && o.target === 'shown'))) {
            this.lastAway = { at: this._clock(new Date(Date.now() - (now - a.at))), ms: now - a.at, list: a.list };
            this.away = null;
            this._noteSlots(off ? 'M Track stays off: ' + this.decision.reason : 'M Track is back after ' + Math.round((now - a.at) / 100) / 10 + ' s' + (a.list ? ' (BMW\'s list ' + Slots.hex(a.list.id) + ' in ' + Slots.hex(a.list.slot) + ')' : ''));
        } else if (a && num(this.heldUntil) && now < this.heldUntil && out.slots && out.slots.at >= a.from) {
            const l = Slots.list(out.slots.table, Object.assign({}, this.tableQuiet, this.tableRest));
            if (l) {
                a.list = l; a.open = true; a.goneAt = null;
                if (now - a.from < T.listMaxMs) this.heldUntil = now + T.heldBackoffMs;
                else { this.tableRest[Slots.key(l.slot, l.id)] = true; a.open = false; }
            } else if (a.open) {
                if (a.goneAt === null) a.goneAt = now;
                else if (now - a.goneAt >= T.listGoneMs) { a.open = false; this.heldUntil = null; this.sup.ready(now); }
            }
        }
        if (!out.askSlots) return;
        // ask: while BMW has the display; once M Track has shown for a moment (what is there then takes nothing from it);
        // and for the list in Diagnostics
        if (!shown || o.target !== 'shown') this.slotQuietAt = null; else if (this.slotQuietAt === null) this.slotQuietAt = now + 2000;
        const held = this.away && num(this.heldUntil) && now < this.heldUntil;
        const watch = now - this.slotWatch < 3000 || (num(this.data.doorMoveAt) && now - this.data.doorMoveAt < T.slotDoorMs) || (num(this.coldAt) && now - this.coldAt < T.slotColdMs);
        const first = num(this.slotQuietAt) && now >= this.slotQuietAt;
        if (first) { this.slotQuietAt = Infinity; this.tableQuiet = null; }
        if (first || now - this.slotAskAt >= (held ? T.slotPollMs : watch ? T.slotWatchMs : this.get('assistView') !== false ? 500 : Infinity) || now < this.slotAskAt) { this.slotAskAt = now; out.askSlots(); }
    }
    /** The service has answered. */
    _gotSlots() {
        const entry = this.out && this.out.slots;
        const row = entry && entry.table && entry.table.slots && entry.table.slots[0x111];
        if (row && row.rows.some(r => r.map === 1 || r.map === 2)) this.assistAt = entry.at;
        const t = this.out && this.out.slots ? this.out.slots.table : null;
        if (!t) return;
        // (what is there from the start of M Track's showing: a list that opens later must not get in)
        if (!this.away && this.out.shown && this.out.state().target === 'shown') {
            const m = Slots.mapped(t), was = this.slotQuietAt === Infinity && this.tableQuiet;
            this.tableQuiet = {};
            Object.keys(m).forEach((k) => { if (!was || was[k]) this.tableQuiet[k] = true; });
        }
        const diff = Slots.changes(this.table, t), first = !this.table;
        this.table = t;
        if (!first) diff.forEach((d) => this._noteSlots(d));
    }
    _noteSlots(text) {
        this.tableLog.push({ at: this._clock(new Date()), text });
        if (this.tableLog.length > 120) this.tableLog.shift();
        this.log.info('cluster: ' + text);
    }
    _clock(d) { const p = (n) => (n < 10 ? '0' : '') + n; return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()); }
    /** Diagnostics > Car signals > Display: read again while it is open. */
    slotLines() {
        this.slotWatch = this.now();
        const s = this.still, a = this.away || this.lastAway, L = (l) => (l ? 'BMW\'s list, ' + Slots.hex(l.id) + ' in slot ' + Slots.hex(l.slot) : 'not its list');
        return [this.away ? '# BMW has the display now: ' + L(a.list) : a ? '# BMW last took the display at ' + a.at + ' for ' + Math.round(a.ms / 100) / 10 + ' s: ' + L(a.list) : '# BMW has not taken the display from M Track since the start.',
            s.n ? '# M Track stood still ' + (s.n === 1 ? 'once' : s.n + ' times') + ' since the start, for ' + (s.max / 1000).toFixed(1) + ' s' + (s.n === 1 ? '' : ' at most') + ' (from ' + (T.watchdogHoldMs / 1000).toFixed(1) + ' s on it fades).'
                : '# M Track has not stood still since the start (' + T.stallMs / 1000 + ' s or more).']
            .concat(this.table ? Slots.lines(this.table) : ['Nothing from cluster-render yet (it answers while M Track is on).'], ['> What changed, the newest first'],
                this.tableLog.length ? this.tableLog.slice().reverse().map((h) => h.at + '  ' + h.text) : ['Nothing yet.']);
    }



    // Only the cluster coordinator may grant the panel. Preserve signal history while inactive.
    _openOutput(existing) {
        this.out = new (this.OutClass || require('./mt_cluster').ClusterOut)({ log: this.log, now: this.now, socket: this.socketPath || undefined });
        this.away = null; this.table = null;
        if (this.out.on) {
            this.out.on('slots', this.guard.guard('slots', () => this._gotSlots()));
            this.out.on('note', (text) => this._noteSlots(text));
        }
        if (this.out.on && this.panelActive) {
            const current = this.out;
            current.on('change', () => {
                if (this.out === current && this.panelActive && !this.stopped) {
                    this.tickAt = null;
                    this.tickAt = null;
                }
            });
        }
        this.out.start(existing);
    }

    warmReady(now) {
        return num(this.stableAt) && now - this.stableAt >= T.showHoldMs &&
            now >= this.warmAt && now - this.warmAt < T.idleMs * 2;
    }

    setPanel(active, previous) {
        if (this.stopped || this.panelActive === active) return;
        this.panelActive = active;
        this.assistAt = null;
        this.slotAskAt = -1e12;
        if (active) this._enterPages();
        else this.peek.cancel();
        if (!active) {
            // Diagnostic-only optional providers must never follow us into
            // another theme. The ordinary cluster subscriptions stay live.
            if (this.probeTimer) clearTimeout(this.probeTimer);
            this.probeTimer = null;
            if (this.probe) {
                this.probe.stop();
                this._probeUnmark();
                this.probe = null;
            }
            this.demo = null;
            this.test = false;
            this.decision = { show: false, reason: 'off', close: true };
            this.sup.decide({ enabled: false }, this.now());
            if (this.out) this.out.stop();
            this.out = null;
            this.handover = null;        // its layers went with the connection
            this.shownAt = null;
            return;
        }
        const now = this.now();
        this.warmEntry = this.warmReady(now);
        this.stableAt = null;
        this.restoreOn = false;
        this.tickAt = this.loopAt = null;
        this.lastTick = this.catchUp = null;
        if (!this.probe) this._probeSetup();
        this._checkKill();
        this.killAt = now;
        if (previous) {
            // Queue the whole swap together, including freeing the old scene's
            // layer slots. Keep the background until visibility is submitted.
            const sock = previous.cr.sock;
            if (sock && sock.cork) sock.cork();
            try {
                if (previous.release) previous.release();
                this._openOutput(previous.cr);
                // the old picture stays until this theme is on screen (_handOver)
                this.handover = { ref: previous.ref, asset: previous.asset, until: now + HANDOVER_MS };
                this._tick();
            } finally {
                if (sock && sock.cork) sock.uncork();
            }
        } else this._tick();
        this.tickAt = null;
    }

    observe(now) {
        this.data.pollMoving(now);
        const state = this._state(now);
        if (state.killed || state.tripped || Gd.vehicleBlocker(state, now)) this.stableAt = null;
        else if (!num(this.stableAt) || now < this.stableAt || now - this.warmAt > T.idleMs * 2) this.stableAt = now;
        this.warmAt = now;
        this._prepareArt(now);
    }

    /**
     * M Track's still pictures, made ahead while another theme is up and the car has been steady for the show hold:
     * one a call, so no single frame is held long. mt_sheets keeps them, and entering M Track then draws nothing.
     */
    _prepareArt(now) {
        if (!num(this.stableAt) || now - this.stableAt < T.showHoldMs) return;
        try {
            const sc = this.data.scale(), opts = { numerals: this.get('scaleLabels') || 'both' };
            const key = JSON.stringify([sc.max, sc.redline, sc.profile, opts.numerals]);
            if (key !== this.artKey) {
                this.artKey = key;
                const S = require('./mt_sheets'), F = require('./mt_fonts');
                this.artJobs = [
                    () => S.panelSheet(), () => { F.num.pixels(); F.lbl.pixels(); require('./mt_art_car').pixels(); },
                    () => S.bracketSheet(-1, sc, opts), () => S.bracketSheet(1, sc, opts),
                    () => S.gaugeSheet('fuel', { word: sc.profile === 'diesel' ? 'DIESEL' : '' }),
                    () => S.gaugeSheet('oil'), () => S.limSheet(),
                ];
            }
            const job = this.artJobs.shift();
            if (job) job();
        } catch (e) { this.artJobs = []; this.log.warn('M Track: art not made ahead: ' + e.message); }
    }

    /**
     * The app itself was late with a tick (drawing, or a busy head unit), and meanwhile nobody took the car's speed or
     * rpm: they read as gone, and the show hold would start again. A hold that was running before keeps running when
     * they are back within catchUpMs. While they are missing M Track stays hidden, as ever.
     */
    _catchUp(s, now) {
        const at = this.mono();
        if (num(this.lastTick) && at - this.lastTick >= T.stallMs && this.sup.since !== null)
            this.catchUp = { since: this.sup.since, until: now + T.catchUpMs };
        this.lastTick = at;
        const c = this.catchUp;
        if (!c) return;
        const reason = Gd.blocker(s, now);
        if (!reason) { this.sup.since = c.since; this.catchUp = null; }
        else if (now > c.until || (reason !== 'nospeed' && reason !== 'norpm')) this.catchUp = null;
    }

    _tick() {
        const now = this.now();
        if (!this.panelActive) return;
        if (!this.killAt || now - this.killAt >= T.killPollMs) {
            this.killAt = now;
            this._checkKill();
        }
        this.ticks++;
        const s = this._state(now);
        if (this.warmEntry) {
            const reason = Gd.blocker(s, now);
            if (!reason) this.sup.ready(now);
            if (reason !== 'starting' || Gd.vehicleBlocker(s, now) || now - this.warmAt > T.showHoldMs) this.warmEntry = false;
        }
        this._catchUp(s, now);
        const was = this.decision.show, d = this.decision = this.sup.decide(s, now);
        this._noteShown(was, d, now);
        this._frost(now);
        // the connection: closed for off / kill / error trip, else kept (hidden layers stay loaded)
        if (d.close) {
            if (this.out) { this.out.stop(); this.out = null; this.handover = null; this.log.info('renderer connection closed: ' + d.reason); }
        } else if (!this.out) {
            this._openOutput();
        }
        if (this.out) {
            const sc = this.data.scale();
            this.out.sheets(sc, { numerals: this.get('scaleLabels') || 'both' });
            this.out.setPreload(this.get('preload') !== false);
            this.out.batch(() => this._draw(d, s, sc, now));
        }
        // the theme is up: now the car's speed limit, for M Track's own sign (startProbe, below)
        if (!d.show) this.shownAt = null; else if (this.shownAt === null) this.shownAt = now;
        if (d.show && this.probeTimer && !this.probe.running && now - this.shownAt >= T.probeShownMs) this.startProbe();
        this._status(now, s);
    }

    /** What a tick sends: the view, the test pattern, shown or not, the watchdog. */
    _draw(d, s, sc, now) {
        const willShow = d.show || d.reason === 'hold';
        if (!d.show) this.rate.frames.clear();       // the time hidden is no wait between two frames
        if (willShow || this.ticks % 8 === 0) {
            this._count(this.out.apply(this._view(now, sc, s)), now);
            if (d.show) this.rate.frames.add(1, now);
        }
        // the test pattern follows the same decision as the theme: every release reason takes it away too
        const test = this.test && d.show;
        if (test) this.out.testPattern(true);
        else if (this.out.test) this.out.testPattern(false);
        // never visible before its own pictures have gone, while another picture is still up
        const late = !!this.handover && now >= this.handover.until;
        this.out.setShown(d.show && !this.test && !(this.handover && !late && this.out.pending && this.out.pending()));
        if (this.handover) this._handOver(d, late);
        const paused = this.wdPauseUntil && now < this.wdPauseUntil && this.wdPauseUntil - now <= 4000;
        if (d.show && !paused && this.get('watchdog') !== false && now - this.lastArm >= T.watchdogArmMs) { this.out.watchdog(true); this.lastArm = now; this._count(1, now); }
    }

    // The scene before this one is dropped once the service reports this one on the panel (dropping it in the same
    // write that shows this one showed BMW's own cluster in between). It goes at once when this theme may not show
    // (an old picture must not stay with old values), and after HANDOVER_MS in any case.
    _handOver(d, late) {
        const waiting = d.show || d.reason === 'hold' || d.reason === 'starting';
        const up = d.show && (this.test || (this.out.shown && (!this.out.onScreen || this.out.onScreen())));
        if (waiting && !late && !up) return;
        if (up) this.log.info('handover: previous picture removed after ' + Math.round(this.now() - this.handover.until + HANDOVER_MS) + 'ms');
        else if (late) this.log.info('handover: previous picture removed after ' + HANDOVER_MS + 'ms (theme not reported shown)');
        const cr = this.out.cr;
        if (cr) { cr.drop(this.handover.ref); cr.drop(this.handover.asset); }
        this.handover = null;
    }

    /** A frame between two ticks: the rev pointers alone, and only while the theme shows. Left out when the service is behind. */
    _motion() {
        const now = this.now();
        this.data.pollMoving(now);
        if (!this.out || !this.decision.show || this.test || this.out.busy()) return;
        const rpm = this.demo || num(this.tele.get('rpm')) ? this._glide(now) : null;
        if (rpm === null) return;
        this.out.batch(() => this._count(this.out.move(require('./mt_view').motion(rpm, this.lastScale)), now));
        this.rate.frames.add(1, now);
    }
    /** Keeps speed and rpm fresh: the car notifies only on change, and not at every change. */

    /** The rpm to draw now. */
    _glide(now) {
        const dt = (now - this.glideAt) / 1000;
        this.glideAt = now;
        return this.glide.at(now, dt);
    }

    /** The car's values now; the clock run on from when the cluster last sent it. */

    _view(now, sc, s) {
        let t;
        if (this.demo) t = this._demoSnap(now);
        else t = this.data.snapshot(now);
        const rpmIn = num(t.rpm) ? t.rpm : null;
        const leadMs = Number(this.get('shiftLead')) || 0;
        const rpmLead = this.demo ? rpmIn : (num(rpmIn) ? this.lead.feed(rpmIn, now, leadMs, 300) : null);
        if (num(rpmIn)) this.glide.feed(rpmIn, now);     // the demo's; the car's own are fed as they come
        const rpmShown = num(rpmIn) ? this._glide(now) : null;
        const cold = R.coldLimit(t.oil, sc, this.data.coldOptions());
        const shift = this.lights.update(rpmLead, sc, cold, now, this.get('shiftFlash') !== false);
        const dn = this.get('nightDim') || 'auto';
        const night = dn === 'on' || (dn === 'auto' && this._dayNight(t.dayNight, now) === 'night');
        this.lastShift = shift; this.lastCold = cold; this.lastScale = sc;
        const acc = this._acc(now), pace = this.pace.at(acc, now, this.get('accLook') !== 'still');
        return require('./mt_view').build({
            brakes: !this.demo && this.readBrakes ? this.readBrakes() : null,
            t, sc, cold, rpm: rpmShown, shift, mode: this.demo ? (t.mode || 'sport') : s.mode,
            bc: { page: this.get('info') === false ? null : this.pages.current(), index: this.pages.index(), count: this.pages.count() },
            demo: !!this.demo, night, get: this.get, message: this._message(now), sign: this._sign(now), lim: this._lim(now), acc: acc && Object.assign(acc, { pace }),
        });
    }

    /** The car's day or night, a new one once it has stayed dayNightMs: passing under a bridge does not dim the cluster and back. */
    _dayNight(x, now) {
        if (this.nightNow === null || x === this.nightNow || x === null) { if (x !== null) this.nightNow = x; this.nightNext = null; return this.nightNow; }
        if (!this.nightNext || this.nightNext.x !== x || now < this.nightNext.at) this.nightNext = { x, at: now };
        if (now - this.nightNext.at >= T.dayNightMs) { this.nightNow = x; this.nightNext = null; this._noteSlots('the car says ' + x); }
        return this.nightNow;
    }

    _count(n, now) { this.rate.msgs.add(n, now); }

    /* ---------------- demo, restore, test ---------------- */
    startDemo() {
        if (!this._parked()) return 'The demo plays only while the car is parked';
        this.demo = { start: this.now(), sim: new (require('./mt_sim').DieselSim)({ oilStart: 45, fuelL: num(this.tele.get('fuelL')) ? this.tele.get('fuelL') : 38 }) };
        this.glide.reset(0);
        this.log.info('demo started (parked)');
        this._tick();
        return '';
    }
    stopDemo(why) {
        if (!this.demo) return;
        this.demo = null;
        this.glide.reset(null);          // the needles stand on the car's own revs at once, with nothing of the demo's in them
        this.lead = new Lead();
        this.log.info('demo stopped' + (why ? ': ' + why : ''));
    }
    _demoSnap(now) {
        const d = this.demo.sim.at((now - this.demo.start) / 1000);
        const live = this.data.snapshot(now);
        return {
            speed: d.speed, rpm: d.rpm, coolant: d.coolant, oil: d.oil, stage: d.stage, gear: d.gear, program: null,
            mode: live.mode, engine: 'diesel', fuelL: d.fuelL, rangeKm: d.rangeKm, outside: num(live.outside) ? live.outside : d.outside,
            consumption: d.consumption, avgSpeed: d.avgSpeed, tripKm: d.tripKm, tripMin: d.tripMin,
            clock: live.clock || d.clock, dayNight: live.dayNight,
        };
    }
    restore() { this.stopDemo('BMW display now'); this.test = false; this.restoreOn = true; this.log.info('BMW display restored by the user'); this._tick(); }
    resume() { this.restoreOn = false; this.log.info('M Track resumed by the user'); this._tick(); }
    testPattern(on) {
        if (on && !this._parked()) return 'The test pattern shows only while the car is parked';
        this.test = !!on;
        this._tick();
        return '';
    }
    simulateBc() { this._bcClick(); this._tick(); }
    /**
     * Parked check of the watchdog on this car: stops re-arming for 4 s. A KOMBI that plays renderer animations
     * fades the gear, speed and blades out about one and a half seconds later and the texts within about 3.5 s, and shows
     * them again when re-arming resumes; one that plays none keeps them drawn (then only a crash or exit removes a
     * hung app's theme).
     */
    watchdogTest() {
        if (!this._parked()) return 'The watchdog test runs only while the car is parked';
        if (!this.decision.show) return 'Show M Track first (SPORT, or Play demo)';
        if (this.get('watchdog') === false) return 'Turn the renderer watchdog on first';
        this.wdPauseUntil = this.now() + 4000;
        this.log.info('watchdog test: re-arming paused for 4 s');
        return 'Watch the cluster: a fade means this KOMBI plays the watchdog';
    }

    /** What the centre screen's live preview draws: the same view the cluster gets, built on demand. */
    previewModel() {
        const now = this.now();
        const t = this.demo ? this._demoSnap(now) : this.data.snapshot(now);
        const sc = this.data.scale();
        const cold = R.coldLimit(t.oil, sc, this.data.coldOptions());
        if (!this.prevLights) this.prevLights = new R.ShiftLights(C.SHIFT.perSide);
        const shift = this.prevLights.update(t.rpm, sc, cold, now, this.get('shiftFlash') !== false);
        const mode = this.demo ? (t.mode || 'sport') : t.mode;
        const view = require('./mt_view').build({ t, sc, cold, rpm: t.rpm, shift, mode, bc: { page: this.pages.current(), index: this.pages.index(), count: this.pages.count() },
            demo: !!this.demo, night: false, get: this.get, message: this._message(now), sign: this._limit(now), lim: this._lim(now), acc: this._acc(now) });
        return { view, t, sc, cold, rpm: t.rpm, shift, mode, get: this.get, speedText: require('./mt_format').speed(t.speed, this.get('speedCal')) };
    }

    /* ---------------- status ---------------- */
    status() {
        const now = this.now(), d = this.decision, o = this.out ? this.out.state() : null;
        // the scale and the cold limit as the settings and the car say now (also while no view is built: M Track off)
        const sc = this.data.scale();
        const cold = this.demo ? this.lastCold : R.coldLimit(this.tele.get('oil'), sc, this.data.coldOptions());
        const sigs = this.data.status();
        return {
            showing: d.show, reason: d.reason, reasonText: d.reason === 'held' && this.away && this.away.open ? 'BMW\'s list is open on the cluster' : Gd.REASONS[d.reason] || d.reason,
            reasonDetail: d.reason === 'layerError' && o ? o.layerError : '',
            mode: this.tele.get('mode'), modeRaw: this.data.modeRaw, theme: M.themeFor(this.tele.get('mode'), this.get).theme,
            demo: !!this.demo, test: this.test, restore: this.restoreOn, parked: this._parked(),
            renderer: o, signals: sigs,
            // fresh as each is meant to be: speed and rpm by their guard timeouts, the tyres by their 10 s reads
            telemetry: this.tele.table({ speed: 1000, rpm: 1500, tyreP: T.tyreStaleMs, tyreT: T.tyreStaleMs, tyreTarget: T.tyreStaleMs }),
            scale: sc, cold, shift: this.out ? this.lastShift : null,
            bc: { mode: this.get('bcMode'), page: this.pages.current(), clicks: this.bc.clicks, source: this.bc.lastSource,
                available: this.bc.available(), ago: this.lastBc ? now - this.lastBc : null, peekLeft: this.peek.left(now) },
            errors: this.guard.count(), tripped: this.guard.tripped(), killed: this.killed, killPath: this.killPath,
            msgRate: Math.round(this.rate.msgs.per(now)),
            // frames sent a second and the longest wait between two; new rpm values a second, as the car sent them and as read
            motion: { fps: Math.round(this.rate.frames.per(now)), gap: this.rate.frames.gap(now), sent: Math.round(this.rate.sent.per(now) * 10) / 10, read: Math.round(this.rate.read.per(now) * 10) / 10 },
            engine: this.tele.get('engine'), sign: this._limit(now), lim: this._lim(now), acc: this._acc(now),
        };
    }
    _status(now, s) {
        const key = [this.decision.reason, s.mode, !!this.demo, this.test, this.restoreOn, this.out && this.out.state().link,
            this.out && this.out.state().target, this.killed, this.guard.tripped()].join('|');
        if (key !== this.statusKey || now - (this.statusAt || 0) > 1000) {
            if (key !== this.statusKey) this.log.info('status: ' + key);
            this.statusKey = key; this.statusAt = now;
            this.emit('status');
        }
    }
}

module.exports = { TrackScene };
