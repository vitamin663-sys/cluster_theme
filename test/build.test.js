'use strict';
// The real kit build (kit/tools/build.py, as the Store runs it) in a TEMPORARY copy with a stub oap-sdk (never in the project tree),
// then the built app run inside the kit's stubbed head unit against the mock cluster-render: main.js, app.json, settings, Show / Hide.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { test, run } = require('./harness');
const H = require('./helpers');
const { MockCluster } = require('../bench/mock_cluster');
const { copyTree } = require('../tools/stage');

let tmp = null, stage = null;

test('the settings\' names (0.19.1) fit their row of the settings sheet, none cut (kit/runtime/sheet.js: 1520 px wide, the value on the right)', () => {
    const r = new (require('../kit/runtime/record').Recorder)(1600, 520), bad = [];
    H.APP.settings.forEach((s) => {
        const value = s.type === 'bool' ? '' : s.type === 'choice' ? s.options.map((o) => o[1]).sort((a, b) => r.textWidth(b, 26) - r.textWidth(a, 26))[0] : '8000 rpm';
        const room = 1520 - 28 - 68 - (s.type === 'bool' ? 100 : 34 + Math.min(560, r.textWidth(value, 26)));
        if (r.textWidth(s.label, 28) > room) bad.push(s.key + ': ' + Math.round(r.textWidth(s.label, 28)) + ' px in ' + Math.round(room));
    });
    assert.deepStrictEqual(bad, []);
});

test('the kit build (build.py) accepts app.json and produces the package, in a temp copy', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nsk-build-'));
    ['apps', 'shared', 'kit'].forEach((d) => copyTree(path.join(H.ROOT, d), path.join(tmp, d)));
    ['LICENSE', 'NOTICE'].forEach((f) => fs.copyFileSync(path.join(H.ROOT, f), path.join(tmp, f)));
    fs.mkdirSync(path.join(tmp, 'oap-sdk'));
    fs.writeFileSync(path.join(tmp, 'oap-sdk', 'index.js'), "'use strict';\n// stands in for BMW's oap-sdk in this TEMPORARY copy only. Never ship.\nthrow new Error('BENCH_STUB oap-sdk');\n");
    fs.writeFileSync(path.join(tmp, 'oap-sdk', 'package.json'), '{"name":"oap-sdk","version":"0.0.0-bench-stub","main":"index.js"}\n');
    const out = cp.execFileSync(H.PYTHON, ['-I', path.join(tmp, 'kit/tools/build.py'), 'cluster_theme'], { cwd: tmp, encoding: 'utf8' });
    const v = H.APP.version;
    assert.ok(out.indexOf('cluster_theme ' + v + ':') >= 0, out);
    stage = path.join(tmp, 'dist', 'cluster_theme');
    ['cluster_theme@' + v + '.mgu', 'cluster_theme@' + v + '.tgz'].forEach((f) => assert.ok(fs.existsSync(path.join(tmp, 'dist', f)), f));
    const js = fs.readdirSync(path.join(stage, 'source/javascript')).sort();
    ['NOTICE', 'nsk_atlas.js', 'nsk_textfont.js', 'nsk_textfont_m.js', 'nsk_engine.js', 'nsk_model.js', 'nsk_shaders.js', 'nsk_signals.js', 'app.js', 'cluster_render_client.js', 'kit', 'vehicle_state.js'].forEach((f) => assert.ok(js.indexOf(f) >= 0, 'missing ' + f));
    assert.ok(js.indexOf('visible.js') < 0, 'preview-only files do not ship');
});

test('built manifest only permits read attributes and guidance', () => {
    const m = JSON.parse(fs.readFileSync(path.join(stage, 'source/manifest.json'), 'utf8'));
    const mine = Object.keys(H.APP.signals);
    const oil = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
    assert.deepStrictEqual(Object.keys(m.proxies).filter(i=>/tasu/i.test(i)),[oil]);
    assert.deepStrictEqual(m.proxies[oil], {instances:'SystemFunctionsInternalTasuInst1',
        methods:['sendTasuRequest'], broadcasts:['sendTasuResponse']});
    assert.ok(!fs.existsSync(path.join(stage,'source/javascript/kit/intake.js')));
    const Q = 'de.bmw.infotainment.navigation.guiding.GuidanceEventList';
    mine.forEach((i) => {
        const p = m.proxies[i];
        assert.ok(p && typeof p === 'object', i);
        if (i === oil) return;
        if (i === Q) {      // the one question the owner allowed (Dec 8 2026): no attribute, no broadcast, the one method
            assert.deepStrictEqual(p, { instances: 'Main_Instance', methods: ['queryContent'] });
            return;
        }
        assert.deepStrictEqual(Object.keys(p).sort(), ['attributes', 'instances'], i + ' has more than attributes');
        if (H.APP.signals[i]._instances) assert.deepStrictEqual([].concat(p.instances), [H.APP.signals[i]._instances], i + ': its named instance');
        Object.keys(p.attributes).forEach((a) => assert.ok(['r', 's', 'rs'].indexOf(p.attributes[a]) >= 0, i + '.' + a + ' = ' + p.attributes[a]));
    });
    const pkg = JSON.parse(fs.readFileSync(path.join(stage, 'source/package.json'), 'utf8'));
    assert.strictEqual(pkg.mguAppStartType, 'autostart');
    assert.ok(/^vitamin663-sys$/.test(pkg.author));
});

