import * as THREE from 'three';

/**
 * 豆兵脆皮挂蜡视觉与交互系统（Wax Shell + Procedural Cracks + 3D Shards + 3D Dipping Pot）
 *
 * 包含四大核心组件：
 * 1. 多色蜡壳配色库（奶白 / 冰透 / 草莓粉 / 奶油黄 / 薄荷蓝），用户自由选色 & 自选是否挂蜡
 * 2. 贴身动态蜡壳网格：随豆兵软体顶点实时变形，随层数 (1~5) 肉眼可见变厚，
 *    搭配 1024x1024 实时程序化裂纹贴图（Color + Bump + Alpha）呈现冰裂纹与碎壳翻边
 * 3. 3D 碎蜡片粒子（InstancedMesh）：破壳瞬间爆射飞溅、落桌弹跳后优雅淡出
 * 4. 3D 温热融化蜡锅：点击蘸蜡时优雅升起、豆兵浸入泛起波纹、提起滴落蜡珠凝固结壳
 */

export const WAX_COLORS = [
  {
    key: 'cream',
    label: '奶白蜡',
    swatch: '#fff4e0',
    hex: '#fff4e2',
    tint: 0xfff3de,
    crackEdge: '#ffffff',
    crackDark: '#d8c5a8',
    baseOpacity: 0.42,
    maxOpacity: 0.78,
    roughness: 0.22,
    clearcoat: 0.95,
  },
  {
    key: 'crystal',
    label: '冰糖透',
    swatch: '#e8f6ff',
    hex: '#eef8ff',
    tint: 0xedf8ff,
    crackEdge: '#ffffff',
    crackDark: '#a6c8dc',
    baseOpacity: 0.24,
    maxOpacity: 0.52,
    roughness: 0.10,
    clearcoat: 1.0,
  },
  {
    key: 'strawberry',
    label: '草莓粉',
    swatch: '#ffb8ca',
    hex: '#ffc2d1',
    tint: 0xffbfd0,
    crackEdge: '#fff2f6',
    crackDark: '#d47c94',
    baseOpacity: 0.40,
    maxOpacity: 0.76,
    roughness: 0.20,
    clearcoat: 0.96,
  },
  {
    key: 'butter',
    label: '奶油黄',
    swatch: '#ffe18d',
    hex: '#ffe59c',
    tint: 0xffe396,
    crackEdge: '#fffbe8',
    crackDark: '#cfa652',
    baseOpacity: 0.40,
    maxOpacity: 0.76,
    roughness: 0.21,
    clearcoat: 0.95,
  },
  {
    key: 'mint',
    label: '薄荷蓝',
    swatch: '#aee8e0',
    hex: '#b8ece5',
    tint: 0xb2eae2,
    crackEdge: '#f2fffe',
    crackDark: '#6caea6',
    baseOpacity: 0.40,
    maxOpacity: 0.75,
    roughness: 0.20,
    clearcoat: 0.96,
  },
];

export function getWaxColorDef(key) {
  return WAX_COLORS.find((c) => c.key === key) || WAX_COLORS[0];
}

export const LAYER_LABELS = [
  '无蜡 · 纯泥',
  '1层 · 薄脆糖衣',
  '2层 · 轻酥蜡膜',
  '3层 · 经典脆皮',
  '4层 · 浓郁厚蜡',
  '5层 · 爆脆厚壳',
];

/**
 * 确定性伪随机，用来给破碎的蜡壳表面生成成片微翘感
 */
