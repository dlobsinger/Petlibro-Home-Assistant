'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

async function fixture({ webRTC = true, hasFrameCallback = true } = {}) {
  const { startPlayer } = await import('../../templates/petlibro-live.mjs');
  const fallback = { hidden: true };
  const status = { hidden: false };
  const brightnessControl = { hidden: true };
  const brightness = new EventTarget();
  brightness.valueAsNumber = 1;
  const redirects = [];
  const timers = new Map();
  const nodes = [];
  const video = new EventTarget();
  video.style = {};
  if (hasFrameCallback) video.requestVideoFrameCallback = (fn) => { video.present = fn; };
  const stream = { querySelector: () => video };
  const page = {
    querySelector: (selector) => ({
      '#fallback': fallback,
      '#status': status,
      '#brightness-control': brightnessControl,
      '#brightness': brightness,
      '#player': { append: (node) => nodes.push(node) },
    })[selector],
    createElement(name) {
      assert.equal(name, 'video-stream');
      return stream;
    },
  };
  const browser = {
    location: {
      href: 'http://homeassistant.local/api/hassio_ingress/session/stream.html?src=sample%26feed',
      replace: (url) => redirects.push(new URL(url)),
    },
    setTimeout(fn, delay) {
      assert.equal(delay, 5000);
      timers.set(1, fn);
      return 1;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  if (webRTC) browser.RTCPeerConnection = class {};
  return { startPlayer, browser, page, fallback, status, brightnessControl, brightness,
    redirects, timers, nodes, video, stream };
}

function assertCompatibilityURL(url) {
  assert.equal(url.pathname, '/api/hassio_ingress/session/stream.html');
  assert.equal(url.searchParams.get('src'), 'sample&feed');
  assert.equal(url.searchParams.get('mode'), 'mse,hls,mjpeg');
}

test('starts only WebRTC and keeps it once a frame is presented', async () => {
  const f = await fixture();
  await f.startPlayer(f.browser, f.page, async () => {});
  assert.deepEqual(f.nodes, [f.stream]);
  assert.equal(f.stream.mode, 'webrtc');
  assert.equal(f.stream.src.pathname, '/api/hassio_ingress/session/api/ws');
  assert.equal(f.stream.src.searchParams.get('src'), 'sample&feed');
  assertCompatibilityURL(new URL(f.fallback.href));
  assert.equal(f.video.muted, true);

  f.video.present();
  f.video.dispatchEvent(new Event('error'));
  assert.equal(f.status.hidden, true);
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.redirects, []);
});

test('supports playback readiness on browsers without frame callbacks', async () => {
  const f = await fixture({ hasFrameCallback: false });
  await f.startPlayer(f.browser, f.page, async () => {});
  f.video.dispatchEvent(new Event('playing'));
  assert.equal(f.status.hidden, true);
  assert.equal(f.timers.size, 0);
});

test('a connection timeout switches once even if the player loads late', async () => {
  const f = await fixture();
  let releaseLoad;
  const started = f.startPlayer(f.browser, f.page, () => new Promise((resolve) => { releaseLoad = resolve; }));
  f.timers.get(1)();
  releaseLoad();
  await started;
  assert.equal(f.nodes.length, 0);
  assert.equal(f.redirects.length, 1);
  assertCompatibilityURL(f.redirects[0]);
});

test('unsupported WebRTC and a missing player module fall back immediately', async () => {
  for (const webRTC of [false, true]) {
    const f = await fixture({ webRTC });
    let loadCalls = 0;
    await f.startPlayer(f.browser, f.page, async () => { loadCalls++; throw Error(); });
    assert.equal(loadCalls, webRTC ? 1 : 0);
    assert.equal(f.nodes.length, 0);
    assert.equal(f.timers.size, 0);
    assert.equal(f.redirects.length, 1);
    assertCompatibilityURL(f.redirects[0]);
  }
});

test('a media error before playback clears the watchdog and opens compatibility playback', async () => {
  const f = await fixture();
  await f.startPlayer(f.browser, f.page, async () => {});
  f.video.dispatchEvent(new Event('error'));
  f.video.present();
  assert.equal(f.timers.size, 0);
  assert.equal(f.status.hidden, false);
  assert.equal(f.redirects.length, 1);
  assertCompatibilityURL(f.redirects[0]);
});

test('users can lift dark video without changing the stream or default brightness', async () => {
  const f = await fixture();
  await f.startPlayer(f.browser, f.page, async () => {});
  assert.equal(f.brightnessControl.hidden, true);
  assert.equal(f.video.style.filter, undefined);
  f.video.present();
  assert.equal(f.brightnessControl.hidden, false);

  const source = f.stream.src.href;
  f.brightness.valueAsNumber = 2;
  f.brightness.dispatchEvent(new Event('input'));
  assert.equal(f.video.style.filter, 'brightness(2)');
  assert.equal(f.stream.src.href, source);
  assert.deepEqual(f.redirects, []);

  f.brightness.valueAsNumber = 1;
  f.brightness.dispatchEvent(new Event('input'));
  assert.equal(f.video.style.filter, '');
});