test('the built app runs in the stub head unit: starts OFF and draws nothing; Show draws; Hide gives it all back', async () => {
    const mock = new MockCluster({ path: H.sockPath() });
    await mock.start();
    process.env.NSK_BENCH = '1';              // the bench's socket override only counts together with this
    process.env.NSK_BENCH_SOCKET = mock.path;
    const { headUnit } = require(path.join(H.ROOT, 'kit/tools/hu-stub.js'));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nsk-data-'));
    const log = H.makeLog();
    let lastFrame = null;           // the app page's newest frame (a kit canvas, 1600 x 520)
    const hu = headUnit(stage, { live: true, dataDir, log, image: (name, cv) => { lastFrame = cv; return Promise.resolve(); } });
    hu.start();
    await H.waitFor(() => hu.ctx.background, 4000, 'the background engine');
    const eng = hu.ctx.background;
    assert.strictEqual(eng.state, 'off', 'OFF after start');
    await H.sleep(200);
    assert.strictEqual(mock.ops.length, 0, 'nothing reaches cluster-render before Show');
    // the car: drive-ready, parked
    const sig = hu.feed;
    function checkSingleReceiver() {
        const watches = [];
        for (const iface of Object.keys(hu.subs)) {
            for (const sub of hu.subs[iface]) {
                Object.keys(sub.h).forEach(field=>watches.push(iface+'.'+field));
            }
        }
        for (const field of ['statusEngineSpeed2','statusEngineTemperature','statusCarSpeed2',
            'statusGearboxDrive','statusFESVehicleDynamicSwitchHMI','statusActualValueTorque2',
            'statusRangeTankStatus','ExteriorTemperature']) {
            assert.strictEqual(watches.filter(key=>key.endsWith('.'+field)).length,1,field+' has only one live watch');
        }
    }
    const I = { CDS: 'de.bmw.infotainment.vehicle.CDS', V2: 'de.bmw.infotainment.vehicle.Vehicle2', VI: 'de.bmw.infrastructure.VehicleInformation', VC: 'de.bmw.infrastructure.VehicleCondition' };
    await H.waitFor(() => (hu.subs[I.VC] || []).length, 3000, 'subscriptions');
    sig(I.VC, 'VehicleCondition', { statusConditionVehicle: 'FAHREN' });
    sig(I.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: 0 });
    sig(I.CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 0 });
    sig(I.VI, 'statusGearboxDrive', { statusActualGearDrive: 'N_OR_P', statusActualStageDrive: 'P' });
    assert.strictEqual(eng.targetLook, 'factory');
    hu.settings.set('modeFallback', 'M');
    hu.settings.set('modeComfort', 'ID8M');
    hu.settings.set('modeEcoPro', 'ID8');
    hu.settings.set('modeEcoInd', 'ID8M');
    hu.settings.set('modeSport', 'mtrack');
    hu.settings.set('modeSportPlus', 'mtrack');
    hu.settings.set('modeSportInd', 'mtrack');
    hu.ui.comp('BTN_SHOW').emit('action', {});
    await H.waitFor(() => eng.state === 'on', 4000, 'Show');
    assert.ok(eng.powerOn());
    // the effect layers with the info block's plates, the text layers (the mock's hello has text 1: the info block, the scales' numerals, M's readings) and their two fonts
    const SM = require(path.join(stage, 'source/javascript/nsk_model.js'));
    const NE = require(path.join(stage, 'source/javascript/nsk_engine.js'));
    const want = NE.LAYERS.filter((l) => !l.noText).length + 1 + SM.INFO_SLOTS.length + SM.SCALE_KEYS.length + SM.M_KEYS.length + SM.X_KEYS.length + SM.A_KEYS.length + SM.WR_KEYS.length;      // 0.9.0: the assistants, the seven wr (each look's own); 0.24.0: the words of BMW's message
    await H.waitFor(() => mock.liveLayers().length === want, 2000, want + ' layers at the service');
    assert.strictEqual(mock.fonts.size, 2, 'the info block\'s font and the M font');
    hu.feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature', {temperatureEngineDrive:139, temperatureEngineOilDrive:143});
    [125].forEach(valueTemperatureTransmissionOil => hu.feed('de.bmw.infrastructure.analytics.BasicDataSet', 'basicDataSet', {valueTemperatureTransmissionOil}));
    assert.strictEqual(eng._input().gearboxOil,77,'parked display uses the first valid sample');
    assert.strictEqual(eng._input().gearbox,null,'warm-up still waits for a changing sample');
    [126].forEach(valueTemperatureTransmissionOil => hu.feed('de.bmw.infrastructure.analytics.BasicDataSet', 'basicDataSet', {valueTemperatureTransmissionOil}));
    const cds2 = 'de.bmw.infotainment.vehicle.CDS2';
    hu.feed(cds2,'statusLateralAccelerationMassCenter',{lateralAccelerationCentreOfGravity:37403});
    hu.feed(cds2,'statusLongitudinalAccelerationMassCenter',{longitudinalAccelerationCentreOfGravity:27597});
    const meter=eng._input().gMeter;
    assert.ok(Math.abs(meter.x+1)<0.001 && Math.abs(meter.y-1)<0.001 && meter.scale===1.5);
    hu.feed(cds2,'statusPushButtonMSA2',{statusFunctionMSA:'MSA_AKTIVIERT'});
    assert.strictEqual(eng._input().msa.enabled,true);
    hu.feed(cds2,'statusPushButtonMSA2',{statusFunctionMSA:0});
    assert.strictEqual(eng._input().msa.enabled,false);
    const light = 'de.bmw.body.Light';
    const checkLamps = (left,right,hazard) => assert.deepStrictEqual(eng._input().turnSignals, {left,right,hazard});
    hu.feed(light,'StatusFunctionsIndicators',{activeFunctionIndicateDirection:7});
    hu.feed(light,'Indicators',{statusIndicateDirection:'BLINKER_LINKS_EIN'});
    checkLamps(true,false,false);
    hu.feed(light,'Indicators',{statusIndicateDirection:0});
    checkLamps(false,false,false);
    hu.feed(light,'StatusFunctionsIndicators2',{activeFunctionIndicateDirection:'WARNBLINKEN_MANUELL'});
    hu.feed(light,'Indicators',{statusIndicateDirection:3});
    checkLamps(true,true,true);
    hu.feed(light,'StatusFunctionsIndicators2',{activeFunctionIndicateDirection:'BLINKEN_AUS'});
    checkLamps(false,false,false);
    hu.feed(light,'StatusFunctionsIndicators2',{activeFunctionIndicateDirection:'TIPPBLINKEN_RECHTS'});
    hu.feed('de.bmw.infotainment.vehicle.CDS2','statusIndicate',{statusIndicateDirection:2});
    checkLamps(false,true,false);
    hu.feed(light,'StatusFunctionsIndicators',0);
    const rows = require(path.join(stage, 'source/javascript/temperatures.js')).temperatureRows(eng._input());
    assert.deepStrictEqual(rows.map(r => r.value), [95,91,78]);
    assert.ok(rows.every(r => r.min === 0));
    const PK = require(path.join(stage, 'source/javascript/gallery.js'));
    await H.waitFor(() => lastFrame && lastFrame.w === 1600 && PK.themes.slice(0, 8).every((t, i) => {
        const c = PK.cell(i);
        for (let y = 15; y < 140; y += 3) for (let x = 14; x < 355; x += 3)
            if (lastFrame.d[((c.y + y) * 1600 + c.x + x) * 4] > 150) return true;
        return false;
    }), 3000, 'eight theme previews');
    // Log (0.6.0): a snapshot line first, then the log a screen per press (0.9.8: as QR codes, two a screen; 0.9.9: the key lines first),
    // back to the status after the last; the page draws them (the loop runs 4 times a second); nothing reaches cluster-render
    const ops0 = mock.ops.length;
    hu.ui.comp('BTN_LOG').emit('action', {});
    await H.waitFor(() => log.has(/log opened, version \d+\.\d+\.\d+: health: on, mode /), 2000, 'the snapshot in the log, with the version');
    await H.waitFor(() => log.has(/log as QR: export [0-9A-Z]+, \d+ codes, \d+ lines/), 2000, 'the export');
    const LQ = require(path.join(stage, 'source/javascript/nsk_logqr.js'));
    const at = (x, y) => lastFrame.d[(y * 1600 + x) * 4];
    const x0 = LQ.QR_X, y0 = LQ.QR_Y, side = LQ.QR_SIDE;
    const bright = (x1, x2, y1, y2) => { for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) if (at(x, y) > 150) return true; return false; };
    // the first screen: the key lines (text in the title row and the first key line's row, no code on the right)
    await H.waitFor(() => lastFrame && lastFrame.w === 1600 && bright(40, 400, 50, 80) && bright(28, 600, 125, 150) && at(x0 + 4, 260) < 40, 3000, 'the key lines on the page');
    // the next press: two white code squares on the right (their top left finder patterns dark), inside the part the car shows
    hu.ui.comp('BTN_LOG').emit('action', {});
    await H.waitFor(() => lastFrame && at(x0 + 4, 260) === 255, 3000, 'a QR screen on the page');
    [x0, x0 + side].forEach((ox) => { assert.strictEqual(at(ox + 4, 260), 255, 'the quiet zone'); assert.strictEqual(at(ox + 16 + 2, y0 + 16 + 2), 0, 'a finder pattern'); });
    assert.ok(y0 >= 38 && x0 + 2 * side <= 1588, 'inside the part shown');
    assert.ok(at(x0 - 30, 300) < 40, 'the left column is the page\'s dark');
    for (let i = 0; i < 20; i++) { hu.ui.comp('BTN_LOG').emit('action', {}); await H.sleep(5); }
    assert.ok(mock.ops.slice(ops0).every((o) => o.op !== 'layer' && o.op !== 'drop'), 'reading the log draws nothing on the cluster');
    hu.ui.comp('BTN_HIDE').emit('action', {});
    await H.waitFor(() => eng.state === 'off' && mock.liveLayers().length === 0 && mock.conns.length === 0, 2000, 'Hide');
    assert.strictEqual(eng.powerOn(), false);
    assert.strictEqual(hu.settings.get('appOff'), true);
    hu.settings.set('autoShow', true);
    eng.auto.held = false; // a new drive-ready cycle
    eng.auto.readyAt = eng.now() - 5000;
    eng._autoTick();
    assert.strictEqual(eng.state, 'off');
    assert.strictEqual(eng.auto.readyAt, 0);
    assert.strictEqual(eng.powerOn(), false);
    hu.settings.set('autoShow', false);
    // the mode button cycles auto -> M -> ID8 -> ID8 M -> Curve -> Amber -> Horizon -> Poker -> auto (0.9.13: shared/nsk_picker.js CYCLE; 0.9.0: seven looks; Dec 5 2026: six,
    // COMFORT gone; Dec 6 2026: five, FIVE DIAL gone; Dec 7 2026: four, SPORT gone; 0.10.0: five, CURVE; 0.11.0: six, LENS; 0.12.0: seven, AMBER; 0.15.0: eight, HORIZON; 0.16.0: nine, POKER; 0.19.2: eight, LENS gone; 0.19.3: seven, WHITE RING gone)
    const seen = [];
    for (let i = 0; i < 8; i++) {
        hu.ui.comp('BTN_MODE').emit('action', {});
        await H.sleep(30);
        seen.push(hu.settings.get('modeSource') === 'manual' ? hu.settings.get('manualMode') : 'AUTO');
    }
    assert.deepStrictEqual(seen, ['M', 'ID8', 'ID8M', 'CURVE', 'AMBER', 'HORIZON', 'POKER', 'AUTO']);     // 0.10.0: CURVE last; 0.12.0: AMBER after it; 0.15.0: HORIZON; 0.16.0: POKER
    assert.ok(!log.has(/^E /), 'no error logged: ' + log.lines.filter((l) => /^E /.test(l)).join(' | '));
    checkSingleReceiver();
    assert.ok(eng.sig.vehicle === eng.vehicle);
    const raw = eng.vehicle.tele;
    assert.strictEqual(typeof eng.vehicle.start, 'undefined', 'no second signal lifecycle');
    assert.ok(!require.cache[path.join(stage,'source/javascript/mt_fonts.js')], 'no M Track font atlas in a classic scene');
    assert.strictEqual(raw.get('rpm'), eng.sig.read().rpm);
    assert.strictEqual(raw.get('speed'), eng.sig.read().speed);
    const drive = 'de.bmw.infotainment.drivingexcitement.FES';
    const torque = nm => sig(drive,'statusActualValueTorque2',{actualValueTorqueCrankshaft:(nm+1023.5)*2});
    const boost = bar => sig(drive,'statusSwitchDriveDynamicSport2',{displayBoostPressure:bar*100});
    // Exercise actual FES notifications through the built app and the mock socket.
    const mode = m => sig('de.bmw.infotainment.drivingexcitement.FES', 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: m });
    const feed = () => {
        sig(I.V2, 'statusCarSpeed2', { speedVehicleCentreOfGravity: 0 });
        sig(I.CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 3200 });
    };
    const keep = setInterval(feed, 80);
    try {
        mode(4);
        assert.strictEqual(eng.targetLook, 'ID8M');
        assert.strictEqual(eng.state, 'off');
        feed();
        eng.setPower(true);
        assert.strictEqual(hu.settings.get('appOff'), false);
        await H.waitFor(() => eng.state === 'on', 3000, 'comfort');
        const socket = eng.cr;
        const notice = n => sig(I.V2, 'statusDisplayedCCMessage', { statusNumberCheckControlMessageDisplay: n });
        assert.strictEqual(hu.settings.get('notificationMode'), 'full');
        notice(926);
        await H.waitFor(() => eng.ccAside, 2000, 'native full screen');
        hu.settings.set('notificationMode', 'overlay');
        await H.waitFor(() => eng.nativeBar && !eng.ccAside && eng.refs.some(r => (mock.layers.get(r).uniforms.u_t || [])[0] === 1), 2000, 'native overlay');
        eng.cc.tones.set(926, 'red');
        await H.waitFor(() => eng.ccAside && !eng.nativeBar, 2000, 'red priority');
        notice(0);
        await H.waitFor(() => !eng.ccAside && !eng.nativeBar, 2000, 'notice gone');
        sig('de.bmw.infotainment.checkcontrol.CheckControlMaster', 'basicList', []);
        await H.sleep(1800);
        let start = Date.now();
        mode(7);
        assert.strictEqual(eng.model.mode, 'ID8');
        assert.strictEqual(eng.model.morphT, 1);
        assert.ok(eng.cr === socket, eng.reason + log.lines.slice(-5).join('|'));
        console.log('Comfort to Eco model update ms', Date.now() - start);
        mode(9);
        assert.strictEqual(eng.targetLook, 'ID8M');
        mode(7);
        assert.strictEqual(eng.targetLook, 'ID8');
        mode('ECO_PRO_INDIVIDUAL');
        assert.strictEqual(eng.targetLook, 'ID8M');
        mode(7);
        mode(255);
        assert.strictEqual(eng.targetLook, 'ID8');
        const background = eng.refs[eng.layers.findIndex(l => l.name === 'bg')];
        const swapStart = mock.ops.length;
        start = Date.now();
        mode(1);
        assert.ok(!eng.cr, 'old socket handed off');
        assert.ok(eng.track.panelActive);
        checkSingleReceiver();
        assert.strictEqual(eng.track.tele,raw);
        assert.strictEqual(eng.track.timer,undefined,'no separate M Track timer');
        feed();
        assert.strictEqual(eng.track.tele.get('rpm'),800);
        const count = raw.count.rpm;
        sig(I.CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 12000 });
        assert.strictEqual(raw.count.rpm, count + 1);
        assert.strictEqual(eng.sig.read().rpm, 3000);
        assert.strictEqual(raw.get('rpm'), 3000);
        torque(380);
        boost(1.2);
        assert.strictEqual(raw.get('torque'),380);
        const high=eng.vehicle.snapshot(eng.now()).peaks;
        assert.ok(high[0]>160 && high[1]>=380 && high[2]>=1.19);
        feed();
        const out = eng.track.out;
        assert.strictEqual(out.cr, socket, 'Neskuchno hands its live connection to M Track');
        assert.ok(eng.track.decision.show, 'first M Track frame submitted before returning');
        await H.waitFor(() => !mock.liveLayers().includes(background) && mock.liveLayers().length === 63,
            3000, 'only M Track layers remain');
        const swap = mock.ops.slice(swapStart);
        const visible = swap.findIndex(m => m.op === 'set' && m.visible && m.ref !== background);
        assert.ok(visible >= 0 && visible < swap.findIndex(m => m.op === 'drop' && m.ref === background),
            'M Track becomes visible before the old background is released');
        mode(2);
        assert.strictEqual(eng.track.out, out);
        for (let n = 0; n < 300 && !eng.track.decision.show && eng.owner === 'mtrack'; n++) await H.sleep(10);
        console.log('Eco to M Track Show request ms', Date.now() - start);
        assert.ok(eng.track.decision.show, JSON.stringify(eng.track.decision) + log.lines.filter(x => /cluster-render:|FAIL-SAFE/.test(x)).slice(0, 10).join(' | '));
        notice(925);
        await H.waitFor(() => eng.track.nativeBar && eng.track.out.bg && eng.track.out.bg.u_msg[0] === 6, 3000, 'M Track native overlay');
        notice(0);
        await H.waitFor(() => !eng.track.nativeBar && eng.track.out.bg.u_msg[0] !== 6, 3000, 'M Track restore');
        hu.settings.set('bcPage_range', false);
        hu.settings.set('mtWidgets', { order: ['performance', 'range', 'temps', 'trip'], start: 'performance', remember: true });
        assert.strictEqual(eng.track.pages.current(), 'performance');
        eng.track.simulateBc();
        assert.strictEqual(eng.track.pages.current(), 'temps');
        assert.strictEqual(hu.settings.get('mtWidgets').last, 'temps');
        async function leaveTrack(idv) {
            const current = eng.track.out, client = current.cr, bg = current.refs.bgC;
            const offset = mock.ops.length;
            mode(4);
            assert.ok(eng.cr === client, 'same socket to ' + (idv ? 'Chicane' : 'Neskuchno') + ': ' + eng.reason);
            assert.strictEqual(eng.track.out, null);
            const next = eng.refs[0];
            await H.waitFor(() => !mock.liveLayers().includes(bg) && mock.liveLayers().length === (idv ? 1 : want),
                4000, 'old M Track layers released');
            const ops = mock.ops.slice(offset);
            const shown = ops.findIndex(m => m.op === 'uniform' && m.ref === next && m.name === 'u_a' && Number(m.v) === 1);
            assert.ok(shown >= 0 && shown < ops.findIndex(m => m.op === 'drop' && m.ref === bg),
                'new scene opacity submitted before old background release');
        }
        start = Date.now();
        await leaveTrack(false);
        await H.waitFor(() => eng.state === 'on', 3000, 'return to Comfort');
        console.log('M Track to Comfort scene submission ms', Date.now() - start);
        assert.strictEqual(eng.model.startup.on, false);
        mode(1);
        await H.waitFor(() => eng.owner === 'mtrack' && eng.track.decision.show, 3200, 'rapid return to M Track');
        assert.strictEqual(eng.track.pages.current(), 'temps');
        hu.settings.set('mtWidgets', { start: 'trip', remember: false });
        eng.track.simulateBc();
        assert.strictEqual(eng.track.pages.current(), 'dist');
        mode(4); mode(1);
        await H.waitFor(() => eng.owner === 'mtrack' && eng.track.panelActive, 3200, 'BC page reset on entry');
        assert.strictEqual(eng.track.pages.current(), 'trip');
        mode(4);
        hu.settings.set('modeComfort', 'g12-chicane');
        await H.waitFor(() => eng.idv && eng.state === 'on' && String(mock.liveLayers()) === String(eng.idv.ref), 4000, 'Chicane on cluster');
        assert.strictEqual(eng.owner, 'g12-chicane');
        notice(927);
        await H.waitFor(() => (mock.layers.get(eng.idv.ref).uniforms.u_light || [])[2] === 1, 2000, 'Chicane native overlay');
        notice(0);
        await H.waitFor(() => mock.layers.get(eng.idv.ref).uniforms.u_light[2] === 0, 2000, 'Chicane restored');
        await H.waitFor(() => mock.layers.get(eng.idv.ref).uniforms.u_light, 2000, 'Chicane uniforms');
        assert.strictEqual(eng.idv.page, 'trip');
        eng._bcPress(90, 'test');
        assert.strictEqual(eng.idv.page, 'cons');
        hu.settings.set('bcWidgets', { 'g12-chicane': { start: 'tyres', remember: false, off: ['temps', 'media'] } });
        assert.strictEqual(eng.idv.page, 'tyres');
        eng._bcPress(90, 'test');
        assert.strictEqual(eng.idv.page, 'map');
        const source = mock.mapSource();
        const frames = setInterval(() => source.frame(), 80);
        try {
            await H.waitFor(() => eng.map.open() && mock.layers.get(eng.idv.ref).uniforms.u_map[2] > 0, 4000, 'Chicane map');
            eng._bcPress(90, 'test');
            await H.waitFor(() => !mock.hosted && !mock.layers.get(eng.idv.ref).uniforms.u_map[2], 2000, 'Chicane unhost');
        } finally { clearInterval(frames); }
        assert.strictEqual(eng.idv.page, 'trip');
        hu.settings.set('modeComfort','id8-m');
        await H.waitFor(()=>eng.owner==='id8-m' && eng.idv && eng.state==='on' && String(mock.liveLayers())===String(eng.idv.ref),4000,'ID8 M on panel');
        assert.strictEqual(eng.idv.page,'default');
        checkSingleReceiver();
        sig(I.CDS,'statusEngineTemperature',{temperatureEngineDrive:138,temperatureEngineOilDrive:152});
        sig(I.VI,'statusGearboxDrive',{statusActualGearDrive:'G4',statusActualStageDrive:'D'});
        sig('de.bmw.infotainment.KombiIF','statusRangeTankStatus',{mileageKilometre:123456,fluidLevelFuelTank:25,range:180});
        sig('de.bmw.infrastructure.EnvironmentalInformation','ExteriorTemperature',{temperatureExterior:118});
        feed();
        torque(110);
        boost(0.3);
        const feedAverage = (value, unit) => sig('de.bmw.infotainment.KombiIF','statusBordcomputerAverage',
            {consumptionAverage1BC1:value, statusUnitOfMeasurementConsumptionBC:unit});
        hu.settings.set('consumptionUnit','kmL');
        feedAverage(80,1);
        const id8=eng._idvInput();
        assert.strictEqual(id8.trackData.consumption,8);
        assert.strictEqual(id8.driveTrip.average,12.5,'BC1 before a complete session fuel sample');
        assert.strictEqual(id8.driveTrip.unit,'km/L');
        assert.strictEqual(id8.driveTrip.fill,12.5/30);
        assert.strictEqual(id8.gearboxOil,78);
        assert.strictEqual(id8.trackData.gearboxOil,id8.gearboxOil,'single temperature across both receivers');
        assert.deepStrictEqual(require(path.join(stage,'source/javascript/temperatures.js')).temperatureRows(id8).map(r=>r.value),[104,90,78]);
        hu.settings.set('consumptionUnit','l100km');
        feedAverage(125,4);
        const metric=eng._idvInput();
        assert.strictEqual(metric.driveTrip.average,metric.trackData.consumption);
        assert.strictEqual(metric.driveTrip.average,8);
        assert.strictEqual(metric.driveTrip.unit,'L/100 km');
        feedAverage(4095,1);
        await H.waitFor(()=>eng._idvInput().driveTrip.average===null,1800,'drop invalid BC1 instead of showing another trip');
        feedAverage(80,1);
        const live=eng._idvInput();
        assert.strictEqual(live.oil,104);
        assert.strictEqual(live.trackData.oil,104);
        assert.strictEqual(live.trackData.coolant,90);
        assert.strictEqual(live.trackData.rpm,800);
        assert.strictEqual(live.gear,4);
        assert.strictEqual(live.odoKm,123456);
        assert.strictEqual(live.outside,19);
        assert.ok(Array.isArray(live.setupValues.rows));
        assert.strictEqual(live.trackData.peaks.length,3);
        assert.strictEqual(live.trackData.torque,110);
        assert.ok(live.trackData.peaks[0]>=high[0] && live.trackData.peaks[1]>=high[1] && live.trackData.peaks[2]>=high[2]);
        assert.strictEqual(eng.track.out,null);
        assert.strictEqual(eng.track.panelActive,false);
        eng._bcPress(90,'test');
        assert.strictEqual(eng.idv.page,'tyres');
        hu.settings.set('bcWidgets',{'id8-m':{start:'assisted',remember:false,off:['media','map']}});
        await H.waitFor(()=>eng.idv && eng.idv.page==='assisted',2200,'ID8 M automatic profile refresh');
        eng._bcPress(90,'test');
        assert.strictEqual(eng.idv.page,'gmeter');
        hu.settings.set('modeComfort','g12-chicane');
        await H.waitFor(()=>eng.owner==='g12-chicane' && eng.idv && eng.state==='on' && String(mock.liveLayers())===String(eng.idv.ref),4000,'back to Chicane');
        checkSingleReceiver();
        const chicane=eng._idvInput();
        assert.strictEqual(chicane.odoKm,123456);
        assert.strictEqual(chicane.outside,19);
        sig(I.CDS,'statusEngineSpeed2',{actualValueRPMEngineCrankshaft:65535});
        assert.strictEqual(raw.get('rpm'),null,'invalid RPM must reach both consumers');
        feed();
        assert.strictEqual(raw.get('rpm'),800);
        assert.strictEqual(eng.sig.read().rpm,800);
        hu.settings.set('brightness', 80);
        await H.waitFor(() => mock.layers.get(eng.idv.ref).uniforms.u_light[0] === 0.8, 2000, 'Chicane brightness');
        await H.sleep(1550);
        const previous = eng.idv;
        mode(1);
        assert.ok(eng.track.out && eng.track.out.cr === previous.cr, eng.reason);
        assert.ok(eng.track.decision.show, JSON.stringify(eng.track.decision));
        await H.waitFor(() => !mock.liveLayers().includes(previous.ref) && mock.liveLayers().length > 1, 3000, 'IDV7 panel handed to M Track');
        const assistRow = 'slot 0x111 status 2: 0x1000360 class 0 map 1';
        mock.slotTable = assistRow;
        await H.waitFor(() => eng.track.decision.reason === 'assist', 2500, 'ACC full screen');
        hu.settings.set('assistView', false);
        await H.waitFor(() => eng.track.decision.show, 3000, 'ACC keep custom');
        await leaveTrack(true);
        await H.waitFor(() => eng.state === 'on' && eng.idv, 4000, 'Chicane return');
        eng._onStatus(eng.cr, assistRow);
        assert.ok(!eng._givingWay());
        hu.settings.set('assistView', true);
        eng._onStatus(eng.cr, assistRow);
        assert.ok(eng._givingWay());
        mock.slotTable = '';
        hu.settings.set('modeComfort', 'factory');
        assert.strictEqual(eng.owner, 'factory');
        assert.strictEqual(eng.cr, null);
        mode(1); mode(7); mode(1); eng.hide(); mode(4);
        await H.sleep(100);
        assert.strictEqual(eng.state, 'off');
        assert.strictEqual(eng.track.out, null);
        assert.strictEqual(eng.cr, null);
    } finally { clearInterval(keep); }
    eng.stop();
    await mock.stop();
    delete process.env.NSK_BENCH; delete process.env.NSK_BENCH_SOCKET;
}, 45000);

