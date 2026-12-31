/**
 * 豆兵捏捏乐 - 纯 Web Audio API 解压音效合成器
 *
 * 覆盖两大玩法的零依赖实时声学合成：
 * 1. Q弹版：软糯噗啾 / Q弹 Duang / 慢回弹气声 / 拍打 / 倒立空翻
 * 2. 脆皮版：
 *    - 随蜡厚（1~5层）演变的 4 层微结构 ASMR 破壳爆裂音（薄糖衣咔滋 → 厚蜡壳咔嘣爆裂）
 *    - 破壳后揉搓时的次生碎渣沙沙咔嚓音
 *    - 橡皮泥闷软揉捏音 & 假水黏润微气泡音
 *    - 3D 蜡锅浸蜡温润咕嘟音 & 提起结壳轻凝音 & 揉圆重塑音
 */
export class SquishSoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.pinkNoiseBuffer = null;
    this.whiteNoiseBuffer = null;
    this.crackBuffers = null; // 预烘焙 1~5 层高清 ASMR 脆裂 AudioBuffer（手机破壳 0 卡顿！）
    this.lastRubTime = 0;
    this.lastCrackleTime = 0;
  }

  ensureContext() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this._createNoiseBuffers();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _createNoiseBuffers() {
    if (!this.ctx) return;
    const sampleRate = this.ctx.sampleRate;
    const length = Math.floor(sampleRate * 1.5);

    // 1. 柔和粉红噪声（毛绒/海绵/橡皮泥闷软质感）
    const pinkBuf = this.ctx.createBuffer(1, length, sampleRate);
    const pink = pinkBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      pink[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.055;
      b6 = white * 0.115926;
    }
    this.pinkNoiseBuffer = pinkBuf;

    // 2. 高频充沛白噪声（酥脆细渣与微预裂用）
    const whiteBuf = this.ctx.createBuffer(1, length, sampleRate);
    const whiteData = whiteBuf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      whiteData[i] = (Math.random() * 2 - 1) * 0.85;
    }
    this.whiteNoiseBuffer = whiteBuf;

    // 3. 预烘焙 1~5 层高清 ASMR 大片硬蜡爆裂缓冲区（破壳瞬间仅需 2 个 AudioNode，彻底 0 卡顿！）
    this.crackBuffers = [];
    for (let lv = 1; lv <= 5; lv++) {
      this.crackBuffers.push(this._bakePlateCrackBuffer(sampleRate, lv));
    }
  }

  /**
   * 离线数学合成单层高清脆裂波形到 AudioBuffer（启动仅耗时 ~2ms，手机端破壳 0 掉帧！）
   */
  _bakePlateCrackBuffer(sampleRate, lv) {
    const thickNorm = (lv - 1) / 4; // 0.0 (薄糖衣) -> 1.0 (5层厚壳)
    const durSec = 0.16 + thickNorm * 0.14;
    const len = Math.floor(sampleRate * durSec);
    const buf = this.ctx.createBuffer(1, len, sampleRate);
    const out = buf.getChannelData(0);

    // A. 主硬壳断裂瞬态（厚蜡中低频更沉实、薄蜡更高亢清脆）
    const mainFreq = 1550 - thickNorm * 680;
    const thudFreq = 360 - thickNorm * 110;
    for (let i = 0; i < Math.min(len, Math.floor(sampleRate * 0.06)); i++) {
      const t = i / sampleRate;
      const env1 = Math.exp(-t / (0.006 + thickNorm * 0.007));
      const f1 = mainFreq * Math.exp(-t * 28);
      let s = Math.sin(2 * Math.PI * f1 * t) * 0.36 * env1;
      if (lv >= 3) {
        const thudPower = (lv - 2) / 3;
        const env2 = Math.exp(-t / 0.015);
        s += Math.sin(2 * Math.PI * thudFreq * t) * 0.32 * thudPower * env2;
      }
      out[i] += s;
    }

    // B. 酥脆硬壳多簇破裂颗粒（纯数学单极带通脉冲叠加，还原极真实咔嚓咔啦层次！）
    const grainCount = 7 + lv * 4;
    const spreadSpan = 0.055 + thickNorm * 0.095;
    for (let g = 0; g < grainCount; g++) {
      const u = g / Math.max(1, grainCount - 1);
      const startSec = u < 0.35
        ? Math.random() * 0.015
        : 0.010 + Math.pow(u, 1.3) * spreadSpan;
      const startIdx = Math.floor(startSec * sampleRate);
      const gDur = (0.005 + Math.random() * 0.012) * (0.85 + thickNorm * 0.48);
      const gLen = Math.min(len - startIdx, Math.floor(gDur * sampleRate));
      if (gLen <= 4) continue;

      const fc = (2000 - thickNorm * 520) + Math.random() * (3800 - thickNorm * 650);
      const w0 = 2 * Math.PI * fc / sampleRate;
      const r = 0.84 + Math.random() * 0.11; // 共振尖锐度
      const a1 = -2 * r * Math.cos(w0);
      const a2 = r * r;
      const gain = (0.18 + Math.random() * 0.18) * (0.62 + thickNorm * 0.48) * (1.0 - u * 0.52);

      let y1 = 0, y2 = 0;
      for (let i = 0; i < gLen; i++) {
        const env = Math.exp(-(i / gLen) * 4.5);
        const x = (Math.random() * 2 - 1) * env;
        const y = x * (1 - r) - a1 * y1 - a2 * y2;
        y2 = y1; y1 = y;
        out[startIdx + i] += y * gain;
      }
    }

    // 柔和限幅防削波
    for (let i = 0; i < len; i++) {
      out[i] = Math.tanh(out[i] * 1.15) * 0.78;
    }
    return buf;
  }

  setEnabled(flag) {
    this.enabled = !!flag;
  }

  // ==========================================================================
  // 一、Q弹版原汁原味音效
  // ==========================================================================

  /** 按下 / 戳入豆兵的软糯“噗啾”音 */
  playPoke(intensity = 0.7) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const vol = Math.min(1, Math.max(0.2, intensity));

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(215 + Math.random() * 30, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.11);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18 * vol, now + 0.016);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);

    if (this.pinkNoiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(620, now);
      filter.frequency.exponentialRampToValueAtTime(280, now + 0.12);
      filter.Q.value = 1.4;

      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.20 * vol, now + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

      src.connect(filter).connect(ng).connect(ctx.destination);
      src.start(now, Math.random() * 0.4, 0.15);
    }
  }

  /** Q弹版揉搓 / 拉扯时的轻柔毛绒挤压感 */
  playRub(speed = 0.5) {
    const ctx = this.ensureContext();
    if (!ctx || !this.pinkNoiseBuffer) return;
    const now = ctx.currentTime;
    if (now - this.lastRubTime < 0.095) return;
    this.lastRubTime = now;

    const vol = Math.min(0.13, 0.03 + speed * 0.08);
    const src = ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420 + Math.min(480, speed * 320), now);
    filter.Q.value = 2.0;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now, Math.random() * 0.5, 0.11);
  }

  /** Q弹版松手回弹：根据手感模式切换不同可爱音色 */
  playRelease(intensity = 0.7, mode = 'plush') {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const vol = Math.min(1, Math.max(0.25, intensity));

    if (mode === 'slow') {
      if (!this.pinkNoiseBuffer) return;
      const src = ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(260, now);
      filter.frequency.exponentialRampToValueAtTime(720, now + 0.45);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16 * vol, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
      src.connect(filter).connect(gain).connect(ctx.destination);
      src.start(now, Math.random() * 0.3, 0.55);
      return;
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const isJelly = mode === 'jelly';
    const baseFreq = isJelly ? 170 : 145;
    const peakFreq = isJelly ? 370 + Math.random() * 45 : 275 + Math.random() * 30;
    const dur = isJelly ? 0.30 : 0.20;

    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(peakFreq, now + dur * 0.38);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.15, now + dur);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime((isJelly ? 0.20 : 0.16) * vol, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  /** 拍一拍的可爱软弹“啪咚”音 */
  playPat() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260 + Math.random() * 40, now);
    osc.frequency.exponentialRampToValueAtTime(125, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.19);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.17, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.20);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.21);
  }

  /** 倒立空翻音 */
  playFlip() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.18);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.32);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.35);
  }

  // ==========================================================================
  // 二、脆皮版 ASMR 级破壳爆裂 & 橡皮泥/假水音效
  // ==========================================================================

  /**
   * 内部工具：生成一个极短尖锐的脆壳破裂微颗粒（1.5ms ~ 9ms）
   */
  _spawnCrispGrain(ctx, startTime, freq, qVal, dur, amp) {
    if (!this.whiteNoiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(freq, startTime);
    bp.Q.value = qVal;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(Math.max(420, freq * 0.42), startTime);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(amp, startTime + 0.0009);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    src.connect(bp).connect(hp).connect(g).connect(ctx.destination);
    src.start(startTime, Math.random() * 0.9, dur + 0.012);
  }

  /**
   * 按压完整蜡壳但尚未破壳前的微小“咯吱预裂”受力音
   */
  playWaxStrain(layers = 3) {
    const ctx = this.ensureContext();
    if (!ctx || !this.whiteNoiseBuffer) return;
    const now = ctx.currentTime;
    const t = Math.max(1, Math.min(5, layers)) / 5;
    // 1~2 颗细微紧绷微响，制造“马上要爆裂”的期待感！
    this._spawnCrispGrain(ctx, now, 3400 - t * 900 + Math.random() * 600, 3.2, 0.008, 0.06 + t * 0.05);
    this._spawnCrispGrain(ctx, now + 0.016, 4600 - t * 800, 4.0, 0.006, 0.04 + t * 0.04);
  }

  /**
   * 主破壳爆裂音：使用预烘焙高清波形 + 微随机变速，零主线程卡顿，随 1~5 层剧烈增强！
   */
  playWaxCrack(layers = 3, intensity = 1.0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.crackBuffers) return;
    const now = ctx.currentTime;

    const lv = Math.max(1, Math.min(5, layers));
    const thickNorm = (lv - 1) / 4;
    const power = Math.min(1.25, Math.max(0.35, intensity));

    // 仅创建 1 个 BufferSource + 1 个 Gain，毫秒级触发、零掉帧！
    const src = ctx.createBufferSource();
    src.buffer = this.crackBuffers[lv - 1];
    // 每次轻微随机音高速率 (0.88~1.12)，保证每一下破壳都自然独特不机械
    src.playbackRate.setValueAtTime(0.89 + Math.random() * 0.22, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime((0.68 + thickNorm * 0.42) * power, now);
    src.connect(g).connect(ctx.destination);
    src.start(now);
  }

  /**
   * 碎壳与软泥混合揉捏时的“次生咔滋咔嚓”细碎声
   * remainingRatio 越大块头越脆，越揉越碎则越高频细沙化
   */
  playWaxCrackle(layers = 3, speed = 0.8, remainingRatio = 0.5) {
    const ctx = this.ensureContext();
    if (!ctx || !this.whiteNoiseBuffer) return;
    const now = ctx.currentTime;
    if (now - this.lastCrackleTime < 0.052) return;
    this.lastCrackleTime = now;

    const lv = Math.max(1, Math.min(5, layers));
    const thickNorm = (lv - 1) / 4;
    const rem = Math.max(0.08, Math.min(1.0, remainingRatio));
    const spd = Math.max(0.25, Math.min(1.6, speed));

    const grains = 2 + Math.floor(Math.random() * (2 + Math.ceil(lv * 0.7)));
    const baseAmp = (0.08 + thickNorm * 0.11) * (0.45 + rem * 0.55) * Math.min(1.2, 0.6 + spd * 0.45);

    for (let i = 0; i < grains; i++) {
      const delay = i * (0.007 + Math.random() * 0.012);
      // 越碎(rem越小)，声音越细小高频（沙沙咔滋）
      const freq = (2400 + (1 - rem) * 1800 - thickNorm * 450) + Math.random() * 2400;
      const dur = (0.004 + Math.random() * 0.009) * (0.7 + rem * 0.45);
      this._spawnCrispGrain(ctx, now + delay, freq, 2.2 + Math.random() * 2.5, dur, Math.min(0.32, baseAmp * (0.7 + Math.random() * 0.6)));
    }
  }

  /**
   * 脆皮内芯按压音（橡皮泥闷实压入 / 假水润软啵唧）
   */
  playPuttyPoke(coreType = 'clay', intensity = 0.75) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const vol = Math.min(1, Math.max(0.2, intensity));

    if (coreType === 'slime') {
      // 假水：带一点点润泽滑腻与小气泡“啵唧”感
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(165 + Math.random() * 40, now);
      osc.frequency.exponentialRampToValueAtTime(340 + Math.random() * 60, now + 0.065);
      osc.frequency.exponentialRampToValueAtTime(125, now + 0.12);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.13 * vol, now + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.14);

      if (this.pinkNoiseBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this.pinkNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(780, now);
        bp.frequency.exponentialRampToValueAtTime(380, now + 0.11);
        bp.Q.value = 2.6;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.001, now);
        ng.gain.linearRampToValueAtTime(0.17 * vol, now + 0.018);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        src.connect(bp).connect(ng).connect(ctx.destination);
        src.start(now, Math.random() * 0.5, 0.14);
      }
      return;
    }

    // 橡皮泥：非常闷实、厚软、无 Q 弹感的按压声
    if (this.pinkNoiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(390, now);
      lp.frequency.exponentialRampToValueAtTime(175, now + 0.11);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.24 * vol, now + 0.022);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      src.connect(lp).connect(ng).connect(ctx.destination);
      src.start(now, Math.random() * 0.5, 0.15);
    }

    const thump = ctx.createOscillator();
    const tg = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(125, now);
    thump.frequency.exponentialRampToValueAtTime(62, now + 0.09);
    tg.gain.setValueAtTime(0.001, now);
    tg.gain.linearRampToValueAtTime(0.11 * vol, now + 0.012);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
    thump.connect(tg).connect(ctx.destination);
    thump.start(now);
    thump.stop(now + 0.11);
  }

  /**
   * 橡皮泥 / 假水内芯揉搓音
   */
  playPuttyRub(coreType = 'clay', speed = 0.6) {
    const ctx = this.ensureContext();
    if (!ctx || !this.pinkNoiseBuffer) return;
    const now = ctx.currentTime;
    if (now - this.lastRubTime < 0.085) return;
    this.lastRubTime = now;

    const isSlime = coreType === 'slime';
    const spd = Math.min(1.5, Math.max(0.2, speed));
    const src = ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = isSlime ? 'bandpass' : 'lowpass';
    filter.frequency.setValueAtTime(isSlime ? (560 + spd * 420) : (260 + spd * 180), now);
    filter.Q.value = isSlime ? 3.2 : 1.0;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(Math.min(0.18, 0.05 + spd * 0.09), now + 0.022);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now, Math.random() * 0.5, 0.11);

    // 假水揉动时偶尔冒出一颗超治愈的小气泡音
    if (isSlime && Math.random() < 0.28) {
      const pop = ctx.createOscillator();
      const pg = ctx.createGain();
      pop.type = 'sine';
      const f0 = 320 + Math.random() * 240;
      pop.frequency.setValueAtTime(f0, now + 0.01);
      pop.frequency.exponentialRampToValueAtTime(f0 * 1.9, now + 0.042);
      pg.gain.setValueAtTime(0.001, now + 0.01);
      pg.gain.linearRampToValueAtTime(0.065, now + 0.016);
      pg.gain.exponentialRampToValueAtTime(0.001, now + 0.046);
      pop.connect(pg).connect(ctx.destination);
      pop.start(now + 0.01);
      pop.stop(now + 0.05);
    }
  }

  /**
   * 蘸蜡音：豆兵浸入温热液态蜡锅时的润泽浸没声
   */
  playWaxDip() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 温润液体滑入声
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(112, now + 0.16);
    osc.frequency.exponentialRampToValueAtTime(255, now + 0.34);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.38);

    if (this.pinkNoiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(340, now);
      bp.frequency.exponentialRampToValueAtTime(680, now + 0.30);
      bp.Q.value = 1.6;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.13, now + 0.08);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      src.connect(bp).connect(ng).connect(ctx.destination);
      src.start(now, Math.random() * 0.4, 0.36);
    }
  }

  /**
   * 提起豆兵、蜡壳在空气中凝固结壳的清透提示音（层数越厚音色越沉稳）
   */
  playWaxSolidify(layers = 1) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const lv = Math.max(1, Math.min(5, layers));

    // 清透结晶小音符 + 轻微蜡壳定型脆感
    const base = 660 - (lv - 1) * 58;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.24, now + 0.09);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.014);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);

    if (this.whiteNoiseBuffer) {
      this._spawnCrispGrain(ctx, now + 0.02, 4200 - lv * 350, 3.0, 0.010, 0.055);
    }
  }

  /**
   * 揉圆重塑：像用手把橡皮泥重新揉圆的温暖绵软音
   */
  playRemold() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(295, now + 0.24);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.12, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.27);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.29);
  }

  /**
   * 大片硬蜡板块“嘎嘣/咔嚓”撕裂声（手机端极轻 2~3 AudioNode，0 卡顿，随 1~5 层增强）
   */
  playPlateCrack(layers = 3, intensity = 1.0, plateCount = 4) {
    const ctx = this.ensureContext();
    if (!ctx || !this.crackBuffers) return;
    const now = ctx.currentTime;
    const lv = Math.max(1, Math.min(5, layers));
    const thickNorm = (lv - 1) / 4;
    const power = Math.min(1.25, Math.max(0.4, intensity));

    // 主大片爆裂声
    this.playWaxCrack(lv, power);

    // 错落 25ms 叠加第二片脆板“咔嚓”微回声（模拟多片连续折断的厚实爽感，仅多 1 个节点！）
    if (plateCount >= 2) {
      const src2 = ctx.createBufferSource();
      src2.buffer = this.crackBuffers[Math.max(0, lv - 2)];
      src2.playbackRate.setValueAtTime(1.04 + Math.random() * 0.16, now + 0.026);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime((0.34 + thickNorm * 0.24) * power, now + 0.026);
      src2.connect(g2).connect(ctx.destination);
      src2.start(now + 0.026);
    }
  }

  /**
   * 剥落的大片硬蜡块啪嗒掉到桌面上的真实轻脆敲击声（带节流防叠音）
   */
  playPlateDrop(layers = 3) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (this._lastDropTime && now - this._lastDropTime < 0.045) return;
    this._lastDropTime = now;

    const lv = Math.max(1, Math.min(5, layers));
    const thickNorm = (lv - 1) / 4;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    const f0 = 980 - thickNorm * 360 + Math.random() * 260;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.45, now + 0.026);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.055 + thickNorm * 0.05, now + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.032);
  }
}
