// Which headset this is, and where its tuning starts. Nothing here may decide whether a feature is
// used: that is always detected. A wrong guess costs a little sharpness or speed, never a feature.
//
// Per profile:
//   scale      multiplies the per-eye size the headset itself recommends, which already differs
//   foveation  0 (none) to 1 (strongest), where the browser can do it
//   minScale   as far as adapt.js may shrink the viewport
//   samples    MSAA samples
//   maxHz      caps the refresh rate picked for an experience that names none
//   levels     what a person may choose in the menu in place of adapt.js: fixed numbers of the same kinds,
//              and the refresh rate. A level the device is not expected to carry is null, and isn't offered.
//
// Every number is a starting guess to be tuned on the device unless its comment gives a source.
import * as abi from '../abi.js';

export const PROFILES = {
  // Also Quest 3S, which has the same chip and fewer pixels (1832x1920 per eye against 2064x2208:
  // developers.meta.com/horizon/essentials/compare-devices), and any newer Quest.
  quest3: {
    device: abi.DEVICE_QUEST,
    name: 'Meta Quest 3',
    scale: 1,
    // The first of three equal steps. Meta documents 0..1, mapped to the levels the device has:
    // developers.meta.com/horizon/documentation/web/webxr-ffr
    foveation: 1 / 3,
    minScale: 0.7,
    samples: 4, // three.js asks for 4 as well
    // Meta lists 72, 80, 90 and 120. Newer system software offers more, drawing fewer pixels above
    // 207 Hz, which nobody should get without asking for it.
    maxHz: 120,
    levels: {
      // Not 120: whoever asks for this has seen it stutter, and every frame would have a quarter less time.
      smooth: { scale: 0.8, foveation: 2 / 3, samples: 2, hz: 90 },
      balanced: { scale: 1, foveation: 1 / 3, samples: 4, hz: 90 },
      sharp: { scale: 1.25, foveation: 0, samples: 4, hz: 72 },
    },
  },
  // Also Quest Pro, which has the same generation of chip.
  quest2: {
    device: abi.DEVICE_QUEST,
    name: 'Meta Quest 2',
    scale: 1,
    foveation: 2 / 3,
    minScale: 0.7,
    samples: 4,
    // Meta lists 120 here too, but this is the slowest headset that gets full support.
    maxHz: 90,
    levels: {
      smooth: { scale: 0.8, foveation: 1, samples: 2, hz: 90 },
      balanced: { scale: 1, foveation: 2 / 3, samples: 4, hz: 72 },
      sharp: null,
    },
  },
  // Snapdragon 835; system updates stopped in 2023 (uploadvr.com/quest-1-can-no-longer-get-new-app-updates).
  quest1: {
    device: abi.DEVICE_QUEST,
    name: 'Oculus Quest',
    scale: 0.8,
    foveation: 1,
    minScale: 0.6,
    samples: 2,
    maxHz: 72,
    levels: {
      smooth: { scale: 0.7, foveation: 1, samples: 0, hz: 72 },
      balanced: null,
      sharp: null,
    },
  },
  // Any Android XR headset with camera passthrough.
  galaxyxr: {
    device: abi.DEVICE_ANDROID_XR,
    name: 'Android XR headset',
    // Its panels hold about three times the pixels of a Quest 3's (3552x3840 per eye,
    // news.samsung.com/global/introducing-galaxy-xr-opening-new-worlds) and the chip is of the same
    // family, so there is no case for going above what the runtime recommends.
    scale: 1,
    // Chromium has fixedFoveation on projection layers only, and whether it acts on the value here
    // is unverified.
    foveation: 2 / 3,
    minScale: 0.7,
    samples: 4,
    maxHz: 90, // Samsung lists 60, 72 (default) and 90
    levels: {
      smooth: { scale: 0.8, foveation: 1, samples: 2, hz: 90 },
      balanced: { scale: 1, foveation: 2 / 3, samples: 4, hz: 72 },
      sharp: { scale: 1, foveation: 0, samples: 4, hz: 72 },
    },
  },
  // Any Android XR glasses with clear lenses. 1920x1200 per eye over 70 degrees (xreal.com/aura).
  aura: {
    device: abi.DEVICE_ANDROID_XR,
    name: 'XREAL Aura',
    scale: 1,
    // The edge of a 70 degree view is close to where people look, so blur there would show.
    foveation: 0,
    minScale: 0.7,
    samples: 4,
    // Reviews give 72 Hz when the compute puck runs Android XR; 120 is for use as a plain display
    // (howtogeek.com/xreal-aura-review). What Chrome reports is unverified.
    maxHz: 72,
    levels: {
      smooth: { scale: 0.8, foveation: 1 / 3, samples: 2, hz: 72 },
      balanced: { scale: 1, foveation: 0, samples: 4, hz: 72 },
      sharp: null,
    },
  },
  // No lenses, so no edge to foveate.
  phone: {
    device: abi.DEVICE_PHONE, name: 'Phone', scale: 1, foveation: 0, minScale: 0.6, samples: 4,
    maxHz: 60,
    levels: {
      smooth: { scale: 0.7, foveation: 0, samples: 2, hz: 60 },
      balanced: { scale: 1, foveation: 0, samples: 4, hz: 60 },
      sharp: null,
    },
  },
  unknown: {
    device: abi.DEVICE_UNKNOWN, name: 'Headset', scale: 1, foveation: 1 / 3, minScale: 0.7, samples: 4,
    maxHz: 120,
    levels: {
      smooth: { scale: 0.8, foveation: 2 / 3, samples: 2, hz: 90 },
      balanced: { scale: 1, foveation: 1 / 3, samples: 4, hz: 90 },
      sharp: { scale: 1.25, foveation: 0, samples: 4, hz: 72 },
    },
  },
};

