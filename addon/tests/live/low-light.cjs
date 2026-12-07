'use strict';

// Runs in the browser and returns numeric evidence without retaining pixels.
function readFrameLuma() {
  const video = document.querySelector('video');
  if (!video?.videoWidth || video.readyState < 2) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = Math.max(1, Math.round(canvas.width * video.videoHeight / video.videoWidth));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const histogram = new Uint32Array(256);
  for (let i = 0; i < pixels.length; i += 4) {
    const y = Math.round(0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]);
    histogram[y]++;
  }

  const p50 = Math.ceil(pixels.length / 4 * 0.5);
  const p90 = Math.ceil(pixels.length / 4 * 0.9);
  let seen = 0;
  let medianLuma;
  for (let y = 0; y < histogram.length; y++) {
    seen += histogram[y];
    if (seen >= p50 && medianLuma === undefined) medianLuma = y;
    if (seen >= p90) return { medianLuma, p90Luma: y };
  }
}

module.exports = { readFrameLuma };
