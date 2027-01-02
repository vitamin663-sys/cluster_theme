'use strict';
const NskEngine = require('./nsk_engine');
const { VehicleData } = require('./cluster_vehicle');
const { KEY, LABEL } = require('./mt_modes');
const catalog = require('./idv_catalog');
const { driveMode } = require('./mt_decode');
const { pending } = require('./mt_handover');
const SHOWN_WAIT_MS = 1000;   // the most M Track stays, frozen, when the service never reports the new picture shown
const COLLECT_MS = 900;       // after a look change: the pictures it made have gone to the service

// Each look change makes megabytes of buffers that Node frees only when it gets round to it. Changing back and forth
// took the app past its memory threshold (232 MB of 192 MB) and the car closed it. Nothing leaks: collect them.
function collector() {
    try {
        require('v8').setFlagsFromString('--expose_gc');
        const gc = require('vm').runInNewContext('gc');
        return typeof gc === 'function' ? gc : null;
    } catch (e) { return null; }
}

// One owner for Show, Hide, auto-start, vehicle readiness and panel teardown.
// Both signal decoders can stay warm. Only the selected renderer gets a socket.
// The change between them, in ms: closing an open widget, going dark, appearing.
const SWAP = { close: 500, out: 250, in: 450 };
// A page shown with ID8 M's own opening motion, without writing it down as the driver's choice.
function goTo(scene, page, now) {
    const from = scene.page;
    scene.page = page;
    const bc = scene.widgets && scene.widgets.bc;
    if (bc && from !== page && scene.liveBC) bc.begin(from, page, now);
}
// ID8 M and ID8 M Track read the same signals for the same widget pages.
const isId8 = owner => owner === 'id8-m' || owner === 'id8-track';
class Cluster extends NskEngine {
    constructor(ctx) {
        super(ctx, { Client: require('./mt_render_client').ClusterRender });
        this.slot = null;
        this.targetLook = this.select();
        this.owner = null;
        // Install the shared decoding profile before any watches start.
        this.vehicle = new VehicleData(this.sig, this.log, this.now, ctx.signals, ctx.settings);
        this.sig.vehicle = this.vehicle;
        this.themeContext = ctx;
        this.trackScene = null;
        this.collect = collector();
        this.collectTimer = null;
        this.baseTickMs = this.tickMs;
        this.sig.onDriveMode = raw => {
            const slot = driveMode(raw);
            if (!slot || slot === this.slot || this.stopped) return;
            this.slot = slot;
            this.routeLook();
        };
        this.settings.onChange(key => {
            if (this.trackScene) this.trackScene.applySetting(key);
            if (key === 'frameRate' && this.owner === 'mtrack' && this.timer) {
                clearInterval(this.timer);
                this._startTrackFrames();
            }
            if (key === 'id8FrameRate' && this.idv && this.timer) {
                clearInterval(this.timer);
                this.tickMs = this._panelTickMs();
                this.timer = this._every(() => this._tick(), this.tickMs);
            }
            this._syncProfile();
            this.routeLook();
        });
        this._syncProfile();
        this.model.configure(this._modelCfg());
    }

    _syncProfile() {
        const auto = this.settings.get('clusterFamily') === 'auto';
        const slots = Object.keys(KEY).map(k => KEY[k]).concat('modeFallback');
        this.trackAssigned = auto && slots.some(key => this.settings.get(key) === 'mtrack');
    }

    // Gallery diagnostics and the selected theme share the same panel adapter.
    get track() {
        if (!this.trackScene) {
            const ctx = this.themeContext;
            const panel = this.trackScene = new (require('./mt_scene').TrackScene)({
                log:ctx.log, signals:ctx.signals, settings:ctx.settings, now:this.now,
                data:this.vehicle, dataDir:ctx.dataDir,
                socket:process.env.NSK_BENCH === '1' ? process.env.NSK_BENCH_SOCKET : null
            });
            panel.panelActive = false;
            panel.nativeNotice = () => this._nativeNotice();
            panel.readBrakes = () => this.sig.brakeIndicators();
            panel.warmWanted = () => this.state === 'on' && (this.owner === 'classic' || this.owner === 'factory' || this.idv) &&
                this.settings.get('clusterFamily') === 'auto' && !this.vs.hold() && !this.vs.drop();
        }
        return this.trackScene;
    }

