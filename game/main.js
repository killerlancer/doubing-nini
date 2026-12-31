import * as THREE from 'three';
import { GLTFLoader } from './vendor/three/GLTFLoader.js';
import { OrbitControls } from './vendor/three/OrbitControls.js';
import { RoomEnvironment } from './vendor/three/RoomEnvironment.js';
import { DoubingSoftBody } from './softbody.js?v=20261231c';
import { CrispyDoubingEngine, CRISPY_CORES } from './crispy_engine.js?v=20261231c';
import { SquishSoundEngine } from './sound.js?v=20261231c';
import { getWaxColorDef } from './wax.js?v=20261231c';
import {
  APP_VERSION,
  SITE_NAME,
  SITE_SUBTITLE,
  CHARACTERS,
  DEFAULT_CHARACTER_ID,
  getCharacterById,
  getPlayableCharacters,
  isPlayableCharacter,
  hasCharacter,
} from './characters.js?v=20261231c';

// ============================================================================
// 桌面主题配色（大厅与游玩页共享联动 + 本地记忆）
// ============================================================================
const THEMES = [
  { key: 'cream', label: '奶油桌', bodyClass: 'theme-cream', floor: 0xf0e7db, fog: 0xf2eae0, spot: 0xfff8f0 },
  { key: 'pink',  label: '樱花粉', bodyClass: 'theme-pink',  floor: 0xf8dde5, fog: 0xfae6ec, spot: 0xfff5f8 },
  { key: 'mint',  label: '薄荷蓝', bodyClass: 'theme-mint',  floor: 0xddebf0, fog: 0xe6f1f5, spot: 0xf4fcff },
];
const STORAGE_THEME_KEY = 'nini_theme';
const STORAGE_CHAR_KEY = 'nini_active_character';

let themeIdx = 0;
try {
  const savedTheme = localStorage.getItem(STORAGE_THEME_KEY);
  const foundIdx = THEMES.findIndex((t) => t.key === savedTheme);
  if (foundIdx >= 0) themeIdx = foundIdx;
} catch {}

// 视图模式与顶层玩法状态
let currentView = 'lobby';      // 'lobby' | 'play'
let activeCategory = 'bouncy';  // 'bouncy'（Q弹版） | 'crispy'（脆皮版）
let bouncySubMode = 'plush';    // 'plush' | 'jelly' | 'slow'
let crispyCoreMode = 'clay';    // 'clay'（橡皮泥） | 'slime'（假水）
let crispyHintShown = false;

let currentCharacter = getCharacterById(DEFAULT_CHARACTER_ID);
let selectedWaxColor = currentCharacter.defaultWaxColor || 'cream';
let userPickedWaxColor = false;
let loadToken = 0;

// ============================================================================
// DOM 引用
// ============================================================================
const lobbyViewEl = document.getElementById('lobby-view');
const lobbyPlayableGridEl = document.getElementById('lobby-playable-grid');
const lobbyUpcomingGridEl = document.getElementById('lobby-upcoming-grid');
const lobbyCountNumEl = document.getElementById('lobby-count-num');
const lobbyThemeLabelEl = document.getElementById('lobby-theme-label');
const lobbyToastEl = document.getElementById('lobby-toast');
const btnLobbyTheme = document.getElementById('btn-lobby-theme');
const btnBackLobby = document.getElementById('btn-back-lobby');

const wrap = document.getElementById('canvas-wrap');
const fxLayer = document.getElementById('fx-layer');
const loaderEl = document.getElementById('loader');
const loaderTextEl = document.getElementById('loader-text') || loaderEl.querySelector('.loader-text');
const brandTitleEl = document.getElementById('brand-title') || document.querySelector('.brand-title');
const hintToast = document.getElementById('hint-toast');
const countNumEl = document.getElementById('count-num');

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
const btnTune = document.getElementById('btn-tune');
const tunePanel = document.getElementById('tune-panel');

// ============================================================================
// 初始化场景、相机、渲染器与影棚柔光
// ============================================================================
const scene = new THREE.Scene();
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(wrap.clientWidth || window.innerWidth, wrap.clientHeight || window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.96;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
wrap.appendChild(renderer.domElement);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.34;
pmrem.dispose();

const camera = new THREE.PerspectiveCamera(
  36,
  (wrap.clientWidth || window.innerWidth) / Math.max(1, wrap.clientHeight || window.innerHeight),
  0.1,
  60
);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0.0, currentCharacter.cameraTargetY ?? 0.88, 0.0);
const DEFAULT_CAM_POS = new THREE.Vector3(0.0, 1.38, 4.85);

function computeIdealCamPos(w, h, charCfg = currentCharacter) {
  const safeW = Math.max(1, w || window.innerWidth);
  const safeH = Math.max(1, h || window.innerHeight);
  const aspect = Math.max(0.35, safeW / safeH);
  const fovDeg = aspect < 0.85 ? 43 : 36;
  const fovRad = THREE.MathUtils.degToRad(fovDeg);
  const distForHeight = 3.35 / (2 * Math.tan(fovRad * 0.5));
  const distForWidth = 2.55 / (2 * Math.tan(fovRad * 0.5) * aspect);
  const distScale = charCfg?.cameraDistScale ?? 1.0;
  const targetY = charCfg?.cameraTargetY ?? 0.88;
  const dist = Math.max(4.85, distForHeight, distForWidth) * distScale;
  return {
    fovDeg,
    targetY,
    pos: new THREE.Vector3(0.0, targetY + 0.02 + dist * 0.11, dist),
  };
}
{
  const initCam = computeIdealCamPos(wrap.clientWidth, wrap.clientHeight, currentCharacter);
  camera.fov = initCam.fovDeg;
  DEFAULT_CAM_TARGET.set(0.0, initCam.targetY, 0.0);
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

const hemiLight = new THREE.HemisphereLight(0xfffaf2, 0xd0c2b2, 0.48);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff7ee, 1.28);
keyLight.position.set(2.8, 4.8, 3.6);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 1.0;
keyLight.shadow.camera.far = 14.0;
keyLight.shadow.camera.left = -2.4;
keyLight.shadow.camera.right = 2.4;
keyLight.shadow.camera.top = 2.8;
keyLight.shadow.camera.bottom = -2.2;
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

