'use strict';
// BMW field names and enum IDs verified against cauliflowermossgrape/idrive7-apps,
// apps/redline/hud-signals.js. Direction is separate from lamp phase.
function turnDirection(message) {
    const obj = message && typeof message === 'object' ? message : null;
    const code = String(obj ? obj.activeFunctionIndicateDirection : message).toUpperCase();
    if (/^(7|9|18|20|22)$/.test(code)) return 1;
    if (/^(8|10|19|21|23)$/.test(code)) return 2;
    if (/^(1|6|12|13|16|24|25)$/.test(code)) return 3;
    if (/AUS$|QUITT|DWA|ANKUEND|REVERS|UEBERFALL|INVALID|UNKNOWN|INAKTIV/.test(code)) return 0;
    if (/WARNBLINKEN|CRASH_BLINKEN|^WARN$/.test(code)) return 3;
    if (!/^(?:TIPPBLINKEN|DAUERBLINKEN|FAS_RICHTUNGSBLINKEN|RECHTS|LINKS)(?:_|$)/.test(code)) return 0;
    const control = String(obj && obj.controlIndicateDirection);
    const side = /LINKS|RECHTS/.test(code) ? code : control;
    if (/^(1|3)$|LINKS(?:_EIN)?$/.test(side)) return 1;
    if (/^(2|4)$|RECHTS(?:_EIN)?$/.test(side)) return 2;
    return /^(8|BEIDSEITIGES_BLINKEN_EIN)$/.test(side) ? 3 : 0;
}

class TurnSignals {
    constructor(now) {
        this.now = now;
        this.reset();
    }
    reset() {
        this.direction = 0;
        this.lamp = this.cds = null;
        this.changed = -Infinity;
    }
    feed(field, value) {
        const at = this.now();
        if (field === 'StatusFunctionsIndicators' || field === 'StatusFunctionsIndicators2') {
            const next = turnDirection(value);
            if (next !== this.direction) {
                this.changed = at;
                // A lamp notification can precede its direction by a few milliseconds.
                if (this.direction || !next) this.lamp = this.cds = null;
                this.direction = next;
            }
            return;
        }
        if (field !== 'Indicators' && field !== 'statusIndicate') return;
        const msg = value && typeof value === 'object' ? value : {statusIndicateDirection:value};
        const state = String(msg.statusIndicateDirection);
        const on = /^(1|2|3|BLINKER_LINKS_EIN|BLINKER_RECHTS_EIN|BEIDE_BLINKER_EIN)$/.test(state);
        const key = field === 'Indicators' ? 'lamp' : 'cds';
        if (!on && !/^(0|.*AUS)$/.test(state)) { this[key] = null; return; }
        const prev = this[key];
        const sync = /^(1|2|SYNCHRONISATION|NEUEN_BLINKTAKT_STARTEN)$/.test(String(msg.statusIndicateDirectionStop));
        const fast = /^(2|DEFEKT_MINUS_BLINKTAKT)$/.test(String(msg.frequencyIndicateDirection));
        this[key] = {at, on, fast, edge: on && prev && prev.on && !sync ? prev.edge : at};
    }
    read(cdsAvailable) {
        const now = this.now();
        const recent = p => p && p.at >= this.changed - 120 && now >= p.at && now - p.at < 1100;
        const pulse = recent(this.lamp) ? this.lamp : cdsAvailable !== false && recent(this.cds) ? this.cds : null;
        const lit = pulse && pulse.on && now - pulse.edge < (pulse.fast ? 240 : 550);
        const mask = lit ? this.direction : 0;
        return { left: !!(mask & 1), right: !!(mask & 2), hazard: this.direction === 3 && !!pulse };
    }
}
module.exports = { TurnSignals };
