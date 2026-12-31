import * as THREE from 'three';
import { GLTFLoader } from './vendor/three/GLTFLoader.js';
import { OrbitControls } from './vendor/three/OrbitControls.js';
import { RoomEnvironment } from './vendor/three/RoomEnvironment.js';
import { DoubingSoftBody } from './softbody.js';
import { SquishSoundEngine } from './sound.js';
import { DoubingWaxSystem, getWaxColorDef } from './wax.js';

// ============================================================================
// 桌面主题配色（与 CSS 联动）
// ============================================================================
const THEMES = [
  { key: 'cream', bodyClass: 'theme-cream', floor: 0xf0e7db, fog: 0xf2eae0, spot: 0xfff8f0 },
  { key: 'pink',  bodyClass: 'theme-pink',  floor: 0xf8dde5, fog: 0xfae6ec, spot: 0xfff5f8 },
  { key: 'mint',  bodyClass: 'theme-mint',  floor: 0xddebf0, fog: 0xe6f1f5, spot: 0xf4fcff },
];
let themeIdx = 0;

// 顶层玩法与子选项记忆状态
let activeCategory = 'bouncy'; // 'bouncy'（Q弹版） | 'crispy'（脆皮版）
let bouncySubMode = 'plush';   // 'plush' | 'jelly' | 'slow'
let crispyCoreMode = 'clay';   // 'clay'（橡皮泥） | 'slime'（假水）
let crispyHintShown = false;

// ============================================================================
// 初始化场景、相机、渲染器与柔和影棚光照
// ============================================================================
const wrap = document.getElementById('canvas-wrap');
const fxLayer = document.getElementById('fx-layer');
const loaderEl = document.getElementById('loader');
const hintToast = document.getElementById('hint-toast');
const countNumEl = document.getElementById('count-num');

const scene = new THREE.Scene();
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(wrap.clientWidth, wrap.clientHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.96;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
wrap.appendChild(renderer.domElement);

// 柔和室光环境贴图（既还原短毛绒丝绒漫反射，也能给脆皮蜡壳打出晶莹高光！）
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.34;
pmrem.dispose();

// 相机（自适应横/竖屏距离）
const camera = new THREE.PerspectiveCamera(
  36,
  wrap.clientWidth / wrap.clientHeight,
  0.1,
  60
);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0.0, 0.88, 0.0);
const DEFAULT_CAM_POS = new THREE.Vector3(0.0, 1.38, 4.85);

function computeIdealCamPos(w, h) {
  const aspect = Math.max(0.35, w / Math.max(1, h));
  const fovDeg = aspect < 0.85 ? 43 : 36;
  const fovRad = THREE.MathUtils.degToRad(fovDeg);
  const distForHeight = 3.35 / (2 * Math.tan(fovRad * 0.5));
  const distForWidth = 2.55 / (2 * Math.tan(fovRad * 0.5) * aspect);
  const dist = Math.max(4.85, distForHeight, distForWidth);
  return {
    fovDeg,
    pos: new THREE.Vector3(0.0, 0.90 + dist * 0.11, dist),
  };
}
{
  const initCam = computeIdealCamPos(wrap.clientWidth, wrap.clientHeight);
  camera.fov = initCam.fovDeg;
  DEFAULT_CAM_POS.copy(initCam.pos);
  camera.position.copy(DEFAULT_CAM_POS);
}

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(DEFAULT_CAM_TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.enablePan = false;
controls.minDistance = 2.25;
controls.maxDistance = 9.5;
controls.minPolarAngle = 0.14;
controls.maxPolarAngle = Math.PI * 0.492;
controls.update();

// 三点影棚柔光 + 接触阴影地面
const hemiLight = new THREE.HemisphereLight(0xfffaf2, 0xd0c2b2, 0.48);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff7ee, 1.28);
keyLight.position.set(2.8, 4.8, 3.6);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 1.0;
keyLight.shadow.camera.far = 14.0;
keyLight.shadow.camera.left = -2.2;
keyLight.shadow.camera.right = 2.2;
keyLight.shadow.camera.top = 2.8;
keyLight.shadow.camera.bottom = -2.0;
keyLight.shadow.bias = -0.0004;
keyLight.shadow.radius = 4.5;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xeef5ff, 0.44);
fillLight.position.set(-3.4, 2.5, 2.4);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xfff6ee, 0.54);
rimLight.position.set(0.3, 3.2, -3.6);
scene.add(rimLight);

