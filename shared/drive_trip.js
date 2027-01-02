'use strict';
// Drive-session values, independent of BC1/BC2 and the selected theme.
class DriveTrip {
    constructor() {
        this.total = null;
        this.active = false;
        this.reset();
    }
    reset() {
        this.km = this.litres = 0;
        this.last = this.fuelStart = null;
        this.complete = true;
    }
    condition(state) {
        if ([1,2,3,5,7,12].indexOf(state) >= 0) this.active = false;
        if (!this.active && (state === 8 || state === 10)) {
            this.reset();
            this.active = true;
        }
    }
    totalReading(km) {
        if (Number.isFinite(km) && km >= 0 && km < 16777215) this.total = Math.floor(km);
    }
    speed(kmh, now) {
        if (!this.active) return;
        if (!Number.isFinite(kmh) || kmh < 0 || kmh > 450) { this.last = null; return; }
        if (this.last) {
            const dt = now - this.last.time;
            if (dt > 0 && dt <= 2500) this.km += (kmh + this.last.speed) * 0.5 * dt / 3600000;
            else if (dt > 2500 && this.last.speed > 0) this.complete = false;
        }
        this.last = { speed: kmh, time: now };
    }
    fuel(sumLitres, run) {
        if (!this.active || !Number.isFinite(sumLitres)) return;
        if (!this.fuelStart) this.fuelStart = { litres: sumLitres, run };
        if (run !== this.fuelStart.run || sumLitres < this.fuelStart.litres) this.complete = false;
        this.litres = sumLitres - this.fuelStart.litres;
    }
    read(unit, bcLitresPer100) {
        // The BC snapshot is already normalised to L/100 km, including for
        // cars that report km/L or MPG. Null explicitly means no BC reading.
        const session = bcLitresPer100 === undefined;
        const valid = Number.isFinite(bcLitresPer100) && bcLitresPer100 > 0;
        const ratio = session ? this.sessionRatio() : valid ? 100 / bcLitresPer100 : null;
        return { totalKm: this.total, tripKm: this.km, unit: unit === 'kmL' ? 'km/L' : 'L/100 km',
            average: ratio === null ? null : unit === 'kmL' ? ratio : session ? 100 / ratio : bcLitresPer100,
            fill: ratio === null ? 0 : Math.min(1, ratio / 30) };
    }
    sessionRatio() {
        return this.complete && this.km > 0 && this.litres > 0 ? this.km / this.litres : null;
    }
}
module.exports = DriveTrip;
