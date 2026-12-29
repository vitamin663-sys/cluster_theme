'use strict';
// Convert a copy for the display only. Keep raw vehicle readings for safety checks.
function display(raw, settings) {
    const out = Object.assign({}, raw);
    const pressure = settings.get('pressureUnit');
    const factor = { bar: 1, kPa: 100, psi: 14.5038 };
    if (raw.tyres && factor[pressure] && factor[raw.pUnit] && pressure !== raw.pUnit) {
        out.tyres = {};
        Object.keys(raw.tyres).forEach(k => {
            const n = raw.tyres[k];
            out.tyres[k] = Number.isFinite(n) ? n * factor[pressure] / factor[raw.pUnit] : null;
        });
        out.pUnit = pressure;
    }
    const choice = settings.get('consumptionUnit');
    if (choice === 'kmL' || choice === 'l100km') {
        const unit = choice === 'kmL' ? 'km/l' : 'l/100km';
        if (unit !== raw.consUnit) {
            const gal = { uk: 282.480936, us: 235.214583 }[raw.consGal];
            const n = raw.cons;
            const litres = raw.consUnit === 'l/100km' ? n :
                raw.consUnit === 'km/l' ? 100 / n : raw.consUnit === 'mpg' && gal ? gal / n : null;
            out.cons = Number.isFinite(n) && n > 0 && litres > 0 ? (unit === 'km/l' ? 100 / litres : litres) : null;
            out.consUnit = unit;
        }
    }
    return out;
}
module.exports = { display };
