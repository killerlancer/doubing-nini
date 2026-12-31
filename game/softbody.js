import * as THREE from 'three';

/**
 * 豆兵专属实时软体 & 脆皮泥物理引擎（Real-time Squishy & Crispy-Wax Soft-Body Engine）
 *
 * 支持两大同级玩法体系：
 * 【一、Q弹版】毛绒压力球系列（完全保留经典弹性手感）：
 *   - plush : 软糯原版（0.35~0.45s 饱满回弹）
 *   - jelly : Q弹果冻（低阻尼 DuangDuang 抖动）
 *   - slow  : 慢回弹（记忆棉缓慢复原）
 *
 * 【二、脆皮版】橡皮泥 / 假水塑性内芯 + 可选 0~5 层脆皮蜡壳力学：
 *   - clay  : 橡皮泥内芯（强塑性永久留指印，无 Q 弹乱抖，支持一键揉圆重塑）
 *   - slime : 假水内芯（湿润绵软黏拉感，极缓慢柔和自流平，无回弹震荡）
 *   - 蜡壳破壳力学：未破区域先提供与层数成正比的脆性顶手阻力 → 超过阈值瞬间击穿塌陷
 *     → 触发精准 3D 裂纹、碎蜡迸溅与 ASMR 爆裂音 → 继续揉捏触发次生碎渣碾碎与跨区连环爆裂！
 */

export const FEEL_PRESETS = {
  // ---- Q弹版二级预设 ----
  plush: {
    label: '软糯原版',
    category: 'bouncy',
    isPutty: false,
    omega: 15.5,
    zeta: 0.42,
    globalOmega: 13.0,
    globalZeta: 0.34,
    softness: 1.0,
    brushRadius: 0.46,
    bulgeRatio: 0.30,
    plasticRate: 0.0,
    plasticDecay: 0.0,
    maxPlastic: 0.0,
  },
  jelly: {
    label: 'Q弹果冻',
    category: 'bouncy',
    isPutty: false,
    omega: 18.5,
    zeta: 0.14,
    globalOmega: 15.5,
    globalZeta: 0.13,
    softness: 1.22,
    brushRadius: 0.52,
    bulgeRatio: 0.38,
    plasticRate: 0.0,
    plasticDecay: 0.0,
    maxPlastic: 0.0,
  },
  slow: {
    label: '慢回弹',
    category: 'bouncy',
    isPutty: false,
    omega: 3.6,
    zeta: 1.04,
    globalOmega: 4.5,
    globalZeta: 0.96,
    softness: 1.18,
    brushRadius: 0.48,
    bulgeRatio: 0.24,
    plasticRate: 0.0,
    plasticDecay: 0.0,
    maxPlastic: 0.0,
  },

  // ---- 脆皮版二级内芯预设 ----
  clay: {
    label: '橡皮泥',
    category: 'crispy',
    isPutty: true,
    omega: 9.2,
    zeta: 1.28,        // 过阻尼，绝对没有 Q 弹弹簧乱抖！
    globalOmega: 7.0,
    globalZeta: 1.25,
    softness: 1.12,
    brushRadius: 0.43,
    bulgeRatio: 0.36,  // 按下去旁边挤出真实橡皮泥肉边！
    plasticRate: 4.6,  // 快速塑性定型，一按就留深指印
    plasticDecay: 0.0, // 橡皮泥永久定型，直到用户点“揉圆重塑”
    maxPlastic: 0.48,
  },
  slime: {
    label: '假水',
    category: 'crispy',
    isPutty: true,
    omega: 6.8,
    zeta: 1.18,        // 柔顺粘稠阻尼，无颤动
    globalOmega: 5.5,
    globalZeta: 1.15,
    softness: 1.32,    // 假水比橡皮泥更软更黏拉
    brushRadius: 0.50,
    bulgeRatio: 0.32,
    plasticRate: 5.4,
    plasticDecay: 0.26, // 松手后慢悠悠极其柔和地自流平回软
    maxPlastic: 0.54,
  },
};