test('the description the store shows names every look there is and none that went (0.19.2 left LENS in it at first)', () => {
    const d = H.APP.description;
    const opts = H.APP.settings.filter((x) => x.key === 'manualMode')[0].options;
    opts.forEach((o) => { const name = o[1].replace(/ \(.*/, ''); assert.ok(d.toLowerCase().indexOf(name.toLowerCase()) >= 0, o[0] + ' is not in the description'); });
    ['LENS', 'White Ring', 'COMFORT look', 'MOTORSPORT', 'EFFICIENCY', 'Five Dial'].forEach((w) => assert.ok(!new RegExp('\\b' + w + '\\b', 'i').test(d), w + ' went, the description still names it'));
    const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
    const m = /and (\w+) more by hand/.exec(d);
    assert.ok(m, 'the description counts the looks chosen by hand');
    assert.strictEqual(m[1], words[opts.length - 2], 'M and ID8 SPORT by themselves, the others by hand');
});

test('a restart is OFF again whatever happened before (nothing about Show is stored; 0.17.0: only the user\'s setting autoShow, off by default, and its guard\'s mark, which can only turn it off)', () => {
    const auto = H.APP.settings.filter((x) => x.key === 'autoShow')[0];
    assert.ok(auto && auto.type === 'bool' && auto.default === false, 'the automatic Show is the user\'s choice, off by default');
    assert.ok(!H.APP.settings.some((x) => x.key === 'autoShowAt'), 'its guard\'s mark is no setting of the settings screen');
    const dataDir = fs.readdirSync(os.tmpdir()).filter((n) => /^nsk-data-/.test(n)).map((n) => path.join(os.tmpdir(), n));
    dataDir.forEach((d) => {
        const f = path.join(d, 'settings.json');
        if (!fs.existsSync(f)) return;
        const s = JSON.parse(fs.readFileSync(f, 'utf8'));
        Object.keys(s).forEach((k) => assert.ok(!/^(show|shown|visible|on|state)$/i.test(k), 'a stored key that could restore Show: ' + k));
    });
});

test('Cluster Theme units preserve the source and handle both MPG standards', () => {
    const display = require('../shared/cluster_units').display;
    const settings = { get: k => k === 'pressureUnit' ? 'psi' : 'kmL' };
    const src = { tyres: { FL: 250, FR: null }, pUnit: 'kPa', cons: 8, consUnit: 'l/100km' };
    const view = display(src, settings);
    assert.strictEqual(view.cons, 12.5);
    assert.strictEqual(view.pUnit, 'psi');
    assert.strictEqual(Math.round(view.tyres.FL), 36);
    assert.strictEqual(view.tyres.FR, null);
    assert.strictEqual(src.tyres.FL, 250);
    assert.strictEqual(src.cons, 8);
    for (const gal of ['uk', 'us']) {
        const mpg = { consUnit: 'mpg', consGal: gal, cons: gal === 'uk' ? 28.2480936 : 23.5214583 };
        assert.strictEqual(Math.round(display(mpg, settings).cons), 10);
    }
});

test('M Track Custom shares the controller and starts hidden with its own page', async () => {
    const { headUnit } = require(path.join(H.ROOT, 'kit/tools/hu-stub.js'));
    const dataDir = fs.mkdtempSync(path.join(tmp, 'track-')), log = H.makeLog();
    let frame;
    const hu = headUnit(stage, { live: true, dataDir, log, sets: { clusterFamily: 'track', pressureUnit: 'psi' },
        image: (name, cv) => { frame = cv; return Promise.resolve(); } });
    delete require.cache[require.resolve(path.join(stage, 'source/javascript/app.js'))];
    hu.settings.set('clusterFamily', 'track');
    hu.settings.set('pressureUnit', 'psi');
    hu.start();
    await H.sleep(700);
    assert.ok(hu.ctx.background && hu.ctx.background.track.pages, log.lines.join(' | '));
    const eng = hu.ctx.background;
    try {
        const lib = n => require(path.join(stage, 'source/javascript', n));
        const page = new (lib('mt_page').Page)(hu.ctx, eng.track);
        const G = lib('mt_geom'), sheets = lib('mt_sheets'), V = lib('mt_view');
        const window = () => eng.track.previewModel().view.uniforms.bg.u_badgeWin;
        assert.deepStrictEqual(window(), [744, 64, 432, 70]);
        hu.settings.set('carBadge', false);
        assert.deepStrictEqual(window(), [0, 0, 0, 0]);
        hu.settings.set('carBadge', true);
        for (const max of [6000, 7000, 8000]) {
            const marks = [];
            for (const side of [-1, 1]) {
                const { rect, sheet } = sheets.bracketSheet(side, { max });
                sheet.data.forEach((alpha, i) => {
                    if (alpha) marks.push(G.toPanel(G.zoomOf('centre'), rect.x + i % rect.w, rect.y + Math.floor(i / rect.w)));
                });
            }
            const steps = key => H.APP.settings.find(s => s.key === key).steps;
            for (const y of steps('badgeWindowY')) for (const x of steps('badgeWindowX')) {
                const b = V.badgeRect(x, y, max);
                assert.ok(b.y === y && b.h === 70 && b.w <= 432 && b.w >= 392);
                assert.ok(marks.every(([px, py]) => py < y - 2 || py >= y + 72 || px < b.x - 2 || px >= b.x + b.w + 1));
            }
        }
        const { Recorder } = lib('kit/record');
        const common = new Recorder(1600, 520);
        page.goTab('common');
        page.draw(common, eng.track.status());
        const keys = common.targets.map(t => t.key);
        assert.ok(keys.includes('set:pressureUnit') && keys.includes('set:consumptionUnit'));
        for (const key of ['info','bcButton','engineProfile','coldLimit','coldWarmC']) {
            assert.ok(keys.some(name=>name==='set:'+key || name==='btn:'+key),key+' visible in common settings');
        }
        const litres = hu.settings.get('tankLitres');
        common.targets.find(t => t.key === 'btn:tankMore').run();
        assert.strictEqual(hu.settings.get('tankLitres'), litres + 1);
        for (const tab of ['look', 'rpm', 'shift', 'bc', 'diag']) {
            page.goTab(tab);
            const cv = new Recorder(1600, 520);
            page.draw(cv, eng.track.status());
            assert.ok(!cv.targets.some(t => keys.includes(t.key)), tab);
        }
        assert.strictEqual(eng.track.get('pressureUnit'), 'psi');
        assert.strictEqual(eng.targetLook, 'mtrack');
        assert.strictEqual(eng.track.panelActive, false);
        assert.strictEqual(eng.track.out, null);
        assert.ok(frame, log.lines.join(' | '));
        assert.ok(!log.has(/^E /), log.lines.join(' | '));
    } finally { eng.stop(false); }
});

test('ID8 M and ID8 M Track follow each other on one connection, never both pictures at once', async () => {
    const mock = new MockCluster({ path: H.sockPath() });
    await mock.start();
    process.env.NSK_BENCH = '1';
    process.env.NSK_BENCH_SOCKET = mock.path;
    const { headUnit } = require(path.join(H.ROOT, 'kit/tools/hu-stub.js'));
    const log = H.makeLog(), sets = { clusterFamily: 'auto', modeFallback: 'id8-m', modeComfort: 'id8-track', modeSport: 'id8-m' };
    const hu = headUnit(stage, { live: true, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'nsk-data-')), log, sets, image: () => Promise.resolve() });
    delete require.cache[require.resolve(path.join(stage, 'source/javascript/app.js'))];
    Object.keys(sets).forEach((k) => hu.settings.set(k, sets[k]));
    hu.start();
    await H.waitFor(() => hu.ctx.background, 4000, 'the background engine');
    const eng = hu.ctx.background, VC = 'de.bmw.infrastructure.VehicleCondition';
    await H.waitFor(() => (hu.subs[VC] || []).length, 3000, 'subscriptions');
    const feed = () => {
        hu.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: 0 });
        hu.feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 3200 });
    };
    const mode = (m) => hu.feed('de.bmw.infotainment.drivingexcitement.FES', 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: m });
    hu.feed(VC, 'VehicleCondition', { statusConditionVehicle: 'FAHREN' });
    feed();
    const keep = setInterval(feed, 80);
    let most = 0;
    const json = mock._json.bind(mock);
    mock._json = (conn, m) => {
        json(conn, m);
        let px = 0;
        mock.assets.forEach((a) => { px += a.opts.w * a.opts.h * 4 * 2; });
        most = Math.max(most, px);
    };
    try {
        mode(1);
        eng.setPower(true);
        await H.waitFor(() => eng.state === 'on' && eng.owner === 'id8-m', 4000, 'ID8 M');
        const client = eng.cr;
        const idle = () => H.waitFor(() => !eng.cr.blocked && mock.liveLayers().length === 1 && mock.assets.size === 1, 6000, 'the old scene gone');
        for (const m of [4, 1, 4, 1, 4]) {
            mode(m);
            await H.waitFor(() => eng.owner === (m === 1 ? 'id8-m' : 'id8-track'), 4000, 'the other look');
            await idle();
            assert.ok(eng.cr === client && mock.conns.length === 1, 'the same connection');
            await H.waitFor(() => !eng.swap && eng.idv.shade === 1, 3000, 'all of the new look');
        }
        // an open widget closes first, the other look opens at its default screen and then its own page
        eng.idv.page = 'tyres';
        await H.sleep(700);
        mode(1);
        const track = eng.idv;
        assert.ok(eng.owner === 'id8-track' && eng.swap.out && track.page === 'default', 'the widget closes first');
        const shades = new Set();
        const watch = setInterval(() => { if (eng.idv) shades.add(eng.idv.shade); }, 20);
        await H.waitFor(() => eng.owner === 'id8-m' && !eng.swap, 5000, 'ID8 M after the change');
        clearInterval(watch);
        assert.ok([...shades].some(v => v > 0 && v < 1), 'it goes dark and comes back in steps');
        // the choice taken back while the look closes
        mode(4);
        await H.sleep(60);
        mode(1);
        await H.sleep(900);
        assert.ok(eng.owner === 'id8-m' && !eng.swap && eng.idv.shade === 1, 'stays');
        mode(4);
        await H.waitFor(() => eng.owner === 'id8-track' && !eng.swap, 5000, 'Track');
        await idle();
        // every page of ID8 M Track is drawn and sent
        const seen = new Set();
        for (let n = 0; n < eng.idv.profile.enabled.length; n++) {
            eng.idv.page = eng.idv.profile.enabled[n];
            await H.sleep(650);
            seen.add(eng.idv.activePage);
        }
        assert.strictEqual(seen.size, eng.idv.profile.enabled.length, [...seen].join(','));
        assert.ok(most < 13 * 1024 * 1024, 'pixel memory ' + most);
        assert.ok(!log.has(/^E /), log.lines.join(' | '));
    } finally { clearInterval(keep); eng.stop(false); await mock.stop(); }
});

