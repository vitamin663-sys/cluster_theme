'use strict';
const D = require('./mt_decode');
const STACK = { ecopro: 1, ecoind: 0, comfort: 1, comfortplus: 1, adaptive: 0, sport: 2, sportind: 0, sportplus: 3 };

function driveOverview(input) {
    const t = input.t, mode = input.mode;
    const fallback = D.chassisFallback(mode, t.modeRaw);
    let rows;
    if (mode === 'adaptive') rows = Array(4).fill('ADAPTIVE');
    else if (fallback === 'INDIVIDUAL') {
        rows = [t.engineSetting, t.transmission, t.steering, t.suspension].map(value => value || fallback);
    } else if (mode === 'sportplus') rows = ['SPORT PLUS', 'SPORT PLUS', 'SPORT', 'SPORT'];
    else rows = Array(4).fill(fallback);
    const levels = rows.map(value => value === 'SPORT PLUS' ? 3 : value === 'SPORT' ? 2 : value === 'COMFORT' ? 1 : 0);
    return { rows, levels };
}

// Keep transmission in row two even on M cars. The fourth M setting is brakes.
function id8Setup(input) {
    const { rows:r, levels:l } = driveOverview(input), ms = input.mSetup;
    if (!ms || input.mode === 'adaptive') return { rows:[r[0],r[1],r[3],r[2]], levels:[l[0],l[1],l[3],l[2]], counts:[3,3,2,2] };
    return { rows:[['EFFICIENT','SPORT','SPORT PLUS'][ms.engine-1] || r[0], r[1],
        ['COMFORT','SPORT','SPORT PLUS'][ms.dampers-1] || r[3],
        ['COMFORT','SPORT'][ms.steering-1] || r[2]],
        levels:[ms.engine || l[0],l[1],ms.dampers || l[3],ms.steering || l[2]], counts:[3,3,3,2] };
}
module.exports = { STACK, driveOverview, id8Setup };
