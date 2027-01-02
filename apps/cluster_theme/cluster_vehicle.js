'use strict';
// Supplemental vehicle fields for the common receiver. This module has no
// connection, settings listener, frame loop or subscription lifecycle.
const C = require('./mt_config');
const D = require('./mt_decode');
const { Telemetry } = require('./mt_telemetry');
let Targets = [];
try { Targets = require('./mt_probe_targets'); if (!Array.isArray(Targets)) Targets = []; } catch (e) { Targets = []; }
const R = require('./mt_rpm');
const num = (v) => typeof v === 'number' && isFinite(v);
const T = C.TIMING;
const CC_IFACE = 'de.bmw.infotainment.checkcontrol.CheckControlMaster', KI_IFACE = 'de.bmw.infotainment.KombiInterface_2';

/**
 * [interface, instance, [fields]]: must match app.json "signals" and "signalsToTry" (test/app_manifest.test.js checks
 * it). What "signalsToTry" names is in the app's interface configs only where the build's trial on the head unit took
 * it (tools/build_app.py): a field the configs lack is not subscribed.
 */
const SUBSCRIPTIONS = [
    ['de.bmw.infrastructure.VehicleCondition', '1', ['VehicleCondition']],
    ['de.bmw.infotainment.vehicle.Vehicle2', '1', ['statusCarSpeed2', 'statusVehiclePartType']],
    ['de.bmw.infotainment.vehicle.CDS', '1', ['statusEngineSpeed2', 'statusEngineTemperature']],
    ['de.bmw.infrastructure.VehicleInformation', '1', ['statusGearboxDrive', 'DataPowerTrain2']],
    ['de.bmw.infotainment.drivingexcitement.FES', '1', ['statusFESVehicleDynamicSwitchHMI', 'statusActualValueTorque2', 'statusSwitchDriveDynamicSport2']],
    [CC_IFACE, '1', ['basicList']],
    [KI_IFACE, '1', ['newCCMessage', 'ccList']],
    ['de.bmw.infotainment.KombiIF', '1', ['statusRangeTankStatus', 'statusBordcomputerAverage', 'statusBordcomputerTravelData', 'statusShowTimeDate', 'statusKombiSelection']],
    ['de.bmw.infrastructure.EnvironmentalInformation', '1', ['ExteriorTemperature']],
    ['de.bmw.body.Light', '1', ['IndicatorSteeringColumn']],
    ['de.bmw.infotainment.vehicle.Vehicle', '1', ['statusDayNightChangeOver']],
    ['de.bmw.infotainment.misc.MDrive', '1', ['dataDisplayGearbox']],
    ['de.bmw.infotainment.vehicle.TPMS', '1', ['statusTyrePressure', 'statusTyreTemperature', 'statusTargetTyrePressure']],
    ['de.bmw.body.DoorsWindowsRoofMirrors', '1', ['CentralLockingSystemAndPanelStatus']],
];
/**
 * Fields polled through their getter: speed and rpm when no notification came for a while; the tyres every
 * TIMING.tyrePollMs (the car is not known to notify them: BMW's own screens read them).
 */
const POLL = {
    torque: ['de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2'],
    boost: ['de.bmw.infotainment.drivingexcitement.FES', 'statusSwitchDriveDynamicSport2'],
    speed: ['de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2'],
    rpm: ['de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2'],
    tyreP: ['de.bmw.infotainment.vehicle.TPMS', 'statusTyrePressure'],
    tyreT: ['de.bmw.infotainment.vehicle.TPMS', 'statusTyreTemperature'],
    tyreTarget: ['de.bmw.infotainment.vehicle.TPMS', 'statusTargetTyrePressure'],
};


