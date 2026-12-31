import * as THREE from 'three';
import { WAX_COLORS, LAYER_LABELS, getWaxColorDef } from './wax.js';

/**
 * 豆兵「脆皮版」完全独立底层物理 & 真·3D 刚性曲面大板块碎壳引擎
 *
 * 与 Q弹版彻底解耦，专门还原真实“冰墩墩脆皮豆兵”的物理与碎壳机制：
 * 1. 【独立 Z 轴前后夹压 + XY 平面撑开塑性引擎】：
 *    - 模拟双手托背 + 双拇指正面按压：沿当前相机视线方向（深度轴）前后对向压薄，
 *      同时按体积守恒在垂直于视线的 XY 平面大幅撑宽、摊开、挤压成扁泥饼；
 *    - 任意点单指按压也采用“正反面夹捏 + 局部四向撑开”力学，按肚子先爆肚子、按帽子先爆帽子，
 *      翻到背面继续捏爆红屁股；
 *    - 支持手机端双指直接在豆兵上夹捏（Pinch Squeeze）与「双手压爆」大招。
 * 2. 【真·3D Voronoi 刚性曲面大板块碎壳】：
 *    - 启动时将豆兵表面精确按 Voronoi 多边形平面裁剪成 ~42 块指甲盖大小的“一级大板块”，
 *      每块大板块再内嵌 2~3 块“二级中板块”（共 ~108 块独立 3D 带厚度弯曲硬壳！）；
 *    - 未裂时：全部无缝紧贴包覆豆兵，呈现饱满雾面奶白/粉/黄/蓝/晶透厚蜡壳；
 *    - 初次压裂：整片大板块直接与邻居断开，随底层软泥向 XY 撑开而拉开巨大裂口，
 *      立刻露出底下鲜红/深黑哑光真软泥！同时刚性大板块在边缘自然向外翻翘；
 *    - 二次揉捏：大板块一分为二/三裂成中块贴泥错位，同时被撬松的大片曲面蜡壳直接
 *      脱离软泥、受重力翻滚往下掉，啪嗒落到下方桌面上真实堆积！
 */

export const CRISPY_CORES = {
  clay: {
    label: '橡皮泥',
    softness: 1.0,
    zFlattenPower: 1.0,
    xySpreadPower: 1.05,
    flowBackRate: 0.0,     // 橡皮泥永久保持捏扁/凹陷造型，绝不 Q 弹回弹！
    smoothPasses: 1,
    roughness: 0.86,       // 真实哑光磨砂彩泥感（与半透光泽硬蜡壳强烈反差！）
    clearcoat: 0.0,
    sheen: 0.06,
  },
  slime: {
    label: '假水',
    softness: 1.24,
    zFlattenPower: 1.15,
    xySpreadPower: 1.18,
    flowBackRate: 0.22,    // 假水更湿软黏柔，松手后极慢自流平，依然零 Q 弹乱抖
    smoothPasses: 2,
    roughness: 0.34,
    clearcoat: 0.62,
    sheen: 0.03,
  },
};

