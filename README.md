# 🎚️ Video & Audio Manager v3.0 - Chrome Extension

[English](#english) | [Русский](#russian)

---

<a name="english"></a>

## English

[![Chrome Web Store Version](https://img.shields.io/chrome-web-store/v/efkidfgpglnlabaphedbiglpdaigfkpj?color=blue)](https://chrome.google.com/webstore/detail/video-audio-manager/efkidfgpglnlabaphedbiglpdaigfkpj)
[![GitHub license](https://img.shields.io/badge/license-GPL--3.0-blue)](https://github.com/ClearNetSky/Video-Audio-Manage-Real-Time-Video-and-Audio-Processing/blob/main/LICENSE)
![Manifest Version](https://img.shields.io/badge/manifest-v3-important)
![Version](https://img.shields.io/badge/version-3.0.0-brightgreen)

**Picture and sound controls for video and audio on any website, in real time**  
*Created by Aristarh Ucolov*

### ✨ What's New in v3.0

- 🎨 **New design** - Blue for video, green for sound, amber for presets. Preset cards show what they do to the picture and the sound
- 🎵 **Equalizer you can drag** - Move the points of the curve, the live spectrum is right behind it. 8 ready-made curves
- 🔊 **Volume up to 600%** - A limiter is always on guard, so loud parts do not crackle
- 🗣️ **Even volume** - Lifts quiet speech and tames loud scenes
- 🎧 **Treble, stereo width and mono** - Mono helps when you listen with a single earbud
- 🖼️ **Gamma, zoom, rotate, mirror and flip** - Plus picture-in-picture and saving the current frame
- ⏩ **Speed up to 4x** - With or without pitch correction. Live streams are never sped up
- 🎭 **3 new presets and share codes** - Lecture, Nightcore, Slowed + reverb. Any preset can be copied as a text code and sent to a friend
- 🔇 **Sound on sites that hold it back** - The popup tells you when a site does not share its sound and offers to process the whole tab
- 🌐 **5 languages** - English, Русский, Español, Deutsch, Français
- ⌨️ **8 keyboard shortcuts** - With a short message over the video
- ⚡ **Works right away** - Open tabs no longer need a reload after installing or updating

**Changed:** the reset shortcut is now `Alt+Shift+0`, because current Chrome versions do not give `Alt+Shift+R` to extensions.

All fixes and older versions are in the [changelog](CHANGELOG.md).

### 🌟 Features

#### 🎬 Video
- **Playback**: Speed from 0.25x to 4x, original pitch on or off
- **Picture**: Brightness, contrast, saturation, gamma, sharpness, color temperature, hue
- **Effects**: Vignette, blur, black and white, sepia, invert colors, opacity
- **Frame**: Zoom up to 300%, rotate, mirror, flip, picture-in-picture, save the current frame

#### 🔊 Sound
- **Volume**: 0% to 600%, protected by a limiter
- **10-band equalizer**: 32 Hz to 16 kHz, ±12 dB, with a live spectrum
- **Tone**: Bass ±20 dB, treble ±12 dB
- **Stereo**: Balance, width from mono to extra wide, swap left and right
- **Effects**: Even volume, reverb, echo

#### 🎭 Presets
- **Cinematic** - Deeper contrast, calmer colors, a little more bass
- **Vintage** - Sepia, soft focus and the sound of an old radio
- **Night mode** - A darker, warmer picture; quiet speech stays audible, loud scenes do not startle
- **Bass boost** - Powerful low end
- **Clear voices** - For films and podcasts
- **Warm tones / Cool tones** - Cozy or crisp
- **High contrast** - Rich colors and sharp edges
- **Lecture** - 1.5x speed with even volume and clear speech
- **Nightcore** - Faster and higher
- **Slowed + reverb** - Slower and deeper

You can also save your own presets, share them as codes and back everything up to a file.

#### 👍 Good to Know
- Hold the compare button to see and hear the original
- Click any value to type an exact number, double-click a slider to reset it
- Presets, resets and deletions can be undone
- One set of settings applies to all websites

### ⌨️ Keyboard Shortcuts

| Action | Default |
|--------|---------|
| Turn effects on or off | `Alt+Shift+V` |
| Reset picture and sound | `Alt+Shift+0` |
| Volume up / down | `Alt+Shift+↑` / `Alt+Shift+↓` |
| Faster / slower playback | Not set |
| Next preset | Not set |
| Picture-in-picture | Not set |

Set or change them at `chrome://extensions/shortcuts`.

### 🚀 Installation

#### From Chrome Web Store
[![Available in Chrome Web Store](https://storage.googleapis.com/web-dev-uploads/image/WlD8wC6g8khYWPJUsQceQkhXSlv1/UV4C4ybeBTsZt43U4xis.png)](https://chrome.google.com/webstore/detail/efkidfgpglnlabaphedbiglpdaigfkpj)

#### Manual Installation
1. Download or clone this repository
2. Open Chrome and go to `chrome://extensions/`
3. Turn on "Developer mode"
4. Click "Load unpacked" and select the extension folder

### 🌐 Browser Compatibility

| Browser | Supported |
|---------|-----------|
| Google Chrome 116+ | ✅ Yes |
| Microsoft Edge | ✅ Yes |
| Brave | ✅ Yes |
| Opera | ✅ Yes |
| Firefox | ❌ No |

### ⚠️ Known Limitations

- Some sites do not share their sound with extensions. Click "Process tab" in the popup to process the sound of the whole tab. If full screen then stays inside the tab, press F11.
- Browser pages such as `chrome://settings` and the Chrome Web Store are closed to all extensions.
- On services with copy protection (Netflix and similar) some effects may not work.

### 🔒 Permissions and Privacy

The extension collects no data, shows no ads and has no servers. Settings and presets are kept by your browser and synced only through your own browser account.

| Permission | What it is for |
|------------|----------------|
| Access to all websites | A player can be on any page, so the effects have to work on any page |
| `storage` | Keeps your settings and presets |
| `scripting` | Starts the extension in tabs that were already open when it was installed or updated, and opens picture-in-picture |
| `activeTab` | Lets the popup work with the tab you are looking at |
| `tabCapture`, `offscreen` | Process the sound of the whole tab, only after you click "Process tab" |

### 📂 Project Structure

```
├── _locales/              # Interface texts: en, ru, es, de, fr
├── content/
│   ├── content.js         # Applies the settings to every video and audio element
│   └── page-hook.js       # Reports players that content scripts cannot see
├── icons/                 # Extension icons
├── offscreen/             # Processes the sound of a whole tab
├── options/               # Settings page
├── popup/                 # Extension popup UI
├── shared/
│   ├── settings.js        # Defaults, limits, presets, storage, share codes
│   ├── video-style.js     # Turns settings into CSS and SVG filters
│   ├── audio-engine.js    # Web Audio effects chain
│   ├── i18n.js            # Language switching
│   └── ui.js, theme.css   # Shared by the popup and the settings page
├── background.js          # Service worker: shortcuts, updates, tab capture
└── manifest.json          # Extension manifest
```

**Adding a language:** translate `_locales/en/messages.json` into a new folder, then add the language to `LANGUAGES` in `shared/i18n.js` and to `PREFERENCES.language` in `shared/settings.js`.

### 💖 Support

If you enjoy using this extension, consider supporting development:

[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-Support-yellow?style=for-the-badge&logo=buy-me-a-coffee)](https://www.buymeacoffee.com/aristarh.ucolov)

---

<a name="russian"></a>

## Русский

**Управление изображением и звуком видео и аудио на любом сайте, в реальном времени**  
*Создано Аристархом Уколовым*

### ✨ Что нового в v3.0

- 🎨 **Новый дизайн** - Синий для видео, зелёный для звука, янтарный для пресетов. На карточке пресета видно, что он делает с картинкой и звуком
- 🎵 **Эквалайзер, который можно тянуть** - Перетаскивайте точки кривой, за ней виден живой спектр звука. 8 готовых кривых
- 🔊 **Громкость до 600%** - Лимитер всегда начеку, поэтому громкие места не хрипят
- 🗣️ **Выравнивание громкости** - Поднимает тихую речь и усмиряет громкие сцены
- 🎧 **Высокие частоты, ширина стерео и моно** - Моно удобно, когда слушаешь с одним наушником
- 🖼️ **Гамма, масштаб, поворот и отражение** - А также «картинка в картинке» и сохранение текущего кадра
- ⏩ **Скорость до 4x** - С сохранением высоты тона или без. Прямые эфиры не ускоряются
- 🎭 **3 новых пресета и коды для обмена** - Лекция, Nightcore, Slowed + reverb. Любой пресет можно скопировать как текстовый код и отправить другу
- 🔇 **Звук на сайтах, которые его не отдают** - Попап сообщит об этом и предложит обработать звук всей вкладки
- 🌐 **5 языков** - English, Русский, Español, Deutsch, Français
- ⌨️ **8 горячих клавиш** - С коротким сообщением поверх видео
- ⚡ **Работает сразу** - Открытые вкладки больше не нужно перезагружать после установки или обновления

**Изменилось:** сброс теперь на `Alt+Shift+0`, потому что новые версии Chrome не отдают расширениям `Alt+Shift+R`.

Все исправления и прошлые версии описаны в [списке изменений](CHANGELOG.md) (на английском).

### 🌟 Возможности

#### 🎬 Видео
- **Воспроизведение**: Скорость от 0.25x до 4x, с сохранением высоты тона или без
- **Изображение**: Яркость, контраст, насыщенность, гамма, резкость, температура, оттенок
- **Эффекты**: Виньетка, размытие, чёрно-белое, сепия, инверсия, непрозрачность
- **Кадр**: Масштаб до 300%, поворот, отражение, «картинка в картинке», сохранение кадра

#### 🔊 Звук
- **Громкость**: От 0% до 600%, под защитой лимитера
- **10-полосный эквалайзер**: От 32 Гц до 16 кГц, ±12 дБ, с живым спектром
- **Тембр**: Бас ±20 дБ, высокие ±12 дБ
- **Стерео**: Баланс, ширина (от моно до очень широкого), перестановка каналов
- **Эффекты**: Выравнивание громкости, реверберация, эхо

#### 🎭 Пресеты
- **Кинематограф** - Глубже контраст, спокойнее цвета, чуть больше баса
- **Винтаж** - Сепия, мягкий фокус и звук старого радио
- **Ночной режим** - Картинка темнее и теплее; тихая речь слышна, громкие сцены не пугают
- **Усиление баса** - Мощные низкие частоты
- **Чёткость речи** - Для фильмов и подкастов
- **Тёплые / Холодные тона** - Уютно или свежо
- **Высокий контраст** - Сочные цвета и чёткие контуры
- **Лекция** - Скорость 1.5x, ровная громкость и разборчивая речь
- **Nightcore** - Быстрее и выше
- **Slowed + reverb** - Медленнее и глубже

Можно сохранять свои пресеты, делиться ими через коды и хранить резервную копию всех настроек в файле.

#### 👍 Полезно знать
- Удерживайте кнопку сравнения, чтобы увидеть и услышать оригинал
- Нажмите на любое значение, чтобы ввести точное число. Двойной клик по ползунку сбрасывает его
- Применение пресета, сброс и удаление можно отменить
- Настройки общие для всех сайтов

### ⌨️ Горячие клавиши

| Действие | По умолчанию |
|----------|--------------|
| Включить или выключить эффекты | `Alt+Shift+V` |
| Сбросить изображение и звук | `Alt+Shift+0` |
| Громче / тише | `Alt+Shift+↑` / `Alt+Shift+↓` |
| Ускорить / замедлить | Не задано |
| Следующий пресет | Не задано |
| Картинка в картинке | Не задано |

Задать или изменить их можно на странице `chrome://extensions/shortcuts`.

### 🚀 Установка

#### Из Chrome Web Store
[![Доступно в Chrome Web Store](https://storage.googleapis.com/web-dev-uploads/image/WlD8wC6g8khYWPJUsQceQkhXSlv1/UV4C4ybeBTsZt43U4xis.png)](https://chrome.google.com/webstore/detail/efkidfgpglnlabaphedbiglpdaigfkpj)

#### Вручную
1. Скачайте или клонируйте этот репозиторий
2. Откройте в Chrome страницу `chrome://extensions/`
3. Включите «Режим разработчика»
4. Нажмите «Загрузить распакованное расширение» и выберите папку расширения

### 🌐 Совместимость

Google Chrome 116 и новее, Microsoft Edge, Brave, Opera. Firefox не поддерживается.

### ⚠️ Известные ограничения

- Некоторые сайты не отдают звук расширениям. Нажмите в попапе «Обработать вкладку», и обрабатываться будет звук всей вкладки. Если полный экран при этом не раскрывается, нажмите F11.
- Страницы браузера, такие как `chrome://settings`, и Chrome Web Store закрыты для всех расширений.
- На сервисах с защитой от копирования (Netflix и подобные) часть эффектов может не работать.

### 🔒 Разрешения и приватность

Расширение не собирает данные, не показывает рекламу и не имеет серверов. Настройки и пресеты хранит ваш браузер, а синхронизируются они только через ваш аккаунт браузера.

| Разрешение | Для чего |
|------------|----------|
| Доступ ко всем сайтам | Плеер может быть на любой странице, поэтому эффекты должны работать на любой странице |
| `storage` | Хранит настройки и пресеты |
| `scripting` | Запускает расширение во вкладках, открытых до установки или обновления, и включает «картинку в картинке» |
| `activeTab` | Даёт попапу работать с вкладкой, на которую вы смотрите |
| `tabCapture`, `offscreen` | Обрабатывают звук всей вкладки, только после нажатия «Обработать вкладку» |

### 💖 Поддержать проект

[![Buy Me A Coffee](https://img.shields.io/badge/Купить%20мне%20кофе-Поддержать-yellow?style=for-the-badge&logo=buy-me-a-coffee)](https://www.buymeacoffee.com/aristarh.ucolov)

---

**Made with ❤️ by Aristarh Ucolov**