function hash3(x, y, z) {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * 动态程序化裂纹画布管理器（Color + Bump + Alpha 三通道实时绘制）
 */
class ProceduralCrackCanvas {
  constructor(size = 1024) {
    this.size = size;

    this.colorCanvas = document.createElement('canvas');
    this.colorCanvas.width = size;
    this.colorCanvas.height = size;
    this.cCtx = this.colorCanvas.getContext('2d');

    this.bumpCanvas = document.createElement('canvas');
    this.bumpCanvas.width = size;
    this.bumpCanvas.height = size;
    this.bCtx = this.bumpCanvas.getContext('2d');

    this.alphaCanvas = document.createElement('canvas');
    this.alphaCanvas.width = size;
    this.alphaCanvas.height = size;
    this.aCtx = this.alphaCanvas.getContext('2d');

    this.colorTex = new THREE.CanvasTexture(this.colorCanvas);
    this.colorTex.colorSpace = THREE.SRGBColorSpace;
    this.colorTex.wrapS = THREE.RepeatWrapping;
    this.colorTex.wrapT = THREE.ClampToEdgeWrapping;

    this.bumpTex = new THREE.CanvasTexture(this.bumpCanvas);
    this.bumpTex.wrapS = THREE.RepeatWrapping;
    this.bumpTex.wrapT = THREE.ClampToEdgeWrapping;

    this.alphaTex = new THREE.CanvasTexture(this.alphaCanvas);
    this.alphaTex.wrapS = THREE.RepeatWrapping;
    this.alphaTex.wrapT = THREE.ClampToEdgeWrapping;

    this.colorDef = WAX_COLORS[0];
    this.reset(this.colorDef);
  }

  setAnisotropy(aniso) {
    this.colorTex.anisotropy = aniso;
    this.bumpTex.anisotropy = aniso;
    this.alphaTex.anisotropy = aniso;
  }

  /**
   * 浸完新一层热蜡时重置为完整饱满的新蜡面（保留微润的手工挂蜡流动肌理）
   */
  reset(colorDef) {
    this.colorDef = colorDef || this.colorDef;
    const S = this.size;

    // 1. 颜色底：温润柔和蜡色 + 极细微手工蘸蜡流挂光感
    const cCtx = this.cCtx;
    cCtx.fillStyle = this.colorDef.hex;
    cCtx.fillRect(0, 0, S, S);

    // 细微纵向微光流挂纹，像真实热蜡缓缓流淌凝固的温润手工感
    for (let i = 0; i < 24; i++) {
      const gx = (i / 24) * S + (Math.random() - 0.5) * 20;
      const w = S * (0.025 + Math.random() * 0.045);
      const grad = cCtx.createLinearGradient(gx, 0, gx + w, 0);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.12)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      cCtx.fillStyle = grad;
      cCtx.fillRect(gx, 0, w, S);
    }

    // 2. Bump 底：平整微柔中灰（128）+ 轻微温润橘皮波纹
    const bCtx = this.bCtx;
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, S, S);

    // 3. Alpha 底：完整覆盖（纯白）
    const aCtx = this.aCtx;
    aCtx.fillStyle = '#ffffff';
    aCtx.fillRect(0, 0, S, S);

    this.markDirty();
  }

  /**
   * 仅更新底色（用于用户实时换蜡色预览而保持已有裂纹或清壳）
   */
  tintBase(colorDef) {
    this.reset(colorDef);
  }

  markDirty() {
    this.colorTex.needsUpdate = true;
    this.bumpTex.needsUpdate = true;
    this.alphaTex.needsUpdate = true;
  }

  /**
   * 在指定 UV 位置炸开一片立体蜘蛛网/冰裂纹（自动处理 U 方向无缝环绕！）
   */
  drawCrackImpact(u, v, layers = 3, scale = 1.0) {
    const S = this.size;
    // Canvas Y 轴朝下，Three.js UV.y 朝上
    const cx = (((u % 1) + 1) % 1) * S;
    const cy = (1.0 - Math.max(0.01, Math.min(0.99, v))) * S;

    const lv = Math.max(1, Math.min(5, layers));
    // 紧凑精致的局部龟裂多边形碎块半径（避免横跨整只豆兵的生硬长线）
    const baseRadius = S * (0.044 + lv * 0.0085) * scale;
    const rayCount = 6 + lv + Math.floor(Math.random() * 2);
    const thickFactor = 0.78 + lv * 0.16;

    const primaryRays = [];
    const branchRays = [];
    for (let r = 0; r < rayCount; r++) {
      const baseAngle = (r / rayCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.48;
      const len = baseRadius * (0.58 + Math.random() * 0.55);
      const segs = 3 + Math.floor(Math.random() * 2);
      const pts = [{ x: cx, y: cy }];
      let angle = baseAngle;
      for (let s = 1; s <= segs; s++) {
        angle += (Math.random() - 0.5) * 0.62;
        const step = (len / segs) * (0.75 + Math.random() * 0.45);
        const prev = pts[pts.length - 1];
        pts.push({
          x: prev.x + Math.cos(angle) * step,
          y: prev.y + Math.sin(angle) * step,
        });
      }
      primaryRays.push(pts);

      if (pts.length >= 3 && Math.random() < 0.70) {
        const branchStart = pts[1];
        const bAngle = baseAngle + (Math.random() < 0.5 ? 1 : -1) * (0.52 + Math.random() * 0.52);
        const bLen = len * (0.36 + Math.random() * 0.30);
        const mid = {
          x: branchStart.x + Math.cos(bAngle) * bLen * 0.52,
          y: branchStart.y + Math.sin(bAngle) * bLen * 0.52,
        };
        const end = {
          x: mid.x + Math.cos(bAngle + (Math.random() - 0.5) * 0.55) * bLen * 0.52,
          y: mid.y + Math.sin(bAngle + (Math.random() - 0.5) * 0.55) * bLen * 0.52,
        };
        branchRays.push([branchStart, mid, end]);
      }
    }

    const rays = [...primaryRays, ...branchRays];
    const rings = [];
    for (let r = 0; r < primaryRays.length; r++) {
      const rayA = primaryRays[r];
      const rayB = primaryRays[(r + 1) % primaryRays.length];
      for (let lvl = 1; lvl <= 2; lvl++) {
        if (Math.random() < 0.78 && rayA.length > lvl && rayB.length > lvl) {
          rings.push([rayA[lvl], rayB[lvl]]);
        }
      }
    }

    // 确定需要环绕绘制的水平偏移列表
    const offsets = [0];
    if (cx - baseRadius * 1.4 < 0) offsets.push(S);
    if (cx + baseRadius * 1.4 > S) offsets.push(-S);

    const drawPath = (ctx, pts, ox) => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x + ox, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x + ox, pts[i].y);
      }
      ctx.stroke();
    };

    // 预先决定本处哪些碎块面片折光泛白、以及核心哪 1~2 块剥落露出豆兵本体
    const facetAlphas = primaryRays.map(() => 0.16 + Math.random() * 0.34);
    const poppedChipIndices = new Set();
    const popCount = 1 + (lv >= 3 ? 1 : 0);
    for (let k = 0; k < popCount; k++) {
      poppedChipIndices.add(Math.floor(Math.random() * primaryRays.length));
    }

    for (const ox of offsets) {
      // --- 1. Color 通道：真实石蜡折断泛白霜面 + 晶亮霜白裂口边缘 + 极细温润裂痕 ---
      const cCtx = this.cCtx;
      cCtx.save();
      cCtx.lineCap = 'round';
      cCtx.lineJoin = 'round';

      // 给碎裂多边形块铺一层柔和错落的应力发白霜光（石蜡脆壳最逼真的标志！）
      for (let r = 0; r < primaryRays.length; r++) {
        const ra = primaryRays[r];
        const rb = primaryRays[(r + 1) % primaryRays.length];
        if (ra.length < 3 || rb.length < 3) continue;
        cCtx.fillStyle = `rgba(255,255,255,${facetAlphas[r].toFixed(2)})`;
        cCtx.beginPath();
        cCtx.moveTo(cx + ox, cy);
        cCtx.lineTo(ra[1].x + ox, ra[1].y);
        cCtx.lineTo(ra[2].x + ox, ra[2].y);
        cCtx.lineTo(rb[2].x + ox, rb[2].y);
        cCtx.lineTo(rb[1].x + ox, rb[1].y);
        cCtx.closePath();
        cCtx.fill();
      }

      // 柔和中心压痕白霜
      const frostGrad = cCtx.createRadialGradient(cx + ox, cy, 1, cx + ox, cy, baseRadius * 0.72);
      frostGrad.addColorStop(0, 'rgba(255,255,255,0.78)');
      frostGrad.addColorStop(0.5, 'rgba(255,255,255,0.28)');
      frostGrad.addColorStop(1, 'rgba(255,255,255,0)');
      cCtx.fillStyle = frostGrad;
      cCtx.beginPath();
      cCtx.arc(cx + ox, cy, baseRadius * 0.72, 0, Math.PI * 2);
      cCtx.fill();

      // 宽而晶亮的霜白裂口翻边
      cCtx.strokeStyle = this.colorDef.crackEdge;
      cCtx.globalAlpha = 0.94;
      cCtx.lineWidth = (4.2 + lv * 0.85) * (S / 1024);
      for (const pts of rays) drawPath(cCtx, pts, ox);
      cCtx.lineWidth = (3.0 + lv * 0.55) * (S / 1024);
      for (const seg of rings) drawPath(cCtx, seg, ox);

      // 中心极细的立体微暗折缝（不生硬黑/红，呈温润阴影线）
      cCtx.strokeStyle = this.colorDef.crackDark;
      cCtx.globalAlpha = 0.72;
      cCtx.lineWidth = (1.15 + lv * 0.22) * (S / 1024);
      for (const pts of rays) drawPath(cCtx, pts, ox);
      cCtx.lineWidth = (0.9 + lv * 0.18) * (S / 1024);
      for (const seg of rings) drawPath(cCtx, seg, ox);
      cCtx.restore();

      // --- 2. Bump 通道：清晰碎块高差 + 亮边翘起 + 深沟槽 ---
      const bCtx = this.bCtx;
      bCtx.save();
      bCtx.lineCap = 'round';
      bCtx.lineJoin = 'round';

      for (let r = 0; r < primaryRays.length; r++) {
        const ra = primaryRays[r];
        const rb = primaryRays[(r + 1) % primaryRays.length];
        if (ra.length < 3 || rb.length < 3) continue;
        const shade = Math.floor(115 + facetAlphas[r] * 180);
        bCtx.fillStyle = `rgba(${shade},${shade},${shade},0.62)`;
        bCtx.beginPath();
        bCtx.moveTo(cx + ox, cy);
        bCtx.lineTo(ra[1].x + ox, ra[1].y);
        bCtx.lineTo(ra[2].x + ox, ra[2].y);
        bCtx.lineTo(rb[2].x + ox, rb[2].y);
        bCtx.lineTo(rb[1].x + ox, rb[1].y);
        bCtx.closePath();
        bCtx.fill();
      }

      bCtx.strokeStyle = 'rgba(250,250,250,0.95)';
      bCtx.lineWidth = (4.6 * thickFactor) * (S / 1024);
      for (const pts of rays) drawPath(bCtx, pts, ox);
      bCtx.lineWidth = (3.2 * thickFactor) * (S / 1024);
      for (const seg of rings) drawPath(bCtx, seg, ox);

      bCtx.strokeStyle = '#141414';
      bCtx.lineWidth = (1.6 * thickFactor) * (S / 1024);
      for (const pts of rays) drawPath(bCtx, pts, ox);
      bCtx.lineWidth = (1.2 * thickFactor) * (S / 1024);
      for (const seg of rings) drawPath(bCtx, seg, ox);
      bCtx.restore();

      // --- 3. Alpha 通道：保留绝大部分霜白碎块质感，仅在核心崩落 1~2 块真实多边形缺口露豆兵！ ---
      const aCtx = this.aCtx;
      aCtx.save();
      aCtx.lineCap = 'round';
      aCtx.lineJoin = 'round';

      // 裂痕仅极微弱半透缝（绝不把整条裂纹挖穿成刺眼红黑线条！）
      aCtx.strokeStyle = 'rgba(120,120,120,0.45)';
      aCtx.lineWidth = (1.0 * thickFactor) * (S / 1024);
      for (const pts of rays) drawPath(aCtx, pts, ox);

      // 核心蹦掉的多边形小缺口（干净利落地露出底下软糯的豆兵本色，与周围霜白碎蜡形成高级对比！）
      for (const idx of poppedChipIndices) {
        const ra = primaryRays[idx];
        const rb = primaryRays[(idx + 1) % primaryRays.length];
        if (!ra || !rb || ra.length < 2 || rb.length < 2) continue;
        aCtx.fillStyle = 'rgba(10,10,10,0.88)';
        aCtx.beginPath();
        aCtx.moveTo(cx + ox, cy);
        aCtx.lineTo(ra[1].x + ox, ra[1].y);
        const midX = (ra[1].x + rb[1].x) * 0.5 + ox;
        const midY = (ra[1].y + rb[1].y) * 0.5;
        aCtx.lineTo(midX, midY);
        aCtx.lineTo(rb[1].x + ox, rb[1].y);
        aCtx.closePath();
        aCtx.fill();
      }
      aCtx.restore();
    }

    this.markDirty();
  }

  /**
   * 反复揉搓已碎区域：不断增加细碎次生裂纹并让大块蜡片逐步碎裂剥落，露出豆兵内芯
   */
  drawSecondaryCrumble(u, v, layers = 3) {
    const S = this.size;
    const cx = (((u % 1) + 1) % 1) * S;
    const cy = (1.0 - Math.max(0.01, Math.min(0.99, v))) * S;
    const r = S * (0.036 + layers * 0.005);

    const offsets = [0];
    if (cx - r * 1.5 < 0) offsets.push(S);
    if (cx + r * 1.5 > S) offsets.push(-S);

    for (const ox of offsets) {
      // 细碎折痕
      this.cCtx.save();
      this.cCtx.strokeStyle = this.colorDef.crackEdge;
      this.cCtx.globalAlpha = 0.55;
      this.cCtx.lineWidth = 1.6 * (S / 1024);
      for (let i = 0; i < 4; i++) {
        const a = Math.random() * Math.PI * 2;
        const d1 = r * (0.2 + Math.random() * 0.5);
        const d2 = r * (0.6 + Math.random() * 0.7);
        this.cCtx.beginPath();
        this.cCtx.moveTo(cx + ox + Math.cos(a) * d1, cy + Math.sin(a) * d1);
        this.cCtx.lineTo(cx + ox + Math.cos(a + 0.5) * d2, cy + Math.sin(a + 0.5) * d2);
        this.cCtx.stroke();
      }
      this.cCtx.restore();

      // 细碎起伏
      this.bCtx.save();
      this.bCtx.strokeStyle = '#181818';
      this.bCtx.lineWidth = 1.6 * (S / 1024);
      for (let i = 0; i < 4; i++) {
        const a = Math.random() * Math.PI * 2;
        this.bCtx.beginPath();
        this.bCtx.moveTo(cx + ox, cy);
        this.bCtx.lineTo(cx + ox + Math.cos(a) * r, cy + Math.sin(a) * r);
        this.bCtx.stroke();
      }
      this.bCtx.restore();

      // 逐步搓掉小碎片露出内部软泥
      this.aCtx.save();
      this.aCtx.fillStyle = 'rgba(20,20,20,0.42)';
      for (let i = 0; i < 3; i++) {
        const a = Math.random() * Math.PI * 2;
        const dist = Math.random() * r * 0.85;
        const cr = r * (0.14 + Math.random() * 0.22);
        this.aCtx.beginPath();
        this.aCtx.arc(cx + ox + Math.cos(a) * dist, cy + Math.sin(a) * dist, cr, 0, Math.PI * 2);
        this.aCtx.fill();
      }
      this.aCtx.restore();
    }
    this.markDirty();
  }
}