    start() {
        const pending = super.start();
        // No extra frame loop or warm-up subscriptions. Use the app's
        // existing vehicle readiness checks even when another theme is visible.
        if (this.trackAssigned) this.track.observe(this.now());
        return pending;
    }

    // Once per burst, a moment after a change, so that it never sits between a mode and its picture.
    _collectSoon() {
        if (!this.collect || this.collectTimer) return;
        this.collectTimer = setTimeout(() => {
            this.collectTimer = null;
            const before = process.memoryUsage().rss, t = this.now();
            this.collect();
            this.log.info('memory after look change: ' + Math.round(before / 1048576) + ' -> ' +
                Math.round(process.memoryUsage().rss / 1048576) + ' MB in ' + Math.round(this.now() - t) + 'ms');
        }, COLLECT_MS);
        if (this.collectTimer.unref) this.collectTimer.unref();
    }

    stop(orderly) {
        if (this.collectTimer) clearTimeout(this.collectTimer);
        this.collectTimer = null;
        super.stop(orderly);
        if (this.trackScene) this.trackScene.stop(!orderly);
    }

    // Manual OFF takes priority over drive-ready startup across ignition cycles.
    powerOn() {
        return this.state === 'on' || this.state === 'connecting' ||
            (this.state === 'off' && this.settings.get('autoShow') === true &&
             !this.settings.get('appOff') && !this.auto.held && !this.auto.gaveUp);
    }

    setPower(on) {
        if (!on) {
            const result = this.hide();
            this.settings.set('appOff', true);
            return result;
        }
        const result = this.show();
        if (result.ok && this.settings.get('appOff')) this.settings.set('appOff', false);
        return result;
    }

    _bcPress(held, field) {
        if (this.idv && !this.swap && this.state === 'on' && this.settings.get('bcButton') !== false &&
            this.settings.get('info') !== false && !this._givingWay() && !this.cc.press()) {
            const scene = this.idv, blocked = !!(this.cr && this.cr.blocked);
            scene.next(this.now(), blocked);
            if (scene.widgets) {
                this.log.info('ID8 BC input ' + field + ' held=' + held + 'ms page=' + scene.page +
                    ' pending=' + scene.pendingBC + ' blocked=' + blocked);
            }
        } else if (this.owner === 'classic') super._bcPress(held, field);
    }

    select() {
        const get = k => this.settings.get(k);
        const family = get('clusterFamily');
        if (family === 'track') return 'mtrack';
        if (family === 'classic') return null;
        const look = get(KEY[this.slot] || 'modeFallback');
        return (look === 'comfort' ? get('modeComfort') : look) || 'factory';
    }

    _modelCfg() {
        const cfg = super._modelCfg();
        if (this.targetLook && !catalog.findTheme(this.targetLook) && this.targetLook !== 'mtrack' && this.targetLook !== 'factory') {
            cfg.modeSource = 'manual';
            cfg.manualMode = this.targetLook;
            cfg.instantLook = true;
        } else cfg.instantLook = false;
        return cfg;
    }

