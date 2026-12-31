import * as THREE from 'three';
import { WAX_COLORS, LAYER_LABELS, getWaxColorDef } from './wax.js';

/**
 * 豆兵「脆皮版」全方位 3D 捏合与真·大板块碎壳物理引擎（V3）
 *
 * 核心物理与视觉特性：
 * 1. 【全方位 3D 任意角度捏合（不再局限于单一 Z 轴）】：
 *    - 单指/鼠标：按点击点真实 3D 表面法线往内深压 + 按任意 3D 拖动推挤方向揉捏挤肉；
 *    - 手机双指直接夹豆兵：实时解算两指连线的任意 3D 空间捏合轴（水平/竖直/斜向/任意角度），
 *      沿捏合轴双向挤压并在垂直于捏合轴的 2D 平面按体积守恒鼓胀，按真实受力带撕裂大片蜡壳！
 *    - 「双手压爆」按钮：适配当前任意旋转视角，双手沿正面深度+轻微左右合拢压爆。
 * 2. 【厚实体积护栏 + 真实粘弹性柔和慢回弹（绝不压成薄纸片！）】：
 *    - 内核体积护栏（Anti-Pancake Core Guard）：保留 >=55% 饱满厚实体积，永远有沉甸甸泥团感；
 *    - 粘弹性双层位移（liveDisp 瞬时深压 + clayDisp 塑形留痕）：按下去深陷爽快，松手后
 *      以过阻尼（绝无 Q 弹乱抖）温柔回弹恢复部分厚实体积，保留清晰圆润指印与捏痕！
 * 3. 【声画形变 0 延迟同步 + 真·3D Voronoi 大板块曲面硬壳】：
 *    - 任何形变写入自动触发 _meshDirty，破壳瞬间同步注入力学塌陷，彻底杜绝“蜡碎模型不动”；
 *    - 42 块光滑曲面一级大板块（98 块二级中块），破壳瞬间解锁厚实断口侧壁、顺受力方向翻翘、
 *      松动后整片弯曲硬蜡重力往下掉落在桌面上真实堆积。
 */

export const CRISPY_CORES = {
  clay: {
    label: '橡皮泥',
    softness: 1.0,
    plasticShare: 0.56,      // 按压形变写入持久泥痕的比例（保留明显厚实捏痕）
    elasticReturnRate: 5.2,  // 松手后瞬时深压层以柔和过阻尼慢回弹，恢复饱满体积（绝不弹跳！）
    plasticRelaxTarget: 0.62,// 塑性留痕保留 62% 厚实捏痕，绝不无限累加压成薄纸片
    plasticRelaxRate: 0.45,  // 松手后仅极柔和地略微吐回饱满感
    maxPlasticDisp: 0.30,    // 单点塑性上限（留深坑但不穿模）
    maxLiveDisp: 0.24,       // 按住时额外的瞬时深陷幅度
    minCoreRatio: 0.56,      // 实体最小厚度底线（绝不压穿成纸片！）
    roughness: 0.86,
    clearcoat: 0.0,
    sheen: 0.06,
  },
  slime: {
    label: '假水',
    softness: 1.22,
    plasticShare: 0.42,
    elasticReturnRate: 3.4,  // 假水更慢悠悠柔润回鼓
    plasticRelaxTarget: 0.32,
    plasticRelaxRate: 0.85,  // 假水松手后温柔自流平回软更多，保持水润丰满
    maxPlasticDisp: 0.34,
    maxLiveDisp: 0.28,
    minCoreRatio: 0.54,
    roughness: 0.34,
    clearcoat: 0.62,
    sheen: 0.03,
  },
};

// ============================================================================
// 工具：精确 3D 半空间裁剪与光滑曲面 + 锐利断口侧壁几何构建
// ============================================================================
function clipPolygonByPlane(poly, planePoint, planeNormal) {
  if (poly.length < 3) return [];
  const out = [];
  const n = poly.length;
  const dists = new Array(n);
  for (let i = 0; i < n; i++) {
    const v = poly[i];
    dists[i] =
      (v.p.x - planePoint.x) * planeNormal.x +
      (v.p.y - planePoint.y) * planeNormal.y +
      (v.p.z - planePoint.z) * planeNormal.z;
  }

  for (let i = 0; i < n; i++) {
    const cur = poly[i];
    const nxt = poly[(i + 1) % n];
    const dc = dists[i];
    const dn = dists[(i + 1) % n];
    const cIn = dc <= 1e-6;
    const nIn = dn <= 1e-6;

    if (cIn && nIn) {
      out.push(nxt);
    } else if (cIn && !nIn) {
      const t = dc / (dc - dn);
      out.push({
        p: new THREE.Vector3().lerpVectors(cur.p, nxt.p, t),
        n: new THREE.Vector3().lerpVectors(cur.n, nxt.n, t).normalize(),
      });
    } else if (!cIn && nIn) {
      const t = dc / (dc - dn);
      out.push({
        p: new THREE.Vector3().lerpVectors(cur.p, nxt.p, t),
        n: new THREE.Vector3().lerpVectors(cur.n, nxt.n, t).normalize(),
      });
      out.push(nxt);
    }
  }
  return out;
}