// ============================================================================
// 工具：精确 3D 半空间裁剪三角形（用于生成无锯齿、刀切般锐利的 Voronoi 多边形大板块！）
// ============================================================================
function clipPolygonByPlane(poly, planePoint, planeNormal) {
  // 保留满足 (p - planePoint) · planeNormal <= 0 的一侧（即更靠近当前种子的半空间）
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

/**
 * 将一片裁剪好的局部曲面多边形集合挤出为带真实内外表面 + 白色断裂侧壁厚度的 BufferGeometry
 * 局部坐标以 anchorPos 为原点，并存入 outerMask / normals 供蘸蜡层数变化时实时改厚度！
 */
function buildThickCurvedPlateGeometry(triList, anchorPos, baseThickness) {
  // triList: Array of [ {p, n}, {p, n}, {p, n} ]（世界/局部未归零坐标）
  // 1. 合并空间重合顶点，便于自动识别边界半边以缝合侧壁！
  const verts = []; // { localP, n }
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

  // 2. 找出边界有向半边（只被单个三角形使用的半边 -> 需要沿厚度方向拉出实心侧壁！）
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

  // 3. 拼装：外曲面（丝滑曲面法线）+ 内曲面 + 实心硬朗厚侧壁（锐利断口法线）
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

  // 外表面：直接使用豆兵的光滑表面法线，完整态如烤瓷糖衣般丝滑零折面！
  for (const [a, b, c] of faces) {
    pushVertex(verts[a], true, false, verts[a].n);
    pushVertex(verts[b], true, false, verts[b].n);
    pushVertex(verts[c], true, false, verts[c].n);
  }
  const outerVertexCount = faces.length * 3;
  // 内表面（反向法线）
  const negN = new THREE.Vector3();
  for (const [a, b, c] of faces) {
    pushVertex(verts[a], false, true, negN.copy(verts[a].n).negate());
    pushVertex(verts[c], false, true, negN.copy(verts[c].n).negate());
    pushVertex(verts[b], false, true, negN.copy(verts[b].n).negate());
  }
  // 实心厚侧壁（锐利断口平面法线，破壳瞬间硬边高光极其立体！）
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
  // 初始完整未裂时仅画外曲面，杜绝半透侧壁内部拼接线；破壳瞬间解锁全厚度断面侧壁！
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
// 3D 温热融化蜡锅（保持秀气高颜值陶瓷金边小锅，整只豆兵居中不裁顶）
// ============================================================================
class DippingPot3D {
  constructor(scene) {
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

  hideImmediately() {
    this.visibility = 0;
    this.group.visible = false;
  }

  update(dt, targetVisible) {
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
    this.group.scale.set(sc, sc, sc);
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
// 脆皮版完全独立物理与真·3D 大板块碎壳引擎
// ============================================================================
export class CrispyDoubingEngine {
  constructor(scene, renderer, rootGroup, partsRef, soundEngine, callbacks = {}) {
    this.scene = scene;
    this.renderer = renderer;
    this.root = rootGroup;
    this.parts = partsRef; // 引用统一局部坐标下已对齐 Y=0 的网格部件数组
    this.bodyPart = this.parts.find((p) => p.partType === 'body') || this.parts[0];
    this.sound = soundEngine;
    this.callbacks = callbacks; // { onCrackPop, onStateChange }

    this.enabled = false;
    this.coreType = 'clay'; // 'clay'（橡皮泥）| 'slime'（假水）
    this.colorDef = WAX_COLORS[0];
    this.waxLayers = 0; // 0~5 层，由用户决定是否裹蜡及挂几层！
    this.currentThickness = 0.018;

    this.userScale = { brush: 1.0, softness: 1.0 };

    // 计算模型包围中心与高度
    let maxY = 1.77;
    const bp = this.bodyPart.restPos;
    for (let i = 1; i < bp.length; i += 3) {
      if (bp[i] > maxY) maxY = bp[i];
    }
    this.height = maxY;
    this.center = new THREE.Vector3(0, maxY * 0.5, 0);

    // 独立塑性软泥状态（绝不复用 Q弹版的弹簧跳跃！）
    // 每个部件保存当前塑性位移 clayDisp + 临时手部跟随位移 liveDisp
    this.clayParts = this.parts.map((part) => ({
      part,
      clayDisp: new Float32Array(part.count * 3),
      smoothScratch: new Float32Array(part.count * 3),
    }));
    this.remolding = false;

    // 整体 Z 轴（相机视线深度轴）前后夹扁状态！
    // 支持玩家从任意角度（正面/侧面/背面）旋转后夹扁！
    this.globalFlatten = 0;           // 当前累计前后夹扁程度 [0 .. 0.62]
    this.flattenAxis = new THREE.Vector3(0, 0, 1); // 夹扁轴（当前观察者面向的深度轴）
    this.holdSqueeze = false;         // 按住「双手压爆」大招
    this.squeezeTimer = 0;
    this.pinchActive = false;         // 手机双指直接夹捏豆兵！
    this.pinchLastSpan = 0;
    this.activePress = null;          // 单指/鼠标正面按压 + 背面托住对向夹捏状态

    // 蘸蜡动画偏移与结壳闪光
    this.dipOffsetY = 0;
    this.dipTiltZ = 0;
    this.solidifyFlash = 0;
    this.dipState = null;

    // 3D 融化蜡锅
    this.pot = new DippingPot3D(scene);

    // 真·3D 刚性曲面大板块碎壳系统
    this.platesGroup = new THREE.Group();
    this.platesGroup.name = 'Crispy_3D_Wax_Plates';
    this.scene.add(this.platesGroup); // 挂在世界空间，方便脱离豆兵后直接自由落体掉到桌面上！

    this.primaryGroups = []; // ~42 块一级大板块（每块包含 2~3 个子板块）
    this.subPlates = [];     // ~108 块独立 3D 曲面硬壳 Mesh
    this.smoothIntactShells = []; // 未破区域：极少量小手小脚完整外衣
    this.waxMaterial = null;
    this.brokenPrimaryCount = 0;
    this.fallenPlateCount = 0;

    this._initVoronoiWaxPlates();
  }

  // ==========================================================================
  // 一、初始化：将豆兵表面精确切分成 ~42 块大板块（内含 ~108 块带厚度 3D 曲面子壳）
  // ==========================================================================
  _initVoronoiWaxPlates() {
    // 1. 创建高质感半透雾面硬蜡材质（完美复刻视频「冰墩墩版豆兵」的雾面奶白/粉嫩硬壳！）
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

    // 预计算静止法线数组
    const restNormals = new Float32Array(vCount * 3);
    for (let i = 0; i < vCount; i++) {
      restNormals[i * 3] = normAttr.getX(i);
      restNormals[i * 3 + 1] = normAttr.getY(i);
      restNormals[i * 3 + 2] = normAttr.getZ(i);
    }

    // 2. 在豆兵表面均匀播撒 42 个一级大板块种子点（类似指甲盖大小的大块曲面蛋壳！）
    //    采用最远点采样（Farthest Point Sampling），保证每块大蜡板尺寸极其均匀饱满！
    const PRIMARY_COUNT = 42;
    const primarySeeds = [];
    // 用固定伪随机确保每次布局美观自然、大小均衡
    let seedRng = 20261231;
    const rand = () => {
      seedRng = (seedRng * 1664525 + 1013904223) >>> 0;
      return seedRng / 4294967296;
    };

    const sampleVerts = [];
    for (let i = 0; i < vCount; i += 3) {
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
        // 加一点自然随机扰动让板块呈有机不规则多边形而不是死板网格
        const score = minDist2[j] * (0.86 + rand() * 0.28);
        if (score > farD2) {
          farD2 = score;
          farIdx = j;
        }
      }
      pickIdx = farIdx;
    }

    // 3. 每个一级大板块内部再派生 2~3 个二级子块种子（用于视频里“大块继续揉成中块”！）
    const subSeeds = []; // { pos, primaryId }
    for (let pid = 0; pid < PRIMARY_COUNT; pid++) {
      const pPos = primarySeeds[pid];
      // 找到该一级大板块归属的样本顶点范围，在里面选 2~3 个自然分散的子点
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
    // 为每个一级大板块预计算最近邻一级种子列表，以及每个子块预计算最近邻子种子列表（裁剪超快！）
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

    // 4. 遍历豆兵主体全部三角形，精准按二级 Voronoi 单元进行平面裁剪归属！
    //    先用一级种子快速筛出该三角形可能触及的 1~3 个一级大板块，再在对应二级子块内裁剪！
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

      // 找出三个顶点及重心各自最近 2 个一级种子，彻底杜绝 Voronoi 三重点针孔！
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

      // 将三角形精准裁剪给命中的每个一级大板块，再细分裁剪给其内部的二级子块！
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

    // 5. 为每个一级大板块与二级子块构造刚体锚点（绑定到软泥表面最近顶点 + 切线坐标系）与厚实 3D Mesh！
    const findAnchorTri = (targetPt) => {
      // 找到距离 targetPt 最近的豆兵网格顶点，以及它周围 2 个不共线邻居用来实时解算软泥表面旋转！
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
      // 构造稳定局部切线轴 t1, t2
      const upRef = Math.abs(n0.y) > 0.88 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const t1 = new THREE.Vector3().crossVectors(upRef, n0).normalize();
      const t2 = new THREE.Vector3().crossVectors(n0, t1).normalize();
      const restBasis = new THREE.Matrix4().makeBasis(t1, t2, n0);
      const restQuat = new THREE.Quaternion().setFromRotationMatrix(restBasis);
      const invRestQuat = restQuat.clone().invert();
      return { vertIdx: bestIdx, restPos: p0, restNormal: n0, restQuat, invRestQuat };
    };

    // 构建一级大板块控制对象
    this.primaryGroups = [];
    for (let pid = 0; pid < PRIMARY_COUNT; pid++) {
      const anchor = findAnchorTri(primarySeeds[pid]);
      this.primaryGroups.push({
        id: pid,
        anchor,
        state: 'intact', // 'intact' | 'cracked' | 'shattered'
        strain: 0,
        peelLift: 0,     // 破壳翘起抬升量
        peelTiltAxis: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
        peelAngle: 0,    // 刚性大板块向外翻翘角（复刻视频轮廓翘起大片硬壳！）
        targetPeelAngle: 0,
        subIds: [],
        currWorldPos: anchor.restPos.clone(),
        currWorldQuat: new THREE.Quaternion(),
      });
    }

    // 构建二级子块 3D 硬壳 Mesh
    this.subPlates = [];
    for (let sid = 0; sid < totalSubs; sid++) {
      const tris = subTriangles[sid];
      if (tris.length === 0) continue;

      // 计算本子块真实质心作为锚点
      const centroid = new THREE.Vector3();
      let cnt = 0;
      for (const tri of tris) {
        for (const v of tri) {
          centroid.add(v.p);
          cnt++;
        }
      }
      centroid.divideScalar(Math.max(1, cnt));
      const anchor = findAnchorTri(centroid);
      const geo = buildThickCurvedPlateGeometry(tris, anchor.restPos, this.currentThickness);
      if (!geo) continue;

      const mesh = new THREE.Mesh(geo, this.waxMaterial);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.platesGroup.add(mesh);

      const pid = subSeeds[sid].primaryId;
      const pGroup = this.primaryGroups[pid];
      // 计算该子块相对其一级大板块锚点的刚体偏移（在未二次碎裂时，整块大板块严丝合缝一起动！）
      const relPos = anchor.restPos.clone().sub(pGroup.anchor.restPos);

      const subObj = {
        id: this.subPlates.length,
        primaryId: pid,
        mesh,
        geo,
        anchor,
        relPosInPrimary: relPos,
        // 状态：'bound_primary'（随大板块整体动）| 'attached_sub'（已二次碎裂成中块贴在软泥上）| 'falling'（脱离往下掉！）| 'landed'（已落桌堆积！）
        state: 'bound_primary',
        subPeelAxis: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
        subPeelAngle: 0,
        targetSubPeelAngle: 0,
        subLift: 0,
        // 自由落体物理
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

    // 6. 给小手和小脚也套上轻量贴合蜡壳（大压爆时一并隐去或微裂），让完整裹蜡豆兵浑然一体！
    for (const part of this.parts) {
      if (part.partType !== 'hand' && part.partType !== 'foot') continue;
      const geo = part.mesh.geometry.clone();
      const posAttr = geo.attributes.position;
      const normAttrL = geo.attributes.normal;
      posAttr.setUsage(THREE.DynamicDrawUsage);
      // 补齐白色顶点色以共享 waxMaterial
      const colors = new Float32Array(part.count * 3).fill(0.96);
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const m = new THREE.Mesh(geo, this.waxMaterial);
      m.visible = false;
      m.receiveShadow = true;
      this.root.add(m);
      this.smoothIntactShells.push({ part, mesh: m, posAttr, normAttr: normAttrL });
    }
  }

  // ==========================================================================
  // 二、模式配置、蘸蜡、选色、去蜡与重塑 API
  // ==========================================================================

  setEnabled(flag) {
    this.enabled = !!flag;
    if (!this.enabled) {
      this.dipState = null;
      this.holdSqueeze = false;
      this.activePress = null;
      this.pinchActive = false;
      this.dipOffsetY = 0;
      this.dipTiltZ = 0;
      this.pot.hideImmediately();
      this.platesGroup.visible = false;
      for (const s of this.smoothIntactShells) s.mesh.visible = false;
      // 切回 Q弹版前把豆兵顶点柔和交还给 Q弹版
      this._resetClayImmediate();
    } else {
      this.platesGroup.visible = this.waxLayers > 0;
      this._applyWaxVisualStyle();
      this._syncWaxVisibility();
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
    const t = (lv - 1) / 4; // 0 .. 1
    // 参考视频里的“冰墩墩版豆兵”：厚实饱满的半透雾面奶白/粉/黄/蓝硬蜡壳，
    // 1层薄雾清透，5层饱满奶润（依然隐约可见豆兵大眼和鸭嘴！）
    const opacity = THREE.MathUtils.lerp(this.colorDef.baseOpacity + 0.08, Math.min(0.86, this.colorDef.maxOpacity + 0.06), t);
    this.waxMaterial.color.setHex(this.colorDef.tint);
    this.waxMaterial.opacity = opacity;
    this.waxMaterial.roughness = Math.max(0.10, this.colorDef.roughness);
    this.waxMaterial.clearcoat = this.colorDef.clearcoat;
    this.waxMaterial.emissive.setHex(this.colorDef.tint);
    this.waxMaterial.emissiveIntensity = Math.max(0, this.solidifyFlash) * 0.35;

    // 随层数真实增厚每一片 3D 刚性硬壳的物理壁厚！（1层 0.014 → 5层 0.044，断口肉眼厚实震撼！）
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

  /** 将所有 3D 硬蜡板块重置回无缝完整贴合状态（新蘸一层热蜡修复覆盖！） */
  _repairAllPlates() {
    this.brokenPrimaryCount = 0;
    this.fallenPlateCount = 0;
    for (const pg of this.primaryGroups) {
      pg.state = 'intact';
      pg.strain = 0;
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

  /** 获取当前蜡壳完整度 [0..1] */
  getIntegrity() {
    if (this.waxLayers <= 0 || this.primaryGroups.length === 0) return 0;
    let score = 0;
    for (const pg of this.primaryGroups) {
      if (pg.state === 'intact') {
        score += 1.0;
      } else if (pg.state === 'cracked') {
        score += 0.45;
      } else {
        // shattered：按还没掉落的残余子块计一点点余量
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

  /** 点击「蘸一层蜡」：如果已满5层但碎了，自动回锅补蜡恢复全新5层厚壳！ */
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
    // 回锅蘸蜡前顺手稍微揉圆一下，或者如果压太扁自动平滑回弹一点方便完美重新裹壳
    if (this.globalFlatten > 0.12 || integrity < 0.95) {
      this.remolding = true;
    }

    this.dipState = { t: 0, dippedSoundPlayed: false, applied: false, queued: 0 };
    this._notifyState();
    return true;
  }

  /** 跳过蘸蜡动画直接设层数（供自动化验收或快捷切换） */
  setLayersImmediate(layers) {
    this.dipState = null;
    this.dipOffsetY = 0;
    this.dipTiltZ = 0;
    this.pot.hideImmediately();
    this.waxLayers = Math.max(0, Math.min(5, Math.round(layers)));
    this._repairAllPlates();
    this._notifyState();
  }

  /** 揉圆重塑：把压扁成泥饼的豆兵丝滑揉回圆滚滚原样，并清扫桌面掉下来的旧蜡块 */
  remold() {
    this.remolding = true;
    this.holdSqueeze = false;
    this.activePress = null;
    this.pinchActive = false;
    // 如果所有蜡壳已经碎掉/掉落，把掉在桌上的旧碎块清扫掉，让画面清爽准备下一轮！
    if (this.waxLayers > 0 && this.getIntegrity() < 0.96) {
      for (const sp of this.subPlates) {
        if (sp.state === 'falling' || sp.state === 'landed') {
          sp.mesh.visible = false;
        }
      }
    }
    this._notifyState();
  }

  _resetClayImmediate() {
    this.remolding = false;
    this.globalFlatten = 0;
    for (const cp of this.clayParts) {
      cp.clayDisp.fill(0);
    }
    this.root.position.y = 0;
    this.root.rotation.z = 0;
  }

  // ==========================================================================
  // 三、核心交互：前后 Z 轴对向夹捏、双指捏合挤压、底部「双手压爆」
  // ==========================================================================

  /**
   * 单指 / 鼠标左键按住豆兵某一处：
   * 模拟视频中“背面手掌托住 + 正面大拇指沿镜头方向（Z轴）往里狠按并把四周软泥向外撑开”！
   */
  beginPointPress(worldPoint, cameraForwardDir) {
    if (!this.enabled || this.isDipping()) return null;
    this.remolding = false;

    const invRoot = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const localPt = worldPoint.clone().applyMatrix4(invRoot);
    // 压入方向 = 相机朝向豆兵内部的深度方向（即视频里的 Z 轴压扁方向！）
    const pressDir = cameraForwardDir.clone().normalize();
    // 记录当前观察轴作为全局微夹扁方向
    this.flattenAxis.copy(pressDir);

    // 计算按压点附近是否有未破的完整大蜡板
    const nearestIntact = this._countNearbyIntactPlates(localPt, 0.44);
    const breakThreshold = 0.04 + (this.waxLayers - 1) * 0.045;

    this.activePress = {
      localCenter: localPt.clone(),
      worldPoint: worldPoint.clone(),
      pressDir,
      holdTime: 0,
      stress: 0,
      breakThreshold,
      hasIntactCover: this.waxLayers > 0 && nearestIntact > 0,
      crackedOnThisPress: false,
      sweepDist: 0,
      lastLocal: localPt.clone(),
    };

    if (this.activePress.hasIntactCover) {
      // 刚顶住厚壳：发出清脆预裂咯吱声，等待越过阈值轰然裂开大片蜡板！
      this.sound.playWaxStrain(this.waxLayers);
    } else {
      // 裸泥或已破区域：直接按进软泥里
      this.sound.playPuttyPoke(this.coreType, 0.85);
      if (this.waxLayers > 0) {
        this._disturbAttachedPlatesNear(localPt, pressDir, 0.46, 0.55);
      }
    }

    return { hasIntactCover: this.activePress.hasIntactCover };
  }

  /**
   * 拖动更新：按住滑过豆兵不同部位，一路沿 Z 轴把软泥按扁撑宽，大片撕裂并撬落沿途硬蜡板块！
   */
  updatePointPress(newWorldPoint, dt, dragSpeed = 0.5) {
    if (!this.activePress || !this.enabled) return;
    const ap = this.activePress;
    const invRoot = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const localPt = newWorldPoint.clone().applyMatrix4(invRoot);
    const step = localPt.distanceTo(ap.lastLocal);

    ap.localCenter.lerp(localPt, Math.min(1, dt * 16));
    ap.worldPoint.copy(newWorldPoint);
    ap.lastLocal.copy(localPt);
    ap.sweepDist += step;

    if (ap.hasIntactCover) {
      ap.stress += step * 1.65;
      if (ap.stress >= ap.breakThreshold) {
        ap.hasIntactCover = false;
        ap.crackedOnThisPress = true;
        this._crackLargePlatesAround(ap.localCenter, ap.pressDir, 0.48, 1.0);
      }
    } else {
      // 一边把软泥前后按薄并往 XY 四周撑开，一边把沿途还没裂的新大板块大片撑裂、把已裂大块揉成中块并撬落往下掉！
      if (this.waxLayers > 0 && ap.sweepDist > 0.11) {
        ap.sweepDist = 0;
        if (this._countNearbyIntactPlates(ap.localCenter, 0.36) > 0) {
          this._crackLargePlatesAround(ap.localCenter, ap.pressDir, 0.44, 0.95);
        } else {
          this._disturbAttachedPlatesNear(ap.localCenter, ap.pressDir, 0.46, 0.65);
        }
      }
    }

    // 每次揉动同步播放闷实橡皮泥 / 假水内芯揉动声
    if (dragSpeed > 0.3) {
      this.sound.playPuttyRub(this.coreType, dragSpeed);
    }
  }

  endPointPress() {
    if (!this.activePress) return;
    const ap = this.activePress;
    // 哪怕用户是干脆利落地“啪”点按一下，只要按在薄壳上或快到阈值也顺势咔嚓裂开一大片，不让点击落空！
    if (ap.hasIntactCover && (this.waxLayers <= 2 || ap.holdTime > 0.04)) {
      this._crackLargePlatesAround(ap.localCenter, ap.pressDir, 0.46, 0.9);
    }
    this.activePress = null;
  }

  /**
   * 手机端真·双指夹捏挤压（两根手指落在豆兵上往内捏合 -> 沿当前镜头 Z 轴把整只豆兵越压越扁、大片撕裂爆壳！）
   */
  beginTwoFingerSqueeze(initialSpan, cameraForwardDir) {
    if (!this.enabled || this.isDipping()) return;
    this.remolding = false;
    this.activePress = null;
    this.pinchActive = true;
    this.pinchLastSpan = Math.max(10, initialSpan);
    this.flattenAxis.copy(cameraForwardDir).normalize();
    this.squeezeTimer = 0;
    if (this.waxLayers > 0 && this.getIntegrity() > 0.2) {
      this.sound.playWaxStrain(this.waxLayers);
    } else {
      this.sound.playPuttyPoke(this.coreType, 0.85);
    }
  }

  updateTwoFingerSqueeze(currentSpan, dt) {
    if (!this.pinchActive || !this.enabled) return;
    const delta = this.pinchLastSpan - currentSpan; // >0 代表双指向内夹紧！
    this.pinchLastSpan = currentSpan;

    // 无论两指向内捏合，还是双指按紧持续施力，都会不断把豆兵沿 Z 轴前后夹扁、XY 平面撑胖！
    const squeezeRate = Math.max(0.18, delta * 0.0045 + dt * 0.42);
    this._advanceGlobalZSqueeze(squeezeRate, dt);
  }

  endTwoFingerSqueeze() {
    this.pinchActive = false;
  }

  /**
   * 底部「双手压爆」大招（单手或电脑鼠标按住即可复刻视频里双手把豆兵沿正面 Z 轴压扁爆壳！）
   */
  setHoldSqueeze(active, cameraForwardDir) {
    if (!this.enabled || this.isDipping()) {
      this.holdSqueeze = false;
      return;
    }
    if (active) {
      this.remolding = false;
      this.flattenAxis.copy(cameraForwardDir).normalize();
      this.squeezeTimer = 0;
    }
    this.holdSqueeze = active;
  }

  /**
   * 推进一次“沿当前观察面 Z 轴把整只豆兵前后压薄 + XY 平面大幅撑胖”并大片撕裂、翻翘、脱落硬蜡壳！
   */
  _advanceGlobalZSqueeze(deltaAmount, dt) {
    const core = CRISPY_CORES[this.coreType];
    const soft = core.softness * this.userScale.softness;
    const prevFlat = this.globalFlatten;
    this.globalFlatten = Math.min(0.62, this.globalFlatten + deltaAmount * 0.62 * soft);
    const actualGain = this.globalFlatten - prevFlat;

    // 将前后 Z 轴压扁与 XY 平面适度体积守恒撑胖写入塑性位移（保持优雅构图，不撑爆顶栏！）
    if (actualGain > 0.0002) {
      const zAxis = this.flattenAxis;
      const cx = this.center.x, cy = this.center.y, cz = this.center.z;
      const xyExpand = actualGain * 0.40 * core.xySpreadPower;
      const zCompress = actualGain * 1.24 * core.zFlattenPower;

      for (const cp of this.clayParts) {
        const rp = cp.part.restPos;
        const cd = cp.clayDisp;
        const count = cp.part.count;
        for (let i = 0; i < count; i++) {
          const i3 = i * 3;
          const px = rp[i3] + cd[i3] - cx;
          const py = rp[i3 + 1] + cd[i3 + 1] - cy;
          const pz = rp[i3 + 2] + cd[i3 + 2] - cz;

          const dotZ = px * zAxis.x + py * zAxis.y + pz * zAxis.z;
          const rx = px - dotZ * zAxis.x;
          const ry = py - dotZ * zAxis.y;
          const rz = pz - dotZ * zAxis.z;

          let nx = cd[i3] - dotZ * zAxis.x * zCompress + rx * xyExpand;
          let ny = cd[i3 + 1] - dotZ * zAxis.y * zCompress + ry * xyExpand;
          let nz = cd[i3 + 2] - dotZ * zAxis.z * zCompress + rz * xyExpand;

          const mag = Math.hypot(nx, ny, nz);
          if (mag > 0.54) {
            const sc = 0.54 / mag;
            nx *= sc; ny *= sc; nz *= sc;
          }
          cd[i3] = nx; cd[i3 + 1] = ny; cd[i3 + 2] = nz;
        }
      }
    }

    // 随挤压推进定时引爆大片硬蜡壳撕裂 + 撬松大片往下掉！
    this.squeezeTimer += dt;
    if (this.waxLayers > 0 && this.squeezeTimer >= 0.14) {
      this.squeezeTimer = 0;
      this._triggerWaveCrackFromSqueeze();
    }
  }

  // ==========================================================================
  // 四、核心大板块破裂、二次裂成中块、大片直接剥落往下掉逻辑！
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
   * 撕裂按压点周围的一大片完整大板块（一次裂开 3~6 块指甲盖大的曲面硬蜡板！）
   */
  _crackLargePlatesAround(localPt, pressDir, radius, intensity = 1.0) {
    if (this.waxLayers <= 0) return;
    const r2 = radius * radius;
    const newlyCracked = [];

    // 挑出按压点正面及附近最受拉力的完整大板块
    const candidates = [];
    for (const pg of this.primaryGroups) {
      if (pg.state !== 'intact') continue;
      const d2 = pg.anchor.restPos.distanceToSquared(localPt);
      if (d2 < r2 * 1.45) {
        candidates.push({ pg, d2 });
      }
    }
    candidates.sort((a, b) => a.d2 - b.d2);

    // 每次按压爆开 3~6 块大板块（绝不是细碎小屑，而是视觉震撼的整片大裂块！）
    const crackQuota = Math.min(candidates.length, 3 + Math.floor(this.waxLayers * 0.6));
    for (let i = 0; i < crackQuota; i++) {
      const pg = candidates[i].pg;
      pg.state = 'cracked';
      this.brokenPrimaryCount++;
      // 距离中心近的大板块微微翘起翻边；靠轮廓边缘的翘得更明显（复刻视频 `01:24.5`！）
      pg.peelLift = 0.010 + Math.random() * 0.016 + this.waxLayers * 0.002;
      pg.targetPeelAngle = (0.12 + Math.random() * 0.28) * (0.75 + this.waxLayers * 0.08);
      newlyCracked.push(pg);
    }

    // 正中心的 1 块如果按得很深，甚至直接顺手让其中 1 片大块剥落往下掉！
    if (newlyCracked.length >= 2 && Math.random() < 0.58) {
      this._shatterAndDropFromPrimary(newlyCracked[0], pressDir, true);
    }

    if (newlyCracked.length > 0) {
      // 给按压点下方软泥立刻施加一次明显的 Z 轴向内塌陷 + XY 向外撑开，瞬间把刚裂开的大板块拉开大缝！
      this._applyLocalZSqueezeImprint(localPt, pressDir, 0.16 + this.waxLayers * 0.018, radius * 1.15);

      // 播放大片厚壳撕裂脆响！
      this.sound.playPlateCrack(this.waxLayers, intensity, newlyCracked.length);
      if (navigator.vibrate) {
        try { navigator.vibrate(Math.min(48, 14 + this.waxLayers * 6)); } catch {}
      }
      if (this.callbacks.onCrackPop) {
        const worldCenter = this.localToWorldPoint(localPt);
        this.callbacks.onCrackPop(worldCenter, this.waxLayers, 'major');
      }
      this._syncWaxVisibility();
      this._notifyState();
    }
  }

  /**
   * 揉捏已破区域：把大板块二次碎成 2~3 块中大曲面蜡片，并把撬松的大片直接剥落往下掉！
   */
  _disturbAttachedPlatesNear(localPt, pressDir, radius, chance = 0.6) {
    const r2 = radius * radius;
    let actionCount = 0;

    for (const pg of this.primaryGroups) {
      if (pg.anchor.restPos.distanceToSquared(localPt) > r2) continue;

      if (pg.state === 'cracked') {
        if (Math.random() < chance) {
          this._shatterAndDropFromPrimary(pg, pressDir, Math.random() < 0.65);
          actionCount++;
          if (actionCount >= 2) break;
        }
      } else if (pg.state === 'shattered') {
        // 已经碎成中块的，反复揉动就会一块块从软泥上脱落往下掉！
        for (const sid of pg.subIds) {
          const sp = this.subPlates[sid];
          if (sp.state === 'attached_sub' && Math.random() < chance * 0.55) {
            this._detachSubPlateToFall(sp, pressDir);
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

  /**
   * 将一块一级大板块裂成内部的 2~3 块中大子板块；如果 dropOne=true，顺便让其中 1 块大片直接脱离往下掉！
   */
  _shatterAndDropFromPrimary(pg, pressDir, dropOne = true) {
    pg.state = 'shattered';
    let dropped = false;
    for (let k = 0; k < pg.subIds.length; k++) {
      const sp = this.subPlates[pg.subIds[k]];
      if (sp.state === 'falling' || sp.state === 'landed') continue;
      if (dropOne && !dropped && (k === 0 || Math.random() < 0.5)) {
        this._detachSubPlateToFall(sp, pressDir);
        dropped = true;
      } else {
        sp.state = 'attached_sub';
        sp.subLift = 0.012 + Math.random() * 0.016;
        sp.targetSubPeelAngle = (0.14 + Math.random() * 0.34);
      }
    }
  }

  /**
   * 让一块真·3D 大曲面蜡壳直接脱离豆兵软泥，受重力大片翻滚往下掉并落到桌面上！
   */
  _detachSubPlateToFall(sp, pressDir) {
    if (sp.state === 'falling' || sp.state === 'landed') return;
    sp.state = 'falling';
    sp.dropSoundPlayed = false;
    this.fallenPlateCount++;

    // 从当前真实世界位姿起飞：沿法线轻轻弹开一点点然后主要受重力大片往下掉！（不炸飞到屏幕外！）
    const outDir = sp.anchor.restNormal.clone().applyQuaternion(this.root.quaternion).normalize();
    const sideJitter = new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).multiplyScalar(0.55);
    sp.vel.copy(outDir).multiplyScalar(0.45 + Math.random() * 0.45).add(sideJitter);
    sp.vel.y = 0.25 + Math.random() * 0.45; // 微微撬离一点，马上受重力往下落到桌面！

    sp.angVel.set(
      (Math.random() - 0.5) * 6.5,
      (Math.random() - 0.5) * 5.5,
      (Math.random() - 0.5) * 6.5
    );
  }

  /**
   * 「双手压爆 / 双指夹扁」时按当前面向观察者的正面波浪式撕裂大片蜡壳 + 陆续大片往下掉！
   */
  _triggerWaveCrackFromSqueeze() {
    const viewOut = this.flattenAxis.clone().negate(); // 朝向镜头的正面方向

    // 1. 优先撕裂面向镜头的完整大板块，让玩家亲眼看着一整面硬蜡咔嚓咔嚓分成大块拉开大缝！
    const intactFront = [];
    for (const pg of this.primaryGroups) {
      if (pg.state !== 'intact') continue;
      const facing = pg.anchor.restNormal.dot(viewOut);
      // 正面和边缘优先，但背面也会被背面手掌一起挤裂！
      const score = Math.abs(facing) * 0.8 + (facing > -0.1 ? 0.65 : 0.0) + Math.random() * 0.55;
      intactFront.push({ pg, score });
    }
    intactFront.sort((a, b) => b.score - a.score);

    if (intactFront.length > 0) {
      const burstNum = Math.min(intactFront.length, 3 + Math.floor(this.waxLayers * 0.5));
      for (let i = 0; i < burstNum; i++) {
        const pg = intactFront[i].pg;
        pg.state = 'cracked';
        this.brokenPrimaryCount++;
        pg.peelLift = 0.012 + Math.random() * 0.018;
        // 轮廓边缘翘得像花瓣一样张开，且正面最受力 1~2 块大蜡片立刻松动大片往下掉！
        const edgeBoost = 1.0 - Math.abs(pg.anchor.restNormal.dot(viewOut));
        pg.targetPeelAngle = (0.16 + edgeBoost * 0.36 + Math.random() * 0.16);
        if (i < 2 && Math.random() < 0.78) {
          this._shatterAndDropFromPrimary(pg, this.flattenAxis, true);
        }
      }
      this.sound.playPlateCrack(this.waxLayers, 1.05, burstNum);
      if (this.callbacks.onCrackPop) {
        const wp = this.localToWorldPoint(intactFront[0].pg.anchor.restPos);
        this.callbacks.onCrackPop(wp, this.waxLayers, 'major');
      }
      if (navigator.vibrate) {
        try { navigator.vibrate(Math.min(45, 14 + this.waxLayers * 6)); } catch {}
      }
      this._syncWaxVisibility();
      this._notifyState();
      return;
    }

    // 2. 如果所有大板块都已经裂开：继续挤压就会把大片持续裂成中块、成片往下掉！
    const crackedList = this.primaryGroups.filter((pg) => pg.state === 'cracked');
    if (crackedList.length > 0) {
      const pick = crackedList[Math.floor(Math.random() * crackedList.length)];
      this._shatterAndDropFromPrimary(pick, this.flattenAxis, true);
      this.sound.playWaxCrackle(this.waxLayers, 1.1, this.getIntegrity());
      this._syncWaxVisibility();
      this._notifyState();
      return;
    }

    // 3. 把剩余贴在泥上的中块陆续撬落往下掉！
    const attached = this.subPlates.filter((sp) => sp.state === 'attached_sub');
    if (attached.length > 10) {
      const pick = attached[Math.floor(Math.random() * attached.length)];
      this._detachSubPlateToFall(pick, this.flattenAxis);
      this.sound.playWaxCrackle(this.waxLayers, 0.9, this.getIntegrity());
      this._notifyState();
    }
  }

  /**
   * 核心局部对向夹捏形变：
   * 正面按压点沿 pressDir（相机深度 Z 轴）往里深凹，同时背面对应处也轻微对向托压变薄，
   * 并且垂直于 pressDir 的 XY 平面按体积守恒向外鼓胀撑开——这正是撑裂大片硬蜡壳的真正物理原因！
   */
  _applyLocalZSqueezeImprint(localCenter, pressDir, strength, radius) {
    const core = CRISPY_CORES[this.coreType];
    const soft = core.softness * this.userScale.softness;
    const rad = radius * this.userScale.brush;
    const inv2Sig2 = 1.0 / (2.0 * rad * rad);
    const maxD2 = rad * rad * 6.5;
    const cx = localCenter.x, cy = localCenter.y, cz = localCenter.z;
    const dxA = pressDir.x, dyA = pressDir.y, dzA = pressDir.z;
    const centerY = this.center.y;

    for (const cp of this.clayParts) {
      const rp = cp.part.restPos;
      const cd = cp.clayDisp;
      const count = cp.part.count;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const px = rp[i3] + cd[i3];
        const py = rp[i3 + 1] + cd[i3 + 1];
        const pz = rp[i3 + 2] + cd[i3 + 2];

        // 计算顶点相对按压点的位置，并拆分到“深度轴(Z)”与“正面平面(XY)”
        const ox = px - cx;
        const oy = py - cy;
        const oz = pz - cz;
        const depthProj = ox * dxA + oy * dyA + oz * dzA;
        // 垂直于按压深度的 XY 平面距离（圆柱穿透区域：连背面托住处一起前后夹薄！）
        const rx = ox - depthProj * dxA;
        const ry = oy - depthProj * dyA;
        const rz = oz - depthProj * dzA;
        const rPlanar2 = rx * rx + ry * ry + rz * rz;
        if (rPlanar2 > maxD2) continue;

        const wPlanar = Math.exp(-rPlanar2 * inv2Sig2);
        // 正面（靠近指尖）往里凹得最深，背面（托掌侧）也轻微向中轴收薄，形成真实“前后夹扁”！
        const centerDepth = (px - 0) * dxA + (py - centerY) * dyA + (pz - 0) * dzA;
        const squeezeSign = centerDepth <= 0 ? 1.0 : -0.42;
        const zPush = strength * soft * wPlanar * squeezeSign;

        // 体积守恒：按扁出来的泥肉沿 XY 径向往外挤出撑大！
        const rLen = Math.sqrt(rPlanar2) + 1e-4;
        const ringFactor = Math.min(1.0, rLen / (rad * 0.55)) * wPlanar;
        const xySpread = strength * soft * 0.58 * core.xySpreadPower * ringFactor;

        let nx = cd[i3] + dxA * zPush + (rx / rLen) * xySpread;
        let ny = cd[i3 + 1] + dyA * zPush + (ry / rLen) * xySpread;
        let nz = cd[i3 + 2] + dzA * zPush + (rz / rLen) * xySpread;

        const mag = Math.hypot(nx, ny, nz);
        if (mag > 0.62) {
          const sc = 0.62 / mag;
          nx *= sc; ny *= sc; nz *= sc;
        }
        cd[i3] = nx; cd[i3 + 1] = ny; cd[i3 + 2] = nz;
      }
    }
  }

  localToWorldPoint(localPt) {
    this.root.updateMatrixWorld(true);
    return localPt.clone().applyMatrix4(this.root.matrixWorld);
  }

  // ==========================================================================
  // 五、每帧更新：塑性软泥、3D 刚性大板块同步/翘起/自由落体落桌、3D 蜡锅动画
  // ==========================================================================

  _applyClayToMeshes(forceNormals = false) {
    for (const cp of this.clayParts) {
      const part = cp.part;
      const rp = part.restPos;
      const cd = cp.clayDisp;
      const out = part.posAttr.array;
      const count = part.count;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        let fx = rp[i3] + cd[i3];
        let fy = rp[i3 + 1] + cd[i3 + 1];
        let fz = rp[i3 + 2] + cd[i3 + 2];

        // 柔和贴地不穿地板（蘸蜡下沉时除外）
        if (this.dipOffsetY >= -0.02 && fy < 0.0) {
          const excess = -fy;
          fy = 0.0;
          const rh = Math.hypot(fx, fz) + 1e-5;
          fx += (fx / rh) * excess * 0.42;
          fz += (fz / rh) * excess * 0.42;
        }
        out[i3] = fx;
        out[i3 + 1] = fy;
        out[i3 + 2] = fz;
      }

      part.posAttr.needsUpdate = true;
      if (forceNormals || part.needsNormalUpdate) {
        part.mesh.geometry.computeVertexNormals();
      }
    }

    // 同步小手小脚完整蜡衣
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
        s.mesh.geometry.computeVertexNormals();
      }
    }
  }

  /**
   * 计算豆兵当前形变表面上某个锚点的世界坐标与表面朝向四元数
   */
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

    // 转至世界空间（含蘸蜡升降 dipOffsetY & dipTiltZ）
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

    // 1. 先更新所有一级大板块的当前世界位姿（含破壳翻翘动画！）
    for (const pg of this.primaryGroups) {
      this._sampleDeformedAnchor(pg.anchor, tmpPos, tmpQuat, tmpNorm);
      pg.peelAngle += (pg.targetPeelAngle - pg.peelAngle) * Math.min(1, dt * 11);

      if (pg.state === 'intact') {
        pg.currWorldPos.copy(tmpPos);
        pg.currWorldQuat.copy(tmpQuat);
      } else {
        // 破壳后的刚性大板块：解锁厚实断口侧壁与内壁，并沿表面法线抬起翻翘！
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

    // 2. 更新全部 ~108 块独立 3D 曲面子蜡壳（合体 / 贴泥中块 / 大片自由落体落桌！）
    const floorY = 0.015 + this.currentThickness * 0.5;
    for (const sp of this.subPlates) {
      if (!sp.mesh.visible) continue;

      if (sp.state === 'bound_primary') {
        // 严丝合缝跟随所属一级大板块作为一个整块大片运动！
        const pg = this.primaryGroups[sp.primaryId];
        tmpPos.copy(sp.relPosInPrimary).applyQuaternion(pg.currWorldQuat).add(pg.currWorldPos);
        sp.pos.copy(tmpPos);
        sp.quat.copy(pg.currWorldQuat);
        sp.mesh.position.copy(sp.pos);
        sp.mesh.quaternion.copy(sp.quat);
      } else if (sp.state === 'attached_sub') {
        // 已二次分裂为中大曲面块：独立贴附在软泥各自位置上，彼此随软泥撑开大缝 + 独立微翘！
        this._sampleDeformedAnchor(sp.anchor, tmpPos, tmpQuat, tmpNorm);
        sp.subPeelAngle += (sp.targetSubPeelAngle - sp.subPeelAngle) * Math.min(1, dt * 11);
        peelQuat.setFromAxisAngle(sp.subPeelAxis, sp.subPeelAngle);

        sp.pos.copy(tmpPos).addScaledVector(tmpNorm, sp.subLift);
        sp.quat.copy(tmpQuat).multiply(peelQuat);
        sp.mesh.position.copy(sp.pos);
        sp.mesh.quaternion.copy(sp.quat);
      } else if (sp.state === 'falling') {
        // 大片曲面蜡壳脱离豆兵，重力真实翻滚往下掉，落桌啪嗒弹一下稳稳躺平！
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
        // 落到桌面的大片碎蜡安静躺平留存作为战利品（仅轻轻贴平桌面，不消失！）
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

  update(rawDt) {
    if (!this.enabled) return;
    const dt = Math.min(0.033, Math.max(0.001, rawDt));
    let meshDirty = false;

    // 1. 蘸蜡 3D 锅与浸没动画状态机
    if (this.dipState) {
      const ds = this.dipState;
      ds.t += dt;
      let keepPotVisible = true;

      if (ds.t < 0.22) {
        const u = ds.t / 0.22;
        this.dipOffsetY = (1 - Math.pow(1 - u, 3)) * 0.74;
        this.dipTiltZ = 0;
      } else if (ds.t < 0.50) {
        const u = (ds.t - 0.22) / 0.28;
        const ease = u * u * (3 - 2 * u);
        this.dipOffsetY = THREE.MathUtils.lerp(0.74, 0.10, ease);
        this.dipTiltZ = Math.sin(u * Math.PI) * 0.05;
        if (u > 0.35 && !ds.dippedSoundPlayed) {
          ds.dippedSoundPlayed = true;
          this.pot.triggerRipple();
          this.sound.playWaxDip();
        }
      } else if (ds.t < 0.78) {
        const u = (ds.t - 0.50) / 0.28;
        const ease = u * u * (3 - 2 * u);
        this.dipOffsetY = THREE.MathUtils.lerp(0.10, 0.72, ease);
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
        this.dipOffsetY = 0.72;
      } else if (ds.t < 1.04) {
        const u = (ds.t - 0.78) / 0.26;
        const ease = u * u * (3 - 2 * u);
        this.dipOffsetY = THREE.MathUtils.lerp(0.72, 0.0, ease);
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

    // 结壳柔光淡出
    if (this.solidifyFlash > 0) {
      this.solidifyFlash = Math.max(0, this.solidifyFlash - dt * 2.5);
      this.waxMaterial.emissiveIntensity = this.solidifyFlash * 0.35;
    }

    // 2. 揉圆重塑动画
    if (this.remolding) {
      const relax = Math.exp(-dt * 9.0);
      this.globalFlatten *= relax;
      let maxAbs = this.globalFlatten;
      for (const cp of this.clayParts) {
        const cd = cp.clayDisp;
        for (let i = 0; i < cd.length; i++) {
          cd[i] *= relax;
          const a = Math.abs(cd[i]);
          if (a > maxAbs) maxAbs = a;
        }
      }
      meshDirty = true;
      if (maxAbs < 0.0015) {
        this.globalFlatten = 0;
        for (const cp of this.clayParts) cp.clayDisp.fill(0);
        this.remolding = false;
      }
    }

    // 3. 持续单指正面 Z 轴按压（先顶壳蓄力 -> 咔嚓裂开大片硬壳 -> 持续按扁撑开软泥！）
    if (this.activePress) {
      const ap = this.activePress;
      ap.holdTime += dt;
      if (ap.hasIntactCover) {
        ap.stress += dt * 1.05;
        // 顶壳蓄力期间仅产生极微小的硬顶凹感
        this._applyLocalZSqueezeImprint(ap.localCenter, ap.pressDir, dt * 0.05, 0.34);
        meshDirty = true;
        if (ap.stress >= ap.breakThreshold) {
          ap.hasIntactCover = false;
          ap.crackedOnThisPress = true;
          this._crackLargePlatesAround(ap.localCenter, ap.pressDir, 0.48, 1.0);
        }
      } else {
        // 已破壳或纯裸泥：持续沿 Z 轴前后夹压 + XY 平面向外摊开软泥！
        this._applyLocalZSqueezeImprint(ap.localCenter, ap.pressDir, dt * 0.48, 0.48);
        meshDirty = true;
      }
    }

    // 4. 底部「双手压爆」大招：持续沿当前观察方向 Z 轴把整只豆兵压扁成大饼 + 大片撕裂掉落！
    if (this.holdSqueeze) {
      this._advanceGlobalZSqueeze(dt * 0.72, dt);
      meshDirty = true;
    }

    // 5. 假水内芯专属：松手后极其缓慢柔和自流平（绝不 Q 弹乱抖！）
    const flowRate = CRISPY_CORES[this.coreType].flowBackRate;
    if (flowRate > 0 && !this.remolding && !this.activePress && !this.holdSqueeze && !this.pinchActive) {
      const decay = Math.exp(-dt * flowRate);
      this.globalFlatten *= decay;
      for (const cp of this.clayParts) {
        const cd = cp.clayDisp;
        for (let i = 0; i < cd.length; i++) {
          cd[i] *= decay;
        }
      }
      meshDirty = true;
    }

    if (meshDirty) {
      this._applyClayToMeshes(true);
    }

    // 6. 同步所有 3D 大板块曲面硬蜡壳与掉落桌面上的碎片
    this._syncAllPlates(dt);
  }
}
