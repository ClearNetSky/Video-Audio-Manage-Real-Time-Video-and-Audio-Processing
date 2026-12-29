// Interface helpers shared by the popup and the options page.
// Loaded in <head> without "defer": the theme has to be set before the first paint.

const theme = {
    _system: matchMedia('(prefers-color-scheme: light)'),

    // localStorage mirrors the stored setting because chrome.storage is
    // asynchronous and would let a light interface flash dark first
    apply(setting) {
        if (setting) localStorage.setItem('theme', setting);
        const chosen = localStorage.getItem('theme') || 'dark';
        const light = chosen === 'light' || (chosen === 'system' && this._system.matches);
        document.documentElement.dataset.theme = light ? 'light' : 'dark';
    }
};
theme._system.addEventListener('change', () => theme.apply());
theme.apply();

const $ = (id) => document.getElementById(id);

const toast = {
    _timer: 0,

    // action: { label, run } adds a button, for example "Undo"
    show(message, { error = false, action = null } = {}) {
        const box = $('toast');
        const text = document.createElement('span');
        text.textContent = message;
        box.replaceChildren(text);
        if (action) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = action.label;
            button.addEventListener('click', () => {
                this.hide();
                action.run();
            });
            box.append(button);
        }
        box.classList.toggle('error', error);
        box.classList.add('show');
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this.hide(), action ? 6000 : 2600);
    },

    hide() {
        $('toast').classList.remove('show');
    }
};

// Storage calls can be refused (quota, write limits). Success must never be
// reported for something that was not saved.
async function guarded(operation) {
    try {
        await operation();
        return true;
    } catch (error) {
        const full = /quota/i.test(error?.message ?? '');
        toast.show(i18n.getMessage(full ? 'storageFull' : 'saveFailed'), { error: true });
        return false;
    }
}
