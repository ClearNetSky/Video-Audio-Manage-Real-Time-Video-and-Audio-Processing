/*
 * Page engine: applies the settings to every video and audio element of a frame.
 * Runs in the extension's isolated world, so pages can neither see nor change it.
 */
(() => {
    'use strict';

    const { normalizeState, defaultAudio, isAudioNeutral, ENGINE_KEYS } = VAMSettings;
    const { AudioChain } = VAMAudio;

    const MEDIA_EVENTS = ['loadstart', 'loadedmetadata', 'durationchange', 'play', 'playing', 'pause', 'ratechange', 'volumechange'];
    const ATTACH_DELAY = 200;      // lets the page route an element through its own AudioContext first
    const CLOCK_CHECK = 50;
    const IDLE_SUSPEND = 10000;
    const LIVE_DURATION = 1e6;     // live streams report Infinity or an absurdly large number

    const token = Math.random().toString(36).slice(2, 10);
    const prefix = `vam-${token}`; // random per page load, so ids never collide with the page

    let state = normalizeState(null);
    let ready = false;
    let retired = false;           // a newer version of the extension took over this frame
    let lastInput = -Infinity;

    const media = new Set();       // WeakRefs of every element seen in this frame
    const details = new WeakMap(); // element -> { source, problem, rate, siteRate, yielded, loadedAt }
    const panels = new Set();      // connected popups

    const active = () => ready && !retired && state.enabled;

    function eachMedia(callback) {
        for (const ref of media) {
            const element = ref.deref();
            if (element) callback(element, details.get(element));
            else media.delete(ref);
        }
    }

    // Stops a tug-of-war with pages that keep undoing a change
    const attempts = new WeakMap();
    function withinBudget(target, limit = 12, windowMs = 10000) {
        const now = performance.now();
        const recent = (attempts.get(target) ?? []).filter((time) => now - time < windowMs);
        attempts.set(target, recent);
        return recent.length < limit && recent.push(now) > 0;
    }

    /* ---------------- Video ---------------- */

    const sheet = new CSSStyleSheet();
    const defsByRoot = new WeakMap();
    let currentCss = '';

    // Adopted style sheets reach every video at once, survive sites that rewrite
    // the element's style attribute and add nothing to the DOM
    function adoptSheet(target) {
        if (!target.adoptedStyleSheets.includes(sheet)) target.adoptedStyleSheets = [...target.adoptedStyleSheets, sheet];
    }

    // url(#id) is resolved inside the video's own tree, so each shadow root needs its copy
    function installFilters(target) {
        let defs = defsByRoot.get(target);
        if (!defs) defsByRoot.set(target, defs = VAMVideo.createDefs(prefix));
        defs.update(state.videoSettings);
        const parent = target === document ? document.documentElement : target;
        if (parent && defs.svg.parentNode !== parent && withinBudget(target)) parent.append(defs.svg);
    }

    function renderVideo() {
        const css = active() ? VAMVideo.buildCss(state.videoSettings, prefix) : '';
        if (css !== currentCss) {
            sheet.replaceSync(css);
            currentCss = css;
        }
        if (!css) return;

        adoptSheet(document);
        const roots = new Set();
        eachMedia((element) => {
            if (element instanceof HTMLVideoElement && element.isConnected) roots.add(element.getRootNode());
        });
        for (const target of roots) {
            adoptSheet(target);
            if (VAMVideo.needsSvg(state.videoSettings)) installFilters(target);
        }
    }

    // A video turned by 90 degrees has to be scaled to fit the player it sits in
    const resizeObserver = new ResizeObserver((entries) => entries.forEach((entry) => fitSideways(entry.target)));

    function fitSideways(video) {
        const { offsetWidth: w, offsetHeight: h, videoWidth, videoHeight } = video;
        if (!w || !h || !videoWidth || !videoHeight) return;
        const contain = Math.min(w / videoWidth, h / videoHeight);
        const fit = Math.min(w / (videoHeight * contain), h / (videoWidth * contain));
        const scale = fit * state.videoSettings.zoom / 100;
        const cropX = Math.max(0, (w - h / scale) / 2, (w - videoWidth * contain) / 2);
        const cropY = Math.max(0, (h - w / scale) / 2, (h - videoHeight * contain) / 2);
        video.style.setProperty('--vam-fit', fit.toFixed(4));
        video.style.setProperty('--vam-clip', `inset(${cropY.toFixed(1)}px ${cropX.toFixed(1)}px)`);
    }

    function updateSideways(video, data) {
        const on = active() && state.videoSettings.rotate % 180 !== 0;
        if (on) {
            if (!data.sideways) resizeObserver.observe(video);
            fitSideways(video);
        } else if (data.sideways) {
            resizeObserver.unobserve(video);
            video.style.removeProperty('--vam-fit');
            video.style.removeProperty('--vam-clip');
        }
        data.sideways = on;
    }

    /* ---------------- Playback speed ---------------- */

    function applySpeed(element, data) {
        const { speed, preservePitch } = state.videoSettings;
        // There is nothing to fast-forward into at the edge of a live stream
        const live = element.duration > LIVE_DURATION && speed > 100;
        if (!active() || speed === 100 || live) {
            if (data.rate) {
                data.rate = null;
                element.playbackRate = data.siteRate;
                element.preservesPitch = true;
            }
            return;
        }
        if (data.yielded) return;
        if (!data.rate) data.siteRate = element.playbackRate;
        data.rate = speed / 100;
        if (element.playbackRate !== data.rate) element.playbackRate = data.rate;
        if (element.preservesPitch !== preservePitch) element.preservesPitch = preservePitch;
    }

    function onRateChange(element, data) {
        if (!data.rate || element.playbackRate === data.rate) return;
        const now = performance.now();
        const justLoaded = now - (data.loadedAt ?? -Infinity) < 3000;
        if (!justLoaded && now - lastInput < 1000) {
            // The viewer picked a speed in the site's own menu: let them have it
            data.siteRate = element.playbackRate;
            data.rate = null;
            data.yielded = true;
        } else if (withinBudget(element)) {
            element.playbackRate = data.rate;
        }
    }

    /* ---------------- Audio ---------------- */

    let context = null;
    let chain = null;
    let idleTimer = 0;
    let metering = false;
    let captured = false;          // the whole tab is processed by the offscreen document
    let captureAnswer = null;

    const effectiveAudio = () => (active() && !captured ? state.audioSettings : defaultAudio());
    const wantsAudio = () => ready && !retired && !captured && (metering || !isAudioNeutral(effectiveAudio()));

    // Routing media without CORS permission through Web Audio makes the browser
    // output silence, and the element cannot be released again until the page
    // reloads. So the check has to come first.
    function isOpaque(element) {
        let url;
        try {
            url = new URL(element.currentSrc);
        } catch {
            return false;
        }
        if (url.protocol === 'blob:' || url.protocol === 'data:' || element.crossOrigin !== null) return false;
        if (url.protocol.startsWith('http') && url.origin !== window.origin) return true;

        // A same-origin address may have been redirected to another server
        try {
            if (element instanceof HTMLVideoElement && element.videoWidth) {
                const probe = new OffscreenCanvas(1, 1).getContext('2d');
                probe.drawImage(element, 0, 0, 1, 1);
                probe.getImageData(0, 0, 1, 1);
            } else {
                element.captureStream().getTracks().forEach((track) => track.stop());
            }
            return false;
        } catch (error) {
            return error.name === 'SecurityError';
        }
    }

    // "running" only means that sound may start. A video handed over before the
    // clock really ticks stands still until it does, on a busy computer for seconds.
    let stoppedAt = 0;
    const isTicking = () => context.state === 'running' && context.currentTime > stoppedAt;

    function resumeContext() {
        if (context.state === 'running') return;
        stoppedAt = context.currentTime;
        context.resume().catch(() => {});
    }

    function ensureContext() {
        if (!context) {
            context = new AudioContext();
            chain = new AudioChain(context);
            chain.update(effectiveAudio(), state.reverbQuality);
            chain.setMeter(metering);
            context.addEventListener('statechange', () => {
                if (context.state === 'running') renderAudio();
                updateIdle();
                reportStatus();
            });
        }
        resumeContext();
        return isTicking(); // if not yet, "statechange" will bring the elements back
    }

    function attach(element, data) {
        if (data.source || data.problem === 'busy' || !wantsAudio()) return;
        if (element.paused || element.muted || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
        if (context?.state === 'running' && !isTicking()) return attachSoon(element, data, CLOCK_CHECK);

        data.problem = element.srcObject instanceof MediaStream ? 'stream' : isOpaque(element) ? 'cors' : null;
        if (!data.problem && ensureContext()) {
            try {
                data.source = context.createMediaElementSource(element);
                data.source.connect(chain.input);
                if (element.sinkId && element.sinkId !== context.sinkId) context.setSinkId(element.sinkId).catch(() => {});
            } catch {
                data.problem = 'busy'; // the page already routes it through its own AudioContext
            }
        }
        reportStatus();
    }

    async function askCaptured() {
        try {
            captured = await chrome.runtime.sendMessage({ type: 'vam:is-captured' }) === true;
        } catch {
            // The extension was removed or updated while this page stayed open
        }
    }

    function attachSoon(element, data, delay = ATTACH_DELAY) {
        if (data.source || !wantsAudio()) return;
        clearTimeout(data.attachTimer);
        data.attachTimer = setTimeout(async () => {
            captureAnswer ??= askCaptured();
            await captureAnswer;
            attach(element, data);
        }, delay);
    }

    function renderAudio() {
        chain?.update(effectiveAudio(), state.reverbQuality);
        chain?.setMeter(metering);
        if (wantsAudio()) eachMedia(attachSoon);
        syncOrphans();
    }

    // A running AudioContext costs battery even in silence
    function updateIdle() {
        clearTimeout(idleTimer);
        if (!context) return;
        let playing = false;
        eachMedia((element, data) => { playing ||= !!data.source && !element.paused; });
        if (playing) {
            resumeContext();
        } else {
            idleTimer = setTimeout(() => context.suspend().catch(() => {}), IDLE_SUSPEND);
        }
    }

    /* ---------------- Finding media ---------------- */

    function track(element) {
        let data = details.get(element);
        if (!data) {
            data = {};
            details.set(element, data);
            media.add(new WeakRef(element));
            for (const type of MEDIA_EVENTS) element.addEventListener(type, onMediaEvent);
            if (ready) refresh(element, data);
        }
        return data;
    }

    function refresh(element, data) {
        if (element instanceof HTMLVideoElement) {
            renderVideo();
            updateSideways(element, data);
        }
        applySpeed(element, data);
        // An element that is already ours may be switched to a foreign address
        // later. It stays silent then, and only a reload can release it.
        if (data.source) data.problem = isOpaque(element) ? 'silent' : null;
        attachSoon(element, data);
        updateIdle();
        reportStatus();
    }

    function onMediaEvent({ type, currentTarget: element }) {
        if (!ready || retired) return;
        const data = details.get(element);
        switch (type) {
            case 'loadstart':
                data.loadedAt = performance.now();
                data.yielded = false;
                if (data.problem !== 'busy') data.problem = null;
                break;
            case 'ratechange':
                onRateChange(element, data);
                break;
            case 'pause':
                updateIdle();
                reportStatus();
                break;
            case 'volumechange':
                attachSoon(element, data);
                break;
            default:
                if (type === 'loadedmetadata') data.loadedAt = performance.now();
                refresh(element, data);
        }
    }

    const onDocumentMedia = (event) => {
        if (event.target instanceof HTMLMediaElement) track(event.target);
    };
    // See send() in page-hook.js
    const onReportedMedia = (event) => {
        try {
            let element = event.getTargetRanges()[0].startContainer;
            for (const [selector, index] of JSON.parse(event.data)) {
                element = chrome.dom.openOrClosedShadowRoot(element).querySelectorAll(selector)[index];
            }
            if (element instanceof HTMLMediaElement) track(element);
        } catch {
            // Not our event, or the extension is gone
        }
    };
    const onInput = (event) => {
        if (!event.isTrusted) return;
        lastInput = performance.now();
        // Browsers keep audio suspended until the first interaction with the page
        if (context?.state === 'suspended' && wantsAudio()) resumeContext();
    };

    // Safe to repeat: identical listeners are ignored. Needed again after
    // document.open(), which strips every listener from the document.
    function listen() {
        if (retired) return;
        for (const type of ['loadedmetadata', 'play', 'playing']) document.addEventListener(type, onDocumentMedia, true);
        for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, onInput, { capture: true, passive: true });
        document.addEventListener('vam:media', onReportedMedia);
    }

    function scan() {
        document.querySelectorAll('video, audio').forEach(track);
    }

    // Shadow trees written in HTML never call attachShadow(), so the page hook
    // misses them. Closed ones are only expected on custom elements.
    function scanShadowTrees(target = document) {
        for (const element of target.querySelectorAll('*')) {
            const custom = element instanceof HTMLElement && element.localName.includes('-');
            const shadow = element.shadowRoot ?? (custom && chrome.dom?.openOrClosedShadowRoot(element));
            if (!shadow) continue;
            shadow.querySelectorAll('video, audio').forEach(track);
            scanShadowTrees(shadow);
        }
    }

    // Direct children only: cheap, and enough to notice a page that re-created
    // <html> or threw our <svg> away
    const pageObserver = new MutationObserver(() => {
        listen();
        observePage();
        if (currentCss) renderVideo();
    });
    let observedRoot = null;
    function observePage() {
        if (retired || observedRoot === document.documentElement) return;
        observedRoot = document.documentElement;
        pageObserver.disconnect();
        pageObserver.observe(document, { childList: true });
        if (observedRoot) pageObserver.observe(observedRoot, { childList: true });
    }

    /* ---------------- Settings ---------------- */

    function applyState(next) {
        state = normalizeState({ ...state, ...next });
        ready = true;
        renderVideo();
        eachMedia((element, data) => {
            data.yielded = false;
            applySpeed(element, data);
            if (element instanceof HTMLVideoElement) updateSideways(element, data);
        });
        renderAudio();
        updateIdle();
        reportStatus();
    }

    async function loadState() {
        if (chrome.runtime?.id && !retired) applyState(await chrome.storage.sync.get(ENGINE_KEYS));
    }

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync' || retired) return;
        const next = {};
        for (const key of ENGINE_KEYS) if (key in changes) next[key] = changes[key].newValue;
        if (Object.keys(next).length) applyState(next);
    });

    /* ---------------- Popup connection ---------------- */

    // The video a viewer most likely means: playing beats paused, then the largest
    function bestVideo() {
        let best = null;
        let bestScore = 0;
        eachMedia((element) => {
            if (!(element instanceof HTMLVideoElement) || !element.videoWidth) return;
            const score = (element.offsetWidth * element.offsetHeight + 1) * (element.paused ? 1 : 1000);
            if (score > bestScore) [best, bestScore] = [element, score];
        });
        return { video: best, score: bestScore };
    }

    function getStatus() {
        scan();
        const status = { type: 'status', frame: token, videos: 0, audios: 0, playing: 0, processed: 0, problems: {}, score: bestVideo().score };
        eachMedia((element, data) => {
            if (!element.currentSrc && !element.srcObject) return;
            status[element instanceof HTMLVideoElement ? 'videos' : 'audios']++;
            if (element.paused) return;
            status.playing++;
            if (data.problem) status.problems[data.problem] = (status.problems[data.problem] ?? 0) + 1;
            else if (data.source) status.processed++;
        });
        status.suspended = !!context && context.state !== 'running' && status.playing > 0 && wantsAudio();
        if ((hasOrphans || hasLegacy) && status.problems.busy) delete status.problems.busy;
        return status;
    }

    let reportTimer = 0;
    function reportStatus() {
        if (!panels.size || reportTimer) return;
        reportTimer = setTimeout(() => {
            reportTimer = 0;
            const status = getStatus();
            for (const port of panels) port.postMessage(status);
        }, 80);
    }

    function setMetering(on) {
        if (metering === on) return;
        metering = on;
        renderAudio();
    }

    async function takeScreenshot(port) {
        const { video } = bestVideo();
        if (!video) return;
        try {
            const v = state.videoSettings;
            const { videoWidth: w, videoHeight: h } = video;
            const canvas = document.createElement('canvas');
            const sideways = active() && v.rotate % 180 !== 0;
            canvas.width = sideways ? h : w;
            canvas.height = sideways ? w : h;
            const draw = canvas.getContext('2d');
            draw.translate(canvas.width / 2, canvas.height / 2);
            if (active()) {
                // Blur is measured in screen pixels, the frame has its own resolution
                const ratio = w / (video.offsetWidth || w);
                if (VAMVideo.needsSvg(v)) installFilters(document); // the video may sit in a shadow tree, the canvas does not
                draw.filter = VAMVideo.buildFilter({ ...v, blur: v.blur * ratio }, prefix) || 'none';
                draw.scale(v.flipH ? -1 : 1, v.flipV ? -1 : 1);
                draw.rotate(v.rotate * Math.PI / 180);
                draw.scale(v.zoom / 100, v.zoom / 100);
            }
            draw.drawImage(video, -w / 2, -h / 2);
            const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
            const reader = new FileReader();
            reader.onload = () => port.postMessage({ type: 'screenshot', data: reader.result, title: document.title });
            reader.readAsDataURL(blob);
        } catch {
            port.postMessage({ type: 'screenshot', error: true }); // the site forbids reading its frames
        }
    }

    chrome.runtime.onConnect.addListener((port) => {
        if (port.name !== 'vam:panel' || retired) return;
        panels.add(port);
        port.onDisconnect.addListener(() => {
            panels.delete(port);
            if (!panels.size) setMetering(false);
            setTimeout(loadState, 400); // drops anything the popup was only previewing
        });
        port.onMessage.addListener((message) => {
            switch (message.type) {
                case 'preview': applyState(message.state); break;
                case 'meter': setMetering(message.on); break;
                case 'tick': {
                    const spectrum = chain?.readSpectrum();
                    if (spectrum) port.postMessage({ type: 'spectrum', frame: token, ...spectrum });
                    break;
                }
                case 'screenshot': if (message.frame === token) takeScreenshot(port); break;
            }
        });
        port.postMessage(getStatus());
    });

    // Called through chrome.scripting, which passes on the click that picture-in-picture requires
    globalThis.__vamTogglePip = async (frame) => {
        const { video } = bestVideo();
        if (!video || (frame && frame !== token)) return null;
        try {
            if (document.pictureInPictureElement) await document.exitPictureInPicture();
            else {
                video.disablePictureInPicture = false;
                await video.requestPictureInPicture();
            }
            return true;
        } catch {
            return false;
        }
    };

    chrome.runtime.onMessage.addListener((message) => {
        if (retired) return;
        if (message.type === 'vam:update') {
            applyState(message.state);
            if (message.text && window === window.top) showHud(message);
        }
        if (message.type === 'vam:captured') {
            captured = message.on;
            captureAnswer = Promise.resolve();
            renderAudio();
            reportStatus();
        }
    });

    /* ---------------- On-screen feedback for keyboard shortcuts ---------------- */

    let hud = null;
    function showHud({ text, level }) {
        if (!hud) {
            const host = document.createElement('div');
            const shadow = host.attachShadow({ mode: 'closed' });
            const style = new CSSStyleSheet();
            style.replaceSync(`
                :host { all: initial; position: fixed; inset: 28px 0 auto 0; margin: 0 auto; width: max-content; max-width: 80vw;
                    padding: 0; border: 0; background: none; overflow: visible; pointer-events: none; }
                div { padding: 10px 18px; border-radius: 10px; background: rgba(21, 23, 28, .92); color: #eceef2;
                    font: 600 15px/1.35 system-ui, sans-serif; box-shadow: 0 6px 24px rgba(0, 0, 0, .35); }
                i { display: block; height: 4px; margin-top: 8px; border-radius: 2px; background: #3a404c; overflow: hidden; }
                i::before { content: ''; display: block; height: 100%; width: var(--level); background: #3ecf9b; }
                i[hidden] { display: none; }`);
            shadow.adoptedStyleSheets = [style];
            const box = document.createElement('div');
            const label = document.createElement('span');
            const bar = document.createElement('i');
            box.append(label, bar);
            shadow.append(box);
            host.popover = 'manual'; // the top layer keeps it above full-screen players
            hud = { host, label, bar, timer: 0 };
        }
        hud.label.textContent = text;
        hud.bar.hidden = typeof level !== 'number';
        hud.bar.style.setProperty('--level', `${level}%`);
        if (!hud.host.isConnected) document.documentElement.append(hud.host);
        if (hud.host.matches(':popover-open')) hud.host.hidePopover();
        hud.host.showPopover();
        clearTimeout(hud.timer);
        hud.timer = setTimeout(() => hud.host.remove(), 1400);
    }

    /* ---------------- Living through extension updates ---------------- */

    // After an update the previous engine keeps running in the open page, cut off
    // from the browser. Audio it has taken cannot be handed over (an element stays
    // bound to its first AudioContext), so it keeps that audio and follows orders.
    let hasOrphans = false;
    let hasLegacy = false;         // the same for version 2.x, which listened to page messages

    function syncOrphans() {
        if (retired) return;
        if (hasOrphans) {
            document.dispatchEvent(new CustomEvent('vam:sync', { detail: JSON.stringify([effectiveAudio(), state.reverbQuality]) }));
        }
        if (hasLegacy) {
            window.postMessage({
                type: 'VAM_FROM_EXTENSION',
                action: 'applySettings',
                settings: { enabled: true, videoSettings: normalizeState(null).videoSettings, audioSettings: effectiveAudio(), reverbQuality: state.reverbQuality }
            }, '*');
        }
    }

    function retire(event) {
        retired = true;
        pageObserver.disconnect();
        sheet.replaceSync('');
        eachMedia((element, data) => {
            applySpeed(element, data);
            if (element instanceof HTMLVideoElement) updateSideways(element, data);
        });
        resizeObserver.disconnect();
        hud?.host.remove();
        if (!chain) return;
        event.preventDefault(); // tells the successor that some audio stays here
        document.addEventListener('vam:sync', ({ detail }) => {
            const [audio, quality] = JSON.parse(detail);
            chain.update(audio, quality);
        });
    }

    /* ---------------- Start ---------------- */

    listen();
    document.addEventListener('vam:legacy', () => { hasLegacy = true; }, { once: true });
    // Older engines answer with preventDefault(), the page hook introduces its media again
    hasOrphans = !document.dispatchEvent(new CustomEvent('vam:boot', { cancelable: true }));
    document.addEventListener('vam:boot', retire, { once: true });

    observePage();
    loadState();
    scan();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => { scan(); requestIdleCallback(() => scanShadowTrees()); }, { once: true });
    } else {
        scanShadowTrees();
    }
    window.addEventListener('pageshow', (event) => { if (event.persisted) loadState(); });
})();
