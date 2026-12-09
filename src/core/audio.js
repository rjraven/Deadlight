// Audio: sample-first (public/assets/sfx/<name>[_1.._8].ogg|wav), procedural fallback. Layered ambience beds.
export const SFX_NAMES = ['rain_loop', 'rain_indoor_loop', 'wind_loop', 'night_loop', 'day_loop', 'fire_loop', 'stream_loop', 'thunder', 'step_stone', 'step_wet', 'step_wood', 'step_metal',
  'swing', 'swing_heavy', 'hit_flesh', 'hit_metal', 'block_shield', 'block_metal', 'parry', 'bow_release', 'arrow_hit', 'cast', 'cast_fire', 'cast_frost', 'cast_storm', 'cast_holy', 'cast_shadow',
  'roll', 'hurt', 'death', 'ghoul_groan', 'revenant_groan', 'wraith_wail', 'undead_death', 'door', 'pickup', 'rummage', 'drink', 'equip_cloth', 'equip_metal', 'level_up', 'neigh', 'hooves', 'ui_click',
  'whoosh_light', 'whoosh_heavy', 'impact_heavy', 'impact_magic', 'slam_earth', 'dash_burst', 'fire_cast', 'fire_impact', 'frost_cast', 'frost_shatter', 'storm_cast', 'lightning_strike', 'holy_cast', 'holy_impact', 'shadow_cast', 'shadow_impact', 'nature_cast', 'buff_up', 'heal_glow', 'summon_rise', 'trap_set', 'arrow_volley', 'beam_loop', 'charge_up', 'boss_warn', 'boss_slam', 'chain_finisher', 'counter_parry'];

