# Credits and notices

## Veinshot

Copyright © 2026 Veinshot contributors. The [MIT license](LICENSE) covers the original game, web and host code and the rights that the contributors can grant in the original assets. Third-party components retain their own terms.

The environments, guns, projectiles, mechanisms, enemies and effects are built by the game. The release includes the source SVG marks and game-ready WebP and MP3 files. OpenAI's built-in image generation tool produced the launch paintings, surface art, panoramas and Keeper mask sheet. The OpenAI Sound plugin generated the original recordings, including three instrumental tracks and four original spotter lines performed with a VoiceCaster catalog voice. [Asset notes](docs/art-direction.md) document inputs, edits and capture. No third-party game footage or commercial soundtrack is used.

## Engine and toolchain

* [Blood XR](vendor/blood-xr/README.md), copyright © 2026 Josh Hamilton, [MIT](vendor/blood-xr/LICENSE). Revision [5dfcc10](https://github.com/nearbycoder/blood-xr/tree/5dfcc100f41668ed5d7a519832dc43625283fdbc) supplies the selected engine and host modules, glyph atlas and the basis of the compiler bootstrap, export interface and Android compiler wrapper. This distribution extends locomotion calibration, suspension, core view refresh and GLSL generation.
* [Blood](https://github.com/anomalyco/blood/tree/2d107f137191b2c89b36998034017627a48fbf34) 0.0.19 including the standard library and math package, copyright © 2026 Anomaly, [MIT](licenses/blood/LICENSE). See its [notices](licenses/blood/THIRD-PARTY-NOTICES.md) and [Unicode license](licenses/blood/UNICODE-LICENSE.txt).

## Fonts

The following files are distributed under the SIL Open Font License 1.1. The WOFF2 files use Latin subsets from Fontsource.

| Font | Distribution | License |
| --- | --- | --- |
| Anton | @fontsource/anton 5.3.1 | [OFL](assets/fonts/anton-OFL.txt) |
| Barlow Condensed | @fontsource/barlow-condensed 5.3.1 | [OFL](assets/fonts/barlow-condensed-OFL.txt) |
| IBM Plex Mono | @fontsource/ibm-plex-mono 5.3.2 | [OFL](assets/fonts/ibm-plex-mono-OFL.txt) |
| Space Grotesk | @fontsource-variable/space-grotesk 5.3.1 | [OFL](assets/fonts/space-grotesk-OFL.txt) |
| B612 glyph atlas | Blood XR | [OFL](vendor/blood-xr/assets/font/OFL.txt) |

## Native host

Android builds package the [Khronos OpenXR loader 1.1.65](https://repo.maven.apache.org/maven2/org/khronos/openxr/openxr_loader_for_android/1.1.65/) under [Apache 2.0](licenses/Apache-2.0.txt). The NDK's [native app glue](licenses/Android-glue.txt) is copyright © 2010 The Android Open Source Project and uses the same license. The APK contains the applicable notices.

Playwright Core, IWER and their transitive packages are development tools only. The production website and APKs contain no npm dependencies. Device and platform names identify compatibility targets. This is an independent project.
