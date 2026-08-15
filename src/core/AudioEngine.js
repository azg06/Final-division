// 全程序合成音频引擎（WebAudio）：无需任何音频文件。
// 枪声 = 滤波噪声爆发 + 低频正弦体感层；空间 = 程序生成脉冲响应卷积混响。
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.reverb = null;
    this.noiseBuffer = null;
    this.ambientNodes = null;
    this.volume = 0.8;
    this.enabled = true;
    this._lastFootstep = 0;
    this._heartbeatTimer = 0;
  }

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();

    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 22;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.24;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);

    // 程序化混响脉冲响应（指数衰减噪声，2.2s）
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * 2.2);
    const ir = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6) * 0.5;
      }
    }
    this.reverb = this.ctx.createConvolver();
    this.reverb.buffer = ir;
    const revGain = this.ctx.createGain();
    revGain.gain.value = 0.55;
    this.reverb.connect(revGain);
    revGain.connect(this.master);

    this.noiseBuffer = this.ctx.createBuffer(1, Math.floor(rate * 1.2), rate);
    const nd = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    this._startAmbient();
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  _noiseSource() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    return src;
  }

  _send(node, amount = 1) {
    if (this.reverb) {
      const s = this.ctx.createGain();
      s.gain.value = amount;
      node.connect(s);
      s.connect(this.reverb);
    }
  }

  _out(node, vol = 1) {
    const g = this.ctx.createGain();
    g.gain.value = vol;
    node.connect(g);
    g.connect(this.master);
    return g;
  }

  // ---- 武器 ----
  shot(kind = 'rifle', distance = 0) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const atten = Math.max(0.08, 1 - distance * 0.016);
    const rifle = kind === 'rifle';

    const src = this._noiseSource();
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = rifle ? 760 : 1100;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(rifle ? 7200 : 9000, t);
    lp.frequency.exponentialRampToValueAtTime(700, t + (rifle ? 0.13 : 0.07));
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(rifle ? 1.05 : 0.85, t);
    env.gain.exponentialRampToValueAtTime(0.0008, t + (rifle ? 0.16 : 0.08));
    src.connect(hp); hp.connect(lp); lp.connect(env);
    this._out(env, 0.5 * atten);
    this._send(env, 0.5 * atten);

    // 体感低频
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(rifle ? 165 : 210, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.1);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.55 * atten, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    osc.connect(og);
    this._out(og);
    osc.start(t); osc.stop(t + 0.14);
    src.start(t); src.stop(t + 0.2);

    // 机械尾音
    if (rifle) {
      const clk = this.ctx.createOscillator();
      clk.type = 'square';
      clk.frequency.setValueAtTime(1900, t + 0.012);
      clk.frequency.exponentialRampToValueAtTime(900, t + 0.04);
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.09 * atten, t + 0.012);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      clk.connect(cg); this._out(cg);
      clk.start(t + 0.012); clk.stop(t + 0.06);
    }
  }

  empty() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const src = this._noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    src.connect(bp); bp.connect(g); this._out(g);
    src.start(t); src.stop(t + 0.06);
  }

  reload(stage = 0) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime + stage * 0.55;
    const src = this._noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(stage === 0 ? 1400 : 2100, t);
    bp.Q.value = 7;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.3, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    src.connect(bp); bp.connect(g);
    this._out(g, 0.9); this._send(g, 0.3);
    src.start(t); src.stop(t + 0.09);
  }

  // ---- 受击与反馈 ----
  hitMarker(headshot = false) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(headshot ? 1320 : 880, t);
    osc.frequency.exponentialRampToValueAtTime(headshot ? 760 : 520, t + 0.07);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(g); this._out(g);
    osc.start(t); osc.stop(t + 0.1);
  }

  hurt() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const src = this._noiseSource();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 420;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.55, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    src.connect(lp); lp.connect(g); this._out(g);
    src.start(t); src.stop(t + 0.18);
    const osc = this.ctx.createOscillator();
    osc.type = 'sine'; osc.frequency.setValueAtTime(130, t);
    osc.frequency.exponentialRampToValueAtTime(65, t + 0.14);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.3, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    osc.connect(og); this._out(og);
    osc.start(t); osc.stop(t + 0.16);
  }

  whiz(distance = 10) {
    if (!this.ctx || !this.enabled || distance > 34) return;
    const t = this.ctx.currentTime;
    const src = this._noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 3.5;
    bp.frequency.setValueAtTime(3400, t);
    bp.frequency.exponentialRampToValueAtTime(1400, t + 0.13);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.1 * (1 - distance / 40), t + 0.045);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    src.connect(bp); bp.connect(g); this._out(g);
    src.start(t); src.stop(t + 0.15);
  }

  kill(offset = 0) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime + offset * 0.18;
    const src = this._noiseSource();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 900;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.34, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    src.connect(lp); lp.connect(g);
    this._out(g, 0.8); this._send(g, 0.6);
    src.start(t); src.stop(t + 0.24);
  }

  footstep(sprint = false, crouch = false) {
    if (!this.ctx || !this.enabled) return;
    const now = performance.now();
    const interval = sprint ? 270 : crouch ? 410 : 340;
    if (now - this._lastFootstep < interval) return;
    this._lastFootstep = now;
    const t = this.ctx.currentTime;
    const src = this._noiseSource();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(sprint ? 520 : 380, t);
    const g = this.ctx.createGain();
    const vol = crouch ? 0.09 : sprint ? 0.24 : 0.15;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    src.connect(lp); lp.connect(g); this._out(g);
    this._send(g, 0.2);
    src.start(t); src.stop(t + 0.13);
  }

  jump() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const src = this._noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 620; bp.Q.value = 2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.16, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    src.connect(bp); bp.connect(g); this._out(g);
    src.start(t); src.stop(t + 0.14);
  }

  land(hard = false) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hard ? 95 : 70, t);
    osc.frequency.exponentialRampToValueAtTime(40, t + 0.14);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(hard ? 0.4 : 0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(g); this._out(g);
    osc.start(t); osc.stop(t + 0.18);
  }

  // ---- 环境 ----
  _startAmbient() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this._noiseSource();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 220; lp.Q.value = 0.6;
    const g = this.ctx.createGain();
    g.gain.value = 0.16;
    src.connect(lp); lp.connect(g); g.connect(this.master);

    // 风 LFO
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoG = this.ctx.createGain();
    lfoG.gain.value = 0.055;
    lfo.connect(lfoG); lfoG.connect(g.gain);

    // 远城低频轰鸣
    const hum = this.ctx.createOscillator();
    hum.type = 'sine'; hum.frequency.value = 46;
    const humG = this.ctx.createGain();
    humG.gain.value = 0.028;
    hum.connect(humG); humG.connect(this.master);

    src.start(t); lfo.start(t); hum.start(t);
    this.ambientNodes = { src, lfo, hum };
  }

  heartbeat(lowHp = false) {
    if (!this.ctx || !this.enabled || !lowHp) return;
    const now = performance.now();
    if (now - this._heartbeatTimer < 900) return;
    this._heartbeatTimer = now;
    const t = this.ctx.currentTime;
    for (const [dt, f] of [[0, 58], [0.16, 50]]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine'; osc.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + dt);
      g.gain.exponentialRampToValueAtTime(0.3, t + dt + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + dt + 0.12);
      osc.connect(g); this._out(g);
      osc.start(t + dt); osc.stop(t + dt + 0.14);
    }
  }

  setAmbientLevel(v) {
    if (this.ambientNodes && this.ctx) {
      this.ambientNodes.src.playbackRate?.setTargetAtTime?.(v, this.ctx.currentTime, 0.4);
    }
  }
}