export class Sfx {
  constructor() { this.ctx = null; this.buf = {}; this.beds = {}; this.vol = { master: 0.9, amb: 0.45, sfx: 0.85 }; try { Object.assign(this.vol, JSON.parse(localStorage.getItem('deadlight_audio') || '{}')); } catch { /* defaults */ } }
  // slider values 0..1 -> bus gains (squared so the low end of the slider is usable)
  setVol(k, v) { this.vol[k] = v; try { localStorage.setItem('deadlight_audio', JSON.stringify(this.vol)); } catch { /* */ } this.applyVol(); }
  applyVol() { if (!this.ctx) return; const t = this.ctx.currentTime, q = (x) => x * x;
    this.master.gain.setTargetAtTime(0.78 * q(this.vol.master), t, 0.05); this.amb.gain.setTargetAtTime(1.6 * q(this.vol.amb), t, 0.05); this.sfxBus.gain.setTargetAtTime(1.05 * q(this.vol.sfx), t, 0.05); }
  start() {
    if (this.ctx) return;
    const C = (this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'balanced' }));
    // master chain: gain -> soft limiter. Without it, stacked skill sounds clipped into a crunchy "radio" distortion.
    this.limiter = C.createDynamicsCompressor(); this.limiter.threshold.value = -12; this.limiter.knee.value = 8; this.limiter.ratio.value = 14; this.limiter.attack.value = 0.003; this.limiter.release.value = 0.18;
    this.master = C.createGain(); this.master.gain.value = 0.62; this.master.connect(this.limiter).connect(C.destination);
    this.sfxBus = C.createGain(); this.sfxBus.gain.value = 0.75; this.sfxBus.connect(this.master); this.voices = 0; this.lastPlay = {}; this.amb = C.createGain(); this.amb.gain.value = 0.9; this.amb.connect(this.master); this.applyVol();
    const len = C.sampleRate * 3, nb = C.createBuffer(2, len, C.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = nb.getChannelData(ch); let b = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = 0.97 * b + 0.03 * w; d[i] = ch ? b * 3 : w; } }
    this.noise = nb;
    this.load();
  }
  // assets/sfx/manifest.json: { "rain_loop": ["rain_loop.ogg"], "swing": ["swing_1.ogg", "swing_2.ogg"], ... }
  async load() {
    let man = null; try { const r = await fetch('assets/sfx/manifest.json'); if (r.ok) man = await r.json(); } catch { /* none */ }
    if (!man) return;
    await Promise.all(Object.entries(man).map(async ([n, files]) => {
      const found = []; for (const f of files) { try { const r = await fetch('assets/sfx/' + f); if (r.ok) found.push(await this.ctx.decodeAudioData(await r.arrayBuffer())); } catch { /* skip */ } }
      if (found.length) this.buf[n] = found;
    }));
  }
  has(n) { return !!this.buf[n]; }
  // voice cap + same-sound throttle keep the mix clean when many things happen at once
  allow(n, gap = 0.035) { const t = this.ctx.currentTime; if (this.voices > 28 || (this.lastPlay[n] && t - this.lastPlay[n] < gap)) return false; this.lastPlay[n] = t; return true; }
  track(node, dur) { this.voices++; let done = false; const end = () => { if (!done) { done = true; this.voices--; } }; node.onended = end; setTimeout(end, (dur + 0.2) * 1000); }
  play(n, vol = 1, rate = 1, pan = 0) {
    if (!this.ctx || !this.buf[n]) return false; if (!this.allow(n)) return true; const C = this.ctx, b = this.buf[n][Math.floor(Math.random() * this.buf[n].length)];
    const s = C.createBufferSource(); s.buffer = b; s.playbackRate.value = rate * (0.94 + Math.random() * 0.12);
    const g = C.createGain(); g.gain.value = vol; const p = C.createStereoPanner(); p.pan.value = pan;
    s.connect(g).connect(p).connect(this.sfxBus); s.start(); this.track(s, b.duration / s.playbackRate.value); return true;
  }
  // ---------- ambience beds ----------
  bed(name, vol, build) {
    if (!this.ctx) return; let b = this.beds[name];
    if (!b) {
      const C = this.ctx; const g = C.createGain(); g.gain.value = 0; g.connect(this.amb); let src;
      if (this.buf[name]) { src = C.createBufferSource(); src.buffer = this.buf[name][0]; src.loop = true; src.connect(g); src.start(); }
      else { src = build?.(g); }
      b = this.beds[name] = { g, src, sample: !!this.buf[name] };
    }
    if (!b.sample && this.buf[name]) { try { b.src?.stop?.(); } catch { /* */ } b.g.__dead = true; b.g.disconnect(); delete this.beds[name]; return this.bed(name, vol, build); }
    b.g.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.8);
  }
  noiseBed(out, type, f, q, gain = 1, ch = 0) { const C = this.ctx, s = C.createBufferSource(); s.buffer = this.noise; s.loop = true; const fl = C.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = C.createGain(); g.gain.value = gain; s.connect(fl).connect(g).connect(out); s.start(0, Math.random() * 2); void ch; return s; }
  ambience(w, indoor, area) {
    if (!this.ctx) return; const r = w.cur.rain, night = w.isNight;
    this.bed('rain_loop', indoor ? 0 : r * 0.55, (g) => { this.noiseBed(g, 'bandpass', 2400, 0.35, 0.9); this.noiseBed(g, 'lowpass', 700, 0.5, 0.6); return this.dropper(g, 'rain'); });
    this.bed('rain_indoor_loop', indoor ? r * 0.45 : 0, (g) => { this.noiseBed(g, 'lowpass', 420, 0.7, 1.2); return this.dropper(g, 'roof'); });
    this.bed('wind_loop', (indoor ? 0.05 : 0.12 + w.cur.wind * 0.35), (g) => { const s = this.noiseBed(g, 'bandpass', 380, 0.6, 1.4); const lfo = this.ctx.createOscillator(); const lg = this.ctx.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 220; lfo.connect(lg); lfo.start(); return s; });
    this.bed('night_loop', !indoor && night && r < 0.3 ? 0.18 : 0, (g) => this.crickets(g));
    this.bed('day_loop', !indoor && !night && r < 0.2 ? 0.14 : 0, (g) => this.birds(g));
    this.bed('fire_loop', indoor ? 0.22 : 0, (g) => { this.noiseBed(g, 'lowpass', 900, 0.4, 0.5); return this.dropper(g, 'crackle'); });
    if (this.thunderT == null) this.thunderT = 0;
    if (w.state === 'storm' && !this.lastStorm && Math.random() < 0.002) this.thunder(indoor);
  }
  dropper(out, kind) { // random short ticks (rain on stone / roof / fire crackles)
    const C = this.ctx; const tick = () => { if (!this.ctx) return; if (out.gain.value < 0.01 || out.__dead) { setTimeout(tick, 500); return; } const n = kind === 'crackle' ? 1 + Math.random() * 3 : 6 + Math.random() * 10;
      for (let i = 0; i < n; i++) { const s = C.createBufferSource(); s.buffer = this.noise; const f = C.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = kind === 'roof' ? 600 + Math.random() * 500 : kind === 'crackle' ? 1500 + Math.random() * 3000 : 3000 + Math.random() * 4000; f.Q.value = 6;
        const g = C.createGain(); const t = C.currentTime + Math.random() * 0.25; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(kind === 'crackle' ? 0.5 : 0.25, t + 0.002); g.gain.exponentialRampToValueAtTime(0.001, t + 0.03 + Math.random() * 0.04);
        s.connect(f).connect(g).connect(out); s.start(t, Math.random() * 2); s.stop(t + 0.1); }
      setTimeout(tick, 250); }; tick(); return null;
  }
  crickets(out) { const C = this.ctx; const chirp = () => { if (!this.ctx) return; if (out.gain.value < 0.01 || out.__dead) { setTimeout(chirp, 800); return; } for (let k = 0; k < 2; k++) { const o = C.createOscillator(); o.frequency.value = 4200 + k * 300 + Math.random() * 200; const g = C.createGain(); const t = C.currentTime + Math.random() * 0.6; for (let i = 0; i < 3; i++) { g.gain.setValueAtTime(0, t + i * 0.05); g.gain.linearRampToValueAtTime(0.04, t + i * 0.05 + 0.01); g.gain.linearRampToValueAtTime(0, t + i * 0.05 + 0.035); } o.connect(g).connect(out); o.start(t); o.stop(t + 0.2); } setTimeout(chirp, 500 + Math.random() * 900); }; chirp(); return null; }
  birds(out) { const C = this.ctx; const sing = () => { if (!this.ctx) return; if (out.gain.value < 0.01 || out.__dead) { setTimeout(sing, 800); return; } const o = C.createOscillator(); o.type = 'sine'; const g = C.createGain(); const t = C.currentTime; const f0 = 2200 + Math.random() * 1800; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * (0.7 + Math.random() * 0.6), t + 0.12); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.05, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.15); o.connect(g).connect(out); o.start(t); o.stop(t + 0.2); setTimeout(sing, 300 + Math.random() * 2500); }; sing(); return null; }
  thunder(indoor) { if (this.play('thunder', indoor ? 0.4 : 0.9)) return; const C = this.ctx, s = C.createBufferSource(); s.buffer = this.noise; const f = C.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 180; const g = C.createGain(); const t = C.currentTime + 0.6; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(indoor ? 0.5 : 1.2, t + 0.15); g.gain.exponentialRampToValueAtTime(0.001, t + 3.5); s.connect(f).connect(g).connect(this.amb); s.start(t); s.stop(t + 4); }

  // ---------- one-shots (sample if present, else synth) ----------
  burst(freq, dur, vol, q = 1, type = 'bandpass', delay = 0) {
    if (!this.ctx || this.voices > 28) return; const C = this.ctx, s = C.createBufferSource(); s.buffer = this.noise; const t = C.currentTime + delay; this.track(s, dur + delay);
    const f = C.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = C.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.sfxBus); s.start(t, Math.random() * 2); s.stop(t + dur + 0.05);
  }
  tone(f, dur, vol, type = 'sine', f2) { if (!this.ctx || this.voices > 28) return; const C = this.ctx, o = C.createOscillator(), g = C.createGain(); o.type = type === 'square' ? 'triangle' : type; this.track(o, dur); o.frequency.value = f; if (f2) o.frequency.exponentialRampToValueAtTime(f2, C.currentTime + dur); g.gain.setValueAtTime(vol, C.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, C.currentTime + dur); o.connect(g).connect(this.sfxBus); o.start(); o.stop(C.currentTime + dur); }
  step(wet, indoor, metal) { const n = metal ? 'step_metal' : indoor ? 'step_wood' : wet ? 'step_wet' : 'step_stone'; if (this.play(n, 0.35)) return; this.burst(indoor ? 500 : wet ? 1800 : 900, 0.07, 0.14, 2.5); if (wet) this.burst(3500, 0.05, 0.05, 4, 'bandpass', 0.02); if (metal) this.burst(4200, 0.05, 0.05, 8); }
  swing(main) { if (this.play(main === 'greatsword' ? 'swing_heavy' : 'swing', 0.5)) return; this.burst(main === 'greatsword' ? 900 : 2200, 0.18, 0.14, 0.8, 'bandpass'); }
  hit(metal) { if (this.play(metal ? 'hit_metal' : 'hit_flesh', 0.6)) return; this.burst(180, 0.16, 0.5, 1.2); this.burst(1400, 0.05, 0.2, 2); }
  block(shield) { if (this.play(shield ? 'block_shield' : 'block_metal', 0.6)) return; this.burst(shield ? 300 : 2600, 0.12, 0.35, shield ? 2 : 12); }
  parry() { if (this.play('parry', 0.7)) return; this.burst(3200, 0.25, 0.3, 20); this.tone(1800, 0.2, 0.05, 'triangle', 1400); }
  bow() { if (this.play('bow_release', 0.5)) return; this.tone(220, 0.08, 0.1, 'triangle', 120); this.burst(2500, 0.12, 0.08, 1); }
  cast(el) { if (this.play(el && el !== 'neutral' ? 'cast_' + el : 'cast', 0.45)) return; this.burst({ fire: 600, frost: 3000, storm: 4000, holy: 1500, shadow: 300 }[el] || 1200, 0.3, 0.12, 1.5); }
  roll() { if (this.play('roll', 0.4)) return; this.burst(600, 0.25, 0.15, 0.7); }
  hurt() { if (this.play('hurt', 0.6)) return; this.burst(320, 0.25, 0.4, 2); }
  groan(vol = 0.2, type = 'ghoul', death = false) {
    if (this.play(death ? 'undead_death' : type === 'wraith' ? 'wraith_wail' : type === 'revenant' ? 'revenant_groan' : 'ghoul_groan', vol * 3)) return;
    if (!this.ctx) return; const C = this.ctx, o = C.createOscillator(), g = C.createGain(), f = C.createBiquadFilter();
    const base = type === 'revenant' ? 55 : type === 'wraith' ? 380 : 95; o.type = type === 'wraith' ? 'sine' : 'sawtooth';
    o.frequency.setValueAtTime(base + Math.random() * 30, C.currentTime); o.frequency.linearRampToValueAtTime(base * (type === 'wraith' ? 1.6 : 0.7), C.currentTime + 1.0);
    f.type = 'lowpass'; f.frequency.value = type === 'wraith' ? 1500 : 500; g.gain.setValueAtTime(0.0001, C.currentTime); g.gain.linearRampToValueAtTime(vol, C.currentTime + 0.15); g.gain.exponentialRampToValueAtTime(0.0001, C.currentTime + 1.1);
    o.connect(f).connect(g).connect(this.sfxBus); o.start(); o.stop(C.currentTime + 1.15);
  }
  // Skill sounds: realistic layered samples (tools/gen_skill_sfx.py), falling back to the older cast/hit samples. Never beeps.
  skill(kind, el = 'neutral', big = false) {
    const e = el && el !== 'neutral' && el !== 'steel' ? el : null, has = (n) => this.has(n), first = (...ns) => ns.find(has);
    const pick = {
      whoosh: first(big ? 'whoosh_heavy' : 'whoosh_light', 'whoosh_light', 'swing'),
      impact: first(big && has('chain_finisher') ? 'chain_finisher' : null, e === 'frost' ? 'frost_shatter' : e === 'storm' ? 'lightning_strike' : e && e + '_impact', 'impact_magic', 'impact_heavy', 'hit_flesh'),
      slam: first('slam_earth', 'impact_heavy', 'hit_flesh'),
      cast: first(e && e + '_cast', 'cast', 'whoosh_light'),
      charge: first('charge_up', e && e + '_cast', 'cast'),
      dash: first('dash_burst', 'roll'), volley: first('arrow_volley', 'bow_release'), beam: first('beam_loop', e && e + '_cast', 'cast'),
      buff: first('buff_up', 'cast_holy', 'cast'), heal: first('heal_glow', 'cast_holy', 'cast'), summon: first('summon_rise', 'cast_shadow', 'cast'),
      trap: first('trap_set', 'rummage'), counter: first('counter_parry', 'parry'),
    }[kind];
    const BASS = { summon_rise: 1.5, shadow_impact: 1.4, slam_earth: 1.25, impact_heavy: 1.15, boss_warn: 1.5, boss_slam: 1.3 }; // bass-heavy files are peak-normalised, so they read quieter
    if (pick) this.play(pick, (big ? 0.85 : 0.65) * (BASS[pick] || 1), big ? 0.92 : 1);
  }
  door() { if (this.play('door', 0.6)) return; this.burst(260, 0.4, 0.3, 3); this.tone(140, 0.3, 0.05, 'sawtooth', 90); }
  pickup() { if (this.play('pickup', 0.5)) return; this.tone(880, 0.06, 0.06); setTimeout(() => this.tone(1320, 0.08, 0.05), 60); }
  rummage() { if (this.play('rummage', 0.5)) return; for (let i = 0; i < 4; i++) this.burst(900 + Math.random() * 900, 0.08, 0.1, 1.5, 'bandpass', i * 0.07); }
  drink() { if (this.play('drink', 0.5)) return; for (let i = 0; i < 3; i++) this.tone(400 + i * 60, 0.1, 0.04, 'sine', 300); }
  equip(metal) { if (this.play(metal ? 'equip_metal' : 'equip_cloth', 0.5)) return; this.burst(metal ? 3000 : 900, 0.18, 0.15, metal ? 10 : 1); }
  levelUp() { if (this.play('level_up', 0.6)) return; [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.25, 0.06, 'triangle'), i * 90)); }
  neigh() { if (this.play('neigh', 0.6)) return; this.tone(700, 0.6, 0.06, 'sawtooth', 420); }
}