function applyTheme(idx) {
  themeIdx = ((idx % THEMES.length) + THEMES.length) % THEMES.length;
  for (const t of THEMES) {
    document.body.classList.remove(t.bodyClass);
  }
  const th = THEMES[themeIdx];
  document.body.classList.add(th.bodyClass);
  keyLight.color.setHex(th.spot);
  if (lobbyThemeLabelEl) {
    lobbyThemeLabelEl.textContent = th.label;
  }
  try {
    localStorage.setItem(STORAGE_THEME_KEY, th.key);
  } catch {}
}

function cycleTheme() {
  applyTheme(themeIdx + 1);
}

applyTheme(themeIdx);

// ============================================================================
// 音效、计数与萌字气泡特效
// ============================================================================
const sound = new SquishSoundEngine();
let bubblesEnabled = true;
let squishCount = parseInt(localStorage.getItem('doubing_squish_count') || '0', 10) || 0;

function syncSquishCountUI() {
  const txt = String(squishCount);
  if (countNumEl) countNumEl.textContent = txt;
  if (lobbyCountNumEl) lobbyCountNumEl.textContent = txt;
}
syncSquishCountUI();

function addSquishCount(delta = 1) {
  squishCount += delta;
  syncSquishCountUI();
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
  crack_thin: ['咔嚓~', '脆壳裂啦!', '嘎嘣~'],
  crack_thick: ['嘎嘣!!', '大片爆壳!!', '咔啦啦!!', '超厚脆!!'],
  crackle: ['咔滋咔滋', '又碎一块~', '脆爽!'],
  putty_clay: ['按扁啦~', '哑光软泥', '捏出坑!'],
  putty_slime: ['啵唧~', '软润假水', '黏乎乎~'],
  dip: ['蘸蜡啦~', '挂厚一层!', '冷却结壳!'],
  remold: ['揉圆啦~', '复原咯!'],
};

function spawnPopWord(clientX, clientY, type = 'poke', styleClass = '') {
  if (!bubblesEnabled || currentView !== 'play') return;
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
  if (currentView !== 'play') return;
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

let lobbyToastTimer = null;
function showLobbyToast(text, durationMs = 2600) {
  if (!lobbyToastEl) return;
  if (lobbyToastTimer) clearTimeout(lobbyToastTimer);
  lobbyToastEl.textContent = text;
  lobbyToastEl.classList.add('show');
  lobbyToastTimer = setTimeout(() => {
    lobbyToastEl.classList.remove('show');
  }, durationMs);
}

// ============================================================================
// 首页「椅孙捏捏乐」选角大厅渲染（2 位可玩精装大卡 + 4 位筹备预告卡）
// ============================================================================
function renderLobbyCards() {
  if (lobbyPlayableGridEl) lobbyPlayableGridEl.innerHTML = '';
  if (lobbyUpcomingGridEl) lobbyUpcomingGridEl.innerHTML = '';

  const playableList = getPlayableCharacters();
  const upcomingList = CHARACTERS.filter((c) => !c.ready);

  // 1. 渲染已上线可玩精装大卡
  for (const ch of playableList) {
    if (!lobbyPlayableGridEl) break;
    const card = document.createElement('article');
    card.className = 'char-card playable';
    card.dataset.char = ch.id;
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `开始捏捏 ${ch.name}（${ch.krName} · ${ch.member}）`);
    card.style.setProperty('--char-accent', ch.accent);
    card.style.setProperty('--char-accent-dark', ch.accentDark);
    card.style.setProperty('--char-accent-soft', ch.accentSoft);
    card.style.setProperty('--char-glow', ch.cardGlow || '');
    card.style.setProperty('--char-btn-bg', ch.primaryBtnBg);
    card.style.setProperty('--char-btn-shadow', ch.primaryBtnShadow);

    const tagsHtml = (ch.tags || [])
      .map((tag) => `<span class="card-tag">${tag}</span>`)
      .join('');

    card.innerHTML = `
      <div class="card-thumb-stage">
        <span class="status-badge ready"><i class="badge-dot"></i>可游玩</span>
        <img class="card-thumb-img" src="${ch.thumb}" alt="${ch.name} 3D 封面" loading="eager" decoding="async" />
      </div>
      <div class="card-body">
        <div class="card-title-row">
          <div class="card-name-group">
            <h3 class="card-name">${ch.name}</h3>
            <span class="card-kr">${ch.krName}</span>
          </div>
          <span class="card-member-pill">${ch.member}</span>
        </div>
        <p class="card-tagline">${ch.tagline || ''}</p>
        <div class="card-tags">${tagsHtml}</div>
        <div class="card-cta">
          <span class="card-cta-btn">
            <span>开始捏捏</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
          </span>
        </div>
      </div>
    `;

    const handleEnter = () => {
      enterCharacter(ch.id);
    };
    card.addEventListener('click', handleEnter);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleEnter();
      }
    });

    lobbyPlayableGridEl.appendChild(card);
  }

  // 2. 渲染 4 张软萌雾面预告卡
  for (const ch of upcomingList) {
    if (!lobbyUpcomingGridEl) break;
    const card = document.createElement('article');
    card.className = 'char-card upcoming';
    card.dataset.char = ch.id;
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `${ch.name}（${ch.krName} · ${ch.member}）制作中`);
    card.style.setProperty('--char-accent', ch.accent);
    card.style.setProperty('--char-accent-dark', ch.accentDark);
    card.style.setProperty('--char-accent-soft', ch.accentSoft);
    card.style.setProperty('--char-tint', ch.cardTint || 'rgba(255, 248, 242, 0.56)');

    card.innerHTML = `
      <span class="upcoming-badge">制作中</span>
      <div class="upcoming-avatar-wrap">
        <img class="upcoming-avatar-img" src="${ch.thumb}" alt="${ch.name} 预告剪影" loading="lazy" decoding="async" />
      </div>
      <div class="upcoming-meta">
        <h3 class="upcoming-name">${ch.name}</h3>
        <span class="upcoming-sub">${ch.krName}</span>
        <span class="upcoming-member">${ch.member}</span>
      </div>
    `;

    const handleUpcomingClick = () => {
      card.classList.remove('is-shaking');
      // 强制回流以保证连续点击也能重新触发抖动动画
      void card.offsetWidth;
      card.classList.add('is-shaking');
      showLobbyToast(`「${ch.name}」正在 3D 捏造中，敬请期待~`);
    };

    card.addEventListener('click', handleUpcomingClick);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleUpcomingClick();
      }
    });
    card.addEventListener('animationend', () => {
      card.classList.remove('is-shaking');
    });

    lobbyUpcomingGridEl.appendChild(card);
  }
}

