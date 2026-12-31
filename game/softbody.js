import * as THREE from 'three';

/**
 * 豆兵专属实时软体捏捏物理引擎（Real-time Multi-Part Squishy Soft-Body Engine）
 *
 * 特点：
 * 1. 全部件连续软体场：主体、双手、双脚、橙色布标共享同一套空间形变与果冻晃动场，绝不穿模脱节。
 * 2. 四种实时形变叠加：
 *    - 任意表面点按/戳凹（带四周挤肉微隆起）
 *    - 任意方向抓拉/揉搓（带 tanh 非线性软张力极限，怎么拉都不爆面）
 *    - 体积守恒压扁（从帽顶下压或一键压扁时，脸颊与肚皮自动横向鼓胖，复刻视频大饼脸名场面）
 *    - 全局果冻摇摆/压缩/小跳 + 手部与布标二次灵动甩尾惯性
 * 3. 三种手感预设：原版软糯压力球 / Q弹果冻布丁 / 慢回弹记忆棉，并支持用户实时微调。
 */

export const FEEL_PRESETS = {
  plush: {
    label: '软糯原版',
    omega: 15.5,       // 固有频率（控制回弹速度，对应实况视频约 0.35~0.45s 饱满回弹）
    zeta: 0.42,        // 阻尼比（柔和带 1~2 次Q弹余震）
    globalOmega: 13.0,
    globalZeta: 0.34,
    softness: 1.0,     // 形变柔软度倍率
    brushRadius: 0.46, // 影响半径
    bulgeRatio: 0.30,  // 凹陷外圈挤肉隆起比例
  },
  jelly: {
    label: 'Q弹果冻',
    omega: 18.5,
    zeta: 0.14,        // 极低阻尼，戳一下 DuangDuang 抖不停！
    globalOmega: 15.5,
    globalZeta: 0.13,
    softness: 1.22,
    brushRadius: 0.52,
    bulgeRatio: 0.38,
  },
  slow: {
    label: '慢回弹',
    omega: 3.6,        // 缓慢鼓起复原（2.5~3 秒记忆棉质感！）
    zeta: 1.04,        // 临界过阻尼，不抖动而是慢悠悠回弹
    globalOmega: 4.5,
    globalZeta: 0.96,
    softness: 1.18,
    brushRadius: 0.48,
    bulgeRatio: 0.24,
  },
};

export class DoubingSoftBody {
  constructor(rootGroup) {
    this.root = rootGroup;
    this.parts = [];
    this.boundingBox = new THREE.Box3();
    this.height = 1.77;
    this.centerY = 0.88;

    // 物理参数
    this.mode = 'plush';
    this.params = { ...FEEL_PRESETS.plush };
    this.userScale = {
      brush: 1.0,
      softness: 1.0,
      bounciness: 1.0,
    };

    // 全局果冻自由度（压扁 squash、前后倾 tiltX、左右倾 tiltZ、扭腰 twistY、小跳 hopY）
    this.gSquash = 0;      this.gSquashVel = 0;
    this.gTiltX = 0;       this.gTiltXVel = 0;
    this.gTiltZ = 0;       this.gTiltZVel = 0;
    this.gTwist = 0;       this.gTwistVel = 0;
    this.gHop = 0;         this.gHopVel = 0;

    // 倒立空翻状态（0 = 正常站立，1 = 倒立顶帽）
    this.upsideDown = false;
    this.flipProgress = 0;
    this.flipTarget = 0;

    // 持续交互状态
    this.activeGrab = null;   // { restAnchor, normal, currentDrag, holdTime, isTopPress, radius }
    this.holdSquish = false;  // 底部“按住压扁”大招按钮状态
    this.holdSquishAmount = 0;

    // 空闲时轻微呼吸感 + 休眠优化（静止时不重复重算法线省电）
    this.idleTime = 0;
    this.energy = 1.0;

    this._initParts();
  }

