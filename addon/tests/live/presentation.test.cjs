'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const { observePresentation } = require('./presentation.cjs');

function video() {
  let callback;
  let requested = 0;
  return {
    requestVideoFrameCallback(fn) {
      callback = fn;
      return ++requested;
    },
    cancelVideoFrameCallback(id) {
      this.cancelled = id;
    },
    present(presentationTime) {
      callback(900, { presentationTime });
    },
  };
}

test('measures the first compositor timestamp even when the video is inserted later', () => {
  let current = null;
  let notify;
  const window = {};
  const context = {
    window,
    document: { querySelector: () => current },
    MutationObserver: class {
      constructor(callback) { notify = callback; }
      observe() {}
    },
  };
  vm.runInNewContext(`(${observePresentation.toString()})()`, context);
  const presentation = window.__liveTestPresentation;
  assert.equal(presentation.firstFrameMs, null);

  const first = current = video();
  notify();
  first.present(681.6);
  first.present(720);
  assert.equal(presentation.firstFrameMs, 682);
  assert.equal(presentation.frames, 2);

  const second = current = video();
  notify();
  assert.equal(first.cancelled, 3);
  first.present(730);
  second.present(750);
  assert.equal(presentation.firstFrameMs, 682);
  assert.equal(presentation.frames, 3);
});