    routeLook() {
        if (this.stopped) return;
        const next = this.select();
        // On rapid mode changes keep drawing the current scene while the
        // M Track supervisor collects its normal vehicle stability interval.
        if (next === 'mtrack' && (this.idv || this.owner === 'classic') && this.state === 'on' &&
            this.track.warmWanted() && !this.track.warmReady(this.track.now())) {
            if (!this.pendingTrack) this.pendingTrack = this.now() + 1500;
            this.pendingLook = null;
            if (this.now() < this.pendingTrack) return;
        }
        this.pendingTrack = null;
        // A socket still draining would hold the next scene's pictures back
        // while the old scene goes. Keep drawing it; the newest choice wins.
        if (next !== this.targetLook && this._sameSocket(next) && this.cr.blocked) {
            if (!this.pendingLook) this.pendingLook = this.now() + 1500;
            if (this.now() < this.pendingLook) return;
        }
        this.pendingLook = null;
        if (next === this.targetLook) {
            if (this.swap && this.swap.out) this._swapBack();
            if (this.idv && !this.swap) this.idv.refresh(false);
            return;
        }
        // Between ID8 M and ID8 M Track the change is shown: the widget closes, the look goes dark, and the other
        // opens from the default screen to its own widget page. _stepSwap() comes back here when it is dark.
        if (this._pair(next)) {
            if (!this.swap || !this.swap.out) {
                const scene = this.idv, now = this.now(), open = scene.page !== 'default';
                this.swap = { out: true, at: now, close: open ? SWAP.close : 0, page: scene.page };
                if (open) goTo(scene, 'default', now);
                return;
            }
            if (!this.swap.ready) return;
            this.swap = { out: false };
        } else this.swap = null;
        const same = this._sameSocket(next) && !this.cr.blocked;
        this.targetLook = next;
        try {
            this.model.configure(this._modelCfg());
            if (this.state !== 'on' && this.state !== 'connecting') return;
            if (this.owner === this.familyOfLook()) return;
            let stable = (this.owner === 'classic' || this.owner === 'factory' || this.idv) && this.state === 'on' && this.trackScene ? this.trackScene.stableAt : null;
            // M Track on screen this moment had every condition: going straight back to it does not wait again
            if (this.owner === 'mtrack' && this.state === 'on' && this.track.decision.show) {
                this.track.warmAt = this.track.now();
                stable = this.track.warmAt - this.track.sup.holdMs;
            }
            this._dropLeftover();
            // Retain one visible layer until M Track submits its first frame.
            // M Track needs 63 of the 64 available layers on this connection.
            let previous = null;
            if (this.owner === 'mtrack' && next !== 'factory' && this.state === 'on' &&
                this.track.out && this.track.decision.show && !this.vs.hold() && !this.vs.drop()) {
                previous = this.track.out.detachPanel();
                this.transfer = previous;
                // One IDV picture fits beside the whole of M Track (64 layers): M Track stays on screen, complete,
                // until that picture has gone, then all of it goes in one write. Nothing of it is left behind.
                if (previous && catalog.findTheme(next)) {
                    previous.release = () => {};
                    previous.finish = previous.dropAll;
                    previous.whenSent = true;
                }
            }
            if (next === 'mtrack' && (this.idv || this.owner === 'classic') && this.cr && this.cr.ready && this.cr.texts &&
                this.state === 'on' && !this._givingWay() && !this.vs.hold() && !this.vs.drop()) {
                previous = this.idv || { cr: this.cr, ref: this.refs[this.layers.findIndex(l => l.name === 'bg')],
                    asset: this.assetRefs.grain };
                if (this.map.state !== 'off') {
                    if (this.idv && this.idv.widgets) this.idv.closeMap();
                    this.cr.unhost('map');
                }
                if (!this.idv) {
                    // Release text before its fonts, then effects before sampled assets.
                    const drops = this.texts.map(t => t.ref).concat(this.fontRef, this.fontRefM,
                        this.refs.filter(r => r !== previous.ref), this.assetRefs.atlas);
                    previous.release = () => drops.forEach(r => { if (r) previous.cr.drop(r); });
                }
                this._letGo();
                this.transfer = previous;
            } else if (same) {
                previous = this._keepScene();
                this._letGo();
                this.transfer = previous;
            }
            this._teardown('off', 'Changing look', previous);
            if (this.trackScene) this.trackScene.stableAt = stable;
            if (this.vs.hold() || this.vs.drop()) {
                if (this.transfer) this.transfer.cr.close();
                this.transfer = null;
                return;
            }
            this.liveHandoff = true;
            this._openPanel();
            this._collectSoon();
        } catch (e) { this.failSafe('look change: ' + e.message); }
    }