// ============================================================================
// URL 参数同步（history.replaceState，不污染浏览器历史栈）
// ============================================================================
function updateUrlCharParam(charId = null) {
  try {
    const url = new URL(window.location.href);
    if (charId) {
      url.searchParams.set('char', charId);
    } else {
      url.searchParams.delete('char');
    }
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch {}
}

// ============================================================================
// 角色主题联动、零泄漏模型销毁与「大厅 ⇄ 游玩」双向丝滑切换
// ============================================================================
let softBody = null;         // Q弹版专属弹性软体引擎
let crispyEngine = null;     // 脆皮版完全独立全方位捏合 + 真3D大板块碎壳引擎
let currentRootGroup = null; // 当前已挂载到场景的角色根容器
let interactiveMeshes = [];
let cameraResetAnim = null;

function applyCharacterTheme(charCfg) {
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--accent', charCfg.accent || '#e4474d');
  rootStyle.setProperty('--accent-dark', charCfg.accentDark || charCfg.accent || '#c72e35');
  rootStyle.setProperty('--accent-soft', charCfg.accentSoft || 'rgba(228, 71, 77, 0.14)');
  rootStyle.setProperty('--brand-dot-bg', charCfg.dotGradient || 'linear-gradient(135deg, #2f384b 0%, #e4474d 100%)');
  if (charCfg.primaryBtnBg) rootStyle.setProperty('--primary-btn-bg', charCfg.primaryBtnBg);
  if (charCfg.primaryBtnHover) rootStyle.setProperty('--primary-btn-hover', charCfg.primaryBtnHover);
  if (charCfg.primaryBtnShadow) rootStyle.setProperty('--primary-btn-shadow', charCfg.primaryBtnShadow);

  document.title = charCfg.pageTitle || `${charCfg.name} · ${SITE_NAME}`;
  if (brandTitleEl) brandTitleEl.textContent = charCfg.name;
  if (loaderTextEl) loaderTextEl.textContent = charCfg.loaderText;
  if (Array.isArray(charCfg.squishWords) && charCfg.squishWords.length > 0) {
    POP_WORDS.squish = charCfg.squishWords;
  }

  // 动态更新按钮悬浮提示里的角色名
  const charName = charCfg.name || '椅孙';
  const btnSq = document.getElementById('btn-squish');
  const btnPt = document.getElementById('btn-pat');
  const btnDip = document.getElementById('btn-dip-wax');
  const btnCSq = document.getElementById('btn-crispy-squish');
  const btnRem = document.getElementById('btn-remold');
  if (btnSq) btnSq.title = `按住把${charName}压成扁胖大饼，松手弹飞`;
  if (btnPt) btnPt.title = `拍一拍${charName}`;
  if (btnDip) btnDip.title = `将${charName}浸入热蜡锅，多蘸一层更脆更响！`;
  if (btnCSq) btnCSq.title = `按住模拟双手夹扁整只${charName}，大片爆壳！`;
  if (btnRem) btnRem.title = `把捏扁捏歪的软泥${charName}揉回圆滚滚`;
}

function syncWaxPaletteSelection(colorKey) {
  selectedWaxColor = colorKey;
  document.querySelectorAll('.swatch-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.color === colorKey);
  });
}

function updateCameraPresetForCharacter(charCfg, smooth = false) {
  const ideal = computeIdealCamPos(wrap.clientWidth, wrap.clientHeight, charCfg);
  camera.fov = ideal.fovDeg;
  camera.updateProjectionMatrix();
  DEFAULT_CAM_TARGET.set(0.0, ideal.targetY, 0.0);
  DEFAULT_CAM_POS.copy(ideal.pos);

  if (smooth) {
    cameraResetAnim = {
      startPos: camera.position.clone(),
      startTarget: controls.target.clone(),
      t: 0,
    };
  } else {
    cameraResetAnim = null;
    camera.position.copy(DEFAULT_CAM_POS);
    controls.target.copy(DEFAULT_CAM_TARGET);
    controls.update();
  }
}

function upgradeToPlushMaterial(mat, meshName) {
  if (!mat) return mat;
  const lower = (meshName || '').toLowerCase();
  const isTag = lower.includes('tag') || lower.includes('strap') || lower.includes('loop');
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
  phys.userData = { isTag };
  return phys;
}

const DISPOSABLE_TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
];

/** 递归安全释放任意 Three.js Object3D 树上的所有 Geometry / Material / Texture */
function disposeObject3D(rootObj) {
  if (!rootObj) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();

  rootObj.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.geometry) geometries.add(obj.geometry);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      materials.add(mat);
      for (const key of DISPOSABLE_TEXTURE_KEYS) {
        const tex = mat[key];
        if (tex && typeof tex.dispose === 'function') {
          textures.add(tex);
        }
      }
    }
  });

  if (rootObj.parent) {
    rootObj.parent.remove(rootObj);
  }
  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
}

