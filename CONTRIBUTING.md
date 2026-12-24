# Contributing to Veinshot

Start with [the local build](README.md#build-locally). Keep changes focused. A small, well-tested interaction or a clear device report is useful on its own.

## Working on a room

1. Pick a chamber in [chapters.blood](game/chapters.blood). The displayed room number is one greater than the internal ID. Give it one understandable goal and a short instruction that works on the in-world desk.
2. Use metres and place pieces with a positive depth. The helpers convert depth to negative Z. Keep the default eye at `(0, 1.55, 0)` in mind. A new path can reward standing or moving, but the seated player must still have a solution.
3. Check for accidental occlusion, a reachable chalice, sensible par and a way to recover from a missed throw. Verify both direct fire and the starting revolver's bank shot. Use a distinct shape as well as color to communicate state.
4. Add a test near [simulation_tests.blood](game/simulation_tests.blood). Exercise real input where the change involves timing, pinch, grip, UI or aim. The automated player must use the same actions as the human player.
5. Run `npm test`, then `npm run e2e`. Review the view on a small phone and in landscape. For a changed scene, refresh the relevant captures via [the capture guide](docs/art-direction.md).

The current save schema, map, course generator and catalog all describe six groups of six chambers. Adding a district needs a save migration and updates to those consumers.

## Engineering and art

* Keep simulation and game rules in Blood. Web and native adapters translate host input, sound and rendering. Describe changes to the frame contract in [architecture.md](docs/architecture.md).
* For a renderer change, run `npm run perf` and the [native replay](docs/native.md#linux-replay). Report draw counts, memory, frame-time percentiles and the machine used. Identify headset data separately.
* Keep a record of the source and terms of any new texture, font, sample or recording. Use material you can share in the repository. Keep session credentials, signing keys, personal saves and raw temporary captures out of commits.
* Pin dependency changes and explain what they enable. Update the vendored revision and local change notes together when syncing Blood XR.

## Reporting bugs

Include the commit or live URL, device and runtime versions, input type, seated or standing posture, mode, room, gun, reproducible steps, expected behavior and actual behavior. Include the UTC date for a daily challenge. For visual problems, attach a capture if possible. Remove any personal data from logs and images.

For a headset report, follow the [device checklist](docs/testing.md#physical-device-checklist). Be precise about whether the finding came from emulation or hardware.

## Sending changes

Open a pull request against `main`. Describe the player-visible difference, what you tested and any platforms that still need coverage. Include before and after captures for visible changes. Contributions use the repository's [license](LICENSE) unless a separately identified dependency has other terms.