class VehicleData {
    constructor(hub,log,now,source,settings) {
        this.get = k => settings.get(k);
        this.log = log;
        this.now = now;
        this.started = now();
        this.source = source;
        this.subs = hub.subs;
        // Both themes consume the same sample and its expiry. No second subscription.
        this.oilReading = () => hub.gearboxOil ? hub.gearboxOil() : null;
        this.allowed = {};
        this.st = {};
        this.at = {};
        this.inFlight = {};
        this.fails = {};
        this.guard = (label, fn) => value => {
            try { fn(value); } catch (err) { this.log.warn(label + ": " + err.message); }
        };
        this.onRpm = this.onRpmSample = this.onDiagnostic = this.onNotice = () => {};
        this.tele = new Telemetry(this.now);
        this.peaks = [0, 0, 0];
        this.driveEnded = false;
        this.ccNewAt = null;
        this.ccPrev = null;
        this.ccSeen = false;
        this.ccIds = null;         // ccmId -> the order it became active in, while active (null until the first list)
        this.ccSeq = 0;
        this.ccEnded = {};         // ccmId -> true once the car reported an active one over
        this.ccMsgKey = null;      // the last newCCMessage as it came: the same one read again is no new message
        this.kiUp = false;         // the messages' provider (KombiInterface_2) has been there, and when it was last seen gone
        this.kiUpAt = null;        // when it was first there: what it then has is its last message, not a new one
        this.kiGoneAt = null;
        this.heardAt = {};         // iface -> when it last sent something, and { at, dropped } while its provider is gone
        this.goneProv = {};
        this.tyreRead = {};        // the tyre values that came by reading them: they are over when the reads stop
        this.ccName = null;        // id -> { name, color }: the messages' names as the cluster has them
        this.ccLast = null;        // { id, seq }: newCCMessage's newest message and when it came, in ccSeq's order
        this.doorState = null;     // { FL, FR, RL, RR } once the door switches came
        this.doorOpenAt = null;    // when a door was last seen to open
        this.doorNames = ''; this.doorMoveAt = null;
        this.modeRaw = null;       // the drive mode as the car last said it
        this.progRaw = null;       // the gearbox programme likewise, and the gear in the cluster's display data (a number)
        this.dataGear = null;
    }

    // One kit watch per provider. Combine the field sets before watching;
    // retain both decoders where the cluster needs different raw fields.
    attach(handlers) {
        this.handlers = handlers;
        for (const [iface, instance, fields] of SUBSCRIPTIONS) {
            if (instance !== '1') throw Error('Unexpected signal instance: ' + iface);
            const allowed = this.allowed[iface] = this._inConfig(iface, fields);
            if (!allowed.length) continue;
            const shared = handlers[iface] || (handlers[iface] = {});
            for (const field of allowed) {
                const base = shared[field];
                shared[field] = (value, polled) => {
                    if (this.handlers !== handlers) return;
                    this._heard(iface, field);
                    // Speed, RPM and temperatures have identical units and invalid
                    // markers. Use the common decoder once, even for getter replies.
                    const decoded = base && base(value);
                    this.receive(iface, field, value, polled, decoded);
                };
            }
        }
    }
    subscribed(iface, error) {
        this.at[iface] = this.now();
        this.st[iface] = error ? 'error: ' + error : 'subscribed';
    }
    stop() {
        this.inFlight = {};
        this.handlers = null;
    }
    pollMoving(now) {
        for (const key of ['speed', 'rpm']) {
            const last = this.tele.validAt(key);
            if (last === null || now - last >= T.pollAfterMs[key] || now < last) this.poll(key, now);
        }
    }
    // The cluster requests extra getter reads only for visible content.
    pollPanel(now) {
        this.pollMoving(now);
        if (!this.driveEnded && this.get('bcPage_performance') !== false &&
            (this.get('bcMode') || 'mtrack') === 'mtrack' && now - (this.performanceAt || -1e12) >= 250) {
            this.performanceAt = now;
            ['torque', 'boost'].forEach(k => {
                if (this.tele.validAt(k) === null || now - this.tele.validAt(k) >= 250) this.poll(k, now);
            });
        }
        // the tyres, while the tyre block is chosen (the car is not known to notify them)
        if ((this.get('leftBlock') || 'tyres') === 'tyres' && now - (this.tyrePollAt || -1e12) >= T.tyrePollMs) {
            this.tyrePollAt = now;
            ['tyreP', 'tyreT', 'tyreTarget'].forEach((k) => this.poll(k, now));
        }
    }

