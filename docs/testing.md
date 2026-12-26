# Verification and performance

Run commands from the repository root after [installing the toolchain](../README.md#build-locally).

## What is exercised

| Check | Coverage |
| --- | --- |
| `npm test` | Blood type checking, unit and integration cases, a release web build, WASM interface, WebXR host tests, content, asset and link checks |
| `BLOOD_NO_VERDICT_CACHE=1 blood test game` | Rerun Blood simulations without cached test results |
| `npm run e2e` | Chromium, real pointer and touch events, a simulated Quest 3 WebXR session using IWER with independent viewer and controller pose loss and recovery, the website, both galleries, playback, captions, early taps, sound, saved gift choices, a mirror route, a weight puzzle and offline reload |
| `npm run native:test` | 2,000 native vs WASM HUD snapshots, offscreen GLES readbacks, left and right views, listener movement, hall reverb, Focus filter, channel isolation and interrupted playback |
| `npm run perf` | Two warmed tours, draw-list sizes and timings for 3,564 measured frames each in flat and simulated stereo modes |
| `npm run perf:gles` | Optional Linux two-pass GLES benchmark covering every room, with GPU completion fences |
| `npm run openxr:test` | Optional [OpenXR session check](native.md#openxr-session-check) on Linux with Monado and the simulated device driver |
| `npm run android` | ARM64 compilation and link, OpenXR loader checksum, library SONAMEs and entry points, manifest checks, ELF and ZIP alignment and APK signature validation |

The seated simulation test fires the starting revolver, drags weights, intercepts projectiles and visits all 36 rooms with their chalices. A second sweep exercises all 288 room and unupgraded daily weapon combinations from a fresh room. These tests aim precisely at visible pieces and use the regular hit tests and cooldowns. They establish paths through the puzzles. They do not measure how easily a new player will find them or promise a perfect score.

Two more campaign tours feed poses and trigger presses through the actual Blood XR input path, once seated with a right controller and once standing with a left controller. The seated tour plays the whole lesson and loads its guns by hand from the bowl. The standing tour skips the lesson and uses automatic reload. Both start at the lobby, collect the chalices, drag weights, take gifts at the lectern and finish the game. Movement tests check snap turns, cancelling teleport during pause, platform edges and the calibrated eye height after walking and landing. A survival sweep tests each layout with five extra opponents and maximum wave speed. A second run plays 76 consecutive waves to check health, gifts, district order, Keepers and reward options when upgrades reach the cap. The projectile checks compare the actual volley with the gold warnings before launch, including the moving origins and all three Keeper phases.

The [interaction tests](../game/interaction_tests.blood) switch hands, lose and regain tracking, reload with a held trigger and leave a lesson while its success message is on screen. Pause keeps the current position. A separate run after returning to the menu starts at the last calibration. Another test plays 36 six-room Arcade courses, reaching all six Keepers while a Campaign reward is pending, then checks that the original choices and score survive.

The [route tests](../game/route_tests.blood) reconstruct the visible endpoints from the beam transforms and compare them with fired shots at mirror edges, through glass and across split paths. They also check moving targets, spent prisms, bolt interception, reduced motion and the angular width of a crossing in performance mode.

The [weapon tests](../game/weapon_tests.blood) verify base and upgraded piercing, pellet counts, splash radius, dart timing after a magazine extension or a refund, arc damage and charged shots. Afterlife must preserve overlapping delayed shots at maximum fire rate and grant at most one accuracy credit per trigger pull.

The dare test searches weapons, timing and routes until it meets each of the 36 dares. The star test checks that every chamber can earn three stars without drafted gifts. The reference run used Vesper, with its two permanent upgrades after five rooms. A separate sweep plays 365 complete UTC daily courses from 13 December 2026 through 12 December 2027, carrying health, gifts and locked equipment between rooms. A checkpoint test reloads before and after each campaign choice through the finale and checks that banked rewards stay unchanged.

For a balance check, `blood test game -k "keeper timing" --show-output` varies aim within a disk about three degrees across its radius, samples positions ten times a second, delays consecutive trigger pulls by about 0.9 seconds and overlooks roughly 42% of volleys. It runs 12 deterministic samples per Keeper and difficulty. This is a regression check on the reaction windows. The test already knows the puzzles, so its success rates are unsuitable as player statistics.

For browser screenshots, set `CAPTURE=1` before `npm run e2e`. Use `SECTIONS=overview,gameplay,arsenal,worlds,modes,how-to-play npm run screens -- 1440x900 390x844` for a responsive review. Captures and logs stay under `reports/`. Browser tests use a fresh temporary server per fixture. To test the deployed site with no game instrumentation, set `LIVE_URL=https://nearbycoder.github.io/veinshot/` when running `node --test tests/site.e2e.mjs`.

## Reproducibility

Release compiles get a fresh Blood database. This prevents the sequence of earlier edits in an incremental check database from influencing optimized function order. CI builds the static site twice and compares sorted SHA-256 lists of every output file. It also rebuilds and checks the portable web ZIP byte for byte. The comparison assumes the same compiler, linker and Node versions. The release website ZIP uses the Ubuntu CI build with LLVM 19. Other versions of wasm-ld can change the binary layout and its cache key. Development APK signatures depend on a local test key, so compare APK checksums against the published files from a specific release.

## Reference CPU pass

A Linux development run on an AMD Ryzen 9 8945HS, Node 26.10.0, Blood 0.0.19, release WASM produced the following sample. Rerun on the target machine after significant changes. The script excludes GPU submission, fill, compositor latency and audio. The clocks below describe CPU work in the host and Blood. They cannot predict device FPS.

| Sample | Frame p50 | p95 | p99 | Peak draw groups | Peak triangles | WASM memory after both tours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Flat | 0.079 ms | 0.094 ms | 0.104 ms | 66 | 96,104 | 3.938 MiB |
| Stereo | 0.052 ms | 0.059 ms | 0.067 ms | 83 | 121,482 | 3.938 MiB |
| v1.0.0, flat | 0.071 ms | 0.081 ms | 0.107 ms | 61 | 82,262 | 3.625 MiB |
| v1.0.0, stereo | 0.046 ms | 0.054 ms | 0.066 ms | 70 | 96,556 | 3.625 MiB |

These are the middle of three runs, alternating the two builds. The unit tests fail above 99 draw groups, 1,699 instances or 134,999 triangles.

The [runtime tests](../tests/runtime.test.mjs) also check those budgets with both controllers visible, a Volta aimed at mirrors and Keepers, and frame intervals varying from 11 to 69 ms. They repeat the route and check for WASM memory growth after warm-up.

Use `/play/?go=campaign&stats` for the browser's diagnostic overlay. It shows the observed animation callback rate, draw groups, triangles and module memory on the page. The headset compositor may report different rates. Use runtime profiling tools for device measurements.

## Reference GLES pass

After the [native prerequisites](native.md#linux-replay), run `npm run perf:gles`. The default is 36 measured frames per room after eight warm-up frames, at 1,440 square pixels per eye. The replay includes shots and advances Keeper rooms to the opening volley. Every simulation sample is checked against the web module. The timing starts after simulation and ends when both single-sample GPU passes finish. Each eye reuses the same offscreen buffer and waits for GL completion. Full raw timings are in `.work/native/pairs.csv` with room numbers from 1 to 36. The number 99 identifies warm-up samples.

Other programs on a shared GPU stretch these times, so one run cannot compare two builds. The comparison below alternates the builds five times at `EYE_SIZE=2048 EYE_FRAMES=10` on a Linux Radeon 780M, giving 1,800 stereo pairs each. It takes each chamber's tenth percentile, which other work rarely touches, and averages the 36 chambers.

| Build | Mean of chambers | Slowest chamber |
| --- | ---: | ---: |
| v1.0.0 | 3.60 ms | 4.05 ms |
| Current | 3.63 ms | 4.33 ms |

This is a local regression baseline. It excludes headset composition, audio, hardware tracking, mobile thermal limits and the mobile multiview path. Do not convert the numbers to a predicted Quest frame rate.

## Physical device checklist

**Pending on Quest 3, Quest 3S and Android XR hardware.** Test the browser and native paths independently. Record device, runtime/browser version, build commit, actual display rate, settings, input profiles, battery and thermal conditions.

1. Start seated. Check eye height, text legibility, stereo alignment, clear view of the closest low targets, comfortable reach to the rack and the bowl, rail height and recenter. Check both gun hands.
2. Play the lesson with controllers and again with bare hands. Check that taking a charge and touching it to the gun feels reliable. Then shoot a chalice, reload, grip a weight, pause, resume and switch weapons. Check profile changes, focus loss, disconnected controllers and a move between hands and controllers.
   With smooth movement and a left-handed gun, hold the left stick forward. If the controller loses both poses while connected, movement must stop. Pull the trigger during the gap and keep holding it. Movement should resume when tracking returns. Firing must wait for a release and a fresh press.
3. When hands are available, test menu pinches, drag and release, off-hand focus and loss of tracking during a charge. Verify that a release after tracking loss never fires the lance.
4. With adequate clear space, try standing, physical leaning, snap turns and optional teleport. Recenter after moving. Check comfort vignette, large HUD, reduced motion, flash suppression and strong aim assist.
5. Compare audio left/right position when turning. Check background, resume, independent master, music, effects and spotter levels, re-entry to XR and persistent saves after cold launch. Interrupt a spoken cue and verify it stays stopped. With sound muted, check the plaque and the victory board.
6. Test repeating bursts in Bad chemistry, a long survival wave and Saint Vey's final phase. Record CPU/GPU frame-time percentiles, dropped or reprojection frames and memory over a sustained session. At 90 Hz the total frame budget is about 11.1 ms. Check thermal stability before reporting that rate.
7. Confirm a first-time player can find the campaign, learn the mirror, move the first weight and recognize when the boss is vulnerable. Include observed confusion and the time to the first successful shot in a report.
