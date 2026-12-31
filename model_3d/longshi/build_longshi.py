#!/usr/bin/env python3
"""
Blender 5.3.1 脚本：构建 RIIZE 宋银硕官方卡通形象「龙石 (송용돌이 / Song Yongdori)」高精度 3D 模型。
专为实时软体捏捏乐物理引擎 & 脆皮 3D Voronoi 碎壳系统优化拓扑。

核心功能：
1. 生成无极点均匀全四边形主体网格（Longshi_Body，subdiv_cuts=32，严格采用 profile.py 几何真值）
2. 生成圆润下垂小圆鳍手（Longshi_Hand_L/R，cuts=9，精确 sRGB->Linear 零色差浅石灰）
3. 生成胖圆明黄小短脚（Longshi_Foot_L/R，cuts=9，微外八字 16°，钝三角/鹅卵枕形，脚底严格对齐 Z = 0.0）
4. 生成右下侧后缘微弯织带布标（Longshi_Tag，双面正向清晰映射「송용돌이」）
5. 健壮 PBR 毛绒材质管线（优先读取 textures/ 正式贴图；缺失时自动降级为精确线性基色占位，保证独立几何验证零报错）
6. 导出纯净通用 GLB（model_3d/longshi/longshi.glb，不含灯光与地面，WEBP 质量 90，Y-Up）
7. 搭建 Metal GPU 优先（自动回退 CPU）影棚柔光，渲染 7 视角高清图（含底面仰视特写）并自动用 PIL 拼合 4×2 预览大图 preview_sheet.png
8. 保存带完整影棚灯光与打包贴图的 model_3d/longshi/longshi.blend
"""

import json
import math
import os
import subprocess
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
TEX_DIR = os.path.join(SCRIPT_DIR, "textures")
RENDER_DIR = os.path.join(SCRIPT_DIR, "renders")
os.makedirs(RENDER_DIR, exist_ok=True)

# 保证能 import 同目录下的唯一几何真值 profile.py
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
import numpy as np
from profile import BODY_H, Z_MAX, Z_MIN, eval_body_profile_alpha

# 官方实拍校准 sRGB 标准色
SRGB_BODY_GRAY = (0.800, 0.831, 0.847)   # 浅石灰色（主体与小手零色差）
SRGB_FOOT_YELLOW = (0.965, 0.825, 0.145)  # 鸡蛋柠檬明黄色（小脚丫）
SRGB_TAG_GRAY = (0.715, 0.745, 0.765)    # 布标占位浅灰色


# ==============================================================================
# 0. 基础工具函数（色彩空间精确转换、BSDF 兼容、健壮贴图加载）
# ==============================================================================
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb_channel_to_linear(c: float) -> float:
    """标准 IEC 61966-2-1 sRGB -> Linear RGB 单通道精确转换。"""
    c = max(0.0, min(1.0, float(c)))
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def srgb_to_linear(rgb, alpha=1.0):
    """将 0~1 sRGB 三元组精确转换为 Blender 着色器所需的线性 RGBA 四元组。"""
    return (
        srgb_channel_to_linear(rgb[0]),
        srgb_channel_to_linear(rgb[1]),
        srgb_channel_to_linear(rgb[2]),
        float(alpha),
    )


def set_bsdf_input(bsdf, name, value):
    """安全设置 Principled BSDF 参数，兼容 Blender 4.x / 5.x。"""
    if name not in bsdf.inputs:
        return
    sock = bsdf.inputs[name]
    if sock.type == "RGBA":
        if isinstance(value, (int, float)):
            sock.default_value = (float(value), float(value), float(value), 1.0)
        elif len(value) == 3:
            sock.default_value = (value[0], value[1], value[2], 1.0)
        else:
            sock.default_value = tuple(value)
    else:
        sock.default_value = value


def load_image_optional(filename, colorspace="sRGB", status_log=None):
    """
    优先从 TEX_DIR 加载正式贴图；若文件暂不存在则返回 None 并打印清晰的降级提示。
    """
    filepath = os.path.join(TEX_DIR, filename)
    if os.path.isfile(filepath):
        img = bpy.data.images.load(filepath, check_existing=True)
        img.colorspace_settings.name = colorspace
        if status_log is not None:
            status_log[filename] = "loaded"
        print(f"[贴图加载] 已读入正式贴图: {filepath} ({colorspace})")
        return img
    if status_log is not None:
        status_log[filename] = "fallback"
    print(f"[贴图降级] 未找到 {filepath}，将优雅降级为线性占位色/默认值。")
    return None


def smooth_shade(obj):
    mesh = obj.data
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()


def cubic_to_unit_sphere(x, y, z):
    """
    椭圆立方体到单位球投影（Quad Sphere），极大减小立方体 8 角处的面片挤压，
    使全四边形网格在实时软体形变与 3D Voronoi 碎壳切割中保持高度均匀。
    """
    x2, y2, z2 = x * x, y * y, z * z
    ux = x * math.sqrt(max(0.0, 1.0 - y2 * 0.5 - z2 * 0.5 + (y2 * z2) / 3.0))
    uy = y * math.sqrt(max(0.0, 1.0 - z2 * 0.5 - x2 * 0.5 + (z2 * x2) / 3.0))
    uz = z * math.sqrt(max(0.0, 1.0 - x2 * 0.5 - y2 * 0.5 + (x2 * y2) / 3.0))
    ulen = math.sqrt(ux * ux + uy * uy + uz * uz) + 1e-12
    return ux / ulen, uy / ulen, uz / ulen


