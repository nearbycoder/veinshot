import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../abi.js';
import { PROFILES, askFormFactors, detectProfile } from './profiles.js';

const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
const quest = (model) => ({
  userAgent: `Mozilla/5.0 (X11; Linux x86_64; ${model}) AppleWebKit/537.36 OculusBrowser/39.2.0.0.56 Chrome/136.0.7103.177 VR Safari/537.36`,
});
const session = (profiles, more = {}) => ({ inputSources: profiles.map((p) => ({ profiles: p })), ...more });

test('Quest models come from the user agent', () => {
  assert.equal(detectProfile(null, quest('Quest 3'), null), PROFILES.quest3);
  assert.equal(detectProfile(null, quest('Quest 3S'), null), PROFILES.quest3);
  assert.equal(detectProfile(null, quest('Quest 2'), null), PROFILES.quest2);
  assert.equal(detectProfile(null, quest('Quest Pro'), null), PROFILES.quest2);
  assert.equal(detectProfile(null, quest('Quest'), null), PROFILES.quest1);
  assert.equal(detectProfile(null, quest('Quest 1'), null), PROFILES.quest1);
  assert.equal(detectProfile(null, quest('Quest 9'), null), PROFILES.quest3);
});

test('Android XR, which looks like desktop Linux, comes from its form factor', () => {
  const nav = { userAgent: LINUX };
  assert.equal(detectProfile(null, nav, null).device, abi.DEVICE_UNKNOWN);
  assert.equal(detectProfile(null, nav, ['Desktop', 'XR']), PROFILES.galaxyxr);
  assert.equal(detectProfile(session([], { environmentBlendMode: 'additive' }), nav, ['Desktop', 'XR']), PROFILES.aura);
});

test('what is connected outranks what the browser says', () => {
  const galaxy = ['samsung-galaxyxr', 'oculus-touch', 'generic-trigger-squeeze-thumbstick'];
  assert.equal(detectProfile(session([galaxy]), quest('Quest 3'), null), PROFILES.galaxyxr);
  assert.equal(detectProfile(session([['meta-quest-touch-plus', 'oculus-touch-v3']]), { userAgent: LINUX }, ['XR']), PROFILES.quest3);
  // This profile is sent by both, so it must not decide.
  assert.equal(detectProfile(session([['oculus-touch-v3', 'oculus-touch']]), { userAgent: LINUX }, ['XR']), PROFILES.galaxyxr);
});

test('a phone is a phone', () => {
  const nav = { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/150.0.0.0 Mobile Safari/537.36' };
  assert.equal(detectProfile(null, nav, null), PROFILES.phone);
  assert.equal(detectProfile(session([], { interactionMode: 'screen-space' }), nav, null), PROFILES.phone);
});

test('a browser with no client hints is no trouble', async () => {
  await askFormFactors({});
});