    // A change between the two ID8 looks on the connection that shows one of them now.
    _pair(next) {
        const to = this.familyOfLook(next);
        return !!this.idv && isId8(this.owner) && isId8(to) && this._sameSocket(next) &&
            this.settings.get('id8BCMotion') !== false;
    }

    // The choice went back to the look that was closing: it opens again where it was.
    _swapBack() {
        const { page } = this.swap;
        this.swap = null;
        if (this.idv) { goTo(this.idv, page, this.now()); this.idv.shade = 1; }
    }

    // How much of the ID8 scene shows (0 dark .. 1 all of it), and what follows when a part of the change ends.
    _stepSwap() {
        const w = this.swap, scene = this.idv;
        if (!w) return;
        const t = this.now() - (w.at === undefined ? (w.at = this.now()) : w.at);
        if (w.out) {
            scene.shade = 1 - Math.max(0, Math.min(1, (t - w.close) / SWAP.out));
            if (t >= w.close + SWAP.out) {
                w.ready = true;
                this.routeLook();
            }
            return;
        }
        scene.shade = Math.max(0, Math.min(1, t / SWAP.in));
        if (t < SWAP.in) return;
        this.swap = null;
        if (w.page && w.page !== 'default') goTo(scene, w.page, this.now());
    }

    familyOfLook(look) {
        const id = look === undefined ? this.targetLook : look;
        if (catalog.findTheme(id)) return id;
        return id === 'mtrack' || id === 'factory' ? id : 'classic';
    }

    // Classic and IDV scenes can follow each other on one healthy connection.
    // M Track has its own hand-over and BMW's own cluster needs a full release.
    _sameSocket(next) {
        const to = this.familyOfLook(next);
        return to !== this.owner && to !== 'mtrack' && to !== 'factory' &&
            (this.owner === 'classic' || !!this.idv) && this.state === 'on' &&
            !!this.cr && this.cr.ready && !!this.cr.hello &&
            !this._givingWay() && !this.vs.hold() && !this.vs.drop();
    }

    // What the next scene frees before it is made (release) and after it is
    // visible (finish). One layer stays up between the two where there is room.
    _keepScene() {
        const cr = this.cr, scene = this.idv;
        const drop = refs => refs.forEach(r => { if (r) cr.drop(r); });
        if (this.map.state !== 'off') {
            if (scene && scene.widgets) scene.closeMap();
            cr.unhost('map');
        }
        if (scene) {
            const own = [scene.ref, scene.asset];
            // Two full IDV pictures exceed the service's 16 MiB for all apps,
            // so the old one goes first, in the same write as the new one.
            const both = this.familyOfLook() !== 'classic';
            return { cr, release: () => { if (both) drop(own); }, finish: () => { if (!both) drop(own); } };
        }
        const bg = this.refs[this.layers.findIndex(l => l.name === 'bg')];
        // Text before its fonts, effects before the assets they sample.
        const first = this.texts.map(t => t.ref).concat(this.fontRef, this.fontRefM,
            this.refs.filter(r => r !== bg), this.assetRefs.atlas);
        const last = [bg, this.assetRefs.grain];
        return { cr, release: () => drop(first), finish: () => drop(last) };
    }

    _letGo() {
        this.cr.removeAllListeners();
        delete this.cr._event; // restore the client's own event handler
        this.cr = null;
    }

