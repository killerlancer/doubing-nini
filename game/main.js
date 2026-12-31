import * as THREE from 'three';
import { GLTFLoader } from './vendor/three/GLTFLoader.js';
import { OrbitControls } from './vendor/three/OrbitControls.js';
import { RoomEnvironment } from './vendor/three/RoomEnvironment.js';
import { DoubingSoftBody } from './softbody.js';
import { SquishSoundEngine } from './sound.js';

// ============================================================================
// 桌面主题配色（与 CSS 联动）
// ============================================================================
const THEMES = [
  { key: 'cream', bodyClass: 'theme-cream', floor: 0xf0e7db, fog: 0xf2eae0, spot: 0xfff8f0 },
  { key: 'pink',  bodyClass: 'theme-pink',  floor: 0xf8dde5, fog: 0xfae6ec, spot: 0xfff5f8 },
  { key: 'mint',  bodyClass: 'theme-mint',  floor: 0xddebf0, fog: 0xe6f1f5, spot: 0xf4fcff },
];
let themeIdx = 0;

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

// 柔和室光环境贴图（还原真实短毛绒丝绒漫反射层次，色彩浓郁不发白）
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.30;
pmrem.dispose();

// 相机（接近实物人像微长焦视角，并自适应横/竖屏距离）
const camera = new THREE.PerspectiveCamera(
  36,
  wrap.clientWidth / wrap.clientHeight,
  0.1,
  60
);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0.0, 0.86, 0.0);
const DEFAULT_CAM_POS = new THREE.Vector3(0.0, 1.36, 4.80);

function computeIdealCamPos(w, h) {
  const aspect = Math.max(0.35, w / Math.max(1, h));
  const fovDeg = aspect < 0.85 ? 42 : 36;
  const fovRad = THREE.MathUtils.degToRad(fovDeg);
  // 保证竖屏手机左右两侧（含压扁变宽后的豆兵）与横屏上下都有充足留白
  const distForHeight = 3.15 / (2 * Math.tan(fovRad * 0.5));
  const distForWidth = 2.45 / (2 * Math.tan(fovRad * 0.5) * aspect);
  const dist = Math.max(4.75, distForHeight, distForWidth);
  return {
    fovDeg,
    pos: new THREE.Vector3(0.0, 0.86 + dist * 0.11, dist),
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
controls.maxPolarAngle = Math.PI * 0.492; // 防止视角穿到地板下方
controls.update();

// 三点影棚柔光 + 接触阴影地面（色彩温润浓郁，不泛灰白雾）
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
keyLight.shadow.camera.top = 2.6;
keyLight.shadow.camera.bottom = -2.0;
keyLight.shadow.bias = -0.0004;
keyLight.shadow.radius = 4.5;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xeef5ff, 0.42);
fillLight.position.set(-3.4, 2.5, 2.4);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xfff6ee, 0.52);
rimLight.position.set(0.3, 3.2, -3.6);
scene.add(rimLight);

// 柔和桌面（透明接收阴影层 + 温润柔和圆台光晕）
const shadowFloorMat = new THREE.ShadowMaterial({
  color: 0x5c4a3e,
  opacity: 0.22,
});
const shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), shadowFloorMat);
shadowFloor.rotation.x = -Math.PI / 2;
shadowFloor.position.y = 0.001;
shadowFloor.receiveShadow = true;
scene.add(shadowFloor);

// 柔和的底部微发光圆垫（让豆兵脚下有立体空间锚点）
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
};

function spawnPopWord(clientX, clientY, type = 'poke') {
  if (!bubblesEnabled) return;
  const list = POP_WORDS[type] || POP_WORDS.poke;
  const word = list[Math.floor(Math.random() * list.length)];
  const el = document.createElement('div');
  el.className = 'pop-word';
  el.textContent = word;
  const jitterX = (Math.random() - 0.5) * 34;
  const jitterY = (Math.random() - 0.5) * 20 - 18;
  el.style.left = `${clientX + jitterX}px`;
  el.style.top = `${clientY + jitterY}px`;
  fxLayer.appendChild(el);
  setTimeout(() => el.remove(), 860);
}

let hintDismissed = false;
function dismissHint() {
  if (hintDismissed) return;
  hintDismissed = true;
  hintToast.classList.add('hide');
}
setTimeout(dismissHint, 6500);

// ============================================================================
// 加载豆兵 3D 模型并升级毛绒材质 + 绑定软体物理引擎
// ============================================================================
let softBody = null;
let interactiveMeshes = [];
let cameraResetAnim = null;

function upgradeToPlushMaterial(mat, meshName) {
  if (!mat) return mat;
  const lower = (meshName || '').toLowerCase();
  const isTag = lower.includes('tag');
  const isBody = lower.includes('body');
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // 关键修复：主体贴图水平保持 Repeat（无缝背面），垂直强制 ClampToEdge（杜绝压扁斜视时 Mipmap 跨顶底边缘串色！）
  for (const tex of [mat.map, mat.normalMap, mat.roughnessMap]) {
    if (!tex) continue;
    tex.anisotropy = maxAniso;
    if (isBody) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
    }
  }

  // 将标准 glTF PBR 材质平滑升级为支持 Sheen 绒毛柔光的 MeshPhysicalMaterial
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
    side: isTag ? THREE.DoubleSide : THREE.FrontSide,
  });
  return phys;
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

    // 初始化实时软体物理引擎
    softBody = new DoubingSoftBody(rootGroup);
    // 轻盈软萌的登场小跳 Duang 落地
    softBody.gHop = 0.28;
    softBody.gHopVel = -0.3;
    softBody.gSquash = -0.06;

    // 暴露调试钩子，便于自动化验收（不影响正常游戏）
    window.__doubing = { softBody, camera, controls };

    loaderEl.classList.add('fade-out');
  },
  undefined,
  (err) => {
    console.error('加载豆兵模型失败:', err);
    loaderEl.querySelector('.loader-text').textContent = '加载失败，请通过本地服务打开页面';
  }
);

