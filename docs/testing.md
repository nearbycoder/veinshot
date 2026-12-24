# Verification and performance

Run commands from the repository root after [installing the toolchain](../README.md#build-locally).

## What is exercised

| Check | Coverage |
| --- | --- |
| `npm test` | Blood type checking, unit and integration cases, a release web build, WASM interface, WebXR host tests, content, asset and link checks |
| `BLOOD_NO_VERDICT_CACHE=1 blood test game` | Rerun Blood simulations without cached test results |
| `npm run e2e` | Chromium, real pointer and touch events, a simulated Quest 3 WebXR session using IWER, the website, both galleries, playback, captions, early taps, sound, saved gift choices, a mirror route, a weight puzzle and offline reload |
| `npm run native:test` | 2,000 native vs WASM HUD snapshots, offscreen GLES readbacks, left and right views, listener movement and mute |
| `npm run perf` | Two warmed tours, draw-list sizes and timings for 3,564 measured frames each in flat and simulated stereo modes |
| `npm run openxr:test` | Optional [OpenXR session check](native.md#openxr-session-check) on Linux with Monado and the simulated device driver |
| `npm run android` | ARM64 compilation and link, OpenXR loader checksum, library SONAMEs and entry points, manifest checks, ELF and ZIP alignment and APK signature validation |

The seated simulation test fires the starting revolver, drags weights, intercepts projectiles and visits all 36 rooms with their chalices. A second sweep exercises all 288 room and unupgraded daily weapon combinations from a fresh room. These tests aim precisely at visible pieces and use the regular hit tests and cooldowns. They establish paths through the puzzles. They do not measure how easily a new player will find them or promise a perfect score.

The star test checks that every chamber can earn three stars without drafted gifts. The reference run used Vesper, with its two permanent upgrades after five rooms. A separate sweep plays 365 complete UTC daily courses from 13 December 2026 through 12 December 2027, carrying health, gifts and locked equipment between rooms. A checkpoint test reloads before and after each campaign choice through the finale and checks that banked rewards stay unchanged.

For a balance check, `blood test game -k "keeper timing" --show-output` varies aim within a disk about three degrees across its radius, samples positions ten times a second, delays consecutive trigger pulls by about 0.9 seconds and overlooks roughly 42% of volleys. It runs 12 deterministic samples per Keeper and difficulty. This is a regression check on the reaction windows. The test already knows the puzzles, so its success rates are unsuitable as player statistics.

For browser screenshots, set `CAPTURE=1` before `npm run e2e`. Use `SECTIONS=overview,gameplay,arsenal,worlds,modes,how-to-play npm run screens -- 1440x900 390x844` for a responsive review. Captures and logs stay under `reports/`. Browser tests use a fresh temporary server per fixture. To test the deployed site with no game instrumentation, set `LIVE_URL=https://nearbycoder.github.io/veinshot/` when running `node --test tests/site.e2e.mjs`.

## Reproducibility

Release compiles get a fresh Blood database. This prevents the sequence of earlier edits in an incremental check database from influencing optimized function order. CI builds the static site twice and compares sorted SHA-256 lists of every output file. The comparison assumes the same compiler, linker and Node versions. Development APK signatures depend on a local test key, so compare APK checksums against the published files from a specific release.

## Reference CPU pass

A Linux development run on an AMD Ryzen 9 8945HS, Node 26.10.0, Blood 0.0.19, release WASM produced the following sample. Rerun on the target machine after significant changes. The script excludes GPU submission, fill, compositor latency and audio. The clocks below describe CPU work in the host and Blood. They cannot predict device FPS.

| Sample | Frame p50 | p95 | p99 | Peak draw groups | Peak triangles | WASM memory after both tours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Flat | 0.071 ms | 0.085 ms | 0.110 ms | 61 | 82,262 | 3.625 MiB |
| Stereo | 0.044 ms | 0.056 ms | 0.077 ms | 70 | 95,822 | 3.6875 MiB |

Use `/play/?go=campaign&stats` for the browser's diagnostic overlay. It shows the observed animation callback rate, draw groups, triangles and module memory on the page. The headset compositor may report different rates. Use runtime profiling tools for device measurements.

## Physical device checklist

**Pending on Quest 3, Quest 3S and Android XR hardware.** Test the browser and native paths independently. Record device, runtime/browser version, build commit, actual display rate, settings, input profiles, battery and thermal conditions.

1. Start seated. Check eye height, text legibility, stereo alignment, clear view of the closest low targets, comfortable desk reach and recenter. Check both gun hands.
2. Enter with controllers. Shoot a chalice, reload, grip a weight, pause, resume and switch weapons. Check profile changes, focus loss, disconnected controllers and a move between hands and controllers.
3. When hands are available, test menu pinches, drag and release, off-hand focus and loss of tracking during a charge. Verify that a release after tracking loss never fires the lance.
4. With adequate clear space, try standing, physical leaning, snap turns and optional teleport. Recenter after moving. Check comfort vignette, large HUD, reduced motion, flash suppression and strong aim assist.
5. Compare audio left/right position when turning. Check background, resume, independent sound and music levels, re-entry to XR and persistent saves after cold launch.
6. Test repeating bursts in Bad chemistry, a long survival wave and Saint Vey's final phase. Record CPU/GPU frame-time percentiles, dropped or reprojection frames and memory over a sustained session. At 90 Hz the total frame budget is about 11.1 ms. Check thermal stability before reporting that rate.
7. Confirm a first-time player can find the campaign, learn the mirror, move the first weight and recognize when the boss is vulnerable. Include observed confusion and the time to the first successful shot in a report.
