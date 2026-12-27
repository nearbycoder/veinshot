# Blood XR

Selected source from [Blood XR](https://github.com/nearbycoder/blood-xr/tree/5dfcc100f41668ed5d7a519832dc43625283fdbc),
pinned so Blood can resolve local workspace packages. MIT, copyright Josh Hamilton.
This distribution includes the ABI, geo, input, interaction, UI and world packages, the
WebGL 2 renderer, host core, WebXR session/input/quality helpers and B612 glyph atlas.
See [the font license](assets/font/OFL.txt). The game exports, compiler bootstrap and
Android compiler wrapper are adapted from the same revision.

## Local changes

* [host/core.js](host/core.js) exposes a refresh operation so extensions that grow WASM memory can rebind the frame views immediately.
* [host/gl/shaders.js](host/gl/shaders.js) adds the surface treatments, panorama, water and lighting used by Veinshot.
* [engine/input/tracker.blood](engine/input/tracker.blood) requires an aim or grip pose for headset controllers. Buttons held across a tracking gap resume without a new press.
* [engine/interact/locomotion.blood](engine/interact/locomotion.blood) keeps seated height calibration separate from the floor used for walking and teleporting. Its suspension API clears arcs and movement when opening menus. Losing the stick's controller stops walking or turning without rearming a snap.
* [Hand signs](engine/interact/signs.blood) distinguish fresh joint poses from poses retained during tracking loss. [Teleport](engine/interact/teleport.blood) measures the time between consecutive closed poses. A thumb that lost tracking must return upright before it can steer, even if the other hand was turning or aiming a teleport.
* [engine/world/world.blood](engine/world/world.blood) lends whole stream buffers with `[..]`. Blood 0.0.24 counts the result of `Vec.slice_mut` as borrowed until the function ends, and the world is written afterwards. Blood XR made the same change in e7ff65e.
* The font license uses LF line endings.

The [native host](../../native) and [replay tests](../../docs/native.md) live alongside the engine. The Khronos and OS adapters use the frame contract already defined in Blood XR.
