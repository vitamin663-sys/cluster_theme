'use strict';
const NskEngine = require('./nsk_engine');
const { Engine } = require('./mt_engine');
const { KEY } = require('./mt_modes');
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
        this.track.warmWanted = () => this.state === 'on' && this.owner === 'classic' &&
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
        if (this.owner === 'classic') super._bcPress(held, field);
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
        if (this.targetLook && this.targetLook !== 'mtrack' && this.targetLook !== 'factory') {
            cfg.modeSource = 'manual';
            cfg.manualMode = this.targetLook;
            cfg.instantLook = true;
        } else cfg.instantLook = false;
        return cfg;
    }

    routeLook() {
        if (this.stopped) return;
        const next = this.select();
        if (next === this.targetLook) return;
        this.targetLook = next;
        try {
            this.model.configure(this._modelCfg());
            if (this.state !== 'on' && this.state !== 'connecting') return;
            if (this.owner === this.familyOfLook()) return;
            const stable = this.owner === 'classic' && this.state === 'on' ? this.track.stableAt : null;
            this._teardown('off', 'Changing look');
            this.track.stableAt = stable;
            if (this.vs.hold() || this.vs.drop()) return;
            this.liveHandoff = true;
            this._openPanel();
        } catch (e) { this.failSafe('look change: ' + e.message); }
    }

    familyOfLook() {
        return this.targetLook === 'mtrack' || this.targetLook === 'factory' ? this.targetLook : 'classic';
    }

    _openPanel() {
        this.owner = this.familyOfLook();
        if (this.owner === 'classic') {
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

    _teardown(state, reason) {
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