function buildThickCurvedPlateGeometry(triList, anchorPos, baseThickness) {
  const verts = [];
  const vertMap = new Map();
  const faces = [];

  const getVertIdx = (v) => {
    const qx = Math.round(v.p.x * 2000);
    const qy = Math.round(v.p.y * 2000);
    const qz = Math.round(v.p.z * 2000);
    const key = `${qx},${qy},${qz}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = verts.length;
      verts.push({
        localP: v.p.clone().sub(anchorPos),
        n: v.n.clone().normalize(),
      });
      vertMap.set(key, idx);
    }
    return idx;
  };

  for (const tri of triList) {
    const i0 = getVertIdx(tri[0]);
    const i1 = getVertIdx(tri[1]);
    const i2 = getVertIdx(tri[2]);
    if (i0 === i1 || i1 === i2 || i2 === i0) continue;
    faces.push([i0, i1, i2]);
  }
  if (faces.length === 0) return null;

  const edgeCount = new Map();
  const addEdge = (a, b) => {
    const k = a < b ? `${a}_${b}` : `${b}_${a}`;
    edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
  };
  for (const [a, b, c] of faces) {
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
  }
  const boundaryEdges = [];
  for (const [a, b, c] of faces) {
    const check = (u, v) => {
      const k = u < v ? `${u}_${v}` : `${v}_${u}`;
      if (edgeCount.get(k) === 1) boundaryEdges.push([u, v]);
    };
    check(a, b);
    check(b, c);
    check(c, a);
  }

  const positions = [];
  const normals = [];
  const baseLocalArr = [];
  const normalDirArr = [];
  const isOuterArr = [];
  const colorAttr = [];

  const pushVertex = (vObj, isOuter, isSideWall, customNormal) => {
    const offset = isOuter ? (0.004 + baseThickness) : 0.003;
    positions.push(
      vObj.localP.x + vObj.n.x * offset,
      vObj.localP.y + vObj.n.y * offset,
      vObj.localP.z + vObj.n.z * offset
    );
    normals.push(customNormal.x, customNormal.y, customNormal.z);
    baseLocalArr.push(vObj.localP.x, vObj.localP.y, vObj.localP.z);
    normalDirArr.push(vObj.n.x, vObj.n.y, vObj.n.z);
    isOuterArr.push(isOuter ? 1 : 0);
    const c = isSideWall ? 1.0 : 0.96;
    colorAttr.push(c, c, c);
  };

  for (const [a, b, c] of faces) {
    pushVertex(verts[a], true, false, verts[a].n);
    pushVertex(verts[b], true, false, verts[b].n);
    pushVertex(verts[c], true, false, verts[c].n);
  }
  const outerVertexCount = faces.length * 3;

  const negN = new THREE.Vector3();
  for (const [a, b, c] of faces) {
    pushVertex(verts[a], false, true, negN.copy(verts[a].n).negate());
    pushVertex(verts[c], false, true, negN.copy(verts[c].n).negate());
    pushVertex(verts[b], false, true, negN.copy(verts[b].n).negate());
  }

  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const sideN = new THREE.Vector3();
  for (const [u, v] of boundaryEdges) {
    const vu = verts[u];
    const vv = verts[v];
    e1.subVectors(vv.localP, vu.localP);
    e2.copy(vu.n);
    sideN.crossVectors(e1, e2);
    if (sideN.lengthSq() < 1e-10) sideN.copy(vu.n);
    else sideN.normalize();

    pushVertex(vu, true, true, sideN);
    pushVertex(vu, false, true, sideN);
    pushVertex(vv, false, true, sideN);

    pushVertex(vu, true, true, sideN);
    pushVertex(vv, false, true, sideN);
    pushVertex(vv, true, true, sideN);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colorAttr, 3));
  geo.userData = {
    baseLocal: new Float32Array(baseLocalArr),
    normalDir: new Float32Array(normalDirArr),
    isOuter: new Uint8Array(isOuterArr),
    outerVertexCount,
  };
  geo.setDrawRange(0, outerVertexCount);
  return geo;
}

function updatePlateGeometryThickness(geo, thickness) {
  const ud = geo.userData;
  if (!ud || !ud.baseLocal) return;
  const posAttr = geo.attributes.position;
  const arr = posAttr.array;
  const base = ud.baseLocal;
  const nrm = ud.normalDir;
  const outer = ud.isOuter;
  const count = outer.length;
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const off = outer[i] ? (0.004 + thickness) : 0.003;
    arr[i3] = base[i3] + nrm[i3] * off;
    arr[i3 + 1] = base[i3 + 1] + nrm[i3 + 1] * off;
    arr[i3 + 2] = base[i3 + 2] + nrm[i3 + 2] * off;
  }
  posAttr.needsUpdate = true;
}

// ============================================================================
// 3D 温热融化蜡锅
// ============================================================================
class DippingPot3D {
  constructor(scene, scaleXZ = 1.0, scaleY = 1.0) {
    this.scene = scene;
    this.baseScaleXZ = scaleXZ;
    this.baseScaleY = scaleY;
    this.group = new THREE.Group();
    this.group.name = 'Crispy_Dipping_Pot';
    this.group.visible = false;
    scene.add(this.group);

    this.visibility = 0;
    this.rippleTime = 99;
    this.waveClock = 0;

    const profile = [
      new THREE.Vector2(0.0, 0.02),
      new THREE.Vector2(0.72, 0.02),
      new THREE.Vector2(0.86, 0.11),
      new THREE.Vector2(0.92, 0.36),
      new THREE.Vector2(0.91, 0.64),
      new THREE.Vector2(0.95, 0.70),
      new THREE.Vector2(0.89, 0.72),
      new THREE.Vector2(0.84, 0.67),
      new THREE.Vector2(0.82, 0.12),
      new THREE.Vector2(0.0, 0.08),
    ];
    const potGeo = new THREE.LatheGeometry(profile, 48);
    const potMat = new THREE.MeshPhysicalMaterial({
      color: 0xf7eee3,
      roughness: 0.34,
      metalness: 0.0,
      clearcoat: 0.65,
      clearcoatRoughness: 0.25,
    });
    const potMesh = new THREE.Mesh(potGeo, potMat);
    potMesh.castShadow = true;
    potMesh.receiveShadow = true;
    this.group.add(potMesh);

    const rimMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.895, 0.022, 14, 48),
      new THREE.MeshStandardMaterial({ color: 0xdcb47a, roughness: 0.28, metalness: 0.72 })
    );
    rimMesh.rotation.x = Math.PI / 2;
    rimMesh.position.y = 0.705;
    this.group.add(rimMesh);

    const earGeo = new THREE.TorusGeometry(0.115, 0.030, 12, 24, Math.PI);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, potMat);
      ear.position.set(side * 0.92, 0.50, 0);
      ear.rotation.z = side * -Math.PI * 0.5;
      ear.castShadow = true;
      this.group.add(ear);
    }

    const ringGeo = new THREE.PlaneGeometry(1.67, 1.67, 28, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const lPos = ringGeo.attributes.position;
    this.liquidRestX = new Float32Array(lPos.count);
    this.liquidRestZ = new Float32Array(lPos.count);
    for (let i = 0; i < lPos.count; i++) {
      let x = lPos.getX(i);
      let z = lPos.getZ(i);
      const r = Math.hypot(x, z);
      if (r > 0.835) {
        const s = 0.835 / r;
        x *= s; z *= s;
        lPos.setX(i, x); lPos.setZ(i, z);
      }
      this.liquidRestX[i] = x;
      this.liquidRestZ[i] = z;
    }
    ringGeo.computeVertexNormals();
    this.liquidGeo = ringGeo;

    this.liquidMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(WAX_COLORS[0].tint),
      emissive: new THREE.Color(WAX_COLORS[0].tint),
      emissiveIntensity: 0.14,
      roughness: 0.12,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    });
    this.liquidMesh = new THREE.Mesh(this.liquidGeo, this.liquidMat);
    this.liquidMesh.position.y = 0.58;
    this.liquidMesh.receiveShadow = true;
    this.group.add(this.liquidMesh);

    this.drops = [];
    const dropGeo = new THREE.SphereGeometry(0.036, 12, 12);
    this.dropMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(WAX_COLORS[0].tint),
      roughness: 0.10,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.92,
    });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(dropGeo, this.dropMat);
      m.visible = false;
      this.group.add(m);
      this.drops.push({ mesh: m, active: false, x: 0, y: 0, z: 0, vy: 0 });
    }
  }

  setColor(colorDef) {
    this.liquidMat.color.setHex(colorDef.tint);
    this.liquidMat.emissive.setHex(colorDef.tint);
    this.dropMat.color.setHex(colorDef.tint);
  }

  triggerRipple() {
    this.rippleTime = 0;
  }

  spawnDrips(startY = 0.76) {
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      const ang = (i / this.drops.length) * Math.PI * 2 + Math.random() * 0.5;
      const rad = 0.16 + Math.random() * 0.30;
      d.active = true;
      d.x = Math.cos(ang) * rad;
      d.z = Math.sin(ang) * rad;
      d.y = startY + Math.random() * 0.22;
      d.vy = -0.35 - Math.random() * 0.5;
      d.mesh.position.set(d.x, d.y, d.z);
      d.mesh.scale.set(0.85, 1.35, 0.85);
      d.mesh.visible = true;
    }
  }

  /** 锅口在世界空间的 Y 高度（已适配角色体型缩放） */
  getRimWorldY() {
    return 0.70 * this.baseScaleY;
  }

  /** 锅内融化蜡液面在世界空间的 Y 高度 */
  getLiquidWorldY() {
    return 0.58 * this.baseScaleY;
  }

  /** 锅底内壁在世界空间的 Y 高度 */
  getInnerBottomWorldY() {
    return 0.08 * this.baseScaleY;
  }

  hideImmediately() {
    this.visibility = 0;
    if (this.group) this.group.visible = false;
  }

  /** 彻底销毁蜡锅全部几何体与材质并移出场景，杜绝内存泄漏 */
  dispose() {
    if (!this.group) return;
    const geometries = new Set();
    const materials = new Set();
    this.group.traverse((obj) => {
      if (obj.isMesh) {
        if (obj.geometry) geometries.add(obj.geometry);
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) if (m) materials.add(m);
        } else if (obj.material) {
          materials.add(obj.material);
        }
      }
    });
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    if (this.group.parent) {
      this.group.parent.remove(this.group);
    }
    this.drops = [];
    this.liquidGeo = null;
    this.liquidMat = null;
    this.liquidMesh = null;
    this.dropMat = null;
    this.group = null;
    this.scene = null;
  }

  update(dt, targetVisible) {
    if (!this.group) return;
    const speed = targetVisible ? 7.5 : 10.5;
    this.visibility += ((targetVisible ? 1 : 0) - this.visibility) * Math.min(1, dt * speed);
    if (this.visibility < 0.015 && !targetVisible) {
      this.visibility = 0;
      this.group.visible = false;
      return;
    }
    this.group.visible = true;

    const e = 1 - Math.pow(1 - this.visibility, 3);
    const sc = 0.05 + 0.95 * e;
    this.group.scale.set(sc * this.baseScaleXZ, sc * this.baseScaleY, sc * this.baseScaleXZ);
    this.group.position.y = 0;

    this.waveClock += dt;
    this.rippleTime += dt;
    const pos = this.liquidGeo.attributes.position;
    const rippleEnv = Math.exp(-this.rippleTime * 2.4);
    for (let i = 0; i < pos.count; i++) {
      const x = this.liquidRestX[i];
      const z = this.liquidRestZ[i];
      const r = Math.hypot(x, z);
      const edgeFade = Math.max(0, 1.0 - Math.pow(r / 0.835, 2.5));
      const gentle = Math.sin(this.waveClock * 2.8 + x * 4.5 + z * 3.8) * 0.008;
      const ripple = rippleEnv > 0.01
        ? Math.sin(r * 16.0 - this.rippleTime * 11.5) * 0.036 * rippleEnv
        : 0;
      pos.setY(i, (gentle + ripple) * edgeFade);
    }
    pos.needsUpdate = true;
    this.liquidGeo.computeVertexNormals();

    for (const d of this.drops) {
      if (!d.active) continue;
      d.vy -= 5.8 * dt;
      d.y += d.vy * dt;
      if (d.y <= 0.56) {
        d.active = false;
        d.mesh.visible = false;
        this.rippleTime = Math.min(this.rippleTime, 0.22);
      } else {
        d.mesh.position.set(d.x, d.y, d.z);
      }
    }
  }
}

// ============================================================================
// 脆皮版全方位 3D 捏合与真·3D 大板块碎壳主引擎（V3）
// ============================================================================
export class CrispyDoubingEngine {
  constructor(scene, renderer, rootGroup, partsRef, soundEngine, callbacks = {}) {
    this.scene = scene;
    this.renderer = renderer;
    this.root = rootGroup;
    this.parts = partsRef;
    this.bodyPart = this.parts.find((p) => p.partType === 'body') || this.parts[0];
    this.sound = soundEngine;
    this.callbacks = callbacks;

    this.enabled = false;
    this.coreType = 'clay';
    this.colorDef = WAX_COLORS[0];
    this.waxLayers = 0;
    this.currentThickness = 0.018;

    this.userScale = { brush: 1.0, softness: 1.0 };
    this.disposed = false;

    // 精确计算主体与全模型的真实 3D 包围盒、中心点与特征半径（100% 自适应不同高矮胖瘦的角色！）
    this.bodyBox = new THREE.Box3();
    this.fullBox = new THREE.Box3();
    const tmpV = new THREE.Vector3();
    for (const part of this.parts) {
      const rp = part.restPos;
      for (let i = 0; i < part.count; i++) {
        tmpV.set(rp[i * 3], rp[i * 3 + 1], rp[i * 3 + 2]);
        this.fullBox.expandByPoint(tmpV);
        if (part === this.bodyPart) {
          this.bodyBox.expandByPoint(tmpV);
        }
      }
    }
    if (this.bodyBox.isEmpty()) {
      this.bodyBox.set(new THREE.Vector3(-0.6, 0, -0.5), new THREE.Vector3(0.6, 1.5, 0.5));
      this.fullBox.copy(this.bodyBox);
    }

    this.bodySize = this.bodyBox.getSize(new THREE.Vector3());
    this.bodyCenter = this.bodyBox.getCenter(new THREE.Vector3());
    this.height = Math.max(0.4, this.fullBox.max.y - this.fullBox.min.y);
    this.center = this.bodyCenter.clone();
    this.bodyRadiusXZ = Math.max(0.32, Math.max(this.bodySize.x, this.bodySize.z) * 0.5);
    this.charRadius = Math.max(0.38, Math.hypot(this.bodySize.x, this.bodySize.y, this.bodySize.z) * 0.30);
    // 豆兵特征半径约 0.72，以此作为 1.0 基准对所有笔刷与受力半径自动按角色比例微调
    this.scaleFactor = THREE.MathUtils.clamp(this.charRadius / 0.72, 0.72, 1.35);

    // 粘弹性双层位移场：
    // - clayDisp : 持久泥感留痕（受厚实体积护栏与温柔上限约束，绝不变扁薄纸片！）
    // - liveDisp : 手指按压/夹捏期间的瞬时弹性深陷（松手后过阻尼温柔回鼓，零 Q 弹乱抖！）
    this.clayParts = this.parts.map((part) => {
      const rp = part.restPos;
      const restRadius = new Float32Array(part.count);
      for (let i = 0; i < part.count; i++) {
        const dx = rp[i * 3] - this.bodyCenter.x;
        const dy = rp[i * 3 + 1] - this.bodyCenter.y;
        const dz = rp[i * 3 + 2] - this.bodyCenter.z;
        restRadius[i] = Math.hypot(dx, dy, dz);
      }
      return {
        part,
        restRadius,
        clayDisp: new Float32Array(part.count * 3),
        liveDisp: new Float32Array(part.count * 3),
      };
    });

    // 实例级脏标记：任何事件回调（pointerdown/move/up/pinch/remold）改了形变立刻在当帧生效！
    this._meshDirty = false;
    this.remolding = false;

    // 全方位 3D 交互状态
    this.activePress = null;      // 单指/鼠标：任意表面法线戳压 + 任意 3D 拖拽推挤
    this.pinchState = null;       // 手机双指：实时解算任意角度 3D 捏合轴（横/竖/斜向！）
    this.holdSqueeze = false;     // 底部「双手压爆」大招
    this.holdSqueezeAxis = new THREE.Vector3(0, 0, -1);
    this.holdSqueezeRight = new THREE.Vector3(1, 0, 0);
    this.squeezeTimer = 0;

    // 蘸蜡动画状态与自适应蜡锅尺寸（高个豆兵与矮圆龙石进锅都比例美观不穿壁！）
    const fullSize = this.fullBox.getSize(new THREE.Vector3());
    const fullRadiusXZ = Math.max(fullSize.x, fullSize.z) * 0.5;
    const potScaleXZ = THREE.MathUtils.clamp((fullRadiusXZ + 0.16) / 0.82, 0.96, 1.45);
    const potScaleY = THREE.MathUtils.clamp(this.height / 1.77, 0.82, 1.15);

    this.dipOffsetY = 0;
    this.dipTiltZ = 0;
    this.solidifyFlash = 0;
    this.dipState = null;
    this.pot = new DippingPot3D(scene, potScaleXZ, potScaleY);

    // 根据蜡锅与角色包围盒自适应计算蘸蜡升降高度
    this.dipLiftY = this.pot.getRimWorldY() + Math.max(0.05, this.bodySize.y * 0.035);
    this.dipSubmergeY = Math.max(
      this.pot.getInnerBottomWorldY() + 0.015,
      this.pot.getLiquidWorldY() - this.bodySize.y * 0.28
    );
    this.dipRaiseY = this.pot.getRimWorldY() + 0.03;

    // 真·3D 刚性曲面大板块碎壳系统
    this.platesGroup = new THREE.Group();
    this.platesGroup.name = 'Crispy_3D_Wax_Plates';
    this.scene.add(this.platesGroup);

    this.primaryGroups = [];
    this.subPlates = [];
    this.smoothIntactShells = [];
    this.waxMaterial = null;
    this.brokenPrimaryCount = 0;
    this.fallenPlateCount = 0;

    this._initVoronoiWaxPlates();
  }

  // ==========================================================================
  // 一、初始化：精确 Voronoi 切分 ~42 块光滑曲面一级大板块（含 ~98 块二级中块）
  // ==========================================================================
  _initVoronoiWaxPlates() {
    this.waxMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(this.colorDef.tint),
      vertexColors: true,
      roughness: 0.24,
      metalness: 0.0,
      clearcoat: 0.92,
      clearcoatRoughness: 0.14,
      reflectivity: 0.90,
      emissive: new THREE.Color(this.colorDef.tint),
      emissiveIntensity: 0.0,
      transparent: true,
      opacity: 0.72,
      depthWrite: true,
      side: THREE.FrontSide,
    });

    const bodyMesh = this.bodyPart.mesh;
    const geom = bodyMesh.geometry;
    const rp = this.bodyPart.restPos;
    const normAttr = geom.attributes.normal;
    const idxAttr = geom.index;
    const vCount = this.bodyPart.count;

    const restNormals = new Float32Array(vCount * 3);
    for (let i = 0; i < vCount; i++) {
      restNormals[i * 3] = normAttr.getX(i);
      restNormals[i * 3 + 1] = normAttr.getY(i);
      restNormals[i * 3 + 2] = normAttr.getZ(i);
    }

    const PRIMARY_COUNT = 42;
    const primarySeeds = [];
    let seedRng = 20261231;
    const rand = () => {
      seedRng = (seedRng * 1664525 + 1013904223) >>> 0;
      return seedRng / 4294967296;
    };

    const sampleVerts = [];
    const sampleStride = Math.max(1, Math.floor(vCount / 1800));
    for (let i = 0; i < vCount; i += sampleStride) {
      sampleVerts.push(new THREE.Vector3(rp[i * 3], rp[i * 3 + 1], rp[i * 3 + 2]));
    }
    const minDist2 = new Float32Array(sampleVerts.length).fill(Infinity);
    let pickIdx = Math.floor(rand() * sampleVerts.length);
    for (let k = 0; k < PRIMARY_COUNT; k++) {
      const sp = sampleVerts[pickIdx].clone();
      primarySeeds.push(sp);
      let farIdx = 0;
      let farD2 = -1;
      for (let j = 0; j < sampleVerts.length; j++) {
        const d2 = sampleVerts[j].distanceToSquared(sp);
        if (d2 < minDist2[j]) minDist2[j] = d2;
        const score = minDist2[j] * (0.86 + rand() * 0.28);
        if (score > farD2) {
          farD2 = score;
          farIdx = j;
        }
      }
      pickIdx = farIdx;
    }

    const subSeeds = [];
    for (let pid = 0; pid < PRIMARY_COUNT; pid++) {
      const pPos = primarySeeds[pid];
      const owned = [];
      for (let j = 0; j < sampleVerts.length; j++) {
        let bestP = 0, bestD = Infinity;
        for (let q = 0; q < PRIMARY_COUNT; q++) {
          const d = sampleVerts[j].distanceToSquared(primarySeeds[q]);
          if (d < bestD) { bestD = d; bestP = q; }
        }
        if (bestP === pid) owned.push(sampleVerts[j]);
      }

      const subNum = (pid % 3 === 0) ? 3 : 2;
      if (owned.length < subNum * 3) {
        subSeeds.push({ pos: pPos.clone(), primaryId: pid });
      } else {
        const picked = [owned[Math.floor(rand() * owned.length)].clone()];
        while (picked.length < subNum) {
          let bestV = owned[0];
          let bestMinD = -1;
          for (const ov of owned) {
            let md = Infinity;
            for (const pv of picked) md = Math.min(md, ov.distanceToSquared(pv));
            if (md > bestMinD) { bestMinD = md; bestV = ov; }
          }
          picked.push(bestV.clone());
        }
        for (const sp of picked) {
          subSeeds.push({ pos: sp, primaryId: pid });
        }
      }
    }

    const totalSubs = subSeeds.length;
    const primaryNeighbors = primarySeeds.map((s, idx) =>
      primarySeeds
        .map((o, j) => ({ j, d2: s.distanceToSquared(o) }))
        .filter((x) => x.j !== idx)
        .sort((a, b) => a.d2 - b.d2)
        .slice(0, 9)
        .map((x) => x.j)
    );
    const subNeighborsByPrimary = Array.from({ length: PRIMARY_COUNT }, () => []);
    subSeeds.forEach((ss, sid) => subNeighborsByPrimary[ss.primaryId].push(sid));

    const subTriangles = Array.from({ length: totalSubs }, () => []);
    const triCount = idxAttr ? idxAttr.count / 3 : vCount / 3;
    const midPt = new THREE.Vector3();
    const planePt = new THREE.Vector3();
    const planeN = new THREE.Vector3();

    const getV = (vi) => ({
      p: new THREE.Vector3(rp[vi * 3], rp[vi * 3 + 1], rp[vi * 3 + 2]),
      n: new THREE.Vector3(restNormals[vi * 3], restNormals[vi * 3 + 1], restNormals[vi * 3 + 2]).normalize(),
    });

    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
      const v0 = getV(i0), v1 = getV(i1), v2 = getV(i2);

      const candPrimarySet = new Set();
      midPt.copy(v0.p).add(v1.p).add(v2.p).multiplyScalar(1 / 3);
      for (const pt of [v0.p, v1.p, v2.p, midPt]) {
        let bestP = 0, bestD = Infinity;
        let secP = 0, secD = Infinity;
        for (let p = 0; p < PRIMARY_COUNT; p++) {
          const d = pt.distanceToSquared(primarySeeds[p]);
          if (d < bestD) {
            secD = bestD; secP = bestP;
            bestD = d; bestP = p;
          } else if (d < secD) {
            secD = d; secP = p;
          }
        }
        candPrimarySet.add(bestP);
        if (secD < bestD * 1.45) candPrimarySet.add(secP);
      }

      for (const pid of candPrimarySet) {
        let poly = [v0, v1, v2];
        const pSeed = primarySeeds[pid];
        for (const nb of primaryNeighbors[pid]) {
          const oSeed = primarySeeds[nb];
          planePt.addVectors(pSeed, oSeed).multiplyScalar(0.5);
          planeN.subVectors(oSeed, pSeed).normalize();
          poly = clipPolygonByPlane(poly, planePt, planeN);
          if (poly.length < 3) break;
        }
        if (poly.length < 3) continue;

        const siblingSubs = subNeighborsByPrimary[pid];
        if (siblingSubs.length === 1) {
          const sid = siblingSubs[0];
          for (let k = 1; k < poly.length - 1; k++) {
            subTriangles[sid].push([poly[0], poly[k], poly[k + 1]]);
          }
        } else {
          for (const sid of siblingSubs) {
            let subPoly = poly;
            const sSeed = subSeeds[sid].pos;
            for (const otherSid of siblingSubs) {
              if (otherSid === sid) continue;
              const oSeed = subSeeds[otherSid].pos;
              planePt.addVectors(sSeed, oSeed).multiplyScalar(0.5);
              planeN.subVectors(oSeed, sSeed).normalize();
              subPoly = clipPolygonByPlane(subPoly, planePt, planeN);
              if (subPoly.length < 3) break;
            }
            if (subPoly.length >= 3) {
              for (let k = 1; k < subPoly.length - 1; k++) {
                subTriangles[sid].push([subPoly[0], subPoly[k], subPoly[k + 1]]);
              }
            }
          }
        }
      }
    }

    const findAnchor = (targetPt) => {
      let bestIdx = 0;
      let bestD2 = Infinity;
      for (let i = 0; i < vCount; i++) {
        const dx = rp[i * 3] - targetPt.x;
        const dy = rp[i * 3 + 1] - targetPt.y;
        const dz = rp[i * 3 + 2] - targetPt.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
      }
      const p0 = new THREE.Vector3(rp[bestIdx * 3], rp[bestIdx * 3 + 1], rp[bestIdx * 3 + 2]);
      const n0 = new THREE.Vector3(restNormals[bestIdx * 3], restNormals[bestIdx * 3 + 1], restNormals[bestIdx * 3 + 2]).normalize();
      const upRef = Math.abs(n0.y) > 0.88 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const t1 = new THREE.Vector3().crossVectors(upRef, n0).normalize();
      const t2 = new THREE.Vector3().crossVectors(n0, t1).normalize();
      const restBasis = new THREE.Matrix4().makeBasis(t1, t2, n0);
      const restQuat = new THREE.Quaternion().setFromRotationMatrix(restBasis);
      const invRestQuat = restQuat.clone().invert();
      return { vertIdx: bestIdx, restPos: p0, restNormal: n0, restQuat, invRestQuat };
    };

    this.primaryGroups = [];
    for (let pid = 0; pid < PRIMARY_COUNT; pid++) {
      const anchor = findAnchor(primarySeeds[pid]);
      this.primaryGroups.push({
        id: pid,
        anchor,
        state: 'intact',
        peelLift: 0,
        peelTiltAxis: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
        peelAngle: 0,
        targetPeelAngle: 0,
        subIds: [],
        currWorldPos: anchor.restPos.clone(),
        currWorldQuat: new THREE.Quaternion(),
      });
    }

    this.subPlates = [];
    for (let sid = 0; sid < totalSubs; sid++) {
      const tris = subTriangles[sid];
      if (tris.length === 0) continue;

      const centroid = new THREE.Vector3();
      let cnt = 0;
      for (const tri of tris) {
        for (const v of tri) {
          centroid.add(v.p);
          cnt++;
        }
      }
      centroid.divideScalar(Math.max(1, cnt));
      const anchor = findAnchor(centroid);
      const geo = buildThickCurvedPlateGeometry(tris, anchor.restPos, this.currentThickness);
      if (!geo) continue;

      const mesh = new THREE.Mesh(geo, this.waxMaterial);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.platesGroup.add(mesh);

      const pid = subSeeds[sid].primaryId;
      const pGroup = this.primaryGroups[pid];
      const relPos = anchor.restPos.clone().sub(pGroup.anchor.restPos);

      const subObj = {
        id: this.subPlates.length,
        primaryId: pid,
        mesh,
        geo,
        anchor,
        relPosInPrimary: relPos,
        state: 'bound_primary',
        subPeelAxis: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
        subPeelAngle: 0,
        targetSubPeelAngle: 0,
        subLift: 0,
        pos: anchor.restPos.clone(),
        quat: new THREE.Quaternion(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        dropSoundPlayed: false,
        landedTime: 0,
      };
      this.subPlates.push(subObj);
      pGroup.subIds.push(subObj.id);
    }

    // 小手小脚及非主体的实体小配件完整贴身蜡壳外衣
    for (const part of this.parts) {
      if (part === this.bodyPart || part.partType === 'tag') continue;
      const geo = part.mesh.geometry.clone();
      const posAttr = geo.attributes.position;
      posAttr.setUsage(THREE.DynamicDrawUsage);
      const colors = new Float32Array(part.count * 3).fill(0.96);
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const m = new THREE.Mesh(geo, this.waxMaterial);
      m.visible = false;
      m.receiveShadow = true;
      this.root.add(m);
      this.smoothIntactShells.push({ part, mesh: m, posAttr });
    }
  }

  /**
   * 彻底释放脆皮引擎创建的全部 GPU / 场景资源（所有子板块几何体、共享蜡壳材质、
   * 小部件贴身蜡衣、3D 蘸蜡锅以及对象引用），确保多角色热切换零残影、零内存泄漏！
   */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.enabled = false;
    this.dipState = null;
    this.activePress = null;
    this.pinchState = null;
    this.holdSqueeze = false;
    this.remolding = false;

    if (this.pot) {
      this.pot.dispose();
      this.pot = null;
    }

    for (const sp of this.subPlates) {
      if (sp.mesh && sp.mesh.parent) {
        sp.mesh.parent.remove(sp.mesh);
      }
      if (sp.geo) {
        sp.geo.dispose();
      }
    }
    this.subPlates = [];
    this.primaryGroups = [];

    if (this.platesGroup) {
      if (this.platesGroup.parent) {
        this.platesGroup.parent.remove(this.platesGroup);
      }
      this.platesGroup = null;
    }

    for (const s of this.smoothIntactShells) {
      if (s.mesh) {
        if (s.mesh.parent) s.mesh.parent.remove(s.mesh);
        if (s.mesh.geometry) s.mesh.geometry.dispose();
      }
    }
    this.smoothIntactShells = [];

    if (this.waxMaterial) {
      this.waxMaterial.dispose();
      this.waxMaterial = null;
    }

    this.clayParts = [];
    this.parts = [];
    this.bodyPart = null;
    this.root = null;
    this.scene = null;
    this.renderer = null;
    this.callbacks = {};
  }

  // ==========================================================================
  // 二、模式开关、选色、蘸蜡、去蜡、重塑
  // ==========================================================================

  setEnabled(flag) {
    this.enabled = !!flag;
    if (!this.enabled) {
      this.dipState = null;
      this.holdSqueeze = false;
      this.activePress = null;
      this.pinchState = null;
      this.dipOffsetY = 0;
      this.dipTiltZ = 0;
      this.pot.hideImmediately();
      this.platesGroup.visible = false;
      for (const s of this.smoothIntactShells) s.mesh.visible = false;
      this._resetClayImmediate();
    } else {
      this.platesGroup.visible = this.waxLayers > 0;
      this._applyWaxVisualStyle();
      this._syncWaxVisibility();
      this._meshDirty = true;
      this._applyClayToMeshes(true);
      this._syncAllPlates(0.016);
    }
    this._notifyState();
  }

  setCoreType(coreKey) {
    if (!CRISPY_CORES[coreKey]) return;
    this.coreType = coreKey;
    this._notifyState();
  }

  setUserParam(key, val) {
    this.userScale[key] = val;
  }

  setWaxColor(colorKey) {
    this.colorDef = getWaxColorDef(colorKey);
    this.pot.setColor(this.colorDef);
    this._applyWaxVisualStyle();
    this._notifyState();
  }

  _applyWaxVisualStyle() {
    const lv = Math.max(1, this.waxLayers);
    const t = (lv - 1) / 4;
    const opacity = THREE.MathUtils.lerp(
      this.colorDef.baseOpacity + 0.08,
      Math.min(0.86, this.colorDef.maxOpacity + 0.06),
      t
    );
    this.waxMaterial.color.setHex(this.colorDef.tint);
    this.waxMaterial.opacity = opacity;
    this.waxMaterial.roughness = Math.max(0.10, this.colorDef.roughness);
    this.waxMaterial.clearcoat = this.colorDef.clearcoat;
    this.waxMaterial.emissive.setHex(this.colorDef.tint);
    this.waxMaterial.emissiveIntensity = Math.max(0, this.solidifyFlash) * 0.35;

    const targetThick = 0.013 + lv * 0.0062;
    if (Math.abs(targetThick - this.currentThickness) > 0.0005) {
      this.currentThickness = targetThick;
      for (const sp of this.subPlates) {
        updatePlateGeometryThickness(sp.geo, this.currentThickness);
      }
    }
  }

  _syncWaxVisibility() {
    const show = this.enabled && this.waxLayers > 0;
    this.platesGroup.visible = show;
    for (const sp of this.subPlates) {
      sp.mesh.visible = show;
    }
    const intactRatio = this.getIntegrity();
    for (const s of this.smoothIntactShells) {
      s.mesh.visible = show && intactRatio > 0.28;
    }
  }

  _repairAllPlates() {
    this.brokenPrimaryCount = 0;
    this.fallenPlateCount = 0;
    for (const pg of this.primaryGroups) {
      pg.state = 'intact';
      pg.peelLift = 0;
      pg.peelAngle = 0;
      pg.targetPeelAngle = 0;
    }
    for (const sp of this.subPlates) {
      sp.state = 'bound_primary';
      sp.subPeelAngle = 0;
      sp.targetSubPeelAngle = 0;
      sp.subLift = 0;
      sp.vel.set(0, 0, 0);
      sp.angVel.set(0, 0, 0);
      sp.dropSoundPlayed = false;
      sp.landedTime = 0;
      sp.geo.setDrawRange(0, sp.geo.userData.outerVertexCount);
    }
    this._applyWaxVisualStyle();
    this._syncWaxVisibility();
    this._syncAllPlates(0.016);
  }

  getIntegrity() {
    if (this.waxLayers <= 0 || this.primaryGroups.length === 0) return 0;
    let score = 0;
    for (const pg of this.primaryGroups) {
      if (pg.state === 'intact') {
        score += 1.0;
      } else if (pg.state === 'cracked') {
        score += 0.45;
      } else {
        let attached = 0;
        for (const sid of pg.subIds) {
          const st = this.subPlates[sid].state;
          if (st === 'attached_sub' || st === 'bound_primary') attached++;
        }
        score += 0.16 * (attached / Math.max(1, pg.subIds.length));
      }
    }
    return score / this.primaryGroups.length;
  }

  clearWax() {
    this.dipState = null;
    this.dipOffsetY = 0;
    this.dipTiltZ = 0;
    this.pot.hideImmediately();
    this.waxLayers = 0;
    this._repairAllPlates();
    this._notifyState();
  }

  isDipping() {
    return this.dipState !== null;
  }

  triggerDipLayer() {
    if (!this.enabled) return false;
    const integrity = this.getIntegrity();
    const canRepairFull = this.waxLayers >= 5 && integrity < 0.92;

    if (this.dipState) {
      const projected = this.waxLayers + (this.dipState.applied ? 0 : 1) + this.dipState.queued;
      if (projected < 5) {
        this.dipState.queued++;
        return true;
      }
      return false;
    }

    if (this.waxLayers >= 5 && !canRepairFull) return false;

    this.holdSqueeze = false;
    this.activePress = null;
    this.pinchState = null;
    if (integrity < 0.95) {
      this.remolding = true;
    }

    // 预先确保音频上下文初始化与脆裂缓冲区烘焙好，防止后续第一下破壳出现首次解码延迟！
    this.sound.ensureContext();
    this.dipState = { t: 0, dippedSoundPlayed: false, applied: false, queued: 0 };
    this._notifyState();
    return true;
  }

  setLayersImmediate(layers) {
    this.dipState = null;
    this.dipOffsetY = 0;
    this.dipTiltZ = 0;
    this.pot.hideImmediately();
    this.waxLayers = Math.max(0, Math.min(5, Math.round(layers)));
    this._repairAllPlates();
    this._notifyState();
  }

  remold() {
    this.remolding = true;
    this.holdSqueeze = false;
    this.activePress = null;
    this.pinchState = null;
    if (this.waxLayers > 0 && this.getIntegrity() < 0.96) {
      for (const sp of this.subPlates) {
        if (sp.state === 'falling' || sp.state === 'landed') {
          sp.mesh.visible = false;
        }
      }
    }
    this._meshDirty = true;
    this._notifyState();
  }

  _resetClayImmediate() {
    this.remolding = false;
    for (const cp of this.clayParts) {
      cp.clayDisp.fill(0);
      cp.liveDisp.fill(0);
    }
    this.root.position.y = 0;
    this.root.rotation.z = 0;
    this._meshDirty = false;
  }

  // ==========================================================================
  // 三、全方位 3D 交互入口（单指贴面法线+任意推挤 / 手机双指任意角度夹捏 / 双手压爆）
  // ==========================================================================

  /**
   * 单指 / 鼠标按住豆兵表面任意点：
   * 按压方向 = 命中点真实 3D 表面内法线（点帽顶往下压、点左侧往右压、点正面往后压、转背面往前压！）
   */
  beginPointPress(worldPoint, worldNormal, cameraForwardDir) {
    if (this.disposed || !this.enabled || this.isDipping()) return null;
    this.remolding = false;

    const invRoot = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const invQuat = this.root.quaternion.clone().invert();
    const localPt = worldPoint.clone().applyMatrix4(invRoot);
    // 真实按入轴：优先沿命中点表面向内法线，混合一点点视线深度保证斜擦角也跟手！
    const localNormIn = worldNormal.clone().applyQuaternion(invQuat).normalize().negate();
    const localCamIn = cameraForwardDir.clone().applyQuaternion(invQuat).normalize();
    const pressAxis = localNormIn.multiplyScalar(0.75).addScaledVector(localCamIn, 0.25).normalize();

    const sf = this.scaleFactor;
    const nearestIntact = this._countNearbyIntactPlates(localPt, 0.44 * sf);
    const hasIntactCover = this.waxLayers > 0 && nearestIntact > 0;
    // 缩短极轻微蓄力阈值（1层几乎瞬间破壳 0.015s，5层仅顶 0.14s 就爆，杜绝“卡一下”错觉！）
    const breakThreshold = 0.018 + (this.waxLayers - 1) * 0.032;

    this.activePress = {
      localCenter: localPt.clone(),
      worldPoint: worldPoint.clone(),
      pressAxis,
      holdTime: 0,
      stress: 0,
      breakThreshold,
      hasIntactCover,
      sweepDist: 0,
      lastLocal: localPt.clone(),
    };

    if (hasIntactCover) {
      // 按下瞬间立刻给一点顶壳微形变 + 咯吱声，绝对不会僵硬不动！
      this._applyDirectionalDent(localPt, pressAxis, null, 0.035, 0.36 * sf);
      this.sound.playWaxStrain(this.waxLayers);
    } else {
      // 裸泥或已破壳处：立刻深凹进软泥并向四周挤肉！
      this._applyDirectionalDent(localPt, pressAxis, null, 0.14, 0.44 * sf);
      this.sound.playPuttyPoke(this.coreType, 0.85);
      if (this.waxLayers > 0) {
        this._disturbAttachedPlatesNear(localPt, pressAxis, 0.46 * sf, 0.58);
      }
    }

    return { hasIntactCover };
  }

  /**
   * 拖动更新：支持 360° 任意方向推挤揉捏（推哪边就往哪边挤肉、并按真实推挤方向撕裂硬壳！）
   */
  updatePointPress(newWorldPoint, newWorldNormal, dt, dragSpeed = 0.5) {
    if (this.disposed || !this.activePress || !this.enabled) return;
    const ap = this.activePress;
    const sf = this.scaleFactor;
    const invRoot = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const invQuat = this.root.quaternion.clone().invert();
    const localPt = newWorldPoint.clone().applyMatrix4(invRoot);

    const pushVec = localPt.clone().sub(ap.lastLocal);
    const step = pushVec.length();

    // 动态更新真实表面按压方向（手指从脸滑到侧面、滑到帽顶时，法线实时贴合！）
    if (newWorldNormal) {
      const localNormIn = newWorldNormal.clone().applyQuaternion(invQuat).normalize().negate();
      ap.pressAxis.lerp(localNormIn, Math.min(1, dt * 14)).normalize();
    }

    ap.localCenter.lerp(localPt, Math.min(1, dt * 18));
    ap.worldPoint.copy(newWorldPoint);
    ap.lastLocal.copy(localPt);
    ap.sweepDist += step;

    if (ap.hasIntactCover) {
      ap.stress += step * 1.9;
      if (ap.stress >= ap.breakThreshold) {
        ap.hasIntactCover = false;
        this._crackLargePlatesByForce(ap.localCenter, ap.pressAxis, pushVec, 0.48 * sf, 1.0);
      }
    } else {
      // 实时施加“表面法线压入 + 真实 3D 拖动推挤揉捏”！
      if (step > 0.002) {
        const pushDir = pushVec.clone().normalize();
        this._applyDirectionalDent(
          ap.localCenter,
          ap.pressAxis,
          pushDir,
          Math.min(0.11, step * 0.45),
          0.46 * sf
        );
      }

      if (this.waxLayers > 0 && ap.sweepDist > 0.11 * sf) {
        ap.sweepDist = 0;
        if (this._countNearbyIntactPlates(ap.localCenter, 0.38 * sf) > 0) {
          this._crackLargePlatesByForce(ap.localCenter, ap.pressAxis, pushVec, 0.46 * sf, 0.95);
        } else {
          this._disturbAttachedPlatesNear(ap.localCenter, ap.pressAxis, 0.46 * sf, 0.65);
        }
      }
    }

    if (dragSpeed > 0.3) {
      this.sound.playPuttyRub(this.coreType, dragSpeed);
    }
  }

  endPointPress() {
    if (this.disposed || !this.activePress) return;
    const ap = this.activePress;
    // 短按即破时，立刻在本帧触发破壳 + 形变，绝不丢 _meshDirty！
    if (ap.hasIntactCover && (this.waxLayers <= 3 || ap.holdTime > 0.03)) {
      this._crackLargePlatesByForce(ap.localCenter, ap.pressAxis, null, 0.48 * this.scaleFactor, 0.95);
    }
    this.activePress = null;
  }

  /**
   * 手机真·双指任意角度夹捏（支持横捏、竖捏、斜 45° 捏、旋转后任意 3D 角度捏！）
   * worldPt1, worldPt2 为两指实时对应的 3D 接触点
   */
  beginTwoFingerPinch(worldPt1, worldPt2, cameraForwardDir) {
    if (!this.enabled || this.isDipping()) return;
    this.remolding = false;
    this.activePress = null;

    const invRoot = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const lp1 = worldPt1.clone().applyMatrix4(invRoot);
    const lp2 = worldPt2.clone().applyMatrix4(invRoot);
    const axis = lp2.clone().sub(lp1);
    const span = Math.max(0.15, axis.length());
    axis.normalize();

    this.pinchState = {
      lp1,
      lp2,
      center: lp1.clone().add(lp2).multiplyScalar(0.5),
      axis,
      depthAxis: cameraForwardDir.clone().normalize(),
      lastSpan: span,
      crackAccum: 0,
      hasCrackedFirst: false,
    };

    if (this.waxLayers > 0 && this.getIntegrity() > 0.2) {
      this.sound.playWaxStrain(this.waxLayers);
    } else {
      this.sound.playPuttyPoke(this.coreType, 0.85);
    }
  }

  updateTwoFingerPinch(worldPt1, worldPt2, dt) {
    if (!this.pinchState || !this.enabled) return;
    const ps = this.pinchState;
    const invRoot = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const lp1 = worldPt1.clone().applyMatrix4(invRoot);
    const lp2 = worldPt2.clone().applyMatrix4(invRoot);
    const diff = lp2.clone().sub(lp1);
    const currSpan = Math.max(0.12, diff.length());
    const axis = diff.divideScalar(currSpan);

    const deltaSpan = ps.lastSpan - currSpan; // >0 向内夹扁；<0 向外拉扯！
    ps.lastSpan = currSpan;
    ps.lp1.copy(lp1);
    ps.lp2.copy(lp2);
    ps.center.copy(lp1).add(lp2).multiplyScalar(0.5);
    ps.axis.copy(axis);

    // 即使两指按住不动也在持续温和施压，往内夹拢则猛烈沿真实 3D 捏合轴压扁！
    const pinchStrength = Math.max(-0.08, Math.min(0.16, deltaSpan * 0.75 + dt * 0.20));
    if (Math.abs(pinchStrength) > 0.001) {
      // 沿真实双指连线轴 pinchAxis 压缩 + 垂直该轴的 2D 平面（含前后与另一侧）按体积守恒鼓胀！
      const sf = this.scaleFactor;
      this._applyAxisTensorSqueeze(ps.center, ps.axis, pinchStrength, 1.15 * sf);
      // 同时在两个指尖直接按压点留下真实局部凹坑！
      if (pinchStrength > 0) {
        const dir1 = ps.axis.clone(); // 从 lp1 指向内部
        const dir2 = ps.axis.clone().negate();
        this._applyDirectionalDent(ps.lp1, dir1, null, pinchStrength * 0.55, 0.42 * sf);
        this._applyDirectionalDent(ps.lp2, dir2, null, pinchStrength * 0.55, 0.42 * sf);
      }

      ps.crackAccum += Math.abs(pinchStrength);
      const triggerGap = ps.hasCrackedFirst ? 0.075 : (0.025 + (this.waxLayers - 1) * 0.012);
      if (this.waxLayers > 0 && ps.crackAccum >= triggerGap) {
        ps.crackAccum = 0;
        ps.hasCrackedFirst = true;
        this._triggerDirectionalPinchCrack(ps.lp1, ps.lp2, ps.axis);
      } else if (this.waxLayers === 0) {
        this.sound.playPuttyRub(this.coreType, 0.75);
      }
    }
  }

  endTwoFingerPinch() {
    this.pinchState = null;
  }

  /**
   * 底部「双手压爆」大招：沿当前观察角度双手前后+微侧向夹压（受体积护栏保护，绝不压纸片！）
   */
  setHoldSqueeze(active, cameraForwardDir, cameraRightDir) {
    if (!this.enabled || this.isDipping()) {
      this.holdSqueeze = false;
      return;
    }
    if (active) {
      this.remolding = false;
      this.holdSqueezeAxis.copy(cameraForwardDir).normalize();
      if (cameraRightDir) this.holdSqueezeRight.copy(cameraRightDir).normalize();
      this.squeezeTimer = 0.09; // 刚按下去 0.05s 就触发第一波爆裂，拒绝迟滞！
    }
    this.holdSqueeze = active;
  }

  // ==========================================================================
  // 四、核心力学计算：全方位 3D 挤压张量 + 贴面法线推挤 + 实体体积底线护栏！
  // ==========================================================================

  /**
   * 沿任意 3D 捏合轴 `axis` 对整个豆兵（以 centerPt 为中心）进行体积守恒双向挤压 + 垂直平面鼓胖
   * 同时拆分为 liveDisp（瞬时深压）+ clayDisp（持久留痕），并强制执行实体最小厚度护栏！
   */
  _applyAxisTensorSqueeze(centerPt, axis, strength, influenceRadius = 1.25) {
    const core = CRISPY_CORES[this.coreType];
    const soft = core.softness * this.userScale.softness;
    const ax = axis.x, ay = axis.y, az = axis.z;
    const cx = centerPt.x, cy = centerPt.y, cz = centerPt.z;
    const inv2Sig2 = 1.0 / (2.0 * influenceRadius * influenceRadius);

    // 体积守恒近似：沿轴压缩 s -> 垂直两轴各扩张 ~0.46 * s，保证总体积恒定、肉感厚实！
    const compScale = strength * 0.85 * soft;
    const spreadScale = strength * 0.40 * soft;
    const pShare = core.plasticShare;
    const lShare = 1.0 - pShare;

    for (const cp of this.clayParts) {
      const rp = cp.part.restPos;
      const cd = cp.clayDisp;
      const ld = cp.liveDisp;
      const restR = cp.restRadius;
      const count = cp.part.count;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const px = rp[i3] + cd[i3] + ld[i3];
        const py = rp[i3 + 1] + cd[i3 + 1] + ld[i3 + 1];
        const pz = rp[i3 + 2] + cd[i3 + 2] + ld[i3 + 2];

        const ox = px - cx;
        const oy = py - cy;
        const oz = pz - cz;
        const d2 = ox * ox + oy * oy + oz * oz;
        const w = Math.exp(-d2 * inv2Sig2 * 0.45);

        const dotA = ox * ax + oy * ay + oz * az;
        const rx = ox - dotA * ax;
        const ry = oy - dotA * ay;
        const rz = oz - dotA * az;

        const dvx = (-dotA * ax * compScale + rx * spreadScale) * w;
        const dvy = (-dotA * ay * compScale + ry * spreadScale) * w;
        const dvz = (-dotA * az * compScale + rz * spreadScale) * w;

        // 写入塑性与瞬时弹性层
        cd[i3] += dvx * pShare;
        cd[i3 + 1] += dvy * pShare;
        cd[i3 + 2] += dvz * pShare;

        ld[i3] += dvx * lShare;
        ld[i3 + 1] += dvy * lShare;
        ld[i3 + 2] += dvz * lShare;

        this._enforceVolumeGuard(cp, i, i3, restR[i], core);
      }
    }
    this._meshDirty = true;
  }

  /**
   * 任意 3D 表面点按压 + 可选任意 3D 推挤方向揉捏（四周挤肉鼓起，受体积底线保护！）
   */
  _applyDirectionalDent(localCenter, pressAxis, pushDir, strength, radius) {
    const core = CRISPY_CORES[this.coreType];
    const soft = core.softness * this.userScale.softness;
    const rad = radius * this.userScale.brush;
    const inv2Sig2 = 1.0 / (2.0 * rad * rad);
    const maxD2 = rad * rad * 6.5;
    const cx = localCenter.x, cy = localCenter.y, cz = localCenter.z;
    const ax = pressAxis.x, ay = pressAxis.y, az = pressAxis.z;
    const hasPush = !!pushDir;
    const pxD = hasPush ? pushDir.x : 0;
    const pyD = hasPush ? pushDir.y : 0;
    const pzD = hasPush ? pushDir.z : 0;

    const pShare = core.plasticShare;
    const lShare = 1.0 - pShare;

    for (const cp of this.clayParts) {
      const rp = cp.part.restPos;
      const cd = cp.clayDisp;
      const ld = cp.liveDisp;
      const restR = cp.restRadius;
      const count = cp.part.count;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const vx = rp[i3] + cd[i3] + ld[i3];
        const vy = rp[i3 + 1] + cd[i3 + 1] + ld[i3 + 1];
        const vz = rp[i3 + 2] + cd[i3 + 2] + ld[i3 + 2];

        const ox = vx - cx;
        const oy = vy - cy;
        const oz = vz - cz;
        const d2 = ox * ox + oy * oy + oz * oz;
        if (d2 > maxD2) continue;

        const r2 = d2 * inv2Sig2;
        const wCore = Math.exp(-r2);
        // 经典指尖周围挤肉鼓起环（按进软泥时周围挤出真实厚肉边缘！）
        const wRing = Math.max(0.0, (r2 - 0.52) * Math.exp(-r2 * 0.72)) * 0.55;

        // 沿法线向内按凹 + 周围沿法线反向微鼓出 + 横向扩开 + 真实拖动推挤向量！
        const dotA = ox * ax + oy * ay + oz * az;
        const tx = ox - dotA * ax;
        const ty = oy - dotA * ay;
        const tz = oz - dotA * az;
        const tLen = Math.hypot(tx, ty, tz) + 1e-4;

        const indent = strength * soft * (wCore - wRing);
        const spread = strength * soft * 0.42 * wCore * Math.min(1.0, tLen / (rad * 0.5));
        const pushAmp = hasPush ? strength * soft * 0.85 * wCore : 0;

        const dvx = ax * indent + (tx / tLen) * spread + pxD * pushAmp;
        const dvy = ay * indent + (ty / tLen) * spread + pyD * pushAmp;
        const dvz = az * indent + (tz / tLen) * spread + pzD * pushAmp;

        cd[i3] += dvx * pShare;
        cd[i3 + 1] += dvy * pShare;
        cd[i3 + 2] += dvz * pShare;

        ld[i3] += dvx * lShare;
        ld[i3 + 1] += dvy * lShare;
        ld[i3 + 2] += dvz * lShare;

        this._enforceVolumeGuard(cp, i, i3, restR[i], core);
      }
    }
    this._meshDirty = true;
  }

  /**
   * 实体体积护栏（Anti-Pancake Core Guard）：
   * 1. 钳位塑性与瞬时最大位移防止拉爆穿面；
   * 2. 防止任何表面点被压进豆兵中心实心核（保留 >=54%~56% 饱满厚度，绝不变成扁薄纸片！）。
   */
  _enforceVolumeGuard(cp, i, i3, restR, core) {
    const cd = cp.clayDisp;
    const ld = cp.liveDisp;
    const rp = cp.part.restPos;

    // 1. 柔和钳位塑性与弹性单点幅度
    const cMag = Math.hypot(cd[i3], cd[i3 + 1], cd[i3 + 2]);
    if (cMag > core.maxPlasticDisp) {
      const sc = core.maxPlasticDisp / cMag;
      cd[i3] *= sc; cd[i3 + 1] *= sc; cd[i3 + 2] *= sc;
    }
    const lMag = Math.hypot(ld[i3], ld[i3 + 1], ld[i3 + 2]);
    if (lMag > core.maxLiveDisp) {
      const sc = core.maxLiveDisp / lMag;
      ld[i3] *= sc; ld[i3 + 1] *= sc; ld[i3 + 2] *= sc;
    }

    // 2. 实体内核防压扁底线：不让顶点压穿豆兵厚实泥心！
    const fx = rp[i3] + cd[i3] + ld[i3] - this.center.x;
    const fy = rp[i3 + 1] + cd[i3 + 1] + ld[i3 + 1] - this.center.y;
    const fz = rp[i3 + 2] + cd[i3 + 2] + ld[i3 + 2] - this.center.z;
    const curR = Math.hypot(fx, fy, fz);
    const minR = restR * core.minCoreRatio;
    if (curR < minR && curR > 1e-4) {
      const pushOut = (minR - curR) / curR;
      const ox = fx * pushOut;
      const oy = fy * pushOut;
      const oz = fz * pushOut;
      // 把过压量顶回，保持饱满圆润厚度
      cd[i3] += ox * 0.65; cd[i3 + 1] += oy * 0.65; cd[i3 + 2] += oz * 0.65;
      ld[i3] += ox * 0.35; ld[i3 + 1] += oy * 0.35; ld[i3 + 2] += oz * 0.35;
    }
  }

  // ==========================================================================
  // 五、按真实受力方向与角度解算大片硬壳撕裂、定向翻翘、剥落往下掉！
  // ==========================================================================

  _countNearbyIntactPlates(localPt, radius) {
    const r2 = radius * radius;
    let cnt = 0;
    for (const pg of this.primaryGroups) {
      if (pg.state === 'intact' && pg.anchor.restPos.distanceToSquared(localPt) < r2) {
        cnt++;
      }
    }
    return cnt;
  }

  /**
   * 单指按压/推挤定向破壳：
   * 1) 同步给下方软泥施加清晰塌陷与挤肉形变（保证蜡碎同时模型立刻跟着形变！）；
   * 2) 裂开的大片硬壳顺着真实受压点向外翻翘，剥落碎片也顺着受力侧滑落往下掉！
   */
  _crackLargePlatesByForce(localPt, pressAxis, pushVec, radius, intensity = 1.0) {
    if (this.waxLayers <= 0) return;
    const r2 = radius * radius;
    const candidates = [];
    const hasPush = pushVec && pushVec.lengthSq() > 1e-6;
    const pushDir = hasPush ? pushVec.clone().normalize() : null;

    for (const pg of this.primaryGroups) {
      if (pg.state !== 'intact') continue;
      const d2 = pg.anchor.restPos.distanceToSquared(localPt);
      if (d2 < r2 * 1.5) {
        // 如果有推挤方向，推挤前方的板块更容易被挤裂！
        let dirBonus = 0;
        if (pushDir) {
          const toPlate = pg.anchor.restPos.clone().sub(localPt).normalize();
          dirBonus = Math.max(0, toPlate.dot(pushDir)) * 0.14;
        }
        candidates.push({ pg, score: d2 - dirBonus });
      }
    }
    candidates.sort((a, b) => a.score - b.score);

    const crackQuota = Math.min(candidates.length, 3 + Math.floor(this.waxLayers * 0.55));
    const newlyCracked = [];
    for (let i = 0; i < crackQuota; i++) {
      const pg = candidates[i].pg;
      pg.state = 'cracked';
      this.brokenPrimaryCount++;
      pg.peelLift = 0.010 + Math.random() * 0.014 + this.waxLayers * 0.002;
      // 真实定向翻翘轴：垂直于（表面法线 × 从按压点指向该板块的向量），让硬壳真正从按压坑边沿向外翘开！
      const radialOut = pg.anchor.restPos.clone().sub(localPt);
      const tiltAxis = new THREE.Vector3().crossVectors(pg.anchor.restNormal, radialOut);
      if (tiltAxis.lengthSq() > 1e-5) {
        pg.peelTiltAxis.copy(tiltAxis.normalize());
      }
      pg.targetPeelAngle = (0.14 + Math.random() * 0.24) * (0.78 + this.waxLayers * 0.07);
      newlyCracked.push(pg);
    }

    if (newlyCracked.length >= 2 && Math.random() < 0.62) {
      this._shatterAndDropFromPrimary(newlyCracked[0], pressAxis, true);
    }

    if (newlyCracked.length > 0) {
      // 关键同步：破壳同一瞬间给下方软泥压出明显深坑 + 挤肉，并立即强制同步网格！
      this._applyDirectionalDent(localPt, pressAxis, pushDir, 0.17 + this.waxLayers * 0.016, radius * 1.05);
      this._applyClayToMeshes(true);
      this._syncAllPlates(0.016);

      this.sound.playPlateCrack(this.waxLayers, intensity, newlyCracked.length);
      if (navigator.vibrate) {
        try { navigator.vibrate(Math.min(42, 12 + this.waxLayers * 5)); } catch {}
      }
      if (this.callbacks.onCrackPop) {
        this.callbacks.onCrackPop(this.localToWorldPoint(localPt), this.waxLayers, 'major');
      }
      this._syncWaxVisibility();
      this._notifyState();
    }
  }

  /**
   * 手机双指任意角度捏合定向破壳：
   * 根据真实双指位置 (lp1, lp2) 与捏合轴 (pinchAxis)，精准挑出：
   *   1) 两指直接压住的大板块；
   *   2) 垂直于捏合轴被撑鼓出来的“赤道张力带”大板块（按真实角度撕裂与定向翻翘！）
   */
  _triggerDirectionalPinchCrack(lp1, lp2, pinchAxis) {
    if (this.waxLayers <= 0) return;

    const scored = [];
    const contactRange = 0.72 * this.scaleFactor;
    for (const pg of this.primaryGroups) {
      if (pg.state !== 'intact') continue;
      const p = pg.anchor.restPos;
      const d1 = p.distanceTo(lp1);
      const d2 = p.distanceTo(lp2);
      const contactScore = Math.max(0, 1.0 - Math.min(d1, d2) / contactRange) * 1.25;
      // 垂直于捏合轴的赤道鼓胀带张力：|dot(normal, axis)| 越接近 0，被撑开的横向张力越大！
      const bulgeTension = (1.0 - Math.abs(pg.anchor.restNormal.dot(pinchAxis))) * 1.15;
      scored.push({ pg, score: contactScore + bulgeTension + Math.random() * 0.35 });
    }
    scored.sort((a, b) => b.score - a.score);

    if (scored.length > 0) {
      const burst = Math.min(scored.length, 3 + Math.floor(this.waxLayers * 0.5));
      for (let i = 0; i < burst; i++) {
        const pg = scored[i].pg;
        pg.state = 'cracked';
        this.brokenPrimaryCount++;
        pg.peelLift = 0.012 + Math.random() * 0.016;
        // 顺着垂直于捏合轴的方向往外翻翘！
        const tiltAxis = new THREE.Vector3().crossVectors(pg.anchor.restNormal, pinchAxis);
        if (tiltAxis.lengthSq() > 1e-5) pg.peelTiltAxis.copy(tiltAxis.normalize());
        pg.targetPeelAngle = 0.16 + Math.random() * 0.28;
        if (i === 0 && Math.random() < 0.75) {
          this._shatterAndDropFromPrimary(pg, pinchAxis, true);
        }
      }
      this._applyClayToMeshes(true);
      this._syncAllPlates(0.016);
      this.sound.playPlateCrack(this.waxLayers, 1.05, burst);
      if (this.callbacks.onCrackPop) {
        this.callbacks.onCrackPop(this.localToWorldPoint(scored[0].pg.anchor.restPos), this.waxLayers, 'major');
      }
      if (navigator.vibrate) {
        try { navigator.vibrate(Math.min(42, 12 + this.waxLayers * 5)); } catch {}
      }
      this._syncWaxVisibility();
      this._notifyState();
      return;
    }

    // 全部一级大板块已裂开 -> 继续捏合就进一步碎成中块 & 大片脱落往下掉！
    const cracked = this.primaryGroups.filter((pg) => pg.state === 'cracked');
    if (cracked.length > 0) {
      const pick = cracked[Math.floor(Math.random() * cracked.length)];
      this._shatterAndDropFromPrimary(pick, pinchAxis, true);
      this.sound.playWaxCrackle(this.waxLayers, 1.05, this.getIntegrity());
      this._syncWaxVisibility();
      this._notifyState();
    } else {
      const attached = this.subPlates.filter((sp) => sp.state === 'attached_sub');
      if (attached.length > 8) {
        this._detachSubPlateToFall(attached[Math.floor(Math.random() * attached.length)], pinchAxis);
        this.sound.playWaxCrackle(this.waxLayers, 0.9, this.getIntegrity());
        this._notifyState();
      }
    }
  }

  _disturbAttachedPlatesNear(localPt, pressAxis, radius, chance = 0.6) {
    const r2 = radius * radius;
    let actionCount = 0;

    for (const pg of this.primaryGroups) {
      if (pg.anchor.restPos.distanceToSquared(localPt) > r2) continue;

      if (pg.state === 'cracked') {
        if (Math.random() < chance) {
          this._shatterAndDropFromPrimary(pg, pressAxis, Math.random() < 0.65);
          actionCount++;
          if (actionCount >= 2) break;
        }
      } else if (pg.state === 'shattered') {
        for (const sid of pg.subIds) {
          const sp = this.subPlates[sid];
          if (sp.state === 'attached_sub' && Math.random() < chance * 0.55) {
            this._detachSubPlateToFall(sp, pressAxis);
            actionCount++;
            break;
          }
        }
        if (actionCount >= 2) break;
      }
    }

    if (actionCount > 0) {
      this.sound.playWaxCrackle(this.waxLayers, 1.0, this.getIntegrity());
      if (this.callbacks.onCrackPop && Math.random() < 0.45) {
        this.callbacks.onCrackPop(this.localToWorldPoint(localPt), this.waxLayers, 'secondary');
      }
      this._syncWaxVisibility();
      this._notifyState();
    }
  }

  _shatterAndDropFromPrimary(pg, forceAxis, dropOne = true) {
    pg.state = 'shattered';
    let dropped = false;
    for (let k = 0; k < pg.subIds.length; k++) {
      const sp = this.subPlates[pg.subIds[k]];
      if (sp.state === 'falling' || sp.state === 'landed') continue;
      if (dropOne && !dropped && (k === 0 || Math.random() < 0.5)) {
        this._detachSubPlateToFall(sp, forceAxis);
        dropped = true;
      } else {
        sp.state = 'attached_sub';
        sp.subLift = 0.012 + Math.random() * 0.015;
        sp.targetSubPeelAngle = 0.14 + Math.random() * 0.30;
      }
    }
  }

  _detachSubPlateToFall(sp, forceAxis) {
    if (sp.state === 'falling' || sp.state === 'landed') return;
    sp.state = 'falling';
    sp.dropSoundPlayed = false;
    sp.geo.setDrawRange(0, Infinity);
    this.fallenPlateCount++;

    const outDir = sp.anchor.restNormal.clone().applyQuaternion(this.root.quaternion).normalize();
    const sideJitter = new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).multiplyScalar(0.5);
    sp.vel.copy(outDir).multiplyScalar(0.45 + Math.random() * 0.42).add(sideJitter);
    sp.vel.y = 0.25 + Math.random() * 0.42;

    sp.angVel.set(
      (Math.random() - 0.5) * 6.2,
      (Math.random() - 0.5) * 5.2,
      (Math.random() - 0.5) * 6.2
    );
  }

  localToWorldPoint(localPt) {
    this.root.updateMatrixWorld(true);
    return localPt.clone().applyMatrix4(this.root.matrixWorld);
  }

  // ==========================================================================
  // 六、网格写入与刚性 3D 大板块每帧同步
  // ==========================================================================

  _applyClayToMeshes(forceNormals = false) {
    for (const cp of this.clayParts) {
      const part = cp.part;
      const rp = part.restPos;
      const cd = cp.clayDisp;
      const ld = cp.liveDisp;
      const out = part.posAttr.array;
      const count = part.count;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        let fx = rp[i3] + cd[i3] + ld[i3];
        let fy = rp[i3 + 1] + cd[i3 + 1] + ld[i3 + 1];
        let fz = rp[i3 + 2] + cd[i3 + 2] + ld[i3 + 2];

        if (this.dipOffsetY >= -0.02 && fy < 0.0) {
          const excess = -fy;
          fy = 0.0;
          const rh = Math.hypot(fx, fz) + 1e-5;
          fx += (fx / rh) * excess * 0.40;
          fz += (fz / rh) * excess * 0.40;
        }
        out[i3] = fx;
        out[i3 + 1] = fy;
        out[i3 + 2] = fz;
      }

      part.posAttr.needsUpdate = true;
      // 手机端减负：主体实时重算法线，小手小脚仅强制时重算，帧率更丝滑！
      if (part.partType === 'body' || forceNormals) {
        if (part.needsNormalUpdate) {
          part.mesh.geometry.computeVertexNormals();
        }
      }
    }

    if (this.waxLayers > 0) {
      const thick = this.currentThickness * 0.85;
      for (const s of this.smoothIntactShells) {
        if (!s.mesh.visible) continue;
        const src = s.part.posAttr.array;
        const nrm = s.part.mesh.geometry.attributes.normal.array;
        const dst = s.posAttr.array;
        for (let i = 0; i < s.part.count; i++) {
          const i3 = i * 3;
          dst[i3] = src[i3] + nrm[i3] * thick;
          dst[i3 + 1] = src[i3 + 1] + nrm[i3 + 1] * thick;
          dst[i3 + 2] = src[i3 + 2] + nrm[i3 + 2] * thick;
        }
        s.posAttr.needsUpdate = true;
      }
    }
    this._meshDirty = false;
  }

  _sampleDeformedAnchor(anchor, outPos, outQuat, outNormal) {
    const posArr = this.bodyPart.posAttr.array;
    const normArr = this.bodyPart.mesh.geometry.attributes.normal.array;
    const i3 = anchor.vertIdx * 3;

    outPos.set(posArr[i3], posArr[i3 + 1], posArr[i3 + 2]);
    outNormal.set(normArr[i3], normArr[i3 + 1], normArr[i3 + 2]).normalize();

    const upRef = Math.abs(outNormal.y) > 0.88 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const t1 = new THREE.Vector3().crossVectors(upRef, outNormal).normalize();
    const t2 = new THREE.Vector3().crossVectors(outNormal, t1).normalize();
    const currBasis = new THREE.Matrix4().makeBasis(t1, t2, outNormal);
    outQuat.setFromRotationMatrix(currBasis).multiply(anchor.invRestQuat);

    outPos.applyMatrix4(this.root.matrixWorld);
    outQuat.premultiply(this.root.quaternion);
    outNormal.applyQuaternion(this.root.quaternion).normalize();
  }

  _syncAllPlates(dt) {
    if (!this.enabled || this.waxLayers <= 0) return;
    this.root.updateMatrixWorld(true);

    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpNorm = new THREE.Vector3();
    const peelQuat = new THREE.Quaternion();

    for (const pg of this.primaryGroups) {
      this._sampleDeformedAnchor(pg.anchor, tmpPos, tmpQuat, tmpNorm);
      pg.peelAngle += (pg.targetPeelAngle - pg.peelAngle) * Math.min(1, dt * 12);

      if (pg.state === 'intact') {
        pg.currWorldPos.copy(tmpPos);
        pg.currWorldQuat.copy(tmpQuat);
      } else {
        for (const sid of pg.subIds) {
          const sub = this.subPlates[sid];
          if (sub.geo.drawRange.count !== Infinity) {
            sub.geo.setDrawRange(0, Infinity);
          }
        }
        pg.currWorldPos.copy(tmpPos).addScaledVector(tmpNorm, pg.peelLift);
        peelQuat.setFromAxisAngle(pg.peelTiltAxis, pg.peelAngle);
        pg.currWorldQuat.copy(tmpQuat).multiply(peelQuat);
      }
    }

    const floorY = Math.max(0.014, this.fullBox.min.y + 0.015 + this.currentThickness * 0.5);
    for (const sp of this.subPlates) {
      if (!sp.mesh.visible) continue;

      if (sp.state === 'bound_primary') {
        const pg = this.primaryGroups[sp.primaryId];
        tmpPos.copy(sp.relPosInPrimary).applyQuaternion(pg.currWorldQuat).add(pg.currWorldPos);
        sp.pos.copy(tmpPos);
        sp.quat.copy(pg.currWorldQuat);
        sp.mesh.position.copy(sp.pos);
        sp.mesh.quaternion.copy(sp.quat);
      } else if (sp.state === 'attached_sub') {
        this._sampleDeformedAnchor(sp.anchor, tmpPos, tmpQuat, tmpNorm);
        sp.subPeelAngle += (sp.targetSubPeelAngle - sp.subPeelAngle) * Math.min(1, dt * 12);
        peelQuat.setFromAxisAngle(sp.subPeelAxis, sp.subPeelAngle);
        sp.pos.copy(tmpPos).addScaledVector(tmpNorm, sp.subLift);
        sp.quat.copy(tmpQuat).multiply(peelQuat);
        sp.mesh.position.copy(sp.pos);
        sp.mesh.quaternion.copy(sp.quat);
      } else if (sp.state === 'falling') {
        sp.vel.y -= 9.6 * dt;
        sp.pos.addScaledVector(sp.vel, dt);

        const dq = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(sp.angVel.x * dt, sp.angVel.y * dt, sp.angVel.z * dt)
        );
        sp.quat.premultiply(dq).normalize();

        if (sp.pos.y <= floorY) {
          sp.pos.y = floorY;
          if (!sp.dropSoundPlayed) {
            sp.dropSoundPlayed = true;
            this.sound.playPlateDrop(this.waxLayers);
          }
          if (Math.abs(sp.vel.y) > 0.45) {
            sp.vel.y = -sp.vel.y * 0.24;
            sp.vel.x *= 0.52;
            sp.vel.z *= 0.52;
            sp.angVel.multiplyScalar(0.45);
          } else {
            sp.vel.set(0, 0, 0);
            sp.angVel.set(0, 0, 0);
            sp.state = 'landed';
            sp.landedTime = 0;
          }
        }
        sp.mesh.position.copy(sp.pos);
        sp.mesh.quaternion.copy(sp.quat);
      } else if (sp.state === 'landed') {
        sp.landedTime += dt;
        sp.mesh.position.copy(sp.pos);
        sp.mesh.quaternion.copy(sp.quat);
      }
    }
  }

  _notifyState() {
    if (this.callbacks.onStateChange) {
      this.callbacks.onStateChange({
        enabled: this.enabled,
        layers: this.waxLayers,
        colorKey: this.colorDef.key,
        colorLabel: this.colorDef.label,
        layerLabel: LAYER_LABELS[this.waxLayers] || LAYER_LABELS[0],
        integrity: this.getIntegrity(),
        dipping: this.dipState !== null,
      });
    }
  }

  /** 获取当前豆兵相对原始尺寸的最小厚度比（用于验证绝不被压成纸片！） */
  getMinVolumeThicknessRatio() {
    const bp = this.clayParts.find((c) => c.part === this.bodyPart);
    if (!bp) return 1.0;
    const rp = bp.part.restPos;
    const cd = bp.clayDisp;
    const ld = bp.liveDisp;
    let minRatio = 1.0;
    const minSampleR = this.charRadius * 0.34;
    for (let i = 0; i < bp.part.count; i += 4) {
      const i3 = i * 3;
      const r0 = bp.restRadius[i];
      if (r0 < minSampleR) continue;
      const rCur = Math.hypot(
        rp[i3] + cd[i3] + ld[i3] - this.center.x,
        rp[i3 + 1] + cd[i3 + 1] + ld[i3 + 1] - this.center.y,
        rp[i3 + 2] + cd[i3 + 2] + ld[i3 + 2] - this.center.z
      );
      const ratio = rCur / r0;
      if (ratio < minRatio) minRatio = ratio;
    }
    return minRatio;
  }

  update(rawDt) {
    if (this.disposed || !this.enabled) return;
    const dt = Math.min(0.033, Math.max(0.001, rawDt));
    const core = CRISPY_CORES[this.coreType];

    // 1. 蘸蜡 3D 锅与浸没动画（基于角色真实包围盒与蜡锅高度自适应升降）
    if (this.dipState) {
      const ds = this.dipState;
      ds.t += dt;
      let keepPotVisible = true;
      const liftY = this.dipLiftY;
      const submergeY = this.dipSubmergeY;
      const raiseY = this.dipRaiseY;

      if (ds.t < 0.22) {
        const u = ds.t / 0.22;
        this.dipOffsetY = (1 - Math.pow(1 - u, 3)) * liftY;
        this.dipTiltZ = 0;
      } else if (ds.t < 0.50) {
        const u = (ds.t - 0.22) / 0.28;
        const ease = u * u * (3 - 2 * u);
        this.dipOffsetY = THREE.MathUtils.lerp(liftY, submergeY, ease);
        this.dipTiltZ = Math.sin(u * Math.PI) * 0.05;
        if (u > 0.35 && !ds.dippedSoundPlayed) {
          ds.dippedSoundPlayed = true;
          this.pot.triggerRipple();
          this.sound.playWaxDip();
        }
      } else if (ds.t < 0.78) {
        const u = (ds.t - 0.50) / 0.28;
        const ease = u * u * (3 - 2 * u);
        this.dipOffsetY = THREE.MathUtils.lerp(submergeY, raiseY, ease);
        this.dipTiltZ = -Math.sin(u * Math.PI) * 0.04;
        if (u > 0.32 && !ds.applied) {
          ds.applied = true;
          this.waxLayers = Math.min(5, this.waxLayers + 1);
          this.solidifyFlash = 1.0;
          this._repairAllPlates();
          this.pot.spawnDrips(0.76);
          this.sound.playWaxSolidify(this.waxLayers);
          this._notifyState();
        }
      } else if (ds.queued > 0) {
        ds.queued--;
        ds.t = 0.22;
        ds.dippedSoundPlayed = false;
        ds.applied = false;
        this.dipOffsetY = raiseY;
      } else if (ds.t < 1.04) {
        const u = (ds.t - 0.78) / 0.26;
        const ease = u * u * (3 - 2 * u);
        this.dipOffsetY = THREE.MathUtils.lerp(raiseY, 0.0, ease);
        this.dipTiltZ = 0;
        keepPotVisible = false;
      } else {
        this.dipState = null;
        this.dipOffsetY = 0;
        this.dipTiltZ = 0;
        keepPotVisible = false;
        this._notifyState();
      }
      this.pot.update(dt, keepPotVisible);
    } else {
      this.pot.update(dt, false);
    }

    this.root.position.y = this.dipOffsetY;
    this.root.rotation.z = this.dipTiltZ;

    if (this.solidifyFlash > 0) {
      this.solidifyFlash = Math.max(0, this.solidifyFlash - dt * 2.5);
      this.waxMaterial.emissiveIntensity = this.solidifyFlash * 0.35;
    }

    // 2. 揉圆重塑动画
    if (this.remolding) {
      const relax = Math.exp(-dt * 9.0);
      let maxAbs = 0;
      for (const cp of this.clayParts) {
        const cd = cp.clayDisp;
        const ld = cp.liveDisp;
        for (let i = 0; i < cd.length; i++) {
          cd[i] *= relax;
          ld[i] *= relax;
          const a = Math.abs(cd[i]) + Math.abs(ld[i]);
          if (a > maxAbs) maxAbs = a;
        }
      }
      this._meshDirty = true;
      if (maxAbs < 0.0015) {
        for (const cp of this.clayParts) {
          cp.clayDisp.fill(0);
          cp.liveDisp.fill(0);
        }
        this.remolding = false;
      }
    }

    // 3. 持续单指贴面深压（先短促顶壳 -> 瞬间同步爆裂深陷 -> 持续按揉）
    if (this.activePress) {
      const ap = this.activePress;
      const sf = this.scaleFactor;
      ap.holdTime += dt;
      if (ap.hasIntactCover) {
        ap.stress += dt * 1.15;
        this._applyDirectionalDent(ap.localCenter, ap.pressAxis, null, dt * 0.08, 0.38 * sf);
        if (ap.stress >= ap.breakThreshold) {
          ap.hasIntactCover = false;
          this._crackLargePlatesByForce(ap.localCenter, ap.pressAxis, null, 0.48 * sf, 1.0);
        }
      } else {
        this._applyDirectionalDent(ap.localCenter, ap.pressAxis, null, dt * 0.32, 0.46 * sf);
      }
    }

    // 4. 底部「双手压爆」大招：沿当前观察角度前后夹压 + 轻微左右包裹挤压（中心与影响半径完全自适应角色包围盒！）
    if (this.holdSqueeze) {
      const squeezeRadius = Math.max(0.95, this.charRadius * 1.75);
      this._applyAxisTensorSqueeze(this.bodyCenter, this.holdSqueezeAxis, dt * 0.56, squeezeRadius);
      // 顺便给左右手轻微向内合拢夹捏，更有双手捧捏的立体饱满感！
      this._applyAxisTensorSqueeze(this.bodyCenter, this.holdSqueezeRight, dt * 0.14, squeezeRadius);

      this.squeezeTimer += dt;
      if (this.waxLayers > 0 && this.squeezeTimer >= 0.14) {
        this.squeezeTimer = 0;
        const halfSpan = Math.max(0.32, this.bodyRadiusXZ * 0.75);
        const p1 = this.bodyCenter.clone().addScaledVector(this.holdSqueezeAxis, -halfSpan);
        const p2 = this.bodyCenter.clone().addScaledVector(this.holdSqueezeAxis, halfSpan);
        this._triggerDirectionalPinchCrack(p1, p2, this.holdSqueezeAxis);
      }
    }

    // 5. 松手后的真实粘弹性温柔慢回弹（既无 Q 弹乱抖，又绝对保持厚实泥团体积！）
    const isInteracting = !!(this.activePress || this.pinchState || this.holdSqueeze || this.remolding);
    if (!isInteracting) {
      const liveDecay = Math.exp(-dt * core.elasticReturnRate);
      // 假水松手后温柔慢回流；橡皮泥在过深形变区域温柔吐回一点点保持饱满体积，保留清晰圆润捏痕！
      const clayRelax = core.plasticRelaxRate > 0 ? Math.exp(-dt * core.plasticRelaxRate) : 1.0;
      const keepFloor = core.plasticRelaxTarget; // 橡皮泥保留 ~62% 饱满捏痕，假水保留 ~32% 柔软留痕
      let activeFlow = 0;

      for (const cp of this.clayParts) {
        const ld = cp.liveDisp;
        const cd = cp.clayDisp;
        const len = ld.length;
        for (let i = 0; i < len; i++) {
          const lv = ld[i];
          if (Math.abs(lv) > 0.0004) {
            ld[i] = lv * liveDecay;
            activeFlow = 1;
          } else if (lv !== 0) {
            ld[i] = 0;
            activeFlow = 1;
          }

          // 塑性层超过柔和留痕阈值时极其缓慢温柔地恢复一点厚实体积，保留泥团饱满感！
          const cv = cd[i];
          const absCv = Math.abs(cv);
          const cap = core.maxPlasticDisp * keepFloor;
          if (absCv > cap) {
            cd[i] = Math.sign(cv) * (cap + (absCv - cap) * clayRelax);
            activeFlow = 1;
          } else if (this.coreType === 'slime' && absCv > 0.004) {
            cd[i] = cv * Math.exp(-dt * 0.25);
            activeFlow = 1;
          }
        }
      }
      if (activeFlow) {
        this._meshDirty = true;
      }
    }

    // 6. 写入变形后的软泥网格 & 实时同步全部 3D 曲面大蜡板
    if (this._meshDirty) {
      this._applyClayToMeshes(false);
    }
    this._syncAllPlates(dt);
  }
}