const shadowFloorMat = new THREE.ShadowMaterial({
  color: 0x5c4a3e,
  opacity: 0.22,
});
const shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), shadowFloorMat);
shadowFloor.rotation.x = -Math.PI / 2;
shadowFloor.position.y = 0.001;
shadowFloor.receiveShadow = true;
scene.add(shadowFloor);

// 柔和的底部微发光圆垫
const padCanvas = document.createElement('canvas');
padCanvas.width = 256;
padCanvas.height = 256;
const pctx = padCanvas.getContext('2d');
const grad = pctx.createRadialGradient(128, 128, 12, 128, 128, 126);
grad.addColorStop(0, 'rgba(255, 255, 255, 0.58)');
grad.addColorStop(0.55, 'rgba(255, 255, 255, 0.22)');
grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
pctx.fillStyle = grad;
pctx.fillRect(0, 0, 256, 256);
const padTex = new THREE.CanvasTexture(padCanvas);
const padMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(3.4, 3.4),
  new THREE.MeshBasicMaterial({ map: padTex, transparent: true, depthWrite: false })
);
padMesh.rotation.x = -Math.PI / 2;
padMesh.position.y = 0.0;
scene.add(padMesh);

// ============================================================================
// 音效、计数与萌字气泡特效
// ============================================================================
const sound = new SquishSoundEngine();
let bubblesEnabled = true;
let squishCount = parseInt(localStorage.getItem('doubing_squish_count') || '0', 10) || 0;
countNumEl.textContent = String(squishCount);

function addSquishCount(delta = 1) {
  squishCount += delta;
  countNumEl.textContent = String(squishCount);
  try {
    localStorage.setItem('doubing_squish_count', String(squishCount));
  } catch {}
}

const POP_WORDS = {
  poke: ['噗叽~', '捏!', '软乎乎', '戳~', 'Q弹!'],
  release: ['Duang~', '弹回来啦!', '呼~', '嘟嘟~'],
  squish: ['压扁啦!', '大饼豆兵!', '好胖!'],
  pat: ['啪咚~', '晃呀晃', 'Duang!'],
  flip: ['倒立啦!', '站好咯~'],
  // 脆皮版专属解压气泡
  crack_thin: ['咔滋~', '酥脆!', '咔嚓!', '脆皮裂啦!'],
  crack_thick: ['咔嘣!!', '大爆壳!!', '咔啦啦!!', '超厚脆!!'],
  crackle: ['咔滋咔滋', '碎渣渣~', '酥酥脆脆'],
  putty_clay: ['留指印啦~', '软泥泥', '捏扁咯', '塑形!'],
  putty_slime: ['啵唧~', '软润假水', '黏乎乎~', '柔柔的'],
  dip: ['蘸蜡啦~', '挂上一层!', '冷却结壳!'],
  remold: ['揉圆啦~', '复原咯!'],
};

function spawnPopWord(clientX, clientY, type = 'poke', styleClass = '') {
  if (!bubblesEnabled) return;
  const list = POP_WORDS[type] || POP_WORDS.poke;
  const word = list[Math.floor(Math.random() * list.length)];
  const el = document.createElement('div');
  el.className = `pop-word ${styleClass}`.trim();
  el.textContent = word;
  const jitterX = (Math.random() - 0.5) * 34;
  const jitterY = (Math.random() - 0.5) * 20 - 18;
  el.style.left = `${clientX + jitterX}px`;
  el.style.top = `${clientY + jitterY}px`;
  fxLayer.appendChild(el);
  setTimeout(() => el.remove(), 860);
}

/** 将 3D 世界坐标投影到屏幕像素坐标，让爆壳气泡精准弹在裂纹处！ */
function worldToScreen(worldPos) {
  const v = worldPos.clone().project(camera);
  const rect = renderer.domElement.getBoundingClientRect();
  return {
    x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
    y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
  };
}