/**
 * 随玩法精准切换角色本体的真实物理材质观感：
 * - Q弹版：柔和短毛绒丝绒
 * - 脆皮版 · 橡皮泥：浓郁鲜艳的哑光磨砂粘土/软泥（与半透硬白蜡壳形成极强反差！）
 * - 脆皮版 · 假水：湿润柔滑微反光软泥
 */
function updateDoubingSurfaceLook() {
  const coreCfg = CRISPY_CORES[crispyCoreMode];
  for (const mesh of interactiveMeshes) {
    const mat = mesh.material;
    if (!mat || !mat.isMeshPhysicalMaterial || mat.userData?.isTag) continue;

    if (activeCategory === 'bouncy') {
      mat.roughness = 0.91;
      mat.sheen = 0.36;
      mat.clearcoat = 0.0;
      mat.normalScale.set(0.75, 0.75);
    } else {
      mat.roughness = coreCfg.roughness;
      mat.sheen = coreCfg.sheen;
      mat.clearcoat = coreCfg.clearcoat;
      mat.clearcoatRoughness = 0.22;
      mat.normalScale.set(crispyCoreMode === 'clay' ? 0.35 : 0.16, crispyCoreMode === 'clay' ? 0.35 : 0.16);
    }
    mat.needsUpdate = true;
  }
}

/** 重置当前全部进行中的抓取 / 双指夹捏 / 压扁 / 倒立按钮状态 */
function resetInteractionState() {
  if (isGrabbingDoubing) {
    isGrabbingDoubing = false;
    activePointerId = null;
  }
  if (isTwoFingerSqueezing) {
    isTwoFingerSqueezing = false;
    if (crispyEngine) crispyEngine.endTwoFingerPinch();
  }
  activePointers.clear();
  if (softBody) {
    softBody.activeGrab = null;
    softBody.holdSquish = false;
  }
  if (crispyEngine) {
    crispyEngine.activePress = null;
    crispyEngine.pinchState = null;
    crispyEngine.holdSqueeze = false;
  }
  controls.enabled = true;
  wrap.classList.remove('grabbing', 'hover-doubing');

  const btnSq = document.getElementById('btn-squish');
  if (btnSq) btnSq.classList.remove('pressing');
  const btnCSq = document.getElementById('btn-crispy-squish');
  if (btnCSq) btnCSq.classList.remove('pressing');
  const btnFl = document.getElementById('btn-flip');
  if (btnFl) {
    btnFl.classList.remove('toggled');
    const sp = btnFl.querySelector('span');
    if (sp) sp.textContent = '倒立';
  }
}

/** 彻底卸载并释放当前场上的角色模型与双物理引擎（零残留、零内存泄漏） */
function disposeCurrentCharacter() {
  resetInteractionState();

  if (crispyEngine) {
    crispyEngine.dispose();
    crispyEngine = null;
  }
  if (softBody) {
    softBody.dispose();
    softBody = null;
  }
  if (currentRootGroup) {
    disposeObject3D(currentRootGroup);
    currentRootGroup = null;
  }
  interactiveMeshes = [];
}

const gltfLoader = new GLTFLoader();

/**
 * 加载并挂载指定可玩角色（内置 loadToken 与视图态双重防竞态保护）
 */
function loadCharacter(charId, options = {}) {
  const targetChar = getCharacterById(charId);
  const isInitial = !currentRootGroup;

  if (!isInitial && !options.force && currentCharacter && currentCharacter.id === targetChar.id) {
    return Promise.resolve(true);
  }

  const token = ++loadToken;
  resetInteractionState();
  currentCharacter = targetChar;
  applyCharacterTheme(targetChar);

  if (loaderTextEl) {
    loaderTextEl.textContent = targetChar.loaderText;
  }
  loaderEl.classList.toggle('switching', !isInitial);
  loaderEl.classList.remove('fade-out');

  return new Promise((resolve) => {
    gltfLoader.load(
      targetChar.modelUrl,
      (gltf) => {
        // 竞态保护：若加载期间用户已返回大厅或点选了另一个角色，立刻释放过期模型！
        if (token !== loadToken || currentView !== 'play') {
          disposeObject3D(gltf.scene);
          resolve(false);
          return;
        }

        // 先彻底销毁旧角色与双引擎，再挂载新角色，保证任意时刻场景中只有一个角色实例
        disposeCurrentCharacter();

        const model = gltf.scene;
        const rootGroup = new THREE.Group();
        rootGroup.name = `${targetChar.id}_Interactive_Root`;
        rootGroup.add(model);
        scene.add(rootGroup);

        const nextMeshes = [];
        model.traverse((obj) => {
          if (obj.isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            const oldMat = obj.material;
            obj.material = upgradeToPlushMaterial(oldMat, obj.name);
            // 释放 GLTF 原始壳体材质（纹理已转移到新 MeshPhysicalMaterial 上，不可销毁纹理）
            if (oldMat && oldMat !== obj.material && typeof oldMat.dispose === 'function') {
              oldMat.dispose();
            }
            nextMeshes.push(obj);
          }
        });

        interactiveMeshes = nextMeshes;
        currentRootGroup = rootGroup;
        currentCharacter = targetChar;

        // 1. 初始化 Q弹版专属弹性引擎
        softBody = new DoubingSoftBody(rootGroup);

        // 2. 初始化脆皮版完全独立引擎（100% 自适应新角色包围盒、蜡锅与 Voronoi 碎壳）
        crispyEngine = new CrispyDoubingEngine(
          scene,
          renderer,
          rootGroup,
          softBody.parts,
          sound,
          {
            onCrackPop: (worldPos, layers, kind) => {
              addSquishCount(1);
              const pt = worldToScreen(worldPos);
              if (kind === 'major') {
                spawnPopWord(pt.x, pt.y, layers >= 4 ? 'crack_thick' : 'crack_thin', layers >= 4 ? 'boom' : 'crispy');
              } else {
                spawnPopWord(pt.x, pt.y, 'crackle', 'crispy');
              }
            },
            onStateChange: () => {
              syncWaxUI();
            },
          }
        );

        // 3. 更新主题配色、页面标题、镜头目标与距离
        applyCharacterTheme(targetChar);
        updateCameraPresetForCharacter(targetChar, false);

        // 4. 完整保留用户的手感微调、大类模式、内芯与蜡锅选色设置
        if (!userPickedWaxColor && targetChar.defaultWaxColor) {
          syncWaxPaletteSelection(targetChar.defaultWaxColor);
        }
        crispyEngine.setWaxColor(selectedWaxColor);
        syncSliders();

        if (activeCategory === 'bouncy') {
          crispyEngine.setEnabled(false);
          softBody.setMode(bouncySubMode);
          // 软萌登场小跳
          softBody.gHop = 0.28;
          softBody.gHopVel = -0.3;
          softBody.gSquash = -0.06;
        } else {
          softBody.upsideDown = false;
          softBody.flipTarget = 0;
          softBody.flipProgress = 0;
          crispyEngine.setCoreType(crispyCoreMode);
          crispyEngine.setEnabled(true);
        }

        updateDoubingSurfaceLook();
        syncWaxUI();

        try {
          localStorage.setItem(STORAGE_CHAR_KEY, targetChar.id);
        } catch {}

        loaderEl.classList.add('fade-out');

        if (options.fallbackNotice) {
          showHint(options.fallbackNotice, 4200);
        } else {
          showHint(`点按或拖拽${targetChar.name}随便捏 · 拖动空白处旋转视角`, 5200);
        }

        resolve(true);
      },
      undefined,
      (err) => {
        if (token !== loadToken || currentView !== 'play') {
          resolve(false);
          return;
        }
        console.error(`加载角色「${targetChar.name}」模型失败:`, err);
        loaderEl.classList.add('fade-out');
        goToLobby({ notice: `「${targetChar.name}」加载出了点小差，请重试~` });
        resolve(false);
      }
    );
  });
}

