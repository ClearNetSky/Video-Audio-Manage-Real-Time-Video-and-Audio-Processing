// Popup: controls with live preview in the active tab, equalizer, presets
(async () => {
    'use strict';

    const {
        VIDEO_CONTROLS, VIDEO_FLAGS, AUDIO_CONTROLS, EQ_FREQUENCIES, EQ_LIMIT, EQ_PRESETS, BUILT_IN_PRESETS,
        ENGINE_KEYS, STATE_KEYS, PRESET_PREFIX, normalizeState, defaultVideo, defaultAudio, isAudioNeutral, same, snap,
        unpackPreset, cleanPresetName, listCustomPresets, saveCustomPreset, migrateStorage, encodePreset, decodePreset
    } = VAMSettings;

    const SAVED_KEYS = ['videoSettings', 'audioSettings', 'enabled', 'lastPreset'];
    const DEFAULTS = { videoSettings: defaultVideo(), audioSettings: defaultAudio() };
    const CONTROLS = { ...VIDEO_CONTROLS, ...AUDIO_CONTROLS };

    const t = (key, values) => i18n.getMessage(key, values);
    const pick = (source, keys) => Object.fromEntries(keys.map((key) => [key, source[key]]));

    function create(tag, attributes = {}, ...children) {
        const element = document.createElement(tag);
        for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
        element.append(...children);
        return element;
    }

    function icon(name) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        svg.setAttribute('class', 'icon');
        use.setAttribute('href', `#i-${name}`);
        svg.append(use);
        return svg;
    }

    let state = normalizeState(null);
    let customPresets = [];

    const groupOf = (key) => (key in VIDEO_CONTROLS || key in VIDEO_FLAGS ? 'videoSettings' : 'audioSettings');
    const valueOf = (key) => state[groupOf(key)][key];
    const isChanged = (key) => !same(valueOf(key), DEFAULTS[groupOf(key)][key]);

    /* ---------------- Changing and saving ---------------- */

    let saveTimer = 0;
    let previewRequest = 0;

    function changed() {
        render();
        previewRequest ||= requestAnimationFrame(() => {
            previewRequest = 0;
            sendState(state);
        });
        clearTimeout(saveTimer);
        saveTimer = setTimeout(save, 400);
    }

    function save() {
        clearTimeout(saveTimer);
        saveTimer = 0;
        return guarded(() => chrome.storage.sync.set(pick(state, SAVED_KEYS)));
    }

    // The popup vanishes the moment the user clicks elsewhere, often before the timer fires
    const flush = () => { if (saveTimer) save(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

    function set(key, value) {
        state[groupOf(key)][key] = value;
        changed();
    }

    function reset(keys) {
        for (const key of keys) state[groupOf(key)][key] = structuredClone(DEFAULTS[groupOf(key)][key]);
        changed();
    }

    // Cheaper for the user than an "Are you sure?" on every click
    function withUndo(message, action) {
        const before = structuredClone(state);
        action();
        changed();
        toast.show(message, {
            action: {
                label: t('undo'),
                run: () => {
                    state = before;
                    changed();
                }
            }
        });
    }

    /* ---------------- Sliders ---------------- */

    const LABELS = {
        invert: 'invertColors', pan: 'stereoPan', width: 'stereoWidth', stereoReverse: 'reverseStereo',
        levelerAmount: 'leveler', reverbLevel: 'reverb', delayLevel: 'echo'
    };
    const TIPS = {
        speed: 'tooltipSpeed', preservePitch: 'tooltipPreservePitch', brightness: 'tooltipBrightness', contrast: 'tooltipContrast',
        saturation: 'tooltipSaturation', gamma: 'tooltipGamma', sharpness: 'tooltipSharpness', temperature: 'tooltipTemperature',
        hue: 'tooltipHue', grayscale: 'tooltipGrayscale', invert: 'tooltipInvert', sepia: 'tooltipSepia', blur: 'tooltipBlur',
        vignette: 'tooltipVignette', opacity: 'tooltipOpacity', zoom: 'tooltipZoom', volume: 'tooltipVolume', bass: 'tooltipBass',
        treble: 'tooltipTreble', pan: 'tooltipPan', width: 'tooltipWidth', stereoReverse: 'tooltipStereoReverse',
        levelerAmount: 'tooltipLeveler', reverbLevel: 'tooltipReverb', delayLevel: 'tooltipDelay'
    };

    let numbers = new Intl.NumberFormat('en');  // 1.25 or 1,25: follows the language, see relocalize()
    const number = (value) => numbers.format(value).replace('-', '−');
    const signed = (value) => (value > 0 ? '+' : '') + number(value);
    const FORMATS = {
        speed: (v) => `${number(v / 100)}×`,
        sharpness: signed,
        temperature: signed,
        hue: (v) => `${number(v)}°`,
        blur: (v) => `${number(v)} px`,
        bass: (v) => `${signed(v)} dB`,
        treble: (v) => `${signed(v)} dB`,
        pan: (v) => (v === 0 ? t('center') : `${t(v < 0 ? 'leftShort' : 'rightShort')} ${number(Math.abs(v))}`),
        width: (v) => (v === 0 ? t('mono') : `${number(v)}%`)
    };
    const format = (id, value) => FORMATS[id]?.(value) ?? `${number(value)}%`;

    function parseTyped(id, text) {
        const match = /[-−+]?\d+(?:[.,]\d+)?/.exec(text);
        if (!match) return null;
        let value = Number(match[0].replace('−', '-').replace(',', '.'));
        if (id === 'speed' && Math.abs(value) <= 10) value *= 100;                                       // "1.5" and "150" both work
        if (id === 'pan' && value > 0 && text.trim().toLowerCase().startsWith(t('leftShort').toLowerCase())) value = -value;
        const { min, max } = CONTROLS[id];
        return Math.min(max, Math.max(min, value));
    }

    // Defaults inside the range sit exactly in the middle, so "untouched" looks
    // the same on every slider and volume stays precise below 100%
    const POSITIONS = 1000;
    const isPivoted = ({ def, min, max }) => def > min && def < max;

    function toPosition(value, control) {
        const { def, min, max } = control;
        if (!isPivoted(control)) return (value - min) / (max - min);
        return value <= def ? (value - min) / (def - min) / 2 : 0.5 + (value - def) / (max - def) / 2;
    }

    function fromPosition(position, control) {
        const { def, min, max } = control;
        if (!isPivoted(control)) return min + position * (max - min);
        if (Math.abs(position - 0.5) < 0.012) return def; // a light detent at the default
        return position <= 0.5 ? min + position * 2 * (def - min) : def + (position - 0.5) * 2 * (max - def);
    }

    const rows = {};

    function buildSlider(host) {
        const { slider: id, toggle } = host.dataset;
        const control = CONTROLS[id];
        const labelled = { 'aria-labelledby': `${id}-label` };
        const label = create('label', { for: toggle ?? id, id: `${id}-label`, 'data-i18n': LABELS[id] ?? id, 'data-tip': TIPS[id] });
        const range = create('input', { type: 'range', id, min: 0, max: POSITIONS, step: 1, ...labelled });
        const value = create('input', { type: 'text', class: 'value', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', ...labelled });
        const last = toggle
            ? create('input', { type: 'checkbox', role: 'switch', id: toggle, class: 'switch' })
            : create('button', { type: 'button', class: 'row-reset', 'data-i18n-title': 'resetOne', 'data-i18n-aria-label': 'resetOne' }, icon('reset'));
        host.classList.add('row');
        host.append(label, range, value, last);
        rows[id] = { host, label, range, value, last, toggle, control };

        const change = (next) => {
            if (toggle) state[groupOf(toggle)][toggle] = true; // moving the slider is a wish to hear it
            set(id, next);
        };
        const resetRow = () => reset([id]);

        range.addEventListener('input', () => change(snap(fromPosition(range.value / POSITIONS, control), control)));
        range.addEventListener('dblclick', resetRow);
        range.addEventListener('keydown', (event) => {
            const current = valueOf(id);
            const unit = control.coarse && current >= control.def ? control.coarse : control.step;
            const next = {
                ArrowRight: current + unit, ArrowUp: current + unit, ArrowLeft: current - unit, ArrowDown: current - unit,
                PageUp: current + unit * 10, PageDown: current - unit * 10, Home: control.min, End: control.max
            }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            change(snap(next, control));
        });

        // While the user is typing, render() must not touch the text
        const finish = (accept) => {
            const typed = value.dataset.typing && accept ? parseTyped(id, value.value) : null;
            delete value.dataset.typing;
            if (typed === null) renderSlider(id);
            else change(typed);
        };
        value.addEventListener('focus', () => value.select());
        value.addEventListener('input', () => { value.dataset.typing = 'true'; });
        value.addEventListener('blur', () => finish(true));
        value.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') finish(true);
            if (event.key === 'Escape' && value.dataset.typing) {
                event.preventDefault(); // otherwise the popup closes
                finish(false);
            }
        });

        if (toggle) last.addEventListener('change', () => set(toggle, last.checked));
        else last.addEventListener('click', resetRow);
    }

    function renderSlider(id) {
        const { host, range, value, last, toggle, control } = rows[id];
        const current = valueOf(id);
        const position = toPosition(current, control);
        const origin = toPosition(control.def, control);
        const text = format(id, current);

        range.value = Math.round(position * POSITIONS);
        range.setAttribute('aria-valuetext', text);
        range.style.setProperty('--from', Math.min(origin, position));
        range.style.setProperty('--to', Math.max(origin, position));
        if (!value.dataset.typing) value.value = text;

        host.classList.toggle('changed', isChanged(id));
        if (toggle) {
            last.checked = valueOf(toggle);
            host.classList.toggle('off', !last.checked);
        }
    }

    function buildSwitch(host) {
        const key = host.dataset.switch;
        const input = create('input', { type: 'checkbox', role: 'switch', id: key, class: 'switch' });
        host.classList.add('row', 'switch-row');
        host.append(create('label', { for: key, 'data-i18n': LABELS[key] ?? key, 'data-tip': TIPS[key] }), input);
        input.addEventListener('change', () => set(key, input.checked));
        rows[key] = { input };
    }

    document.querySelectorAll('[data-slider]').forEach(buildSlider);
    document.querySelectorAll('[data-switch]').forEach(buildSwitch);

    for (const button of document.querySelectorAll('[data-reset]')) {
        button.addEventListener('click', () => {
            const keys = button.dataset.reset.split(' ');
            withUndo(t('groupResetDone'), () => reset(keys));
        });
    }

    const speedChips = [50, 100, 125, 150, 200].map((speed) => {
        const chip = create('button', { type: 'button', class: 'chip' }); // labelled by relocalize()
        chip.addEventListener('click', () => set('speed', speed));
        $('speedChips').append(chip);
        return [speed, chip];
    });

    for (const key of ['flipH', 'flipV']) $(key).addEventListener('click', () => set(key, !valueOf(key)));
    $('rotate').addEventListener('click', () => set('rotate', (valueOf('rotate') + 90) % 360));

    /* ---------------- Equalizer ---------------- */

    const EQ_PLOT = { top: 24, bottom: 26 };  // room for the gain and frequency labels
    const eqBox = $('eq');
    const eqCanvas = $('eqCanvas');
    let spectrum = [];

    const eqBands = EQ_FREQUENCIES.map((frequency, index) => {
        const name = frequency < 1000 ? String(frequency) : `${frequency / 1000}k`;
        const gain = create('span', { class: 'eq-gain' });
        const band = create('div', {
            class: 'eq-band', role: 'slider', tabindex: 0, 'aria-orientation': 'vertical',
            'aria-valuemin': -EQ_LIMIT, 'aria-valuemax': EQ_LIMIT, 'aria-label': `${name} Hz`
        }, gain, create('span', { class: 'eq-dot' }), create('span', { class: 'eq-name' }, name));
        band.addEventListener('keydown', (event) => {
            const current = state.audioSettings.equalizer[index];
            const next = {
                ArrowUp: current + 0.5, ArrowDown: current - 0.5, PageUp: current + 3, PageDown: current - 3,
                Home: EQ_LIMIT, End: -EQ_LIMIT, Delete: 0
            }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            setBand(index, next);
        });
        $('eqHandles').append(band);
        return { band, gain };
    });

    function setBand(index, gain) {
        const equalizer = [...state.audioSettings.equalizer];
        equalizer[index] = Math.min(EQ_LIMIT, Math.max(-EQ_LIMIT, Math.round(gain * 2) / 2));
        set('equalizer', equalizer);
    }

    const plotHeight = () => eqBox.clientHeight - EQ_PLOT.top - EQ_PLOT.bottom;
    const bandAt = (event) => {
        const box = eqBox.getBoundingClientRect();
        return Math.min(eqBands.length - 1, Math.max(0, Math.floor((event.clientX - box.left) / box.width * eqBands.length)));
    };

    let dragged = -1;
    const dragTo = (event) => {
        const y = event.clientY - eqBox.getBoundingClientRect().top - EQ_PLOT.top;
        setBand(dragged, EQ_LIMIT - y / plotHeight() * 2 * EQ_LIMIT);
    };
    eqBox.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        dragged = bandAt(event);
        eqBox.setPointerCapture(event.pointerId);
        eqBands[dragged].band.focus({ focusVisible: false });
        event.preventDefault();
        dragTo(event);
    });
    eqBox.addEventListener('pointermove', (event) => { if (dragged >= 0) dragTo(event); });
    for (const type of ['pointerup', 'pointercancel']) eqBox.addEventListener(type, () => { dragged = -1; });
    eqBox.addEventListener('dblclick', (event) => setBand(bandAt(event), 0));

    const eqChips = Object.entries(EQ_PRESETS).map(([id, gains]) => {
        const chip = create('button', { type: 'button', class: 'chip', 'data-i18n': `eq${id[0].toUpperCase()}${id.slice(1)}` });
        chip.addEventListener('click', () => set('equalizer', [...gains]));
        $('eqChips').append(chip);
        return [gains, chip];
    });

    function renderEqualizer() {
        const height = plotHeight();
        state.audioSettings.equalizer.forEach((value, index) => {
            const { band, gain } = eqBands[index];
            band.style.setProperty('--y', `${EQ_PLOT.top + (1 - (value + EQ_LIMIT) / (2 * EQ_LIMIT)) * height}px`);
            band.setAttribute('aria-valuenow', value);
            band.setAttribute('aria-valuetext', `${signed(value)} dB`);
            gain.textContent = signed(value);
            band.classList.toggle('changed', value !== 0);
        });
        for (const [gains, chip] of eqChips) chip.setAttribute('aria-pressed', same(gains, state.audioSettings.equalizer));
        drawEqualizer();
    }

    function drawEqualizer() {
        const { clientWidth: width, clientHeight: height } = eqBox;
        if (!width) return; // the tab is hidden
        const ratio = window.devicePixelRatio || 1;
        if (eqCanvas.width !== Math.round(width * ratio) || eqCanvas.height !== Math.round(height * ratio)) {
            eqCanvas.width = Math.round(width * ratio);
            eqCanvas.height = Math.round(height * ratio);
        }
        const draw = eqCanvas.getContext('2d');
        draw.setTransform(ratio, 0, 0, ratio, 0, 0);
        draw.clearRect(0, 0, width, height);

        const styles = getComputedStyle(eqBox);
        const accent = styles.getPropertyValue('--accent');
        const top = EQ_PLOT.top;
        const plot = plotHeight();
        const yOf = (gain) => top + (1 - (gain + EQ_LIMIT) / (2 * EQ_LIMIT)) * plot;

        draw.strokeStyle = styles.getPropertyValue('--line');
        for (const gain of [-12, -6, 0, 6, 12]) {
            draw.lineWidth = gain === 0 ? 1.5 : 1;
            draw.globalAlpha = gain === 0 ? 1 : 0.55;
            draw.beginPath();
            draw.moveTo(0, Math.round(yOf(gain)) + 0.5);
            draw.lineTo(width, Math.round(yOf(gain)) + 0.5);
            draw.stroke();
        }

        draw.fillStyle = accent;
        draw.globalAlpha = 0.24;
        const slot = width / spectrum.length;
        spectrum.forEach((level, i) => {
            const bar = level / 255 * plot;
            draw.fillRect(i * slot + 0.75, top + plot - bar, slot - 1.5, bar);
        });

        // Smooth line through the points, flat at both ends
        const column = width / eqBands.length;
        const points = state.audioSettings.equalizer.map((gain, i) => [column * (i + 0.5), yOf(gain)]);
        const trace = () => {
            draw.beginPath();
            draw.moveTo(0, points[0][1]);
            draw.lineTo(...points[0]);
            for (let i = 1; i < points.length; i++) {
                const middle = (points[i - 1][0] + points[i][0]) / 2;
                draw.bezierCurveTo(middle, points[i - 1][1], middle, points[i][1], ...points[i]);
            }
            draw.lineTo(width, points.at(-1)[1]);
        };
        trace();
        draw.lineTo(width, yOf(0));
        draw.lineTo(0, yOf(0));
        draw.globalAlpha = 0.14;
        draw.fill();
        trace();
        draw.globalAlpha = 1;
        draw.strokeStyle = accent;
        draw.lineWidth = 2;
        draw.stroke();
    }

    /* ---------------- Presets ---------------- */

    const presetName = (id) => t(`preset${id[0].toUpperCase()}${id.slice(1)}`);
    const presetDescription = (id) => t(`presetDescription${id[0].toUpperCase()}${id.slice(1)}`);
    const activeCustomPreset = () => customPresets.find((preset) => preset.id === state.lastPreset);
    const matches = ({ video, audio }) => same(video, state.videoSettings) && same(audio, state.audioSettings);

    // A sketch of what the preset does to the sound: the shelves lift or lower
    // their end of the equalizer
    const BASS_SHARE = [1, 0.95, 0.8, 0.35, 0.1, 0, 0, 0, 0, 0];
    const TREBLE_SHARE = [0, 0, 0, 0, 0, 0, 0.1, 0.5, 0.9, 1];
    const toneCurve = ({ equalizer, bass, treble }) => equalizer.map((gain, i) =>
        Math.min(EQ_LIMIT, Math.max(-EQ_LIMIT, gain + bass * BASS_SHARE[i] + treble * TREBLE_SHARE[i])));

    let cards = [];

    function buildCard(id, name, preset) {
        const scene = create('span', { class: 'scene' });
        const prefix = `card-${cards.length}`;
        scene.style.filter = VAMVideo.buildFilter({ ...preset.video, blur: preset.video.blur / 3, opacity: 100 }, prefix);
        const thumb = create('span', { class: 'thumb' }, scene);
        if (VAMVideo.needsSvg(preset.video)) {
            const defs = VAMVideo.createDefs(prefix);
            defs.update(preset.video);
            thumb.append(defs.svg);
        }

        // Makes sound-only presets recognisable as well
        const tone = toneCurve(preset.audio);
        if (tone.some((gain) => gain !== 0)) {
            const curve = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
            curve.setAttribute('viewBox', '0 0 90 24');
            curve.setAttribute('preserveAspectRatio', 'none');
            curve.setAttribute('class', 'curve');
            line.setAttribute('points', tone.map((gain, i) => `${i * 10},${12 - gain * 0.85}`).join(' '));
            curve.append(line);
            thumb.append(curve);
        }
        if (preset.video.speed !== 100) thumb.append(create('span', { class: 'thumb-speed' }, format('speed', preset.video.speed)));

        const card = create('button', { type: 'button', class: 'preset', title: name }, thumb, create('span', { class: 'preset-name' }, name));
        card.addEventListener('click', () => {
            withUndo(t('presetApplied', name), () => {
                Object.assign(state, {
                    videoSettings: structuredClone(preset.video),
                    audioSettings: structuredClone(preset.audio),
                    lastPreset: id,
                    enabled: true
                });
            });
        });
        cards.push({ id, card, preset });
        return card;
    }

    function buildPresets() {
        cards = [];
        $('builtInGrid').replaceChildren(...Object.entries(BUILT_IN_PRESETS)
            .map(([id, preset]) => buildCard(id, presetName(id), unpackPreset(preset))));
        $('customGrid').replaceChildren(...customPresets.map((preset) => buildCard(preset.id, preset.name, preset)));
        $('customPresets').hidden = !customPresets.length;
        renderPresets();
    }

    async function reloadPresets() {
        customPresets = await listCustomPresets();
        buildPresets();
    }

    function renderPresets() {
        const exact = cards.find(({ id, preset }) => id === state.lastPreset && matches(preset)) ?? cards.find(({ preset }) => matches(preset));
        const custom = activeCustomPreset();
        const modified = !!custom && !matches(custom);
        for (const { id, card } of cards) {
            card.setAttribute('aria-pressed', id === exact?.id);
            card.classList.toggle('modified', modified && id === custom.id);
        }
        $('presetText').textContent = modified ? t('presetModified', custom.name)
            : exact ? (exact.id in BUILT_IN_PRESETS ? presetDescription(exact.id) : exact.preset.name)
                : t('presetNone');
        $('updatePreset').hidden = !modified;
        $('deletePreset').hidden = !custom;
        const pasted = !!decodePreset($('presetName').value);
        $('savePreset').textContent = t(pasted ? 'addPreset' : 'savePreset');
    }

    $('presetName').addEventListener('input', renderPresets);

    $('saveForm').addEventListener('submit', async (event) => {
        event.preventDefault();
        const input = $('presetName');
        const shared = decodePreset(input.value);
        const name = shared ? (shared.name || t('sharedPreset')) : cleanPresetName(input.value);
        if (!shared && /^\s*VAM\d/.test(input.value)) return toast.show(t('codeInvalid'), { error: true });
        if (!name) return input.focus();

        // An imported preset must not silently replace one of the user's own
        const taken = (candidate) => customPresets.some((preset) => preset.name === candidate);
        let unique = name;
        for (let i = 2; shared && taken(unique); i++) unique = `${cleanPresetName(name).slice(0, 34)} (${i})`;

        const { video, audio } = shared ?? { video: state.videoSettings, audio: state.audioSettings };
        const replaced = customPresets.find((preset) => preset.name === unique);
        let id;
        if (!await guarded(async () => { id = await saveCustomPreset(unique, video, audio); })) return;
        Object.assign(state, { videoSettings: structuredClone(video), audioSettings: structuredClone(audio), lastPreset: id });
        input.value = '';
        await reloadPresets();
        changed();
        toast.show(t('presetSaved', unique), { action: replaced && { label: t('undo'), run: () => restorePreset(replaced) } });
    });

    async function restorePreset({ name, video, audio, created }) {
        await guarded(() => saveCustomPreset(name, video, audio, created));
        await reloadPresets();
    }

    $('updatePreset').addEventListener('click', async () => {
        const preset = activeCustomPreset();
        if (!await guarded(() => saveCustomPreset(preset.name, state.videoSettings, state.audioSettings, preset.created))) return;
        await reloadPresets();
        toast.show(t('presetSaved', preset.name), { action: { label: t('undo'), run: () => restorePreset(preset) } });
    });

    $('deletePreset').addEventListener('click', async () => {
        const preset = activeCustomPreset();
        if (!await guarded(() => chrome.storage.sync.remove(preset.id))) return;
        await reloadPresets();
        toast.show(t('presetDeleted', preset.name), { action: { label: t('undo'), run: () => restorePreset(preset) } });
    });

    $('sharePreset').addEventListener('click', async () => {
        const active = cards.find(({ card }) => card.getAttribute('aria-pressed') === 'true');
        const name = active ? (active.id in BUILT_IN_PRESETS ? presetName(active.id) : active.preset.name) : activeCustomPreset()?.name ?? '';
        try {
            await navigator.clipboard.writeText(encodePreset(name, state.videoSettings, state.audioSettings));
            toast.show(t('codeCopied'));
        } catch {
            toast.show(t('copyFailed'), { error: true });
        }
    });

    /* ---------------- Active tab ---------------- */

    let tab = null;
    let port = null;
    let meterPort = null;
    let reachable = null;     // null while the page has not answered yet
    let captured = false;     // the whole tab is processed by the offscreen document
    const frames = new Map(); // frame token -> status

    function sendState(next) {
        const message = pick(next, ENGINE_KEYS);
        port?.postMessage({ type: 'preview', state: message });
        if (captured) chrome.runtime.sendMessage({ type: 'vam:offscreen', action: 'state', state: message }).catch(() => {});
    }

    async function connect() {
        [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab) return;
        const { capturedTabs = [] } = await chrome.storage.session.get('capturedTabs');
        captured = capturedTabs.includes(tab.id);
        frames.clear();
        port = chrome.tabs.connect(tab.id, { name: 'vam:panel' });
        port.onMessage.addListener(onPageMessage);
        port.onDisconnect.addListener(() => {
            void chrome.runtime.lastError; // "Receiving end does not exist" on pages closed to extensions
            port = null;
            reachable = tab.status === 'loading' ? null : false;
            frames.clear();
            renderStatus();
        });
        updateMeter();
        renderStatus();
    }

    chrome.tabs.onUpdated.addListener((tabId, info, updated) => {
        if (tabId !== tab?.id || !info.status) return;
        tab = updated;
        if (info.status === 'complete' && !port) connect();
        else if (!port) {
            reachable = null;
            renderStatus();
        }
    });

    function onPageMessage(message) {
        if (message.type === 'status') {
            reachable = true;
            frames.set(message.frame, message);
            renderStatus();
        } else if (message.type === 'spectrum') {
            onSpectrum(message);
        } else if (message.type === 'screenshot') {
            if (message.error) return toast.show(t('screenshotBlocked'), { error: true });
            const name = message.title.replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 80) || 'frame';
            create('a', { href: message.data, download: `${name}.png` }).click();
            toast.show(t('screenshotSaved'));
        }
    }

    const sum = (key) => [...frames.values()].reduce((total, frame) => total + frame[key], 0);
    const mainFrame = () => [...frames.values()].reduce((best, frame) => (frame.score > (best?.score ?? 0) ? frame : best), null);

    function describePage() {
        const audioWanted = state.enabled && !isAudioNeutral(state.audioSettings);
        const blocked = [...frames.values()].some((frame) => Object.keys(frame.problems).length);
        const silent = [...frames.values()].some((frame) => frame.problems.silent);
        if (!state.enabled) return { kind: 'off', text: t('disabled'), action: [t('turnOn'), () => { state.enabled = true; changed(); }] };
        if (reachable === false) {
            const reloadable = /^https?:/.test(tab?.url ?? '') && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)/.test(tab.url);
            return reloadable
                ? { kind: 'warn', text: t('statusReload'), action: [t('reload'), () => chrome.tabs.reload(tab.id)] }
                : { kind: 'off', text: t('statusRestricted') };
        }
        if (reachable === null) return { kind: 'idle', text: '' };
        if (captured) return { kind: 'on', text: t('statusCaptured'), action: [t('stop'), () => setCapture(false)] };
        const counts = [sum('videos'), sum('audios')];
        if (silent || (audioWanted && blocked)) {
            return {
                kind: 'warn', text: t('statusBlocked'), action: [t('captureTab'), async () => {
                    await setCapture(true);
                    if (silent && captured) chrome.tabs.reload(tab.id); // the player gets its sound back
                }]
            };
        }
        if (audioWanted && [...frames.values()].some((frame) => frame.suspended)) return { kind: 'warn', text: t('statusGesture') };
        if (!counts[0] && !counts[1]) return { kind: 'idle', text: t('statusEmpty') };
        return { kind: 'on', text: t('statusFound', counts) };
    }

    let statusAction = null;
    $('statusAction').addEventListener('click', () => statusAction?.());

    function renderStatus() {
        const { kind, text, action } = describePage();
        $('status').dataset.kind = kind;
        $('statusText').textContent = text;
        $('statusText').title = text;
        $('statusAction').hidden = !action;
        if (action) [$('statusAction').textContent, statusAction] = action;
        const hasVideo = reachable && !!mainFrame()?.score;
        $('pip').hidden = !hasVideo;
        $('screenshot').hidden = !hasVideo;
    }

    async function setCapture(on) {
        try {
            if (on) {
                const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
                captured = await chrome.runtime.sendMessage({ type: 'vam:capture-start', tabId: tab.id, streamId });
                toast.show(t(captured ? 'captureStarted' : 'captureFailed'), { error: !captured });
            } else {
                await chrome.runtime.sendMessage({ type: 'vam:capture-stop', tabId: tab.id });
                captured = false;
            }
        } catch {
            toast.show(t('captureFailed'), { error: true });
        }
        updateMeter();
        renderStatus();
    }

    $('pip').addEventListener('click', async () => {
        // The click only counts for the page when it arrives through chrome.scripting
        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            func: (frame) => globalThis.__vamTogglePip?.(frame) ?? null,
            args: [mainFrame().frame]
        }).catch(() => []);
        if (!results.some(({ result }) => result === true)) toast.show(t('pipFailed'), { error: true });
    });

    $('screenshot').addEventListener('click', () => port?.postMessage({ type: 'screenshot', frame: mainFrame().frame }));

    /* ---------------- Live spectrum ---------------- */

    let metering = false;

    function onSpectrum({ bands, limiting }) {
        spectrum = bands.map((level, i) => Math.max(level, (spectrum[i] ?? 0) * 0.86));
        $('limiter').classList.toggle('active', limiting);
    }

    function updateMeter() {
        const wanted = currentTab === 'equalizer';
        if (wanted) port?.postMessage({ type: 'meter', on: true });
        else if (metering) port?.postMessage({ type: 'meter', on: false });
        meterPort?.disconnect();
        meterPort = null;
        if (wanted && captured) {
            meterPort = chrome.runtime.connect({ name: `vam:meter:${tab.id}` });
            meterPort.onMessage.addListener(onSpectrum);
            meterPort.onDisconnect.addListener(() => { meterPort = null; });
        }
        if (wanted && !metering) requestAnimationFrame(meterLoop);
        metering = wanted;
    }

    let lastTick = 0;
    function meterLoop(now) {
        if (!metering) return;
        if (now - lastTick > 33) {
            lastTick = now;
            (meterPort ?? port)?.postMessage({ type: 'tick' });
            drawEqualizer();
            spectrum = spectrum.map((level) => level * 0.94); // falls back when nothing plays
        }
        requestAnimationFrame(meterLoop);
    }

    /* ---------------- Tabs ---------------- */

    const TABS = ['video', 'audio', 'equalizer', 'presets'];
    const TAB_KEYS = {
        video: [...Object.keys(VIDEO_CONTROLS), ...Object.keys(VIDEO_FLAGS)],
        audio: ['volume', 'bass', 'treble', 'pan', 'width', 'stereoReverse', 'leveler', 'reverb', 'delay'],
        equalizer: ['equalizer']
    };
    let currentTab = TABS.includes(localStorage.getItem('tab')) ? localStorage.getItem('tab') : 'video';

    function showTab(name) {
        currentTab = name;
        localStorage.setItem('tab', name);
        document.body.dataset.tab = name;
        for (const id of TABS) {
            const selected = id === name;
            $(`tab-${id}`).setAttribute('aria-selected', selected);
            $(`tab-${id}`).tabIndex = selected ? 0 : -1;
            $(`panel-${id}`).hidden = !selected;
        }
        document.querySelector('main').scrollTop = 0;
        updateMeter();
        renderEqualizer();
    }

    for (const id of TABS) {
        $(`tab-${id}`).addEventListener('click', () => showTab(id));
        $(`tab-${id}`).addEventListener('keydown', (event) => {
            const shift = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
            if (!shift) return;
            const next = TABS[(TABS.indexOf(id) + shift + TABS.length) % TABS.length];
            showTab(next);
            $(`tab-${next}`).focus();
        });
    }

    /* ---------------- Rendering ---------------- */

    function render() {
        $('enabled').checked = state.enabled;
        document.body.classList.toggle('disabled', !state.enabled);

        for (const id of Object.keys(rows)) {
            if (rows[id].input) rows[id].input.checked = valueOf(id);
            else renderSlider(id);
        }
        for (const [speed, chip] of speedChips) chip.setAttribute('aria-pressed', valueOf('speed') === speed);
        for (const key of ['flipH', 'flipV']) $(key).setAttribute('aria-pressed', valueOf(key));
        $('rotate').setAttribute('aria-pressed', valueOf('rotate') !== 0);
        $('rotateValue').textContent = `${valueOf('rotate')}°`;

        for (const button of document.querySelectorAll('[data-reset]')) {
            button.classList.toggle('visible', button.dataset.reset.split(' ').some(isChanged));
        }
        for (const [name, keys] of Object.entries(TAB_KEYS)) $(`tab-${name}`).classList.toggle('changed', keys.some(isChanged));

        renderEqualizer();
        renderPresets();
        renderStatus();
    }

    // Everything that is not covered by data-i18n attributes
    function relocalize() {
        i18n.localizePage();
        $('language').value = i18n.getLanguage();
        numbers = new Intl.NumberFormat(i18n.getLanguage());
        for (const [speed, chip] of speedChips) chip.textContent = format('speed', speed);
        buildPresets();
        render();
    }

    /* ---------------- Header and footer ---------------- */

    $('enabled').addEventListener('change', () => {
        state.enabled = $('enabled').checked;
        changed();
    });

    // Hold to see the original picture and hear the original sound
    const compare = $('compare');
    const compareWith = (original) => {
        compare.setAttribute('aria-pressed', original);
        sendState(original ? { ...state, enabled: false } : state);
    };
    compare.addEventListener('pointerdown', (event) => {
        compare.setPointerCapture(event.pointerId);
        compareWith(true);
    });
    for (const type of ['pointerup', 'pointercancel', 'blur']) compare.addEventListener(type, () => compareWith(false));
    compare.addEventListener('keydown', (event) => { if (event.key === ' ' && !event.repeat) compareWith(true); });
    compare.addEventListener('keyup', (event) => { if (event.key === ' ') compareWith(false); });

    $('resetAll').addEventListener('click', () => {
        withUndo(t('settingsResetDone'), () => Object.assign(state, {
            videoSettings: defaultVideo(), audioSettings: defaultAudio(), lastPreset: 'default'
        }));
    });

    $('language').append(...Object.entries(i18n.LANGUAGES).map(([code, name]) => create('option', { value: code }, name)));
    $('language').addEventListener('change', async () => {
        if (!await guarded(() => chrome.storage.sync.set({ language: $('language').value }))) return;
        await i18n.init();
        toast.hide(); // it still speaks the previous language
        relocalize();
    });

    $('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

    /* ---------------- Tooltips ---------------- */

    const tooltip = $('tooltip');
    let tooltipTimer = 0;
    const hideTooltip = () => {
        clearTimeout(tooltipTimer);
        tooltip.hidden = true;
    };
    document.addEventListener('pointerover', (event) => {
        const target = event.target.closest?.('[data-tip]');
        hideTooltip();
        if (!target || !state.showTooltips) return;
        tooltipTimer = setTimeout(() => {
            tooltip.textContent = t(target.dataset.tip);
            tooltip.hidden = false;
            const box = target.getBoundingClientRect();
            const below = box.bottom + 6;
            tooltip.style.left = `${Math.min(box.left, window.innerWidth - tooltip.offsetWidth - 12)}px`;
            tooltip.style.top = `${below + tooltip.offsetHeight > window.innerHeight - 8 ? box.top - tooltip.offsetHeight - 6 : below}px`;
        }, 450);
    });
    document.addEventListener('pointerdown', hideTooltip);
    document.querySelector('main').addEventListener('scroll', hideTooltip, { passive: true });

    /* ---------------- Start ---------------- */

    // Shortcuts, the options page or another device may change settings meanwhile
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'session' && changes.capturedTabs && tab) {
            captured = (changes.capturedTabs.newValue ?? []).includes(tab.id);
            updateMeter();
            renderStatus();
        }
        if (area !== 'sync') return;
        if (Object.keys(changes).some((key) => key.startsWith(PRESET_PREFIX))) reloadPresets();
        if (changes.uiTheme) theme.apply(changes.uiTheme.newValue);
        if (saveTimer) return; // the popup holds something newer
        const next = { ...state };
        for (const key of STATE_KEYS) if (key in changes) next[key] = changes[key].newValue;
        state = normalizeState(next);
        render();
    });

    await Promise.all([
        i18n.init(),
        migrateStorage().catch(() => {}) // normally done on update; harmless when there is nothing to do
    ]);
    state = normalizeState(await chrome.storage.sync.get(STATE_KEYS));
    customPresets = await listCustomPresets();
    theme.apply(state.uiTheme);
    showTab(currentTab);
    relocalize();
    document.documentElement.classList.remove('loading');
    connect();
})();