test('classic, ID8 M and Chicane follow each other on one connection, whatever the socket and the driver do', async () => {
    const mock = new MockCluster({ path: H.sockPath() });
    await mock.start();
    process.env.NSK_BENCH = '1';
    process.env.NSK_BENCH_SOCKET = mock.path;
    const { headUnit } = require(path.join(H.ROOT, 'kit/tools/hu-stub.js'));
    const log = H.makeLog(), sets = { clusterFamily: 'auto', modeFallback: 'ID8', modeComfort: 'ID8', modeSport: 'id8-m', modeEcoPro: 'g12-chicane' };
    const hu = headUnit(stage, { live: true, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'nsk-data-')), log, sets, image: () => Promise.resolve() });
    delete require.cache[require.resolve(path.join(stage, 'source/javascript/app.js'))];
    Object.keys(sets).forEach((k) => hu.settings.set(k, sets[k]));
    hu.start();
    await H.waitFor(() => hu.ctx.background, 4000, 'the background engine');
    const eng = hu.ctx.background, VC = 'de.bmw.infrastructure.VehicleCondition';
    await H.waitFor(() => (hu.subs[VC] || []).length, 3000, 'subscriptions');
    const feed = () => {
        hu.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: 0 });
        hu.feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 3200 });
    };
    const mode = (m) => hu.feed('de.bmw.infotainment.drivingexcitement.FES', 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: m });
    hu.feed(VC, 'VehicleCondition', { statusConditionVehicle: 'FAHREN' });
    feed();
    const keep = setInterval(feed, 80);
    // what the driver sees after every message: the count of opaque layers
    let bare = 0, most = 0;
    const json = mock._json.bind(mock);
    mock._json = (conn, m) => {
        json(conn, m);
        const up = mock.liveLayers().map((r) => mock.layers.get(r));
        if (!up.some((l) => l.opts.visible !== false && l.uniforms.u_a && l.uniforms.u_a[0] === 1)) bare++;
        let px = 0;
        mock.assets.forEach((a) => { px += a.opts.w * a.opts.h * (a.opts.format === 'r8' ? 1 : 4) * 2; });
        most = Math.max(most, px);
    };
    try {
        mode(4);
        eng.setPower(true);
        await H.waitFor(() => eng.state === 'on', 4000, 'classic');
        const full = eng.refs.length + eng.texts.length, client = eng.cr;
        const idle = () => H.waitFor(() => !eng.cr.blocked && mock.liveLayers().length === (eng.idv ? 1 : full) && mock.assets.size === (eng.idv ? 1 : 4), 4000, 'the old scene gone');
        await idle();
        bare = 0;
        for (const m of [1, 4, 1, 4]) {
            mode(m);
            await idle();
            assert.strictEqual(eng.owner, m === 1 ? 'id8-m' : 'classic');
            assert.ok(eng.cr === client && mock.conns.length === 1, 'the same connection');
        }
        assert.strictEqual(bare, 0, 'BMW\'s own cluster is never uncovered between classic and ID8 M');
        // a socket that does not drain: the old scene keeps drawing, only the newest choice follows
        mode(1);
        await idle();
        const scene = eng.idv;
        client.blocked = true;
        mode(4); mode(7); mode(4);
        assert.ok(eng.idv === scene && eng.owner === 'id8-m', 'waits for the socket');
        await H.sleep(100);
        assert.ok(eng.idv === scene, 'still waiting');
        client.blocked = false;
        await H.waitFor(() => eng.owner === 'classic', 1000, 'the newest choice');
        await idle();
        assert.ok(eng.cr === client);
        // back to the scene that shows while waiting: nothing is rebuilt
        client.blocked = true;
        const made = mock.opsOf('layer').length;
        mode(1); mode(4);
        client.blocked = false;
        await H.sleep(100);
        assert.strictEqual(mock.opsOf('layer').length, made);
        // never two full pictures at once: 16 MiB for every app together, the phone's map (about 1.5 MiB) among them. The most is
        // Chicane's picture (10.5) with the classic atlas and grain (2.1)
        for (const m of [1, 7, 1, 7, 4]) { mode(m); await idle(); }
        assert.ok(most < 13 * 1024 * 1024, 'pixel memory ' + most);
        assert.ok(eng.cr === client && mock.conns.length === 1);
        for (let i = 0; i < 30; i++) { mode([1, 4, 7][i % 3]); await H.sleep(15); }
        mode(4);
        await H.waitFor(() => eng.owner === 'classic', 3000, 'the last choice');
        await idle();
        // the car switching off, and Hide, in the middle of a change
        client.blocked = true;
        mode(1);
        eng.setPower(false);
        await H.sleep(100);
        assert.ok(eng.state === 'off' && !eng.cr && !eng.transfer && !eng.pendingLook && mock.liveLayers().length === 0, 'Hide wins');
        eng.setPower(true);
        await H.waitFor(() => eng.state === 'on', 4000, 'Show again');
        mode(4);
        await H.waitFor(() => eng.owner === 'classic' && eng.state === 'on', 3000, 'classic again');
        mode(1);
        hu.feed(VC, 'VehicleCondition', { statusConditionVehicle: 'PARKEN_BN_NIO' });
        await H.waitFor(() => !eng.cr && mock.liveLayers().length === 0, 2000, 'every layer gone with the car');
        assert.ok(!eng.transfer);
        const bad = log.lines.filter((l) => /^E |refused|FAIL-SAFE/.test(l) && !/switching off|not ready/.test(l));
        assert.deepStrictEqual(bad, []);
        assert.deepStrictEqual(mock.warnings, []);
    } finally { clearInterval(keep); }
    eng.stop();
    await mock.stop();
});

