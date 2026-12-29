// Localization utility with runtime language switching.
// Chrome's i18n API is locked to the browser UI language, so when the user
// picks a language explicitly, messages are loaded directly from
// _locales/<lang>/messages.json instead.
const i18n = {
    // Native names, shown in the language menus
    LANGUAGES: { en: 'English', ru: 'Русский', es: 'Español', de: 'Deutsch', fr: 'Français' },
    _messages: null,
    _language: 'en',

    _resolve(setting) {
        const wanted = setting && setting !== 'auto' ? setting : chrome.i18n.getUILanguage();
        const language = String(wanted).toLowerCase().split(/[-_]/)[0];
        return language in this.LANGUAGES ? language : 'en';
    },

    // Resolves the language from storage and loads its message catalog.
    // Must be awaited before getMessage()/localizePage() are used.
    async init() {
        const { language } = await chrome.storage.sync.get('language');
        const resolved = this._resolve(language);
        if (this._messages && resolved === this._language) return;
        this._language = resolved;
        try {
            const response = await fetch(chrome.runtime.getURL(`_locales/${resolved}/messages.json`));
            this._messages = await response.json();
        } catch {
            this._messages = null; // getMessage() falls back to the browser language
        }
    },

    getLanguage() {
        return this._language;
    },

    getMessage(key, substitutions = []) {
        const values = [].concat(substitutions).map(String);
        const message = this._messages?.[key]?.message;
        if (message === undefined) return chrome.i18n.getMessage(key, values) || key;
        return message.replace(/\$(\d)/g, (match, index) => values[index - 1] ?? match);
    },

    // data-i18n fills the text; data-i18n-title, -placeholder and -aria-label the attributes
    localizePage() {
        document.documentElement.lang = this._language;
        for (const element of document.querySelectorAll('[data-i18n]')) {
            element.textContent = this.getMessage(element.dataset.i18n);
        }
        for (const attribute of ['title', 'placeholder', 'aria-label']) {
            for (const element of document.querySelectorAll(`[data-i18n-${attribute}]`)) {
                element.setAttribute(attribute, this.getMessage(element.getAttribute(`data-i18n-${attribute}`)));
            }
        }
    }
};