export class DoubingSoftBody {
  constructor(rootGroup) {
    this.root = rootGroup;
    this.parts = [];
    this.bodyPart = null;
    this.boundingBox = new THREE.Box3();
    this.height = 1.77;
    this.centerY = 0.88;
    this.radius = 0.62;

    // 物理模式与用户微调
    this.mode = 'plush';
    this.params = { ...FEEL_PRESETS.plush };
    this.userScale = {
      brush: 1.0,
      softness: 1.0,
      bounciness: 1.0,
    };

    // 全局动态自由度（弹性部分）
    this.gSquash = 0;      this.gSquashVel = 0;
    this.gTiltX = 0;       this.gTiltXVel = 0;
    this.gTiltZ = 0;       this.gTiltZVel = 0;
    this.gTwist = 0;       this.gTwistVel = 0;
    this.gHop = 0;         this.gHopVel = 0;

    // 脆皮版全局塑性残留（压扁大饼后依然保持扁胖橡皮泥形态！）
    this.gPlasticSquash = 0;
    this.gPlasticTiltX = 0;
    this.gPlasticTiltZ = 0;
    this.gPlasticTwist = 0;

    // 揉圆重塑动画状态
    this.remolding = false;

    // 蘸蜡动画偏移（由 WaxSystem 控制豆兵下沉入锅/提起）
    this.dipOffsetY = 0;
    this.dipTiltZ = 0;
    this.dipSquash = 0;

    // 倒立空翻状态（0 = 正常站立，1 = 倒立顶帽）
    this.upsideDown = false;
    this.flipProgress = 0;
    this.flipTarget = 0;

    // 蜡壳物理状态（0 层 = 无蜡裸泥；1~5 层 = 递进脆壳）
    this.waxLayers = 0;
    this.waxCallbacks = null; // { onStrain, onCrack, onCrackle, onIntegrityChange }
    this.holdChainStage = 0;

    // 持续交互状态
    this.activeGrab = null;
    this.holdSquish = false;
    this.holdSquishAmount = 0;

    // 空闲状态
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

    const tempV = new THREE.Vector3();
    const minPt = new THREE.Vector3(Infinity, Infinity, Infinity);
    const maxPt = new THREE.Vector3(-Infinity, -Infinity, -Infinity);

    for (const mesh of meshes) {
      const toRoot = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
      mesh.geometry = mesh.geometry.clone();
      mesh.geometry.applyMatrix4(toRoot);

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

      const lowerName = (mesh.name || '').toLowerCase();
      let partType = 'body';
      let extraWobble = 1.0;
      if (lowerName.includes('hand') || lowerName.includes('arm')) {
        partType = 'hand';
        extraWobble = 1.38;
      } else if (lowerName.includes('foot') || lowerName.includes('feet') || lowerName.includes('shoe')) {
        partType = 'foot';
        extraWobble = 0.82;
      } else if (lowerName.includes('tag') || lowerName.includes('strap') || lowerName.includes('loop')) {
        partType = 'tag';
        extraWobble = 1.65;
      }

      posAttr.setUsage(THREE.DynamicDrawUsage);

      const part = {
        mesh,
        name: mesh.name,
        partType,
        extraWobble,
        count,
        restPos,
        disp: new Float32Array(count * 3),
        vel: new Float32Array(count * 3),
        plasticDisp: new Float32Array(count * 3), // 塑性留痕位移
        waxIntact: new Float32Array(count),       // 局部蜡壳完整度 [0..1]
        posAttr,
        needsNormalUpdate: partType !== 'tag',
      };
      this.parts.push(part);
    }

    // 智能锁定真正的主体网格 bodyPart（优先匹配名称含 body，否则取顶点最多的非附属网格），
    // 并把其余小配件标记为 accessory，兼容任意单部件/多部件 RIIZE 角色模型！
    const bodyCandidates = this.parts.filter((p) => p.partType === 'body');
    if (bodyCandidates.length > 0) {
      let mainBody = bodyCandidates.find((p) => (p.name || '').toLowerCase().includes('body'));
      if (!mainBody) {
        mainBody = bodyCandidates.reduce((best, cur) => (cur.count > best.count ? cur : best), bodyCandidates[0]);
      }
      this.bodyPart = mainBody;
      for (const p of bodyCandidates) {
        if (p !== mainBody) {
          p.partType = 'accessory';
          p.extraWobble = 1.16;
        }
      }
    } else if (this.parts.length > 0) {
      this.bodyPart = this.parts.reduce((best, cur) => (cur.count > best.count ? cur : best), this.parts[0]);
    }

    // 精确将模型底部对齐到 Y = 0，确保倒立与站立均稳贴桌面不悬空不穿模
    const yOffset = Number.isFinite(minPt.y) ? -minPt.y : 0;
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

    this.height = Number.isFinite(maxPt.y - minPt.y) ? Math.max(0.25, maxPt.y - minPt.y) : 1.77;
    this.centerY = this.height * 0.5;
    const widthX = Number.isFinite(maxPt.x - minPt.x) ? (maxPt.x - minPt.x) : 1.2;
    const depthZ = Number.isFinite(maxPt.z - minPt.z) ? (maxPt.z - minPt.z) : 1.0;
    this.radius = Math.max(0.35, Math.max(widthX, depthZ) * 0.5);
    this.boundingBox.set(
      new THREE.Vector3(minPt.x, 0, minPt.z),
      new THREE.Vector3(maxPt.x, this.height, maxPt.z)
    );
  }

  /** 释放引用，配合角色热切换清理内存 */
  dispose() {
    this.activeGrab = null;
    this.waxCallbacks = null;
    this.parts = [];
    this.bodyPart = null;
    this.root = null;
  }

  setWaxCallbacks(callbacks) {
    this.waxCallbacks = callbacks;
  }

  setMode(modeKey) {
    if (!FEEL_PRESETS[modeKey]) return;
    const prevCategory = this.params.category;
    this.mode = modeKey;
    this.params = { ...FEEL_PRESETS[modeKey] };

    // 从脆皮版切回 Q 弹版时，把塑性凹陷丝滑释放复原
    if (prevCategory === 'crispy' && this.params.category === 'bouncy') {
      this.remold();
    }

    if (!this.params.isPutty) {
      this.gSquashVel -= 2.0;
    } else {
      // 脆皮模式下如果正在倒立，自动翻回正向方便蘸蜡和塑形
      if (this.upsideDown) {
        this.toggleUpsideDown();
      }
    }
    this.energy = 1.0;
  }

  setUserParam(key, value) {
    this.userScale[key] = value;
  }

  /** 设置当前蜡层数（0~5）；repair=true 时说明刚蘸完热蜡，修复全表面壳体完整度 */
  setWaxLayers(layers, repair = false) {
    this.waxLayers = Math.max(0, Math.min(5, Math.round(layers)));
    if (this.waxLayers === 0) {
      for (const part of this.parts) {
        part.waxIntact.fill(0);
      }
    } else if (repair) {
      for (const part of this.parts) {
        part.waxIntact.fill(1.0);
      }
    }
    this._emitIntegrity();
    this.energy = 1.0;
  }

  /** 获取当前主体蜡壳平均完整度 [0..1] */
  getAverageWaxIntegrity() {
    if (this.waxLayers <= 0 || !this.bodyPart) return 0;
    const arr = this.bodyPart.waxIntact;
    let sum = 0;
    // 步长 4 采样即可精确到 0.2%，极省 CPU
    let samples = 0;
    for (let i = 0; i < arr.length; i += 4) {
      sum += arr[i];
      samples++;
    }
    return samples > 0 ? sum / samples : 0;
  }

  _emitIntegrity() {
    if (this.waxCallbacks && this.waxCallbacks.onIntegrityChange) {
      this.waxCallbacks.onIntegrityChange(this.getAverageWaxIntegrity());
    }
  }