test('BMW original, ID8 M and M Track: nothing of the old scene goes before the new one has arrived, and nothing of it stays', async () => {
    const mock = new MockCluster({ path: H.sockPath() });
    await mock.start();
    process.env.NSK_BENCH = '1';
    process.env.NSK_BENCH_SOCKET = mock.path;
    const { headUnit } = require(path.join(H.ROOT, 'kit/tools/hu-stub.js'));
    const log = H.makeLog(), sets = { clusterFamily: 'auto', modeFallback: 'factory', modeComfort: 'factory', modeSport: 'mtrack', modeEcoPro: 'id8-m' };
    const hu = headUnit(stage, { live: true, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'nsk-data-')), log, sets, image: () => Promise.resolve() });
    delete require.cache[require.resolve(path.join(stage, 'source/javascript/app.js'))];
    Object.keys(sets).forEach((k) => hu.settings.set(k, sets[k]));
    hu.start();
    await H.waitFor(() => hu.ctx.background, 4000, 'the background engine');
    const eng = hu.ctx.background, VC = 'de.bmw.infrastructure.VehicleCondition';
    await H.waitFor(() => (hu.subs[VC] || []).length, 3000, 'subscriptions');
    let speed = true;
    const feed = () => {
        if (speed) hu.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: 0 });
        hu.feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 3200 });
    };
    const mode = (m) => hu.feed('de.bmw.infotainment.drivingexcitement.FES', 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: m });
    hu.feed(VC, 'VehicleCondition', { statusConditionVehicle: 'FAHREN' });
    feed();
    const keep = setInterval(feed, 80);
    // at every drop of a layer of the scene before: are all pictures of the service's assets there?
    let old = new Set(), early = 0, dropped = 0;
    const json = mock._json.bind(mock);
    mock._json = (conn, m) => {
        if (m.op === 'drop' && old.has(m.ref) && mock.layers.has(m.ref)) {
            dropped++;
            mock.assets.forEach((a, ref) => { if (!old.has(ref) && !a.bytes) early++; });
        }
        json(conn, m);
    };
    const go = async (m, owner, live) => {
        old = new Set(mock.liveLayers().concat(Array.from(mock.assets.keys())));
        mode(m);
        await H.waitFor(() => eng.owner === owner && !eng.leftover && !(eng.trackScene && eng.trackScene.handover) &&
            mock.liveLayers().length === live && (owner !== 'mtrack' || eng.track.out.shown), 4000, owner);
    };
    try {
        mode(4);
        eng.setPower(true);
        await H.waitFor(() => eng.state === 'on', 4000, 'BMW original');
        assert.strictEqual(mock.conns.length, 0, 'BMW original draws nothing');
        hu.feed('de.bmw.infotainment.checkcontrol.CheckControlMaster', 'basicList', []);   // the car's list, which M Track waits for
        await H.sleep(1600);            // its checks of the car run meanwhile
        const t = eng.now();
        await go(1, 'mtrack', 63);
        assert.ok(eng.now() - t < 800, 'no second show hold after BMW original: ' + (eng.now() - t) + ' ms');
        for (let i = 0; i < 2; i++) {
            await go(7, 'id8-m', 1);
            assert.strictEqual(mock.assets.size, 1, 'no picture of M Track stays');
            assert.strictEqual(mock.fonts.size, 0);
            const back = eng.now();
            await go(1, 'mtrack', 63);
            assert.ok(eng.now() - back < 800, 'straight back to M Track without another hold: ' + (eng.now() - back) + ' ms');
            assert.ok(!mock.assets.size || Array.from(mock.assets.values()).every((a) => a.opts.w !== 1308), 'no ID8 M picture stays');
        }
        assert.ok(dropped >= 4, String(dropped));
        assert.strictEqual(early, 0, 'the old scene went before the new pictures had arrived');
        // sent is not drawn: M Track stays until the service reports the new picture on the panel
        mock.autoShow = false;
        mode(7);
        await H.sleep(300);
        assert.ok(eng.owner === 'id8-m' && eng.leftover && mock.liveLayers().length === 64, 'M Track waits for the shown report');
        mock.setLayerState(eng.idv.ref, 'shown');
        await H.waitFor(() => !eng.leftover && mock.liveLayers().length === 1, 2000, 'then M Track goes');
        mock.autoShow = true;
        await go(1, 'mtrack', 63);
        await go(7, 'id8-m', 1);
        await go(1, 'mtrack', 63);
        assert.ok(log.has(/handover: M Track removed after \d+ms$/) && log.has(/handover: previous picture removed after \d+ms$/));
        // a socket that is full: the pictures wait in the app, and so does every drop, in both directions
        let client = eng.track.out.cr;
        client._pump = () => {};
        mode(7);
        await H.sleep(150);
        assert.ok(eng.owner === 'id8-m' && eng.leftover && mock.liveLayers().length === 64, 'M Track stays whole');
        delete client._pump; client._pump();
        await H.waitFor(() => !eng.leftover && mock.liveLayers().length === 1 && mock.assets.size === 1, 2000, 'then all of it goes');
        await H.sleep(1200);            // M Track's checks of the car
        client = eng.cr;
        client._pump = () => {};
        mode(1);
        await H.sleep(150);
        assert.ok(eng.owner === 'mtrack' && eng.track.handover && !eng.track.out.shown && mock.liveLayers().length === 64, 'ID8 M stays');
        delete client._pump; client._pump();
        await H.waitFor(() => !eng.track.handover && eng.track.out.shown && mock.liveLayers().length === 63, 2000, 'then the change');
        await go(7, 'id8-m', 1);
        // M Track may not show (no speed): the old picture does not stay frozen in its place
        speed = false;
        await H.sleep(1800);
        const t1 = eng.now();
        mode(1);
        await H.waitFor(() => eng.owner === 'mtrack' && !eng.track.handover && mock.liveLayers().length === 63, 4000, 'dropped without showing');
        assert.ok(eng.now() - t1 < 2500 && !eng.track.out.shown);
        speed = true;
        await H.waitFor(() => eng.track.out.shown, 4000, 'shown with speed');
        // Hide and the car switching off in the middle of a change
        await go(7, 'id8-m', 1);
        mode(1); eng.setPower(false);
        await H.sleep(100);
        assert.ok(!eng.cr && !eng.leftover && !eng.track.handover && mock.liveLayers().length === 0, 'Hide');
        eng.setPower(true);
        await H.waitFor(() => eng.state === 'on' && eng.owner === 'mtrack' && eng.track.out.shown, 5000, 'Show again');
        mode(7);
        hu.feed(VC, 'VehicleCondition', { statusConditionVehicle: 'PARKEN_BN_NIO' });
        await H.waitFor(() => mock.liveLayers().length === 0 && mock.conns.length === 0, 2000, 'switching off');
        const bad = log.lines.filter((l) => /^E |refused|FAIL-SAFE/.test(l) && !/switching off|not ready/.test(l));
        assert.deepStrictEqual(bad, []);
        assert.ok(log.has(/memory after look change: \d+ -> \d+ MB in \d+ms/), 'buffers are collected after a change');
        assert.ok(log.has(/IDV enter id8-m: scene=\d+ms picture=\d+ms/) && log.has(/IDV enter id8-m: sent to the service after \d+ms/));
    } finally { clearInterval(keep); }
    eng.stop();
    await mock.stop();
});

test('M Track: its still pictures are drawn once and made ahead, and a late tick does not start the show hold again', () => {
    const lib = n => require(path.join(stage, 'source/javascript', n));
    const S = lib('mt_sheets'), scale = { max: 8000, redline: 6500, profile: 'petrol' };
    assert.strictEqual(S.panelSheet(), S.panelSheet());
    assert.strictEqual(S.bracketSheet(-1, scale, { numerals: 'both' }), S.bracketSheet(-1, Object.assign({}, scale), { numerals: 'both' }));
    assert.notStrictEqual(S.bracketSheet(-1, scale, { numerals: 'both' }), S.bracketSheet(-1, { max: 5500, profile: 'diesel' }, { numerals: 'both' }));

    const scene = lib('mt_scene').TrackScene.prototype, T = lib('mt_config').TIMING, Gd = lib('mt_guard');
    const ahead = { stableAt: 0, data: { scale: () => scale }, get: () => undefined, log: { warn: m => assert.fail(m) } };
    scene._prepareArt.call(ahead, T.showHoldMs - 1);
    assert.ok(!ahead.artJobs, 'not before the car has been steady');
    for (let i = 0; i < 7; i++) scene._prepareArt.call(ahead, T.showHoldMs + i);
    assert.strictEqual(ahead.artJobs.length, 0);

    // a tick late, the speed gone meanwhile, then back: shown at once, not after another hold
    let at = 0, now = 10000;
    const car = { enabled: true, link: 'ready', theme: 'mtrack', speedAt: now, rpmAt: now };
    const me = { mono: () => at, sup: new Gd.Supervisor(T.showHoldMs), lastTick: null, catchUp: null };
    const tick = (ms, fresh) => {
        at += ms; now += ms;
        if (fresh) car.speedAt = car.rpmAt = now;
        scene._catchUp.call(me, car, now);
        return me.sup.decide(car, now);
    };
    me.sup.ready(now);
    assert.strictEqual(tick(50, true).show, true, String(me.sup.reason));
    assert.strictEqual(tick(1100, false).reason, 'nospeed', 'no old speed is shown');
    assert.strictEqual(tick(100, true).show, true);
    // gone for longer than that, the hold starts again
    tick(1100, false);
    tick(T.catchUpMs + 100, false);
    assert.strictEqual(tick(100, true).reason, 'hold');
});

test('ID8 M: installed panel renders Hangul in media and navigation and clears both arrow tails', () => {
    const lib=n=>require(path.join(stage,'source/javascript',n));
    const Canvas=lib('kit/canvas').Canvas;
    const font=lib('kit/hangul');
    // Read every installed font page, including the final partial page.
    for(let n=0;n<11172+51;n+=font.count){
        const tile=font.page(n);
        assert.ok(tile,'missing Korean font page '+n);
        for(let j=0;j<font.count&&n+j<11172+51;j++){
            const len=font.advance*font.height;
            assert.ok(tile.alpha.slice(j*len,(j+1)*len).some(a=>a>128),'empty Korean glyph '+(n+j));
        }
    }
    function sample(str){
        const cv=new Canvas(540,56),options={literal:true,font:'bold',align:'center'};
        const width=cv.textWidth(str,32,options);
        assert.strictEqual(cv.text(str,270,40,32,'#ffffff',options),width);
        return Buffer.from(cv.d);
    }
    assert.ok(sample('\ud55c\uae00').equals(sample('\ud55c\uae00'.normalize('NFD'))));
    assert.ok(!sample('\uac00').equals(sample('\ud7a3')));
    assert.ok(!sample('\uc11c\uc6b8\uc5ed BMW 3').equals(sample('??? BMW 3')));
    const app=lib('idv_catalog').findTheme('id8-m');
    const scene=new (lib('idv7').Scene)(app,{get:()=>undefined},true);
    function panel(page,input){
        scene.page=page;
        scene.update(input);
        return Buffer.from(scene.art.d);
    }
    const rest=panel('default',{});
    const on=panel('default',{turnSignals:{left:true,right:true}});
    for(const x of [800,1091]){
        const offset=4*(74*1920+x);
        assert.ok(!on.slice(offset,offset+80*4).equals(rest.slice(offset,offset+80*4)),'arrow tip missing');
    }
    assert.ok(rest.equals(panel('default',{})),'no stale green tips after blink-off');
    for(const page of ['map','media']){
        const data=str=>page==='map'?{route:{active:true,turn:{road:str}}}:{media:{title:str,artist:str}};
        const original=panel(page,data('\uc11c\uc6b8\uc5ed'));
        assert.ok(!original.equals(panel(page,data('???'))),page+' rendered question marks');
        assert.ok(!original.equals(panel(page,data('\uac15\ub0a8\uc5ed'))),page+' repeated a fallback glyph');
        assert.ok(original.equals(panel(page,data('\uc11c\uc6b8\uc5ed'))),page+' stale label after update');
    }
});

test('ID8 M: factory gear, stop-start, both brakes and a silent map on signal loss', () => {
    const lib=n=>require(path.join(stage,'source/javascript',n));
    const theme=lib('idv_catalog').findTheme('id8-m');
    const settings={gearWindowX:1380};
    const scene=new (lib('idv7').Scene)(theme,{get:key=>settings[key]});
    const input={brakes:{showParkingBrake:true,showAutoHold:true},msa:{icon:'active'},
        turnSignals:{left:true,right:true},limitSign:120,clock:{h:12,m:34},outside:-7.5};
    function rows(cv,left,right,top,bottom,channel){
        const hits=[];
        for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
            if(cv.d[4*(y*cv.w+x)+channel]>180){hits.push(y);break;}
        }
        return hits;
    }
    for(const x of [1380,1500]){
        settings.gearWindowX=x;
        scene.update(input);
        const panel=scene.preview();
        const park=rows(panel,30,117,540,630,0),hold=rows(panel,30,125,620,665,1);
        assert.ok(park.length>25&&hold.length>10&&park[park.length-1]+12<hold[0]);
        assert.ok(rows(panel,x+80,x+168,650,715,1).length>40,'ISG beside the cutout');
        assert.ok(rows(panel,1700,1888,680,715,0).length>18,'outside temperature');
        assert.ok(rows(panel,620,659,706,715,0).length>0,'speed sign bottom rim');
        assert.strictEqual(rows(panel,30,115,510,560,0).length,0,'no duplicate parking light');
        assert.ok(rows(panel,783,878,10,90,1).length>45,'left turn');
        assert.ok(rows(panel,1090,1200,10,90,1).length>45,'right turn');
        assert.strictEqual(panel.d[4*(690*1920+x+40)+3],0);
    }
    scene.page='map';
    scene.update(Object.assign({},input,{mapLive:true}));
    assert.deepStrictEqual(scene.mapWindow,theme.mapRect);
    const live=Buffer.from(scene.art.d);
    scene.update(Object.assign({},input,{mapLive:false,mapStatus:'Waiting for map'}));
    assert.strictEqual(scene.mapWindow,null);
    assert.ok(live.equals(Buffer.from(scene.art.d)),'no standby label on loss of map');
    scene.update(Object.assign({},input,{mapLive:true}));
    assert.deepStrictEqual(scene.mapWindow,theme.mapRect,'map window restored on reconnect');
});