    refresh(now) {
        if (this.up(KI_IFACE)) {
            this.kiUp = true;
            if (this.kiUpAt === null) this.kiUpAt = now;
        } else if (this.kiUp) this.kiGoneAt = now;
        this._providers(now);
    }
    _inConfig(iface, fields) {
        if (typeof this.source.loadConfig !== 'function') return fields;
        let known;
        try { known = this.source.loadConfig(iface).fields; } catch (e) { return fields; }        // no config: watch says why
        if (!known || typeof known !== 'object') return fields;
        return fields.filter((f) => known[f]);
    }
    _heard(iface, field) {
        Object.keys(POLL).forEach((k) => { if (POLL[k][0] === iface && POLL[k][1] === field) this.fails[k] = null; });
    }
    /** Ask the car for speed or rpm through the getter; at most one request at a time, backing off on failure. */
    poll(key, now) {
        if (!this.handlers) return;
        const p = POLL[key];
        if (p && this.allowed[p[0]] && this.allowed[p[0]].indexOf(p[1]) < 0) return;
        const sub = p && this.subs[p[0]];
        if (!sub || !sub.proxy || typeof sub.proxy.getValue !== 'function') return;
        // (one the car never answers must not end the reading: given up after readMs, and an answer after that is too old)
        if (this.inFlight[key] && now - this.inFlight[key].at < T.readMs) return;
        const f = this.fails[key];
        if (f && f.n >= 3 && now - f.at < T.pollBackoffMs && now >= f.at) return;
        const me = this.inFlight[key] = { at: now };
        const mine = () => { const yes = this.inFlight[key] === me; if (yes) this.inFlight[key] = null; return yes; };
        let pr;
        try { pr = sub.proxy.getValue(p[1], 500); } catch (e) { mine(); return; }
        Promise.resolve(pr).then(this.guard('poll ' + key, (v) => {
            if (!mine()) return;
            this.fails[key] = null;
            this.handlers[p[0]][p[1]](v, true);
        }), () => {
            if (!mine()) return;
            const g = this.fails[key] || { n: 0, at: 0 };
            this.fails[key] = { n: g.n + 1, at: now };
        });
    }
    up(iface) { const s = this.subs[iface]; return !!(s && s.available); }
    since(iface) { return this.at[iface] === undefined ? null : this.at[iface]; }
    tells() { return Object.keys(this.subs).some((k) => this.up(k)); }
    status() {
        const out = {};
        Object.keys(this.st).forEach((k) => {
            const sub = this.subs[k];
            out[k] = sub && sub.available ? 'available' : this.st[k];
        });
        return out;
    }