let hintTimer = null;
function showHint(text, durationMs = 5200) {
  if (hintTimer) clearTimeout(hintTimer);
  hintToast.textContent = text;
  hintToast.classList.remove('hide');
  hintTimer = setTimeout(() => {
    hintToast.classList.add('hide');
  }, durationMs);
}
function dismissHint() {
  if (hintTimer) clearTimeout(hintTimer);
  hintToast.classList.add('hide');
}
hintTimer = setTimeout(dismissHint, 6500);

// ============================================================================
// 加载豆兵 3D 模型、动态材质切换与初始化双引擎（SoftBody + WaxSystem）
// ============================================================================
let softBody = null;
let waxSystem = null;
let interactiveMeshes = [];
let cameraResetAnim = null;

function upgradeToPlushMaterial(mat, meshName) {
  if (!mat) return mat;
  const lower = (meshName || '').toLowerCase();
  const isTag = lower.includes('tag');
  const isBody = lower.includes('body');
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  for (const tex of [mat.map, mat.normalMap, mat.roughnessMap]) {
    if (!tex) continue;
    tex.anisotropy = maxAniso;
    if (isBody) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
    }
  }

  const phys = new THREE.MeshPhysicalMaterial({
    color: mat.color ? mat.color.clone() : new THREE.Color(0xffffff),
    map: mat.map || null,
    normalMap: mat.normalMap || null,
    normalScale: isTag ? new THREE.Vector2(0.4, 0.4) : new THREE.Vector2(0.75, 0.75),
    roughnessMap: mat.roughnessMap || null,
    roughness: isTag ? 0.68 : (mat.roughness !== undefined ? Math.max(0.86, mat.roughness) : 0.91),
    metalness: 0.0,
    sheen: isTag ? 0.12 : 0.36,
    sheenRoughness: 0.52,
    sheenColor: new THREE.Color(0xfff6ee),
    clearcoat: 0.0,
    clearcoatRoughness: 0.25,
    side: isTag ? THREE.DoubleSide : THREE.FrontSide,
  });
  phys.userData = { isTag, baseNormalScale: isTag ? 0.4 : 0.75 };
  return phys;
}

/**
 * 随玩法实时切换豆兵本体表面材质观感：
 * - Q弹版：柔和短毛绒丝绒质感
 * - 脆皮版 · 橡皮泥：细腻温润哑光软陶泥质感
 * - 脆皮版 · 假水：水润微亮黏软假水质感
 */
function updateDoubingSurfaceLook() {
  for (const mesh of interactiveMeshes) {
    const mat = mesh.material;
    if (!mat || !mat.isMeshPhysicalMaterial || mat.userData?.isTag) continue;

    if (activeCategory === 'bouncy') {
      mat.roughness = 0.91;
      mat.sheen = 0.36;
      mat.clearcoat = 0.0;
      mat.normalScale.set(0.75, 0.75);
    } else if (crispyCoreMode === 'clay') {
      // 细腻橡皮泥：柔润哑光、减少毛绒颗粒法线
      mat.roughness = 0.64;
      mat.sheen = 0.08;
      mat.clearcoat = 0.06;
      mat.clearcoatRoughness = 0.45;
      mat.normalScale.set(0.28, 0.28);
    } else {
      // 假水内芯：柔滑微润泽反光
      mat.roughness = 0.32;
      mat.sheen = 0.04;
      mat.clearcoat = 0.68;
      mat.clearcoatRoughness = 0.18;
      mat.normalScale.set(0.18, 0.18);
    }
    mat.needsUpdate = true;
  }
}

