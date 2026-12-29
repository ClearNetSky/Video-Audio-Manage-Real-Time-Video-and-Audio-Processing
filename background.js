importScripts('shared/settings.js', 'shared/i18n.js');

const {
  STATE_KEYS, ENGINE_KEYS, VIDEO_CONTROLS, AUDIO_CONTROLS, BUILT_IN_PRESETS,
  normalizeState, defaultVideo, defaultAudio, unpackPreset, listCustomPresets, migrateStorage
} = VAMSettings;

const readState = async () => normalizeState(await chrome.storage.sync.get(STATE_KEYS));

/* ---------------- Install & update ---------------- */

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  try {
    await migrateStorage();
  } catch (error) {
    console.warn('Custom presets stay in the old format until there is room for them', error);
  }
  const stored = await chrome.storage.sync.get(['videoSettings', 'audioSettings']);
  if (!stored.videoSettings || !stored.audioSettings) {
    await chrome.storage.sync.set({ ...await readState(), lastPreset: 'default' });
  }
  await updateBadge();
  if (reason === 'install' || reason === 'update') await injectIntoOpenTabs();
});

chrome.runtime.onStartup.addListener(() => updateBadge());

// Browsers start content scripts with the next navigation only. Without this,
// tabs that are already open ignore the extension until they are reloaded.
async function injectIntoOpenTabs() {
  const scripts = chrome.runtime.getManifest().content_scripts;
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'], discarded: false });

  const inject = async (tab) => {
    for (const { js, world = 'ISOLATED' } of scripts) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: js, world, injectImmediately: true });
    }
  };
  // A few at a time, and a frozen tab must not hold up the others
  while (tabs.length) {
    await Promise.allSettled(tabs.splice(0, 5).map((tab) => Promise.race([
      inject(tab),
      new Promise((resolve) => setTimeout(resolve, 3000))
    ])));
  }
}

/* ---------------- Toolbar badge ---------------- */

async function updateBadge() {
  const { enabled } = await readState();
  await chrome.action.setBadgeBackgroundColor({ color: '#6b7280' });
  await chrome.action.setBadgeText({ text: enabled ? '' : 'OFF' });
}

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'sync') return;
  if (changes.enabled) updateBadge();
  if (ENGINE_KEYS.some((key) => key in changes) && (await capturedTabs()).length) {
    tellOffscreen('state', { state: await readState() }).catch(() => {}); // it may be closing right now
  }
});

/* ---------------- Keyboard shortcuts ---------------- */

// While shortcuts are being pressed the draft is newer than storage. Writes are
// grouped, because chrome.storage.sync allows only 120 of them per minute.
let draft = null;
let changedKeys = new Set();
let saveTimer = 0;

async function edit(keys, change) {
  const state = await (draft ??= readState());
  await change(state);
  keys.forEach((key) => changedKeys.add(key));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
  return state;
}

async function save() {
  const [pending, keys] = [draft, [...changedKeys]];
  draft = null;
  changedKeys = new Set();
  const state = await pending;
  await chrome.storage.sync.set(Object.fromEntries(keys.map((key) => [key, state[key]])));
}

const step = (value, control, delta) => Math.min(control.max, Math.max(control.min, value + delta));

// 100% sits in the middle of the bar, the same as on the slider in the popup
const volumeLevel = (volume) => (volume <= 100 ? volume / 2 : 50 + (volume - 100) / (AUDIO_CONTROLS.volume.max - 100) * 50);

const SHORTCUTS = {
  'toggle-extension': async () => {
    const { enabled } = await edit(['enabled'], (s) => { s.enabled = !s.enabled; });
    return { text: enabled ? 'enabled' : 'disabled' };
  },
  'reset-settings': async () => {
    await edit(['videoSettings', 'audioSettings', 'lastPreset'], (s) => {
      Object.assign(s, { videoSettings: defaultVideo(), audioSettings: defaultAudio(), lastPreset: 'default' });
    });
    return { text: 'settingsResetDone' };
  },
  'volume-up': () => changeVolume(1),
  'volume-down': () => changeVolume(-1),
  'speed-up': () => changeSpeed(25),
  'speed-down': () => changeSpeed(-25),
  'next-preset': async () => {
    const custom = await listCustomPresets();
    const order = [...Object.keys(BUILT_IN_PRESETS), ...custom.map((preset) => preset.id)];
    let id;
    await edit(['videoSettings', 'audioSettings', 'lastPreset', 'enabled'], (s) => {
      id = order[(order.indexOf(s.lastPreset) + 1) % order.length];
      const { video, audio } = custom.find((preset) => preset.id === id) ?? unpackPreset(BUILT_IN_PRESETS[id]);
      Object.assign(s, { videoSettings: video, audioSettings: audio, lastPreset: id, enabled: true });
    });
    const name = custom.find((preset) => preset.id === id)?.name;
    return name ? { raw: name } : { text: 'preset' + id[0].toUpperCase() + id.slice(1) };
  }
};