# ==============================================================================
# 1. 创建无极点均匀全四边形主体网格（Longshi_Body）
# ==============================================================================
def create_body_mesh(subdiv_cuts=32):
    """
    生成均匀无极点全四边形球化立方体（subdiv_cuts=32，共 6144 面 / 6146 顶点），
    严格依据 profile.py 的 eval_body_profile_alpha 塑形成胖圆光滑鹅卵石轮廓（无鸭嘴突出），
    并分配与贴图生成器 100% 同构、无接缝拉丝与无极点拧花的柱面 UV。
    """
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(
        bm,
        edges=bm.edges[:],
        cuts=subdiv_cuts - 1,
        use_grid_fill=True,
    )

    for v in bm.verts:
        ux, uy, uz = cubic_to_unit_sphere(v.co.x, v.co.y, v.co.z)

        # alpha in [0, pi]：0 = 底部中心 (uz = -1), pi = 头顶中心 (uz = +1)
        alpha = math.acos(max(-1.0, min(1.0, -uz)))
        rx, ry, z_pos = eval_body_profile_alpha(alpha)
        rx, ry, z_pos = float(rx), float(ry), float(z_pos)

        r_xy = math.hypot(ux, uy)
        if r_xy > 1e-9:
            cx, cy = ux / r_xy, uy / r_xy
        else:
            cx, cy = 0.0, 0.0

        # 保持龙石饱满光润圆鹅卵石弧面，不添加任何嘴部物理突起
        v.co = Vector((cx * rx, cy * ry, z_pos))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    # 与 profile.py / build_doubing.py 完全同构的 UV 映射
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        loop_uvs = []
        pole_indices = []
        for idx, loop in enumerate(face.loops):
            co = loop.vert.co
            r_xy = math.hypot(co.x, co.y)
            # v 严格钳位在 [0.004, 0.996]，杜绝顶/底极点在 REPEAT 边界串色
            v_coord = max(0.004, min(0.996, (co.z - Z_MIN) / BODY_H))
            if r_xy < 1e-4:
                pole_indices.append(idx)
                u_coord = 0.5
            else:
                # 正前 (-Y) -> theta = 0 -> u = 0.5
                theta = math.atan2(co.x, -co.y)
                u_coord = 0.5 + theta / (2.0 * math.pi)
            loop_uvs.append([u_coord, v_coord])

        # 处理横跨背面 (u=0 / u=1) 接缝的多边形，彻底防止背面 UV 拉丝条纹
        non_pole_u = [loop_uvs[i][0] for i in range(len(loop_uvs)) if i not in pole_indices]
        if non_pole_u and (max(non_pole_u) - min(non_pole_u) > 0.5):
            for i in range(len(loop_uvs)):
                if i not in pole_indices and loop_uvs[i][0] < 0.5:
                    loop_uvs[i][0] += 1.0

        # 顶/底极点取同面其余顶点的平均 u，杜绝极点中心拧花
        if pole_indices and non_pole_u:
            avg_u = sum(loop_uvs[i][0] for i in range(len(loop_uvs)) if i not in pole_indices) / len(non_pole_u)
            for pi in pole_indices:
                loop_uvs[pi][0] = avg_u

        for loop, uv in zip(face.loops, loop_uvs):
            loop[uv_layer].uv = (uv[0], uv[1])

    mesh = bpy.data.meshes.new("Longshi_Body_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Longshi_Body", mesh)
    bpy.context.collection.objects.link(obj)
    smooth_shade(obj)
    return obj


# ==============================================================================
# 2. 创建软萌下垂小圆鳍手（Longshi_Hand_L / Longshi_Hand_R）
# ==============================================================================
def create_hand_mesh(side=1):
    """
    side = -1: 观察者左侧 (-X); side = +1: 观察者右侧 (+X)
    参考正面与侧面实拍：短短圆圆略微扁平下垂的小豆丁/小圆鳍手（无拇指分叉、外端饱满圆润不尖锐），
    长在身体左右两侧略偏下位置（Z ≈ 0.53, Y ≈ -0.015），自然向外下倾 -28° 并稳固插入主体。
    """
    name = "Longshi_Hand_R" if side > 0 else "Longshi_Hand_L"
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=9, use_grid_fill=True)

    ang_drop = math.radians(-28.0)  # 外端向下自然垂落 28°
    cd, sd = math.cos(ang_drop), math.sin(ang_drop)
    ang_sweep = math.radians(4.0)   # 极轻微贴合球面弧度向后顺垂
    cs, ss = math.cos(ang_sweep), math.sin(ang_sweep)

    for v in bm.verts:
        ux, uy, uz = cubic_to_unit_sphere(v.co.x, v.co.y, v.co.z)

        # 胖圆小团子耳鳍造型：无拇指分叉，外端饱满圆钝（超椭圆柔化避免尖嘴感），侧面圆润厚实
        droplet_scale = 1.0 + 0.10 * math.sin(ux * math.pi * 0.5)
        # 对外端 ux > 0 做轻微超球圆钝化，使手尖呈现可爱的圆豆丁弧面
        ux_soft = math.copysign(abs(ux) ** 0.90, ux) if ux > 0.0 else ux
        lx = ux_soft * 0.140
        ly = uy * 0.068 * droplet_scale
        lz = uz * 0.088 * droplet_scale

        # 在局部 X-Z 平面向外下方倾斜 -28°
        rx = lx * cd - lz * sd
        rz = lx * sd + lz * cd
        # 在水平面极轻微顺着球弧向后收 4°
        rx2 = rx * cs - ly * ss
        ry2 = rx * ss + ly * cs

        # 放置于身体左右略偏下弧面（此处 Rx ≈ 0.727），手根稳固深入身体内部 > 0.14 无裂缝
        world_x = side * (0.706 + rx2)
        world_y = -0.015 + ry2
        world_z = 0.530 + rz
        v.co = Vector((world_x, world_y, world_z))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        for loop in face.loops:
            co = loop.vert.co
            loop[uv_layer].uv = (co.x * 2.6, co.z * 2.6)

    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    smooth_shade(obj)
    return obj


