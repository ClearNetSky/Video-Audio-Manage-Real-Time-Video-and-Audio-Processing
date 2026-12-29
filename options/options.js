// Options page: every change is saved immediately
(async () => {
  'use strict';

  const { STATE_KEYS, PREFERENCES, normalizeState, buildBackup, parseBackup, migrateStorage } = VAMSettings;
  const t = (key, values) => i18n.getMessage(key, values);
  const { version } = chrome.runtime.getManifest();

  const SELECTS = ['uiTheme', 'reverbQuality'];
  const SWITCHES = ['showTooltips', 'showHud'];

  async function save(update) {
    if (await guarded(() => chrome.storage.sync.set(update))) toast.show(t('settingsSaved'));
  }

  /* ---------------- Rendering ---------------- */

  async function render() {
    const state = normalizeState(await chrome.storage.sync.get(STATE_KEYS));
    theme.apply(state.uiTheme);
    await i18n.init();
    i18n.localizePage();
    document.title = `${t('advancedSettings')} - ${t('extensionName')}`;
    $('version').textContent = version;

    $('language').replaceChildren(...[['auto', t('languageAuto')], ...Object.entries(i18n.LANGUAGES)]
      .map(([value, label]) => new Option(label, value)));
    $('language').value = state.language;
    for (const id of SELECTS) $(id).value = state[id];
    for (const id of SWITCHES) $(id).checked = state[id];
    await renderShortcuts();
  }

  /* ---------------- Preferences ---------------- */

  $('language').addEventListener('change', () => save({ language: $('language').value }));
  for (const id of SELECTS) $(id).addEventListener('change', () => save({ [id]: $(id).value }));
  for (const id of SWITCHES) $(id).addEventListener('change', () => save({ [id]: $(id).checked }));

  // Covers changes made here, in the popup and on other devices
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && Object.keys(PREFERENCES).some((key) => key in changes)) render();
  });

  /* ---------------- Keyboard shortcuts ---------------- */

  // Descriptions from the browser follow its own language, not the one chosen here
  const SHORTCUT_NAMES = {
    'toggle-extension': 'cmdToggle', 'reset-settings': 'cmdReset', 'volume-up': 'cmdVolumeUp', 'volume-down': 'cmdVolumeDown',
    'speed-up': 'cmdSpeedUp', 'speed-down': 'cmdSpeedDown', 'next-preset': 'cmdNextPreset', 'picture-in-picture': 'cmdPip'
  };

  async function renderShortcuts() {
    const commands = new Map((await chrome.commands.getAll()).map(({ name, shortcut }) => [name, shortcut]));
    $('shortcuts').replaceChildren(...Object.entries(SHORTCUT_NAMES).map(([name, key]) => {
      const row = document.createElement('div');
      const label = document.createElement('span');
      const shortcut = commands.get(name);
      const keys = document.createElement(shortcut ? 'kbd' : 'span');
      row.className = 'shortcut';
      label.textContent = t(key);
      keys.textContent = shortcut || t('shortcutNotSet');
      if (!shortcut) keys.className = 'unset';
      row.append(label, keys);
      return row;
    }));
  }

  $('openShortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
  window.addEventListener('focus', renderShortcuts); // back from the browser's shortcut page

  /* ---------------- Backup ---------------- */

  $('exportSettings').addEventListener('click', async () => {
    const backup = buildBackup(await chrome.storage.sync.get(null), version);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
    link.download = 'video_audio_manager_settings.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });

  $('importSettings').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', async () => {
    const [file] = $('importFile').files;
    $('importFile').value = '';
    if (!file) return;
    let items;
    try {
      items = parseBackup(await file.text());
    } catch {
      return toast.show(t('invalidFileFormat'), { error: true });
    }
    if (await guarded(() => chrome.storage.sync.set(items))) toast.show(t('settingsImported'));
  });

  /* ---------------- Reset ---------------- */

  $('resetToDefaults').addEventListener('click', async () => {
    const before = await chrome.storage.sync.get(STATE_KEYS);
    const { language, ...defaults } = normalizeState(null); // the interface should not switch language by surprise
    if (!await guarded(() => chrome.storage.sync.set({ ...defaults, lastPreset: 'default' }))) return;
    toast.show(t('settingsResetDone'), {
      action: { label: t('undo'), run: () => guarded(() => chrome.storage.sync.set(before)) }
    });
  });

  await migrateStorage().catch(() => {});
  await render();
  document.documentElement.classList.remove('loading');
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
})();
