# OpenXR builds

Veinshot includes an Android NativeActivity host for the same Blood simulation used by WebXR. Both ARM64 packages contain the game, renderer, original textures, font and sounds. No web server or browser is involved at runtime.

**Hardware testing is pending.** The APKs are for development and sideload evaluation. The compiler, manifests, native symbol links, signatures, page alignment and a Linux rendering replay have been checked. The Android frame loop and controller bindings still need verification on the actual runtimes. The [Android XR OpenXR setup guide](https://developer.android.com/develop/xr/openxr/get-started) describes the supported test environment. Use hardware for the [device checklist](testing.md#physical-device-checklist).

## Download or build

[GitHub Releases](https://github.com/nearbycoder/veinshot/releases) hosts the v1.0.0 development packages and their SHA-256 list. They predate the current web version, so build from source for the present game. Verify the directory with `sha256sum -c SHA256SUMS`. Build from source for changes or to use your own persistent development key.

Use Linux x86-64, the [web build toolchain](../README.md#build-locally), Python 3, curl, FFmpeg, JDK 17 and Android SDK command-line tools. Set `JAVA_HOME` and `ANDROID_HOME` to the corresponding installations. The example uses a local SDK installed at `$HOME/Android/Sdk`.

```sh
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/28.2.13676358"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
sdkmanager "platform-tools" "platforms;android-35" "build-tools;35.0.0" "ndk;28.2.13676358"
npm run android
(cd reports/apks && sha256sum -c SHA256SUMS)
```

The build downloads the pinned Khronos loader 1.1.65 AAR from Maven Central and verifies its SHA-256 before extracting it. It invokes the NDK compiler, Android build-tools, Python's ZIP library and the Blood compiler directly. No Gradle project or proprietary engine is required. The [compiler wrapper](../native/cc-android.sh) fills in missing LLVM rotate declarations for Blood 0.0.19 when required by the NDK.

| Target | Package | APK under `reports/apks/` |
| --- | --- | --- |
| Quest 3 and Quest 3S | `io.github.nearbycoder.veinshot.quest` | `veinshot-quest.apk` |
| Android XR | `io.github.nearbycoder.veinshot.androidxr` | `veinshot-android-xr.apk` |

Both use minimum API 32 and GLES 3. The Quest flavor targets API 34 and requests OpenXR 1.0.34. It declares the Quest head-tracking requirement, optional hand tracking and the Quest 3 family device list. See [Meta's mobile manifest reference](https://developers.meta.com/horizon/resources/publish-mobile-manifest/) and [native OpenXR guide](https://developers.meta.com/horizon/documentation/native/android/mobile-openxr/). The Android XR flavor targets API 35 and requests OpenXR 1.1. It declares the OpenXR system feature and unmanaged full space. See [Android XR's supported extensions](https://developer.android.com/develop/xr/openxr/extensions).

The build generates an untracked key under `.work/debug.keystore` if absent. Keys are local to each checkout or CI run. Android checks the installed signing identity on updates. A build signed by another key may require a separate installation, and uninstalling removes native local progress. Keep the same development key for in-place updates. Store distribution needs a private production signing process and the target store's current review.

## Running on hardware

With the headset configured for device development and visible in `adb devices`, install only the appropriate package. Launch it from the headset's app library.

```sh
# Quest 3 or 3S
adb install -r reports/apks/veinshot-quest.apk
# Android XR
adb install -r reports/apks/veinshot-android-xr.apk
# Inspect launch, swapchain, input and audio diagnostics
adb logcat -s Veinshot OpenXR-Loader
```

The host uses the Khronos loader, an OpenGL ES binding and the runtime's predicted display time. It prefers local floor, then stage, then a local space with a height fallback. It requests 90 Hz only if exposed by the runtime. It tries two-view rendering with two-sample antialiasing, then basic multiview and finally independent eye passes. Adaptive resolution reduces viewport scale under load. The same game settings provide explicit performance and crisp tiers.

When the runtime supplies a pinch without finger joints, a sustained pinch is reserved for shooting or moving a weight. Use the lectern to pause, reload or change weapons. Thumb turns and L-shaped teleport gestures need hand joints from a capable WebXR runtime. The controller sticks work on both hosts.

The action layer suggests Touch, Touch Plus, simple controller and [EXT hand interaction](https://github.com/KhronosGroup/OpenXR-Docs/blob/main/specification/sources/chapters/extensions/ext/ext_hand_interaction.adoc) profiles when supported. Meta's hand aim extension supplies a pinch fallback. Features depend on the runtime. Use the keys on the in-world rail if a secondary button, hand gesture or thumbstick is unavailable.

## Linux replay

Install Mesa EGL/GLES development libraries, a GLES 3 driver, libwebp, libpng and FFmpeg. On Ubuntu these are provided by `libegl-dev libgles-dev libgl1-mesa-dri libwebp-dev libpng-dev ffmpeg`.

```sh
npm run build
npm run native:test
# For a machine without a GPU
LIBGL_ALWAYS_SOFTWARE=1 npm run native:test
```

The harness compiles the production Blood game as a Linux shared library and as WASM. It replays identical packets, compares every field of the status buffer, renders offscreen frames and checks stereo disparity, sound channel direction and mute. Inspect `.work/native/0001-0.png` and `.work/native/0001-1.png` for the two desk views. Linux supplies the poses and pixels here. It does not emulate an Android OpenXR runtime.

## OpenXR session check

The optional Linux check goes through the system OpenXR loader and an in-process [Monado runtime](https://gitlab.freedesktop.org/monado/monado/-/tree/5fbb774fccecdd496d76e436cbb37594fb5a6be3). The Linux entry point replaces NativeActivity and binds an EGL context with `XR_MNDX_egl_enable`. The rest of session setup, controller actions, frame pacing, swapchain creation, draw calls and layer submission use the same sources as both APKs. It opens no network service and passes no save directory.

In addition to the replay dependencies, install recent OpenXR headers and loader, a Vulkan driver that can share images with EGL, and Monado's development dependencies. Use a local Monado source checkout with the simulated driver, the null compositor and OpenGL ES enabled. Build without a service or client connection. A reference configuration follows.

```sh
export MONADO="$HOME/src/monado"
cmake -S "$MONADO" -B .work/monado-test -DCMAKE_BUILD_TYPE=Release \
  -DXRT_BUILD_DRIVER_SIMULATED=ON -DXRT_FEATURE_SERVICE=OFF \
  -DXRT_MODULE_COMPOSITOR_NULL=ON -DXRT_HAVE_EGL=ON -DXRT_HAVE_OPENGLES=ON \
  -DXRT_FEATURE_OPENVR=OFF -DXRT_FEATURE_STEAMVR_PLUGIN=OFF \
  -DXRT_FEATURE_DEBUG_GUI=OFF -DXRT_FEATURE_WINDOW_PEEK=OFF -DBUILD_TESTING=OFF
cmake --build .work/monado-test --target openxr_monado --parallel
export XR_RUNTIME_JSON="$PWD/.work/monado-test/openxr_monado-dev.json"
npm run build
npm run openxr:test
```

The test sets `SIMULATED_ENABLE`, two simulated simple controllers, `EGL_PLATFORM=surfaceless` and `XRT_COMPOSITOR_NULL` for the child process. It requires 48 submitted stereo frames, a controller aim from each side, a successful focus-loss pause, a resume, recenter, a daily course and a clean runtime exit. Monado's simulated simple controller can log an unimplemented haptic output. No physical haptics are measured.

For additional diagnostics, use a Khronos core validation layer built with OpenGL ES enabled for both C and C++. A desktop GL-only layer may reject the valid `XR_TYPE_SWAPCHAIN_IMAGE_OPENGL_ES_KHR` image type. The reference run used the [1.1.65 SDK source](https://github.com/KhronosGroup/OpenXR-SDK-Source/tree/release-1.1.65) with `XR_USE_GRAPHICS_API_OPENGL_ES` defined in both languages and `XR_ENABLE_API_LAYERS=XR_APILAYER_LUNARG_core_validation`.

This check uses a simulated headset and a null compositor. It cannot measure scanout, controller ergonomics, Android permissions, device-specific extensions or performance on a real headset. Google lists the Android XR virtual device as [unsupported for OpenXR apps](https://developer.android.com/develop/xr/openxr).
