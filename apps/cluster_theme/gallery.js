'use strict';
const modes = require('./mt_modes');
const catalog = require('./idv_catalog');
const tiles = require('./nsk_picker');
const { widgetProfile, parsePages } = require('./nsk_model');
const { trackProfile, PAGE_ORDER } = require('./mt_bc');
const trackNames = { setup: 'Drive overview', trip: 'Trip average', range: 'Range and fuel',
    dist: 'Distance and time', temps: 'Temperatures', performance: 'Performance' };
const widgetGroups = { M: 'm', ID8: 'info', ID8M: 'id8m', CURVE: 'curve', AMBER: 'amber', HORIZON: 'hz', POKER: 'pk' };
const widgetNames = { trip: 'Trip', media: 'Now playing', cons: 'Consumption', tyres: 'Tyres', gauges: 'Gauges', off: 'Blank page' };
const extras = {
    M: [['boost','Boost gauge','Show the boost bar, scale, icon and reading below oil temperature.']],
    ID8: [['page:off','Blank page','Include an empty page in the BC rotation.']],
    ID8M: [['power','Power and torque','Show both gauges and readings next to the rev counter.']],
    CURVE: [['widget','Centre widget','Show the BC pages in the centre of the cluster.']],
    AMBER: [['widget','Right dial widget','Show the BC pages inside the right dial.']],
    HORIZON: [['mapWindow','Map window','Use the left panel for the phone map when available.'],
        ['trip','Left trip card','Show trip information when no map or route is active.']],
    POKER: [['page:gauges','Three gauges','Include oil temperature, boost and coolant on one BC page.'],
        ['pressure','Tyre pressure row','Show the four fixed tyre pressure readings.']],
    'id8-m': [['page:map','Navigation map','Display the shared navigation map as a BC page.']],
    'id8-track': [['page:map','Navigation map','Display the shared navigation map as a BC page.']],
    'g12-chicane': [['page:map','Navigation map','Add Map to the BC rotation and display it in the centre.']]
};
const themes = tiles.LOOKS.filter(t => t.id !== 'AUTO').map(t => ({
    id: t.id, name: t.name, pixels: () => tiles.pictures()[t.id]
}));
themes.unshift({ id: 'mtrack', name: 'M Track Custom',
    pixels: () => require('zlib').inflateSync(Buffer.from(require('./mt_thumb'), 'base64')) });
themes.push(...catalog.themes);
const rows = modes.SLOTS.map(s => [modes.KEY[s], modes.LABEL[s]]);
rows.push(['modeFallback', 'NO MODE SIGNAL']);
const white = '#f4f8ff', blue = '#67c7ff', muted = '#9db1c9', dark = '#080e17';
const cell = i => ({ x: 32 + i % 4 * 388, y: 108 + Math.floor(i / 4) * 204, w: 372, h: 192 });
const label = (cv, txt, x, y, size, color, align) =>
    cv.text(txt, x, y, size, color, { literal: true, font: 'bold', align: align || 'left' });