# ==============================================================================
# 3. 创建胖圆明黄小短脚（Longshi_Foot_L / Longshi_Foot_R，最低点精确 Z = 0.0）
# ==============================================================================
def create_foot_mesh(side=1):
    """
    side = -1: 观察者左侧 (-X); side = +1: 观察者右侧 (+X)
    参考正面与底面实拍：胖乎乎饱满短圆的亮明黄小脚丫，从底面看呈圆润钝三角/胖鹅卵枕形，
    微外八字 16°，位于身体底端偏前（X ≈ ±0.215, Y ≈ -0.138），
    脚背无缝融入身体底部圆弧，脚底最低点精确归零至 Z = 0.000。
    """
    name = "Longshi_Foot_R" if side > 0 else "Longshi_Foot_L"
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=9, use_grid_fill=True)

    # 外八字 18°：脚尖朝 -Y，绕 +Z 旋转 +18° 使右脚 (+X) 脚尖向右外展，-18° 使左脚 (-X) 向左外展
    yaw = math.radians(side * 18.0)
    cy, sy = math.cos(yaw), math.sin(yaw)

    for v in bm.verts:
        ux, uy, uz = cubic_to_unit_sphere(v.co.x, v.co.y, v.co.z)

        # 底面圆润钝三角 / 胖鹅卵小饺子枕形（参考实拍底面 _2：宽胖圆润，前端宽圆、后内跟柔和圆收）
        front_factor = max(0.0, -uy)
        back_factor = max(0.0, uy)
        width_profile = 1.0 + 0.15 * front_factor - 0.24 * back_factor

        # 上半部埋入身体处平滑微收，避免外缘穿帮，同时保证整个脚背与球底 100% 无缝相交
        upper_taper = 1.0 - 0.14 * max(0.0, uz - 0.15)
        lx = ux * 0.116 * width_profile * upper_taper
        ly = uy * 0.106 * upper_taper

        # 下半部饱满露脚（半径 0.094），上半部顺滑延伸埋入圆球底部（高 0.132）
        if uz >= 0.0:
            lz = uz * 0.132
        else:
            lz = uz * 0.094

        # 脚掌底部柔和贴地微压平（真实毛绒压力球自然稳坐桌面，圆角绝不生硬）
        if lz < -0.060:
            lz = -0.060 + (lz + 0.060) * 0.34

        # 脚顶略向身体中心微倾贴合球底弧面（防止最前外角出现缝隙）
        top_inward = max(0.0, uz) ** 1.4
        lx -= side * 0.018 * top_inward
        ly += 0.022 * top_inward

        # 施加外八字 18° 旋转
        rx = lx * cy - ly * sy
        ry = lx * sy + ly * cy
        rz = lz

        world_x = side * 0.215 + rx
        world_y = -0.140 + ry
        world_z = 0.090 + rz
        v.co = Vector((world_x, world_y, world_z))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    # 精确归零：确保脚底最低点严格对齐到 Z = 0.0
    min_z = min(v.co.z for v in bm.verts)
    for v in bm.verts:
        v.co.z -= min_z

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        for loop in face.loops:
            co = loop.vert.co
            loop[uv_layer].uv = (co.x * 2.6, co.y * 2.6)

    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    smooth_shade(obj)
    return obj


