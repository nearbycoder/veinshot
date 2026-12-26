# Architecture

## One simulation, three hosts

A frame is a set of typed arrays. The browser runs a self-contained Blood WASM module. Android links the same package as `libveinshot.so` and feeds it OpenXR views and actions. An offscreen Linux executable reads recorded packets for tests and media capture. The menu on a flat screen is HTML. The menu in a headset is Blood geometry with its own local hit plane. Both issue the same validated commands.

1. [Exports](../game/exports.blood) negotiate sizes and allocate the Blood world. Hosts exchange poses, projection matrices, hand state, time and settings using the [Blood XR ABI](../vendor/blood-xr/engine/abi/abi.blood).
2. [Game update](../game/game.blood) filters input, tracks hand ownership, aligns the rig, advances simulation, then dispatches rail, menu or weapon intent. The trigger latch prevents a held menu press from firing in a fresh room. Fast presses near the end of a cooldown retain their original ray.
3. [Run](../game/run.blood) owns the mode, room, health, gifts, score, timers, equipment and victory rules. [Commands](../game/commands.blood) guard state changes and expose the same labels to the gallery, web controls and rail. Player actions cannot reroll the current daily loadout.
4. [Ballistics](../game/ballistics.blood) uses the nearest intersection of rays with spheres, panels and bolts. Mirrors reflect the incident direction about the actual surface normal. A prism splits a ray once into two capped branches. A fixed queue resolves barrel chains one hop every 0.115 s and active flags bound repeated detonations. [Plan](../game/plan.blood) runs the same intersections without side effects to draw the route and the next blast before a shot. Pierce, blast, spread, charge, arc and echo behavior live here.
5. [Physics](../game/physics.blood) advances rails, bosses, shutters, doors, weight motion, contact and attacks. Weight motion uses substeps no longer than 1/120 second of simulation time. A bolt checks the closest point on its swept segment against the head, including both endpoints. The player can intercept a volley by shooting one bolt after unlocking Blood ward.
6. Scene assemblies are rebuilt on room boundaries. [Actors](../game/actors.blood), [weapons](../game/weapons.blood) and [effects](../game/effects.blood) update retained entities. The Blood XR world culls views and groups instances. Hosts consume draw commands and handle haptics and spatial sound.

### Coordinates and content

Distances are metres. Positive Y is up. The seated eye is at `(0,1.55,0)`, looking toward negative Z. Authoring helpers accept a positive depth. Every piece has a stable index until the next room. Switch group IDs link mechanisms. Slots stay allocated when a target breaks and can be reactivated at a Keeper phase transition. Room layouts are explicit in [chapters.blood](../game/chapters.blood). Campaign order is fixed. Arcade, survival and daily use the pure `course` function in [profile.blood](../game/profile.blood).

The native and web adapters feed the same hand representation. Flat input builds a symmetric projection with a minimum horizontal field of view. A mouse or touch ray is constructed from the same tangents and pitch. Stereo projection uses the headset's off-axis matrices. Steering the gun never steers the player's camera. The [mirror dial](../game/ballistics.blood) reflects the centre of a stationary shield across its mirror plane and intersects the resulting virtual sight line with the glass. The visual aid follows the firing hand. The original ray always determines the outcome.

The game saves the calibrated rig separately from walking and snap turns. Pause preserves both. Leaving for the lobby schedules a return to the calibrated rig before the first input frame of the next run. Physical head and hand poses still come from the current frame.

## Framework work included here

