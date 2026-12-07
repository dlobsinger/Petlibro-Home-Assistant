'use strict';

// Runs in the page before the player creates its video element.
function observePresentation() {
  const presentation = window.__liveTestPresentation = { firstFrameMs: null, frames: 0 };
  let video;
  let pending;

  function bindVideo() {
    const next = document.querySelector('video');
    if (next === video) return;
    video?.cancelVideoFrameCallback?.(pending);
    video = next;
    if (!next?.requestVideoFrameCallback) return;

    function frame(_now, metadata) {
      if (next !== video) return;
      presentation.firstFrameMs ??= Math.round(metadata.presentationTime);
      presentation.frames++;
      pending = next.requestVideoFrameCallback(frame);
    }
    pending = next.requestVideoFrameCallback(frame);
  }

  new MutationObserver(bindVideo).observe(document, { childList: true, subtree: true });
  bindVideo();
}

module.exports = { observePresentation };