/**
 * 从选角大厅（或直达 URL）进入指定可玩角色的 3D 游玩界面
 */
function enterCharacter(charId, options = {}) {
  if (!isPlayableCharacter(charId)) {
    const ch = hasCharacter(charId) ? getCharacterById(charId) : null;
    if (ch && !ch.ready) {
      showLobbyToast(`「${ch.name}」正在 3D 捏造中，敬请期待~`);
    }
    return Promise.resolve(false);
  }

  const targetChar = getCharacterById(charId);
  currentView = 'play';
  currentCharacter = targetChar;

  // 隐藏大厅 Toast 与手感抽屉，切换至游玩态
  if (lobbyToastEl) lobbyToastEl.classList.remove('show');
  if (tunePanel) tunePanel.classList.add('hidden');
  if (btnTune) btnTune.classList.remove('open');

  document.body.classList.remove('view-lobby');
  document.body.classList.add('view-play');

  if (!options.skipUrlUpdate) {
    updateUrlCharParam(targetChar.id);
  }

  onResize();
  return loadCharacter(targetChar.id, { force: true });
}

/**
 * 从 3D 游玩界面平滑返回选角大厅，彻底释放当前 3D 模型与引擎资源
 */
function goToLobby(options = {}) {
  // 立即作废任何进行中的异步加载
  loadToken += 1;
  currentView = 'lobby';

  dismissHint();
  disposeCurrentCharacter();

  // 清空旧画布帧缓存，防止二次进入时短暂闪现旧角色残影
  renderer.clear();

  // 收起所有游玩页浮层与加载遮罩
  loaderEl.classList.add('fade-out');
  loaderEl.classList.remove('switching');
  if (waxStatusBar) waxStatusBar.classList.add('hidden');
  if (tunePanel) tunePanel.classList.add('hidden');
  if (btnTune) btnTune.classList.remove('open');
  if (fxLayer) fxLayer.innerHTML = '';

  document.body.classList.remove('view-play');
  document.body.classList.add('view-lobby');
  document.title = `${SITE_NAME} · ${SITE_SUBTITLE}`;

  // 刷新大厅累计捏捏计数并清理 URL ?char=
  syncSquishCountUI();
  if (!options.skipUrlUpdate) {
    updateUrlCharParam(null);
  }

  if (options.notice) {
    showLobbyToast(options.notice, 3000);
  }
}

// 统一调试与自动化验收接口（保留 switchCharacter 与 window.__doubing 兼容别名）
const niniDebugApi = {
  version: APP_VERSION,
  enterCharacter: (id) => enterCharacter(id),
  goToLobby: () => goToLobby(),
  getCurrentView: () => currentView,
  switchCharacter: (id) => enterCharacter(id),
  getCurrentCharacter: () => (currentView === 'play' ? currentCharacter : null),
  characters: CHARACTERS,
  get softBody() { return softBody; },
  get crispyEngine() { return crispyEngine; },
  camera,
  controls,
  setCategory: (cat) => setCategory(cat),
  setCrispyCore: (core) => setCrispyCore(core),
};
window.__nini = niniDebugApi;
window.__doubing = niniDebugApi;

