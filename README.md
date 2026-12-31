# 豆兵捏捏乐 · Doubing Nini 3D Squishy

基于豆兵（Ttolbyeong / 똘병）形象制作的 **3D 毛绒模型 + 实时软体捏捏乐网页小游戏**（仅供个人学习、娱乐与好友分享）。

- **在线试玩（电脑 & 手机触屏均可直接打开）**：https://killerlancer.github.io/doubing-nini/

## 目录结构

- `game/` — Three.js 3D 实时软体捏捏乐网页小游戏（自包含离线依赖，支持电脑鼠标 + 手机触屏）
  - `index.html` / `style.css` / `main.js` — 场景渲染、毛绒材质、多点触控交互与 UI
  - `softbody.js` — 实时软体物理引擎（戳凹、自由揪拉、体积守恒压扁、Q 弹果冻 / 慢回弹切换、一键倒立）
  - `sound.js` — 纯 Web Audio API 解压音效合成器
  - `assets/doubing.glb` — 游戏内嵌 1.0 MB 轻量通用 3D 模型
  - `启动豆兵捏捏乐.command` — macOS 一键双击本地游玩脚本
- `model_3d/` — Blender 5.3.1 程序化 3D 建模工程与渲染验收图
  - `profile.py` / `generate_textures.py` / `build_doubing.py` — 轮廓数学曲线、2048 PBR 贴图生成与 Blender 建模脚本
  - `doubing.blend` / `doubing.glb` — Blender 源文件与跨平台导出模型
  - `textures/` / `renders/` — 贴图套件与六视角影棚渲染预览图

## 本地游玩

在项目根目录运行：

```bash
cd game && python3 -m http.server 8765
```

然后在浏览器访问 `http://127.0.0.1:8765`（macOS 也可直接双击 `game/启动豆兵捏捏乐.command`）。

## 自动发布（GitHub Pages）

仓库已配置 `.github/workflows/deploy-pages.yml`，每次推送代码到 `main` 分支都会自动将 `game/` 目录发布为可直接在电脑和手机浏览器打开的在线网页小游戏。