    _openPanel() {
        this.owner = this.familyOfLook();
        if (this.owner === 'classic' || catalog.findTheme(this.owner)) {
            if (this.liveHandoff) {
                this.model.startup.on = false;
                this.model.reveal = 1;
            }
            if (!this.transfer) return super._openPanel();
            const old = this.transfer, sock = old.cr.sock;
            if (sock && sock.cork) sock.cork();
            try {
                old.release();
                const result = super._openPanel(old.cr);
                if (result.ok) {
                    if (old.whenSent) {
                        old.at = this.now();
                        this.leftover = old;
                        this.transfer = null;
                    } else this._finishTrackSwap();
                }
                return result;
            } finally {
                if (sock && sock.cork) sock.uncork();
            }
        }
        this.state = 'on';
        this.reason = this.owner === 'mtrack' ? 'M Track Custom' : 'BMW original';
        try {
            if (this.owner === 'mtrack') {
                this.sig.showing().catch(e=>this.log.warn('M Track signals: '+e));
                this.track.setPanel(true, this.transfer);
                this.transfer = null;
                this._startTrackFrames();
            }
            this.liveHandoff = false;
            // BMW's own picture draws nothing. With M Track on a drive mode, keep checking the car so that
            // its show hold is already over when that mode is chosen.
            if (this.owner === 'factory' && this.trackAssigned) {
                this.sig.showing().catch(e => this.log.warn('signals: ' + e));
                this.timer = this._every(() => this._tick(), 100);
            }
            this._autoOn();
            return { ok: true, msg: this.reason };
        } catch (e) {
            this.failSafe('M Track: ' + e.message);
            return { ok: false, msg: this.reason };
        }
    }

    // Sent is not yet drawn: the service shows the new picture a moment later, and dropping M Track's layers
    // before that showed BMW's own cluster in between. They go once the new layer is reported shown.
    _releaseLeftover() {
        const shown = !!this.idv && this.layerState[this.idv.ref] === 'shown';
        const waited = this.now() - this.leftover.at;
        if (!shown && waited < SHOWN_WAIT_MS) return;
        this.log.info('handover: M Track removed after ' + Math.round(waited) + 'ms' + (shown ? '' : ' (no shown report)'));
        this._dropLeftover();
    }

    // M Track's layers, kept while the next picture is not on the panel yet.
    _dropLeftover() {
        if (!this.leftover) return;
        this.leftover.finish();
        this.leftover = null;
    }

    _finishTrackSwap() {
        if (!this.transfer) return;
        this.transfer.finish();
        this.transfer = null;
    }

    _buildInfo(cr) {
        // Classic effects are now opaque. Free the three old background slots
        // before adding text, since a full classic scene uses all 64 slots.
        this._finishTrackSwap();
        return super._buildInfo(cr);
    }

    _build(cr) {
        const theme = catalog.findTheme(this.owner);
        if (!theme) return super._build(cr);
        const t0 = this.now();
        this.deadman = { ok: true, armed: false };
        this.textOn = this.infoOn = false;
        this.sig.showing().catch(e => this.log.warn('IDV7 signals: ' + e));
        this._stepMessages(true);
        const scene = this.idv = new (require('./idv7').Scene)(theme, this.settings, true);
        if (this.swap && !this.swap.out) {
            // The new look starts at its default screen, dark; its own page opens once it is all there.
            this.swap.page = scene.page;
            scene.page = 'default';
            scene.shade = 0;
        }
        scene.update(this._idvInput());
        const t1 = this.now();
        scene.mount(cr);
        // Which part of entering takes the time: preparing here, or the service reading it (the second line).
        this.log.info('IDV enter ' + theme.id + ': scene=' + Math.round(t1 - t0) + 'ms picture=' + Math.round(this.now() - t1) + 'ms');
        this.entering = { at: t1, id: theme.id };
        this.refs = [scene.ref];
        this.layers = [{name: theme.id}];
        this.assetRefs = { art: scene.asset };
        this._sendIdv();
        cr.uniform(scene.ref, 'u_a', [1]);
        this.liveHandoff = false;
        this._startPanelTimers(cr);
        this.reason = theme.name;
    }

