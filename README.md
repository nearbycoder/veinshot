<p align="center"><img src="assets/wordmark.svg" width="470" alt="Veinshot"></p>

<p align="center">
  <b>A seated-first puzzle shooter in Blood and Blood XR</b><br>
  <a href="https://nearbycoder.github.io/veinshot/play/?go=campaign"><b>Play now</b></a> ·
  <a href="https://nearbycoder.github.io/veinshot/">Explore the game</a> ·
  <a href="https://nearbycoder.github.io/veinshot/assets/trailer.mp4">Watch gameplay</a> ·
  <a href="https://github.com/nearbycoder/veinshot/releases">v1.0.0 downloads</a> (older than the web version)
</p>

[![The Collector guarding the Red Abbey, captured from the game](assets/previews/room-5.webp)](https://nearbycoder.github.io/veinshot/play/)

Saint Vey has bottled the city's blood. His six Keepers have the keys. You have six rounds, a room full of mirrors and an excellent excuse to break expensive machinery.

**[Start the campaign](https://nearbycoder.github.io/veinshot/play/?go=campaign)** on a phone, computer or WebXR headset. Shoot the three eyes in the first room. Try for a perfect three, or spend a fourth shot on the hidden gold chalice. On a headset, choose **Enter VR** when offered. [Game menu](https://nearbycoder.github.io/veinshot/play/) opens the armory, room selector, settings and guide.

## The game

* **36 authored chambers across six districts.** Align a mirror, break a shutter's sightline, drop a weight or let an exploding cask do the work. Each Keeper has three stages.
* **Eight weapons with two upgrades apiece.** Bank Vesper's last round, cut through a row with Stitch or let Afterlife fire again after you move your aim.
* **Four modes.** Take a gift between campaign rooms, race a six-room arcade run, face endless survival waves or try the same five-room daily draw as everyone else. The draw changes at midnight UTC.
* **Reasons to return.** Chase 108 stars, 36 chalices, 36 dares and 16 achievements. Spend ichor on permanent upgrades and try a score-boosting oath. Continue at the last campaign checkpoint with your gifts and score. Your profile stays on the device. There is no account or server-side leaderboard.

| Action | Pointer or touch | Quest controller | Tracked hands |
| --- | --- | --- | --- |
| Fire or choose | Click or tap | Trigger | Pinch |
| Move a weight | Hold and drag | Aim and hold grip or trigger | Pinch and move |
| Reload | R or tap ammo | Take a charge from the bowl with your free hand and touch it to the gun. Gun-hand grip, A or X also work | Pinch a charge from the bowl and touch it to the gun, or touch Reload on the rail |
| Change gun | Q/E, wheel, 1–8 or weapon button | Take a gun from the rack, or stick click | Take a gun from the rack, or touch Swap |
| Focus | Space, right click or Focus | Off-hand trigger | Off-hand pinch or Focus |
| Pause | Escape, P or pause icon | B, Y or Pause | Pause on the rail |

Keep the trigger held to keep firing. Penance fires on release. Movement is optional in every room. Start seated, then use **Settings → Comfort** for standing, snap turns, teleport or walking. [Field guide](docs/guide.md) covers the weapons, puzzles and save rules.

## Platforms and test status

The web build uses WebAssembly, WebGL 2 and Web Audio. Desktop and touch play work without XR. Immersive play requires HTTPS or localhost and a browser that offers an `immersive-vr` WebXR session. The site checks this at runtime. On Quest 3 and 3S use Meta Quest Browser. On Android XR try Chrome. A secure first play caches the game for repeat visits, subject to browser storage availability.

The [native OpenXR host](docs/native.md) also builds separate ARM64 development APKs for Quest and Android XR. They package the Blood game, renderer, sounds and textures locally. They are development builds signed with a test key. The packages attached to v1.0.0 predate the hand-loaded weapons, the lesson, dares and the current art. Play in a browser or [build from source](docs/native.md) for the present game.

**Validation boundary.** Automated checks exercise Chromium desktop and touch input, simulated Quest 3 WebXR controllers and hands, native Linux GLES rendering, spatial mixing, and Android compilation and packaging. The OpenXR session has also run against a simulated Monado headset and two controllers. Physical Quest 3, Quest 3S and Android XR play sessions are still needed. The game requests 90 Hz where available. No on-headset frame rate, comfort or store certification is claimed. See [testing](docs/testing.md).

## Self-host a release

Download [the v1.0.0 static site](https://github.com/nearbycoder/veinshot/releases/latest/download/veinshot-web.zip). It is older than the version at the play link. `npm run bundle` in a checkout packages the current one. Extract it into a dedicated directory. From that directory run `python3 -m http.server 4173 --bind 127.0.0.1` and visit [the local game](http://localhost:4173/play/). To play on a separate headset, upload the extracted files to an HTTPS static host. Keep subdirectories intact and serve the module as `application/wasm`. Opening the HTML from a filesystem URL skips the required HTTP origin.

## Build locally

Use Node.js 22.14 or newer, npm, Git, curl, Clang and LLD with `wasm-ld` (LLVM 19 or newer). The checked installer supports Linux x86-64, Linux ARM64 and Apple Silicon. A tested CI setup is in [ship.yml](.github/workflows/ship.yml). For Ubuntu 24.04, install `clang-19` and `lld-19` and add `/usr/lib/llvm-19/bin` to the front of PATH.

```sh
git clone https://github.com/nearbycoder/veinshot.git
cd veinshot
BLOOD_HOME="$PWD/.work/blood" sh scripts/install-blood.sh
export PATH="$PWD/.work/blood/bin:$PATH"
blood pkg fetch
npm ci
npm run dev
```

Open [localhost:4173](http://localhost:4173/). The following commands run from the project root.

| Command | Purpose |
| --- | --- |
| `npm run build` | Compile Blood 0.0.19 and assemble a complete static site in `dist/` |
| `npm run bundle` | Rebuild and verify `reports/site/veinshot-web.zip` with Python 3 |
| `npm start` | Serve that directory on loopback |
| `npm test` | Check Blood, simulate rooms and loadouts, rebuild, then test the distribution and host |
| `./node_modules/.bin/playwright-core install --only-shell chromium` | Install the browser used in end-to-end tests |
| `npm run e2e` | Exercise the site, flat game, emulated WebXR and offline cache |
| `npm run perf` | Measure simulation and draw-list generation without a GPU |
| `npm run perf:gles` | Measure two complete GPU passes per frame on Linux |
| `npm run native:test` | Compare native Blood against WASM and render stereo views on Linux |
| `npm run openxr:test` | Exercise OpenXR with an [optional simulated Monado runtime](docs/native.md#openxr-session-check) |
| `npm run android` | Build and verify both development APKs with the [Android prerequisites](docs/native.md) |

The web app uses no npm packages at runtime. All fonts, models, sounds, textures, films and gallery captures are included. A static host can serve `dist/` at the root or under a project path. For immersive play use HTTPS and allow `xr-spatial-tracking` for the site. Main-branch CI publishes its tested artifact to GitHub Pages.

## Inside the project

* [game](game) owns gameplay, level layouts, physics, progression, scene construction and the in-world UI in [Blood](https://blood-lang.org/).
* [vendor/blood-xr](vendor/blood-xr) contains a pinned subset of [Blood XR](https://github.com/nearbycoder/blood-xr) with local host and shader changes.
* [web](web) contains the marketing site, accessible screen controls, audio and browser adapter.
* [native](native) contains the Android NativeActivity, OpenXR input and presentation, GLES renderer and AAudio mixer.
* [Architecture](docs/architecture.md) explains the shared frame contract and extensions. [Art and sound](docs/art-direction.md) records the assets, tools and gameplay capture process.

## Contributing and licensing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the room authoring workflow and device report checklist. Veinshot is available under the [MIT license](LICENSE). See [third-party notices](NOTICE.md) for the engine, compiler, fonts and OpenXR loader. The original paintings, recorded audio and their generation history are included in the [asset notes](docs/art-direction.md).