test('ID8 M: panel bounds, parked gauge tips, BC redraw and tyre layers', () => {
    const lib = n => require(path.join(stage,'source/javascript',n));
    const { Scene }=lib('idv7');
    const theme=lib('idv_catalog').findTheme('id8-m');
    const scene=new Scene(theme,{get:()=>undefined,set:()=>{}});
    assert.deepStrictEqual(scene.box,{x:0,y:0,w:1920,h:720});
    assert.strictEqual(scene.box.w*theme.view.source.h,scene.box.h*theme.view.source.w);
    assert.deepStrictEqual(theme.mapRect,[578,118,816,464]);
    const stopped={speed:0,rpm:0,stage:'P',oil:100,fuel:26};
    scene.update(stopped);
    // Tick locations are measured from the original dial, independent of the BC layout.
    function whiteTip(x,y) {
        const at=(Math.round(1.2*y)*1920+Math.round(1.2*x))*4;
        assert.ok(scene.art.d[at]>230 && scene.art.d[at+1]>230 && scene.art.d[at+2]>230, [x,y].join(','));
    }
    whiteTip(320,467);
    whiteTip(1320,468);
    const original=Buffer.from(scene.art.d);
    scene.update(Object.assign({},stopped,{rpm:800}));
    whiteTip(1347,429);
    // RPM 1 used to land in the middle of the blue BC panel.
    for(let row=407;row<431;row++)for(let col=1050;col<1068;col++){
        const at=(Math.round(1.2*row)*1920+Math.round(1.2*col))*4;
        assert.ok(scene.art.d[at]<150,'idle left a stray digit near the gear');
    }
    scene.update(stopped);
    scene.page='tyres';
    scene.update(Object.assign({}, stopped, {speed:150,rpm:4000,rpmMax:7000}));
    whiteTip(190,220);
    whiteTip(1440,274);
    const cv=scene.preview();
    assert.strictEqual(cv.d[3],255);
    assert.strictEqual(cv.d[(719*1920+960)*4+3],255,'full lower row');
    let clockPixels=0;
    for(let y=678;y<706;y++)for(let x=99;x<225;x++){
        if(cv.d[(y*cv.w+x)*4]>190)clockPixels++;
    }
    assert.ok(clockPixels>50,'clock sits in the bottom strip');
    for(let y=660;y<720;y++){
        for(let x=1379;x<=1460;x++){
            assert.strictEqual(cv.d[(y*cv.w+x)*4+3],x===1379||x===1460?255:0,'factory gear window');
        }
    }
    const lowerBody=4*(406*cv.w+953);
    // The owner's own Z4 (a dark red body), in place of v34's blue drawing.
    assert.ok(scene.art.d[lowerBody]>scene.art.d[lowerBody+2]+15,'BC car lower body is the owner\'s red car');
    assert.ok(scene.pictures.face2 && scene.pictures.unitbar);
    scene.page='assisted';
    const follow=(blocks,distance)=>{
        const assisted=lib('cluster_lead').assisted({speed:100,lead:distance?{distance}:null,
            accSymbol:true,gapBars:blocks,cruise:{state:'on',speed:100}});
        const input=Object.assign({}, stopped, {speed:100,assisted});
        scene.update(input);
        return Buffer.from(scene.art.d);
    };
    const region=(frame,y)=>frame.subarray((1920*y+965)*4,(1920*y+1005)*4);
    const clear=follow(1,0),full=follow(4,0);
    // The original roof blends slightly with the road through its shadow.
    const roof=(1920*388+985)*4;
    assert.ok(clear[roof+1]<100 && full[roof+1]<100,'ACC bars must stay behind the Z4');
    assert.ok(!region(clear,276).equals(region(full,276)),'fourth bar visible without target');
    const near=follow(4,12),far=follow(4,34);
    assert.ok(!region(near,337).equals(region(full,337)),'near lead car visible');
    assert.ok(!region(far,295).equals(region(full,295)),'distant lead car visible');
    assert.ok(region(far,337).equals(region(full,337)),'lead car moved off the near block');
    assert.ok(region(follow(4,0),295).equals(region(full,295)),'lost contact clears the car');
    scene.page='map';
    scene.update(stopped);
    const center=(258*1920+976)*4+3;
    assert.strictEqual(scene.art.d[center],0,'map opening must clear the previous widget');
    scene.page='media';
    scene.update(stopped);
    assert.strictEqual(scene.art.d[center],255,'media must restore the opaque widget');
    scene.page='default';
    scene.update(stopped);
    for(const x of [126,1488])for(let y=65;y<587;y++){
        const at=(y*1920+x)*4;
        assert.ok(original.slice(at,at+245*4).equals(Buffer.from(scene.art.d.buffer,at,245*4)), 'rail did not return to zero at '+x+','+y);
    }
});

test('ID8 M: BC changes immediately, decodes pages on demand and reuses the common face', () => {
    const lib=n=>require(path.join(stage,'source/javascript',n));
    const theme=lib('idv_catalog').findTheme('id8-m');
    const scene=new (lib('idv7').Scene)(theme,{get:()=>undefined,set:()=>{}});
    const input={speed:80,rpm:2200,stage:'D',gear:4};
    scene.page='default';
    scene.update(input);
    assert.ok(!scene.regions.some(r=>r.rect.w===1330),'base is already in the initial upload');
    assert.strictEqual(typeof Object.getOwnPropertyDescriptor(scene.pictures,'wide').get,'function');
    scene.page='tyres';
    scene.update(input);
    const tyres=scene.pictures.tyres;
    scene.page='sport';
    scene.update(input);
    assert.deepStrictEqual(scene.regions.map(r=>r.rect),[{x:681,y:96,w:624,h:444}]);
    assert.ok(!scene.fade);
    scene.update(input);
    assert.strictEqual(scene.regions.length,0);
    scene.page='tyres';
    scene.update(input);
    assert.notStrictEqual(scene.pictures.tyres,tyres,'previous face was evicted');
    scene.page='assisted';
    scene.update(input);
    assert.ok(scene.regions.some(r=>r.rect.w===1330),'road replaces common background');
});

test('ID8 M: full and partial frames reproduce all panel pixels below 9 MiB of service memory', () => {
    const lib = n => require(path.join(stage,'source/javascript',n));
    const theme = lib('idv_catalog').findTheme('id8-m');
    const scene = new (lib('idv7').Scene)(theme,{get:()=>undefined});
    const cr = new (lib('mt_render_client').ClusterRender)('test');
    const frames = [];
    cr.sock = { write:msg=>{ frames.push(msg); return true; } };
    cr.ready = true;
    const image = Buffer.alloc(1920*720*3);
    const expected = Buffer.alloc(image.length);
    const input = {speed:80,rpm:2500,torque:110,gear:3,boost:0.4,range:400.1,
        clock:new Date(2026,1,10,8,47,12),brakes:{showAutoHold:false}};
    scene.update(input);
    scene.mount(cr);
    const asset = cr.layers.get(scene.asset);
    assert.ok(asset.image.length*2 < 9*1024*1024);   // panel pixels since 0.31.0; the service has 16 MiB
    assert.strictEqual(asset.iw*4,1920*3);
    function verify() {
        assert.strictEqual(frames.length,1);
        const msg=frames.pop(), count=msg.readUInt16LE(17);
        let pos=19+8*count;
        if (!count) msg.copy(image,0,pos);
        for (let j=0;j<count;j++) {
            const off=19+8*j;
            const x=msg.readUInt16LE(off), y=msg.readUInt16LE(off+2);
            const w=msg.readUInt16LE(off+4), h=msg.readUInt16LE(off+6);
            for (let row=0;row<h;row++) {
                msg.copy(image,((y+row)*asset.iw+x)*4,pos,pos+w*4);
                pos+=w*4;
            }
        }
        const d=scene.art.d;
        for (let i=0,k=0;i<d.length;i+=4) {
            for (let c=0;c<3;c++) expected[k++]=Math.round(d[i+c]*d[i+3]/255);
        }
        assert.ok(image.equals(expected),scene.page+' stale or misplaced pixels');
        return msg.length;
    }
    verify();
    input.range=400.2;
    input.clock.setSeconds(13);
    input.brakes.pressure=12;
    scene.update(input);
    scene.send(true,1,false);
    assert.strictEqual(frames.length,0,'unchanged displayed readings should not send a frame');
    scene.page='media';
    scene.update(input,true);
    scene.send(true,1,false);
    assert.strictEqual(frames.length,0,'backpressure must not queue intermediate BC frames');
    for (const page of ['tyres','sport','map','assisted','default']) {
        scene.page=page;
        scene.update(input);
        scene.send(true,1,false);
        assert.ok(verify()<3000000,'overlapping layout patches sent twice');
        if (page==='sport') {
            input.torque++;
            scene.update(input);
            scene.send(true,1,false);
            assert.ok(verify()<100000,'live readings must not send the entire widget');
        }
    }
});

test('ID8 M: after every BC change the widget is the same picture as when it is opened first', () => {
    const lib = n => require(path.join(stage, 'source/javascript', n));
    const theme = lib('id8_m'), { Scene } = lib('idv7'), { WIDTH } = lib('id8_atlas');
    const input = { speed: 0, rpm: 800, stage: 'P', torque: 100, boost: 1, oil: 60, coolant: 60, gearboxOil: 50,
        tyres: { FL: 2.3, FR: 2.3, RL: 2.5, RR: 2.5 }, pUnit: 'bar', tUnit: 'C', media: { title: 'a', artist: 'b' },
        driveTrip: { totalKm: 76570, tripKm: 0, unit: 'km/L', average: 9.9, fill: 1 }, assisted: {} };
    const open = page => {
        const scene = new Scene(theme, { get: () => undefined }, true), layers = new Map();
        const cr = { layers, asset: o => { layers.set(9, { w: o.w }); return 9; }, effect: () => 7, bind() {}, uniform() {},
            pixels(ref, rects, bytes) {
                const l = layers.get(ref);
                if (!rects) { l.image = Buffer.from(bytes); return true; }
                let at = 0;
                for (const r of rects) for (let y = r.y; y < r.y + r.h; y++, at += r.w * 4) bytes.copy(l.image, (y * l.w + r.x) * 4, at, at + r.w * 4);
                assert.strictEqual(at, bytes.length);
                return true;
            } };
        scene.page = scene.paintPage = page;
        scene.update(input);
        scene.mount(cr);
        scene.send(true, 1, false, 0);
        // the widget's panel rectangle, in the texture's columns; and the shared faces beside it
        const { shared, face } = lib('id8_native'), { OFFSET } = lib('id8_atlas');
        const live = shared.live, left = Math.floor(live.x / 4) * 3 - OFFSET, right = Math.ceil((live.x + live.w) / 4) * 3 - OFFSET;
        const part = (x, w, y0, y1) => Buffer.concat(Array.from({ length: y1 - y0 }, (_, j) => {
            const p = ((y0 + j) * WIDTH + x) * 4;
            return layers.get(9).image.slice(p, p + w * 4);
        }));
        const plain = shared.spans.map(([a, b]) => [a - OFFSET, b - a]);
        const mid = shared.midSpans.map(([a, b]) => [a - OFFSET, b - a]);
        const y0 = face[1], m0 = y0 + shared.midRows[0], m1 = y0 + shared.midRows[1];
        return { widget: () => part(left, right - left, live.y, live.y + live.h),
            faces: () => [...plain.map(([x, w]) => part(x, w, y0, m0)), ...mid.map(([x, w]) => part(x, w, m0, m1)),
                ...plain.map(([x, w]) => part(x, w, m1, y0 + face[3]))],
            go(to) { scene.page = scene.paintPage = to; scene.update(input); scene.send(true, 1, false, 1000); } };
    };
    const first = {};
    theme.pages.forEach(p => { first[p] = open(p); first[p].start = first[p].widget(); });
    const faces = first.default.faces();
    for (const from of theme.pages) {
        const s = open(from);
        for (const to of theme.pages) {
            if (to === from || to === 'default') continue;      // closed, the shader shows the shared face there
            s.go(to);
            assert.ok(s.widget().equals(first[to].start), from + ' ... ' + to + ': part of an earlier widget stays');
            s.faces().forEach((f, i) => assert.ok(f.equals(faces[i]), to + ' wrote over the shared faces'));
        }
    }
});