// ============================================================================
// 智能指针交互：
// - Q弹版：单指自由戳拉弹跳 + 双指缩放/空白旋转
// - 脆皮版：
//     1) 单指/鼠标按在角色上 -> 沿当前镜头 Z 轴前后对向深压 + XY 平面撑爆大片蜡壳
//     2) 手机双指直接捏在角色上 -> 真·双指夹捏沿 Z 轴把整只角色压扁成大饼爆壳！
//     3) 空白处拖动 / 双指在空白处 -> 自由 360° 翻面观察与缩放（可转到背面捏爆！）
// ============================================================================
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const dragPlane = new THREE.Plane();
const dragStartWorld = new THREE.Vector3();
const dragNowWorld = new THREE.Vector3();
const dragDeltaWorld = new THREE.Vector3();
const hitNormalWorld = new THREE.Vector3();
const normalMatrix = new THREE.Matrix3();
const camForwardVec = new THREE.Vector3();
const camRightVec = new THREE.Vector3();
const pinchPlane = new THREE.Plane();
const pinchWorld1 = new THREE.Vector3();
const pinchWorld2 = new THREE.Vector3();

let activePointerId = null;
let isGrabbingDoubing = false;
let isTwoFingerSqueezing = false;
let lastPointerX = 0;
let lastPointerY = 0;
let lastMoveTime = performance.now();
const activePointers = new Map(); // pointerId -> { x, y, onDoubing }

function getNDC(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  return ndc;
}

function raycastDoubing(clientX, clientY) {
  if (currentView !== 'play' || !softBody || interactiveMeshes.length === 0) return null;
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

function getCameraForward() {
  camera.getWorldDirection(camForwardVec);
  return camForwardVec.normalize();
}

function getCameraRight() {
  camRightVec.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  return camRightVec;
}

/** 将屏幕触控点映射为角色 3D 空间接触点（优先真实表面点，边缘则投影到角色中心平面） */
function screenToDoubing3D(clientX, clientY, outVec) {
  const hit = raycastDoubing(clientX, clientY);
  if (hit) {
    outVec.copy(hit.point);
    return outVec;
  }
  const camFwd = getCameraForward();
  const centerY = crispyEngine ? crispyEngine.bodyCenter.y : (currentCharacter?.cameraTargetY ?? 0.88);
  pinchPlane.setFromNormalAndCoplanarPoint(camFwd.clone().negate(), new THREE.Vector3(0, centerY, 0));
  getNDC(clientX, clientY);
  raycaster.setFromCamera(ndc, camera);
  if (!raycaster.ray.intersectPlane(pinchPlane, outVec)) {
    outVec.set(0, centerY, 0);
  }
  return outVec;
}

function cancelActiveGrab(clientX, clientY) {
  if (!isGrabbingDoubing) return;
  if (activeCategory === 'bouncy' && softBody) {
    const intensity = softBody.endGrab();
    sound.playRelease(intensity, softBody.mode);
    if (intensity > 0.48 && clientX !== undefined) {
      spawnPopWord(clientX, clientY, 'release');
    }
  } else if (activeCategory === 'crispy' && crispyEngine) {
    crispyEngine.endPointPress();
  }
  isGrabbingDoubing = false;
  activePointerId = null;
  if (!isTwoFingerSqueezing) {
    controls.enabled = true;
  }
  wrap.classList.remove('grabbing');
}

const domEl = renderer.domElement;

domEl.addEventListener('pointerdown', (e) => {
  if (currentView !== 'play') return;

  const hit = raycastDoubing(e.clientX, e.clientY);
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY, onDoubing: !!hit });

  // 双指检测：
  if (activePointers.size === 2) {
    const pts = Array.from(activePointers.values());
    const midX = (pts[0].x + pts[1].x) * 0.5;
    const midY = (pts[0].y + pts[1].y) * 0.5;
    const midHit = raycastDoubing(midX, midY);

    // 脆皮版下：只要两指夹住角色（至少一指或两指中点在角色上），启动真·任意角度双指 3D 夹捏！
    if (
      activeCategory === 'crispy' &&
      crispyEngine &&
      !crispyEngine.isDipping() &&
      (pts[0].onDoubing || pts[1].onDoubing || !!midHit)
    ) {
      e.stopPropagation();
      dismissHint();
      if (isGrabbingDoubing) cancelActiveGrab();
      controls.enabled = false;
      isTwoFingerSqueezing = true;
      screenToDoubing3D(pts[0].x, pts[0].y, pinchWorld1);
      screenToDoubing3D(pts[1].x, pts[1].y, pinchWorld2);
      crispyEngine.beginTwoFingerPinch(pinchWorld1, pinchWorld2, getCameraForward());
      lastMoveTime = performance.now();
      return;
    }

    // 其余情况（Q弹版或空白处双指）：释放单指抓取，交给 OrbitControls 缩放观察
    if (isGrabbingDoubing) cancelActiveGrab();
    controls.enabled = true;
    return;
  }

  if (activePointers.size > 2) return;

  if (e.pointerType === 'mouse' && e.button !== 0) {
    controls.enabled = true;
    return;
  }

  if (activeCategory === 'crispy' && crispyEngine && crispyEngine.isDipping()) {
    controls.enabled = true;
    return;
  }

  if (hit && softBody) {
    e.stopPropagation();
    cameraResetAnim = null;
    dismissHint();

    controls.enabled = false;
    isGrabbingDoubing = true;
    activePointerId = e.pointerId;
    domEl.setPointerCapture(e.pointerId);
    wrap.classList.add('grabbing');

    const camFwd = getCameraForward();
    dragPlane.setFromNormalAndCoplanarPoint(camFwd.clone().negate(), hit.point);
    dragStartWorld.copy(hit.point);
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    lastMoveTime = performance.now();

    if (activeCategory === 'bouncy') {
      computeHitWorldNormal(hit, hitNormalWorld);
      softBody.beginGrab(hit.point, hitNormalWorld, hit.uv || null, hit.object.name);
      sound.playPoke(0.75);
      addSquishCount(1);
      spawnPopWord(e.clientX, e.clientY, 'poke');
    } else if (crispyEngine) {
      computeHitWorldNormal(hit, hitNormalWorld);
      const info = crispyEngine.beginPointPress(hit.point, hitNormalWorld, camFwd);
      if (info && !info.hasIntactCover) {
        addSquishCount(1);
        spawnPopWord(e.clientX, e.clientY, crispyCoreMode === 'slime' ? 'putty_slime' : 'putty_clay', 'crispy');
      }
    }
  } else {
    controls.enabled = true;
  }
}, { capture: true });