    receive(iface, field, v, polled, decoded) {
        const t = this.tele, now = this.now();
        this.heardAt[iface] = now;
        t.from = iface;
        if (field === 'statusRangeTankStatus' || field === 'statusFESVehicleDynamicSwitchHMI') {
            this.onDiagnostic(field, v);
        }
        switch (field) {
            case 'statusCarSpeed2': t.set('speed', decoded === undefined ? D.speed(v) : decoded); break;
            case 'statusEngineSpeed2': {
                const r = decoded === undefined ? D.rpm(v) : decoded;
                if (num(r) && r !== t.get('rpm')) this.onRpmSample(polled, now);
                t.set('rpm', r); this._recordPeak(field);
                if (num(r)) this.onRpm(r, now);
                break;
            }
            case 'statusEngineTemperature': {
                const x = decoded || D.engineTemps(v);
                t.set('coolant', x.coolant);
                t.set('oil', x.oil);
                break;
            }
            // The selector letter BMW shows (P R N D) is statusGearboxDrive's stage. DataPowerTrain2 is the engaged gear:
            // at a standstill in D (Auto Hold, the gearbox's neutral at a stop) it reads N, and it used to overwrite D
            // (first drive on the G21). It now fills in only what statusGearboxDrive does not send: the letter on cars
            // that never send that, the gear number when that has none. Both readings show in Diagnostics.
            // When statusGearboxDrive marks its stage or gear invalid, DataPowerTrain2's reading (or nothing) takes over
            // until it is valid again: an old letter never stays.
            case 'statusGearboxDrive': {
                const g = D.gearbox(v);
                t.set('gearBox', (g.stage || D.rawOf(v, 'statusActualStageDrive') || '-') + '/' + (g.gear === null ? '-' : g.gear));
                this.boxStage = g.stage !== null;
                this.boxGear = g.gear !== null;
                t.set('stage', g.stage !== null ? g.stage : this.selStage);
                t.set('gear', g.gear !== null ? g.gear : this.selGear);
                break;
            }
            case 'DataPowerTrain2': {
                const g = D.gearSelection(v);
                t.set('gearSel', g ? g.stage + '/' + g.gear : null);
                this.selStage = g ? g.stage : null;
                this.selGear = g ? g.gear : null;
                if (!this.boxStage) t.set('stage', this.selStage);
                if (!this.boxGear) t.set('gear', this.selGear);
                break;
            }
            case 'dataDisplayGearbox': {
                const raw = D.programRaw(v);
                t.set('program', D.program(v));
                if (raw !== this.progRaw) { this.progRaw = raw; this.log.info('gearbox programme: ' + raw + ' -> ' + (D.program(v) || 'neither S nor M')); this._gearProg(); }
                break;
            }
            case 'VehicleCondition': {
                const state = v && v.statusConditionVehicle;
                // Drive readiness survives automatic engine stops. Ignore unavailable states.
                if ([1, 2, 3, 5, 7, 12, 'PARKEN_BN_NIO', 'PARKEN_BN_IO', 'STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG',
                    'WOHNEN', 'PRUEFEN_ANALYSE_DIAGNOSE', 'FAHRBEREITSCHAFT_BEENDEN'].indexOf(state) >= 0) {
                    this.driveEnded = true;
                } else if (this.driveEnded && [8, 10, 'FAHRBEREITSCHAFT_HERSTELLEN', 'FAHREN'].indexOf(state) >= 0) {
                    this.driveEnded = false;
                    this.peaks = [0, 0, 0];
                    this.peakPending = { rpm: true, torque: true };
                }
                break;
            }
            case 'statusActualValueTorque2': t.set('torque', D.torque(v)); this._recordPeak(field); break;
            case 'statusSwitchDriveDynamicSport2': t.set('boost', D.boost(v)); this._recordPeak(field); break;
            case 'statusFESVehicleDynamicSwitchHMI': {
                const raw = D.driveModeRaw(v);
                t.set('mode', D.driveMode(v));
                const chassis = D.chassisModes(v, Targets.fes);
                t.set('engineSetting', chassis.engineSetting);
                t.set('transmission', chassis.transmission);
                t.set('steering', chassis.steering);
                t.set('suspension', chassis.suspension);
                if (raw !== this.modeRaw) { this.modeRaw = raw; this.log.info('drive mode: ' + raw + ' -> ' + D.driveMode(v)); }
                break;
            }
            case 'statusVehiclePartType': { const e = D.engineType(v); if (e) t.set('engine', e); break; }
            case 'statusRangeTankStatus': { const x = D.tank(v); t.set('fuelL', x.fuelL); t.set('rangeKm', x.rangeKm); if (x.odoKm !== null) t.set('odoKm', x.odoKm); break; }
            // the pressure unit, once a value says it for sure, holds until every tyre says another: a flat tyre reads as one
            case 'statusTyrePressure':
            case 'statusTargetTyrePressure': {
                const x = D.tyrePressures(v, field === 'statusTyrePressure' ? 'actualValuePressureTyre' : 'targetPressureTyre', this.tyreUnit);
                if (x.unit && x.unit !== this.tyreUnit) { this.tyreUnit = x.unit; this.log.info('tyre pressures in ' + x.unit); }
                const k = field === 'statusTyrePressure' ? 'tyreP' : 'tyreTarget';
                if (polled) this.tyreRead[k] = true;
                t.set(k, D.anyCorner(x) ? x : null);
                break;
            }
            case 'statusTyreTemperature': { const x = D.tyreTemps(v); if (polled) this.tyreRead.tyreT = true; t.set('tyreT', D.anyCorner(x) ? x : null); break; }
            case 'ExteriorTemperature': t.set('outside', D.ambient(v)); break;
            case 'statusBordcomputerAverage': { const x = D.bcAverage(v); t.set('consumption', x.consumption); t.set('avgSpeed', x.avgSpeed); break; }
            case 'statusBordcomputerTravelData': { const x = D.bcTravel(v); t.set('tripKm', x.tripKm); t.set('tripMin', x.tripMin); break; }
            // the cluster's time and when it came: the readout runs on from it (the car may not send every minute)
            case 'statusShowTimeDate': { const x = D.clock(v); t.set('clock', x ? { h: x.h, m: x.m, s: x.s, at: now } : null); break; }
            // "no change" and invalid keep the last day or night
            case 'statusDayNightChangeOver': { const x = D.dayNight(v); if (x) t.set('dayNight', x); break; }
            case 'IndicatorSteeringColumn': {
                const raw = D.stalk(v);
                t.set('stalk', raw);
                if (this.onButton) this.onButton('feedStalk',raw,now);
                break;
            }
            case 'statusKombiSelection': {
                const id = D.bcSelection(v);
                t.set('bcSel', id);
                if (this.onButton) this.onButton('feedSelection',id,now);
                break;
            }
            // The list's entries are { ccmId, activeState }: an id is active from AKTIV until INAKTIV (as BMW's own
            // apps keep it). The first list is the baseline; after it, an id that becomes active is a new message.
            case 'basicList': {
                this.ccSeen = true;
                const e = D.ccEntries(v);
                let n;
                if (e) {
                    const first = this.ccIds === null;
                    if (first) this.ccIds = {};
                    const over = (id) => { if (this.ccIds[id]) { delete this.ccIds[id]; this.ccEnded[id] = true; } };
                    if (!e.length) Object.keys(this.ccIds).forEach(over);
                    e.forEach((x) => {
                        if (!x.active) { over(x.id); return; }
                        if (this.ccIds[x.id]) return;
                        if (!first) this.ccNewAt = now;
                        this.onNotice('Check Control ' + this._ccSay(x.id) + (first ? ': active since before' : ': active'));
                        this.ccIds[x.id] = ++this.ccSeq;
                        delete this.ccEnded[x.id];
                    });
                    n = Object.keys(this.ccIds).length;
                } else {
                    // a list of another shape: its length, a rise is a new message
                    n = D.ccCount(v);
                    if (num(n) && num(this.ccPrev) && n > this.ccPrev) this.ccNewAt = now;
                }
                t.set('ccCount', n);
                if (num(n)) this.ccPrev = n;
                break;
            }
            // The kit reads the field when it subscribes, and again when its provider comes back, more than once each
            // time (its getter twice, and the binding's first notification): soon after the provider first came the first
            // value and every repeat of it, and a repeat just after it was away, are the car's last message read back.
            // Any other one is new, the same message sent again too (a door opened a second time sends the same one).
            // A value without a message in it is none.
            case 'newCCMessage': {
                this.ccSeen = true;
                const key = JSON.stringify(v), same = key === this.ccMsgKey, from = this._kiSince(now);
                if (D.ccEmpty(v)) { this.ccMsgKey = key; break; }
                const starting = now - from >= 0 && now - from < T.ccBaseMs;
                const back = this.kiGoneAt !== null && now - this.kiGoneAt >= 0 && now - this.kiGoneAt < T.ccRereadMs;
                const read = starting ? this.ccMsgKey === null || same : same && back;
                this.ccMsgKey = key;
                this._ccNames(v, true);
                this.onNotice('Check Control message ' + this._ccSay(this.ccLast && this.ccLast.id) + (read ? ': the last one, read back' : ': new'));
                if (!read) { this.ccNewAt = now; this.log.info('new Check Control message: M Track gives way'); }
                break;
            }
            case 'ccList': this._ccNames(v, false); break;
            // the doors' switches: an open door shows (_message); above walking pace BMW's display takes over
            case 'CentralLockingSystemAndPanelStatus': {
                const d = D.doors(v);
                if (d) {
                    // a door seen to open: BMW starts its picture anew. One that is open already when the switches come
                    // first: nobody knows since when, so its picture is not waited for
                    const was = this.doorState;
                    if (was && ['FL', 'FR', 'RL', 'RR'].some((c) => d[c] && !was[c])) this.doorOpenAt = now;
                    this.doorState = d;
                    const names = ['FL', 'FR', 'RL', 'RR'].filter((c) => d[c]).join(' ');
                    if (names !== this.doorNames) { this.doorNames = names; this.doorMoveAt = now; this.onNotice('doors: ' + (names || 'closed')); }
                    t.set('doors', ['FL', 'FR', 'RL', 'RR'].filter((c) => d[c]).join(' ') || 'closed');
                }
                break;
            }
            default: break;
        }
    }