test('ID8 M: one dial shader, sparse BC patches, socket pressure and rapid selection', () => {
    const lib = n => require(path.join(stage,'source/javascript',n));
    const theme = lib('idv_catalog').findTheme('id8-m');
    const scene = new (lib('idv7').Scene)(theme,{get:()=>undefined},true);
    const cr = new (lib('mt_render_client').ClusterRender)('test');
    const frames=[],commands=[];
    cr.sock={write:b=>{
        if(b[4]===70)frames.push(b);
        else commands.push(JSON.parse(b.slice(5).toString()));
        return true;
    }};
    cr.ready=cr.connected=true;
    const input={speed:80,rpm:1600,stage:'D',gear:3,torque:115,boost:.3,oil:95,fuel:44};
    function update(changes,blocked){
        Object.assign(input,changes);
        scene.update(input,blocked);
        scene.send(true,1,false);
    }
    function select(page){
        scene.page=page;
        update({});
        replay();
        frames.length=commands.length=0;
    }
    scene.update(input);
    scene.mount(cr);
    scene.send(true,1,false);
    const tex=cr.layers.get(scene.asset);
    assert.ok(tex.image.length*2<9*1024*1024,'leave space for the map source');
    assert.ok(scene.fs.indexOf('u_motion')>=0);
    assert.strictEqual(frames.length,1,'single initial artwork');
    // Reconstruct every patch from the real client on an independent texture.
    const replica=Buffer.from(frames[0].slice(19));
    function replay(){
        for(const frame of frames) {
            if(frame.readUInt32LE(5)!==scene.asset)continue;
            const count=frame.readUInt16LE(17);
            let at=19+8*count;
            assert.ok(count,'a BC change should not send the entire texture');
            for(let r=0;r<count;r++) {
                const i=19+8*r;
                const x=frame.readUInt16LE(i),y=frame.readUInt16LE(i+2);
                const w=frame.readUInt16LE(i+4),h=frame.readUInt16LE(i+6);
                for(let k=0;k<h;k++){
                    frame.copy(replica,((y+k)*tex.iw+x)*4,at,at+w*4);
                    at+=w*4;
                }
            }
            assert.strictEqual(at,frame.length);
        }
        assert.ok(replica.equals(tex.image),'sprite data overwritten by panel patch');
    }
    const tail=lib('id8_atlas').ROWS+8;   // the sprites' rows
    const originalTail=Buffer.from(replica.slice(tail*tex.iw*4));
    frames.length=commands.length=0;
    function valuesOnly(delta,uniform) {
        frames.length=commands.length=0;
        update(delta);
        assert.strictEqual(frames.length,0,scene.page+' sent pixels on telemetry');
        assert.ok(commands.some(m=>m.name===uniform),scene.page+' missing '+uniform);
        assert.ok(commands.every(m=>m.op==='uniform' && m.v.split(' ').every(n=>Number.isFinite(Number(n)))));
    }
    for (const left of [true,false]) {
        frames.length=0;
        update({turnSignals:{left}});
        assert.strictEqual(frames.length,1);
        assert.ok(frames[0].length<=92*84*3+27,'one blink only updates one arrow');   // its 80 x 75 in panel pixels, whole texels
        replay();
    }
    valuesOnly({speed:81},'u_motion');
    valuesOnly({rpm:1880},'u_right');
    valuesOnly({oil:102},'u_oil');
    valuesOnly({gear:4},'u_gear');
    update({});
    const smooth=scene.widgets;
    assert.strictEqual(smooth.rpm({rpm:2200},0),2200);
    const mid=smooth.rpm({rpm:3800},33);
    assert.ok(mid>2200 && mid<3800);
    assert.strictEqual(smooth.rpm({rpm:null},66),null);
    assert.strictEqual(smooth.rpm({rpm:700},99),700);
    assert.strictEqual(smooth.rpm({rpm:3200},990),3200);
    for(const page of theme.pages){
        scene.page=page;
        update({});
        replay();
        assert.ok(originalTail.equals(replica.slice(tail*tex.iw*4)));
        frames.length=0;
    }
    // Revisit closed, hosted and common backgrounds. The network copy must
    // match every final byte even when a layout draw erased the previous text.
    let prior=scene.page;
    for(const page of ['map','media','default','tyres','map','media','sport','trip','assisted','gmeter','setup','temps','default']){
        scene.page=page;
        update({});
        replay();
        assert.ok(frames.length===1 && frames[0].length<2000000, page+' redundant layout upload');
        if((prior==='tyres'&&page==='map')||(prior==='map'&&page==='media')){
            assert.ok(frames[0].length<700000,'map switch should reuse the wide face');
        }
        prior=page;
        frames.length=0;
    }
    const program=scene.fs;
    assert.ok(program.length<9400, 'keep the startup program small');   // + the drawn strokes (0.30.11) and needArt/openFace (0.31.0)
    // what the compiler sees, every call inlined: 0.31.0 passed the reads that restarted a cluster
    const cost=require('../tools/shader_budget').layer(program,1920,720,'panel');
    assert.ok(cost.level==='ok' && +cost.text.match(/(\d+) reads/)[1]<=20,cost.text);
    // one texture fetch set for each pixel in motion, and the log's count of the app's steps
    assert.ok(/if\(needArt\(n\)\)/.test(program) && !/mix\(closed,opened/.test(program));
    const motion=new (lib('id8_bc').Transition)();
    motion.begin('default','tyres',0);
    for(let t=0;t<=1200 && motion.pending;t+=30){if(motion.pending.uploaded!==true && t>=300)motion.pending.uploaded=true;motion.step('tyres',t,false);}
    assert.ok(/^default>tyres \d+ms ticks=\d+ longest=30ms blocked=0$/.test(motion.report),motion.report);
    assert.ok(!/u_page|u_digits|u_trace|u_road|for\s*\(/.test(program),'no BC code or loops in the dial program');
    assert.ok(/strokes\(rgb,src\)/.test(program),'the thin strokes are drawn by the shader');
    assert.ok(!/(^|[^\w\]\)])\.(?!\d)/.test(program),'no number written as a bare dot (the KOMBI would not compile it)');
    // 30 frames a second unless the driver chose 60, and only while ID8 M shows
    const Cluster=lib('track');
    const rateMs=(owner,rate)=>Cluster.prototype._panelTickMs.call({owner,baseTickMs:33,settings:{get:()=>rate}});
    assert.deepStrictEqual([rateMs('id8-m',undefined),rateMs('id8-m','30'),rateMs('id8-m','60'),rateMs('classic','60')],[33,33,16,33]);
    function patchOnly(delta) {
        frames.length=commands.length=0;
        update(delta);
        assert.strictEqual(scene.fs,program);
        assert.strictEqual(frames.length,1,scene.page+' should send one patch frame');
        assert.ok(frames[0].length<300000,scene.page+' uploaded a static background');
        replay();
        frames.length=0;
        update({});
        assert.strictEqual(frames.length,0,scene.page+' uploads unchanged artwork');
    }
    select('sport');
    patchOnly({rpm:3790,torque:372,boost:1.12});
    select('gmeter');
    patchOnly({gMeter:{scale:1,x:.11,y:-.24,peaks:[.12,.24,.15,.3],radii:Array(32).fill(.38)}});
    select('assisted');
    patchOnly({assisted:{blocks:2,target:true,displayGap:1.6}});
    select('map');
    update({mapLive:true,route:{active:true,turn:{road:'Seoul',dist:'300',unit:'m',angle:90}}});
    assert.deepStrictEqual(scene.sent.u_card,[750,110,1219,200]);
    assert.ok(program.includes('vec2(75.,33.),edge-vec2(flank,0.)'),'ID8 M keeps the map inside the gauge rails');
    assert.deepStrictEqual(scene.sent.u_map.map((n,j)=>Math.round(n*(j%2?720:1920))),[578,118,1394,582]);
    assert.deepStrictEqual(scene.mapWindow,theme.mapRect);
    replay();
    frames.length=0;
    update({mapLive:true,route:{active:true,turn:{road:'Seoul',dist:'250',unit:'m',angle:90}}});
    assert.ok(frames.length===1&&frames[0].length<80000,'only the turn changes over live video');
    replay();
    frames.length=0;
    update({mapLive:true,route:null});
    assert.deepStrictEqual(scene.sent.u_card,[0,0,0,0]);
    scene.closeMap();
    assert.deepStrictEqual(scene.sent.u_map,[0,0,0,0],'seal the opening before releasing the video');
    assert.strictEqual(scene.mapWindow,null);
    replay();
    frames.length=0;
    update({mapLive:false});
    assert.strictEqual(scene.mapWindow,null);
    assert.strictEqual(frames.length,0,'closing the aperture changes only a uniform');
    assert.ok(program.includes('left?396.:345.'),'shift banks have distinct anchors');
    select('temps');
    patchOnly({oil:127});
    select('tyres');
    patchOnly({tyres:{FL:2.3}});
    select('trip');
    patchOnly({driveTrip:{fill:.62}});
    select('media');
    update({media:{duration:100,position:12.1}});
    replay();
    patchOnly({media:{duration:100,position:12.7}});
    select('default');
    scene.page='sport';
    update({speed:120},true);
    assert.strictEqual(frames.length,0);
    scene.page='gmeter';
    update({speed:126},false);
    assert.strictEqual(scene.activePage,'gmeter');
    assert.strictEqual(scene.sent.u_motion[0],6);
    assert.strictEqual(frames.length,1);
    replay();
    // A delayed socket must preserve the order, even across wrap.
    scene.profile.enabled=['default','map','sport','temps'];
    scene.profile.remember=false;
    select('default');
    function flushPage(now,expected){
        scene.settleBC(now,false);
        assert.strictEqual(scene.page,expected);
        scene.update(input);
        scene.send(true,1,false,now);
        replay();
        frames.length=0;
    }
    scene.next(1000,false);
    assert.strictEqual(scene.page,'map');
    scene.next(1300,true);
    scene.next(1600,true);
    scene.settleBC(1650,true);
    assert.strictEqual(scene.page,'map');
    flushPage(1700,'map');
    flushPage(1720,'map');
    flushPage(1950,'sport');
    flushPage(2200,'temps');
    scene.next(2500,true);
    scene.next(2750,true);
    flushPage(2800,'default');
    flushPage(3050,'map');
    assert.strictEqual(scene.pendingBC,0);
    // Drive the actual BC entry point at car tick times, including a delayed
    // transfer and a second distinct press while the centre is fading.
    function tick(ms,blocked) {
        scene.tickBC(ms,blocked);
        scene.update(input,blocked);
        scene.send(true,1,false,ms);
        replay();
        frames.length=0;
        return scene.sent.u_bc;
    }
    scene.profile.enabled=['default','tyres','sport'];
    scene.page='default';
    tick(3900,false);
    scene.next(4000,false);
    assert.strictEqual(tick(4000,false)[0],0);
    const anchorX=scene.sent.u_motion[3];
    assert.deepStrictEqual(tick(4150,false).slice(0,2),[.5,0]);
    assert.ok(scene.sent.u_motion[3]<anchorX && scene.sent.u_motion[3]>anchorX-57);
    assert.strictEqual(scene.frameBytes,0,'motion updates only the instrument uniforms');
    assert.strictEqual(tick(4300,false)[1],0);
    assert.strictEqual(scene.activePage,'tyres');
    assert.strictEqual(tick(4630,true)[1],0,'socket still draining');
    assert.strictEqual(tick(4660,false)[1],0);
    assert.strictEqual(tick(4760,false)[1],.5);
    assert.strictEqual(tick(4860,false)[1],1);
    scene.next(4880,false);
    tick(4880,false);
    assert.ok(Math.abs(tick(5030,false)[1]-.4)<.001);
    assert.ok(Math.abs(tick(5190,true)[1]-.4)<.001);
    scene.next(5200,true);
    assert.strictEqual(scene.pendingBC,1);
    assert.strictEqual(tick(5250,false)[1],0);
    assert.strictEqual(scene.activePage,'sport');
    tick(5283,false);
    assert.strictEqual(tick(5483,false)[1],1);
    tick(5520,false);
    assert.strictEqual(scene.pendingBC,0);
    assert.strictEqual(tick(5720,false)[1],0);
    assert.strictEqual(scene.activePage,'default');
    tick(5753,false);
    assert.strictEqual(tick(5903,false)[0],.5);
    assert.deepStrictEqual(tick(6053,false).slice(0,2),[0,1]);
    assert.strictEqual(scene.widgets.bc.pending,null);
    assert.strictEqual(scene.sent.u_motion[3],anchorX);
    const still=new (lib('idv7').Scene)(theme,{get:k=>k==='id8BCMotion'?false:undefined},true);
    assert.ok(!still.widgets.bc && !still.fs.includes('u_bc'),'instant switch uses the original program');
    assert.strictEqual(scene.fs,program);
    assert.strictEqual(cr.layers.size,2,'one static texture and one panel, no widget layers');
});

