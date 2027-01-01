'use strict';
// Read-only MSA flags (jaimeen77-cmyk/apps, msa_check/values.js).
function msaFlag(value) {
    if (value === 1 || value === 'MSA_AKTIVIERT') return true;
    if (value === 0 || value === 'MSA_DEAKTIVIERT' || value === 'MSA_NICHT_AKTIVIERT') return false;
    return null;
}

class Msa {
    constructor(now) {
        this.now = now;
        this.reset();
    }
    reset() {
        this.button = this.setting = this.available = this.eco = null;
        this.moving = false;
        this.stopAt = this.idleAt = this.last = null;
        this.stopped = false;
    }
    feed(field,v) {
        const at = this.now();
        if (field === 'statusPushButtonMSA2') {
            const raw = v && typeof v === 'object' ? v.statusFunctionMSA : v;
            this.button = {at, value:msaFlag(raw)};
        } else if (field === 'backchannelDrivingmodeDxp' && v) {
            this.available = v.statusMSAAvailability;
            if (v.statusMSASetting !== 2 && v.statusMSASetting !== 'KEINE_AENDERUNG')
                this.setting = {at, value:msaFlag(v.statusMSASetting)};
        } else if (field === 'statusFESDriveStrategy' && v) {
            this.eco = v.statusECOFunctionMSADrivingExperience;
        }
    }
    read(i) {
        const now = this.now();
        // Configuration and ECO policy alone cannot prove the function is currently active.
        const enabled = i.connected !== false && this.button && now-this.button.at >= 0 &&
            now-this.button.at <= 3000 ? this.button.value : null;
        const result = {enabled, icon:null, available:this.available, setting:this.setting && this.setting.value, eco:this.eco};
        if (i.state !== 10 || i.stage !== 'D' || !Number.isFinite(i.speed) || !Number.isFinite(i.rpm) ||
            i.speed < 0 || i.rpm < 0 || (this.last !== null && (now-this.last > 2200 || now < this.last))) {
            this.moving = this.stopped = false;
            this.stopAt = this.idleAt = this.last = null;
            return result;
        }
        this.last = now;
        if (i.speed > 0) {
            if (i.rpm >= 400) this.moving = true;
            this.stopAt = this.idleAt = null;
            this.stopped = false;
            return result;
        }
        if (!this.moving || enabled !== true) {
            this.stopAt = this.idleAt = null;
            return result;
        }
        if (i.rpm === 0) {
            this.idleAt = null;
            if (this.stopAt === null) this.stopAt = now;
            if (now-this.stopAt >= 250) { this.stopped = true; result.icon = 'active'; }
        } else {
            this.stopAt = null;
            if (this.stopped || i.rpm < 500 || i.rpm > 1200) this.idleAt = null;
            else {
                if (this.idleAt === null) this.idleAt = now;
                if (now-this.idleAt >= 3000) result.icon = 'inferred';
            }
        }
        return result;
    }
}
module.exports = { Msa };
