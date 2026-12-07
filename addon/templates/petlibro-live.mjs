const FIRST_FRAME_TIMEOUT_MS = 5000;

export async function startPlayer(browser, page, loadPlayer = () => import("./video-stream.js")) {
    const streamPage = new URL(browser.location.href);
    const fallbackPage = new URL(streamPage);
    fallbackPage.searchParams.set("mode", "mse,hls,mjpeg");

    const fallbackLink = page.querySelector("#fallback");
    fallbackLink.href = fallbackPage.href;
    fallbackLink.hidden = false;
    const status = page.querySelector("#status");

    let switching = false;
    let timeout;
    const openFallback = () => {
        if (switching) return;
        switching = true;
        browser.clearTimeout(timeout);
        browser.location.replace(fallbackPage);
    };
    if (!("RTCPeerConnection" in browser)) {
        openFallback();
        return;
    }

    timeout = browser.setTimeout(openFallback, FIRST_FRAME_TIMEOUT_MS);
    try {
        await loadPlayer();
        if (switching) return;
        const videoStream = page.createElement("video-stream");
        videoStream.mode = "webrtc";
        videoStream.src = new URL(
            "api/ws?src=" + encodeURIComponent(streamPage.searchParams.get("src")),
            streamPage,
        );
        page.querySelector("#player").append(videoStream);

        const video = videoStream.querySelector("video");
        video.muted = true;
        video.style.objectFit = "contain";
        const brightness = page.querySelector("#brightness");
        brightness.addEventListener("input", () => {
            const level = brightness.valueAsNumber;
            video.style.filter = level === 1 ? "" : `brightness(${level})`;
        });
        video.addEventListener("error", openFallback, { once: true });
        const firstFrame = () => {
            if (switching) return;
            browser.clearTimeout(timeout);
            video.removeEventListener("error", openFallback);
            status.hidden = true;
            page.querySelector("#brightness-control").hidden = false;
        };
        if (video.requestVideoFrameCallback) {
            video.requestVideoFrameCallback(firstFrame);
        } else {
            video.addEventListener("playing", firstFrame, { once: true });
        }
    } catch {
        openFallback();
    }
}