    // Only a current KOMBI Check Control number identifies the native bottom bar.
    // A stored list entry or an arbitrary mapped popup cannot locate a message.
    _nativeNotice() {
        const id = this.cc.num;
        if (!id || !this.sig.messagesUp().shown) return null;
        return this.settings.get('notificationMode') === 'overlay' &&
            this.cc.tones.get(id) !== 'red' ? 'overlay' : 'full';
    }

    _stepMessages(at) {
        const mode = this._nativeNotice();
        this.nativeBar = mode === 'overlay';
        if (!mode) return super._stepMessages(at);
        this.ccAside = mode === 'full';
        this.model.message(null, true);
    }

    _routeWanted() {
        if (!this.idv) return super._routeWanted();
        const local = (this.settings.get('themeOptions') || {})[this.owner] || {};
        return this.settings.get('info') !== false &&
            (local.route === undefined ? this.settings.get('route') !== false : local.route);
    }

    _input() {
        const input = super._input();
        this.sig.driveTrip.totalReading(this.vehicle.tele.get('odoKm'));
        return input;
    }

    _idvInput() {
        const i = this._input();
        // Commit one selection for the map host and the instrument layer together.
        const page=this.idv.tickBC(this.now(),this.cr && this.cr.blocked);
        const rect = this.idv.adapter.mapRect;
        const supported = this.cr && this.cr.hostLayers;
        const want = !!(rect && supported && page === 'map' &&
            this.settings.get('info') !== false && this.sig.healthy() && !this._givingWay());
        this.map.step(want, i.speed, rect, this.idv.adapter.nativeMapCrop);
        // During first-picture acquisition sample only an idle connection.
        // Keep the engine's regular watchdog and its missed-reply count intact.
        if (this.idv.widgets && this.map.state === 'asking' && !this.unanswered && !this.cr.blocked) {
            const now = this.now();
            if (now-this.map.at < 1500 && now >= (this.nextMapProbe || 0)) {
                this.nextMapProbe = now+100;
                this._askStatus();
            }
        }
        i.mapLive = want && this.map.open();
        i.mapStatus = supported ? 'Waiting for map' : 'Map hosting unavailable';
        if (!this._routeWanted()) i.route = null;
        i.modeName = LABEL[this.slot] || null;
        i.odoKm = this.vehicle.tele.get('odoKm');
        i.outside = this.vehicle.tele.get('outside');
        if (isId8(this.owner)) {
            const now = this.now();
            i.trackData = this.vehicle.snapshot(now);
            // Distance stays local to this drive. Average and units match M Track's BC1 readout.
            i.driveTrip = this.sig.driveTrip.read(this.settings.get('consumptionUnit'), i.trackData.consumption);
            if (this.idv.widgets) i.dialRpm = this.idv.widgets.rpm(i,now);
            const scale = this.vehicle.scale();
            i.rpmMax = scale.max;
            const R = require('./mt_rpm');
            const cold = R.coldLimit(i.oil, scale, this.vehicle.coldOptions());
            i.shiftPoint = R.effectiveShiftPoint(scale, cold);
            i.shiftStart = scale.shiftStart;
            if (Number.isFinite(i.trackData.gear) && i.trackData.gear > 0 && i.stage === 'D') {
                i.gear = i.trackData.gear;
            }
            i.program = i.trackData.program || i.program;
            i.modeKey = this.slot || i.trackData.mode;
            i.setupValues = require('./mt_setup').id8Setup({ mode:i.modeKey, t:i.trackData });
        }
        return i;
    }

    _sendIdv() {
        const cfg = this.model.cfg;
        const night = cfg.dayNight === 'night' || (cfg.dayNight === 'auto' && this.sig.read().dayNight === 2);
        const level = cfg.brightness * 0.01 * (night ? cfg.nightLevel : 1);
        const shade = this.idv.shade === undefined ? 1 : this.idv.shade;
        // ID8 M Track sweeps its picture in and out itself; ID8 M is dimmed.
        const sweeps = this.idv.adapter.sweeps;
        this.idv.send(!this._givingWay() && this.sig.healthy(), Math.max(0.2, Math.min(1, level)) * (sweeps ? 1 : shade),
            this.nativeBar, this.now());
    }

