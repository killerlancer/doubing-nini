/**
 * RIIZE 全员卡通形象 · 可扩展多角色注册表
 *
 * 新增角色只需：
 * 1. 将 3D 模型放入 `game/assets/<id>.glb`
 * 2. 在下方 `CHARACTERS` 数组中追加一条角色配置对象
 * 物理软体引擎（Q弹版）、独立脆皮挂蜡引擎（脆皮版）与顶部切换 UI 会自动适配，零代码改引擎！
 */

export const DEFAULT_CHARACTER_ID = 'doubing';

export const CHARACTERS = [
  {
    id: 'doubing',
    name: '豆兵',
    krName: '똘병',
    member: '昭熙',
    modelUrl: './assets/doubing.glb',
    accent: '#e4474d',
    accentDark: '#c72e35',
    accentSoft: 'rgba(228, 71, 77, 0.14)',
    dotGradient: 'linear-gradient(135deg, #2f384b 0%, #e4474d 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #ec5258 0%, #dc373f 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #f25a60 0%, #e03c44 100%)',
    primaryBtnShadow: '0 8px 20px rgba(220, 55, 63, 0.28)',
    cameraTargetY: 0.88,
    cameraDistScale: 1.0,
    defaultWaxColor: 'cream',
    loaderText: '豆兵正在跑过来…',
    title: '豆兵捏捏乐',
    pageTitle: '豆兵捏捏乐 · Ttolbyeong Squishy 3D',
    squishWords: ['压扁啦!', '大饼豆兵!', '好胖!'],
  },
  {
    id: 'longshi',
    name: '龙石',
    krName: '송용돌이',
    member: '宋银硕',
    modelUrl: './assets/longshi.glb',
    accent: '#d97fa2',
    accentDark: '#b2567b',
    accentSoft: 'rgba(217, 127, 162, 0.16)',
    dotGradient: 'linear-gradient(135deg, #b8c5cc 0%, #e8a5bd 62%, #f4cf2c 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #e58fb0 0%, #cf6d92 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #ec98b8 0%, #d8769b 100%)',
    primaryBtnShadow: '0 8px 20px rgba(217, 127, 162, 0.30)',
    cameraTargetY: 0.72,
    cameraDistScale: 0.96,
    defaultWaxColor: 'cream',
    loaderText: '龙石正在滚过来…',
    title: '龙石捏捏乐',
    pageTitle: '龙石捏捏乐 · Songyongdoli Squishy 3D',
    squishWords: ['压扁啦!', '饭团龙石!', '胖石饼!'],
  },

  /* ==========================================================================
   * 未来扩容示例：RIIZE 其他成员卡通形象标准配置（制作好对应 .glb 后取消注释即上架）
   * ==========================================================================
  {
    id: 'lizko',
    name: '栗子猫',
    krName: '리즈코',
    member: '将太郎',
    modelUrl: './assets/lizko.glb',
    accent: '#e88b5a',
    accentDark: '#c46a3c',
    accentSoft: 'rgba(232, 139, 90, 0.15)',
    dotGradient: 'linear-gradient(135deg, #f3c892 0%, #e88b5a 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #ef9a6c 0%, #df7a47 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #f5a478 0%, #e58350 100%)',
    primaryBtnShadow: '0 8px 20px rgba(232, 139, 90, 0.28)',
    cameraTargetY: 0.80,
    cameraDistScale: 0.98,
    defaultWaxColor: 'butter',
    loaderText: '栗子猫正在蹦过来…',
    title: '栗子猫捏捏乐',
    pageTitle: '栗子猫捏捏乐 · Lizko Squishy 3D',
    squishWords: ['压扁啦!', '栗子大饼!', '软绵绵!'],
  },
  {
    id: 'urakbam',
    name: '栗子怪',
    krName: '우락밤',
    member: '成灿',
    modelUrl: './assets/urakbam.glb',
    accent: '#8a6349',
    accentDark: '#6b4933',
    accentSoft: 'rgba(138, 99, 73, 0.15)',
    dotGradient: 'linear-gradient(135deg, #c79a74 0%, #7d563c 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #9d7358 0%, #7f573e 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #a77d61 0%, #8a6045 100%)',
    primaryBtnShadow: '0 8px 20px rgba(138, 99, 73, 0.28)',
    cameraTargetY: 0.84,
    cameraDistScale: 1.0,
    defaultWaxColor: 'cream',
    loaderText: '栗子怪正在踱步过来…',
    title: '栗子怪捏捏乐',
    pageTitle: '栗子怪捏捏乐 · Urakbam Squishy 3D',
    squishWords: ['压扁啦!', '栗子麻薯!', '胖嘟嘟!'],
  },
  {
    id: 'tonyangdeok',
    name: '兔猫鸭',
    krName: '토냥덕',
    member: '元彬',
    modelUrl: './assets/tonyangdeok.glb',
    accent: '#5b8fd9',
    accentDark: '#3f70b8',
    accentSoft: 'rgba(91, 143, 217, 0.15)',
    dotGradient: 'linear-gradient(135deg, #f7d9e4 0%, #6b9ee6 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #6fa2ea 0%, #4f84d1 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #7aaaf0 0%, #588dd9 100%)',
    primaryBtnShadow: '0 8px 20px rgba(91, 143, 217, 0.28)',
    cameraTargetY: 0.84,
    cameraDistScale: 1.0,
    defaultWaxColor: 'crystal',
    loaderText: '兔猫鸭正在飘过来…',
    title: '兔猫鸭捏捏乐',
    pageTitle: '兔猫鸭捏捏乐 · Tonyangdeok Squishy 3D',
    squishWords: ['压扁啦!', '扁扁兔猫!', '好软!'],
  },
  {
    id: 'mengryongi',
    name: '萌龙',
    krName: '멍룡이',
    member: 'Anton',
    modelUrl: './assets/mengryongi.glb',
    accent: '#58b39a',
    accentDark: '#3c917a',
    accentSoft: 'rgba(88, 179, 154, 0.16)',
    dotGradient: 'linear-gradient(135deg, #9be0cc 0%, #4ea88f 100%)',
    primaryBtnBg: 'linear-gradient(135deg, #6cc4ab 0%, #4da58c 100%)',
    primaryBtnHover: 'linear-gradient(135deg, #76ccb4 0%, #56ae95 100%)',
    primaryBtnShadow: '0 8px 20px rgba(88, 179, 154, 0.28)',
    cameraTargetY: 0.82,
    cameraDistScale: 0.99,
    defaultWaxColor: 'mint',
    loaderText: '萌龙正在晃过来…',
    title: '萌龙捏捏乐',
    pageTitle: '萌龙捏捏乐 · Mengryongi Squishy 3D',
    squishWords: ['压扁啦!', '软糯萌龙!', '鼓鼓囊囊!'],
  },
  */
];

/**
 * 检查角色 ID 是否已注册
 */
export function hasCharacter(id) {
  if (!id) return false;
  return CHARACTERS.some((c) => c.id === id);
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
