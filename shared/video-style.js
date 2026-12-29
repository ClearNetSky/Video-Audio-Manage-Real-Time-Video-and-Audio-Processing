/*
 * Turns video settings into CSS (and the SVG filters CSS cannot express).
 * Used by the content script for real videos and by the popup for preset previews.
 */
(function (root) {
    'use strict';

    const SVG_NS = 'http://www.w3.org/2000/svg';

    // Fixed full-strength gradient. Its opacity is adjusted inside the filter, so
    // dragging the slider never reloads an image (that used to flicker).
    const VIGNETTE_IMAGE = 'data:image/svg+xml,' + encodeURIComponent(
        `<svg xmlns='${SVG_NS}' viewBox='0 0 100 100' preserveAspectRatio='none'>` +
        "<radialGradient id='g' r='72%'><stop offset='55%' stop-opacity='0'/><stop offset='100%'/></radialGradient>" +
        "<rect width='100' height='100' fill='url(#g)'/></svg>");

    const usesTone = (v) => v.temperature !== 0 || v.gamma !== 100;
    const needsSvg = (v) => v.sharpness > 0 || v.vignette > 0 || usesTone(v);

    function buildFilter(v, prefix) {
        const parts = [];
        if (v.sharpness > 0) parts.push(`url(#${prefix}-sharpen)`);
        if (usesTone(v)) parts.push(`url(#${prefix}-tone)`);
        if (v.brightness !== 100) parts.push(`brightness(${v.brightness}%)`);
        if (v.contrast !== 100) parts.push(`contrast(${v.contrast}%)`);
        if (v.saturation !== 100) parts.push(`saturate(${v.saturation}%)`);
        if (v.hue !== 0) parts.push(`hue-rotate(${v.hue}deg)`);
        if (v.grayscale > 0) parts.push(`grayscale(${v.grayscale}%)`);
        if (v.sepia > 0) parts.push(`sepia(${v.sepia}%)`);
        if (v.invert > 0) parts.push(`invert(${v.invert}%)`);
        if (v.blur > 0) parts.push(`blur(${v.blur}px)`);
        if (v.sharpness < 0) parts.push(`blur(${(-v.sharpness * 0.02).toFixed(2)}px)`);
        if (v.vignette > 0) parts.push(`url(#${prefix}-vignette)`);
        if (v.opacity !== 100) parts.push(`opacity(${v.opacity}%)`);
        return parts.join(' ');
    }

    // The individual "scale" and "rotate" properties leave the site's own
    // "transform" on the video alone. The triple :not() only adds specificity.
    // --vam-fit / --vam-clip are measured per element for sideways videos.
    function buildCss(v, prefix) {
        const rules = [];
        const filter = buildFilter(v, prefix);
        if (filter) rules.push(`filter:${filter}!important`);

        const zoom = v.zoom / 100;
        const sideways = v.rotate % 180 !== 0;
        // Mirror what the viewer sees: at 90/270 degrees the local axes are swapped
        const x = zoom * ((sideways ? v.flipV : v.flipH) ? -1 : 1);
        const y = zoom * ((sideways ? v.flipH : v.flipV) ? -1 : 1);
        if (sideways) rules.push(`scale:calc(var(--vam-fit,1)*${x}) calc(var(--vam-fit,1)*${y})!important`);
        else if (x !== 1 || y !== 1) rules.push(`scale:${x} ${y}!important`);
        if (v.rotate) rules.push(`rotate:${v.rotate}deg!important`);

        // Zoom crops into the picture instead of spilling out of the player
        if (sideways) rules.push('clip-path:var(--vam-clip,none)!important');
        else if (zoom > 1) rules.push(`clip-path:inset(${(50 - 50 / zoom).toFixed(3)}%)!important`);

        return rules.length ? `video:not(#_#_#_){${rules.join(';')}}` : '';
    }

    function svgElement(name, attributes, children = []) {
        const element = document.createElementNS(SVG_NS, name);
        for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
        element.append(...children);
        return element;
    }

    // Creates the hidden <svg> with the filters; update() changes values in place
    function createDefs(prefix) {
        const filter = (id, children) => svgElement('filter', {
            id: `${prefix}-${id}`, x: '0%', y: '0%', width: '100%', height: '100%', 'color-interpolation-filters': 'sRGB'
        }, children);

        const kernel = svgElement('feConvolveMatrix', { order: '3', preserveAlpha: 'true', kernelMatrix: '0 0 0 0 1 0 0 0 0' });
        const matrix = svgElement('feColorMatrix', { type: 'matrix', values: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0' });
        const gamma = ['R', 'G', 'B'].map((channel) => svgElement(`feFunc${channel}`, { type: 'gamma', exponent: '1' }));
        const shade = svgElement('feFuncA', { type: 'linear', slope: '0' });

        const svg = svgElement('svg', { width: '0', height: '0', 'aria-hidden': 'true' }, [
            filter('sharpen', [kernel]),
            filter('tone', [matrix, svgElement('feComponentTransfer', {}, gamma)]),
            filter('vignette', [
                svgElement('feImage', { href: VIGNETTE_IMAGE, preserveAspectRatio: 'none' }),
                svgElement('feComponentTransfer', {}, [shade]),
                svgElement('feComposite', { in2: 'SourceGraphic', operator: 'over' })
            ])
        ]);
        svg.style.cssText = 'position:absolute!important;width:0!important;height:0!important;overflow:hidden!important;pointer-events:none!important';

        function update(v) {
            const k = Math.max(0, v.sharpness) / 50;
            kernel.setAttribute('kernelMatrix', `0 ${-k} 0 ${-k} ${1 + 4 * k} ${-k} 0 ${-k} 0`);

            const t = v.temperature / 100;
            matrix.setAttribute('values',
                `${1 + 0.22 * t} 0 0 0 0  0 ${1 + 0.06 * t} 0 0 0  0 0 ${1 - 0.22 * t} 0 0  0 0 0 1 0`);
            for (const channel of gamma) channel.setAttribute('exponent', (100 / v.gamma).toFixed(4));

            shade.setAttribute('slope', (0.85 * v.vignette / 100).toFixed(3));
        }

        return { svg, update };
    }

    root.VAMVideo = { needsSvg, buildFilter, buildCss, createDefs };
})(globalThis);