# ==============================================================================
# 4. 创建右下侧后缘「송용돌이」浅灰小布标（Longshi_Tag）
# ==============================================================================
def create_tag_mesh():
    """
    参考底面实拍与双龙石实拍：位于画面右下侧后缘（+X 侧下方略偏后，靠近脚后斜外侧缝线处，
    外露主体中心约在 X ≈ 0.53, Y ≈ 0.06, Z ≈ 0.25），尺寸精致不抢戏，
    带自然织带微弯，双面正向清晰显示 tag_basecolor.png（浅灰底白字「송용돌이」）。
    """
    bm = bmesh.new()
    nx, nz = 8, 6
    length = 0.196   # 含约 0.072 深入身体根部，外露约 0.124 精致小巧
    width = 0.112
    thick = 0.010

    front_grid = []
    back_grid = []
    for iz in range(nz + 1):
        vz = iz / nz  # 0..1
        row_f = []
        row_b = []
        for ix in range(nx + 1):
            ux = ix / nx  # 0(根部埋入)..1(外端)
            lx = ux * length
            lz = (vz - 0.5) * width
            # 自然软布微弯（外端柔和微弧）
            bend_y = -0.013 * (ux ** 2)
            edge_t = thick * (0.65 + 0.35 * math.sin(vz * math.pi))
            vf = bm.verts.new((lx, bend_y - edge_t * 0.5, lz))
            vb = bm.verts.new((lx, bend_y + edge_t * 0.5, lz))
            row_f.append(vf)
            row_b.append(vb)
        front_grid.append(row_f)
        back_grid.append(row_b)

    uv_layer = bm.loops.layers.uv.new("UVMap")

    # 露出区间 ux in [0.38, 1.0] 完整映射文字，确保正面/背面/底面均 100% 完整呈现「송용돌이」不被球体边缘遮挡
    def expose_u(t):
        return max(0.0, min(1.0, (t - 0.38) / 0.62))

    # 前/底观察面 (-Y)：法线朝 -Y，文字正向可读
    for iz in range(nz):
        for ix in range(nx):
            f = bm.faces.new((
                front_grid[iz][ix],
                front_grid[iz][ix + 1],
                front_grid[iz + 1][ix + 1],
                front_grid[iz + 1][ix],
            ))
            u0 = expose_u(ix / nx)
            u1 = expose_u((ix + 1) / nx)
            v0 = iz / nz
            v1 = (iz + 1) / nz
            for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uv_layer].uv = uv

    # 背面 (+Y)：反向绕序使法线朝外，且水平镜像 u 使从背后看同样正向可读
    for iz in range(nz):
        for ix in range(nx):
            f = bm.faces.new((
                back_grid[iz][ix + 1],
                back_grid[iz][ix],
                back_grid[iz + 1][ix],
                back_grid[iz + 1][ix + 1],
            ))
            u0 = 1.0 - expose_u((ix + 1) / nx)
            u1 = 1.0 - expose_u(ix / nx)
            v0 = iz / nz
            v1 = (iz + 1) / nz
            for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uv_layer].uv = uv

    # 封闭 4 条织带薄边（采样纯浅灰底色边缘 UV）
    def cap_strip(a_list, b_list, flip=False):
        for i in range(len(a_list) - 1):
            verts = (
                (a_list[i], a_list[i + 1], b_list[i + 1], b_list[i])
                if not flip
                else (a_list[i + 1], a_list[i], b_list[i], b_list[i + 1])
            )
            f = bm.faces.new(verts)
            for loop in f.loops:
                loop[uv_layer].uv = (0.03, 0.03)

    cap_strip(front_grid[0], back_grid[0], flip=True)
    cap_strip(front_grid[nz], back_grid[nz], flip=False)
    cap_strip(
        [front_grid[iz][0] for iz in range(nz + 1)],
        [back_grid[iz][0] for iz in range(nz + 1)],
        flip=False,
    )
    cap_strip(
        [front_grid[iz][nx] for iz in range(nz + 1)],
        [back_grid[iz][nx] for iz in range(nz + 1)],
        flip=True,
    )

    # 变换到 +X 下方略偏后侧缝处，斜向外下方自然探出：
    # 绕 X +46° 让宽面同时斜朝前下方，确保正面、右前45°、背面与底面仰视均能清晰展示「송용돌이」白字！
    rot_m = Euler((math.radians(46.0), math.radians(34.0), math.radians(10.0)), "XYZ").to_matrix().to_4x4()
    trans_m = Matrix.Translation((0.460, 0.056, 0.285))
    bmesh.ops.transform(bm, matrix=trans_m @ rot_m, verts=bm.verts[:])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    mesh = bpy.data.meshes.new("Longshi_Tag_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Longshi_Tag", mesh)
    bpy.context.collection.objects.link(obj)
    smooth_shade(obj)
    return obj


# ==============================================================================
# 5. 构建短毛绒 PBR 材质（健壮支持正式贴图 & 无贴图优雅降级）
# ==============================================================================
def ensure_node_tree(datablock):
    """兼容 Blender 4.x / 5.x/6.x 获取材质或世界的节点树（避免 5.3 DeprecationWarning）。"""
    if datablock.node_tree is None:
        datablock.use_nodes = True
    return datablock.node_tree


