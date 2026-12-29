/*
 * Runs in the page's own JavaScript world. Two kinds of players are invisible to
 * the content script: elements that never enter the document (new Audio().play(),
 * common on music sites) and elements inside shadow trees (media events do not
 * leave them). This hook reports such elements and does nothing else.
 */
(() => {
    'use strict';

    const FLAG = Symbol.for('vam.page-hook');
    if (window[FLAG]) return;
    Object.defineProperty(window, FLAG, { value: true });

    const known = new Set();        // WeakRefs, so nothing is kept alive
    const reported = new WeakSet();

    // A StaticRange carries a node between JavaScript worlds, detached ones
    // included. Only nodes inside shadow trees are withheld by the browser: for
    // them it carries the outermost host, and "data" describes the way inside.
    function send(media) {
        const path = [];
        let node = media;
        for (let tree; (tree = node.getRootNode()) instanceof ShadowRoot; node = tree.host) {
            const selector = CSS.escape(node.localName);
            path.unshift([selector, [...tree.querySelectorAll(selector)].indexOf(node)]);
        }
        const range = new StaticRange({ startContainer: node, startOffset: 0, endContainer: node, endOffset: 0 });
        document.dispatchEvent(new InputEvent('vam:media', { targetRanges: [range], data: JSON.stringify(path) }));
    }

    function report(media) {
        try {
            if (!(media instanceof HTMLMediaElement) || reported.has(media)) return;
            reported.add(media);
            known.add(new WeakRef(media));
            send(media);
        } catch {
            // The page must never notice a problem here
        }
    }

    const onShadowMedia = (event) => report(event.target);

    HTMLMediaElement.prototype.play = new Proxy(HTMLMediaElement.prototype.play, {
        apply(target, self, args) {
            if (self instanceof HTMLMediaElement && self.getRootNode() !== document) report(self);
            return Reflect.apply(target, self, args);
        }
    });

    Element.prototype.attachShadow = new Proxy(Element.prototype.attachShadow, {
        apply(target, self, args) {
            const shadow = Reflect.apply(target, self, args);
            shadow.addEventListener('loadedmetadata', onShadowMedia, true);
            shadow.addEventListener('play', onShadowMedia, true);
            return shadow;
        }
    });

    // A newer engine started in this page (the extension was updated): introduce everything again
    document.addEventListener('vam:boot', () => {
        for (const ref of known) {
            const media = ref.deref();
            if (media) send(media);
            else known.delete(ref);
        }
        // Version 2.x ran its engine in this world and keeps the audio it has already taken
        if (window.__vamProcessorLoaded) document.dispatchEvent(new CustomEvent('vam:legacy'));
    });
})();
