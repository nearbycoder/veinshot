import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdapt, createQuality, createRefreshMeter } from './adapt.js';

const TARGET = 1000 / 90;

function noise(seed) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A headset that shows a frame at the first refresh after it is ready. `cost` is in refreshes. */
function play(adapt, seconds, cost, { target = TARGET, seed = 1 } = {}) {
  const random = noise(seed);
  const changes = [];
  for (let t = 0; t < seconds * 1000;) {
    const load = cost(adapt, t / 1000, random);
    const ms = Math.max(1, Math.ceil(load)) * target + (random() - 0.5) * 0.4;
    t += ms;
    if (adapt.update(ms, target)) changes.push({ t: t / 1000, level: adapt.level });
  }
  return changes;
}

test('a comfortable frame rate changes nothing', () => {
  const adapt = createAdapt({ foveation: 0.3 });
  assert.deepEqual(play(adapt, 120, () => 0.7), []);
  assert.equal(adapt.foveation, 0.3);
  assert.equal(adapt.scale, 1);
});

test('foveation gives way before resolution', () => {
  const adapt = createAdapt();
  const seen = [];
  play(adapt, 60, () => {
    const now = [adapt.foveation, adapt.scale];
    if (seen.length === 0 || seen.at(-1)[0] !== now[0] || seen.at(-1)[1] !== now[1]) seen.push(now);
    return 1.2;
  });
  assert.ok(seen.length > 3);
  for (const [foveation, scale] of seen) if (scale < 1) assert.equal(foveation, 1);
  assert.equal(adapt.level, adapt.levels - 1);
  assert.ok(Math.abs(adapt.scale - 0.7) < 1e-9);
});

test('a renderer without foveation goes straight to resolution', () => {
  const adapt = createAdapt({ canFoveate: false });
  play(adapt, 3, () => 1.2);
  assert.ok(adapt.scale < 1);
  assert.equal(adapt.foveation, 0);
});

test('a load that only fits at one level does not swing around it', () => {
  for (const fits of [1, 2, 3, 5]) {
    const adapt = createAdapt();
    const changes = play(adapt, 3600, (a) => (a.level >= fits ? 0.95 : 1.1), { seed: fits });
    const settled = changes.find((c) => c.level >= fits).t;
    assert.ok(settled < 12, `took ${settled} s to hold the rate`);
    // Each failed try costs two changes, and the waits double, so an hour holds only a handful.
    const later = changes.filter((c) => c.t > 60);
    assert.ok(later.length <= 40, `${later.length} changes in an hour`);
    const last = changes.filter((c) => c.t > 1800);
    assert.ok(last.length <= 16, `${last.length} changes in the last half hour`);
    let late = 0;
    let frames = 0;
    play(adapt, 1800, (a) => {
      frames++;
      const load = a.level >= fits ? 0.95 : 1.1;
      if (load > 1) late++;
      return load;
    });
    assert.ok(late / frames < 0.01, `${((late / frames) * 100).toFixed(1)}% of frames were late`);
  }
});

test('quality comes back, slowly, once the load has gone', () => {
  const adapt = createAdapt();
  play(adapt, 10, () => 1.3);
  const low = adapt.level;
  assert.ok(low > 0);
  assert.deepEqual(play(adapt, 6, () => 0.5), []);
  const changes = play(adapt, 600, () => 0.5);
  assert.equal(adapt.level, 0);
  for (let i = 1; i < changes.length; i++) {
    assert.ok(changes[i].level < changes[i - 1].level);
    assert.ok(changes[i].t - changes[i - 1].t > 8);
  }
});

test('one long hitch and a few dropped frames are ignored', () => {
  const adapt = createAdapt();
  let done = false;
  play(adapt, 30, (a, t) => {
    if (t > 5 && !done) {
      done = true;
      return 40;
    }
    return 0.8;
  });
  assert.equal(adapt.level, 0);
  assert.deepEqual(play(adapt, 300, (a, t, random) => (random() < 0.03 ? 1.5 : 0.8)), []);
});

test('the refresh rate is measured, even from an app that always misses', () => {
  const measure = (ms, jitter = 0.05) => {
    const meter = createRefreshMeter();
    const random = noise(7);
    for (let i = 0; i < 200; i++) meter.sample(ms + (random() - 0.5) * jitter);
    return meter.hz;
  };
  assert.equal(measure(1000 / 72), 72);
  assert.equal(measure(1000 / 90), 90);
  assert.equal(measure(1000 / 120), 120);
  assert.equal(measure(1000 / 45), 90);
  assert.equal(measure(1000 / 36), 72);
  assert.equal(measure(1000 / 24), 72);
  assert.equal(measure(1000 / 72, 3), 72, 'late callbacks average out');
  assert.equal(measure(12, 8), 0, 'an unsteady cadence proves nothing');
});

test('quality reaches the layer and the views, and yields to the browser', () => {
  const layer = { fixedFoveation: 0 };
  const asked = [];
  const view = { recommendedViewportScale: null, requestViewportScale: (s) => asked.push(s) };
  const xr = {
    session: { renderState: { layers: [layer] } },
    profile: { foveation: 0, minScale: 0.7 }, visible: true, measuredHz: 0, refreshHz: 90,
  };
  const quality = createQuality(xr);
  const pose = { views: [view] };
  let now = 1000;
  for (let i = 0; i < 120; i++) quality.update((now += TARGET * 2), pose);
  assert.equal(layer.fixedFoveation, quality.foveation);
  assert.ok(layer.fixedFoveation > 0);
  assert.equal(asked.at(-1), 1);
  view.recommendedViewportScale = 0.8;
  quality.update((now += TARGET), pose);
  assert.equal(asked.at(-1), 0.8);

  const { level } = quality;
  xr.visible = false;
  for (let i = 0; i < 200; i++) quality.update((now += TARGET * 3), pose);
  assert.equal(quality.level, level, 'a covered session is not judged');
});

test('a renderer with its own foveation setting is told through it', () => {
  const renderer = { capabilities: { foveation: true }, foveation: 0 };
  const xr = {
    session: { renderState: {} }, profile: { foveation: 0, minScale: 0.7 }, visible: true, measuredHz: 0, refreshHz: 90,
  };
  const quality = createQuality(xr, renderer);
  let now = 1000;
  for (let i = 0; i < 120; i++) quality.update((now += TARGET * 2), { views: [] });
  assert.ok(renderer.foveation > 0);
  assert.equal(renderer.foveation, quality.foveation);
});

test('while someone reads, the edges of the view stay sharp enough for it', () => {
  const layer = { fixedFoveation: 0 };
  const xr = {
    session: { renderState: { layers: [layer] } }, profile: { foveation: 0, minScale: 0.7 }, visible: true, measuredHz: 0, refreshHz: 90,
  };
  const quality = createQuality(xr);
  let now = 1000;
  const struggle = () => { for (let i = 0; i < 400; i++) quality.update((now += TARGET * 2), { views: [] }); };
  struggle();
  assert.equal(layer.fixedFoveation, 1);
  quality.reading = true;
  assert.ok(Math.abs(layer.fixedFoveation - 1 / 3) < 1e-9, `${layer.fixedFoveation}`);
  struggle();
  assert.ok(Math.abs(layer.fixedFoveation - 1 / 3) < 1e-9, 'it holds, however slow the frames are');
  quality.reading = false;
  assert.equal(layer.fixedFoveation, 1);
});