    _recordPeak(field) {
        if (this.driveEnded) return;
        const t = this.tele;
        if (this.peakPending) {
            if (field === 'statusEngineSpeed2') this.peakPending.rpm = false;
            if (field === 'statusActualValueTorque2') this.peakPending.torque = false;
        }
        const now = this.now();
        const recent = k => {
            const at = t.validAt(k);
            return at !== null && !(this.peakPending && this.peakPending[k]) &&
                now >= at && now - at <= 1000 ? t.get(k) : null;
        };
        if (field === 'statusSwitchDriveDynamicSport2') {
            this.peaks[2] = Math.max(this.peaks[2], recent('boost') || 0);
        } else {
            const tq = recent('torque');
            this.peaks[1] = Math.max(this.peaks[1], tq || 0);
            this.peaks[0] = Math.max(this.peaks[0], D.powerPS(tq, recent('rpm')) || 0);
        }
    }

    /**
     * Since when the messages' provider (KombiInterface_2) can answer: when it was first there. It may come up well after
     * the app. Where the binding does not say who is there: since it was subscribed.
     */
    _kiSince(now) {
        if (this.kiUpAt !== null) return this.kiUpAt === null ? this.started : this.kiUpAt;
        const at = this.since(KI_IFACE);
        if (at === null || this.up(KI_IFACE) || this.tells()) this.kiUpAt = now;
        return this.kiUpAt === null ? at : now;
    }
    /**
     * A provider that has gone sends no more: what it said last is dropped after goneMs, a dash instead of an old gear or
     * temperature. Not the Check Control's (a warning is over when the car says so) and not which engine the car has.
     */
    _providers(now) {
        Object.keys(this.subs).forEach((i) => {
            const g = this.goneProv[i];
            if (this.up(i)) { this.goneProv[i] = { at: null, dropped: false }; return; }
            if (!g || g.dropped) return;                 // never seen there (the binding may not say), or done
            if (g.at === null) g.at = now;
            if (now - g.at < T.goneMs || this.heardAt[i] > g.at + T.gapHoldMs || i === CC_IFACE || i === KI_IFACE) return;
            g.dropped = true;
            const keys = this.tele.drop(i, ['engine']);
            if (keys.some((k) => k === 'doors')) { this.doorState = null; this.doorNames = ''; }
            if (keys.some((k) => k === 'stage' || k === 'gear')) { this.boxStage = this.boxGear = false; this.selStage = this.selGear = null; }
            if (keys.length) this.log.warn('signals: ' + i.split('.').pop() + ' is gone: ' + keys.join(', ') + ' dropped');
        });
    }

