/*
 * Single source of truth for settings: defaults, limits, built-in presets,
 * validation, preset storage and share codes.
 *
 * Classic script (no modules) so the content script, the service worker, the
 * popup, the options page and the offscreen document can all load it.
 */
(function (root) {
    'use strict';

    const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    const EQ_LIMIT = 12;

    // step     - rounding while dragging and one arrow-key press
    // coarse   - rounding above the default for controls with a long upper range
    const VIDEO_CONTROLS = {
        speed:       { def: 100, min: 25, max: 400, step: 5 },
        brightness:  { def: 100, min: 0, max: 200, step: 1 },
        contrast:    { def: 100, min: 0, max: 200, step: 1 },
        saturation:  { def: 100, min: 0, max: 200, step: 1 },
        gamma:       { def: 100, min: 50, max: 200, step: 1 },
        sharpness:   { def: 0, min: -100, max: 100, step: 1 },
        temperature: { def: 0, min: -100, max: 100, step: 1 },
        hue:         { def: 0, min: -180, max: 180, step: 1 },
        grayscale:   { def: 0, min: 0, max: 100, step: 1 },
        invert:      { def: 0, min: 0, max: 100, step: 1 },
        sepia:       { def: 0, min: 0, max: 100, step: 1 },
        blur:        { def: 0, min: 0, max: 20, step: 0.5 },
        opacity:     { def: 100, min: 0, max: 100, step: 1 },
        vignette:    { def: 0, min: 0, max: 100, step: 1 },
        zoom:        { def: 100, min: 100, max: 300, step: 5 },
        rotate:      { def: 0, min: 0, max: 270, step: 90 }
    };
    const VIDEO_FLAGS = { preservePitch: true, flipH: false, flipV: false };

    const AUDIO_CONTROLS = {
        volume:        { def: 100, min: 0, max: 600, step: 1, coarse: 5 },
        bass:          { def: 0, min: -20, max: 20, step: 1 },
        treble:        { def: 0, min: -12, max: 12, step: 1 },
        pan:           { def: 0, min: -100, max: 100, step: 1 },
        width:         { def: 100, min: 0, max: 200, step: 1 },
        levelerAmount: { def: 50, min: 0, max: 100, step: 1 },
        reverbLevel:   { def: 30, min: 0, max: 100, step: 1 },
        delayLevel:    { def: 30, min: 0, max: 100, step: 1 }
    };
    const AUDIO_FLAGS = { stereoReverse: false, leveler: false, reverb: false, delay: false };

    /* ---------------- Validation ---------------- */

    // Values come from storage, imported files, share codes and page messages,
    // so nothing is trusted: wrong types fall back to the default, numbers are
    // clamped (an unchecked "volume: 5000" in a file would be painful to hear).
    function toNumber(value, control) {
        const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
        if (typeof n !== 'number' || !Number.isFinite(n)) return control.def;
        return Math.min(control.max, Math.max(control.min, n));
    }

    function normalizeGroup(raw, controls, flags) {
        const source = raw && typeof raw === 'object' ? raw : {};
        const result = {};
        for (const key of Object.keys(controls)) result[key] = toNumber(source[key], controls[key]);
        for (const key of Object.keys(flags)) {
            result[key] = typeof source[key] === 'boolean' ? source[key] : flags[key];
        }
        return result;
    }

    function normalizeVideo(raw) {
        const video = normalizeGroup(raw, VIDEO_CONTROLS, VIDEO_FLAGS);
        video.rotate = (Math.round(video.rotate / 90) * 90) % 360;
        return video;
    }

    function normalizeAudio(raw) {
        const audio = normalizeGroup(raw, AUDIO_CONTROLS, AUDIO_FLAGS);
        const bands = Array.isArray(raw?.equalizer) ? raw.equalizer : [];
        const limits = { def: 0, min: -EQ_LIMIT, max: EQ_LIMIT };
        audio.equalizer = EQ_FREQUENCIES.map((_, i) => toNumber(bands[i], limits));
        return audio;
    }

    // Always build fresh objects: sharing one default "equalizer" array between
    // states used to let slider moves corrupt the defaults themselves
    const defaultVideo = () => normalizeVideo(null);
    const defaultAudio = () => normalizeAudio(null);

    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    // Level sliders do nothing while their effect is off, so they do not count
    function isAudioNeutral(audio) {
        const a = normalizeAudio(audio);
        return a.volume === 100 && a.bass === 0 && a.treble === 0 && a.pan === 0 && a.width === 100 &&
            !a.stereoReverse && !a.leveler && !a.reverb && !a.delay && a.equalizer.every((gain) => gain === 0);
    }

    // Rounds to the control's own step (kept out of normalize so typed values survive)
    function snap(value, control) {
        const step = control.coarse && value > control.def ? control.coarse : control.step;
        const rounded = Math.round(value / step) * step;
        return Math.min(control.max, Math.max(control.min, Number(rounded.toFixed(2))));
    }

    /* ---------------- Preferences ---------------- */

    const PREFERENCES = {
        enabled: { def: true },
        reverbQuality: { def: 'medium', options: ['low', 'medium', 'high'] },
        uiTheme: { def: 'dark', options: ['dark', 'light', 'system'] },
        language: { def: 'auto', options: ['auto', 'en', 'ru', 'es', 'de', 'fr'] },
        showTooltips: { def: true },
        showHud: { def: true }
    };

    function normalizePreference(key, value) {
        const pref = PREFERENCES[key];
        if (pref.options) return pref.options.includes(value) ? value : pref.def;
        return typeof value === 'boolean' ? value : pref.def;
    }

    // Everything the page engine needs
    const ENGINE_KEYS = ['videoSettings', 'audioSettings', 'enabled', 'reverbQuality'];
    const STATE_KEYS = [...ENGINE_KEYS, 'lastPreset', 'uiTheme', 'language', 'showTooltips', 'showHud'];

    function normalizeState(data) {
        const state = {
            videoSettings: normalizeVideo(data?.videoSettings),
            audioSettings: normalizeAudio(data?.audioSettings),
            lastPreset: typeof data?.lastPreset === 'string' ? data.lastPreset : ''
        };
        for (const key of Object.keys(PREFERENCES)) state[key] = normalizePreference(key, data?.[key]);
        return state;
    }

    /* ---------------- Built-in presets ---------------- */

    // Only the differences from the defaults
    const BUILT_IN_PRESETS = {
        default: { video: {}, audio: {} },
        cinematic: {
            video: { brightness: 90, contrast: 120, saturation: 90, sharpness: 10, vignette: 15 },
            audio: { bass: 5, equalizer: [0, 0, 0, -2, -3, -2, 0, 2, 0, 0] }
        },
        vintage: {
            video: { brightness: 95, contrast: 110, saturation: 85, sharpness: -5, sepia: 40, blur: 1, vignette: 25, temperature: 10 },
            audio: { bass: 2, reverb: true, reverbLevel: 25, equalizer: [0, 0, -3, -4, 2, 3, 0, -2, -4, -6] }
        },
        night: {
            // Warm on purpose: less blue light is the whole point of a night mode
            video: { brightness: 70, contrast: 90, saturation: 80, temperature: 35, vignette: 10 },
            audio: { volume: 80, bass: -2, leveler: true, levelerAmount: 40, equalizer: [0, 0, 0, 0, -3, -3, -2, 0, 0, 0] }
        },
        bassBoost: {
            video: {},
            audio: { bass: 12, equalizer: [10, 8, 6, 4, 2, 0, 0, 0, 0, 0] }
        },
        voiceClarity: {
            video: { sharpness: 5 },
            audio: { bass: -5, equalizer: [-4, -4, -2, 0, 4, 6, 4, 0, -2, -3] }
        },
        warm: {
            video: { brightness: 105, contrast: 105, saturation: 110, hue: 10, sepia: 15, vignette: 5, temperature: 20 },
            audio: { bass: 3, equalizer: [2, 2, 1, 0, 0, 0, -1, -2, -2, -2] }
        },
        cool: {
            video: { contrast: 105, saturation: 95, sharpness: 5, hue: -15, temperature: -20 },
            audio: { equalizer: [0, 0, 0, 0, 0, 2, 3, 3, 2, 2] }
        },
        highContrast: {
            video: { contrast: 150, saturation: 120, sharpness: 15, vignette: 20 },
            audio: {}
        },
        lecture: {
            video: { speed: 150, sharpness: 10 },
            audio: { bass: -4, leveler: true, levelerAmount: 55, equalizer: [-4, -4, -2, 0, 3, 5, 4, 1, -1, -2] }
        },
        nightcore: {
            video: { speed: 125, preservePitch: false, saturation: 125, contrast: 105 },
            audio: { bass: 4, treble: 3 }
        },
        slowed: {
            video: { speed: 85, preservePitch: false, brightness: 88, saturation: 85, temperature: -12, vignette: 25 },
            audio: { bass: 5, treble: -2, reverb: true, reverbLevel: 40 }
        }
    };

    const EQ_PRESETS = {
        flat:       [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        bass:       [8, 7, 5, 3, 1, 0, 0, 0, 0, 0],
        treble:     [0, 0, 0, 0, 0, 1, 3, 5, 6, 7],
        vocal:      [-3, -3, -2, 0, 3, 5, 4, 2, 0, -2],
        rock:       [5, 4, 3, 1, -1, -1, 1, 3, 4, 5],
        pop:        [-1, 1, 3, 4, 3, 1, -1, -1, 1, 2],
        electronic: [6, 5, 2, 0, -2, 1, 0, 2, 5, 6],
        classical:  [4, 3, 2, 1, -1, -1, 0, 2, 3, 4]
    };

    function unpackPreset(preset) {
        // v2.x stored { videoSettings, audioSettings }, v3 stores { video, audio } differences
        return {
            video: normalizeVideo(preset?.video ?? preset?.videoSettings),
            audio: normalizeAudio(preset?.audio ?? preset?.audioSettings)
        };
    }

    function differences(values, defaults) {
        const result = {};
        for (const key of Object.keys(defaults)) {
            if (!same(values[key], defaults[key])) result[key] = values[key];
        }
        return result;
    }

    function packPreset(video, audio) {
        return {
            video: differences(normalizeVideo(video), defaultVideo()),
            audio: differences(normalizeAudio(audio), defaultAudio())
        };
    }

    /* ---------------- Custom presets in storage ---------------- */

    // One storage item per preset. v2.x kept all of them in a single item, and
    // chrome.storage.sync silently refuses items above 8 KB (~16 presets).
    const PRESET_PREFIX = 'preset:';
    const PRESET_NAME_LIMIT = 40;

    const cleanPresetName = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, PRESET_NAME_LIMIT);

    function readCustomPresets(data) {
        return Object.keys(data || {})
            .filter((key) => key.startsWith(PRESET_PREFIX) && data[key] && typeof data[key] === 'object')
            .map((key) => ({ id: key, name: key.slice(PRESET_PREFIX.length), created: Number(data[key].created) || 0, ...unpackPreset(data[key]) }))
            .sort((a, b) => a.created - b.created || a.name.localeCompare(b.name));
    }

    async function listCustomPresets() {
        return readCustomPresets(await chrome.storage.sync.get(null));
    }

    async function saveCustomPreset(name, video, audio, created = Date.now()) {
        const id = PRESET_PREFIX + cleanPresetName(name);
        await chrome.storage.sync.set({ [id]: { ...packPreset(video, audio), created } });
        return id;
    }

    // Converts a v2.x "customPresets" map into storage items
    function convertLegacyPresets(map) {
        const items = {};
        let created = Date.now();
        for (const [name, preset] of Object.entries(map && typeof map === 'object' ? map : {})) {
            const clean = cleanPresetName(name);
            if (!clean || !preset || typeof preset !== 'object') continue;
            const { video, audio } = unpackPreset(preset);
            items[PRESET_PREFIX + clean] = { ...packPreset(video, audio), created: created++ };
        }
        return items;
    }

    // The old item is removed only after the new ones are safely stored
    async function migrateStorage() {
        const { customPresets, lastPreset } = await chrome.storage.sync.get(['customPresets', 'lastPreset']);
        if (!customPresets) return false;
        const update = convertLegacyPresets(customPresets);
        const active = PRESET_PREFIX + cleanPresetName(lastPreset);
        if (lastPreset && update[active]) update.lastPreset = active;
        await chrome.storage.sync.set(update);
        await chrome.storage.sync.remove('customPresets');
        return true;
    }

    /* ---------------- Backup files ---------------- */

    function buildBackup(data, version) {
        const state = normalizeState(data);
        const customPresets = {};
        for (const preset of readCustomPresets(data)) {
            customPresets[preset.name] = { videoSettings: preset.video, audioSettings: preset.audio };
        }
        return { app: 'video-audio-manager', version, ...state, customPresets };
    }

    // Returns only known, validated keys. Accepts files made by v2.x too.
    function parseBackup(text) {
        const data = JSON.parse(text);
        const known = [...STATE_KEYS, 'customPresets'];
        if (!data || typeof data !== 'object' || Array.isArray(data) || !known.some((key) => key in data)) {
            throw new TypeError('not a settings file');
        }
        const items = convertLegacyPresets(data.customPresets);
        if ('videoSettings' in data) items.videoSettings = normalizeVideo(data.videoSettings);
        if ('audioSettings' in data) items.audioSettings = normalizeAudio(data.audioSettings);
        for (const key of Object.keys(PREFERENCES)) {
            if (key in data) items[key] = normalizePreference(key, data[key]);
        }
        const last = typeof data.lastPreset === 'string' ? data.lastPreset : '';
        const custom = last.startsWith(PRESET_PREFIX) ? last : PRESET_PREFIX + cleanPresetName(last);
        items.lastPreset = items[custom] ? custom : (Object.hasOwn(BUILT_IN_PRESETS, last) ? last : '');
        return items;
    }

    /* ---------------- Share codes ---------------- */

    const SHARE_PREFIX = 'VAM3-';

    function encodePreset(name, video, audio) {
        const bytes = new TextEncoder().encode(JSON.stringify({ n: cleanPresetName(name), ...packPreset(video, audio) }));
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return SHARE_PREFIX + btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    }

    // Returns null for anything that is not a valid code
    function decodePreset(code) {
        const match = new RegExp(SHARE_PREFIX + '([\\w-]+)').exec(String(code ?? ''));
        if (!match || match[1].length > 8000) return null;
        try {
            const binary = atob(match[1].replaceAll('-', '+').replaceAll('_', '/'));
            const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))));
            if (!data || typeof data !== 'object') return null;
            return { name: cleanPresetName(data.n), ...unpackPreset(data) };
        } catch {
            return null;
        }
    }

    root.VAMSettings = {
        EQ_FREQUENCIES, EQ_LIMIT, VIDEO_CONTROLS, VIDEO_FLAGS, AUDIO_CONTROLS,
        BUILT_IN_PRESETS, EQ_PRESETS, PREFERENCES, ENGINE_KEYS, STATE_KEYS, PRESET_PREFIX, PRESET_NAME_LIMIT,
        normalizeVideo, normalizeAudio, normalizeState, defaultVideo, defaultAudio,
        isAudioNeutral, same, snap,
        unpackPreset, cleanPresetName, readCustomPresets, listCustomPresets, saveCustomPreset,
        migrateStorage, buildBackup, parseBackup, encodePreset, decodePreset
    };
})(globalThis);
