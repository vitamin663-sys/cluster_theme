'use strict';
const NskEngine = require('./nsk_engine');
const { Engine } = require('./mt_engine');
const { KEY, LABEL } = require('./mt_modes');
const catalog = require('./idv_catalog');
const { driveMode } = require('./mt_decode');

// One owner for Show, Hide, auto-start, vehicle readiness and panel teardown.
// Both signal decoders can stay warm. Only the selected renderer gets a socket.
class Cluster extends NskEngine {
    constructor(ctx) {
        super(ctx);
        this.slot = null;
        this.targetLook = this.select();
        this.owner = null;
        this.track = new Engine({ log: ctx.log, signals: ctx.signals, settings: ctx.settings,
            dataDir: ctx.dataDir, socket: process.env.NSK_BENCH === '1' ? process.env.NSK_BENCH_SOCKET : null });
        this.track.panelActive = false;
        this.track.warmWanted = () => this.state === 'on' && (this.owner === 'classic' || this.idv) &&
            this.settings.get('clusterFamily') === 'auto' && !this.vs.hold() && !this.vs.drop();
        this.sig.onDriveMode = raw => {
            const slot = driveMode(raw);
            if (!slot || slot === this.slot || this.stopped) return;
            this.slot = slot;
            this.routeLook();
        };
        this.settings.onChange(() => this.routeLook());
        this.model.configure(this._modelCfg());
    }

    start() {
        const pending = super.start();
        this.track.start();
        return pending;
    }

    stop(orderly) {
        super.stop(orderly);
        this.track.stop(!orderly);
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
        if (this.idv && this.state === 'on' && this.settings.get('bcButton') !== false &&
            this.settings.get('info') !== false && !this._givingWay() && !this.cc.press()) this.idv.next();
        else if (this.owner === 'classic') super._bcPress(held, field);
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
        if (next === this.targetLook) {
            if (this.idv) this.idv.refresh(false);
            return;
        }
        this.targetLook = next;
        try {
            this.model.configure(this._modelCfg());
            if (this.state !== 'on' && this.state !== 'connecting') return;
            if (this.owner === this.familyOfLook()) return;
            const stable = (this.owner === 'classic' || this.idv) && this.state === 'on' ? this.track.stableAt : null;
            this._teardown('off', 'Changing look');
            this.track.stableAt = stable;
            if (this.vs.hold() || this.vs.drop()) return;
            this.liveHandoff = true;
            this._openPanel();
        } catch (e) { this.failSafe('look change: ' + e.message); }
    }

    familyOfLook() {
        if (catalog.findTheme(this.targetLook)) return this.targetLook;
        return this.targetLook === 'mtrack' || this.targetLook === 'factory' ? this.targetLook : 'classic';
    }

    _openPanel() {
        this.owner = this.familyOfLook();
        if (this.owner === 'classic' || catalog.findTheme(this.owner)) {
            if (this.liveHandoff) {
                this.model.startup.on = false;
                this.model.reveal = 1;
            }
            return super._openPanel();
        }
        this.state = 'on';
        this.reason = this.owner === 'mtrack' ? 'M Track Custom' : 'BMW original';
        try {
            if (this.owner === 'mtrack') {
                this.track.setPanel(true);
                this.timer = this._every(() => {
                    if (this.owner !== 'mtrack') return;
                    const d = this.track.decision;
                    if (this.vs.drop() || d.close || d.reason === 'renderer' || d.reason === 'layerError') {
                        this.failSafe('M Track: ' + d.reason);
                    }
                }, 100);
            }
            this.liveHandoff = false;
            this._autoOn();
            return { ok: true, msg: this.reason };
        } catch (e) {
            this.failSafe('M Track: ' + e.message);
            return { ok: false, msg: this.reason };
        }
    }

    _build(cr) {
        const theme = catalog.findTheme(this.owner);
        if (!theme) return super._build(cr);
        this.deadman = { ok: true, armed: false };
        this.textOn = this.infoOn = false;
        this.sig.showing().catch(e => this.log.warn('IDV7 signals: ' + e));
        this._stepMessages(true);
        const scene = this.idv = new (require('./idv7').Scene)(theme, this.settings);
        scene.update(this._idvInput());
        scene.mount(cr);
        this.refs = [scene.ref];
        this.layers = [{name: theme.id}];
        this.assetRefs = { art: scene.asset };
        this._sendIdv();
        cr.uniform(scene.ref, 'u_a', [1]);
        this.liveHandoff = false;
        this._startPanelTimers(cr);
        this.reason = theme.name;
    }

    _routeWanted() {
        if (!this.idv) return super._routeWanted();
        const local = (this.settings.get('themeOptions') || {})[this.owner] || {};
        return this.settings.get('info') !== false &&
            (local.route === undefined ? this.settings.get('route') !== false : local.route);
    }

    _idvInput() {
        const i = this._input();
        const rect = this.idv.adapter.mapRect;
        const supported = this.cr && this.cr.hostLayers;
        const want = !!(rect && supported && this.idv.page === 'map' &&
            this.settings.get('info') !== false && this.sig.healthy() && !this._givingWay());
        this.map.step(want, i.speed, rect);
        i.mapLive = want && this.map.open();
        i.mapStatus = supported ? 'Waiting for map' : 'Map hosting unavailable';
        if (!this._routeWanted()) i.route = null;
        i.modeName = LABEL[this.slot] || null;
        i.odoKm = this.track.tele.get('odoKm');
        i.outside = this.track.tele.get('outside');
        return i;
    }

    _sendIdv() {
        const cfg = this.model.cfg;
        const night = cfg.dayNight === 'night' || (cfg.dayNight === 'auto' && this.sig.read().dayNight === 2);
        const level = cfg.brightness * 0.01 * (night ? cfg.nightLevel : 1);
        this.idv.send(!this._givingWay() && this.sig.healthy(), Math.max(0.2, Math.min(1, level)));
    }

    _tick() {
        if (!this.idv) return super._tick();
        if (this.state !== 'on' || !this.cr) return;
        try {
            if (this.vs.drop()) return this.failSafe('Vehicle switching off');
            this._stepMessages(false);
            this.idv.update(this._idvInput());
            this._sendIdv();
            this.last = this.now();
            this.frames++;
        } catch (err) { this.failSafe('IDV7: ' + err.message); }
    }

    _teardown(state, reason) {
        this.idv = null;
        this.owner = null;
        this.liveHandoff = false;
        if (this.track) {
            this.track.stableAt = null;
            this.track.setPanel(false);
        }
        super._teardown(state, reason);
    }
}
module.exports = Cluster;