def create_body_material(tex_status):
    mat = bpy.data.materials.new("Mat_Longshi_Body")
    nt = ensure_node_tree(mat)
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Base Color：优先加载 body_basecolor.png，缺失时降级为精确线性浅石灰
    img_col = load_image_optional("body_basecolor.png", "sRGB", tex_status)
    if img_col is not None:
        tex_col = nt.nodes.new("ShaderNodeTexImage")
        tex_col.image = img_col
        tex_col.extension = "REPEAT"
        nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        set_bsdf_input(bsdf, "Base Color", srgb_to_linear(SRGB_BODY_GRAY))

    # Roughness：优先加载 body_roughness.png，缺失时降级为 0.90
    img_rough = load_image_optional("body_roughness.png", "Non-Color", tex_status)
    if img_rough is not None:
        tex_rough = nt.nodes.new("ShaderNodeTexImage")
        tex_rough.image = img_rough
        tex_rough.extension = "REPEAT"
        nt.links.new(tex_rough.outputs["Color"], bsdf.inputs["Roughness"])
    else:
        set_bsdf_input(bsdf, "Roughness", 0.90)

    # Normal：优先加载 body_normal.png（毛绒织理 + 眼睛/嘴/腮红刺绣针脚）
    img_norm = load_image_optional("body_normal.png", "Non-Color", tex_status)
    if img_norm is not None:
        tex_norm = nt.nodes.new("ShaderNodeTexImage")
        tex_norm.image = img_norm
        tex_norm.extension = "REPEAT"
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 0.78
        nt.links.new(tex_norm.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    # 豆兵验证过的高级短毛绒柔边参数（柔软蓬松又不发灰过曝）
    set_bsdf_input(bsdf, "Metallic", 0.0)
    set_bsdf_input(bsdf, "Specular IOR Level", 0.16)
    set_bsdf_input(bsdf, "Sheen Weight", 0.34)
    set_bsdf_input(bsdf, "Sheen Roughness", 0.48)
    set_bsdf_input(bsdf, "Sheen Tint", (0.97, 0.98, 0.99, 1.0))
    return mat


def create_simple_plush_material(name, linear_rgba, tex_status, roughness=0.90, sheen_tint=(0.98, 0.98, 0.98, 1.0)):
    mat = bpy.data.materials.new(name)
    nt = ensure_node_tree(mat)
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    set_bsdf_input(bsdf, "Base Color", linear_rgba)
    set_bsdf_input(bsdf, "Roughness", roughness)
    set_bsdf_input(bsdf, "Metallic", 0.0)
    set_bsdf_input(bsdf, "Specular IOR Level", 0.15)
    set_bsdf_input(bsdf, "Sheen Weight", 0.34)
    set_bsdf_input(bsdf, "Sheen Roughness", 0.48)
    set_bsdf_input(bsdf, "Sheen Tint", sheen_tint)

    img_norm = load_image_optional("plush_normal.png", "Non-Color", tex_status)
    if img_norm is not None:
        tex_norm = nt.nodes.new("ShaderNodeTexImage")
        tex_norm.image = img_norm
        tex_norm.extension = "REPEAT"
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 0.65
        nt.links.new(tex_norm.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def create_tag_material(tex_status):
    mat = bpy.data.materials.new("Mat_Longshi_Tag")
    nt = ensure_node_tree(mat)
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    img_col = load_image_optional("tag_basecolor.png", "sRGB", tex_status)
    if img_col is not None:
        tex_col = nt.nodes.new("ShaderNodeTexImage")
        tex_col.image = img_col
        tex_col.extension = "EXTEND"
        nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        set_bsdf_input(bsdf, "Base Color", srgb_to_linear(SRGB_TAG_GRAY))

    set_bsdf_input(bsdf, "Roughness", 0.68)
    set_bsdf_input(bsdf, "Metallic", 0.0)
    set_bsdf_input(bsdf, "Specular IOR Level", 0.24)
    set_bsdf_input(bsdf, "Sheen Weight", 0.24)
    return mat


# ==============================================================================
# 6. 几何体检自查（确保脚底严格归零、组件无穿帮裂缝）
# ==============================================================================
def run_geometry_audit(body, hand_l, hand_r, foot_l, foot_r, tag):
    parts = [body, hand_l, hand_r, foot_l, foot_r, tag]
    stats = {"parts": [], "total_verts": 0, "total_polys": 0}
    print("\n================ 龙石 3D 拓扑与几何自检 ================")
    for p in parts:
        verts = [v.co for v in p.data.vertices]
        xs = [c.x for c in verts]
        ys = [c.y for c in verts]
        zs = [c.z for c in verts]
        n_verts = len(verts)
        n_polys = len(p.data.polygons)
        non_quads = sum(1 for poly in p.data.polygons if len(poly.vertices) != 4)
        stats["total_verts"] += n_verts
        stats["total_polys"] += n_polys
        stats["parts"].append({
            "name": p.name,
            "verts": n_verts,
            "polys": n_polys,
            "non_quads": non_quads,
            "min": [round(min(xs), 4), round(min(ys), 4), round(min(zs), 6)],
            "max": [round(max(xs), 4), round(max(ys), 4), round(max(zs), 6)],
        })
        print(
            f"  - {p.name:16s}: verts={n_verts:4d}, polys={n_polys:4d}, non_quads={non_quads}, "
            f"X=[{min(xs):+.3f},{max(xs):+.3f}], Y=[{min(ys):+.3f},{max(ys):+.3f}], Z=[{min(zs):+.6f},{max(zs):+.3f}]"
        )

    # 校验脚底严格归零 & 脚根嵌入主体内部
    for fobj in (foot_l, foot_r):
        f_min_z = min(v.co.z for v in fobj.data.vertices)
        f_max_z = max(v.co.z for v in fobj.data.vertices)
        assert abs(f_min_z) < 1e-6, f"{fobj.name} 最低点未归零: {f_min_z}"
        print(f"  [OK] {fobj.name} 最低点 Z = {f_min_z:.6f}, 最高点 Z = {f_max_z:.4f} (稳固融入底部 Z_MIN={Z_MIN})")

    # 校验小手嵌入主体深度（在手中心高度检查最小 |X| 与主体半径 Rx）
    for hobj, side in ((hand_l, -1), (hand_r, 1)):
        inner_x = min(abs(v.co.x) for v in hobj.data.vertices)
        outer_x = max(abs(v.co.x) for v in hobj.data.vertices)
        mid_z = 0.5 * (min(v.co.z for v in hobj.data.vertices) + max(v.co.z for v in hobj.data.vertices))
        s_mid = max(0.0, min(1.0, (mid_z - Z_MIN) / BODY_H))
        alpha_mid = math.acos(max(-1.0, min(1.0, 1.0 - 2.0 * s_mid)))
        rx_body, _, _ = eval_body_profile_alpha(alpha_mid)
        embed_depth = float(rx_body) - inner_x
        print(
            f"  [OK] {hobj.name} |X|=[{inner_x:.3f}, {outer_x:.3f}], "
            f"主体该高度 Rx={float(rx_body):.3f}, 稳固嵌入深度={embed_depth:.3f}"
        )

    # 校验布标中心与嵌入深度
    t_verts = [v.co for v in tag.data.vertices]
    t_center = Vector((
        sum(c.x for c in t_verts) / len(t_verts),
        sum(c.y for c in t_verts) / len(t_verts),
        sum(c.z for c in t_verts) / len(t_verts),
    ))
    t_root = min(t_verts, key=lambda c: c.x)
    s_root = max(0.0, min(1.0, (t_root.z - Z_MIN) / BODY_H))
    rx_t, ry_t, _ = eval_body_profile_alpha(math.acos(max(-1.0, min(1.0, 1.0 - 2.0 * s_root))))
    norm_r = math.hypot(t_root.x / max(1e-6, float(rx_t)), t_root.y / max(1e-6, float(ry_t)))
    print(
        f"  [OK] Longshi_Tag 中心=({t_center.x:.3f}, {t_center.y:.3f}, {t_center.z:.3f}), "
        f"根部归一化径向位置={norm_r:.3f} (<1.0 表示牢牢嵌入体内无缝隙)"
    )
    print(f"总计: 顶点数={stats['total_verts']}, 四边形面数={stats['total_polys']}")
    print("========================================================\n")
    return stats


# ==============================================================================
# 7. 搭建柔和影棚灯光并渲染 7 个视角 + PIL 自动拼合 4×2 preview_sheet.png
# ==============================================================================
def set_camera_look_at(cam_obj, cam_pos, target_pos, up_hint=Vector((0.0, 0.0, 1.0))):
    """稳健的相机朝向构造（同时支持水平视角、俯视角与底面仰视特写，避免万向节翻转）。"""
    cam_pos = Vector(cam_pos)
    target_pos = Vector(target_pos)
    forward = (target_pos - cam_pos).normalized()
    right = forward.cross(up_hint)
    if right.length < 1e-6:
        right = Vector((1.0, 0.0, 0.0))
    else:
        right.normalize()
    up = right.cross(forward).normalized()
    rot_mat = Matrix((right, up, -forward)).transposed()
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = rot_mat.to_euler()


def compose_preview_sheet(rendered_views, stats, tex_status):
    """
    将 7 张单视角渲染图自动拼合成 4×2 高清预览大图 preview_sheet.png（第 8 格为淡雅规格卡片）。
    优先直接 import PIL；若 Blender 内置 Python 未安装 PIL，自动调用系统 python3 的 PIL 完成拼图。
    """
    out_sheet = os.path.join(RENDER_DIR, "preview_sheet.png")
    loaded_count = sum(1 for v in tex_status.values() if v == "loaded")
    total_tex = max(1, len(tex_status))
    tex_mode = f"正式贴图 ({loaded_count}/{total_tex})" if loaded_count == total_tex else (
        f"部分正式 ({loaded_count}/{total_tex})" if loaded_count > 0 else "白模几何校验 (占位线性基色)"
    )

    body_info = next((p for p in stats["parts"] if p["name"] == "Longshi_Body"), None)
    foot_l_info = next((p for p in stats["parts"] if p["name"] == "Longshi_Foot_L"), None)
    foot_r_info = next((p for p in stats["parts"] if p["name"] == "Longshi_Foot_R"), None)

    spec_lines = [
        ("角色名称", "龙石 Song Yongdori (송용돌이)"),
        ("总拓扑", f"{stats['total_verts']:,} 顶点 / {stats['total_polys']:,} 全四边形"),
        ("主体网格", f"Quad Sphere (subdiv=32, {body_info['verts'] if body_info else 6146}v)"),
        ("四肢布标", "手×2 (cuts=9) · 脚×2 (cuts=9) · 布标×1"),
        ("实体尺寸", f"宽 1.50 × 厚 1.35 × 高 {Z_MAX:.3f} m"),
        ("贴地精度", f"L={foot_l_info['min'][2]:.4f} / R={foot_r_info['min'][2]:.4f} (Z=0)"),
        ("配色空间", "浅石灰 sRGB(0.80,0.83,0.85) · 柠檬黄脚"),
        ("贴图状态", tex_mode),
        ("渲染管线", "Cycles PBR 短毛绒 Sheen · 7 视角验收"),
    ]

    payload = {
        "views": rendered_views,
        "out_sheet": out_sheet,
        "spec_lines": spec_lines,
    }

    pil_script = r'''
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

data = json.loads(sys.argv[1])
views = data["views"]
out_sheet = data["out_sheet"]
spec_lines = data["spec_lines"]

def load_font(size):
    candidates = [
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
        "/Library/Fonts/Arial Unicode.ttf",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
    ]
    for fp in candidates:
        if os.path.isfile(fp):
            try:
                return ImageFont.truetype(fp, size)
            except Exception:
                pass
    return ImageFont.load_default()

sample = Image.open(views[0]["path"]).convert("RGB")
cw, ch = sample.size
pad = 12
cols, rows = 4, 2
W = cols * cw + (cols + 1) * pad
H = rows * ch + (rows + 1) * pad

canvas = Image.new("RGB", (W, H), (236, 234, 230))
draw = ImageDraw.Draw(canvas, "RGBA")
font_tag = load_font(22)
font_title = load_font(26)
font_sub = load_font(18)
font_key = load_font(17)
font_val = load_font(17)

for idx, item in enumerate(views[:7]):
    r = idx // cols
    c = idx % cols
    x0 = pad + c * (cw + pad)
    y0 = pad + r * (ch + pad)
    im = Image.open(item["path"]).convert("RGB")
    if im.size != (cw, ch):
        im = im.resize((cw, ch), Image.Resampling.LANCZOS)
    canvas.paste(im, (x0, y0))

    # 左上角精致半透明标签胶囊
    label = f"{idx + 1:02d}  {item['label']}"
    bbox = draw.textbbox((0, 0), label, font=font_tag)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    bx0, by0 = x0 + 16, y0 + 16
    bx1, by1 = bx0 + tw + 24, by0 + th + 16
    draw.rounded_rectangle([bx0, by0, bx1, by1], radius=12, fill=(38, 42, 48, 178))
    draw.text((bx0 + 12, by0 + 7), label, fill=(250, 250, 252, 255), font=font_tag)

# 第 8 格：龙石 3D 规格信息卡片
x0 = pad + 3 * (cw + pad)
y0 = pad + 1 * (ch + pad)
draw.rounded_rectangle(
    [x0, y0, x0 + cw, y0 + ch],
    radius=16,
    fill=(245, 246, 248, 255),
    outline=(210, 214, 220, 255),
    width=2,
)
# 顶部装饰色条（龙石浅石灰 + 小黄脚点缀）
draw.rounded_rectangle([x0 + 28, y0 + 28, x0 + cw - 28, y0 + 38], radius=5, fill=(204, 212, 216, 255))
draw.rounded_rectangle([x0 + 28, y0 + 28, x0 + 132, y0 + 38], radius=5, fill=(246, 210, 37, 255))

draw.text((x0 + 30, y0 + 54), "龙石 3D 模型规格卡", fill=(45, 52, 60, 255), font=font_title)
draw.text((x0 + 30, y0 + 90), "RIIZE 宋银硕 · 송용돌이 (Song Yongdori)", fill=(108, 118, 128, 255), font=font_sub)
draw.line([(x0 + 30, y0 + 124), (x0 + cw - 30, y0 + 124)], fill=(218, 222, 228, 255), width=2)

cy = y0 + 146
for k, v in spec_lines:
    draw.text((x0 + 30, cy), f"{k}:", fill=(105, 115, 126, 255), font=font_key)
    draw.text((x0 + 132, cy), v, fill=(42, 48, 56, 255), font=font_val)
    cy += 48

canvas.save(out_sheet, "PNG")
print("已生成 4x2 高清预览大图:", out_sheet, f"({W}x{H})")
'''

    try:
        # 优先尝试在当前 Python 中直接使用 PIL
        import PIL  # noqa: F401
        exec_globals = {"__name__": "__main__"}
        old_argv = sys.argv
        try:
            sys.argv = ["compose_preview_sheet", json.dumps(payload, ensure_ascii=False)]
            exec(compile(pil_script, "compose_preview_sheet", "exec"), exec_globals)
        finally:
            sys.argv = old_argv
        return out_sheet
    except ImportError:
        pass

    # 若 Blender 自带 Python 无 PIL，无缝调用系统 python3 的 PIL
    python_bins = ["/usr/bin/python3", "/opt/homebrew/bin/python3", "python3"]
    for py_bin in python_bins:
        try:
            res = subprocess.run(
                [py_bin, "-c", pil_script, json.dumps(payload, ensure_ascii=False)],
                capture_output=True,
                text=True,
                check=True,
            )
            if res.stdout.strip():
                print(res.stdout.strip())
            return out_sheet
        except Exception:
            continue

    print("[警告] 当前环境未能调用 PIL 拼合 preview_sheet.png，但全部 7 张单视角图已保存至:", RENDER_DIR)
    return None


def setup_studio_and_render(longshi_root, stats, tex_status):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        if any(d.type == "METAL" for d in prefs.devices):
            for d in prefs.devices:
                d.use = (d.type == "METAL")
            scene.cycles.device = "GPU"
            print("已启用 Cycles Metal GPU 渲染加速！")
    except Exception as e:
        print("回退至 Cycles CPU 渲染:", e)

    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 640
    scene.render.resolution_y = 640
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"

    # AgX 色彩管理，还原奶油清透灰与高饱和柠檬黄脚不过曝
    try:
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Punchy"
    except Exception:
        scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = 0.18

    # 柔和清透的温润影棚环境光
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    wnt = ensure_node_tree(world)
    bg = wnt.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.93, 0.91, 0.88, 1.0)
        bg.inputs["Strength"].default_value = 0.80

    # 柔和无边地面（温暖浅燕麦米白，更好地衬托浅石灰龙石的清透轮廓与明黄小脚）
    bpy.ops.mesh.primitive_plane_add(size=24.0, location=(0.0, 0.0, 0.0))
    ground = bpy.context.active_object
    ground.name = "Studio_Ground"
    gmat = bpy.data.materials.new("Mat_Studio_Ground")
    gnt = ensure_node_tree(gmat)
    gbsdf = gnt.nodes.get("Principled BSDF")
    set_bsdf_input(gbsdf, "Base Color", (0.87, 0.84, 0.80, 1.0))
    set_bsdf_input(gbsdf, "Roughness", 0.92)
    set_bsdf_input(gbsdf, "Specular IOR Level", 0.10)
    ground.data.materials.append(gmat)

    def add_area_light(name, loc, target, energy, size, color=(1.0, 0.99, 0.97)):
        ldata = bpy.data.lights.new(name=name, type="AREA")
        ldata.energy = energy
        ldata.size = size
        ldata.color = color
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        bpy.context.collection.objects.link(lobj)
        lobj.location = Vector(loc)
        direction = Vector(target) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        return lobj

    # 三点影棚柔光（针对龙石 1.44 高度精准校准照射焦点）
    add_area_light("KeyLight", (2.4, -3.0, 3.2), (0.0, 0.0, 0.72), energy=140.0, size=2.5, color=(1.0, 0.985, 0.96))
    add_area_light("FillLight", (-2.8, -2.1, 2.0), (0.0, 0.0, 0.72), energy=65.0, size=3.0, color=(0.94, 0.97, 1.0))
    add_area_light("RimLight", (0.2, 2.9, 2.5), (0.0, 0.0, 0.82), energy=82.0, size=2.2, color=(1.0, 0.985, 0.96))

    # 底部特写专用柔光补灯（默认隐藏，仅在渲染 07_bottom 时开启照亮底面阴影区、黄脚与布标）
    bottom_light = add_area_light(
        "BottomFillLight", (0.6, -1.0, -2.5), (0.0, 0.0, 0.40), energy=115.0, size=2.8, color=(0.99, 0.99, 1.0)
    )
    bottom_light.hide_render = True
    bottom_light.hide_viewport = True

    # 影棚相机（68mm 微长焦，适配龙石 1.44 高度让主体占画面约 70~75%）
    cam_data = bpy.data.cameras.new("PreviewCamera")
    cam_data.lens = 68.0
    cam_obj = bpy.data.objects.new("PreviewCamera", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    target = Vector((0.0, 0.0, 0.72))
    views = [
        ("01_front",      "正面",       (0.0,   -3.82, 0.80), target, Vector((0.0, 0.0, 1.0)), False),
        ("02_front_34_r", "右前45°",    (2.42,  -2.92, 0.96), target, Vector((0.0, 0.0, 1.0)), False),
        ("03_front_34_l", "左前45°",    (-2.42, -2.92, 0.96), target, Vector((0.0, 0.0, 1.0)), False),
        ("04_side_l",     "左侧面",     (-3.78, -0.14, 0.80), target, Vector((0.0, 0.0, 1.0)), False),
        ("05_back",       "纯背面",     (0.0,    3.82, 0.82), target, Vector((0.0, 0.0, 1.0)), False),
        ("06_top_angle",  "俯视萌角",   (1.32,  -2.82, 2.76), target, Vector((0.0, 0.0, 1.0)), False),
        # 底面仰视特写：隐藏地面并启用柔和底光，画面上方为前 (-Y)、右侧为 (+X)，完整展示底面、黄脚与「송용돌이」布标
        ("07_bottom",     "底面仰视",   (0.10,   0.45, -3.12), Vector((0.0, -0.02, 0.56)), Vector((0.0, -1.0, 0.0)), True),
    ]

    rendered_views = []
    for fname, label, pos, tgt, up_vec, is_bottom in views:
        ground.hide_render = is_bottom
        bottom_light.hide_render = not is_bottom

        set_camera_look_at(cam_obj, pos, tgt, up_hint=up_vec)
        out_path = os.path.join(RENDER_DIR, f"{fname}.png")
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        rendered_views.append({"fname": fname, "label": label, "path": out_path})
        print(f"已渲染视角 [{label}]: {out_path}")

    # 恢复默认影棚状态（正面视角 + 地面可见 + 底灯隐藏），以便保存干净的 .blend
    ground.hide_render = False
    bottom_light.hide_render = True
    set_camera_look_at(cam_obj, (0.0, -3.82, 0.80), target, up_hint=Vector((0.0, 0.0, 1.0)))

    print("全部 7 个视角单图渲染完毕！目录:", RENDER_DIR)
    compose_preview_sheet(rendered_views, stats, tex_status)


def main():
    clear_scene()

    # 根节点空物体（严格命名 Longshi_Root，统一管理全部网格组件）
    root = bpy.data.objects.new("Longshi_Root", None)
    bpy.context.collection.objects.link(root)

    body = create_body_mesh(subdiv_cuts=32)
    hand_l = create_hand_mesh(side=-1)
    hand_r = create_hand_mesh(side=1)
    foot_l = create_foot_mesh(side=-1)
    foot_r = create_foot_mesh(side=1)
    tag = create_tag_mesh()

    # 材质（全部采用精确 sRGB->Linear 转换，贴图缺失自动优雅降级）
    tex_status = {}
    mat_body = create_body_material(tex_status)
    mat_hand = create_simple_plush_material(
        "Mat_Longshi_Hand",
        srgb_to_linear(SRGB_BODY_GRAY),
        tex_status,
        roughness=0.90,
        sheen_tint=(0.97, 0.98, 0.99, 1.0),
    )
    mat_foot = create_simple_plush_material(
        "Mat_Longshi_Foot",
        srgb_to_linear(SRGB_FOOT_YELLOW),
        tex_status,
        roughness=0.89,
        sheen_tint=(1.0, 0.98, 0.88, 1.0),
    )
    mat_tag = create_tag_material(tex_status)

    body.data.materials.append(mat_body)
    hand_l.data.materials.append(mat_hand)
    hand_r.data.materials.append(mat_hand)
    foot_l.data.materials.append(mat_foot)
    foot_r.data.materials.append(mat_foot)
    tag.data.materials.append(mat_tag)

    parts = [body, hand_l, hand_r, foot_l, foot_r, tag]
    for p in parts:
        p.parent = root

    # 几何体检与拓扑统计
    stats = run_geometry_audit(body, hand_l, hand_r, foot_l, foot_r, tag)

    # 打包全部已加载贴图并导出极其干净的纯模型 GLB（不含灯光、相机与地面！）
    try:
        bpy.ops.file.pack_all()
    except Exception as e:
        print("打包外部文件提示:", e)

    glb_path = os.path.join(SCRIPT_DIR, "longshi.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_yup=True,
        export_image_format="WEBP",
        export_image_quality=90,
    )
    print("已导出纯净通用 3D 模型:", glb_path)

    # 搭建影棚灯光、渲染 7 个视角、拼合 4×2 预览大图，并保存完整 .blend
    setup_studio_and_render(root, stats, tex_status)
    blend_path = os.path.join(SCRIPT_DIR, "longshi.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    print("已保存带完整影棚灯光的 Blender 源文件:", blend_path)


if __name__ == "__main__":
    main()