/**
 * 3D 碎蜡片迸溅系统（单 DrawCall InstancedMesh，60fps 零卡顿）
 */
class WaxShardSystem {
  constructor(scene, maxCount = 160) {
    this.maxCount = maxCount;

    // 制作一块精致小巧的不规则薄脆蜡片几何体
    const shape = new THREE.Shape();
    const pts = [
      [0.0, 0.028],
      [0.025, 0.010],
      [0.018, -0.023],
      [-0.020, -0.017],
      [-0.026, 0.012],
    ];
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.0055,
      bevelEnabled: true,
      bevelThickness: 0.0014,
      bevelSize: 0.0014,
      bevelSegments: 1,
    });
    geo.center();

    this.material = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(WAX_COLORS[0].tint),
      roughness: 0.18,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      transparent: true,
      opacity: 0.90,
    });

    this.mesh = new THREE.InstancedMesh(geo, this.material, maxCount);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    scene.add(this.mesh);

    this.dummy = new THREE.Object3D();
    this.shards = [];
    for (let i = 0; i < maxCount; i++) {
      this.shards.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        age: 0,
        life: 3.0,
      });
      this.dummy.scale.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.cursor = 0;
  }

  setColor(colorDef) {
    this.material.color.setHex(colorDef.tint);
    this.material.roughness = colorDef.roughness;
    this.material.opacity = Math.min(0.94, colorDef.maxOpacity + 0.18);
  }

  spawnBurst(worldPos, worldNormal, layers = 3, countOverride = null) {
    const lv = Math.max(1, Math.min(5, layers));
    const count = countOverride !== null ? countOverride : (6 + lv * 3);
    const sizeScale = 0.58 + lv * 0.14;
    const thickScale = 0.65 + lv * 0.18;

    const up = new THREE.Vector3(0, 1, 0);
    const tangentA = new THREE.Vector3().crossVectors(worldNormal, up);
    if (tangentA.lengthSq() < 0.001) tangentA.set(1, 0, 0);
    tangentA.normalize();
    const tangentB = new THREE.Vector3().crossVectors(worldNormal, tangentA).normalize();

    for (let i = 0; i < count; i++) {
      const s = this.shards[this.cursor];
      this.cursor = (this.cursor + 1) % this.maxCount;

      const spreadA = (Math.random() - 0.5) * 0.18;
      const spreadB = (Math.random() - 0.5) * 0.18;
      s.active = true;
      s.age = 0;
      s.life = 2.4 + Math.random() * 1.3;
      s.pos.copy(worldPos)
        .addScaledVector(worldNormal, 0.025 + Math.random() * 0.035)
        .addScaledVector(tangentA, spreadA)
        .addScaledVector(tangentB, spreadB);

      const outSpeed = (1.1 + Math.random() * 1.8) * (0.75 + lv * 0.12);
      s.vel.copy(worldNormal).multiplyScalar(outSpeed)
        .addScaledVector(tangentA, (Math.random() - 0.5) * 2.2)
        .addScaledVector(tangentB, (Math.random() - 0.5) * 2.2);
      s.vel.y += 0.8 + Math.random() * 1.4;

      s.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      s.rotVel.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );

      const sx = sizeScale * (0.55 + Math.random() * 0.95);
      const sy = sizeScale * (0.55 + Math.random() * 0.95);
      const sz = thickScale * (0.8 + Math.random() * 0.5);
      s.scale.set(sx, sy, sz);
    }
  }

  clearAll() {
    for (let i = 0; i < this.maxCount; i++) {
      this.shards[i].active = false;
      this.dummy.scale.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt) {
    let anyActive = false;
    for (let i = 0; i < this.maxCount; i++) {
      const s = this.shards[i];
      if (!s.active) continue;
      anyActive = true;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      // 重力 + 桌面微弹跳
      s.vel.y -= 9.8 * dt;
      s.pos.addScaledVector(s.vel, dt);
      s.rot.x += s.rotVel.x * dt;
      s.rot.y += s.rotVel.y * dt;
      s.rot.z += s.rotVel.z * dt;

      if (s.pos.y < 0.012) {
        s.pos.y = 0.012;
        if (Math.abs(s.vel.y) > 0.35) {
          s.vel.y = -s.vel.y * 0.32;
          s.vel.x *= 0.62;
          s.vel.z *= 0.62;
          s.rotVel.multiplyScalar(0.55);
        } else {
          s.vel.set(0, 0, 0);
          s.rotVel.set(0, 0, 0);
          // 落桌平躺
          s.rot.x += (Math.PI * 0.5 - s.rot.x) * Math.min(1, dt * 12);
        }
      }

      // 尾声 0.55 秒平滑缩隐
      const remain = s.life - s.age;
      const fade = remain < 0.55 ? Math.max(0, remain / 0.55) : 1.0;

      this.dummy.position.copy(s.pos);
      this.dummy.rotation.copy(s.rot);
      this.dummy.scale.copy(s.scale).multiplyScalar(fade);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (anyActive) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

/**
 * 3D 温热融化蜡锅（带液面动态波纹、双耳陶瓷锅身、滴落蜡珠）
 */
class WaxPot3D {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'Wax_Dipping_Pot';
    this.group.visible = false;
    scene.add(this.group);

    this.visibility = 0; // 0=隐藏 1=完全升起
    this.rippleTime = 99;
    this.waveClock = 0;

    // 1. 奶白釉面秀气圆润陶瓷小锅（底部 y=0.02，锅口 y=0.70，方便俯视看清锅内彩蜡！）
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

    // 柔和香槟金口沿环
    const rimMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.895, 0.022, 14, 48),
      new THREE.MeshStandardMaterial({
        color: 0xdcb47a,
        roughness: 0.28,
        metalness: 0.72,
      })
    );
    rimMesh.rotation.x = Math.PI / 2;
    rimMesh.position.y = 0.705;
    this.group.add(rimMesh);

    // 左右双陶瓷小锅耳
    const earGeo = new THREE.TorusGeometry(0.115, 0.030, 12, 24, Math.PI);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, potMat);
      ear.position.set(side * 0.92, 0.50, 0);
      ear.rotation.z = side * -Math.PI * 0.5;
      ear.castShadow = true;
      this.group.add(ear);
    }

    // 2. 锅内液态融化蜡面（半径 0.835，高度 y=0.58，抬眼即见波光彩蜡！）
    const ringGeo = new THREE.PlaneGeometry(1.67, 1.67, 28, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const lPos = ringGeo.attributes.position;
    for (let i = 0; i < lPos.count; i++) {
      const x = lPos.getX(i);
      const z = lPos.getZ(i);
      const r = Math.hypot(x, z);
      if (r > 0.835) {
        const s = 0.835 / r;
        lPos.setX(i, x * s);
        lPos.setZ(i, z * s);
      }
    }
    ringGeo.computeVertexNormals();

    this.liquidGeo = ringGeo;
    this.liquidRestX = new Float32Array(lPos.count);
    this.liquidRestZ = new Float32Array(lPos.count);
    for (let i = 0; i < lPos.count; i++) {
      this.liquidRestX[i] = lPos.getX(i);
      this.liquidRestZ[i] = lPos.getZ(i);
    }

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

    // 3. 提起豆兵时滴落的晶莹蜡珠（6 颗小水滴球）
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
      this.drops.push({
        mesh: m,
        active: false,
        y: 0,
        vy: 0,
        x: 0,
        z: 0,
      });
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

  spawnDrips(startY = 1.15) {
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      const ang = (i / this.drops.length) * Math.PI * 2 + Math.random() * 0.5;
      const rad = 0.16 + Math.random() * 0.30;
      d.active = true;
      d.x = Math.cos(ang) * rad;
      d.z = Math.sin(ang) * rad;
      d.y = startY + Math.random() * 0.25;
      d.vy = -0.35 - Math.random() * 0.55;
      d.mesh.position.set(d.x, d.y, d.z);
      d.mesh.scale.set(0.85, 1.35, 0.85);
      d.mesh.visible = true;
    }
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

    // 优雅平滑缩放退场，绝不留下残影
    const e = 1 - Math.pow(1 - this.visibility, 3);
    const sc = 0.05 + 0.95 * e;
    this.group.scale.set(sc, sc, sc);
    this.group.position.y = 0;

    // 液面柔波 + 浸蜡同心扩散涟漪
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

    // 更新滴落蜡珠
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

/**
 * 脆皮蜡壳总控引擎（对外统一暴露简洁 API 给 main.js）
 */
export class DoubingWaxSystem {
  constructor(scene, renderer, softBody, soundEngine) {
    this.scene = scene;
    this.renderer = renderer;
    this.softBody = softBody;
    this.sound = soundEngine;

    this.enabled = false; // 是否处于「脆皮版」主模式
    this.waxLayers = 0;   // 当前挂蜡层数 0~5
    this.visualLayers = 0;
    this.colorDef = WAX_COLORS[0];

    // 结壳微闪动画计时
    this.solidifyFlash = 0;

    // 蘸蜡动画状态机
    this.dipState = null; // { phaseTime, applied, queuedCount }
    this.potHoldTimer = 0;
    this.onStateChange = null;

    // 1. 裂纹程序化动态画布（主体高清 1024 + 四肢轻量 256）
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.bodyCrackCanvas = new ProceduralCrackCanvas(1024);
    this.bodyCrackCanvas.setAnisotropy(maxAniso);
    this.limbCrackCanvas = new ProceduralCrackCanvas(256);
    this.limbCrackCanvas.setAnisotropy(maxAniso);

    // 2. 创建贴身蜡壳网格（挂在 softBody.root 下，严丝合缝跟随软体形变）
    this.shellEntries = [];
    this._buildWaxShells();

    // 3. 3D 碎蜡片迸溅系统 & 3D 温热蜡锅
    this.shards = new WaxShardSystem(scene, 160);
    this.pot = new WaxPot3D(scene);
  }

  _buildWaxShells() {
    this.bodyShellMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xffffff),
      map: this.bodyCrackCanvas.colorTex,
      bumpMap: this.bodyCrackCanvas.bumpTex,
      bumpScale: 0.042,
      alphaMap: this.bodyCrackCanvas.alphaTex,
      roughness: this.colorDef.roughness,
      metalness: 0.0,
      clearcoat: this.colorDef.clearcoat,
      clearcoatRoughness: 0.08,
      reflectivity: 0.95,
      emissive: new THREE.Color(0xfff8ec),
      emissiveIntensity: 0.0,
      transparent: true,
      opacity: 0.0,
      depthWrite: true,
      side: THREE.FrontSide,
    });

    this.limbShellMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xffffff),
      map: this.limbCrackCanvas.colorTex,
      bumpMap: this.limbCrackCanvas.bumpTex,
      bumpScale: 0.028,
      alphaMap: this.limbCrackCanvas.alphaTex,
      roughness: this.colorDef.roughness,
      metalness: 0.0,
      clearcoat: this.colorDef.clearcoat,
      clearcoatRoughness: 0.09,
      emissive: new THREE.Color(0xfff8ec),
      emissiveIntensity: 0.0,
      transparent: true,
      opacity: 0.0,
      depthWrite: true,
      side: THREE.FrontSide,
    });

    for (const part of this.softBody.parts) {
      // 橙色「똘병」小布标保持清爽不裹蜡，成为萌萌的点缀标记！
      if (part.partType === 'tag') continue;

      const shellGeo = part.mesh.geometry.clone();
      const posAttr = shellGeo.attributes.position;
      posAttr.setUsage(THREE.DynamicDrawUsage);

      // 预先为每个顶点生成成片的微翘随机种子（按网格区块聚类，让同一小碎块一起翘边！）
      const rp = part.restPos;
      const chipJitter = new Float32Array(part.count);
      for (let i = 0; i < part.count; i++) {
        const qx = Math.floor(rp[i * 3] * 6.5);
        const qy = Math.floor(rp[i * 3 + 1] * 6.5);
        const qz = Math.floor(rp[i * 3 + 2] * 6.5);
        chipJitter[i] = (hash3(qx, qy, qz) - 0.35) * 1.4;
      }

      const mat = part.partType === 'body' ? this.bodyShellMat : this.limbShellMat;
      const shellMesh = new THREE.Mesh(shellGeo, mat);
      shellMesh.name = `WaxShell_${part.name}`;
      shellMesh.visible = false;
      shellMesh.castShadow = false;
      shellMesh.receiveShadow = true;
      shellMesh.renderOrder = 2;
      // 不拦截射线，射线依然精准命中底层豆兵或统一命中底层部件
      this.softBody.root.add(shellMesh);

      this.shellEntries.push({
        part,
        mesh: shellMesh,
        posAttr,
        chipJitter,
      });
    }
  }

  /** 切换是否处于脆皮版主模式 */
  setEnabled(flag) {
    this.enabled = !!flag;
    if (!this.enabled) {
      // 切回 Q 弹版时隐藏蜡壳、蜡锅与碎屑（但记住用户上次选的蜡色，不干扰 Q 弹体验）
      this.dipState = null;
      this.potHoldTimer = 0;
      this.softBody.setDipMotion(0, 0, 0);
      this.shards.clearAll();
      for (const e of this.shellEntries) e.mesh.visible = false;
      this.pot.group.visible = false;
      this.pot.visibility = 0;
      this.softBody.setWaxLayers(0, false);
    } else {
      // 切入脆皮版时恢复已有蜡层（默认首次进入为 0 层或上次状态，用不用蜡全由用户选！）
      this.softBody.setWaxLayers(this.waxLayers, false);
      this._applyMaterialAppearance();
    }
    this._notifyState();
  }

  /** 切换蜡锅配色（实时更改蜡锅液色、碎蜡片颜色；如未开裂也会实时刷新预览） */
  setWaxColor(colorKey) {
    this.colorDef = getWaxColorDef(colorKey);
    this.pot.setColor(this.colorDef);
    this.shards.setColor(this.colorDef);
    // 如果当前蜡壳尚未破碎（完整度 > 96%），直接无缝预览新颜色；如果已破壳则在下一次蘸蜡时生效新颜色
    if (this.waxLayers === 0 || this.softBody.getAverageWaxIntegrity() > 0.96) {
      this.bodyCrackCanvas.tintBase(this.colorDef);
      this.limbCrackCanvas.tintBase(this.colorDef);
    }
    this._applyMaterialAppearance();
    this._notifyState();
  }

  /** 一键去蜡 / 清零：彻底脱去蜡壳，恢复纯裸橡皮泥/假水豆兵 */
  clearWax() {
    this.dipState = null;
    this.potHoldTimer = 0;
    this.softBody.setDipMotion(0, 0, 0);
    this.waxLayers = 0;
    this.visualLayers = 0;
    this.softBody.setWaxLayers(0, false);
    this.shards.clearAll();
    this.bodyCrackCanvas.reset(this.colorDef);
    this.limbCrackCanvas.reset(this.colorDef);
    for (const e of this.shellEntries) e.mesh.visible = false;
    this._notifyState();
  }

  /** 判断当前是否正在执行蘸蜡动画（蘸蜡中禁止拖拽捏捏以免冲突） */
  isDipping() {
    return this.dipState !== null;
  }

  /**
   * 触发一次「蘸一层蜡」沉浸动作！（支持连续点击排队，最多挂至 5 层）
   * 如果已经满 5 层且已经被捏碎了，再次蘸蜡会自动“回锅补蜡修复成全新 5 层厚壳”！
   */
  triggerDipLayer() {
    if (!this.enabled) return false;
    const integrity = this.softBody.getAverageWaxIntegrity();
    const canRepairFull = this.waxLayers >= 5 && integrity < 0.92;

    if (this.dipState) {
      // 正在蘸蜡中，连点则再排队多蘸一层（总计不超过 5 层）
      const projected = this.waxLayers + (this.dipState.applied ? 0 : 1) + this.dipState.queued;
      if (projected < 5) {
        this.dipState.queued++;
        return true;
      }
      return false;
    }

    if (this.waxLayers >= 5 && !canRepairFull) {
      return false;
    }

    this.potHoldTimer = 1.6;
    this.dipState = {
      t: 0,
      dippedSoundPlayed: false,
      applied: false,
      queued: 0,
    };
    this._notifyState();
    return true;
  }

  /**
   * 立即设置指定层数（供调试或快速验收使用，跳过蘸蜡动画）
   */
  setLayersImmediate(layers) {
    this.dipState = null;
    this.potHoldTimer = 0;
    this.pot.visibility = 0;
    this.pot.group.visible = false;
    this.softBody.setDipMotion(0, 0, 0);
    this.waxLayers = Math.max(0, Math.min(5, Math.round(layers)));
    this.visualLayers = this.waxLayers;
    this.bodyCrackCanvas.reset(this.colorDef);
    this.limbCrackCanvas.reset(this.colorDef);
    this.softBody.setWaxLayers(this.waxLayers, this.waxLayers > 0);
    this._applyMaterialAppearance();
    this._notifyState();
  }

  /**
   * 破壳事件处理：绘制立体冰裂纹 + 崩飞 3D 碎蜡片 + 播放厚实 ASMR 脆裂音 + 震动
   */
  handleCrack(info) {
    if (!this.enabled || this.waxLayers <= 0) return;
    const { worldPoint, worldNormal, uv, partName, layers, intensity, isChain } = info;

    // 1. 在对应表面贴图画布上实时绘制蜘蛛网立体冰裂纹
    const isBody = !partName || partName.toLowerCase().includes('body');
    if (uv) {
      if (isBody) {
        this.bodyCrackCanvas.drawCrackImpact(uv.x, uv.y, layers, isChain ? 1.15 : 1.0);
      } else {
        this.limbCrackCanvas.drawCrackImpact(uv.x, uv.y, layers, 1.3);
      }
    } else {
      // 无 UV 兜底（如某些极限角度）：根据世界坐标估算正面 UV
      const localPt = this.softBody.worldToLocalPoint(worldPoint);
      const uEst = (Math.atan2(localPt.x, localPt.z) / (Math.PI * 2) + 1) % 1;
      const vEst = Math.max(0.05, Math.min(0.95, localPt.y / this.softBody.height));
      this.bodyCrackCanvas.drawCrackImpact(uEst, vEst, layers, 1.0);
    }

    // 连环压爆时顺便在手脚也裂几道纹
    if (isChain) {
      this.limbCrackCanvas.drawCrackImpact(Math.random(), 0.25 + Math.random() * 0.5, layers, 1.1);
    }

    // 2. 崩飞 3D 立体碎蜡薄片！
    this.shards.spawnBurst(worldPoint, worldNormal, layers);

    // 3. 播放随层数增强的 ASMR 脆裂爆音
    this.sound.playWaxCrack(layers, intensity);

    // 4. 移动设备清脆触觉短震（安卓生效，桌面/iOS 自动安全忽略）
    if (navigator.vibrate) {
      try {
        navigator.vibrate(Math.min(45, 10 + layers * 6));
      } catch {}
    }

    this._notifyState();
  }

  /**
   * 破壳后揉捏的次生碎渣碾碎事件
   */
  handleCrackle(info) {
    if (!this.enabled || this.waxLayers <= 0) return;
    const { worldPoint, worldNormal, uv, layers, speed, remainingRatio } = info;
    if (uv) {
      this.bodyCrackCanvas.drawSecondaryCrumble(uv.x, uv.y, layers);
    }
    if (Math.random() < 0.45) {
      this.shards.spawnBurst(worldPoint, worldNormal, layers, 2 + Math.floor(layers * 0.6));
    }
    this.sound.playWaxCrackle(layers, speed, remainingRatio);
    this._notifyState();
  }

  handleStrain(layers) {
    if (!this.enabled || this.waxLayers <= 0) return;
    this.sound.playWaxStrain(layers);
  }

  _applyMaterialAppearance() {
    const lv = this.visualLayers;
    const visible = this.enabled && lv > 0.02;
    const t = Math.max(0, Math.min(1, (lv - 1) / 4));

    const opacity = lv <= 0
      ? 0
      : THREE.MathUtils.lerp(this.colorDef.baseOpacity, this.colorDef.maxOpacity, t);

    // 层数越厚：蜡膜越饱和润厚、裂纹立体凹凸越深邃、清漆反光越饱满！
    this.bodyShellMat.opacity = opacity;
    this.bodyShellMat.roughness = Math.max(0.08, this.colorDef.roughness - t * 0.05);
    this.bodyShellMat.clearcoat = this.colorDef.clearcoat;
    this.bodyShellMat.bumpScale = 0.028 + t * 0.048;

    this.limbShellMat.opacity = opacity * 0.94;
    this.limbShellMat.roughness = this.bodyShellMat.roughness;
    this.limbShellMat.bumpScale = 0.018 + t * 0.032;

    const flash = Math.max(0, this.solidifyFlash);
    this.bodyShellMat.emissive.setHex(this.colorDef.tint);
    this.bodyShellMat.emissiveIntensity = flash * 0.42;
    this.limbShellMat.emissive.setHex(this.colorDef.tint);
    this.limbShellMat.emissiveIntensity = flash * 0.42;

    for (const e of this.shellEntries) {
      e.mesh.visible = visible;
    }
  }

  _notifyState() {
    if (this.onStateChange) {
      this.onStateChange({
        enabled: this.enabled,
        layers: this.waxLayers,
        colorKey: this.colorDef.key,
        colorLabel: this.colorDef.label,
        layerLabel: LAYER_LABELS[this.waxLayers] || LAYER_LABELS[0],
        integrity: this.softBody.getAverageWaxIntegrity(),
        dipping: this.dipState !== null,
      });
    }
  }

  /** 每帧同步蜡锅动画、外壳顶点贴合、裂纹翘边与 3D 碎蜡片 */
  update(rawDt) {
    const dt = Math.min(0.033, Math.max(0.001, rawDt));

    // 1. 始终更新已飞出的碎蜡片粒子
    this.shards.update(dt);

    if (!this.enabled) {
      return;
    }

    // 2. 更新 3D 蜡锅与蘸蜡动作状态机
    if (this.dipState) {
      const ds = this.dipState;
      ds.t += dt;

      // 蘸蜡完整动作时间轴（约 1.04s 一轮，整只豆兵居中不裁顶，清楚可见粉润彩蜡面！）：
      // 0.00 ~ 0.22 : 豆兵轻盈抬升至锅口上方 (y = +0.74)
      // 0.22 ~ 0.50 : 豆兵优雅下沉浸入热蜡液 (y = +0.10，绝不穿底！)
      // 0.50 ~ 0.78 : 豆兵缓缓提起滴落蜡珠 + 结壳增厚 (+1 层！)
      // 0.78 ~ 1.04 : 如有排队继续下一蘸，否则蜡锅利落退场同时豆兵落回桌面
      let dipY = 0;
      let dipTilt = 0;
      let dipSq = 0;
      let keepPotVisible = true;

      if (ds.t < 0.22) {
        const u = ds.t / 0.22;
        const ease = 1 - Math.pow(1 - u, 3);
        dipY = ease * 0.74;
        dipSq = -Math.sin(u * Math.PI) * 0.06;
      } else if (ds.t < 0.50) {
        const u = (ds.t - 0.22) / 0.28;
        const ease = u * u * (3 - 2 * u);
        dipY = THREE.MathUtils.lerp(0.74, 0.10, ease);
        dipTilt = Math.sin(u * Math.PI) * 0.05;
        if (u > 0.35 && !ds.dippedSoundPlayed) {
          ds.dippedSoundPlayed = true;
          this.pot.triggerRipple();
          this.sound.playWaxDip();
        }
      } else if (ds.t < 0.78) {
        const u = (ds.t - 0.50) / 0.28;
        const ease = u * u * (3 - 2 * u);
        dipY = THREE.MathUtils.lerp(0.10, 0.72, ease);
        dipTilt = -Math.sin(u * Math.PI) * 0.04;

        if (u > 0.32 && !ds.applied) {
          ds.applied = true;
          this.waxLayers = Math.min(5, this.waxLayers + 1);
          this.bodyCrackCanvas.reset(this.colorDef);
          this.limbCrackCanvas.reset(this.colorDef);
          this.softBody.setWaxLayers(this.waxLayers, true);
          this.pot.spawnDrips(0.76);
          this.solidifyFlash = 1.0;
          this.sound.playWaxSolidify(this.waxLayers);
          this._notifyState();
        }
      } else if (ds.queued > 0) {
        ds.queued--;
        ds.t = 0.22;
        ds.dippedSoundPlayed = false;
        ds.applied = false;
        dipY = 0.72;
      } else if (ds.t < 1.04) {
        const u = (ds.t - 0.78) / 0.26;
        const ease = u * u * (3 - 2 * u);
        dipY = THREE.MathUtils.lerp(0.72, 0.0, ease);
        keepPotVisible = false;
        if (u > 0.85) {
          dipSq = Math.sin(((u - 0.85) / 0.15) * Math.PI) * 0.04;
        }
      } else {
        this.dipState = null;
        this.potHoldTimer = 0;
        keepPotVisible = false;
        this.softBody.setDipMotion(0, 0, 0);
        this._notifyState();
      }

      if (this.dipState) {
        this.softBody.setDipMotion(dipY, dipTilt, dipSq);
      }
      this.pot.update(dt, keepPotVisible);
    } else {
      if (this.potHoldTimer > 0) {
        this.potHoldTimer = Math.max(0, this.potHoldTimer - dt);
      }
      this.pot.update(dt, this.potHoldTimer > 0);
    }

    // 3. 平滑插值外壳视觉厚度 & 结壳柔光淡出
    this.visualLayers += (this.waxLayers - this.visualLayers) * Math.min(1, dt * 10);
    if (this.solidifyFlash > 0) {
      this.solidifyFlash = Math.max(0, this.solidifyFlash - dt * 2.4);
    }
    this._applyMaterialAppearance();

    if (this.visualLayers <= 0.02) return;

    // 4. 将豆兵当前实时软体顶点沿法线外扩生成贴身蜡壳（随层数变厚 + 碎壳翘边立体感！）
    const baseThickness = 0.007 + this.visualLayers * 0.0050; // 1层 0.012 → 5层 0.032！
    for (const entry of this.shellEntries) {
      const part = entry.part;
      const srcPos = part.posAttr.array;
      const normAttr = part.mesh.geometry.attributes.normal;
      const srcNorm = normAttr ? normAttr.array : null;
      const intact = part.waxIntact;
      const jitter = entry.chipJitter;
      const dstPos = entry.posAttr.array;
      const count = part.count;

      if (!srcNorm) continue;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const it = intact[i];
        // 未破时平整圆润外扩；破壳后保留碎壳微翘立体感；完全搓掉时紧贴隐藏
        let thick;
        if (it > 0.65) {
          thick = baseThickness;
        } else if (it > 0.05) {
          const crackedness = 1.0 - it / 0.65;
          thick = baseThickness * (0.65 + 0.35 * it) + jitter[i] * 0.0055 * crackedness * (0.5 + this.visualLayers * 0.14);
        } else {
          thick = 0.002;
        }

        dstPos[i3] = srcPos[i3] + srcNorm[i3] * thick;
        dstPos[i3 + 1] = srcPos[i3 + 1] + srcNorm[i3 + 1] * thick;
        dstPos[i3 + 2] = srcPos[i3 + 2] + srcNorm[i3 + 2] * thick;
      }

      entry.posAttr.needsUpdate = true;
      // 仅在豆兵运动或刚破壳时重算蜡壳法线，保持 60fps 轻快丝滑
      if (this.softBody.energy > 0.003 || this.dipState || this.solidifyFlash > 0) {
        entry.mesh.geometry.computeVertexNormals();
      }
    }
  }
}
