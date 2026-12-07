'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const { readFrameLuma } = require('./low-light.cjs');

function frame(pixels, { readyState = 4 } = {}) {
  const video = { videoWidth: 1280, videoHeight: 720, readyState };
  const canvas = {
    getContext() {
      return {
        drawImage(source, x, y, width, height) {
          assert.equal(source, video);
          assert.deepEqual([x, y, width, height], [0, 0, 64, 36]);
        },
        getImageData: () => ({ data: Uint8ClampedArray.from(pixels.flat()) }),
      };
    },
  };
  const document = {
    querySelector: () => video,
    createElement: () => canvas,
  };
  return vm.runInNewContext(`(${readFrameLuma.toString()})()`, { document });
}

test('distinguishes black or dark video from a lit grayscale picture', () => {
  const black = frame([[0, 0, 0, 255]]);
  const lit = frame([[130, 130, 130, 255]]);
  assert.equal(black.medianLuma, 0);
  assert.equal(black.p90Luma, 0);
  assert.equal(lit.medianLuma, 130);
  assert.equal(lit.p90Luma, 130);
});

test('reports separate percentiles and weights color channels by luma', () => {
  const result = frame([
    [0, 0, 0, 255], [0, 0, 0, 255], [0, 0, 0, 255],
    [0, 0, 255, 255], [0, 255, 0, 255],
  ]);
  assert.equal(result.medianLuma, 0);
  assert.equal(result.p90Luma, 182);
});

test('returns no sample before video decode', () => {
  assert.equal(frame([], { readyState: 1 }), null);
});
