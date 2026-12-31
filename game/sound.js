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

    // 2. 高频充沛白噪声（酥脆蜡壳爆裂、微颗粒瞬态核心）
    const whiteBuf = this.ctx.createBuffer(1, length, sampleRate);
    const whiteData = whiteBuf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      whiteData[i] = (Math.random() * 2 - 1) * 0.85;
    }
    this.whiteNoiseBuffer = whiteBuf;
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
   * 主破壳爆裂音：随蜡膜厚度 (1~5 层) 剧烈升级！
   * - 1层：清脆轻盈“咔滋”（薄糖衣/蛋壳感，高频为主）
   * - 3层：饱满酥脆“咔嚓咔啦！”（经典脆皮捏捏）
   * - 5层：震撼厚壳“咔嘣——咔啦啦啦！”（中低频断裂厚感 + 密集爆裂颗粒群）
   */
  playWaxCrack(layers = 3, intensity = 1.0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.whiteNoiseBuffer) return;
    const now = ctx.currentTime;

    const lv = Math.max(1, Math.min(5, layers));
    const thickNorm = (lv - 1) / 4; // 0.0 (1层) -> 1.0 (5层)
    const power = Math.min(1.35, Math.max(0.35, intensity));
    const masterGain = (0.58 + thickNorm * 0.56) * power;

    // 1) 主断裂清脆壳体共振“咔 / 嘣”（厚壳共振频率更低沉厚实）
    const snapOsc = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snapOsc.type = 'triangle';
    const startFreq = 1650 - thickNorm * 720 + Math.random() * 180;
    const endFreq = 320 - thickNorm * 145;
    const snapDur = 0.018 + thickNorm * 0.022;
    snapOsc.frequency.setValueAtTime(startFreq, now);
    snapOsc.frequency.exponentialRampToValueAtTime(Math.max(85, endFreq), now + snapDur);

    snapGain.gain.setValueAtTime(0.0001, now);
    snapGain.gain.linearRampToValueAtTime(0.24 * masterGain, now + 0.0012);
    snapGain.gain.exponentialRampToValueAtTime(0.0001, now + snapDur);
    snapOsc.connect(snapGain).connect(ctx.destination);
    snapOsc.start(now);
    snapOsc.stop(now + snapDur + 0.008);

    // 2) 厚蜡专属（>= 3 层）中低频“嘣咔”爆壳腔体冲击
    if (lv >= 3) {
      const thudOsc = ctx.createOscillator();
      const thudGain = ctx.createGain();
      thudOsc.type = 'sine';
      const thudPower = (lv - 2) / 3; // 0.33 -> 1.0
      thudOsc.frequency.setValueAtTime(420 - thudPower * 120, now);
      thudOsc.frequency.exponentialRampToValueAtTime(95, now + 0.045);
      thudGain.gain.setValueAtTime(0.0001, now);
      thudGain.gain.linearRampToValueAtTime(0.26 * thudPower * power, now + 0.002);
      thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);
      thudOsc.connect(thudGain).connect(ctx.destination);
      thudOsc.start(now);
      thudOsc.stop(now + 0.06);
    }

    // 3) ASMR 灵魂：多簇高频酥脆微颗粒瀑布（随层数从 7 颗暴增到 26 颗，连环炸裂！）
    const grainCount = Math.round((6 + lv * 4) * Math.min(1.15, 0.75 + power * 0.3));
    const spreadSpan = 0.048 + thickNorm * 0.085; // 厚蜡连环裂纹蔓延时间更长更爽
    for (let i = 0; i < grainCount; i++) {
      // 前 35% 集中在 0~16ms 形成爆裂头音，后续呈自然连环裂开衰减
      const u = i / Math.max(1, grainCount - 1);
      const delay = (u < 0.35)
        ? Math.random() * 0.016
        : 0.012 + Math.pow(u, 1.35) * spreadSpan + Math.random() * 0.014;
      const centerFreq = (2100 - thickNorm * 650) + Math.random() * (4400 - thickNorm * 700);
      const qVal = 1.4 + Math.random() * 3.4;
      const dur = (0.005 + Math.random() * 0.014) * (0.85 + thickNorm * 0.55);
      const envFade = 1.0 - u * 0.55;
      const amp = (0.14 + Math.random() * 0.16) * masterGain * envFade;
      this._spawnCrispGrain(ctx, now + delay, centerFreq, qVal, dur, Math.min(0.46, amp));
    }

    // 4) 高频空气炸裂瞬态（模拟硬蜡边缘崩开的一瞬间脆亮空气声）
    const airSrc = ctx.createBufferSource();
    airSrc.buffer = this.whiteNoiseBuffer;
    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.frequency.setValueAtTime(5200 - thickNorm * 1100, now);
    airFilter.Q.value = 0.9;
    const airGain = ctx.createGain();
    airGain.gain.setValueAtTime(0.0001, now);
    airGain.gain.linearRampToValueAtTime(0.22 * masterGain, now + 0.002);
    airGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032 + thickNorm * 0.025);
    airSrc.connect(airFilter).connect(airGain).connect(ctx.destination);
    airSrc.start(now, Math.random() * 0.5, 0.08);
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
   * 大片硬蜡板块“嘎嘣/咔嚓”撕裂声（区别于细沙碎屑，强调厚实大片断裂的脆板感！）
   * 脆音强度与厚重度随 layers (1~5) 明显增强
   */
  playPlateCrack(layers = 3, intensity = 1.0, plateCount = 4) {
    const ctx = this.ensureContext();
    if (!ctx || !this.whiteNoiseBuffer) return;
    const now = ctx.currentTime;
    const lv = Math.max(1, Math.min(5, layers));
    const thickNorm = (lv - 1) / 4; // 0.0 -> 1.0
    const power = Math.min(1.3, Math.max(0.4, intensity));

    // 先触发多层 ASMR 爆裂主体
    this.playWaxCrack(lv, power * 0.92);

    // 再叠加大板块特有的 2~4 声错落“嘎嘣、咔嚓”硬壳折断共振！
    const snaps = Math.min(5, Math.max(2, Math.round(plateCount * 0.75)));
    for (let i = 0; i < snaps; i++) {
      const delay = i * (0.016 + Math.random() * 0.024);
      const t0 = now + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const fStart = (1350 - thickNorm * 580) * (0.88 + Math.random() * 0.26);
      const fEnd = Math.max(110, (280 - thickNorm * 120) * (0.85 + Math.random() * 0.3));
      const dur = 0.016 + thickNorm * 0.022;
      osc.frequency.setValueAtTime(fStart, t0);
      osc.frequency.exponentialRampToValueAtTime(fEnd, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime((0.18 + thickNorm * 0.16) * power, t0 + 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.008);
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