// ============================================================================
// 丝滑指针交互（电脑鼠标 + 手机多点触控无缝区分“捏豆兵”与“转视角”）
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

function cancelActiveGrab(clientX, clientY) {
  if (!isGrabbingDoubing || !softBody) return;
  const intensity = softBody.endGrab();
  sound.playRelease(intensity, softBody.mode);
  if (intensity > 0.48 && clientX !== undefined) {
    spawnPopWord(clientX, clientY, 'release');
  }
  isGrabbingDoubing = false;
  activePointerId = null;
  controls.enabled = true;
  wrap.classList.remove('grabbing');
}

const domEl = renderer.domElement;

domEl.addEventListener('pointerdown', (e) => {
  activePointers.add(e.pointerId);

  // 多指触控（比如双指缩放旋转）立即释放单指捏捏，交给 OrbitControls 丝滑缩放
  if (activePointers.size > 1) {
    if (isGrabbingDoubing) cancelActiveGrab();
    controls.enabled = true;
    return;
  }

  // 右键 / 中键始终留给旋转观察
  if (e.pointerType === 'mouse' && e.button !== 0) {
    controls.enabled = true;
    return;
  }

  const hit = raycastDoubing(e.clientX, e.clientY);
  if (hit && softBody) {
    e.stopPropagation();
    cameraResetAnim = null;
    dismissHint();

    // 锁定镜头旋转，专心捏豆兵！
    controls.enabled = false;
    isGrabbingDoubing = true;
    activePointerId = e.pointerId;
    domEl.setPointerCapture(e.pointerId);
    wrap.classList.add('grabbing');

    // 计算世界空间表面法线
    if (hit.face) {
      normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      hitNormalWorld.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
    } else {
      hitNormalWorld.subVectors(camera.position, hit.point).normalize();
    }

    // 建立垂直于相机的拖拽平面，让手指往任意方向拖拽都 1:1 跟手
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hit.point);
    dragStartWorld.copy(hit.point);
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    lastMoveTime = performance.now();

    softBody.beginGrab(hit.point, hitNormalWorld);
    sound.playPoke(0.75);
    addSquishCount(1);
    spawnPopWord(e.clientX, e.clientY, 'poke');
  } else {
    // 点在空白桌面 -> 允许自由旋转观赏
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
      softBody.updateGrab(dragDeltaWorld, dt);

      const pixSpeed = Math.hypot(e.clientX - lastPointerX, e.clientY - lastPointerY) / Math.max(8, dt * 1000);
      if (pixSpeed > 0.35) {
        sound.playRub(Math.min(1.5, pixSpeed * 0.8));
      }
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
    }
    return;
  }

  // 鼠标悬停在豆兵上时切换手指光标提示可捏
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
// UI 控件绑定
// ============================================================================
// 1. 三种手感切换
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const mode = btn.dataset.mode;
    if (softBody) {
      softBody.setMode(mode);
      sound.playRelease(0.6, mode);
    }
  });
});

// 2. 按住压扁大招（手机/电脑单手按住，豆兵直接变身视频同款大胖扁饼！）
const btnSquish = document.getElementById('btn-squish');
function startSquishHold(e) {
  e.preventDefault();
  dismissHint();
  btnSquish.classList.add('pressing');
  if (softBody) {
    softBody.setHoldSquish(true);
    sound.playPoke(0.95);
    addSquishCount(1);
    const rect = btnSquish.getBoundingClientRect();
    spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.36, 'squish');
  }
}
function stopSquishHold() {
  if (!btnSquish.classList.contains('pressing')) return;
  btnSquish.classList.remove('pressing');
  if (softBody) {
    softBody.setHoldSquish(false);
    sound.playRelease(0.95, softBody.mode);
    spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.30, 'release');
  }
}
btnSquish.addEventListener('pointerdown', startSquishHold);
window.addEventListener('pointerup', stopSquishHold);
window.addEventListener('pointercancel', stopSquishHold);

// 3. 拍一拍按钮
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

// 4. 一键倒立按钮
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

// 5. 复位视角按钮
document.getElementById('btn-reset-cam').addEventListener('click', () => {
  cameraResetAnim = {
    startPos: camera.position.clone(),
    startTarget: controls.target.clone(),
    t: 0,
  };
});

// 6. 音效开关
const btnSound = document.getElementById('btn-sound');
btnSound.addEventListener('click', () => {
  const next = !sound.enabled;
  sound.setEnabled(next);
  btnSound.classList.toggle('muted', !next);
  btnSound.classList.toggle('active', next);
  if (next) sound.playPat();
});

// 7. 桌面背景主题切换
document.getElementById('btn-theme').addEventListener('click', () => {
  document.body.classList.remove(THEMES[themeIdx].bodyClass);
  themeIdx = (themeIdx + 1) % THEMES.length;
  const th = THEMES[themeIdx];
  document.body.classList.add(th.bodyClass);
  keyLight.color.setHex(th.spot);
});

// 8. 手感微调面板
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

  // 视角平滑复位动画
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
  controls.update();
  renderer.render(scene, camera);
}
animate();
