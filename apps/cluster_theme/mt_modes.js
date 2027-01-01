'use strict';
/**
 * mt_modes.js - which display each driving mode gets. Pure, Node 8.
 *
 * Slots (mt_decode.driveMode): ecopro, ecoind, comfort, comfortplus, sport, sportind, sportplus, adaptive. Each has a setting whose
 * value is 'mtrack' or 'factory' (BMW's own cluster); Comfort+ has 'comfort' too, the same as Comfort. All slots including modeFallback default to the BMW cluster.
 */

const SLOTS = ['ecopro', 'ecoind', 'comfort', 'comfortplus', 'sport', 'sportind', 'sportplus', 'adaptive'];
const KEY = {
    ecopro: 'modeEcoPro', ecoind: 'modeEcoInd', comfort: 'modeComfort', comfortplus: 'modeComfortPlus', sport: 'modeSport', sportind: 'modeSportInd',
    sportplus: 'modeSportPlus', adaptive: 'modeAdaptive',
};
const DEFAULT = {};
SLOTS.forEach(slot => { DEFAULT[slot] = 'factory'; });
const LABEL = { ecopro: 'ECO PRO', ecoind: 'ECO INDIVIDUAL', comfort: 'COMFORT', comfortplus: 'COMFORT+', sport: 'SPORT', sportind: 'SPORT INDIVIDUAL', sportplus: 'SPORT+', adaptive: 'ADAPTIVE' };

const theme = (v, d) => (v === 'mtrack' || v === 'factory' ? v : d);

/**
 * The display for slot under the settings (get(key)): { theme: 'mtrack' | 'factory', why }.
 * followMode off: fixedTheme for every mode.
 */
function themeFor(slot, get) {
    if (get('followMode') === false) return { theme: theme(get('fixedTheme'), 'mtrack'), why: 'fixed' };
    if (!slot || !KEY[slot]) return { theme: theme(get('modeFallback'), 'factory'), why: 'fallback' };
    const v = get(KEY[slot]);
    if (slot === 'comfortplus' && v !== 'mtrack' && v !== 'factory') return themeFor('comfort', get);
    return { theme: theme(v, DEFAULT[slot]), why: 'mode' };
}

module.exports = { SLOTS, KEY, DEFAULT, LABEL, themeFor };