  _initParts() {
    this.root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(this.root.matrixWorld).invert();

    const meshes = [];
    this.root.traverse((obj) => {
      if (obj.isMesh && obj.geometry) {
        meshes.push(obj);
      }
    });

    // 把每个部件的几何体烘焙到 root 统一局部坐标，简化并统一所有软体数学计算！
    const tempV = new THREE.Vector3();
    const minPt = new THREE.Vector3(Infinity, Infinity, Infinity);
    const maxPt = new THREE.Vector3(-Infinity, -Infinity, -Infinity);

    for (const mesh of meshes) {
      const toRoot = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
      mesh.geometry = mesh.geometry.clone();
      mesh.geometry.applyMatrix4(toRoot);

      // 重置子网格自身变换，直接挂在 root 下保持 1:1 统一空间
      mesh.position.set(0, 0, 0);
      mesh.rotation.set(0, 0, 0);
      mesh.scale.set(1, 1, 1);
      if (mesh.parent !== this.root) {
        this.root.add(mesh);
      }

      const posAttr = mesh.geometry.attributes.position;
      const count = posAttr.count;
      const restPos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        tempV.fromBufferAttribute(posAttr, i);
        restPos[i * 3] = tempV.x;
        restPos[i * 3 + 1] = tempV.y;
        restPos[i * 3 + 2] = tempV.z;
        minPt.min(tempV);
        maxPt.max(tempV);
      }

      // 识别部件角色（给手与橙色布标一点点额外的甩动灵动感）
      const lowerName = (mesh.name || '').toLowerCase();
      let partType = 'body';
      let extraWobble = 1.0;
      if (lowerName.includes('hand')) {
        partType = 'hand';
        extraWobble = 1.38;
      } else if (lowerName.includes('foot')) {
        partType = 'foot';
        extraWobble = 0.82;
      } else if (lowerName.includes('tag')) {
        partType = 'tag';
        extraWobble = 1.65;
      }

      // 缓存动态更新标记，提升 WebGL 上传性能
      posAttr.setUsage(THREE.DynamicDrawUsage);

      this.parts.push({
        mesh,
        name: mesh.name,
        partType,
        extraWobble,
        count,
        restPos,
        disp: new Float32Array(count * 3),
        vel: new Float32Array(count * 3),
        posAttr,
        needsNormalUpdate: partType === 'body' || partType === 'hand' || partType === 'foot',
      });
    }

    // 精确将模型底部对齐到 Y = 0
    const yOffset = -minPt.y;
    for (const part of this.parts) {
      const rp = part.restPos;
      for (let i = 0; i < part.count; i++) {
        rp[i * 3 + 1] += yOffset;
      }
      part.posAttr.array.set(rp);
      part.posAttr.needsUpdate = true;
      part.mesh.geometry.computeVertexNormals();
      part.mesh.geometry.computeBoundingSphere();
      part.mesh.geometry.computeBoundingBox();
    }

