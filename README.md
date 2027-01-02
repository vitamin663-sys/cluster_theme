# Cluster Theme

**Status: 0.30.10, bench only.** This fork combines [Neskuchno](https://github.com/sargsyanvlad/neskuchno) and [M Track Custom 0.6.4](https://github.com/vitamin663-sys/BMW-Apps) by vitamin663-sys, based on markwwd's M Track. See licenses/mtrack and the app NOTICE.

## ID8 M · 0.30.6

BC opens and closes the centre in 300 ms. Only the widget fades out and back in (200 ms each way). To use the 0.30.5 display path, switch off **ID8 M / BC fade and moving dials** in All settings, then Hide and Show while parked. Vehicle verification is pending.

## ID8 M · 0.30.5

The 816 × 464 map window follows the gauges and fades at the edges. The next-turn card stays in front. The two RPM light banks use independent anchors. The media page also reads current phone metadata and cover images. The optional gearbox oil reader is restricted to two fixed temperature reads and falls back to BasicDataSet. Check service availability in the log.

Overlapping BC stalk reports count once. ID8 M submits each selected page in order when the socket drains. Background changes compare the composed panel against the last upload. Bench only.

## ID8 M · 0.30.3

The dial shader now handles instruments only. The head unit draws the selected BC page with its own background and sends changed regions. Rapid presses count every selection while queued redraws collapse to the last one. The KOMBI restart reported on 0.30.2 still needs diagnosis. Bench testing only.

## ID8 M · 0.30.2

The gauges and BC widgets are 5% larger. The bottom row leaves the BMW gear visible. Use the shared M Track and ID8 M gear position setting to align the opening with the car. The map stays quiet while waiting for a signal.

ID8 M draws the full turn arrows and Korean road names, song titles and artists. Trip uses the same BC1 average and unit setting as M Track Custom. Temperatures shows engine oil, coolant and transmission oil. The dedicated intake sensor request has been removed.

## ID8 M · 0.30.1

The live renderer reuses v34 artwork and sends changing values for the speed and RPM gauges. RPM smoothing applies to the gauge while shift lights follow the current reading. Sport, G-meter and driving assistance update only the changing parts of the display. Frame rate and map startup still need verification in the car.

## Shared vehicle data · 0.30.0

The common receiver owns one subscription per vehicle field across themes. M Track uses the same controller and panel timer. Select M Track in the theme gallery to manage BC pages and open More settings for its appearance, shift lights, layout, preview or diagnostics. Common settings controls units, engine limits and the BC button. Existing profiles are preserved.

## ID8 M

The 1920 × 720 face and BC artwork are generated from the local v34 preview. To refresh them, run `node tools/import_id8.js /path/to/G87-v34.html /path/to/headless_shell` from the repository with the existing artwork module in place. The export retains supplemental live symbols and strips sample readings. The car loads the generated artwork and draws live values with the native renderer.

Select **Next → ID8 M** on the second gallery page. Keep the cluster family on Auto, assign a driving mode and use the common power control. The original ID8 Sport entry and all existing mode assignments are preserved.

**BC widgets** lets you reorder, enable, choose a start page and remember the last page. The Widgets button switches between two lists. Pages are Default, Tyres, Map, Media, Sport display, Trip, Assisted View, G-Meter, Setup and Temperatures. Map uses the existing map host and needs an active map source. Route guidance follows the common switch and the theme override. CarPlay / BMW turn details and media artwork depend on the provider.

ID8 M uses the live renderer and the same vehicle receivers as the rest of Cluster Theme. The widget values depend on installed options and the MGU catalogue. Torque and RPM give calculated PS. The Assisted View shows one lane. A detected vehicle is positioned by the measured time gap while moving. The four green blocks follow the car's setting, even without a target. Their scale (1.0, 1.4, 1.8, 2.2 seconds) is provisional pending G29 measurement. It is a display scale only. No steering, throttle or braking commands are sent.

Inspect parking and brake indicators, shift programme, speed units, BMW warnings, theme handoff and native map availability while parked. This build has only been exercised with the bench renderer.

Install cluster_theme through MGU Store. Disable other cluster apps and their automatic startup first. Test only when parked. See docs/PARKED_TEST_PLAN.md for the original themes. No on-car verification of this fork.

- Turn signals use read-only notifications from BMW Light (active function and lamp phase) with CDS2 as a backup phase source. With a custom theme active, the gallery header shows the sampled arrows. The shared cluster input exposes turnSignals.left and turnSignals.right for each lit phase. Both arrows light for hazards. Missing direction or stale lamp data leaves the arrows off. The standalone ID8 M preview accepts the same notifications for bench playback and has no direct connection to the car. Signal references are in [Redline](https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/apps/redline/hud-signals.js).
- Common settings > ACC / Driving Assistant defaults to Full screen. Keep custom keeps the theme visible for the assisted driving view. Other warnings and BMW display requests can still take priority.
- Back returns to the previous page. Home opens the first gallery page.
- Common settings > BMW notifications defaults to Full screen. Overlay exposes the native bottom Check Control area while the cluster reports a displayed message. Red warnings and separate pop-ups retain priority. Test while parked and use Full screen if any message is clipped or missing.
- More settings provides theme-specific controls. Chicane adds a central BC Map page using the Horizon map host. A separate map source is required.
- Chicane by Raslin777 is on gallery page 2. See [IDV7 import and limits](docs/IDV7.md) for the CC BY 4.0 source, changes and supported Studio features.
- Open Driving modes next to Common settings to review all assignments and disable individual modes. Disabled entries use BMW original.
- Select a theme, then Apply for each driving mode. Disable restores BMW original for that row. All modes and the no-signal fallback default to BMW original. Assignments enable By driving mode. On systems without interactive images use All settings > Cluster selection > By driving mode and the Look / entries.
- Use the gallery switch or App ON / App OFF across themes. App OFF restores BMW original and suspends automatic display across restarts until App ON succeeds. The settings remain accessible. More settings opens Theme preview directly. Show automatically when drive-ready is off by default. Changes take effect without restarting. Signal readiness and warning checks can delay display.
- Select a theme and open its settings. All nine themes save their own BC page order, enabled pages, default and last-page preference. Leave one page enabled to pin it. Turning off memory restores the default on theme entry. For the seven original themes enable Info and BC button in All settings. M Track uses its six BC pages when More settings > BC layout > BC button is set to M Track BC panel. Use Common settings on the gallery for shared controls including units, tank size, brightness, RPM and shift lights.
- Unprefixed settings apply across compatible layouts. These include brightness, night dimming, pressure and economy units, speed calibration, tank litres (default 83, set your own capacity), RPM scale and redline, cold-engine limits and shift cues. A layout without a given gauge keeps its own design. Fixed dial markings retain their original scales.
- NSK and MT labels identify family-specific controls. The original map and route cards stay with Neskuchno. M Track keeps its own BC layout and diagnostics. Set fuel tank size before using fuel gauges. The app has its own settings file.

## Upstream documentation for the seven Neskuchno looks

# Neskuchno

*"Neskuchno" is the Russian "нескучно", "not boring".*

A custom instrument-cluster app for the BMW G05 X5 (iDrive 7) with seven looks, drawn on the 1920x720 cluster panel through
cluster-render (the cluster service of the idrive-apps project) and installed by mgu Store. Russian summary: [README.ru.md](README.ru.md).

> **Unofficial.** An independent hobby project, not affiliated with, endorsed by or connected to BMW AG. BMW and the names of its models are trademarks of their owners and are used here only to say which car this is for.

> **Upstream status: 0.24.0, not verified on a car.** Everything here was built and tested on the bench: a mock of the cluster-render socket, the mgu kit's stub head unit, and
> a software WebGL renderer that draws the app's real shaders. The pictures in `preview/` are not photos of a car. What must be checked on the car, and in what
> order, is in [docs/PARKED_TEST_PLAN.md](docs/PARKED_TEST_PLAN.md). Read [docs/SAFETY.md](docs/SAFETY.md) before the first Show.
>
> **What the car has shown so far:** 0.2.0 blanked the whole cluster about 1.5 s after its first Show. 0.2.1 (a much lighter ribbon shader) ran once, parked, for about 18 s and
> did not blank it. 0.3.0 fixed what that run showed (windows with bits of BMW's gauges, a dead right ribbon, an unreadable LIMIT line, BMW's media / tyre / trip widget gone);
> 0.3.0 to 0.8.0 have not been run on the car; 0.9.0 ran once, standing in D (one photo, the cluster not blanked); 0.9.1 to 0.9.5 not yet; 0.9.6 or 0.9.7 ran parked on Dec 7 (M, every reading shown, the cluster not blanked);
> 0.9.15's route card showed CarPlay's turns in the widget (Dec 9, the owner's word; no photo yet). 0.12.2 ran on Dec 10, standing in D during a CarPlay route (ID8 and LENS, a look taken out in 0.19.2; two photos, the cluster not blanked), AMBER on Dec 11 (one photo). On Dec 29 the owner reported of several looks on the car that BMW's PARK, AUTO H and lane departure lamps and the top of its messages were covered by our layers; 0.23.1 is made to leave the lamps free, 0.24.0 to draw the messages on our looks.
> If the cluster goes dark, press Hide, wait, and report.

![M, the default look and the car's Sport: this app's real shaders in a software renderer](preview/m_drive.png)

(This app's real shaders in a software renderer, not a photo of a car. Open `preview/index.html` for every scene. What still differs from the APEX prototype the
ribbons come from is listed in [STATUS.md](STATUS.md).)

## What it does

| Mode | Look | Follows the car's drive mode |
|---|---|---|
| M | the M cars' own cluster, redrawn Dec 5 2026 after the owner's ID7 Sport picture: two mirrored boomerang rev counters 0-8 (brushed bands in a white rim, lit to the rpm with a red bar, the red end and amber under it), the squared numerals, `6D` big over a rail and the speed; its readings rearranged in 0.21.0 after the owner's photo of an M car's cluster: corner arcs with a needle for the fuel (left) and the coolant (right); in the left wing the oil's temperature and the turbo's boost, each a number over a bar; in the right one, a page at a time since 0.22.0, the trip (its time, length and average speed), now playing, the current consumption (its number over a bar, the average under it) or the tyres (no M logo) | Sport, Sport+ (since Dec 7 2026, when SPORT went); the default and the fallback (and the car's Comfort on a service without text layers) |
| ID8 | the curved-display cluster in Neskuchno's own drawing (0.9.0; larger since Dec 6 2026): two glass chevrons at the sides, the speed lit along the left edge, the rpm along the right, a faint triangle mesh behind the big speed, the gear in the right chevron, the temperatures in the left one | by hand only |
| ID8 SPORT | a sport version (0.9.0; the plate 1.12 times as large since Dec 7 2026; every piece redrawn in detail in 0.20.0): a wide arrow of blue engraved glass with the whole car seen from above, its tyres' pressures and temperatures on leaders round it, a red stripe breaking up into lines, the gear on a dark band over the speed, a tall slanted rev bar lit red, the power and the torque, segmented coolant and fuel gauges | Comfort, Comfort+, Individual, Eco Pro, Adaptive (since Dec 5 2026, the owner's choice) |
| CURVE | (0.10.0) after the owner's picture of BMW's curved-display cluster, as close as Neskuchno's own drawing goes: two silver-edged glass chevrons, the speed 0-220 on the left one (its band lit from the foot to the speed, a flare where the light ends; the glass lit below a fixed cut, a pale beam in it, as the picture), the rpm 0-8 on the right one (red from the car's limit), the drive mode in a blue box at its foot; the speed big with km/h right of the left chevron, `D` (or `S4` / `M4`) left of the right one, the numerals, the speed and the gear in the picture's thin round type (Inter Light); a lattice round the cover; in the middle now playing (a cover tile, the title in amber, the artist), BC: the consumption now / tyres / trip. Differs from the picture: the drive mode's name lies flat (text layers are not turned), the rpm where the picture has ePower %, no song progress (the car sends none), a generic cover tile (no album art), the speed about 30 px further right | by hand only |
| AMBER | (0.12.0) after the owner's pictures of a lens-shaped BMW cluster, in Neskuchno's own drawing: the two dials are one glass outline with a notch between them (measured from the picture), the speed 0-260 round the left lobe (20 apart to 60, 40 after, as the picture), the rpm 0-7 round the right one (red from the car's limit); the glass lit amber near the value, with a flare and a thin cream beam into the dial, warm ticks; a night road with dashed lanes and a car from behind between the dials, a warm sky over the hills; the speed big with km/h under it, `D` (or `S4` / `M4`) and the drive mode in the right lobe, the widget over it (the tyres; BC: the trip, now playing, the consumption now); under the dials the fuel bar (no range since 0.17.3: BMW's strip shows it) and the coolant over its bar, the assistants in the box under the road. Not drawn: the picture's clock, outside temperature and BMW logo (the cowl, BMW's mark), its photo of an X5 (a car of Neskuchno's own drawing, no badge). LENS (0.11.0, the same dials in white and blue light) went in 0.19.2, on the owner's word | by hand only |
| HORIZON | (0.15.0) Neskuchno's own design, the owner's pick of three new concepts: the rpm as dawn on a curved horizon, the light spreading from the middle both ways (red past the predicted limit), the scale 1-7 mirrored under the line; the speed big over it as the sun, the gear beside it (D6), the drive mode under it; on the left the trip card (its length, time and average speed; since 0.17.3, 0.17.2's range card before), the route card in its place during a route; the widget (now playing, the consumption now, the tyres) on the right; the coolant, the oil, the power and the torque in a row under the horizon, each over a thin bar | by hand only |
| POKER | (0.16.0; since 0.18.0 redrawn after the owner's picture of a poker-chip cluster) two dials on black, each ringed with eight ivory chips: the speedometer 0-260 with a red band to the speed, the rev counter 0-7 with a bronze band to the rpm (red past the predicted limit), ticks, numerals and a glowing needle; the speed and km/h in the left dial, the gear and x1000 rpm or READY / OFF in the right; the drive mode in a red hexagonal box between them; three cards under it (the oil, the boost, the coolant, each with a bar), BC turns them to the trip, now playing or the consumption now; the row: the fuel's bar, the sign, the lane keeping, the car on the road, the tyres. Not drawn: the picture's clock, outside temperature and range (BMW's strip shows them), its logos | by hand only |

Every look shows the car's own drive mode (COMFORT, INDIVIDUAL, ECO PRO, SPORT PLUS ...) and `· S` / `· M` when the gearbox is in its sport / manual programme (0.7.0).
ID8, ID8 SPORT, CURVE, AMBER, HORIZON and POKER need a cluster-render that draws text layers (0.8.11+): their numerals and readings are text; without them the app shows M instead.

- Always on screen: the speed, the rpm on the look's own rev counter, the gear with the D / M / S selector, the coolant and oil temperatures, the car's drive mode.
- **Info block** (0.3.0) under the speed: average consumption (the range until 0.17.3: BMW's strip under the panel shows it, so no look shows it twice), the four tyre pressures in the car's unit, and now playing (title and artist, Latin or Cyrillic) or,
  when nothing plays, the trip. BMW's own widget with this data is taken off screen by the cluster while the panel is up, so the block redraws it from the car's signals,
  with the service's text layers. A dash where there is no data.
- **The widget on the right, as the G05's own cluster** (0.9.12): every look keeps its on-board computer widget right of the middle, where BMW puts it.
  ID8: one card in the right chevron (the gear moved beside the speed); ID8 SPORT: in the plate's left part (0.14.0);
  M: its right wing.
- **Pages on the BC button** (0.9.4; the lists since 0.9.12): a short press of BC on the left stalk turns the shown look's widget to its next page; a longer hold is BMW's.
  Since 0.23.0 every look has the pages made for M in 0.22.0, one thing at a time: the trip (its length, time, average speed), now playing (a long
  title in two lines), the current fuel consumption (the number, a bar with a mark at the average, the average) and the tyres (pressures and temperatures).
  M: trip / now playing / consumption / tyres; ID8 the same and then nothing; ID8 SPORT and AMBER: tyres / trip / now playing / consumption;
  CURVE: now playing / consumption / tyres / trip; HORIZON: now playing / consumption / tyres (the trip always on its left);
  POKER: its three gauges / trip / now playing / consumption (the tyres always in its row).
  Small dots show the page for a moment after a press. Each look keeps its page across restarts; setting
  `bcButton` turns it off. Read only: the press is read from the stalk's switches (the car sent it on Dec 7 2026; every raw value is logged).
- **The route card** (0.9.10): during a CarPlay route (or BMW's own) each look shows the next turn: an arrow, what to do, the distance as the
  car writes it, a bar over the last kilometre, the street. Since 0.17.0 the card stays in a place of its own in every look (M and ID8 under the
  speed, ID8 SPORT in the plate's top band, CURVE under its widget, AMBER over the road, HORIZON on the left,
  POKER over its drive mode's box) while BC turns the widget's pages; before, it was a page of the widget in most looks. The turn is read by one question to the car's guidance list
  (`GuidanceEventList.queryContent`, a read that changes nothing, allowed by the owner). 0.9.12 and 0.9.13 drew no arrows on the car (Dec 8 2026): the Log view showed the car refusing
  the question for one kind of event its firmware does not know (`INCLUDE_ALONG_MAIN_ROAD`); 0.9.15 asks without a kind the car refuses
  (the Log view's key lines show each step), and **with 0.9.15 the arrows showed on the car** (Dec 9 2026, the owner's word; the turn and distance against the phone not reported yet). Setting `route`. CURVE and AMBER show it in their middle.
- **READY and OFF in the tachometer** (0.9.11), as BMW's own cluster: READY while Auto Start/Stop has the engine stopped, OFF with the ignition on and the
  engine off, in place of the rev counter's unit (ID8: under the gear). From the vehicle state and the rpm the app reads already; not yet seen on this car.
- **The log as QR codes** (0.9.8; 0.9.9: the key lines in full first, one photo read by eye): Log on the app page then shows the app's log, newest first, as QR codes, two a screen; photos of the screens are read back
  with `tools/read_log_qr.py` (`pip install pillow zxing-cpp`; `python3 -I tools/read_log_qr.py photos/ -o log.txt`). Each code is plain text.
- **Warm-up line** (0.8.0) under the LIMIT chip: `WARM-UP · 12 MIN LEFT` while the oil (and the gearbox oil, when the car
  sends it) warms up, from the rate it warms at; `READY` when it is warm (where the cold-oil limit ends, 83 °C at a 6500 ceiling; a tick on the oil bar marks it).
  In P after a hard drive, `TURBO COOL-DOWN · 1:58`: an estimate from the load, advice only. Setting `warmup`.
- **Designs** (setting `design`): Neon (the default since 0.6.0: glowing), Bold (easiest to read), Classic and APEX (closest to the prototype), over the same layout. Nothing overlaps anything
  in any mode or design (`test/layout.test.js`).
- **Gives way to BMW's pop-ups**: while the cluster shows a pop-up of its own, every layer of Neskuchno turns see-through, and comes back 1.5 s after it.
- **Cruise control, the speed limit and lane keeping** (0.9.0): the set speed (green while the cruise control holds it, grey in standby, white with a stop bar
  for the speed limiter), a round sign with the limit the car shows and the lane keeping (a steering wheel between two lane lines, green or grey as the car's
  own), on every look, from the car's display data (read only; not verified on the car yet; while the car warns, Neskuchno shows nothing of its own). **Gives way to BMW's assisted driving view** (setting
  `assistView`): while BMW shows its lanes, steering wheel and distance view, Neskuchno turns see-through, so lane keeping shows as BMW draws it.
- The look grew out of the APEX web prototype's (its ribbons, plates, lit segments and ticks, numerals, the dark vignetted floor). Since 0.9.6 there are no ribbons:
  every look draws with layers of its own, and between modes one look fades into the other in 1.1 s (every frame stays out of BMW's zones).
- **Mode follows the car's drive mode** where the car sends one; otherwise (or on your choice) the look you pick on the app page.
- **A look picker on the app page** (0.9.13): a picture of each look (AUTO, M, ID8 SPORT, CURVE, ID8, AMBER, HORIZON, POKER) and the status card, a grid of five by two; a tap on a picture, or the
  iDrive controller, chooses it, and a look shown morphs to it at once. Where taps do not reach the page (no renderer) the **Mode** button goes round them.
- **Predicted redline**: an amber strip on the tach that comes down when the oil is cold or very hot, with a small `LIMIT 4250 COLD OIL` line under the rpm. It is advisory only; BMW's own limiter is untouched.
- **Shift cue** (M, ID8 SPORT): the lit rpm flashes towards white at the (predicted) redline in a forward gear; ID8 SPORT's bar brightens 400 rpm before it already (a setting).
- **Start-up animation**: a light sweep, the dials draw in; the needle sweeps once, only when the car is verified parked (speed 0, P).
- **Day / night**: dims with the car's own signal.
- A missing or stale reading is never shown as a number: dashes, an empty dim track, `NO DATA`.
- The speed's numeral is the car's own value to the whole km/h. The rpm's and the speed's bars and needles run through the car's samples (0.16.2), about one sample behind.

## What it does not do

It writes nothing to the car and adds no warnings, telltales or messages of its own; a message the car shows (Check Control) it says again in the car's own words. It keeps its readings out of BMW's own zones (the top cowl, the
AUTO H / PARK corner, the bottom telltale strip), and it never paints the bottom strip, but for the lower half of BMW's own message box while its message stands on the look. Since 0.23.1 it paints nothing either where BMW's cluster
lights its lamps (both upper sides: AUTO H, PARK, the lane departure warning, the brake's). Since 0.24.0 BMW's messages
("Door open", "Outside temperature below 3") are read from the car and drawn on every look as a card at the bottom middle; one without words is left to BMW's
own cluster, our layers step aside. Whether this car sends them is not verified (0.3.0 to 0.23.0 covered the lamps and half of each message on the car: do not
drive with those versions). See [docs/SAFETY.md](docs/SAFETY.md).

## Install (mgu Store)

You need cluster-render **0.8.18 or newer** and mgu Store.
1. In mgu Store add a source with this repository (or put the folder in a repository of your own and add that).
2. Install **Neskuchno**. The Store builds it on the car with the real `oap-sdk`. This machine has no `oap-sdk`, so no package is shipped: the repository
   is the source, in the layout the kit expects (`mgu-repo.json`, `apps/neskuchno/`, `shared/`, `kit/`).
3. Open the app. It starts **OFF** after every boot (0.17.0: unless the setting **Show by itself** is on, off by default: then it shows once the car is
   ready, again after the car was switched off and on, never after your Hide until then; a failure turns the setting off again). **Show** draws Neskuchno on the cluster, **Hide** gives BMW's own cluster back at once, a tap on a look's
   picture chooses it (AUTO or one of the eight; **Mode** goes round them where taps do not reach the page), **All settings** has the rest.

Then follow `docs/PARKED_TEST_PLAN.md`, parked, before using it on the road.

### Settings
Show by itself whenever the car is ready (0.17.0, off by default), mode follows (car / my choice), my look, design, day / night (auto / day / night), brightness (40-100 %),
tachometer maximum (6000 / 7000 / 8000), redline (advisory) 5500-7000, predictive redline, the warm-up line, the widgets with the route card and the map,
the BC button turns the widget's pages (0.9.4), the route card (0.9.10), HORIZON's map (0.19.0, experimental, off by default), give way to BMW's pop-ups and to its
assisted driving view (0.9.0), the shift cue's margin (ID8 SPORT), play the start-up now (parked only), the render-side deadman, wait for the vehicle state. The defaults are the safe ones.

## How it works

- `shared/nsk_engine.js` connects to the cluster-render socket only when you press Show, checks the service's `hello` (iDrive 7, a 1920x720 panel, protocol 1),
  then creates 4 small assets and 2 fonts, 16 effect layers and 48 text layers (6 effect layers on a service without text layers), and pushes changed uniforms at up to 30 Hz.
  Anything unexpected drops everything and stays off (`failSafe`); since 0.17.1 also the KOMBI's display going away under its layers (the KOMBI
  restarting: cluster-render maps the same layers again when it is back), which also turns the automatic Show off.
- `shared/nsk_model.js` is pure: drive mode, readings and clock in, uniforms out. `shared/nsk_signals.js` reads six interfaces through the kit's
  `signals.watch`, nothing else, with an age limit per signal. `shared/vehicle_state.js` keeps the app from starting a layer while the car is switching on or off.
- `shaders/*.glsl` are GLSL ES 1.00, packed into `shared/nsk_shaders.js` by `tools/pack_shaders.js`; `shared/nsk_atlas.js` is the glyph atlas baked by
  `tools/bake_atlas.py` from Archivo and Jost (SIL OFL 1.1).
- Budgets (measured on the bench, see [docs/BUDGET.md](docs/BUDGET.md)): 64 of the 64 layers a client may have (0.20.0: ID8 SPORT's gauges, `isgauge`; AMBER has none of its own: it draws in M's `shift`, HORIZON's `horizon` and ID8 SPORT's `isgauge`; M's left wing draws its bars in `horizon`, 0.21.0), 4 assets and 2 fonts, 3.84 MiB pixel memory (0.10.0: CURVE's light numerals in the M font; 0.12.1: AMBER's Montserrat; 0.20.0: ID8 SPORT's slanted words), largest shader 2979 tokens (`bg`: the background with M's wings and road, HORIZON's sky, POKER's horizon), at most 8 texture reads, at most 20 uniform vectors. The ribbon shader (0.2.1's, the one that ran on the car) went in 0.9.6; the looks' own layers have not run on the KOMBI for long.

## Develop

Node 8.16.2 syntax everywhere (the head unit's version). On a machine with a recent Node and Python 3:

```
node test/run_all.js                 # model, engine (mock cluster-render), safety, kit build + stub head unit, zones (pixel check), budget
tools/make_previews.sh               # scenes -> preview/*.png, the zone check (also on 40 mid-morph scenes), the compare sheets, preview/index.html
node tools/pack_shaders.js           # after editing shaders/*.glsl
node tools/make_budget_doc.js        # regenerates docs/BUDGET.md
node tools/make_zones_svg.js         # docs/zones_1920x720.svg: the panel's native 1920 x 720 coordinates with BMW's zones, for designing a look
```
`tools/render.py` needs Playwright with Chrome (software WebGL). The compare sheets need the web prototype's reference shots (`REF_DIR`, default `/home/claude/ref_shots`); without them `make_previews.sh` leaves the old sheets alone. The kit's real build (`kit/tools/build.py`) needs `oap-sdk`; `test/build.test.js` runs it
against a stub SDK in a temporary copy to check `app.json` and the manifest, and the stub never leaves that copy.

## Licences
Our code: MIT (`LICENSE`). `shared/cluster_render_client.js`: MPL-2.0, unmodified, with its SPDX header (`licenses/MPL-2.0.txt`). `kit/`: the mgu app kit,
MIT (`licenses/MIT-mgu-app-kit.txt`); two small helpers adapted from MIT code (`licenses/MIT-bimmer-lab.txt`). Archivo and Jost (the baked glyph atlas and the info block's font), Orbitron, Saira, Inter and Montserrat (the M font): SIL OFL 1.1 (`licenses/OFL-*.txt`). See `NOTICE`.