const gltfLoader = new GLTFLoader();
gltfLoader.load(
  './assets/doubing.glb',
  (gltf) => {
    const model = gltf.scene;
    const rootGroup = new THREE.Group();
    rootGroup.name = 'Doubing_Interactive_Root';
    rootGroup.add(model);
    scene.add(rootGroup);

    model.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.material = upgradeToPlushMaterial(obj.material, obj.name);
        interactiveMeshes.push(obj);
      }
    });

    softBody = new DoubingSoftBody(rootGroup);
    waxSystem = new DoubingWaxSystem(scene, renderer, softBody, sound);

    // 绑定物理破壳 -> 视觉裂纹/碎屑/音效/冒泡反馈
    softBody.setWaxCallbacks({
      onStrain: (layers) => {
        waxSystem.handleStrain(layers);
      },
      onCrack: (info) => {
        waxSystem.handleCrack(info);
        addSquishCount(1);
        const pt = worldToScreen(info.worldPoint);
        if (info.layers >= 4) {
          spawnPopWord(pt.x, pt.y, 'crack_thick', 'boom');
        } else {
          spawnPopWord(pt.x, pt.y, 'crack_thin', 'crispy');
        }
      },
      onCrackle: (info) => {
        waxSystem.handleCrackle(info);
        if (Math.random() < 0.32) {
          const pt = worldToScreen(info.worldPoint);
          spawnPopWord(pt.x, pt.y, 'crackle', 'crispy');
        }
      },
      onIntegrityChange: () => {
        syncWaxUI();
      },
    });

    waxSystem.onStateChange = () => {
      syncWaxUI();
    };

    // 软萌登场小跳
    softBody.gHop = 0.28;
    softBody.gHopVel = -0.3;
    softBody.gSquash = -0.06;

    // 暴露调试钩子，便于自动化端到端验证
    window.__doubing = {
      softBody,
      waxSystem,
      camera,
      controls,
      setCategory,
      setCrispyCore,
    };

    syncWaxUI();
    loaderEl.classList.add('fade-out');
  },
  undefined,
  (err) => {
    console.error('加载豆兵模型失败:', err);
    loaderEl.querySelector('.loader-text').textContent = '加载失败，请通过本地服务打开页面';
  }
);

// ============================================================================
// 丝滑指针交互（兼容 Q弹版 与 脆皮版破壳/连环碾碎/揉泥）
// ============================================================================
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const dragPlane = new THREE.Plane();
const dragStartWorld = new THREE.Vector3();
const dragNowWorld = new THREE.Vector3();
const dragDeltaWorld = new THREE.Vector3();
const hitNormalWorld = new THREE.Vector3();
const normalMatrix = new THREE.Matrix3();

let activePointerId = null;
let isGrabbingDoubing = false;
let lastPointerX = 0;
let lastPointerY = 0;
let lastMoveTime = performance.now();
const activePointers = new Set();

function getNDC(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  return ndc;
}

function raycastDoubing(clientX, clientY) {
  if (!softBody || interactiveMeshes.length === 0) return null;
  getNDC(clientX, clientY);
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(interactiveMeshes, false);
  return hits.length > 0 ? hits[0] : null;
}

function computeHitWorldNormal(hit, outVec = new THREE.Vector3()) {
  if (hit.face) {
    normalMatrix.getNormalMatrix(hit.object.matrixWorld);
    outVec.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
  } else {
    outVec.subVectors(camera.position, hit.point).normalize();
  }
  return outVec;
}

function cancelActiveGrab(clientX, clientY) {
  if (!isGrabbingDoubing || !softBody) return;
  const intensity = softBody.endGrab();
  if (activeCategory === 'bouncy') {
    sound.playRelease(intensity, softBody.mode);
    if (intensity > 0.48 && clientX !== undefined) {
      spawnPopWord(clientX, clientY, 'release');
    }
  }
  isGrabbingDoubing = false;
  activePointerId = null;
  controls.enabled = true;
  wrap.classList.remove('grabbing');
}

const domEl = renderer.domElement;

