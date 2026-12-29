const { Engine } = require('./mt_engine');
const { Page } = require('./mt_page');

/** The car's signals, or the emulator's feed when MTRACK_EMU_FEED is set (never on a car). */
let emuFeed = null;
function signalSource(bg) {
    if (process.env.MTRACK_EMU_FEED) return (emuFeed = emuFeed || require('./mt_emufeed').create(process.env.MTRACK_EMU_FEED, bg.log));
    return bg.signals;
}

function startEngine(bg) {
    try {
        const eng = new Engine({ log: bg.log, settings: bg.settings, signals: signalSource(bg), dataDir: bg.dataDir });
        if (emuFeed) eng.probeTargets = emuFeed.targets;
        eng.start();
        if (emuFeed) emuFeed.attach({ engine: eng, settings: bg.settings });
        process.on('exit', (code) => { try { eng.stop(!!code); } catch (e) { /* exiting anyway */ } });
        return eng;
    } catch (e) {
        bg.log.error('M Track failed to start: ' + (e && e.stack || e));
        return null;
    }
}

module.exports = {
    background(bg) {
        if (bg.settings.get('autoStart') === false) { bg.log.info('Start with the car is off: waiting to be opened'); return null; }
        return startEngine(bg);
    },
    start(ctx) {
        ctx.ui.onClick('BTN_SHOW', () => { ctx.settings.set('enabled', true); if (eng) eng.resume(); });
        ctx.ui.onClick('BTN_HIDE', () => { ctx.settings.set('enabled', false); });
        ctx.ui.onClick('BTN_MODE', () => { if (eng && eng.pages) eng.pages.next(); });
        const wait = !ctx.background && ctx.settings.get('autoStart') === false;
        let eng = ctx.background || (wait ? null : startEngine(ctx));
        try {
            const page = new Page(ctx, eng);
            page.start();
            ctx.ui.onClick('BTN_LOG', () => page.goTab('diag'));
            const ready = () => { if (emuFeed && eng) emuFeed.attach({ engine: eng, settings: ctx.settings, page }); };
            ready();
            const opened = () => {
                if (eng || !ctx.ui.isVisible('MAIN')) return;
                ctx.log.info('opened: M Track starts');
                eng = startEngine(ctx);
                page.attach(eng);
                ready();
            };
            if (wait) { ctx.ui.onVisible(opened); opened(); }
        } catch (e) {
            ctx.log.error('M Track page failed: ' + (e && e.stack || e));
        }
    },
};