test('ID8 M: independent mode, ten BC pages, direct inputs, bounds and missing-signal handling', () => {
    const lib = n => require(path.join(stage,'source/javascript',n));
    const adapter = lib('idv_catalog').findTheme('id8-m');
    const { Scene } = lib('idv7');
    const prefs = {speedCal:2,tankLitres:52,info:true,bcWidgets:{'id8-m':{start:'default',remember:true}}};
    const settings = { get:k=>prefs[k],set:(k,v)=>{prefs[k]=v;} };
    const scene = new Scene(adapter,settings);
    assert.strictEqual(adapter.pages.length,10);
    assert.strictEqual(scene.page,'default');
    const input={speed:100,rpm:3100,gear:4,program:'M',stage:'D',outside:14,clock:new Date(2026,1,10,8,47),fuel:22,
        route:{active:true,turn:{say:'LEFT',road:'Test',dist:'200',unit:'m'}},brakes:{showParkingBrake:true,showAutoHold:true},
        turnSignals:{left:true,right:true},msa:{icon:'active'},limitSign:80,gMeter:{scale:1,x:-.4,y:.25,radii:[.2,.3,.1,.5],peaks:[.1,.2,.3,.4]},
        oil:98,coolant:90,gearbox:72,media:{title:'Test',artist:'Driver',position:31,duration:185},
        tyres:{FL:2.2,FR:2.3},tyreTemps:{FL:36,FR:38},pUnit:'bar',tUnit:'F',modeKey:'sportplus',torque:398,boost:1.2,
        driveTrip:{totalKm:30102,tripKm:14.8,unit:'km/L',average:9.2,fill:.31}};
    input.assisted=lib('cluster_lead').assisted({speed:100,lead:{distance:22},accSymbol:true,gapBars:3,cruise:{state:'on',speed:120}});
    scene.update(Object.assign({}, input, {trackData:{peaks:[330,510,2]}}));
    assert.deepStrictEqual(scene.peaks,[510,330,29.0076]);
    scene.update({trackData:{peaks:[0,0,0]}});
    assert.deepStrictEqual(scene.peaks,[0,0,0]);
    const seen=[];
    for (const page of adapter.pages) {
        assert.strictEqual(scene.page,page);
        scene.update(input);
        assert.ok(scene.cache.velocity.value.indexOf('102')>=0);
        assert.strictEqual(scene.cache.gear.value,'4');
        for(const region of scene.regions) {
            const {x,y,w,h}=region.rect;
            assert.ok(x>=0 && y>=0 && x+w<=1920 && y+h<=720);
        }
        const cv=scene.preview();
        const start=(265*cv.w+1001)*4;
        seen.push(Buffer.from(cv.d.buffer).slice(start,start+280*cv.w*4).toString('base64').slice(0,80));
        if(page==='map'){
            scene.update(Object.assign({},input,{mapLive:true}));
            assert.deepStrictEqual(scene.mapWindow,adapter.mapRect);
        }
        scene.update({});
        scene.next();
    }
    assert.strictEqual(scene.page,'default');
    assert.strictEqual(new Scene(adapter,settings).page,'default');
    assert.ok(new Set(seen).size>1);
    scene.update(input);
    scene.update(input);
    assert.strictEqual(scene.regions.length,0);
    prefs.bcWidgets['id8-m']={start:'setup',remember:false,order:['setup','media'],off:['tyres']};
    scene.refresh(false);
    assert.strictEqual(scene.page,'setup');
    scene.next();
    assert.strictEqual(scene.page,'media');
    assert.strictEqual(new Scene(adapter,settings).page,'setup');
    const cover=lib('id8_cover');
    const tile=new (lib('kit/canvas').Canvas)(32,32);
    tile.clear('#fb3644');
    const art=cover.album('data:image/png;base64,'+tile.png().toString('base64'));
    assert.ok(art && art.d[0]===251 && art.d[1]===54);
    const coverURL='data:image/png;base64,'+tile.png().toString('base64');
    scene.page='media';
    scene.update({media:{artist:'BLACKPINK'}});
    scene.update({media:{artist:'BLACKPINK',title:'Song'}});
    assert.ok(scene.regions.length,'an arriving title redraws the widget');
    scene.update({media:{artist:'BLACKPINK',title:'Song',cover:coverURL}});
    assert.ok(scene.regions.length,'a late cover with identical metadata should redraw');
    const centre=(scene.art.w*235+985)*4;
    assert.deepStrictEqual(Array.from(scene.art.d.slice(centre,centre+3)),[251,54,68]);
    scene.update({media:{artist:'BLACKPINK',title:'Song',cover:coverURL}});
    assert.strictEqual(scene.regions.length,0);
    scene.update({media:{artist:'BLACKPINK',title:'New'}});
    assert.strictEqual(scene.album,null,'no previous track cover');
    assert.strictEqual(cover.album('data:image/jpeg;base64,Zm9v'),null);
});

test('Chicane: metric readings, bounded gauges, BC memory, incremental updates', () => {
    const lib = n => require(path.join(stage, 'source/javascript', n));
    const adapter = lib('idv_catalog').findTheme('g12-chicane');
    const { Scene } = lib('idv7');
    const values = { speedCal: 2, tankLitres: 52, shiftLights: false };
    const settings = { get:k=>values[k], set:(k,v)=>{ values[k]=v; } };
    const s = new Scene(adapter, settings);
    const input = { speed: 100, fuel: 39, oil: 100, rpm: 3000, cons: 7.5, consUnit: 'L/100km',
        clock: new Date(2026, 0, 1, 9, 41), modeName: 'SPORT' };
    s.update(input);
    assert.strictEqual(s.cache.speed.value, '102');
    assert.strictEqual(s.cache.clock.value, '09:41');
    assert.strictEqual(s.fill[s.bars.findIndex(b => b.id === 'fuel-1')], 0.5);
    assert.ok(s.fill.every(v=>v>=0 && v<=1));
    s.update(input);
    assert.strictEqual(s.regions.length, 0);
    s.next(); s.next();
    assert.strictEqual(s.page,'tyres');
    assert.strictEqual(new Scene(adapter, settings).page,'tyres');
    s.update(input);
    assert.strictEqual(s.regions.length, 1);
    settings.set('bcWidgets', { 'g12-chicane': { start:'media', remember:false, off:['tyres','temps'] } });
    s.refresh(false);
    assert.strictEqual(s.page,'media');
    s.next();
    assert.strictEqual(s.page,'map');
    s.next();
    assert.strictEqual(s.page,'trip');
    s.update({ speed: null, rpm: null, fuel:null, oil:null });
    assert.strictEqual(s.cache.speed.value,'--');
    assert.ok(s.fill.every(v=>v===0));
    assert.throws(()=>require('../tools/import_idv7').compile({ schemaVersion:2 }), /unsupported display/);
});

test('gallery: original defaults, assignments, disable, back and overflow', () => {
    const { Gallery, rows, themes } = require(path.join(stage, 'source/javascript/gallery.js'));
    const { Recorder, setImage } = require(path.join(stage, 'source/javascript/kit/record.js'));
    const data = {};
    H.APP.settings.forEach(s => { data[s.key] = s.default; });
    assert.ok(rows.every(r => data[r[0]] === 'factory'));
    data.clusterFamily = 'classic';
    let on = false, tab = null;
    const page = new Gallery({ get: k => data[k], set: (k, v) => { data[k] = v; } }, () => {},
        id => { tab = id; }, { on: () => on, set: value => { on = value; } });
    function hit(key) {
        const cv = new Recorder(1600, 520);
        page.draw(cv, setImage, 'Display off');
        const btn = cv.targets.find(t => t.key === key);
        assert.ok(btn, key);
        btn.run();
    }
    hit('power');
    assert.strictEqual(on, true);
    hit('power');
    assert.strictEqual(on, false);
    hit('look:mtrack');
    hit('apply:modeSport');
    hit('apply:modeSportPlus');
    hit('apply:modeEcoInd');
    assert.strictEqual(data.modeEcoInd,'mtrack');
    assert.strictEqual(data.modeEcoPro,'factory');
    assert.strictEqual(data.clusterFamily, 'auto');
    hit('back');
    hit('overview');
    hit('disable:modeSport');
    hit('disable:modeEcoInd');
    assert.strictEqual(data.modeEcoInd,'factory');
    assert.strictEqual(data.modeSport, 'factory');
    assert.strictEqual(data.modeSportPlus, 'mtrack');
    assert.strictEqual(on, false);
    hit('overviewBack');
    hit('look:ID8');
    hit('apply:modeSport');
    assert.strictEqual(data.modeSport, 'ID8');
    hit('off:modeSport');
    assert.strictEqual(data.modeSport, 'factory');
    assert.strictEqual(data.modeSportPlus, 'mtrack');
    hit('back');
    hit('look:mtrack');
    hit('trackSettings');
    hit('more');
    const choices = new Recorder(1600, 520);
    page.draw(choices, setImage, 'Display off');
    const controls=choices.targets.map(q=>q.key);
    assert.ok(controls.includes('track:bc') && controls.includes('track:diag') && controls.includes('moreBack'));
    hit('track:preview');
    hit('moreBack');
    assert.strictEqual(tab, 'preview');
    const tabs = require(path.join(stage, 'source/javascript/mt_page.js')).TABS;
    assert.ok(!tabs.some(t => t[0] === 'about' || t[0] === 'home'));
    hit('toggle:dist');
    hit('up:performance');
    hit('default:performance');
    hit('remember');
    assert.strictEqual(data.bcPage_dist, false);
    assert.strictEqual(data.mtWidgets.start, 'performance');
    assert.strictEqual(data.mtWidgets.order[4], 'performance');
    assert.strictEqual(data.mtWidgets.remember, false);
    hit('modes');
    hit('back');
    for (const t of themes.slice(1, 8)) {
        hit('look:' + t.id);
        hit('widgets');
        hit('more');
        hit('option:route');
        assert.strictEqual(data.themeOptions[t.id].route,false);
        hit('moreBack');
        hit('default:cons');
        hit('toggle:media');
        hit('up:cons');
        hit('remember');
        hit('modes');
        hit('back');
    }
    assert.strictEqual(Object.keys(data.bcWidgets).length, 7);
    hit('look:ID8M');
    hit('widgets');
    hit('toggle:media');
    hit('down:cons');
    assert.deepStrictEqual(data.bcWidgets.id8m.off, []);
    assert.deepStrictEqual(data.bcWidgets.amber.off, ['media']);
    assert.strictEqual(data.bcWidgets.amber.remember, false);
    assert.strictEqual(data.bcWidgets.amber.start, 'cons');
    hit('modes');
    hit('back');
    hit('next');
    hit('look:g12-chicane');
    hit('widgets');
    hit('more');
    page.back();
    assert.ok(page.editing && !page.more);
    page.back();
    assert.ok(page.selected && !page.editing);
    page.back();
    assert.ok(!page.selected && page.page === 1);
    hit('look:g12-chicane');
    page.home();
    assert.ok(!page.selected && page.page === 0);
    hit('next');
    hit('look:id8-m');
    hit('widgets');
    hit('widgetNext');
    hit('toggle:gmeter');
    hit('default:temps');
    assert.deepStrictEqual(data.bcWidgets['id8-m'].off,['gmeter']);
    assert.strictEqual(data.bcWidgets['id8-m'].start,'temps');
    hit('up:assisted');
    assert.strictEqual(data.bcWidgets['id8-m'].order[5],'assisted');
    hit('modes');
    page.home();
    hit('next');
    hit('look:g12-chicane');
    hit('apply:modeAdaptive');
    assert.strictEqual(data.modeAdaptive, 'g12-chicane');
    hit('widgets');
    hit('more');
    hit('option:page:map');
    assert.deepStrictEqual(data.bcWidgets['g12-chicane'].off, ['map']);
    hit('option:page:map');
    hit('moreBack');
    hit('default:tyres');
    hit('up:tyres');
    hit('toggle:media');
    hit('remember');
    assert.strictEqual(data.bcWidgets['g12-chicane'].order[1], 'tyres');
    assert.deepStrictEqual(data.bcWidgets['g12-chicane'].off, ['media']);
    hit('modes');
    hit('back');
    hit('prev');
    themes.push(Object.assign({}, themes[0], { id: 'future' }));
    try {
        hit('next');
        hit('look:future');
        assert.strictEqual(page.selected.id, 'future');
    } finally { themes.pop(); }
});

run('build.test.js').then((n) => {
    try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* tmp */ }
    process.exit(n ? 1 : 0);
});