domEl.addEventListener('pointerdown', (e) => {
  activePointers.add(e.pointerId);

  if (activePointers.size > 1) {
    if (isGrabbingDoubing) cancelActiveGrab();
    controls.enabled = true;
    return;
  }

  if (e.pointerType === 'mouse' && e.button !== 0) {
    controls.enabled = true;
    return;
  }

  // 正在蘸蜡下锅动画时暂不触发捏捏抓取
  if (waxSystem && waxSystem.isDipping()) {
    controls.enabled = true;
    return;
  }

  const hit = raycastDoubing(e.clientX, e.clientY);
  if (hit && softBody) {
    e.stopPropagation();
    cameraResetAnim = null;
    dismissHint();

    controls.enabled = false;
    isGrabbingDoubing = true;
    activePointerId = e.pointerId;
    domEl.setPointerCapture(e.pointerId);
    wrap.classList.add('grabbing');

    computeHitWorldNormal(hit, hitNormalWorld);

    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hit.point);
    dragStartWorld.copy(hit.point);
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    lastMoveTime = performance.now();

    const grabInfo = softBody.beginGrab(hit.point, hitNormalWorld, hit.uv || null, hit.object.name);

    if (activeCategory === 'bouncy') {
      sound.playPoke(0.75);
      addSquishCount(1);
      spawnPopWord(e.clientX, e.clientY, 'poke');
    } else {
      // 脆皮版：若点在完整蜡壳上，等待破壳瞬间给重磅爆裂反馈；若点在裸泥或已碎区域，立刻播放泥/假水音
      if (!grabInfo.shellLocked) {
        sound.playPuttyPoke(crispyCoreMode, 0.8);
        addSquishCount(1);
        if (grabInfo.localIntegrity <= 0.06) {
          spawnPopWord(e.clientX, e.clientY, crispyCoreMode === 'slime' ? 'putty_slime' : 'putty_clay', 'crispy');
        }
      }
    }
  } else {
    controls.enabled = true;
  }
}, { capture: true });

domEl.addEventListener('pointermove', (e) => {
  if (isGrabbingDoubing && e.pointerId === activePointerId && softBody) {
    getNDC(e.clientX, e.clientY);
    raycaster.setFromCamera(ndc, camera);
    if (raycaster.ray.intersectPlane(dragPlane, dragNowWorld)) {
      const now = performance.now();
      const dt = (now - lastMoveTime) * 0.001;
      lastMoveTime = now;

      dragDeltaWorld.subVectors(dragNowWorld, dragStartWorld);

      // 脆皮版拖动时同步探测手指划过的豆兵表面点，实现“滑过去一路连环碾碎新蜡壳”！
      let extraHit = null;
      if (activeCategory === 'crispy' && waxSystem && waxSystem.waxLayers > 0) {
        const surfaceHit = raycastDoubing(e.clientX, e.clientY);
        if (surfaceHit) {
          extraHit = {
            point: surfaceHit.point,
            normal: computeHitWorldNormal(surfaceHit),
            uv: surfaceHit.uv || null,
            partName: surfaceHit.object.name,
          };
        }
      }

      softBody.updateGrab(dragDeltaWorld, dt, extraHit);

      const pixSpeed = Math.hypot(e.clientX - lastPointerX, e.clientY - lastPointerY) / Math.max(8, dt * 1000);
      if (pixSpeed > 0.35) {
        if (activeCategory === 'bouncy') {
          sound.playRub(Math.min(1.5, pixSpeed * 0.8));
        } else {
          sound.playPuttyRub(crispyCoreMode, Math.min(1.5, pixSpeed * 0.8));
        }
      }
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
    }
    return;
  }

  if (e.pointerType === 'mouse' && activePointers.size === 0) {
    const hover = raycastDoubing(e.clientX, e.clientY);
    wrap.classList.toggle('hover-doubing', !!hover);
  }
});

function handlePointerEnd(e) {
  activePointers.delete(e.pointerId);
  if (isGrabbingDoubing && e.pointerId === activePointerId) {
    try { domEl.releasePointerCapture(e.pointerId); } catch {}
    cancelActiveGrab(e.clientX, e.clientY);
  }
  if (activePointers.size === 0) {
    controls.enabled = true;
  }
}

domEl.addEventListener('pointerup', handlePointerEnd);
domEl.addEventListener('pointercancel', handlePointerEnd);

// ============================================================================
// 双层级 UI 控件绑定（一级：Q弹版 / 脆皮版；二级：各自专属功能）
// ============================================================================
const subBouncyEl = document.getElementById('sub-bouncy');
const subCrispyEl = document.getElementById('sub-crispy');
const waxStatusBar = document.getElementById('wax-status-bar');
const waxStatusDot = document.getElementById('wax-status-dot');
const waxStatusText = document.getElementById('wax-status-text');
const waxIntegrityTag = document.getElementById('wax-integrity-tag');
const btnClearWax = document.getElementById('btn-clear-wax');
const btnDipWax = document.getElementById('btn-dip-wax');
const dipBtnLabel = document.getElementById('dip-btn-label');
const dipLayerBadge = document.getElementById('dip-layer-badge');
const rowBounce = document.getElementById('row-bounce');