    this.height = Math.max(0.5, maxPt.y - minPt.y);
    this.centerY = this.height * 0.5;
    this.boundingBox.set(
      new THREE.Vector3(minPt.x, 0, minPt.z),
      new THREE.Vector3(maxPt.x, this.height, maxPt.z)
    );
  }

  setMode(modeKey) {
    if (!FEEL_PRESETS[modeKey]) return;
    this.mode = modeKey;
    this.params = { ...FEEL_PRESETS[modeKey] };
    // 切换模式时来一下可爱的微颤提示手感已切换
    this.gSquashVel -= 2.0;
    this.energy = 1.0;
  }

  setUserParam(key, value) {
    this.userScale[key] = value;
  }

  /** 将世界坐标点转换到豆兵当前的根局部空间（自动兼容倒立翻转！） */
  worldToLocalPoint(worldPoint, target = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return target.copy(worldPoint).applyMatrix4(
      new THREE.Matrix4().copy(this.root.matrixWorld).invert()
    );
  }

  /** 将世界方向向量转换到豆兵根局部空间 */
  worldToLocalVector(worldVec, target = new THREE.Vector3()) {
    const invQuat = this.root.quaternion.clone().invert();
    return target.copy(worldVec).applyQuaternion(invQuat);
  }

  /**
   * 开始按住/戳/抓拉豆兵的某个表面点
   */
  beginGrab(worldPoint, worldNormal) {
    const localPt = this.worldToLocalPoint(worldPoint);
    const localNorm = this.worldToLocalVector(worldNormal).normalize();

    // 判断是否点在顶部（帽顶，或者倒立时脚底朝上）-> 向下拖会自动触发超解压的体积守恒大压扁！
    const topThreshold = this.upsideDown ? this.height * 0.28 : this.height * 0.72;
    const isTopPress = this.upsideDown
      ? (localPt.y < topThreshold)
      : (localPt.y > topThreshold);

    const radius = this.params.brushRadius * this.userScale.brush;
    this.activeGrab = {
      anchor: localPt.clone(),
      normal: localNorm.clone(),
      dragLocal: new THREE.Vector3(0, 0, 0),
      prevDragLocal: new THREE.Vector3(0, 0, 0),
      dragVel: new THREE.Vector3(0, 0, 0),
      holdTime: 0,
      isTopPress,
      radius,
    };

    // 瞬间按下时给一点即时的戳击初速度 + 全局轻微晃动，响应极其跟手！
    const soft = this.params.softness * this.userScale.softness;
    this.applyImpulse(localPt, localNorm.clone().multiplyScalar(-1.8 * soft), radius * 0.95);
    this.gTiltZVel += -localPt.x * 2.2 * soft;
    this.gTiltXVel += localPt.z * 2.2 * soft;
    if (isTopPress) {
      this.gSquashVel += 2.6 * soft;
    }
    this.energy = 1.0;
  }

  /**
   * 拖动更新：支持任意方向拉扯脸颊/鸭嘴/帽子，以及向下压扁变大饼！
   */
  updateGrab(worldDragDelta, dt) {
    if (!this.activeGrab) return;
    const g = this.activeGrab;
    const localDelta = this.worldToLocalVector(worldDragDelta);

    g.prevDragLocal.copy(g.dragLocal);
    g.dragLocal.copy(localDelta);

    const safeDt = Math.max(0.008, dt);
    g.dragVel.subVectors(g.dragLocal, g.prevDragLocal).divideScalar(safeDt);

    // 把拖拽力同步耦合一点到整只豆兵的果冻倾斜与压扁上
    const soft = this.params.softness * this.userScale.softness;
    const downAmount = this.upsideDown ? g.dragLocal.y : -g.dragLocal.y;

    if (downAmount > 0.02) {
      const targetSquash = Math.min(0.46, downAmount * 0.55 * soft);
      this.gSquash += (targetSquash - this.gSquash) * Math.min(1, safeDt * 12);
    } else if (downAmount < -0.05) {
      // 往上提拉帽子/身体时，整只豆兵被拉长变苗条！
      const targetStretch = Math.max(-0.26, downAmount * 0.30 * soft);
      this.gSquash += (targetStretch - this.gSquash) * Math.min(1, safeDt * 10);
    }

    // 横向拉扯带动整个身体跟着可爱的倾斜扭动
    const tiltTargetZ = -Math.tanh(g.dragLocal.x * 0.65) * 0.36 * soft;
    const tiltTargetX = Math.tanh(g.dragLocal.z * 0.65) * 0.36 * soft;
    this.gTiltZ += (tiltTargetZ - this.gTiltZ) * Math.min(1, safeDt * 10);
    this.gTiltX += (tiltTargetX - this.gTiltX) * Math.min(1, safeDt * 10);
    this.gTwist += (Math.tanh((g.anchor.z * g.dragLocal.x - g.anchor.x * g.dragLocal.z) * 0.8) * 0.32 - this.gTwist)
      * Math.min(1, safeDt * 8);

    this.energy = 1.0;
  }

  /**
   * 松手释放：把拖拽动能和储蓄弹性瞬间释放，触发超爽“Duang~”回弹！
   */
  endGrab() {
    if (!this.activeGrab) return 0;
    const g = this.activeGrab;
    const dragMag = g.dragLocal.length();
    const velMag = g.dragVel.length();
    const bounceMult = this.mode === 'slow' ? 0.15 : (0.65 + 0.55 * this.userScale.bounciness);

    // 释放甩手速度到全局果冻晃动（像松开拉紧的橡皮糖一样弹回去！）
    const flingX = Math.max(-7, Math.min(7, g.dragVel.x * 0.45));
    const flingY = Math.max(-7, Math.min(7, g.dragVel.y * 0.45));
    const flingZ = Math.max(-7, Math.min(7, g.dragVel.z * 0.45));

    this.gTiltZVel += -flingX * 0.55 * bounceMult;
    this.gTiltXVel += flingZ * 0.55 * bounceMult;
    this.gSquashVel += (-this.gSquash * 6.5 - flingY * 0.4) * bounceMult;

    // 如果刚才压得很扁，松手时在非慢回弹模式下给一个可爱的原地回弹小蹦跳！
    if (this.gSquash > 0.16 && this.mode !== 'slow') {
      this.gHopVel = Math.min(3.8, this.gSquash * 7.2 * this.userScale.bounciness);
    }

    const intensity = Math.min(1.0, 0.32 + dragMag * 0.85 + Math.min(0.4, velMag * 0.06) + g.holdTime * 0.35);
    this.activeGrab = null;
    this.energy = 1.0;
    return intensity;
  }

  /** 底部大招按钮：按住持续把豆兵狠狠压成扁胖大团子，松手 Duang 弹回 */
  setHoldSquish(active) {
    if (this.holdSquish && !active) {
      // 松开压扁瞬间：大回弹 + 开心小蹦跳！
      if (this.mode !== 'slow') {
        this.gSquashVel = -8.5 * this.userScale.bounciness;
        this.gHopVel = Math.min(4.2, this.holdSquishAmount * 7.0 * this.userScale.bounciness);
        this.gTiltZVel += (Math.random() - 0.5) * 4.5;
      }
    }
    this.holdSquish = active;
    this.energy = 1.0;
  }

  /** 拍一拍：随机方向来一下超萌 Q 弹拍打 */
  triggerPat() {
    const soft = this.params.softness * this.userScale.softness;
    const side = (Math.random() - 0.5) * 2;
    const pt = new THREE.Vector3(side * 0.28, this.height * (0.48 + Math.random() * 0.30), 0.45);
    const dir = new THREE.Vector3(-side * 0.8, -1.6, -2.4).multiplyScalar(soft);
    this.applyImpulse(pt, dir, 0.55);

    this.gSquashVel += 5.2 * soft;
    this.gTiltZVel += -side * 5.8 * soft;
    this.gTiltXVel += -3.8 * soft;
    this.gTwistVel += side * 4.5 * soft;
    if (this.mode !== 'slow') {
      this.gHopVel = Math.max(this.gHopVel, 2.4 * this.userScale.bounciness);
    }
    this.energy = 1.0;
  }

  /** 切换倒立模式（复刻咖啡杯旁平顶帽子倒立名场面！） */
  toggleUpsideDown() {
    this.upsideDown = !this.upsideDown;
    this.flipTarget = this.upsideDown ? 1 : 0;
    // 空翻时给一个可爱的起跳 + 落地弹性压扁
    this.gHopVel = 4.2;
    this.gSquashVel = -3.5;
    this.energy = 1.0;
    return this.upsideDown;
  }

  /** 对局部区域施加瞬时弹性冲量（带四周微鼓起效果） */
  applyImpulse(localCenter, impulseVec, radius) {
    const inv2Sig2 = 1.0 / (2.0 * radius * radius);
    const cx = localCenter.x, cy = localCenter.y, cz = localCenter.z;
    const ix = impulseVec.x, iy = impulseVec.y, iz = impulseVec.z;

    for (const part of this.parts) {
      const rp = part.restPos;
      const vel = part.vel;
      const count = part.count;
      const wob = part.extraWobble;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const dx = rp[i3] - cx;
        const dy = rp[i3 + 1] - cy;
        const dz = rp[i3 + 2] - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > radius * radius * 7.5) continue;
        const w = Math.exp(-d2 * inv2Sig2) * wob;
        vel[i3] += ix * w;
        vel[i3 + 1] += iy * w;
        vel[i3 + 2] += iz * w;
      }
    }
  }

  /** 每帧主物理步进（60fps 丝滑稳定） */
  update(rawDt) {
    const dt = Math.min(0.033, Math.max(0.001, rawDt));
    this.idleTime += dt;

    // 1. 更新倒立空翻过渡动画（丝滑 ease-out + 落地微震）
    if (Math.abs(this.flipProgress - this.flipTarget) > 0.0005) {
      const prev = this.flipProgress;
      this.flipProgress += (this.flipTarget - this.flipProgress) * Math.min(1, dt * 8.5);
      if (Math.abs(this.flipProgress - this.flipTarget) < 0.002) {
        this.flipProgress = this.flipTarget;
        // 落地瞬间 Duang 一下！
        this.gSquashVel += 4.2;
      }
      const angle = this.flipProgress * Math.PI;
      // 绕 Z 轴翻转 180°（这样豆兵倒立时依然正脸面对镜头，左右脚朝天！）
      this.root.rotation.z = angle;
      // 翻转过程中保持质心高度不变，落地时帽顶恰好稳稳踩在 Y = 0
      const sinA = Math.sin(angle);
      const cosA = Math.cos(angle);
      this.root.position.y = this.centerY * (1 - cosA) + Math.abs(sinA) * 0.25;
      this.energy = 1.0;
    } else {
      this.root.rotation.z = this.flipTarget * Math.PI;
      this.root.position.y = this.flipTarget === 1 ? this.height : 0;
    }

    // 2. 更新持续“按住压扁”大招
    if (this.holdSquish) {
      this.holdSquishAmount = Math.min(1.0, this.holdSquishAmount + dt * 2.8);
      const targetS = 0.50 * Math.min(1.15, this.params.softness * this.userScale.softness);
      this.gSquash += (targetS * this.holdSquishAmount - this.gSquash) * Math.min(1, dt * 11);
      this.energy = 1.0;
    } else {
      this.holdSquishAmount = Math.max(0, this.holdSquishAmount - dt * 5.0);
    }

    // 3. 物理参数计算（结合用户滑块调整）
    const bounceCtrl = this.userScale.bounciness;
    const omega = this.params.omega * (0.72 + 0.35 * bounceCtrl);
    const zeta = Math.max(0.09, this.params.zeta / (0.65 + 0.42 * bounceCtrl));
    const k = omega * omega;
    const c = 2.0 * zeta * omega;

    const gOmega = this.params.globalOmega * (0.72 + 0.35 * bounceCtrl);
    const gZeta = Math.max(0.10, this.params.globalZeta / (0.65 + 0.42 * bounceCtrl));
    const gk = gOmega * gOmega;
    const gc = 2.0 * gZeta * gOmega;

    // 4. 更新全局果冻弹簧-阻尼自由度（两步子迭代保证绝对数值稳定）
    const subSteps = 2;
    const sdt = dt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      if (!this.holdSquish && !(this.activeGrab && this.activeGrab.isTopPress)) {
        this.gSquashVel += (-gk * this.gSquash - gc * this.gSquashVel) * sdt;
        this.gSquash += this.gSquashVel * sdt;
      }
      if (!this.activeGrab) {
        this.gTiltXVel += (-gk * 0.85 * this.gTiltX - gc * this.gTiltXVel) * sdt;
        this.gTiltX += this.gTiltXVel * sdt;

        this.gTiltZVel += (-gk * 0.85 * this.gTiltZ - gc * this.gTiltZVel) * sdt;
        this.gTiltZ += this.gTiltZVel * sdt;

        this.gTwistVel += (-gk * 0.9 * this.gTwist - gc * this.gTwistVel) * sdt;
        this.gTwist += this.gTwistVel * sdt;
      }

      // 原地小蹦跳重力物理
      if (this.gHop > 0 || this.gHopVel > 0) {
        this.gHopVel -= 22.0 * sdt;
        this.gHop += this.gHopVel * sdt;
        if (this.gHop <= 0) {
          // 落地瞬间把下落速度转化为可爱的“落地 Duang 压扁”！
          if (this.gHopVel < -0.6) {
            this.gSquashVel += Math.min(5.5, -this.gHopVel * 1.15);
          }
          this.gHop = 0;
          this.gHopVel = 0;
        }
      }
    }

    // 钳位全局形变防止极端异常
    this.gSquash = Math.max(-0.32, Math.min(0.56, this.gSquash));
    this.gTiltX = Math.max(-0.48, Math.min(0.48, this.gTiltX));
    this.gTiltZ = Math.max(-0.48, Math.min(0.48, this.gTiltZ));
    this.gTwist = Math.max(-0.55, Math.min(0.55, this.gTwist));

    // 应用小跳位移
    this.root.position.y += this.gHop;

    // 5. 准备当前激活交互的局部目标位移场参数
    let hasGrab = false;
    let ax = 0, ay = 0, az = 0;
    let nx = 0, ny = 0, nz = 0;
    let gx = 0, gy = 0, gz = 0;
    let pokeDepth = 0;
    let inv2Sig2 = 1;
    let maxD2 = 1;
    let bulgeRatio = this.params.bulgeRatio;
    const soft = this.params.softness * this.userScale.softness;

    if (this.activeGrab) {
      hasGrab = true;
      const g = this.activeGrab;
      g.holdTime += dt;
      ax = g.anchor.x; ay = g.anchor.y; az = g.anchor.z;
      nx = g.normal.x; ny = g.normal.y; nz = g.normal.z;

      // 持续按住产生平滑加深的指印戳凹（长按 0.25 秒达到舒适深指印）
      const pressRamp = 1.0 - Math.exp(-g.holdTime * 8.5);
      pokeDepth = 0.21 * soft * pressRamp;

      // 拖拽拉扯量施加平滑 tanh 软上限（像真弹性压力球，拉扯顺手且绝不破面）
      const dragLen = g.dragLocal.length();
      const maxStretch = 0.62 * soft;
      const stretchScale = dragLen > 1e-5 ? (maxStretch * Math.tanh(dragLen / maxStretch)) / dragLen : 0;
      gx = g.dragLocal.x * stretchScale;
      gy = g.dragLocal.y * stretchScale;
      gz = g.dragLocal.z * stretchScale;

      const rad = this.params.brushRadius * this.userScale.brush;
      inv2Sig2 = 1.0 / (2.0 * rad * rad);
      maxD2 = rad * rad * 8.0;
    }

    // 6. 极温柔的“活体微呼吸”让豆兵即使放着不动也很可爱（幅度极微 0.45%）
    const breath = Math.sin(this.idleTime * 2.3) * 0.0045;
    const effSquash = this.gSquash - breath;
    // 体积守恒横向鼓胀系数：压扁 effSquash > 0 -> 纵向压短，横向按 1/sqrt(scaleY) 鼓胖！
    const scaleY = Math.max(0.42, 1.0 - effSquash);
    const radialBulge = Math.min(1.52, 1.0 / Math.sqrt(scaleY));

    // 7. 遍历所有部件顶点，执行弹簧-阻尼弹性求解 + 全局体积守恒合成
    let maxMotion = Math.abs(this.gSquash) + Math.abs(this.gSquashVel)
                  + Math.abs(this.gTiltX) + Math.abs(this.gTiltZ)
                  + Math.abs(this.gHop);
    const invH = 1.0 / this.height;
    const pullGain = 26.0; // 手指牵引追踪强度（丝滑紧跟指尖！）

    for (const part of this.parts) {
      const rp = part.restPos;
      const disp = part.disp;
      const vel = part.vel;
      const out = part.posAttr.array;
      const count = part.count;
      const wob = part.extraWobble;
      // 手和橙色布标在回弹时稍微带一点点滞后二次晃动
      const pk = k / (0.65 + 0.35 * wob);
      const pc = c / (0.75 + 0.25 * wob);

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const rx = rp[i3];
        const ry = rp[i3 + 1];
        const rz = rp[i3 + 2];

        let dx = disp[i3];
        let dy = disp[i3 + 1];
        let dz = disp[i3 + 2];
        let vx = vel[i3];
        let vy = vel[i3 + 1];
        let vz = vel[i3 + 2];

        // 计算局部手指/鼠标按压与拉扯的目标位移
        let tx = 0, ty = 0, tz = 0;
        let wGrab = 0;
        if (hasGrab) {
          const ox = rx - ax;
          const oy = ry - ay;
          const oz = rz - az;
          const d2 = ox * ox + oy * oy + oz * oz;
          if (d2 < maxD2) {
            const r2 = d2 * inv2Sig2; // = d^2 / (2*sigma^2)
            const wCore = Math.exp(-r2);
            // 经典墨西哥帽外圈微鼓起（指尖压下去时，周围挤出软乎乎的一圈肉！）
            const wRing = Math.max(0.0, (r2 - 0.55) * Math.exp(-r2 * 0.72)) * bulgeRatio;

            // 沿法线向内按凹 + 外圈向外挤出 + 自由拖拽位移
            tx = (-nx * pokeDepth * wCore + nx * pokeDepth * wRing) + gx * wCore;
            ty = (-ny * pokeDepth * wCore + ny * pokeDepth * wRing) + gy * wCore;
            tz = (-nz * pokeDepth * wCore + nz * pokeDepth * wRing) + gz * wCore;
            wGrab = wCore;
          }
        }

        // 半隐式欧拉弹簧-阻尼更新（极其稳定、60fps 不发散）
        for (let s = 0; s < subSteps; s++) {
          let fx = -pk * dx - pc * vx;
          let fy = -pk * dy - pc * vy;
          let fz = -pk * dz - pc * vz;

          if (wGrab > 0.002) {
            const kg = pullGain * (1.0 + wGrab * 2.2) * pk * 0.065;
            fx += (tx - dx) * kg;
            fy += (ty - dy) * kg;
            fz += (tz - dz) * kg;
          }

          vx += fx * sdt;
          vy += fy * sdt;
          vz += fz * sdt;
          dx += vx * sdt;
          dy += vy * sdt;
          dz += vz * sdt;
        }

        // 局部极限软防爆钳位
        const dMag2 = dx * dx + dy * dy + dz * dz;
        if (dMag2 > 0.64) {
          const invD = 0.80 / Math.sqrt(dMag2);
          dx *= invD; dy *= invD; dz *= invD;
        }

        disp[i3] = dx; disp[i3 + 1] = dy; disp[i3 + 2] = dz;
        vel[i3] = vx;  vel[i3 + 1] = vy;  vel[i3 + 2] = vz;

        const lm = Math.abs(dx) + Math.abs(dy) + Math.abs(dz) + Math.abs(vx) + Math.abs(vy) + Math.abs(vz);
        if (lm > maxMotion) maxMotion = lm;

        // 合成最终世界造型：局部形变 + 全局体积守恒压扁 + 果冻摇摆弯曲 + 轻微扭腰
        // 锚定贴地端（正常站立锚底部 y=0；倒立时锚帽顶 y=height）
        const hNorm = this.upsideDown
          ? Math.max(0.0, Math.min(1.0, (this.height - ry) * invH))
          : Math.max(0.0, Math.min(1.0, ry * invH));

        // 中部鼓胀曲线：压扁时中下白脸和红肚皮鼓得最圆胖（像视频里的肥嘟嘟大饼！）
        const bellyCurve = Math.sin(Math.pow(hNorm, 0.82) * Math.PI);
        const localRadial = 1.0 + (radialBulge - 1.0) * (0.28 + 0.92 * bellyCurve);

        let fxPos = (rx + dx) * localRadial;
        let fzPos = (rz + dz) * localRadial;

        // 沿高度压缩（锚定贴地那端不动，另一端压下来）
        let fyPos;
        if (this.upsideDown) {
          fyPos = this.height - (this.height - (ry + dy)) * scaleY;
        } else {
          fyPos = (ry + dy) * scaleY;
        }

        // 果冻弯曲晃动（高处摆动幅度按 hNorm^1.5 增大，小手和布标再乘额外灵动倍率！）
        const bendW = Math.pow(hNorm, 1.45) * (0.85 + 0.15 * wob);
        fxPos += -this.gTiltZ * bendW * 0.72;
        fzPos += this.gTiltX * bendW * 0.72;
        // 轻微扭腰旋转
        const tw = this.gTwist * hNorm;
        if (Math.abs(tw) > 0.0005) {
          const ct = Math.cos(tw), st = Math.sin(tw);
          const nxP = fxPos * ct - fzPos * st;
          const nzP = fxPos * st + fzPos * ct;
          fxPos = nxP;
          fzPos = nzP;
        }

        // 柔和贴地防穿模约束（正常站立 y >= 0；倒立 y <= height）
        if (!this.upsideDown && fyPos < 0.0) {
          const excess = -fyPos;
          fyPos = 0.0;
          // 压到地板上的肉肉会自然向外摊开一点点，极真实！
          const rHoriz = Math.hypot(fxPos, fzPos) + 1e-5;
          fxPos += (fxPos / rHoriz) * excess * 0.45;
          fzPos += (fzPos / rHoriz) * excess * 0.45;
        } else if (this.upsideDown && fyPos > this.height) {
          const excess = fyPos - this.height;
          fyPos = this.height;
          const rHoriz = Math.hypot(fxPos, fzPos) + 1e-5;
          fxPos += (fxPos / rHoriz) * excess * 0.45;
          fzPos += (fzPos / rHoriz) * excess * 0.45;
        }

        out[i3] = fxPos;
        out[i3 + 1] = fyPos;
        out[i3 + 2] = fzPos;
      }

      part.posAttr.needsUpdate = true;
      // 只要有明显形变就实时重算法线，让每个指印坑和鼓起的脸颊都有逼真立体光影！
      if (part.needsNormalUpdate && (maxMotion > 0.003 || hasGrab || this.holdSquish)) {
        part.mesh.geometry.computeVertexNormals();
      }
    }

    this.energy = maxMotion;
  }
}