  /** 采样局部点周围的平均蜡壳完整度 */
  sampleLocalWaxIntegrity(localPt, radius = 0.26) {
    if (this.waxLayers <= 0 || !this.bodyPart) return 0;
    const rp = this.bodyPart.restPos;
    const intact = this.bodyPart.waxIntact;
    const count = this.bodyPart.count;
    const r2Max = radius * radius;
    const cx = localPt.x, cy = localPt.y, cz = localPt.z;
    let wSum = 0;
    let valSum = 0;
    for (let i = 0; i < count; i += 2) {
      const i3 = i * 3;
      const dx = rp[i3] - cx;
      const dy = rp[i3 + 1] - cy;
      const dz = rp[i3 + 2] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < r2Max) {
        const w = 1.0 - d2 / r2Max;
        wSum += w;
        valSum += intact[i] * w;
      }
    }
    if (wSum > 1e-4) return valSum / wSum;
    // 若点在手脚边缘，就近找一个最近主体顶点
    let bestD2 = Infinity;
    let bestVal = 0;
    for (let i = 0; i < count; i += 6) {
      const i3 = i * 3;
      const dx = rp[i3] - cx;
      const dy = rp[i3 + 1] - cy;
      const dz = rp[i3 + 2] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestVal = intact[i];
      }
    }
    return bestVal;
  }

  /** 降低局部球形范围内的蜡壳完整度，返回本次实际碎掉的增量 */
  damageWaxRegion(localPt, radius, dropAmount, floorVal = 0.0) {
    if (this.waxLayers <= 0) return 0;
    const r2Max = radius * radius;
    const cx = localPt.x, cy = localPt.y, cz = localPt.z;
    let totalDropped = 0;
    let affected = 0;

    for (const part of this.parts) {
      const rp = part.restPos;
      const intact = part.waxIntact;
      const count = part.count;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const dx = rp[i3] - cx;
        const dy = rp[i3 + 1] - cy;
        const dz = rp[i3 + 2] - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r2Max) continue;
        const falloff = Math.pow(1.0 - Math.sqrt(d2) / radius, 1.15);
        const oldV = intact[i];
        const nextV = Math.max(floorVal, oldV - dropAmount * falloff);
        if (nextV < oldV) {
          totalDropped += (oldV - nextV);
          intact[i] = nextV;
          affected++;
        }
      }
    }
    if (affected > 0) {
      this._emitIntegrity();
    }
    return affected > 0 ? totalDropped / affected : 0;
  }

  /** 揉圆重塑：把捏扁、留满指印的橡皮泥/假水豆兵丝滑揉回圆滚滚原样 */
  remold() {
    this.remolding = true;
    this.holdSquish = false;
    this.holdSquishAmount = 0;
    this.energy = 1.0;
  }

  /** 由 WaxSystem 在蘸蜡动画期间驱动豆兵的升降与轻晃 */
  setDipMotion(offsetY = 0, tiltZ = 0, squash = 0) {
    this.dipOffsetY = offsetY;
    this.dipTiltZ = tiltZ;
    this.dipSquash = squash;
    this.energy = 1.0;
  }

  /** 将世界坐标点转换到豆兵当前的根局部空间 */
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

  /** 将局部坐标转换回世界坐标 */
  localToWorldPoint(localPt, target = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return target.copy(localPt).applyMatrix4(this.root.matrixWorld);
  }

  /**
   * 开始按住/戳/抓拉豆兵的某个表面点
   * 返回 { shellLocked, localIntegrity } 供主控制器决定播放哪种初始音效
   */
  beginGrab(worldPoint, worldNormal, hitUV = null, partName = 'Doubing_Body') {
    this.remolding = false;
    const localPt = this.worldToLocalPoint(worldPoint);
    const localNorm = this.worldToLocalVector(worldNormal).normalize();

    const topThreshold = this.upsideDown ? this.height * 0.28 : this.height * 0.72;
    const isTopPress = this.upsideDown
      ? (localPt.y < topThreshold)
      : (localPt.y > topThreshold);

    const radius = this.params.brushRadius * this.userScale.brush;
    const localIntegrity = (this.params.category === 'crispy' && this.waxLayers > 0)
      ? this.sampleLocalWaxIntegrity(localPt, 0.28)
      : 0;

    // 脆皮版且点在完整蜡壳上 -> 进入“先硬脆顶手 → 跨越阈值咔嚓击穿”状态！
    // 1层薄糖衣几乎一碰即碎(0.06)，5层厚壳需要明显按顶一下才爆裂(0.32)
    const shellLocked = this.params.category === 'crispy' && this.waxLayers > 0 && localIntegrity > 0.34;
    const breakThreshold = 0.045 + (this.waxLayers - 1) * 0.068;

    this.activeGrab = {
      anchor: localPt.clone(),
      normal: localNorm.clone(),
      worldPoint: worldPoint.clone(),
      worldNormal: worldNormal.clone(),
      uv: hitUV ? hitUV.clone() : null,
      partName,
      dragLocal: new THREE.Vector3(0, 0, 0),
      prevDragLocal: new THREE.Vector3(0, 0, 0),
      dragVel: new THREE.Vector3(0, 0, 0),
      holdTime: 0,
      isTopPress,
      radius,
      // 脆皮破壳专用字段
      shellLocked,
      crackStress: 0,
      breakThreshold,
      crackleAccum: 0,
      sweepAccum: 0,
      lastCrackLocal: localPt.clone(),
    };

    const soft = this.params.softness * this.userScale.softness;
    if (shellLocked) {
      // 未破壳前：只有一点点硬挺微凹 + 预裂咯吱声，等待击穿那一瞬！
      this.applyImpulse(localPt, localNorm.clone().multiplyScalar(-0.45 * soft), radius * 0.72);
      if (this.waxCallbacks && this.waxCallbacks.onStrain) {
        this.waxCallbacks.onStrain(this.waxLayers, worldPoint);
      }
    } else {
      // 已破壳或裸泥或 Q 弹版：直接跟手压入！
      const impMul = this.params.isPutty ? -1.35 : -1.8;
      this.applyImpulse(localPt, localNorm.clone().multiplyScalar(impMul * soft), radius * 0.95);
      if (!this.params.isPutty) {
        this.gTiltZVel += -localPt.x * 2.2 * soft;
        this.gTiltXVel += localPt.z * 2.2 * soft;
        if (isTopPress) this.gSquashVel += 2.6 * soft;
      } else {
        this.gTiltZVel += -localPt.x * 0.7 * soft;
        this.gTiltXVel += localPt.z * 0.7 * soft;
        // 如果点击的是“已破壳但还有大片碎蜡残片”的区域，按下就会触发一次清脆的二次压碎！
        if (this.waxLayers > 0 && localIntegrity > 0.06) {
          this.damageWaxRegion(localPt, radius * 0.75, 0.24, 0.0);
          if (this.waxCallbacks && this.waxCallbacks.onCrackle) {
            this.waxCallbacks.onCrackle({
              localCenter: localPt.clone(),
              worldPoint: worldPoint.clone(),
              worldNormal: worldNormal.clone(),
              uv: hitUV ? hitUV.clone() : null,
              layers: this.waxLayers,
              speed: 0.9,
              remainingRatio: localIntegrity,
            });
          }
        }
      }
    }
    this.energy = 1.0;
    return { shellLocked, localIntegrity };
  }

  /**
   * 触发当前抓握点（或指定点）的一次爆裂破壳！
   */
  _triggerBreakAt(localPt, worldPt, worldNorm, uv, partName, isChain = false) {
    const lv = this.waxLayers;
    if (lv <= 0) return;

    // 破壳影响半径随蜡层厚度微微变大（厚壳一裂就是一大片冰裂网！）
    const crackRadius = (0.34 + lv * 0.048) * this.userScale.brush;
    // 第一次破壳把中心降到 0.22（保留碎蜡残片供后续继续揉出咔滋声！）
    this.damageWaxRegion(localPt, crackRadius, 0.82, 0.16);

    // 灵魂反差手感：破壳瞬间向内“咔嚓一塌”陷入软泥里！
    const localNorm = this.worldToLocalVector(worldNorm).normalize();
    const collapsePower = 1.85 + lv * 0.34;
    this.applyImpulse(localPt, localNorm.clone().multiplyScalar(-collapsePower), crackRadius * 0.88);
    // 顺手把一点凹陷直接刻进橡皮泥塑性层，让破壳坑立刻清晰可见！
    this._imprintPlastic(localPt, localNorm.clone().multiplyScalar(-0.085 - lv * 0.012), crackRadius * 0.78);

    if (this.waxCallbacks && this.waxCallbacks.onCrack) {
      this.waxCallbacks.onCrack({
        localCenter: localPt.clone(),
        worldPoint: worldPt.clone(),
        worldNormal: worldNorm.clone(),
        uv: uv ? uv.clone() : null,
        partName,
        radius: crackRadius,
        layers: lv,
        intensity: Math.min(1.25, 0.72 + lv * 0.11),
        isChain,
      });
    }
  }

  /** 往塑性层直接压入一点永久指印/破壳凹痕 */
  _imprintPlastic(localCenter, offsetVec, radius) {
    if (!this.params.isPutty) return;
    const inv2Sig2 = 1.0 / (2.0 * radius * radius);
    const maxD2 = radius * radius * 6.0;
    const cx = localCenter.x, cy = localCenter.y, cz = localCenter.z;
    const ox = offsetVec.x, oy = offsetVec.y, oz = offsetVec.z;
    const maxP = this.params.maxPlastic;

    for (const part of this.parts) {
      const rp = part.restPos;
      const pDisp = part.plasticDisp;
      const count = part.count;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const dx = rp[i3] - cx;
        const dy = rp[i3 + 1] - cy;
        const dz = rp[i3 + 2] - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > maxD2) continue;
        const w = Math.exp(-d2 * inv2Sig2);
        let px = pDisp[i3] + ox * w;
        let py = pDisp[i3 + 1] + oy * w;
        let pz = pDisp[i3 + 2] + oz * w;
        const mag = Math.hypot(px, py, pz);
        if (mag > maxP) {
          const s = maxP / mag;
          px *= s; py *= s; pz *= s;
        }
        pDisp[i3] = px; pDisp[i3 + 1] = py; pDisp[i3 + 2] = pz;
      }
    }
  }

  /**
   * 拖动更新：支持拉扯、压扁，以及脆皮模式下“一边拖一边把旁边未碎蜡壳碾爆”！
   * extraHit 可选：{ point, normal, uv, partName }（手指滑过的新表面点）
   */
  updateGrab(worldDragDelta, dt, extraHit = null) {
    if (!this.activeGrab) return;
    const g = this.activeGrab;
    const localDelta = this.worldToLocalVector(worldDragDelta);

    g.prevDragLocal.copy(g.dragLocal);
    g.dragLocal.copy(localDelta);

    const safeDt = Math.max(0.008, dt);
    g.dragVel.subVectors(g.dragLocal, g.prevDragLocal).divideScalar(safeDt);
    const stepDist = g.dragLocal.distanceTo(g.prevDragLocal);

    // 脆皮版破壳应力累积 & 划过连环碾碎
    if (this.params.category === 'crispy' && this.waxLayers > 0) {
      if (g.shellLocked) {
        g.crackStress += stepDist * 1.45;
        if (g.crackStress >= g.breakThreshold) {
          g.shellLocked = false;
          this._triggerBreakAt(g.anchor, g.worldPoint, g.worldNormal, g.uv, g.partName, false);
        }
      } else {
        // 已破壳后继续揉搓：
        // 1) 如果手指滑到了旁边完好的蜡壳区域 -> 连环咔嚓爆裂！
        g.sweepAccum += stepDist;
        if (extraHit && g.sweepAccum > 0.14) {
          const hoverLocal = this.worldToLocalPoint(extraHit.point);
          const distFromLast = hoverLocal.distanceTo(g.lastCrackLocal);
          if (distFromLast > 0.24) {
            const hoverIntact = this.sampleLocalWaxIntegrity(hoverLocal, 0.22);
            if (hoverIntact > 0.44) {
              g.sweepAccum = 0;
              g.lastCrackLocal.copy(hoverLocal);
              this._triggerBreakAt(hoverLocal, extraHit.point, extraHit.normal, extraHit.uv, extraHit.partName, true);
            }
          }
        }

        // 2) 在已碎区域反复揉捏 -> 细密次生碎渣咔滋咔嚓声！
        g.crackleAccum += stepDist;
        if (g.crackleAccum > 0.085) {
          g.crackleAccum = 0;
          const probeLocal = extraHit ? this.worldToLocalPoint(extraHit.point) : g.anchor;
          const rem = this.sampleLocalWaxIntegrity(probeLocal, 0.34);
          if (rem > 0.04) {
            this.damageWaxRegion(probeLocal, 0.34, 0.12, 0.0);
            if (this.waxCallbacks && this.waxCallbacks.onCrackle) {
              this.waxCallbacks.onCrackle({
                localCenter: probeLocal.clone(),
                worldPoint: extraHit ? extraHit.point.clone() : g.worldPoint.clone(),
                worldNormal: extraHit ? extraHit.normal.clone() : g.worldNormal.clone(),
                uv: extraHit && extraHit.uv ? extraHit.uv.clone() : g.uv,
                layers: this.waxLayers,
                speed: Math.min(1.6, g.dragVel.length() * 0.45),
                remainingRatio: rem,
              });
            }
          }
        }
      }
    }

    // 整体果冻 / 泥团拖拽耦合
    const soft = this.params.softness * this.userScale.softness;
    const shellStiffMul = g.shellLocked ? 0.32 : 1.0;
    const downAmount = this.upsideDown ? g.dragLocal.y : -g.dragLocal.y;

    if (this.params.isPutty) {
      // 橡皮泥 / 假水：拖动下压直接带一点塑性压扁，绝不弹飞
      if (downAmount > 0.03) {
        const targetSq = Math.min(0.42, downAmount * 0.42 * soft * shellStiffMul);
        this.gPlasticSquash += (Math.max(this.gPlasticSquash, targetSq) - this.gPlasticSquash) * Math.min(1, safeDt * 6.0);
      } else if (downAmount < -0.06) {
        const targetSt = Math.max(-0.22, downAmount * 0.24 * soft * shellStiffMul);
        this.gPlasticSquash += (targetSt - this.gPlasticSquash) * Math.min(1, safeDt * 4.5);
      }
      const tiltTargetZ = -Math.tanh(g.dragLocal.x * 0.52) * 0.28 * soft * shellStiffMul;
      const tiltTargetX = Math.tanh(g.dragLocal.z * 0.52) * 0.28 * soft * shellStiffMul;
      this.gPlasticTiltZ += (tiltTargetZ - this.gPlasticTiltZ) * Math.min(1, safeDt * 4.5);
      this.gPlasticTiltX += (tiltTargetX - this.gPlasticTiltX) * Math.min(1, safeDt * 4.5);
    } else {
      if (downAmount > 0.02) {
        const targetSquash = Math.min(0.46, downAmount * 0.55 * soft);
        this.gSquash += (targetSquash - this.gSquash) * Math.min(1, safeDt * 12);
      } else if (downAmount < -0.05) {
        const targetStretch = Math.max(-0.26, downAmount * 0.30 * soft);
        this.gSquash += (targetStretch - this.gSquash) * Math.min(1, safeDt * 10);
      }

      const tiltTargetZ = -Math.tanh(g.dragLocal.x * 0.65) * 0.36 * soft;
      const tiltTargetX = Math.tanh(g.dragLocal.z * 0.65) * 0.36 * soft;
      this.gTiltZ += (tiltTargetZ - this.gTiltZ) * Math.min(1, safeDt * 10);
      this.gTiltX += (tiltTargetX - this.gTiltX) * Math.min(1, safeDt * 10);
      this.gTwist += (Math.tanh((g.anchor.z * g.dragLocal.x - g.anchor.x * g.dragLocal.z) * 0.8) * 0.32 - this.gTwist)
        * Math.min(1, safeDt * 8);
    }

    this.energy = 1.0;
  }

  /**
   * 松手释放
   */
  endGrab() {
    if (!this.activeGrab) return 0;
    const g = this.activeGrab;
    const dragMag = g.dragLocal.length();
    const velMag = g.dragVel.length();

    if (!this.params.isPutty) {
      // Q弹版：释放储存弹性能，Duang 弹回！
      const bounceMult = this.mode === 'slow' ? 0.15 : (0.65 + 0.55 * this.userScale.bounciness);
      const flingX = Math.max(-7, Math.min(7, g.dragVel.x * 0.45));
      const flingY = Math.max(-7, Math.min(7, g.dragVel.y * 0.45));
      const flingZ = Math.max(-7, Math.min(7, g.dragVel.z * 0.45));

      this.gTiltZVel += -flingX * 0.55 * bounceMult;
      this.gTiltXVel += flingZ * 0.55 * bounceMult;
      this.gSquashVel += (-this.gSquash * 6.5 - flingY * 0.4) * bounceMult;

      if (this.gSquash > 0.16 && this.mode !== 'slow') {
        this.gHopVel = Math.min(3.8, this.gSquash * 7.2 * this.userScale.bounciness);
      }
    } else {
      // 脆皮泥/假水：松手几乎稳稳定在原地，没有任何 Q 弹蹦跳！
      // 如果只是在硬蜡壳上轻轻点了一下就松开且接近阈值，1~2层薄壳也可脆裂一下提升爽感
      if (g.shellLocked && this.waxLayers <= 2 && g.holdTime > 0.03) {
        this._triggerBreakAt(g.anchor, g.worldPoint, g.worldNormal, g.uv, g.partName, false);
      }
    }

    const intensity = Math.min(1.0, 0.32 + dragMag * 0.85 + Math.min(0.4, velMag * 0.06) + g.holdTime * 0.35);
    this.activeGrab = null;
    this.energy = 1.0;
    return intensity;
  }

  /** 底部大招按钮：Q弹版按住压扁松手弹飞；脆皮版按住连环爆壳压成扁泥饼！ */
  setHoldSquish(active) {
    if (this.holdSquish && !active) {
      if (!this.params.isPutty && this.mode !== 'slow') {
        this.gSquashVel = -8.5 * this.userScale.bounciness;
        this.gHopVel = Math.min(4.2, this.holdSquishAmount * 7.0 * this.userScale.bounciness);
        this.gTiltZVel += (Math.random() - 0.5) * 4.5;
      }
    }
    if (active) {
      this.remolding = false;
      this.holdChainStage = 0;
    }
    this.holdSquish = active;
    this.energy = 1.0;
  }

  /** 在“按住压爆”时自动寻找豆兵表面尚未破碎的位置连环爆壳 */
  _triggerChainCrackForSquish() {
    if (this.waxLayers <= 0 || !this.bodyPart) return;
    const geom = this.bodyPart.mesh.geometry;
    const rp = this.bodyPart.restPos;
    const posArr = this.bodyPart.posAttr.array;
    const normAttr = geom.attributes.normal;
    const uvAttr = geom.attributes.uv;
    const intact = this.bodyPart.waxIntact;
    const count = this.bodyPart.count;

    // 优先找正面/上方还能裂的顶点，让裂纹最直观地炸在玩家眼前！
    let bestIdx = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < count; i += 7) {
      if (intact[i] < 0.36) continue;
      const i3 = i * 3;
      const score = intact[i] * 1.4 + (rp[i3 + 2] > -0.1 ? 0.65 : 0.0) + Math.random() * 0.9;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return;

    const i3 = bestIdx * 3;
    const localPt = new THREE.Vector3(rp[i3], rp[i3 + 1], rp[i3 + 2]);
    const deformedLocal = new THREE.Vector3(posArr[i3], posArr[i3 + 1], posArr[i3 + 2]);
    const worldPt = this.localToWorldPoint(deformedLocal);
    const localN = normAttr
      ? new THREE.Vector3(normAttr.getX(bestIdx), normAttr.getY(bestIdx), normAttr.getZ(bestIdx)).normalize()
      : new THREE.Vector3(localPt.x, 0.3, localPt.z).normalize();
    const worldN = localN.clone().applyQuaternion(this.root.quaternion).normalize();
    const uv = uvAttr ? new THREE.Vector2(uvAttr.getX(bestIdx), uvAttr.getY(bestIdx)) : null;

    this._triggerBreakAt(localPt, worldPt, worldN, uv, this.bodyPart.name, true);
  }

  /** 拍一拍（Q弹版，自动按角色宽高适配受力点） */
  triggerPat() {
    const soft = this.params.softness * this.userScale.softness;
    const side = (Math.random() - 0.5) * 2;
    const patX = side * Math.min(0.36, this.radius * 0.45);
    const patZ = Math.min(0.55, this.radius * 0.72);
    const pt = new THREE.Vector3(patX, this.height * (0.48 + Math.random() * 0.30), patZ);
    const dir = new THREE.Vector3(-side * 0.8, -1.6, -2.4).multiplyScalar(soft);
    this.applyImpulse(pt, dir, Math.max(0.45, this.radius * 0.88));

    this.gSquashVel += 5.2 * soft;
    this.gTiltZVel += -side * 5.8 * soft;
    this.gTiltXVel += -3.8 * soft;
    this.gTwistVel += side * 4.5 * soft;
    if (this.mode !== 'slow') {
      this.gHopVel = Math.max(this.gHopVel, 2.4 * this.userScale.bounciness);
    }
    this.energy = 1.0;
  }

  /** 切换倒立模式 */
  toggleUpsideDown() {
    this.upsideDown = !this.upsideDown;
    this.flipTarget = this.upsideDown ? 1 : 0;
    this.gHopVel = 4.2;
    this.gSquashVel = -3.5;
    this.energy = 1.0;
    return this.upsideDown;
  }

  /** 对局部区域施加瞬时冲量 */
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

  /** 每帧主物理步进 */
  update(rawDt) {
    const dt = Math.min(0.033, Math.max(0.001, rawDt));
    this.idleTime += dt;

    // 1. 倒立空翻过渡
    if (Math.abs(this.flipProgress - this.flipTarget) > 0.0005) {
      this.flipProgress += (this.flipTarget - this.flipProgress) * Math.min(1, dt * 8.5);
      if (Math.abs(this.flipProgress - this.flipTarget) < 0.002) {
        this.flipProgress = this.flipTarget;
        this.gSquashVel += 4.2;
      }
      const angle = this.flipProgress * Math.PI;
      this.root.rotation.z = angle + this.dipTiltZ;
      const sinA = Math.sin(angle);
      const cosA = Math.cos(angle);
      // 翻滚中段按模型身高与宽度动态抬高弧线，无论高个豆兵还是宽圆龙石，空翻与倒立接地均不穿模不悬空！
      const arcLift = Math.max(0.22, this.radius * 0.36, this.height * 0.14);
      this.root.position.y = this.centerY * (1 - cosA) + Math.abs(sinA) * arcLift + this.dipOffsetY;
      this.energy = 1.0;
    } else {
      this.root.rotation.z = this.flipTarget * Math.PI + this.dipTiltZ;
      this.root.position.y = (this.flipTarget === 1 ? this.height : 0) + this.dipOffsetY;
    }

    // 2. 揉圆重塑动画：把所有塑性形变在 ~0.55 秒内揉回圆滚滚原状
    if (this.remolding) {
      const relax = Math.exp(-dt * 8.8);
      let remMax = 0;
      this.gPlasticSquash *= relax;
      this.gPlasticTiltX *= relax;
      this.gPlasticTiltZ *= relax;
      this.gPlasticTwist *= relax;
      remMax = Math.max(
        Math.abs(this.gPlasticSquash),
        Math.abs(this.gPlasticTiltX),
        Math.abs(this.gPlasticTiltZ)
      );
      for (const part of this.parts) {
        const pd = part.plasticDisp;
        for (let i = 0; i < pd.length; i++) {
          pd[i] *= relax;
          const a = Math.abs(pd[i]);
          if (a > remMax) remMax = a;
        }
      }
      if (remMax < 0.0012) {
        this.gPlasticSquash = 0;
        this.gPlasticTiltX = 0;
        this.gPlasticTiltZ = 0;
        this.gPlasticTwist = 0;
        for (const part of this.parts) part.plasticDisp.fill(0);
        this.remolding = false;
      }
      this.energy = 1.0;
    } else if (this.params.isPutty && this.params.plasticDecay > 0 && !this.activeGrab && !this.holdSquish) {
      // 假水内芯专属：极柔和缓慢自流平，绝不弹跳
      const decay = Math.exp(-dt * this.params.plasticDecay);
      this.gPlasticSquash *= decay;
      this.gPlasticTiltX *= decay;
      this.gPlasticTiltZ *= decay;
      this.gPlasticTwist *= decay;
      for (const part of this.parts) {
        const pd = part.plasticDisp;
        for (let i = 0; i < pd.length; i++) {
          pd[i] *= decay;
        }
      }
    }

    // 3. 按住“压扁 / 全力压爆”大招
    if (this.holdSquish) {
      this.holdSquishAmount = Math.min(1.0, this.holdSquishAmount + dt * (this.params.isPutty ? 2.1 : 2.8));
      const targetS = 0.50 * Math.min(1.15, this.params.softness * this.userScale.softness);

      if (this.params.isPutty) {
        // 脆皮版：压扁写入塑性大饼，并且每隔阶段连环爆裂蜡壳！
        this.gPlasticSquash += (targetS * this.holdSquishAmount - this.gPlasticSquash) * Math.min(1, dt * 8.5);
        if (this.waxLayers > 0) {
          const chainThresholds = [0.12, 0.27, 0.43, 0.60, 0.78, 0.93];
          while (
            this.holdChainStage < chainThresholds.length &&
            this.holdSquishAmount >= chainThresholds[this.holdChainStage]
          ) {
            this.holdChainStage++;
            this._triggerChainCrackForSquish();
          }
        }
      } else {
        this.gSquash += (targetS * this.holdSquishAmount - this.gSquash) * Math.min(1, dt * 11);
      }
      this.energy = 1.0;
    } else {
      this.holdSquishAmount = Math.max(0, this.holdSquishAmount - dt * 5.0);
    }

    // 4. 物理参数计算
    const bounceCtrl = this.params.isPutty ? 1.0 : this.userScale.bounciness;
    const omega = this.params.omega * (0.72 + 0.35 * bounceCtrl);
    const zeta = Math.max(0.09, this.params.zeta / (0.65 + 0.42 * bounceCtrl));
    const k = omega * omega;
    const c = 2.0 * zeta * omega;

    const gOmega = this.params.globalOmega * (0.72 + 0.35 * bounceCtrl);
    const gZeta = Math.max(0.10, this.params.globalZeta / (0.65 + 0.42 * bounceCtrl));
    const gk = gOmega * gOmega;
    const gc = 2.0 * gZeta * gOmega;

    // 5. 更新全局弹簧-阻尼自由度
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

      if (this.gHop > 0 || this.gHopVel > 0) {
        this.gHopVel -= 22.0 * sdt;
        this.gHop += this.gHopVel * sdt;
        if (this.gHop <= 0) {
          if (this.gHopVel < -0.6 && !this.params.isPutty) {
            this.gSquashVel += Math.min(5.5, -this.gHopVel * 1.15);
          }
          this.gHop = 0;
          this.gHopVel = 0;
        }
      }
    }

    this.gSquash = Math.max(-0.32, Math.min(0.56, this.gSquash));
    this.gTiltX = Math.max(-0.48, Math.min(0.48, this.gTiltX));
    this.gTiltZ = Math.max(-0.48, Math.min(0.48, this.gTiltZ));
    this.gTwist = Math.max(-0.55, Math.min(0.55, this.gTwist));
    this.gPlasticSquash = Math.max(-0.26, Math.min(0.52, this.gPlasticSquash));
    this.gPlasticTiltX = Math.max(-0.38, Math.min(0.38, this.gPlasticTiltX));
    this.gPlasticTiltZ = Math.max(-0.38, Math.min(0.38, this.gPlasticTiltZ));

    this.root.position.y += this.gHop;

    // 6. 准备当前交互的局部位移场
    let hasGrab = false;
    let ax = 0, ay = 0, az = 0;
    let nx = 0, ny = 0, nz = 0;
    let gx = 0, gy = 0, gz = 0;
    let pokeDepth = 0;
    let inv2Sig2 = 1;
    let maxD2 = 1;
    let bulgeRatio = this.params.bulgeRatio;
    const soft = this.params.softness * this.userScale.softness;
    let shellLocked = false;

    if (this.activeGrab) {
      hasGrab = true;
      const g = this.activeGrab;
      g.holdTime += dt;

      // 持续长按也能跨过破壳阈值！不用拖，光是用手指顶住蜡壳 0.1~0.4 秒就会“咔嚓”压破！
      if (g.shellLocked && this.params.category === 'crispy' && this.waxLayers > 0) {
        g.crackStress += dt * 0.92;
        if (g.crackStress >= g.breakThreshold) {
          g.shellLocked = false;
          this._triggerBreakAt(g.anchor, g.worldPoint, g.worldNormal, g.uv, g.partName, false);
        }
      }
      shellLocked = g.shellLocked;

      ax = g.anchor.x; ay = g.anchor.y; az = g.anchor.z;
      nx = g.normal.x; ny = g.normal.y; nz = g.normal.z;

      const pressRamp = 1.0 - Math.exp(-g.holdTime * (this.params.isPutty ? 7.2 : 8.5));
      const baseDepth = this.params.isPutty ? 0.24 : 0.21;
      // 还没破壳时被硬蜡壳顶住，只凹进去 26%；破壳瞬间立刻解锁深陷！
      const lockMul = shellLocked ? 0.26 : 1.0;
      pokeDepth = baseDepth * soft * pressRamp * lockMul;

      const dragLen = g.dragLocal.length();
      const maxStretch = (this.mode === 'slime' ? 0.72 : 0.62) * soft * (shellLocked ? 0.30 : 1.0);
      const stretchScale = dragLen > 1e-5 ? (maxStretch * Math.tanh(dragLen / maxStretch)) / dragLen : 0;
      gx = g.dragLocal.x * stretchScale;
      gy = g.dragLocal.y * stretchScale;
      gz = g.dragLocal.z * stretchScale;

      const rad = this.params.brushRadius * this.userScale.brush;
      inv2Sig2 = 1.0 / (2.0 * rad * rad);
      maxD2 = rad * rad * 8.0;
    }

    // 7. 活体微呼吸（挂蜡或纯泥状态极其静谧沉稳，Q弹版有微呼吸）
    const breathAmp = this.params.isPutty ? 0.0012 : 0.0045;
    const breath = Math.sin(this.idleTime * 2.3) * breathAmp;
    const totalSquash = Math.max(-0.32, Math.min(0.56, this.gSquash + this.gPlasticSquash + this.dipSquash - breath));
    const totalTiltX = this.gTiltX + this.gPlasticTiltX;
    const totalTiltZ = this.gTiltZ + this.gPlasticTiltZ;
    const totalTwist = this.gTwist + this.gPlasticTwist;

    const scaleY = Math.max(0.42, 1.0 - totalSquash);
    const radialBulge = Math.min(1.52, 1.0 / Math.sqrt(scaleY));

    // 8. 逐顶点求解（弹性弹簧 + 脆皮塑性层 + 全局体积守恒合成）
    let maxMotion = Math.abs(this.gSquash) + Math.abs(this.gSquashVel)
      + Math.abs(this.gTiltX) + Math.abs(this.gTiltZ)
      + Math.abs(this.gHop)
      + (this.remolding ? 1.0 : 0.0)
      + Math.abs(this.dipSquash)
      + (this.params.plasticDecay > 0 ? 0.02 : 0);

    const invH = 1.0 / this.height;
    const pullGain = this.params.isPutty ? 32.0 : 26.0;
    const isPutty = this.params.isPutty;
    const plasticRate = this.params.plasticRate;
    const maxPlastic = this.params.maxPlastic;
    const plasticBlend = isPutty && !shellLocked ? Math.min(0.45, dt * plasticRate) : 0;

    for (const part of this.parts) {
      const rp = part.restPos;
      const disp = part.disp;
      const pDisp = part.plasticDisp;
      const vel = part.vel;
      const out = part.posAttr.array;
      const count = part.count;
      const wob = isPutty ? 1.0 : part.extraWobble;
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
        let px = pDisp[i3];
        let py = pDisp[i3 + 1];
        let pz = pDisp[i3 + 2];

        let tx = 0, ty = 0, tz = 0;
        let wGrab = 0;
        if (hasGrab) {
          const ox = rx - ax;
          const oy = ry - ay;
          const oz = rz - az;
          const d2 = ox * ox + oy * oy + oz * oz;
          if (d2 < maxD2) {
            const r2 = d2 * inv2Sig2;
            const wCore = Math.exp(-r2);
            const wRing = Math.max(0.0, (r2 - 0.55) * Math.exp(-r2 * 0.72)) * bulgeRatio;

            tx = (-nx * pokeDepth * wCore + nx * pokeDepth * wRing) + gx * wCore;
            ty = (-ny * pokeDepth * wCore + ny * pokeDepth * wRing) + gy * wCore;
            tz = (-nz * pokeDepth * wCore + nz * pokeDepth * wRing) + gz * wCore;
            wGrab = wCore;

            // 橡皮泥 / 假水核心：破壳后直接将按压与揉搓塑造成永久/超慢回软的凹痕与拉伸！
            if (plasticBlend > 0 && wCore > 0.015) {
              const targetPx = px + (tx - px) * plasticBlend * Math.min(1.0, wCore * 1.45);
              const targetPy = py + (ty - py) * plasticBlend * Math.min(1.0, wCore * 1.45);
              const targetPz = pz + (tz - pz) * plasticBlend * Math.min(1.0, wCore * 1.45);
              const pMag = Math.hypot(targetPx, targetPy, targetPz);
              if (pMag > maxPlastic) {
                const sc = maxPlastic / pMag;
                px = targetPx * sc; py = targetPy * sc; pz = targetPz * sc;
              } else {
                px = targetPx; py = targetPy; pz = targetPz;
              }
              pDisp[i3] = px; pDisp[i3 + 1] = py; pDisp[i3 + 2] = pz;
            }
          }
        }

        // 弹性分量求解（脆皮版里仅承载按压瞬间未塑性化的微柔缓冲，绝不震荡）
        const effTx = isPutty ? (tx - px) : tx;
        const effTy = isPutty ? (ty - py) : ty;
        const effTz = isPutty ? (tz - pz) : tz;

        for (let s = 0; s < subSteps; s++) {
          let fx = -pk * dx - pc * vx;
          let fy = -pk * dy - pc * vy;
          let fz = -pk * dz - pc * vz;

          if (wGrab > 0.002) {
            const kg = pullGain * (1.0 + wGrab * 2.2) * pk * 0.065;
            fx += (effTx - dx) * kg;
            fy += (effTy - dy) * kg;
            fz += (effTz - dz) * kg;
          }

          vx += fx * sdt;
          vy += fy * sdt;
          vz += fz * sdt;
          dx += vx * sdt;
          dy += vy * sdt;
          dz += vz * sdt;
        }

        const dMag2 = dx * dx + dy * dy + dz * dz;
        if (dMag2 > 0.64) {
          const invD = 0.80 / Math.sqrt(dMag2);
          dx *= invD; dy *= invD; dz *= invD;
        }

        disp[i3] = dx; disp[i3 + 1] = dy; disp[i3 + 2] = dz;
        vel[i3] = vx;  vel[i3 + 1] = vy;  vel[i3 + 2] = vz;

        const lm = Math.abs(dx) + Math.abs(dy) + Math.abs(dz) + Math.abs(vx) + Math.abs(vy) + Math.abs(vz);
        if (lm > maxMotion) maxMotion = lm;

        // 合成最终位置：基础点 + 弹性位移 + 塑性位移 + 全局体积守恒与倾斜
        const totDx = dx + px;
        const totDy = dy + py;
        const totDz = dz + pz;

        const hNorm = this.upsideDown
          ? Math.max(0.0, Math.min(1.0, (this.height - ry) * invH))
          : Math.max(0.0, Math.min(1.0, ry * invH));

        const bellyCurve = Math.sin(Math.pow(hNorm, 0.82) * Math.PI);
        const localRadial = 1.0 + (radialBulge - 1.0) * (0.28 + 0.92 * bellyCurve);

        let fxPos = (rx + totDx) * localRadial;
        let fzPos = (rz + totDz) * localRadial;

        let fyPos;
        if (this.upsideDown) {
          fyPos = this.height - (this.height - (ry + totDy)) * scaleY;
        } else {
          fyPos = (ry + totDy) * scaleY;
        }

        const bendW = Math.pow(hNorm, 1.45) * (0.85 + 0.15 * wob);
        fxPos += -totalTiltZ * bendW * 0.72;
        fzPos += totalTiltX * bendW * 0.72;

        if (Math.abs(totalTwist * hNorm) > 0.0005) {
          const tw = totalTwist * hNorm;
          const ct = Math.cos(tw), st = Math.sin(tw);
          const nxP = fxPos * ct - fzPos * st;
          const nzP = fxPos * st + fzPos * ct;
          fxPos = nxP;
          fzPos = nzP;
        }

        // 贴地防穿模约束（蘸蜡下沉进锅时关闭地面裁剪以免底部被截平）
        if (this.dipOffsetY >= -0.02) {
          if (!this.upsideDown && fyPos < 0.0) {
            const excess = -fyPos;
            fyPos = 0.0;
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
        }

        out[i3] = fxPos;
        out[i3 + 1] = fyPos;
        out[i3 + 2] = fzPos;
      }

      part.posAttr.needsUpdate = true;
      if (part.needsNormalUpdate && (maxMotion > 0.0025 || hasGrab || this.holdSquish || this.remolding)) {
        part.mesh.geometry.computeVertexNormals();
      }
    }

    this.energy = maxMotion;
  }
}
