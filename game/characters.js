/**
 * 椅孙捏捏乐（RIIZE WE LITTLE RIIZE）全员 6 位角色注册表
 *
 * 新增角色上架只需：
 * 1. 将 3D 模型放入 `game/assets/<id>.glb`，封面图放入 `game/assets/thumbs/<id>.webp`
 * 2. 在下方对应角色配置中将 `ready` 设为 `true` 并更新 `thumb`
 * 大厅展示、Q弹物理软体引擎、脆皮挂蜡引擎与顶栏主题均会自动适配！
 */

export const APP_VERSION = '20261231c';
export const SITE_NAME = '椅孙捏捏乐';
export const SITE_SUBTITLE = 'WE LITTLE RIIZE · 3D 解压捏捏馆';
export const DEFAULT_CHARACTER_ID = 'doubing';

const v = (url) => `${url}?v=${APP_VERSION}`;

export const CHARACTERS = [
  // ==========================================================================
  // 已上线可玩角色（2 位）
  // ==========================================================================
  {
    id: 'doubing',
    name: '豆兵',
    krName: '똘병',
    member: '昭熙',
    ready: true,
    thumb: v('./assets/thumbs/doubing.webp'),
    modelUrl: v('./assets/doubing.glb'),
    tagline: '高帽软萌鸭兵 · 软糯又爆脆',
    tags: ['Q弹毛绒', '脆皮挂蜡'],
    accent: '#e4474d',
    accentDark: '#c72e35',
    accentSoft: 'rgba(228, 71, 77, 0.14)',
    cardGlow: 'radial-gradient(circle at 50% 38%, rgba(255, 224, 224, 0.85) 0%, rgba(255, 247, 244, 0.25) 72%)',
    dotGradient: 'linear-gradient(135deg, #2f384b 0%, #e4474d 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #ec5258 0%, #dc373f 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #f25a60 0%, #e03c44 100%)',
    primaryBtnShadow: '0 8px 20px rgba(220, 55, 63, 0.28)',
    cameraTargetY: 0.88,
    cameraDistScale: 1.0,
    defaultWaxColor: 'cream',
    loaderText: '豆兵正在跑过来…',
    title: '豆兵捏捏乐',
    pageTitle: '豆兵 · 椅孙捏捏乐',
    squishWords: ['压扁啦!', '大饼豆兵!', '好胖!'],
  },
  {
    id: 'longshi',
    name: '龙石',
    krName: '송용돌이',
    member: '宋银硕',
    ready: true,
    thumb: v('./assets/thumbs/longshi.webp'),
    modelUrl: v('./assets/longshi.glb'),
    tagline: '圆滚吐舌小石 · 软糯如饭团',
    tags: ['饭团超软', '脆皮挂蜡'],
    accent: '#d97fa2',
    accentDark: '#b2567b',
    accentSoft: 'rgba(217, 127, 162, 0.16)',
    cardGlow: 'radial-gradient(circle at 50% 38%, rgba(248, 220, 232, 0.88) 0%, rgba(255, 248, 251, 0.25) 72%)',
    dotGradient: 'linear-gradient(135deg, #b8c5cc 0%, #e8a5bd 62%, #f4cf2c 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #e58fb0 0%, #cf6d92 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #ec98b8 0%, #d8769b 100%)',
    primaryBtnShadow: '0 8px 20px rgba(217, 127, 162, 0.30)',
    cameraTargetY: 0.72,
    cameraDistScale: 0.96,
    defaultWaxColor: 'cream',
    loaderText: '龙石正在滚过来…',
    title: '龙石捏捏乐',
    pageTitle: '龙石 · 椅孙捏捏乐',
    squishWords: ['压扁啦!', '饭团龙石!', '胖石饼!'],
  },

  // ==========================================================================
  // 筹备预告角色（4 位）
  // ==========================================================================
  {
    id: 'lizko',
    name: '栗子扣',
    krName: '리즈코',
    member: '将太郎',
    ready: false,
    thumb: v('./assets/thumbs/lizko.svg'),
    modelUrl: v('./assets/lizko.glb'),
    tagline: '柔和暖橘小甜心 · 3D 捏造中',
    tags: ['即将登场'],
    accent: '#e88b5a',
    accentDark: '#c46a3c',
    accentSoft: 'rgba(232, 139, 90, 0.16)',
    cardTint: 'rgba(255, 236, 221, 0.62)',
    dotGradient: 'linear-gradient(135deg, #f8d2a2 0%, #e88b5a 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #ef9a6c 0%, #df7a47 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #f5a478 0%, #e58350 100%)',
    primaryBtnShadow: '0 8px 20px rgba(232, 139, 90, 0.28)',
    cameraTargetY: 0.80,
    cameraDistScale: 0.98,
    defaultWaxColor: 'butter',
    loaderText: '栗子扣正在蹦过来…',
    title: '栗子扣捏捏乐',
    pageTitle: '栗子扣 · 椅孙捏捏乐',
    squishWords: ['压扁啦!', '栗子大饼!', '软绵绵!'],
  },
  {
    id: 'urakbam',
    name: '乌拉鹿',
    krName: '우락밤',
    member: '成灿',
    ready: false,
    thumb: v('./assets/thumbs/urakbam.svg'),
    modelUrl: v('./assets/urakbam.glb'),
    tagline: '暖咖奶茶小鹿鹿 · 3D 捏造中',
    tags: ['即将登场'],
    accent: '#9c7154',
    accentDark: '#765038',
    accentSoft: 'rgba(156, 113, 84, 0.16)',
    cardTint: 'rgba(244, 231, 219, 0.64)',
    dotGradient: 'linear-gradient(135deg, #d7b28f 0%, #8e6347 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #aa7f61 0%, #8b6045 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #b5896b 0%, #96694d 100%)',
    primaryBtnShadow: '0 8px 20px rgba(138, 99, 73, 0.28)',
    cameraTargetY: 0.84,
    cameraDistScale: 1.0,
    defaultWaxColor: 'cream',
    loaderText: '乌拉鹿正在踱步过来…',
    title: '乌拉鹿捏捏乐',
    pageTitle: '乌拉鹿 · 椅孙捏捏乐',
    squishWords: ['压扁啦!', '奶茶麻薯!', '胖嘟嘟!'],
  },
  {
    id: 'tonyangdeok',
    name: '兔喵鸭',
    krName: '토냥덕',
    member: '元彬',
    ready: false,
    thumb: v('./assets/thumbs/tonyangdeok.svg'),
    modelUrl: v('./assets/tonyangdeok.glb'),
    tagline: '雾蓝软萌兔喵鸭 · 3D 捏造中',
    tags: ['即将登场'],
    accent: '#6a93c7',
    accentDark: '#4a71a4',
    accentSoft: 'rgba(106, 147, 199, 0.16)',
    cardTint: 'rgba(230, 241, 253, 0.64)',
    dotGradient: 'linear-gradient(135deg, #cfe1f7 0%, #6a93c7 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #7aa3d6 0%, #5883ba 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #86aee0 0%, #628dc4 100%)',
    primaryBtnShadow: '0 8px 20px rgba(106, 147, 199, 0.28)',
    cameraTargetY: 0.84,
    cameraDistScale: 1.0,
    defaultWaxColor: 'crystal',
    loaderText: '兔喵鸭正在飘过来…',
    title: '兔喵鸭捏捏乐',
    pageTitle: '兔喵鸭 · 椅孙捏捏乐',
    squishWords: ['压扁啦!', '扁扁兔喵!', '好软!'],
  },
  {
    id: 'mengryongi',
    name: '狗龙',
    krName: '멍룡이',
    member: 'Anton',
    ready: false,
    thumb: v('./assets/thumbs/mengryongi.svg'),
    modelUrl: v('./assets/mengryongi.glb'),
    tagline: '清新薄荷小狗龙 · 3D 捏造中',
    tags: ['即将登场'],
    accent: '#54b098',
    accentDark: '#388e77',
    accentSoft: 'rgba(84, 176, 152, 0.16)',
    cardTint: 'rgba(227, 247, 241, 0.64)',
    dotGradient: 'linear-gradient(135deg, #a8e6d5 0%, #4ba48d 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #68c1a9 0%, #49a28a 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #73cab2 0%, #52ab93 100%)',
    primaryBtnShadow: '0 8px 20px rgba(84, 176, 152, 0.28)',
    cameraTargetY: 0.82,
    cameraDistScale: 0.99,
    defaultWaxColor: 'mint',
    loaderText: '狗龙正在晃过来…',
    title: '狗龙捏捏乐',
    pageTitle: '狗龙 · 椅孙捏捏乐',
    squishWords: ['压扁啦!', '软糯狗龙!', '鼓鼓囊囊!'],
  },
];

/**
 * 检查角色 ID 是否存在于全员注册表中
 */
export function hasCharacter(id) {
  if (!id) return false;
  return CHARACTERS.some((c) => c.id === id);
}

/**
 * 返回所有已上线可玩的角色列表
 */
export function getPlayableCharacters() {
  return CHARACTERS.filter((c) => c.ready);
}

/**
 * 检查指定角色 ID 是否已上线可玩
 */
export function isPlayableCharacter(id) {
  if (!id) return false;
  return CHARACTERS.some((c) => c.id === id && c.ready);
}

/**
 * 根据 ID 获取角色配置；若未找到则安全回退到默认角色
 */
export function getCharacterById(id) {
  if (id) {
    const found = CHARACTERS.find((c) => c.id === id);
    if (found) return found;
  }
  return CHARACTERS.find((c) => c.id === DEFAULT_CHARACTER_ID) || CHARACTERS[0];
}
