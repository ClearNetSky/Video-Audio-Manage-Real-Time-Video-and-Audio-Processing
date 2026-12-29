/*
 * Audio effects chain. One chain serves every media element of a frame (or a
 * whole captured tab), because the settings are global.
 *
 *   input -+- bypass -----------------------------------------------+- output
 *          +- active - leveler - bass - treble - EQ x10 - volume    |
 *               - stereo matrix - pan -+---------- limiter - ceiling +
 *                                      +- reverb ----- |
 *                                      +- delay ------ |
 */
(function (root) {
    'use strict';

    const { EQ_FREQUENCIES, normalizeAudio, isAudioNeutral } = root.VAMSettings;

    // Every change is ramped: jumping straight to a value clicks while dragging
    const RAMP = 0.015;
    const SETTLE_MS = 250;

    const LIMITER = { threshold: -1.5, knee: 0, ratio: 20, attack: 0.002, release: 0.12 };
    // DynamicsCompressorNode always adds make-up gain: (1 / output at 0 dBFS) ^ 0.6.
    // Undo it, otherwise simply engaging the limiter would change the loudness.
    const LIMITER_TRIM = 10 ** (0.6 * LIMITER.threshold * (1 - 1 / LIMITER.ratio) / 20);

    // 20:1 still lets a little through when +40 dB of bass meets a loud track, and
    // so do the first milliseconds of a sudden sound. This curve is a straight line
    // up to 0.9 and bends towards 1 above it, so the output can never clip.
    const CEILING_RANGE = 4;       // input levels the curve covers; a wave shaper takes only -1..1
    const CEILING_CURVE = Float32Array.from({ length: 8193 }, (_, i) => {
        const x = (i / 4096 - 1) * CEILING_RANGE;
        const over = Math.max(0, Math.abs(x) - 0.9);
        return over ? Math.sign(x) * (0.9 + 0.1 * Math.tanh(over / 0.1)) : x;
    });

    const REVERB_SECONDS = { low: 1.2, medium: 2.0, high: 3.0 };

    function buildImpulse(ctx, quality) {
        const rate = ctx.sampleRate;
        const length = Math.floor(rate * (REVERB_SECONDS[quality] || REVERB_SECONDS.medium));
        const preDelay = Math.floor(rate * 0.012);
        const impulse = ctx.createBuffer(2, length, rate);
        for (let channel = 0; channel < 2; channel++) {
            const data = impulse.getChannelData(channel);
            let smooth = 0;
            for (let i = preDelay; i < length; i++) {
                const age = i / length;
                // Highs die first, as they do in a real room
                smooth += (Math.random() * 2 - 1 - smooth) * (0.75 - 0.6 * age);
                data[i] = smooth * (1 - age) ** 2.8;
            }
        }
        return impulse;
    }

    class AudioChain {
        constructor(ctx, destination = ctx.destination) {
            this.ctx = ctx;
            const gain = (value) => new GainNode(ctx, { gain: value });

            // Mono sources are up-mixed so pan, width and channel swap always see stereo
            this.input = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
            this.output = gain(1);
            this.output.connect(destination);

            this.bypass = gain(1);
            this.active = gain(0);
            this.input.connect(this.bypass).connect(this.output);

            this.leveler = new DynamicsCompressorNode(ctx, { threshold: 0, knee: 0, ratio: 1, attack: 0.01, release: 0.25 });
            this.bass = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 200 });
            this.treble = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 4000 });
            this.bands = EQ_FREQUENCIES.map((frequency) => new BiquadFilterNode(ctx, { type: 'peaking', frequency, Q: 1 }));
            this.volume = gain(1);

            // 2x2 matrix covers width, mono and channel swap without rewiring
            const splitter = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
            const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
            this.matrix = [[gain(1), gain(0)], [gain(0), gain(1)]];
            this.matrix.forEach((row, from) => row.forEach((node, to) => {
                splitter.connect(node, from).connect(merger, 0, to);
            }));

            this.pan = new StereoPannerNode(ctx);
            this.limiter = new DynamicsCompressorNode(ctx, LIMITER);
            this.trim = gain(LIMITER_TRIM / CEILING_RANGE);
            this.ceiling = new WaveShaperNode(ctx, { curve: CEILING_CURVE });

            [this.active, this.leveler, this.bass, this.treble, ...this.bands, this.volume, splitter]
                .reduce((from, to) => from.connect(to));
            merger.connect(this.pan).connect(this.limiter).connect(this.trim).connect(this.ceiling).connect(this.output);

            this.convolver = new ConvolverNode(ctx);
            this.reverb = { entry: this.convolver, wet: gain(0) };
            this.convolver.connect(this.reverb.wet).connect(this.limiter);

            const echo = new DelayNode(ctx, { maxDelayTime: 1, delayTime: 0.28 });
            const feedback = gain(0.35);
            echo.connect(feedback).connect(echo);
            this.delay = { entry: echo, wet: gain(0) };
            echo.connect(this.delay.wet).connect(this.limiter);

            this.engaged = false;
        }

        _ramp(param, value) {
            param.setTargetAtTime(value, this.ctx.currentTime, RAMP);
        }

        // Connects a branch right away, disconnects it once it has faded out
        _switch(branch, source, target, on) {
            clearTimeout(branch.timer);
            if (on && !branch.connected) {
                source.connect(target);
                branch.connected = true;
            } else if (!on && branch.connected) {
                branch.timer = setTimeout(() => {
                    source.disconnect(target);
                    branch.connected = false;
                }, SETTLE_MS);
            }
        }

        update(settings, reverbQuality = 'medium') {
            const a = normalizeAudio(settings);
            const engaged = !isAudioNeutral(a);

            this.main ??= {};
            this._switch(this.main, this.input, this.active, engaged);
            this._ramp(this.active.gain, engaged ? 1 : 0);
            this._ramp(this.bypass.gain, engaged ? 0 : 1);
            this.engaged = engaged;

            const amount = a.levelerAmount / 100;
            this._ramp(this.leveler.threshold, a.leveler ? -10 - 40 * amount : 0);
            this._ramp(this.leveler.ratio, a.leveler ? 2 + 6 * amount : 1);
            this._ramp(this.leveler.knee, a.leveler ? 20 : 0);

            this._ramp(this.bass.gain, a.bass);
            this._ramp(this.treble.gain, a.treble);
            this.bands.forEach((band, i) => this._ramp(band.gain, a.equalizer[i]));
            this._ramp(this.volume.gain, a.volume / 100);

            const width = a.width / 100;
            const direct = (1 + width) / 2;
            const cross = (1 - width) / 2;
            this.matrix.forEach((row, from) => row.forEach((node, to) => {
                this._ramp(node.gain, (from === to) !== a.stereoReverse ? direct : cross);
            }));
            this._ramp(this.pan.pan, a.pan / 100);

            if (a.reverb && this.reverbQuality !== reverbQuality) {
                this.convolver.buffer = buildImpulse(this.ctx, reverbQuality);
                this.reverbQuality = reverbQuality;
            }
            this._switch(this.reverb, this.pan, this.reverb.entry, a.reverb);
            this._ramp(this.reverb.wet.gain, a.reverb ? a.reverbLevel / 100 : 0);
            this._switch(this.delay, this.pan, this.delay.entry, a.delay);
            this._ramp(this.delay.wet.gain, a.delay ? a.delayLevel / 100 : 0);
        }

        setMeter(on) {
            if (on && !this.analyser) {
                this.analyser = new AnalyserNode(this.ctx, { fftSize: 4096, smoothingTimeConstant: 0.78, minDecibels: -88, maxDecibels: -18 });
                this.bins = new Uint8Array(this.analyser.frequencyBinCount);
                this.output.connect(this.analyser);
            } else if (!on && this.analyser) {
                this.output.disconnect(this.analyser);
                this.analyser = null;
            }
        }

        // Loudest bin in each of `count` log-spaced slices between 25 Hz and 18 kHz (0-255)
        readSpectrum(count = 60) {
            if (!this.analyser) return null;
            this.analyser.getByteFrequencyData(this.bins);
            const perBin = this.ctx.sampleRate / this.analyser.fftSize;
            const edge = (i) => 25 * (18000 / 25) ** (i / count) / perBin;
            const bands = [];
            for (let i = 0; i < count; i++) {
                const from = Math.min(this.bins.length - 1, Math.floor(edge(i)));
                const to = Math.min(this.bins.length, Math.max(from + 1, Math.ceil(edge(i + 1))));
                let peak = 0;
                for (let bin = from; bin < to; bin++) peak = Math.max(peak, this.bins[bin]);
                bands.push(peak);
            }
            return { bands, limiting: this.engaged && this.limiter.reduction < -0.5 };
        }
    }

    root.VAMAudio = { AudioChain };
})(globalThis);