function button(cv, x, y, w, h, title, key, run, primary) {
    cv.roundRect(x, y, w, h, 9, primary ? '#1266ad' : '#223248');
    label(cv, title, x + w / 2, y + h / 2 + 7, 19, white, 'center');
    if (cv.target) cv.target(x, y, w, h, run, key, 9);
}
function name(id) {
    const t = themes.find(t => t.id === id);
    return t ? t.name : 'BMW original';
}
class Gallery {
    constructor(settings, kick, openTrack, power) {
        this.power = power;
        this.settings = settings;
        this.kick = kick;
        this.openTrack = openTrack;
        this.page = 0;
        this.selected = null;
    }
    back() {
        if (this.temperatures) this.temperatures = false;
        else if (this.more) this.more = false;
        else if (this.editing) this.editing = false;
        else if (this.overview) this.overview = false;
        else if (this.selected) this.selected = null;
        else if (this.page > 0) this.page--;
        this.kick();
    }
    home() {
        this.temperatures = this.more = this.editing = this.overview = false;
        this.selected = null;
        this.page = 0;
        this.kick();
    }
    pick(theme) { this.selected = theme; this.kick(); }
    read(key) {
        const v = this.settings.get(key);
        return (v === 'comfort' ? this.settings.get('modeComfort') : v) || 'factory';
    }
    assign(key, id) {
        this.settings.set(key, id);
        if (this.settings.get('clusterFamily') !== 'auto') this.settings.set('clusterFamily', 'auto');
        this.kick();
    }
    moreSettings(cv, t, image, profile, save) {
        const options = this.settings.get('themeOptions') || {};
        const values = options[t.id] || {};
        const choices = [
            ['route','Route guidance',(t.id === 'g12-chicane'||t.id === 'id8-m'||t.id === 'id8-track') ? 'Show the next turn and distance above the BC pages.' :
                'Show the next turn from CarPlay or BMW navigation.']
        ].concat(extras[t.id] || []);
        button(cv, 32, 46, 178, 51, '<  BC widgets', 'moreBack', () => { this.more = false; this.kick(); });
        label(cv, t.name + ' settings', 232, 82, 27, white);
        label(cv, 'MORE SETTINGS', 586, 81, 19, blue);
        cv.roundRect(32, 112, 502, 390, 14, '#141f30');
        image(t, 43, 125, 480);
        label(cv, t.name, 56, 355, 31, white);
        label(cv, 'Saved automatically for this theme', 56, 400, 20, muted);
        label(cv, 'Default BC page', 56, 464, 19, muted);
        label(cv, (t.id === 'mtrack' ? trackNames : t.names || widgetNames)[profile.start] || 'None', 509, 464, 20, blue, 'right');
        if (t.id === 'mtrack') {
            // The same BC list, common settings and back stack as every other
            // theme. Only controls specific to the M artwork live here.
            const groups = [
                ['look', 'Appearance'], ['rpm', 'RPM scale'], ['shift', 'Shift lights'],
                ['bc', 'BC layout'], ['preview', 'Preview'], ['diag', 'Diagnostics']
            ];
            groups.forEach(([key, title], i) => {
                const x = 560 + (i % 2) * 508, y = 112 + Math.floor(i / 2) * 104;
                button(cv, x, y, 493, 88, title, 'track:' + key, () => this.openTrack(key));
            });
            return;
        }
        choices.forEach(([key,title,desc],index) => {
            const y = 112 + index * 105;
            const page = key.startsWith('page:') ? key.slice(5) : '';
            const on = page ? profile.enabled.includes(page) : key === 'mapWindow' ?
                this.settings.get('mapWindow') === true : values[key] !== undefined ? values[key] :
                key !== 'route' || this.settings.get('route') !== false;
            const locked = page && on && profile.enabled.length === 1;
            cv.roundRect(560,y,1008,95,12,'#141f30');
            label(cv,title,586,y+37,24,white);
            label(cv,locked ? 'Enable another BC page first.' : desc,586,y+71,18,muted);
            if (locked) label(cv,'ON',1464,y+55,20,blue,'center');
            else button(cv,1385,y+20,157,54,on ? 'ON' : 'OFF','option:'+key,()=>{
                if (page) return save({off:profile.order.filter(k=>k===page ? on : !profile.enabled.includes(k))});
                if (key === 'mapWindow') this.settings.set('mapWindow',!on);
                else this.settings.set('themeOptions',Object.assign({},options,{
                    [t.id]: Object.assign({},values,{[key]:!on})
                }));
                this.kick();
            },on);
        });
        if (t.id === 'HORIZON' || t.id === 'g12-chicane' || t.id === 'id8-m' || t.id === 'id8-track') {
            label(cv,'Map source required: Maps on cluster or CarPlay Map Mirror.',585,463,19,blue);
            label(cv,'Experimental. Test while parked.',585,491,17,muted);
        }
    }
    widgetSettings(cv, t, image) {
        const imported = catalog.findTheme(t.id);
        const g = imported ? t.id : widgetGroups[t.id], settings = this.settings;
        const mt = t.id === 'mtrack', names = mt ? trackNames : imported ? imported.names : widgetNames;
        const profiles = settings.get('bcWidgets') || {};
        const raw = profiles[g] || { last: parsePages(settings.get('bcPage'))[g] };
        const p = mt ? trackProfile(k => settings.get(k)) : widgetProfile(g, raw, imported && imported.pages);
        const save = changes => {
            const next = Object.assign({ order: p.order, off: p.order.filter(id => !p.enabled.includes(id)),
                start: p.start, remember: p.remember, last: p.last }, changes);
            const valid = widgetProfile(g, next, mt ? PAGE_ORDER : imported && imported.pages);
            next.start = valid.start;
            next.last = valid.remember ? valid.last : valid.start;
            if (mt) {
                if (changes.off) next.order.forEach(id => {
                    const enabled = !next.off.includes(id);
                    if (enabled !== (settings.get('bcPage_' + id) !== false)) settings.set('bcPage_' + id, enabled);
                });
                delete next.off;
                settings.set('mtWidgets', next);
            } else settings.set('bcWidgets', Object.assign({}, profiles, { [g]: next }));
            this.kick();
        };
        if (this.more) return this.moreSettings(cv,t,image,p,save);
        button(cv, 32, 49, 178, 46, '<  Modes', 'modes', () => { this.editing = false; this.kick(); });
        label(cv, t.name + ' settings', 235, 82, 28, white);
        label(cv, 'BC WIDGETS', 585, 81, 19, blue);
        label(cv, 'ORDER', 1038, 81, 17, muted, 'center');
        label(cv, 'DISPLAY', 1237, 81, 17, muted, 'center');
        if (p.order.length <= 6) label(cv, 'DEFAULT PAGE', 1451, 81, 17, muted, 'center');
        cv.roundRect(32, 112, 502, 390, 14, '#141f30');
        image(t, 43, 125, 480);
        label(cv, 'Default page', 54, 349, 20, muted);
        label(cv, names[p.start] || 'None', 510, 349, 21, blue, 'right');
        label(cv, 'Remember last page', 54, 402, 21, white);
        button(cv, 385, 370, 125, 46, p.remember ? 'ON' : 'OFF', 'remember',
            () => save({ remember: !p.remember }), p.remember);
        button(cv, 54, 438, 458, 48, 'More settings', 'more', () => { this.more = true; this.kick(); });
        const size = 6;
        if (this.widgetTheme !== t.id) { this.widgetTheme = t.id; this.widgetOffset = 0; }
        if (p.order.length > size) {
            const page = Math.floor(this.widgetOffset / size);
            button(cv, 1260, 47, 306, 50, 'Widgets ' + (page + 1) + ' / ' + Math.ceil(p.order.length / size) + '   >', 'widgetNext', () => {
                this.widgetOffset = this.widgetOffset + size < p.order.length ? this.widgetOffset + size : 0;
                this.kick();
            });
        }
        p.order.forEach((id, i) => {
            if (i < this.widgetOffset || i >= this.widgetOffset + size) return;
            const y = 112 + (i - this.widgetOffset) * (p.order.length > 5 ? 56 : 66), on = p.enabled.includes(id), start = p.start === id;
            cv.roundRect(560, y, 1008, p.order.length > 5 ? 53 : 60, 10, start ? '#113351' : '#141f30');
            label(cv, String(i + 1), 585, y + 38, 20, muted);
            label(cv, names[id], 630, y + 38, 23, on ? white : muted);
            const move = delta => {
                const order = p.order.slice();
                order.splice(i, 1);
                order.splice(i + delta, 0, id);
                this.widgetOffset = Math.floor((i + delta) / size) * size;
                save({ order });
            };
            if (i > 0) button(cv, 943, y + 7, 90, 46, 'Up', 'up:' + id, () => move(-1));
            if (i < p.order.length - 1) button(cv, 1043, y + 7, 90, 46, 'Down', 'down:' + id, () => move(1));
            if (on && p.enabled.length === 1) label(cv, 'ON', 1237, y + 38, 20, blue, 'center');
            else button(cv, 1165, y + 7, 144, 46, on ? 'ON' : 'OFF', 'toggle:' + id,
                () => save({ off: p.order.filter(k => k === id ? on : !p.enabled.includes(k)) }), on);
            if (start) label(cv, 'Default', 1451, y + 38, 21, blue, 'center');
            else if (on) button(cv, 1345, y + 7, 211, 46, 'Set default', 'default:' + id, () => save({ start: id, last: id }));
        });
        const blocked = mt ? settings.get('bcMode') !== 'mtrack' : settings.get('info') === false || settings.get('bcButton') === false;
        label(cv, blocked ? (mt ? 'Select M Track BC panel in More settings > BC layout.' : 'Enable Info and BC button in All settings to use widgets.') :
            'One enabled page keeps the widget fixed. Changes are saved automatically.', 578, 483, 19, blocked ? '#ffc874' : muted);
    }
    modeOverview(cv, image) {
        button(cv, 32, 46, 172, 51, '<  Themes', 'overviewBack', () => {
            this.overview = false;
            this.kick();
        });
        label(cv, 'Driving modes', 232, 82, 30, white);
        const auto = this.settings.get('clusterFamily') === 'auto';
        label(cv, auto ? 'Disable restores the BMW cluster for that mode.' :
            'Fixed selection active. Disable switches to driving mode assignments.', 1566, 79, 19, muted, 'right');
        rows.forEach(([key, title], i) => {
            const x = 32 + Math.floor(i / 5) * 776, y = 108 + i % 5 * 82;
            const id = this.read(key), theme = themes.find(item => item.id === id);
            cv.roundRect(x, y, 760, 76, 13, '#141f30');
            if (theme) image(theme, x + 12, y + 5, 176);
            else {
                cv.roundRect(x + 12, y + 5, 176, 66, 8, '#0b1420');
                label(cv, 'BMW', x + 100, y + 47, 25, muted, 'center');
            }
            label(cv, title, x + 210, y + 27, 18, muted);
            label(cv, name(id), x + 210, y + 59, 24, theme ? blue : white);
            if (theme) button(cv, x + 580, y + 12, 162, 52, 'Disable', 'disable:' + key,
                () => this.assign(key, 'factory'));
            else label(cv, 'Disabled', x + 661, y + 45, 19, muted, 'center');
        });
    }
    draw(cv, setImage, status, readings) {
        if (this.registered !== setImage) {
            themes.forEach((t, i) => setImage(tiles.IMG0 + i + 100, 296, 111, t.pixels()));
            this.registered = setImage;
        }
        cv.clear(dark);
        const image = (t, x, y, w) => cv.image(tiles.IMG0 + themes.indexOf(t) + 100, x, y, w, Math.round(w * 3 / 8));
        const count = t => rows.filter(r => this.read(r[0]) === t.id).length;
        if (this.temperatures) {
            label(cv, 'Live temperatures', 80, 82, 34, white);
            button(cv, 1340, 42, 180, 56, 'Back', 'closeTemps', () => this.back());
            const names = ['Engine oil', 'Coolant', 'Transmission oil'];
            require('./temperatures').temperatureRows(readings).forEach((row, i) => {
                const y = 166 + i * 106;
                label(cv, names[i], 80, y, 29, white);
                [0, row.max / 2, row.max].forEach((n,j) => label(cv, String(n), 484 + j*360, y-8, 22, muted, 'center'));
                cv.fillRect(484, y+6, 720, 10, '#304563');
                if (row.fraction) cv.fillRect(484, y+6, Math.round(720*row.fraction), 10, white);
                for (let k=1;k<4;k++) cv.fillRect(484+k*180, y+6, 4, 10, dark);
                label(cv, (row.value === null ? '—' : row.value) + ' °C', 1480, y, 32, white, 'right');
            });
            return;
        }
        if (this.overview) return this.modeOverview(cv, image);
        const t = this.selected;
        if (t && this.editing) return this.widgetSettings(cv, t, image);
        if (!t) {
            cv.fillRect(32, 57, 5, 29, blue);
            const lamps = readings && readings.turnSignals;
            if (lamps) {
                label(cv, 'Themes', 102, 82, 29, white);
                const arrow = (x, dir) => {
                    cv.fillRect(x - 10, 65, 20, 12, '#efffb6');
                    cv.quad([[x, 56], [x + dir*18, 71], [x, 86], [x - dir, 71]], '#efffb6');
                };
                if (lamps.left) arrow(73, -1);
                if (lamps.right) arrow(248, 1);
            } else label(cv, 'Cluster themes', 52, 83, 32, white);
            if (this.power) {
                const on = this.power.on();
                cv.roundRect(1366, 46, 202, 51, 13, on ? '#103c55' : '#223248');
                label(cv, on ? 'App ON' : 'App OFF', 1385, 79, 21, white);
                cv.roundRect(1492, 57, 58, 29, 15, on ? '#31bcff' : '#53667e');
                cv.circle(on ? 1535 : 1507, 71, 11, white);
                if (cv.target) cv.target(1366, 46, 202, 51, () => this.power.set(!on), 'power', 13);
            }
            const pages = Math.ceil(themes.length / 8);
            button(cv, 862, 46, 218, 51, 'Driving modes', 'overview', () => {
                this.overview = true;
                this.kick();
            });
            if (this.openTrack) button(cv, 1098, 46, 250, 51, 'Common settings', 'common', () => this.openTrack('common'));
            if (pages > 1) {
                const move = n => { this.page = (this.page + n + pages) % pages; this.kick(); };
                button(cv, 516, 49, 114, 44, 'Previous', 'prev', () => move(-1));
                label(cv, (this.page + 1) + ' / ' + pages, 688, 78, 20, white, 'center');
                button(cv, 745, 49, 100, 44, 'Next', 'next', () => move(1));
            }
            if (readings) button(cv, 310, 49, 190, 44, 'Temperatures', 'tempsLive', () => {
                this.temperatures = true;
                this.kick();
            });
            else label(cv, tiles.fit(cv, status || (pages > 1 ? 'Select a theme' : 'Select a theme to assign driving modes'), 19, pages > 1 ? 181 : 524, 'bold'), 315, 79, 19, muted);
            themes.slice(this.page * 8, this.page * 8 + 8).forEach((item, i) => {
                const c = cell(i), n = count(item);
                cv.roundRect(c.x, c.y, c.w, c.h, 14, '#141f30');
                image(item, c.x + 10, c.y + 10, 352);
                label(cv, item.name, c.x + 16, c.y + 176, 23, white);
                label(cv, n ? n + (n === 1 ? ' mode' : ' modes') : 'Unused', c.x + 355, c.y + 175, 17, n ? blue : muted, 'right');
                if (cv.target) cv.target(c.x, c.y, c.w, c.h, () => this.pick(item), 'look:' + item.id, 14);
            });
            return;
        }
        button(cv, 32, 49, 160, 46, '<  Themes', 'back', () => this.pick(null));
        label(cv, 'Driving modes', 222, 82, 29, white);
        cv.roundRect(32, 112, 502, 390, 14, '#141f30');
        image(t, 43, 125, 480);
        label(cv, t.name, 55, 350, 31, white);
        label(cv, 'Assigned to ' + count(t) + ' of ' + rows.length + ' slots', 55, 384, 20, blue);
        label(cv, 'Disable restores the BMW cluster.', 55, 419, 19, muted);
        if (t.id === 'mtrack') button(cv, 54, 438, 458, 48, 'M Track settings', 'trackSettings', () => { this.editing = true; this.kick(); });
        else if (widgetGroups[t.id] || catalog.findTheme(t.id)) button(cv, 54, 438, 458, 48, t.name + ' settings', 'widgets', () => { this.editing = true; this.kick(); });
        label(cv, 'DRIVING MODE', 582, 82, 18, muted);
        label(cv, 'CURRENT THEME', 888, 82, 18, muted);
        rows.forEach(([key, title], i) => {
            const id = this.read(key), y = 108 + i * 45, same = id === t.id;
            cv.roundRect(560, y, 1008, 42, 8, same ? '#113351' : '#131e2d');
            label(cv, title, 582, y + 28, 20, white);
            label(cv, name(id), 888, y + 28, 20, same ? blue : id === 'factory' ? muted : white);
            button(cv, 1212, y + 2, 163, 38, same ? 'Applied' : 'Apply', 'apply:' + key, () => this.assign(key, t.id), !same);
            button(cv, 1386, y + 2, 172, 38, 'Disable', 'off:' + key, () => this.assign(key, 'factory'));
        });
    }
}
module.exports = { Gallery, cell, themes, rows };