    /**
     * The Check Control messages' names as the cluster has them (KombiInterface_2), kept by id. newCCMessage (`fresh`)
     * says which message is the newest; the list only names them: its order says nothing about which came last.
     */
    _ccNames(v, fresh) {
        const list = D.ccNames(v);
        this.ccName = this.ccName || {};
        list.forEach((x) => { this.ccName[x.id] = x; });
        if (fresh) { const id = D.ccId(v); this.ccLast = id === null ? null : { id, seq: ++this.ccSeq }; }
        const m = (this.ccLast && this.ccName[this.ccLast.id]) || (this.tele.get('ccText') === null ? list[list.length - 1] : null);
        if (m) this.tele.set('ccText', m.name.slice(0, 40));
    }
    /** A message for the Display list: its number, and its name where the cluster has said it. */
    _ccSay(id) { const m = this.ccName && this.ccName[id]; return (id === null || id === undefined ? 'without a number' : id) + (m && m.name ? ' "' + m.name.slice(0, 40) + '"' : ''); }
    /**
     * The active Check Control message to name: { m: { name, color } or null (its name is not known), red }. The one
     * that came last, by newCCMessage or by becoming active, whichever was later; one the car said is over is left
     * out. red: it, or any other active one, is a red one.
     */
    _ccActive() {
        const names = this.ccName || {}, ids = this.ccIds || {};
        const named = Object.keys(ids).filter((id) => names[id]).sort((a, b) => ids[b] - ids[a]);
        const last = this.ccLast && !this.ccEnded[this.ccLast.id] ? this.ccLast : null;
        const m = names[last && !(named.length && ids[named[0]] > last.seq) ? last.id : named[0]] || null;
        return { m, red: !!(m && D.ccRed(m.color)) || named.some((id) => D.ccRed(names[id].color)) };
    }
    _gearProg() { this.tele.set('gearProg', [this.progRaw, this.dataGear].filter((x) => x !== null).join(', ') || null); }
    _dataGear(n) { this.dataGear = n; this.tele.from = null; this._gearProg(); }
    scale() {
        const prof = R.profileOf(this.get('engineProfile'), this.tele.get('engine'));
        return R.resolveScale(this.get, prof);
    }
    coldOptions() { return { enabled: this.get('coldEngine') !== false, limit: this.get('coldLimit'), fullC: this.get('coldWarmC') }; }

    snapshot(now) {
        const t = this.tele.snapshot(T.gapHoldMs), c = t.clock;
        t.gearboxOil = this.oilReading();
        t.peaks = this.peaks.slice();
        t.modeRaw = this.modeRaw;
        if (c && num(c.at)) {
            const ms = ((c.h * 60 + c.m) * 60 + (c.s || 0)) * 1000 + Math.max(0, now - c.at);
            const min = Math.floor(ms / 60000) % 1440;
            t.clock = { h: Math.floor(min / 60), m: min % 60 };
        }
        ['torque', 'boost'].forEach(k => {
            const at = this.tele.validAt(k);
            if (at === null || now < at || now - at > 1000) t[k] = null;
        });
        // the tyres, where they are read: over when no read has brought them for a while
        Object.keys(this.tyreRead).forEach((k) => { if (now - this.tele.validAt(k) > T.tyreStaleMs) t[k] = null; });
        return t;
    }
}
module.exports = { VehicleData, CC_IFACE, KI_IFACE };
