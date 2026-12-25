// Procedural ambient space drone — pure WebAudio synthesis, no audio files. Muted by default.
export class SpaceDrone {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.on = false;
  }

  _build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = (this.ctx = new AC());
    const master = (this.master = ctx.createGain());
    master.gain.value = 0;

    // Generated reverb impulse (exponentially decaying stereo noise)
    const len = ctx.sampleRate * 5;
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    const verb = ctx.createConvolver();
    verb.buffer = ir;
    const wet = ctx.createGain(); wet.gain.value = 0.7;
    const dry = ctx.createGain(); dry.gain.value = 0.45;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 520; lp.Q.value = 3.5;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.045;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 260;
    lfo.connect(lfoGain).connect(lp.frequency); lfo.start();

    // Drone partials: A minor-ish open fifths, slowly beating
    const partials = [
      [55.0, 'sawtooth', 0.10], [55.18, 'sawtooth', 0.08], [82.41, 'triangle', 0.12],
      [110.0, 'sine', 0.10], [164.8, 'sine', 0.05], [220.3, 'sine', 0.025], [329.6, 'sine', 0.012],
    ];
    for (const [f, type, g] of partials) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
      const gn = ctx.createGain(); gn.gain.value = g;
      const trem = ctx.createOscillator(); trem.frequency.value = 0.05 + Math.random() * 0.12;
      const tg = ctx.createGain(); tg.gain.value = g * 0.5;
      trem.connect(tg).connect(gn.gain); trem.start();
      o.connect(gn).connect(lp); o.start();
    }

    // Filtered noise "solar wind"
    const nbuf = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const nd = nbuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < nd.length; i++) { last = last * 0.985 + (Math.random() * 2 - 1) * 0.015; nd[i] = last * 6; }
    const noise = ctx.createBufferSource(); noise.buffer = nbuf; noise.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.6;
    const ng = ctx.createGain(); ng.gain.value = 0.18;
    const nlfo = ctx.createOscillator(); nlfo.frequency.value = 0.07;
    const nlg = ctx.createGain(); nlg.gain.value = 400;
    nlfo.connect(nlg).connect(bp.frequency); nlfo.start();
    noise.connect(bp).connect(ng).connect(lp); noise.start();

    lp.connect(dry).connect(master);
    lp.connect(verb).connect(wet).connect(master);
    master.connect(ctx.destination);
    return true;
  }

  async toggle() {
    if (!this.ctx && !this._build()) return false;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.on = !this.on;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(this.on ? 0.32 : 0, t + (this.on ? 2.5 : 0.8));
    return this.on;
  }

  blip(freq = 880) {
    if (!this.on || !this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 1.5, t + 0.12);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.08, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.55);
  }
}