function syncWaxUI() {
  if (!waxSystem || !softBody) return;
  const isCrispy = activeCategory === 'crispy';
  waxStatusBar.classList.toggle('hidden', !isCrispy);
  if (!isCrispy) return;

  const lv = waxSystem.waxLayers;
  const colorDef = waxSystem.colorDef;
  const integrity = softBody.getAverageWaxIntegrity();
  const pct = Math.round(integrity * 100);

  waxStatusDot.style.background = lv > 0 ? colorDef.swatch : '#e6d6c3';
  dipLayerBadge.textContent = `${lv}/5`;

  if (lv === 0) {
    const coreName = crispyCoreMode === 'slime' ? '假水' : '橡皮泥';
    waxStatusText.textContent = `无蜡 · 纯${coreName}`;
    waxIntegrityTag.classList.add('hidden');
    btnClearWax.classList.add('hidden');
    dipBtnLabel.textContent = '蘸一层蜡';
    btnDipWax.classList.remove('maxed');
  } else {
    waxStatusText.textContent = `${colorDef.label} · ${lv}层`;
    waxIntegrityTag.classList.remove('hidden');
    btnClearWax.classList.remove('hidden');

    if (pct >= 96) {
      waxIntegrityTag.textContent = '完整 100%';
      waxIntegrityTag.classList.remove('cracked');
    } else if (pct > 18) {
      waxIntegrityTag.textContent = `完整 ${pct}%`;
      waxIntegrityTag.classList.add('cracked');
    } else {
      waxIntegrityTag.textContent = '已揉碎啦';
      waxIntegrityTag.classList.add('cracked');
    }

    if (lv >= 5 && pct >= 92) {
      dipBtnLabel.textContent = '已满厚壳';
      btnDipWax.classList.add('maxed');
    } else if (lv >= 5 && pct < 92) {
      dipBtnLabel.textContent = '回锅补蜡';
      btnDipWax.classList.remove('maxed');
    } else {
      dipBtnLabel.textContent = '蘸一层蜡';
      btnDipWax.classList.remove('maxed');
    }
  }
}

/** 一级主玩法切换：'bouncy'（Q弹版） <-> 'crispy'（脆皮版） */
function setCategory(cat) {
  if (cat !== 'bouncy' && cat !== 'crispy') return;
  activeCategory = cat;

  document.body.classList.toggle('mode-crispy', cat === 'crispy');
  document.querySelectorAll('.cat-btn').forEach((btn) => {
    const isAct = btn.dataset.category === cat;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
  });

  subBouncyEl.classList.toggle('hidden', cat !== 'bouncy');
  subCrispyEl.classList.toggle('hidden', cat !== 'crispy');
  rowBounce.classList.toggle('hidden', cat === 'crispy');

  if (softBody && waxSystem) {
    if (cat === 'bouncy') {
      waxSystem.setEnabled(false);
      softBody.setMode(bouncySubMode);
      sound.playRelease(0.55, bouncySubMode);
    } else {
      softBody.setMode(crispyCoreMode);
      waxSystem.setEnabled(true);
      sound.playPuttyPoke(crispyCoreMode, 0.65);
      if (!crispyHintShown) {
        crispyHintShown = true;
        showHint('点「蘸一层蜡」挂几层脆皮，或直接揉捏裸泥/假水~', 5000);
      }
    }
    updateDoubingSurfaceLook();
    syncWaxUI();
  }
}

document.querySelectorAll('.cat-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    setCategory(btn.dataset.category);
  });
});

// ---- 二级面板 A：Q弹版控件 ----
document.querySelectorAll('#sub-bouncy .sub-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#sub-bouncy .sub-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    bouncySubMode = btn.dataset.mode;
    if (softBody && activeCategory === 'bouncy') {
      softBody.setMode(bouncySubMode);
      sound.playRelease(0.6, bouncySubMode);
    }
  });
});

