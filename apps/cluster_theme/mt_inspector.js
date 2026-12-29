'use strict';
// Read-only diagnostics. The two main fields are already subscribed by Engine.
// Additional fields are opened only while the chassis/fuel inspector is visible.
const { flat } = require('./mt_members');
const FES = 'statusFESVehicleDynamicSwitchHMI', TANK = 'statusRangeTankStatus';
const relevant = /steer|servotronic|suspension|damper|damping|chassis|fahrwerk|lenkung|drivingexperience|fuel|tank|range|capacity|volume|level|mode|sport|comfort/i;

class Inspector {
    constructor(engine, fields) {
        this.engine = engine;
        this.fields = fields || [];
        this.samples = new Map();
        this.history = [];
        this.session = null;
    }
    feed(name, value) {
        const now = this.engine.now(), old = this.samples.get(name);
        if (old && value !== undefined && old.raw === value && typeof value !== 'object') { old.at = now; return; }
        const pairs = flat(value).filter(([k]) => name === FES || name === TANK || relevant.test(k) || relevant.test(name) || k === 'value').slice(0, 60);
        const data = new Map(pairs);
        if (old) {
            const keys = new Set([...old.data.keys(), ...data.keys()]);
            keys.forEach(k => {
                const before = old.data.has(k) ? old.data.get(k) : '--', after = data.has(k) ? data.get(k) : '--';
                if (before === after || /^(range|mileageKilometre)$/.test(k)) return;
                this.history.unshift({ at: now, name, text: name + '.' + k + '   ' + before + ' -> ' + after });
                if (this.history.length > 40) this.history.pop();
            });
        }
        this.samples.set(name, { at: now, data, raw: typeof value === 'object' ? undefined : value });
    }
    close() {
        const s = this.session;
        this.session = null;
        if (s) clearInterval(s.timer);
        if (s) s.subs.forEach(sub => { if (sub && sub.shutdown) sub.shutdown(); });
    }
    async open() {
        if (this.session) return;
        const s = this.session = { subs: [], errors: [], reads: [], cursor: 0 }, groups = new Map();
        this.fields.forEach(f => {
            if (!f.enabled) return;
            if (!groups.has(f.iface)) groups.set(f.iface, []);
            groups.get(f.iface).push(f);
        });
        // Read getter-only fields in rotation, with at most one request outstanding.
        if (groups.size) s.timer = setInterval(async () => {
            if (!s.reads.length || s.busy || this.session !== s) return;
            const r = s.reads[s.cursor++ % s.reads.length];
            s.busy = true;
            try {
                const value = await r.proxy.getValue(r.name, 500);
                if (this.session === s) r.feed(value);
            } catch (err) { /* age on the last reading keeps increasing */ }
            finally { s.busy = false; }
        }, 750);
        for (const [iface, fields] of groups) {
            if (s !== this.session) break;
            const handlers = {};
            fields.forEach(f => {
                handlers[f.name] = v => { if (this.session === s) this.feed(iface + '.' + f.name, v); };
            });
            try {
                const sub = await this.engine.source.watch(iface, fields[0].instance, handlers, this.engine.log);
                if (s !== this.session) { if (sub && sub.shutdown) sub.shutdown(); return; }
                s.subs.push(sub);
                if (sub && sub.proxy) fields.filter(f => f.access === 'r').forEach(f =>
                    s.reads.push({ proxy: sub.proxy, name: f.name, feed: handlers[f.name] }));
                if (!sub || sub.error) s.errors.push('! ' + iface + ' unavailable');
            } catch (e) { s.errors.push('! ' + iface + ' unavailable'); }
        }
    }
    lines(mode) {
        const e = this.engine, now = e.now(), age = t => Math.max(0, Math.floor((now - t) / 1000)) + 's ago';
        const val = k => e.tele.get(k) == null ? '--' : e.tele.get(k);
        const fuel = e.tele.get('fuelL'), size = e.get('tankLitres') || 50;
        const pct = fuel == null ? '--' : Math.min(100, Math.round(100 * fuel / size)) + '%';
        const lines = ['# Parked only. Last received values, not commands. Change one setting at a time.'];
        if (mode === 'changes') return lines.concat(this.history.length ? this.history.map(h => age(h.at) + '   ' + h.text) : ['Waiting for a change.']);
        const isFuel = mode === 'fuel', key = isFuel ? TANK : FES;
        if (isFuel) {
            lines.push('# Fuel: ' + val('fuelL') + ' L    Tank (manual): ' + size + ' L    Gauge: ' + pct + '    Range: ' + val('rangeKm') + ' km');
            if (fuel > size) lines.push('! Reading exceeds configured tank size. Check units and capacity.');
        } else lines.push('# Drive: ' + val('mode') + '    Steering: ' + val('steering') + '    Suspension: ' + val('suspension'));
        const sample = (name, prefix) => {
            const r = this.samples.get(name);
            lines.push('> ' + prefix + name + '   ' + (r ? age(r.at) : 'no sample'));
            if (r) r.data.forEach((v, k) => lines.push('   ' + k + ' = ' + v));
        };
        sample(key, isFuel ? 'KombiIF.' : 'FES.');
        const list = this.fields.filter(f => f.group === mode);
        lines.push('# Additional matches in the head unit catalog: ' + list.length + ' (read only)');
        if (this.session) lines.push(...this.session.errors);
        list.forEach(f => {
            const name = f.iface + '.' + f.name;
            if (f.enabled) sample(name, '');
            else lines.push(name + '   [catalog only]');
        });
        return lines;
    }
}
module.exports = Inspector;