// While the effects are off, a changed number would promise something nobody can hear
async function changeVolume(direction) {
  const state = await edit(['audioSettings'], (s) => {
    if (!s.enabled) return;
    const { volume } = s.audioSettings;
    const size = volume + direction > 100 ? 25 : 10;
    s.audioSettings.volume = step(volume, AUDIO_CONTROLS.volume, direction * size);
  });
  if (!state.enabled) return { text: 'disabled' };
  const { volume } = state.audioSettings;
  return { text: 'volume', value: volume, unit: '%', level: volumeLevel(volume) };
}

async function changeSpeed(delta) {
  const state = await edit(['videoSettings'], (s) => {
    if (s.enabled) s.videoSettings.speed = step(s.videoSettings.speed, VIDEO_CONTROLS.speed, delta);
  });
  if (!state.enabled) return { text: 'disabled' };
  return { text: 'speed', value: state.videoSettings.speed / 100, unit: '×' };
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'picture-in-picture') {
    // Must run right away: picture-in-picture needs the key press to be recent
    chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => globalThis.__vamTogglePip?.()
    }).catch(() => {});
    return;
  }
  const shortcut = SHORTCUTS[command];
  if (!shortcut) return;

  const { text, raw, value, unit, level } = await shortcut();
  const state = await (draft ?? readState());
  const message = { type: 'vam:update', state };
  if (state.showHud) {
    await i18n.init();
    message.text = raw ?? i18n.getMessage(text);
    if (unit) message.text += `  ${value.toLocaleString(i18n.getLanguage())}${unit}`;
    message.level = level;
  }
  const target = tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (target?.id) chrome.tabs.sendMessage(target.id, message).catch(() => {}); // no content script there
});

/* ---------------- Whole-tab processing ---------------- */

// Some sites keep their audio out of reach of the content script. The popup can
// then capture the tab, and an offscreen document runs the same effects on it.
const OFFSCREEN_PAGE = 'offscreen/offscreen.html';

const capturedTabs = async () => (await chrome.storage.session.get('capturedTabs')).capturedTabs ?? [];
const tellOffscreen = (action, data) => chrome.runtime.sendMessage({ type: 'vam:offscreen', action, ...data });

async function setCaptured(tabId, on) {
  const tabs = (await capturedTabs()).filter((id) => id !== tabId);
  if (on) tabs.push(tabId);
  await chrome.storage.session.set({ capturedTabs: tabs });
  chrome.tabs.sendMessage(tabId, { type: 'vam:captured', on }).catch(() => {}); // the tab may be gone
  if (!tabs.length) await chrome.offscreen.closeDocument().catch(() => {});
}

async function startCapture(tabId, streamId) {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (!contexts.length) {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PAGE,
      reasons: ['USER_MEDIA'],
      justification: 'Applies the equalizer and audio effects to the captured tab'
    });
  }
  const answer = await tellOffscreen('start', { tabId, streamId, state: await readState() });
  if (answer?.ok) await setCaptured(tabId, true);
  return !!answer?.ok;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'vam:is-captured':
      capturedTabs().then((tabs) => sendResponse(tabs.includes(sender.tab?.id)));
      return true;
    case 'vam:capture-start':
      startCapture(message.tabId, message.streamId).then(sendResponse, () => sendResponse(false));
      return true;
    case 'vam:capture-stop':
      tellOffscreen('stop', { tabId: message.tabId }).catch(() => {}).then(() => sendResponse(true));
      return true;
    case 'vam:capture-ended': // reported by the offscreen document: stopped, closed or crashed
      setCaptured(message.tabId, false);
      break;
  }
});