const btnSquish = document.getElementById('btn-squish');
function startBouncySquish(e) {
  e.preventDefault();
  dismissHint();
  btnSquish.classList.add('pressing');
  if (softBody) {
    softBody.setHoldSquish(true);
    sound.playPoke(0.95);
    addSquishCount(1);
    spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.36, 'squish');
  }
}
function stopBouncySquish() {
  if (!btnSquish.classList.contains('pressing')) return;
  btnSquish.classList.remove('pressing');
  if (softBody) {
    softBody.setHoldSquish(false);
    sound.playRelease(0.95, softBody.mode);
    spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.30, 'release');
  }
}
btnSquish.addEventListener('pointerdown', startBouncySquish);

const btnPat = document.getElementById('btn-pat');
btnPat.addEventListener('click', () => {
  dismissHint();
  if (!softBody) return;
  softBody.triggerPat();
  sound.playPat();
  addSquishCount(1);
  spawnPopWord(
    window.innerWidth * (0.45 + Math.random() * 0.1),
    window.innerHeight * 0.38,
    'pat'
  );
});

const btnFlip = document.getElementById('btn-flip');
btnFlip.addEventListener('click', () => {
  dismissHint();
  if (!softBody) return;
  const isUp = softBody.toggleUpsideDown();
  btnFlip.classList.toggle('toggled', isUp);
  btnFlip.querySelector('span').textContent = isUp ? '翻回来' : '倒立';
  sound.playFlip();
  spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.36, 'flip');
});

// ---- 二级面板 B：脆皮版控件 ----
function setCrispyCore(coreKey) {
  if (coreKey !== 'clay' && coreKey !== 'slime') return;
  crispyCoreMode = coreKey;
  document.querySelectorAll('.core-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.core === coreKey);
  });
  if (softBody && activeCategory === 'crispy') {
    softBody.setMode(crispyCoreMode);
    sound.playPuttyPoke(crispyCoreMode, 0.7);
    updateDoubingSurfaceLook();
    syncWaxUI();
  }
}

document.querySelectorAll('.core-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    setCrispyCore(btn.dataset.core);
  });
});

document.querySelectorAll('.swatch-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.swatch-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const colorKey = btn.dataset.color;
    if (waxSystem) {
      waxSystem.setWaxColor(colorKey);
      const def = getWaxColorDef(colorKey);
      if (waxSystem.waxLayers > 0 && softBody.getAverageWaxIntegrity() < 0.96) {
        showHint(`已切至「${def.label}」，下次蘸蜡即可裹上新颜色~`, 2600);
      }
    }
  });
});

btnDipWax.addEventListener('click', () => {
  dismissHint();
  if (!waxSystem) return;
  const ok = waxSystem.triggerDipLayer();
  if (ok) {
    spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.34, 'dip', 'crispy');
  } else if (waxSystem.waxLayers >= 5) {
    showHint('已经挂满 5 层最厚脆壳啦，快捏爆它试试！', 2600);
  }
});

btnClearWax.addEventListener('click', () => {
  if (!waxSystem) return;
  waxSystem.clearWax();
  sound.playRemold();
  showHint('已去蜡，现在是纯裸软泥/假水豆兵~', 2400);
});

const btnCrispySquish = document.getElementById('btn-crispy-squish');
function startCrispySquish(e) {
  e.preventDefault();
  dismissHint();
  if (waxSystem && waxSystem.isDipping()) return;
  btnCrispySquish.classList.add('pressing');
  if (softBody) {
    softBody.setHoldSquish(true);
    addSquishCount(1);
    if (!waxSystem || waxSystem.waxLayers === 0) {
      sound.playPuttyPoke(crispyCoreMode, 0.95);
      spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.36, 'squish', 'crispy');
    }
  }
}
function stopCrispySquish() {
  if (!btnCrispySquish.classList.contains('pressing')) return;
  btnCrispySquish.classList.remove('pressing');
  if (softBody) {
    softBody.setHoldSquish(false);
  }
}
btnCrispySquish.addEventListener('pointerdown', startCrispySquish);

