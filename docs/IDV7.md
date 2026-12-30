# IDV7 Studio themes in Cluster Theme

The gallery includes [Chicane 1.0.0 by Raslin777](https://www.idv7lol.com/temas/g12-chicane/).
Its artwork and theme data are adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
See the app NOTICE. The port retains the blue/red artwork, source digit pictures and bar geometry.
It changes the units, central trip text, scale captions, clock, preview and BC controls.

## Using Chicane

On the second gallery page choose Chicane, assign a driving mode and open Chicane settings.
Trip, Consumption, Tyres, Temperatures, Now playing and Map have independent order, enablement,
default and last-page memory. The global Info and BC button switches must be on for cycling.
A short BC press advances the page when the panel is active. A long press stays with BMW.

More settings controls turn guidance and the same Map page as the BC list.
Chicane uses Horizon's map hosting protocol with a separate central window.
A compatible cluster-render and an active Maps on cluster or CarPlay Map Mirror
source are required. The next turn can appear without a map stream.
Leaving the page releases the map. Test while parked.

The displayed speed is calibrated in km/h. The left bar saturates at 240 km/h and the digits
continue past that point. The original right scale stays at 8000 rpm. RPM maximum and redline
affect the shift cues, as do cold-engine indication, shift start, shift point and flashing.
The display also uses common brightness, night controls, tank size, tyre pressure and economy units.
The clock uses 24-hour time. Missing optional data appears as dashes. The custom layer yields
to BMW for missing speed or RPM, detected messages and popups. It leaves room for the
BMW lamps and bottom strip. On-car verification of visibility and signal units is pending.
Test parked with other cluster apps disabled.

## Importing another design during development

Use the editable [Studio source](https://www.idv7lol.com/v1/themes/g12-chicane/1.0.0/theme.idv7theme).
Rebuild Chicane's data module from the repository root with

    node tools/import_idv7.js theme.idv7theme apps/cluster_theme/idv_chicane_data.js

The offline importer accepts a subset of schema 1 for a 1920 x 720 cluster-render target.
It handles same-size embedded RGBA PNGs, simple rectangles, forward vertical solid bars,
and field metadata for clock and text. It does not load signed packages at runtime.
Untrusted scripts, shaders and visibility expressions are never executed.
Unsupported effects, animation, edited images, arbitrary masks and other gauges require
additional implementation. Review every component before deploying another theme.

1. Check the design's licence and add attribution in both NOTICE files.
2. Compile its source to a unique data module. Implement the adapter's prepare, values
   and draw methods as in idv_chicane.js. Map the source units and any conditional
   images explicitly. Define supported BC page IDs and names.
3. Add the adapter and a 296 x 111 RGBA thumbnail to idv_catalog.js. Add its ID to the
   eight mode setting lists in app.json. The gallery, common controls, switch and
   BC persistence are shared. Use distinct IDs to avoid reusing another profile.
4. Exercise transitions, gauge limits, protected areas, loading, missing data and
   warning behaviour on the bench. A package built here has its own rendering and
   validation path. The original theme's signature and approval do not cover this port.