domEl.addEventListener('pointermove', (e) => {
  if (currentView !== 'play') return;

  if (activePointers.has(e.pointerId)) {
    const rec = activePointers.get(e.pointerId);
    rec.x = e.clientX;
    rec.y = e.clientY;
  }

  // 脆皮版真·双指任意角度 3D 夹捏推进！
  if (isTwoFingerSqueezing && activePointers.size >= 2 && crispyEngine) {
    const pts = Array.from(activePointers.values());
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.006, (now - lastMoveTime) * 0.001));
    lastMoveTime = now;
    screenToDoubing3D(pts[0].x, pts[0].y, pinchWorld1);
    screenToDoubing3D(pts[1].x, pts[1].y, pinchWorld2);
    crispyEngine.updateTwoFingerPinch(pinchWorld1, pinchWorld2, dt);
    return;
  }

  if (isGrabbingDoubing && e.pointerId === activePointerId) {
    const now = performance.now();
    const dt = (now - lastMoveTime) * 0.001;
    lastMoveTime = now;
    const pixSpeed = Math.hypot(e.clientX - lastPointerX, e.clientY - lastPointerY) / Math.max(8, dt * 1000);

    if (activeCategory === 'bouncy' && softBody) {
      getNDC(e.clientX, e.clientY);
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(dragPlane, dragNowWorld)) {
        dragDeltaWorld.subVectors(dragNowWorld, dragStartWorld);
        softBody.updateGrab(dragDeltaWorld, dt);
        if (pixSpeed > 0.35) {
          sound.playRub(Math.min(1.5, pixSpeed * 0.8));
        }
      }
    } else if (activeCategory === 'crispy' && crispyEngine) {
      const surfaceHit = raycastDoubing(e.clientX, e.clientY);
      if (surfaceHit) {
        computeHitWorldNormal(surfaceHit, hitNormalWorld);
        crispyEngine.updatePointPress(surfaceHit.point, hitNormalWorld, dt, Math.min(1.5, pixSpeed * 0.8));
      } else {
        getNDC(e.clientX, e.clientY);
        raycaster.setFromCamera(ndc, camera);
        if (raycaster.ray.intersectPlane(dragPlane, dragNowWorld)) {
          crispyEngine.updatePointPress(dragNowWorld, null, dt, Math.min(1.5, pixSpeed * 0.8));
        }
      }
    }

    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    return;
  }

  if (e.pointerType === 'mouse' && activePointers.size === 0) {
    const hover = raycastDoubing(e.clientX, e.clientY);
    wrap.classList.toggle('hover-doubing', !!hover);
  }
});

function handlePointerEnd(e) {
  activePointers.delete(e.pointerId);

  if (isTwoFingerSqueezing && activePointers.size < 2) {
    isTwoFingerSqueezing = false;
    if (crispyEngine) crispyEngine.endTwoFingerPinch();
  }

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
// 双层级 UI 控件绑定
// ============================================================================
function syncWaxUI() {
  if (!crispyEngine || currentView !== 'play') {
    if (waxStatusBar) waxStatusBar.classList.add('hidden');
    return;
  }
  const isCrispy = activeCategory === 'crispy';
  waxStatusBar.classList.toggle('hidden', !isCrispy);
  if (!isCrispy) return;

  const lv = crispyEngine.waxLayers;
  const colorDef = crispyEngine.colorDef;
  const integrity = crispyEngine.getIntegrity();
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
      waxIntegrityTag.textContent = '碎光光啦';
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

/** 一级主玩法切换：完全隔离 Q弹引擎 vs 脆皮独立引擎！ */
function setCategory(cat) {
  if (cat !== 'bouncy' && cat !== 'crispy') return;
  if (isGrabbingDoubing) cancelActiveGrab();
  isTwoFingerSqueezing = false;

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

  if (softBody && crispyEngine) {
    if (cat === 'bouncy') {
      crispyEngine.setEnabled(false);
      softBody.setMode(bouncySubMode);
      sound.playRelease(0.55, bouncySubMode);
    } else {
      // 切入脆皮版前先重置 Q弹残留状态，彻底移交控制权给独立脆皮引擎
      softBody.holdSquish = false;
      softBody.upsideDown = false;
      softBody.flipTarget = 0;
      softBody.flipProgress = 0;
      softBody.gHop = 0;
      softBody.gHopVel = 0;
      softBody.gSquash = 0;
      softBody.gSquashVel = 0;
      softBody.gTiltX = 0;
      softBody.gTiltZ = 0;
      softBody.gTwist = 0;
      for (const p of softBody.parts) {
        p.disp.fill(0);
        p.vel.fill(0);
      }

      crispyEngine.setCoreType(crispyCoreMode);
      crispyEngine.setEnabled(true);
      sound.playPuttyPoke(crispyCoreMode, 0.65);

      if (!crispyHintShown) {
        crispyHintShown = true;
        const charName = currentCharacter?.name || '椅孙';
        showHint(`先蘸几层蜡，按住${charName}或双指夹捏 / 点「双手压爆」大片爆壳！`, 5200);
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
  if (softBody && activeCategory === 'bouncy') {
    softBody.setHoldSquish(true);
    sound.playPoke(0.95);
    addSquishCount(1);
    spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.36, 'squish');
  }
}
function stopBouncySquish() {
  if (!btnSquish.classList.contains('pressing')) return;
  btnSquish.classList.remove('pressing');
  if (softBody && activeCategory === 'bouncy') {
    softBody.setHoldSquish(false);
    sound.playRelease(0.95, softBody.mode);
    spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.30, 'release');
  }
}
btnSquish.addEventListener('pointerdown', startBouncySquish);

const btnPat = document.getElementById('btn-pat');
btnPat.addEventListener('click', () => {
  dismissHint();
  if (!softBody || activeCategory !== 'bouncy') return;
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
  if (!softBody || activeCategory !== 'bouncy') return;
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
  if (crispyEngine && activeCategory === 'crispy') {
    crispyEngine.setCoreType(crispyCoreMode);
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
    const colorKey = btn.dataset.color;
    userPickedWaxColor = true;
    syncWaxPaletteSelection(colorKey);
    if (crispyEngine) {
      crispyEngine.setWaxColor(colorKey);
      const def = getWaxColorDef(colorKey);
      if (crispyEngine.waxLayers === 0) {
        showHint(`已选「${def.label}」，点下方「蘸一层蜡」即可挂壳~`, 2400);
      }
    }
  });
});

btnDipWax.addEventListener('click', () => {
  dismissHint();
  if (!crispyEngine) return;
  const ok = crispyEngine.triggerDipLayer();
  if (ok) {
    spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.34, 'dip', 'crispy');
  } else if (crispyEngine.waxLayers >= 5) {
    const charName = currentCharacter?.name || '椅孙';
    showHint(`已经挂满 5 层最厚脆壳啦，快按住${charName}或点「双手压爆」！`, 2600);
  }
});

btnClearWax.addEventListener('click', () => {
  if (!crispyEngine) return;
  crispyEngine.clearWax();
  sound.playRemold();
  const charName = currentCharacter?.name || '椅孙';
  showHint(`已去蜡，现在是纯裸软泥/假水${charName}~`, 2400);
});

const btnCrispySquish = document.getElementById('btn-crispy-squish');
function startCrispySquish(e) {
  e.preventDefault();
  dismissHint();
  if (!crispyEngine || crispyEngine.isDipping()) return;
  btnCrispySquish.classList.add('pressing');
  crispyEngine.setHoldSqueeze(true, getCameraForward(), getCameraRight());
  addSquishCount(1);
  if (crispyEngine.waxLayers === 0) {
    sound.playPuttyPoke(crispyCoreMode, 0.95);
    spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.36, 'squish', 'crispy');
  }
}
function stopCrispySquish() {
  if (!btnCrispySquish.classList.contains('pressing')) return;
  btnCrispySquish.classList.remove('pressing');
  if (crispyEngine) {
    crispyEngine.setHoldSqueeze(false, getCameraForward());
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
  if (!crispyEngine) return;
  crispyEngine.remold();
  sound.playRemold();
  spawnPopWord(window.innerWidth * 0.5, window.innerHeight * 0.36, 'remold', 'crispy');
});