window.addEventListener('pointerup', () => {
  stopBouncySquish();
  stopCrispySquish();
});
window.addEventListener('pointercancel', () => {
  stopBouncySquish();
  stopCrispySquish();
});

document.getElementById('btn-remold').addEventListener('click', () => {
  dismissHint();
  if (!softBody) return;
  softBody.remold();
  sound.playRemold();
  spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.36, 'remold', 'crispy');
});

// ---- 公共控件（视角回正 / 音效 / 背景主题 / 参数微调） ----
document.querySelectorAll('.btn-reset-cam').forEach((btn) => {
  btn.addEventListener('click', () => {
    cameraResetAnim = {
      startPos: camera.position.clone(),
      startTarget: controls.target.clone(),
      t: 0,
    };
  });
});

const btnSound = document.getElementById('btn-sound');
btnSound.addEventListener('click', () => {
  const next = !sound.enabled;
  sound.setEnabled(next);
  btnSound.classList.toggle('muted', !next);
  btnSound.classList.toggle('active', next);
  if (next) sound.playPat();
});

document.getElementById('btn-theme').addEventListener('click', () => {
  document.body.classList.remove(THEMES[themeIdx].bodyClass);
  themeIdx = (themeIdx + 1) % THEMES.length;
  const th = THEMES[themeIdx];
  document.body.classList.add(th.bodyClass);
  keyLight.color.setHex(th.spot);
});

const btnTune = document.getElementById('btn-tune');
const tunePanel = document.getElementById('tune-panel');
btnTune.addEventListener('click', () => {
  const open = tunePanel.classList.toggle('hidden');
  btnTune.classList.toggle('open', !open);
});

const sliderBrush = document.getElementById('slider-brush');
const sliderSoft = document.getElementById('slider-soft');
const sliderBounce = document.getElementById('slider-bounce');
const valBrush = document.getElementById('val-brush');
const valSoft = document.getElementById('val-soft');
const valBounce = document.getElementById('val-bounce');
const chkBubbles = document.getElementById('chk-bubbles');

function syncSliders() {
  const b = parseFloat(sliderBrush.value);
  const s = parseFloat(sliderSoft.value);
  const bn = parseFloat(sliderBounce.value);
  valBrush.textContent = `${b.toFixed(1)}x`;
  valSoft.textContent = `${s.toFixed(1)}x`;
  valBounce.textContent = `${bn.toFixed(1)}x`;
  if (softBody) {
    softBody.setUserParam('brush', b);
    softBody.setUserParam('softness', s);
    softBody.setUserParam('bounciness', bn);
  }
}

[sliderBrush, sliderSoft, sliderBounce].forEach((el) => el.addEventListener('input', syncSliders));
chkBubbles.addEventListener('change', () => {
  bubblesEnabled = chkBubbles.checked;
});
document.getElementById('btn-tune-reset').addEventListener('click', () => {
  sliderBrush.value = '1.0';
  sliderSoft.value = '1.0';
  sliderBounce.value = '1.0';
  chkBubbles.checked = true;
  bubblesEnabled = true;
  syncSliders();
});

// ============================================================================
// 自适应窗口缩放与主渲染循环
// ============================================================================
function onResize() {
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  const ideal = computeIdealCamPos(w, h);
  camera.aspect = w / h;
  camera.fov = ideal.fovDeg;
  DEFAULT_CAM_POS.copy(ideal.pos);
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}
window.addEventListener('resize', onResize);
onResize();

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();

  if (cameraResetAnim) {
    cameraResetAnim.t = Math.min(1, cameraResetAnim.t + dt * 3.2);
    const e = 1 - Math.pow(1 - cameraResetAnim.t, 3);
    camera.position.lerpVectors(cameraResetAnim.startPos, DEFAULT_CAM_POS, e);
    controls.target.lerpVectors(cameraResetAnim.startTarget, DEFAULT_CAM_TARGET, e);
    if (cameraResetAnim.t >= 1) cameraResetAnim = null;
  }

  if (softBody) {
    softBody.update(dt);
  }
  if (waxSystem) {
    waxSystem.update(dt);
  }
  controls.update();
  renderer.render(scene, camera);
}
animate();
