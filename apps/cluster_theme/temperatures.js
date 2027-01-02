'use strict';
const tempScales = [['oil',0,150],['coolant',0,130],['gearbox',0,150]];
function temperatureRows(input) {
    return tempScales.map(([key,min,max]) => {
        const v = input && (key === 'gearbox' && input.gearboxOil !== undefined ? input.gearboxOil : input[key]);
        const valid = Number.isFinite(v) && v >= -40 && v <= 215;
        return { key, min, max, value: valid ? Math.round(v) : null,
            fraction: valid ? Math.max(0, Math.min(1, (v-min)/(max-min))) : 0 };
    });
}
module.exports = { tempScales, temperatureRows };
