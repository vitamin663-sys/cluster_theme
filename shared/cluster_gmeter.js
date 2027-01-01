'use strict';
// CDS2 centre-of-gravity accelerations, 0.002 m/s² per count, zero at 32500.
class GMeter {
    constructor(now) {
        this.now = now;
        this.ended = false;
        this.reset();
    }
    reset() {
        this.peaks = [0,0,0,0]; // up, right, down, left
        this.radii = Array(32).fill(0);
        this.axes = [null,null];
    }
    condition(state) {
        if ([1,2,3,5,7,12].includes(state)) this.ended = true;
        if (this.ended && (state === 8 || state === 10)) {
            this.reset();
            this.ended = false;
        }
    }
    feed(field, data) {
        const lat = field === 'statusLateralAccelerationMassCenter';
        if (!lat && field !== 'statusLongitudinalAccelerationMassCenter') return false;
        const key = lat ? 'lateralAccelerationCentreOfGravity' : 'longitudinalAccelerationCentreOfGravity';
        const raw = data && typeof data === 'object' ? data[key] : data;
        const g = Number.isInteger(raw) ? (raw - 32500) * 0.002 / 9.80665 : NaN;
        return this.axis(lat ? 0 : 1, g);
    }
    axis(index, g) {
        if (this.ended) return false;
        if (!Number.isFinite(g) || Math.abs(g) > 3) {
            this.axes[index] = null;
            return false;
        }
        const at = this.now();
        this.axes[index] = {g,at};
        const side = index === 0 ? (g > 0 ? 3 : 1) : (g > 0 ? 0 : 2);
        this.peaks[side] = Math.max(this.peaks[side], Math.abs(g));
        const other = this.axes[1-index];
        if (other && Math.abs(at-other.at) <= 120) this.trace();
        return true;
    }
    sample(lat, lon) {
        this.axes[1] = null;
        this.axis(0,lat);
        this.axis(1,lon);
    }
    trace() {
        const x = -this.axes[0].g, y = -this.axes[1].g;
        const radius = Math.hypot(x,y);
        if (radius < 0.01) return;
        const n = this.radii.length, k = (Math.round(Math.atan2(y,x)*n/(2*Math.PI))+n)%n;
        this.radii[k] = Math.max(this.radii[k],radius);
    }
    read() {
        const max = Math.max(...this.peaks), now = this.now();
        const valid = !this.ended && this.axes.every(a => a && now-a.at >= 0 && now-a.at < 500) &&
            Math.abs(this.axes[0].at-this.axes[1].at) <= 120;
        return { scale:max > 1.3 ? 2 : max > 0.8 ? 1.5 : 1, peaks:this.peaks.slice(), radii:this.radii.slice(),
            x:valid ? -this.axes[0].g : null, y:valid ? -this.axes[1].g : null };
    }
}
module.exports = { GMeter };