This distribution pins [Blood XR revision 5dfcc10](https://github.com/nearbycoder/blood-xr/tree/5dfcc100f41668ed5d7a519832dc43625283fdbc). Only the engine packages and host modules needed here are vendored. These are project-local extensions. No upstream merge is implied.

| Need | Implementation |
| --- | --- |
| Stop stale controller input | [Tracker](../vendor/blood-xr/engine/input/tracker.blood) requires at least one current grip or aim pose in XR. The first recovered sample restores held buttons without issuing new presses. [Locomotion](../vendor/blood-xr/engine/interact/locomotion.blood) drops the missing stick's velocity and keeps a held snap turn latched. |
| Preserve seated calibration on teleport and keep the walking boundary at floor level | [Locomotion.floor_offset](../vendor/blood-xr/engine/interact/locomotion.blood) separates the physical tracking origin from the floor. The new suspension method also cancels a pending arc and clears velocity when play stops. |
| Use host commands and read data safely after WASM memory growth | [Experience.refresh](../vendor/blood-xr/host/core.js) and [GameBridge](../web/lib/bridge.js) rebind typed views. |
| Gothic materials in both renderers | [GLSL generator](../vendor/blood-xr/host/gl/shaders.js) supplies stone, gilding, metal with a hall reflection, lit cores, blood, glass vials, panorama, water and one sprite look for fire, smoke, flashes, light shafts and stains. [Native generation](../native/generate.mjs) specializes shader keys from the live Blood material table, emits ABI constants and adapts output for an sRGB framebuffer. |
| Run a Blood XR experience without a browser on ARM64 | [NativeActivity](../native/android.c), [shared session](../native/xr.c), [input profiles](../native/actions.c), [swapchains](../native/graphics.c), [GLES](../native/renderer.c), [AAudio](../native/audio.c) and [host buffers](../native/engine.c) implement the Android path. |
| Capture and compare native and web execution without a headset | [Replay](../native/check.mjs) records action, save and frame packets. The [Linux host](../native/check.c) renders selected frames and checks the mixer. The [Monado session check](../native/session-test.c) submits actual OpenXR composition layers to a simulated headset. |

### Sound and rendering

Web Audio places effects at Blood's world-space impact positions, with HRTF for the first voices and lower-cost equal-power panning when busy. The browser unlocks audio after a gesture. Native audio mixes the same source recordings with listener-relative stereo panning and attenuation. The callback consumes queued events and predecoded PCM. Both hosts add hall reverb to placed sounds, duck the score under heavy impacts, ricochets and speech, and filter it during Focus. They share a soft peak limit and cap simultaneous one-shots at 18. The [spotter](../game/spotter.blood) chooses a single call from the current simulation events. A pause, new chamber or loss of focus clears unfinished sounds. Volume controls leave haptics and written feedback active.

The game keeps pools for beams, bolts, shards, smoke, bloodstains, spent brass, impact waves and [floating hit scores](../game/feedback.blood). The flat host preserves two ordered pointer presses between paints. Blood buffers one early shot at its original aim and drops it on weapon changes, reload or pause. Shader and mesh preparation happens at boot. Adaptive resolution is separate from simulation timing. The campaign has no forced camera motion. The marketing weapon viewer loads lazily and draws on demand. Preview stills provide a fallback if WebGL is unavailable.

The [communion rail](../game/rail.blood) holds the in-play controls in XR: a rack of owned guns, a bowl of charges and four keys. The [lesson](../game/lesson.blood) advances only on the state it asks for, never on a timer. [Dares](../game/dares.blood) are pure checks over the counters a run already keeps.

Veinshot chooses the active gun hand before testing touches on the rail. Losing that hand, changing input source or inserting a charge cancels held fire, buffered shots and lance heat. A returning controller must first report a released trigger. During practice the HUD counts the remaining and total tasks in fields 11 and 12. Loading, carrying and defending each count as one task. Scored rooms still report target counts.

## Host extensions and storage

The engine's baseline ABI remains intact. Veinshot adds `bxr_action`, `bxr_status`, `bxr_save`, `bxr_load` and `bxr_label`. Commands and status fields are defined in [commands](../game/commands.blood) and [exports](../game/exports.blood). Both hosts read 74 floats for HUD and presentation. Field 72 marks a mirror or prism layout and 73 holds the current spotter caption ID. Older 72-float callers keep their original fields. The host fetches the 128-word unsigned profile only after the revision changes. The scratch buffer is borrowed between frame operations.

| Word indices | Version 1 |
| --- | --- |
| 0 | Format tag `0x56530101` |
| 1–5 | Equipped gun, ichor, achievement bits, UTC daily date, best survival wave |
| 6–9 | Campaign, arcade, survival and daily high scores |
| 10–17 | Weapon ranks, 0–2 |
| 18–34 | Settings, with per-field bounds |
| 35–39 | Next campaign chamber index, seed, round, score and packed difficulty, oath, max hearts and pending gift |
| 40–75 | Best stars by room, 0–3 |
| 76–111 | Bit 0 chalice, bit 1 dare met |
| 112–119 | Carried campaign gift counts |
| 120–126 | Pending result card with previous score, shots, hits, injuries, stars, result flags and ichor. Word 125 keeps the chalice in bit 0, dare met in bit 1 and newly awarded in bit 2. |
| 127 | Reach (bits 0–1), rail height (bits 2–3), lesson finished (bit 4), effects attenuation (bits 5–8) and spotter attenuation (bits 9–12). Each step cuts ten percentage points. Old saves leave both at full level. |

[Campaign checkpoints](../game/checkpoint.blood) use the slots older builds left at zero. The saved frontier must match the first uncleared chamber. A malformed checkpoint is discarded separately from the profile. When a choice is pending the draft is derived again from the same seed and round. Restoring it skips all award and purchase logic. Once a gift is selected the saved checkpoint advances to the next room with that gift. The room map opens an independent run. Only clearing a new chamber can replace an unrelated campaign checkpoint.

Browser storage uses a JSON array under `veinshot.profile.v1`. Import validates type, length, tag and integer range and requests confirmation. The game bounds individual fields again. The native host writes the words to a temporary file, flushes and renames it in private app storage. These records hold progress between runs. No player identifier, sensor history, network account or analytics system is involved.

## Publishing

The build assembles a static directory and calls the compiled game to produce the website catalog. Its service worker hashes the distribution and worker template, uses a project-specific cache name, caches all game dependencies and handles audio byte ranges. It leaves film downloads on demand. Updates wait for old game tabs to close, keeping code, ABI and assets on a consistent version. The worker is registered by the game on HTTPS, or with the local `?offline` test flag.