// ---- 公共控件与大厅导航控件 ----
if (btnBackLobby) {
  btnBackLobby.addEventListener('click', () => {
    goToLobby();
  });
}

if (btnLobbyTheme) {
  btnLobbyTheme.addEventListener('click', cycleTheme);
}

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

document.getElementById('btn-theme').addEventListener('click', cycleTheme);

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
  if (crispyEngine) {
    crispyEngine.setUserParam('brush', b);
    crispyEngine.setUserParam('softness', s);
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
// 自适应窗口缩放、路由初始化与双引擎主渲染循环
// ============================================================================
function onResize() {
  const w = wrap.clientWidth || window.innerWidth;
  const h = wrap.clientHeight || window.innerHeight;
  const ideal = computeIdealCamPos(w, h, currentCharacter);
  camera.aspect = w / Math.max(1, h);
  camera.fov = ideal.fovDeg;
  DEFAULT_CAM_TARGET.set(0.0, ideal.targetY, 0.0);
  DEFAULT_CAM_POS.copy(ideal.pos);
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}
window.addEventListener('resize', onResize);

// 1. 渲染首页选角大厅 6 位椅孙卡片
renderLobbyCards();
onResize();

// 2. 启动路由分流：仅当 URL 明确带有合法可玩的 ?char= 时直达游玩页，否则默认停驻选角大厅（零 GLTF 请求！）
function bootstrapInitialRoute() {
  let fromUrl = null;
  try {
    fromUrl = new URLSearchParams(window.location.search).get('char');
  } catch {}

  if (fromUrl && isPlayableCharacter(fromUrl)) {
    enterCharacter(fromUrl, { skipUrlUpdate: true });
    return;
  }

  // 默认展示选角大厅
  document.title = `${SITE_NAME} · ${SITE_SUBTITLE}`;
  if (fromUrl && hasCharacter(fromUrl)) {
    const ch = getCharacterById(fromUrl);
    updateUrlCharParam(null);
    showLobbyToast(`「${ch.name}」正在 3D 捏造中，敬请期待~`, 3200);
  } else if (fromUrl) {
    updateUrlCharParam(null);
  }
}
bootstrapInitialRoute();

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();

  // 停留在大厅时完全跳过 3D 物理计算与 WebGL 渲染，省电零发热！
  if (currentView !== 'play') return;

  if (cameraResetAnim) {
    cameraResetAnim.t = Math.min(1, cameraResetAnim.t + dt * 3.2);
    const e = 1 - Math.pow(1 - cameraResetAnim.t, 3);
    camera.position.lerpVectors(cameraResetAnim.startPos, DEFAULT_CAM_POS, e);
    controls.target.lerpVectors(cameraResetAnim.startTarget, DEFAULT_CAM_TARGET, e);
    if (cameraResetAnim.t >= 1) cameraResetAnim = null;
  }

  // 完全隔离运行：Q弹版跑软体弹性引擎，脆皮版跑独立 Z轴夹压大板块引擎！
  if (activeCategory === 'bouncy') {
    if (softBody) softBody.update(dt);
  } else {
    if (crispyEngine) crispyEngine.update(dt);
  }

  controls.update();
  renderer.render(scene, camera);
}
animate();