    // ID8 M at 60 is the driver's choice: its one layer covers the panel, and the KOMBI redraws all of it for
    // every needle step. The signals arrive no faster; the needles and the BC animation move in smaller steps.
    _panelTickMs() {
        return isId8(this.owner) && this.settings.get('id8FrameRate') === '60' ? 16 : this.baseTickMs;
    }

    _startPanelTimers(cr) {
        this.tickMs = this._panelTickMs();
        super._startPanelTimers(cr);
    }

    _startTrackFrames() {
        this.timer = this._every(() => this._tick(), this.track._frameMs());
    }

    _tick() {
        if (this.leftover && !pending(this.leftover.cr)) this._releaseLeftover();
        if (this.owner === 'factory') {
            if (this.state === 'on' && this.trackAssigned && this.track.warmWanted()) this.track.observe(this.now());
            return;
        }
        // Observe drive readiness on the existing cluster timer; never run
        // a hidden panel or establish another connection to prepare a switch.
        if (this.owner === 'mtrack') {
            if (this.state !== 'on') return;
            if (!this.track.demo) this.vehicle.pollPanel(this.now());
            this.track.loopGuarded();
            const d = this.track.decision;
            if (this.vs.drop() || d.close || d.reason === 'renderer' || d.reason === 'layerError') {
                this.failSafe('M Track: ' + d.reason);
            }
            return;
        }
        if (this.trackAssigned && this.track.warmWanted() && !this.track.panelActive) {
            const t=this.now();
            if (!this.track.warmAt || t - this.track.warmAt >= 100) this.track.observe(t);
        }

        if (!this.idv) {
            super._tick();
            if ((this.pendingTrack || this.pendingLook) && this.state === 'on') this.routeLook();
            return;
        }
        if (this.state !== 'on' || !this.cr) return;
        try {
            if (this.entering && !this.cr.blocked && !pending(this.cr)) {
                this.log.info('IDV enter ' + this.entering.id + ': sent to the service after ' + Math.round(this.now() - this.entering.at) + 'ms');
                this.entering = null;
            }
            if (this.vs.drop()) return this.failSafe('Vehicle switching off');
            this._stepMessages(false);
            this._stepSwap();
            // The change above may have replaced the scene; the new one drew itself.
            if (!this.idv || this.state !== 'on' || !this.cr) return;
            const input = this._idvInput();
            const switching = this.idv.bcInFlight && !this.cr.blocked;
            const started = switching ? this.now() : 0;
            this.idv.update(input, this.cr.blocked);
            this._sendIdv();
            this.last = this.now();
            if (switching && !this.idv.bcInFlight) {
                this.log.info('ID8 BC sent ' + this.idv.page + ' bytes=' + this.idv.frameBytes +
                    ' build+write=' + (this.last-started) + 'ms blocked=' + this.cr.blocked);
            }
            const bc = this.idv.widgets && this.idv.widgets.bc;
            if (bc && bc.report) {
                this.log.info('ID8 BC motion ' + bc.report + ' step=' + this.tickMs + 'ms');
                bc.report = null;
            }
            this.frames++;
            if (this.pendingTrack || this.pendingLook) this.routeLook();
        } catch (err) { this.failSafe('IDV7: ' + err.message); }
    }

    _teardown(state, reason, keep) {
        if (this.transfer && !keep) {
            this.transfer.cr.close();
            this.transfer = null;
        }
        this.pendingTrack = this.pendingLook = null;
        this.leftover = this.entering = null;   // the layers go with the connection
        this.idv = null;
        this.owner = null;
        this.liveHandoff = false;
        if (this.trackScene) {
            this.trackScene.stableAt = null;
            this.trackScene.setPanel(false);
        }
        super._teardown(state, reason);
    }
}
module.exports = Cluster;
