'use strict';
// The only allowed engine request is intake air temperature, to a single address.
// No caller-supplied service, identifier, target or transport options.
const IFACE = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const INSTANCE = 'SystemFunctionsInternalTasuInst1';

function request() {
    return { sourceAddress: 0xf2, targetAddress: 0x12, serviceID: 0x22, subroutineID: 0,
        udsDataLength: 2, udsData: Buffer.from([0xf4, 0x0f]), deadlockTime: 0 };
}

function decode(frame) {
    if (!frame || (frame.errorCode != null && frame.errorCode !== 0 && frame.errorCode !== 'NO_ERROR')) return null;
    const raw = frame.udsResponse || frame;
    const b = raw.data || raw;
    if (!b || b.length < 13 || b[2] === 0x7f || b[6] !== 0x12 ||
        b[9] !== 0x62 || b[10] !== 0xf4 || b[11] !== 0x0f) return null;
    return Number.isInteger(b[12]) && b[12] >= 0 && b[12] <= 190 ? b[12] - 40 : null;
}

class Intake {
    constructor(signals, log, now, permitted) {
        this.signals = signals;
        this.log = log;
        this.now = now;
        this.permitted = permitted;
        this.next = 0;
        this.misses = 0;
        this.stopped = false;
    }
    enabled() { return !this.stopped && this.permitted(); }
    read() {
        if (!this.enabled() || !this.sub || !this.sub.available || !this.last) return null;
        const age = this.now() - this.last.at;
        return age >= 0 && age < 6000 ? this.last.value : null;
    }
    miss() {
        this.pending = null;
        this.misses++;
        if (this.misses >= 3) {
            this.next = this.now() + 30000;
            if (this.misses === 3) this.log.warn('IAT unavailable, retry in 30 s');
        }
    }
    receive(frame) {
        if (!this.pending || !this.enabled() || !this.sub.available || this.now() > this.pending.until) return;
        const value = decode(frame);
        if (value === null) return;
        if (!this.last || this.misses >= 3) this.log.info('IAT received: ' + value + ' C');
        this.last = { value, at: this.now() };
        this.pending = null;
        this.misses = 0;
    }
    async tick() {
        if (!this.enabled()) { this.pending = this.last = null; return; }
        if (this.sub && !this.sub.available) this.last = this.pending = null;
        if (this.busy || this.now() < this.next) return;
        this.busy = true;
        try {
            if (!this.sub) {
                const sub = await this.signals.watch(IFACE, INSTANCE, { sendTasuResponse: v => this.receive(v) }, this.log, { requireSubscription: true });
                if (this.stopped || !sub || sub.error || !sub.proxy) {
                    if (sub && sub.shutdown) await sub.shutdown();
                    this.next = this.now() + 60000;
                    return;
                }
                this.sub = sub;
            }
            if (!this.enabled() || !this.sub.available) return;
            if (this.pending) {
                if (this.now() <= this.pending.until) return;
                this.miss();
                if (this.now() < this.next) return;
            }
            const at = this.now();
            this.next = at + 2000;
            this.pending = { until: at + 1500 };
            await this.sub.proxy.callMethod('sendTasuRequest', request(), 1500);
        } catch (err) {
            if (this.pending) this.miss();
            else this.next = this.now() + 60000;
        } finally { this.busy = false; }
    }
    stop() {
        this.stopped = true;
        this.pending = this.last = null;
        if (this.sub) this.sub.shutdown();
        this.sub = null;
    }
}
module.exports = { Intake };