let formFactors = null;
let asking = null;

/**
 * Asks the browser what shape of device it runs on, once. Chrome on Android XR sends the same user
 * agent as desktop Linux, so the "XR" form factor is the only thing that tells it apart before a
 * session starts (Chromium: components/embedder_support/user_agent_utils.cc).
 */
export function askFormFactors(nav = globalThis.navigator) {
  asking ??= (async () => {
    try {
      formFactors = (await nav.userAgentData.getHighEntropyValues(['formFactors'])).formFactors ?? null;
    } catch {
      // An older browser, or not Chromium. Detection goes on without it.
    }
  })();
  return asking;
}

function questByAgent(agent) {
  if (/Quest (2|Pro)\b/.test(agent)) return PROFILES.quest2;
  // Unverified: a bare "Quest" or "Quest 1" is how the first one is thought to name itself.
  if (/Quest( 1)?\)/.test(agent)) return PROFILES.quest1;
  return PROFILES.quest3;
}

/**
 * The profile for this device: from what is connected and how the display behaves when there is a
 * session, then from what the browser says about itself.
 */
export function detectProfile(session = null, nav = globalThis.navigator, factors = formFactors) {
  const agent = nav?.userAgent ?? '';
  const sources = session?.inputSources ?? [];
  for (let i = 0; i < sources.length; i++) {
    const { profiles } = sources[i];
    // `oculus-touch` settles nothing: Chrome lists it as a fallback for Android XR controllers.
    if (profiles.includes('samsung-galaxyxr')) return PROFILES.galaxyxr;
    if (profiles[0] === 'oculus-hand' || profiles[0]?.startsWith('meta-quest-')) return questByAgent(agent);
  }
  if (session?.interactionMode === 'screen-space') return PROFILES.phone;
  if (agent.includes('OculusBrowser')) return questByAgent(agent);
  if (session?.environmentBlendMode === 'additive') return PROFILES.aura;
  if (factors?.includes('XR')) return PROFILES.galaxyxr;
  if (!session && /Android.*Mobile/.test(agent)) return PROFILES.phone;
  return PROFILES.unknown;
}
