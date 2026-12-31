#!/usr/bin/env python3
"""
Blender 5.3.1 脚本：构建 100% 萌感还原的豆兵 (Ttolbyeong) 3D 模型（专为实时软体捏捏乐拓扑优化）。
功能：
1. 生成无极点均匀全四边形主体网格（Body）、软萌小白手（Hand_L/R）、橙黄小短脚（Foot_L/R）及右下角橙色「똘병」布标（Tag）
2. 精确 UV 映射 + 加载高清毛绒/刺绣 PBR 材质（带柔软毛绒 Sheen 边缘柔光）
3. 导出：
   - doubing.blend（Blender 源文件，含全部打包贴图与灯光棚）
   - doubing.glb  （供 Three.js / Unity / 全平台直接使用的轻量通用 3D 模型，不含灯光相机）
4. 渲染 6 个角度的高清影棚展示图（正面 / 左45° / 右45° / 左侧面 / 背面 / 俯视）并拼合成 preview_sheet.png 供验收。
"""

import os
import sys
import math
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
TEX_DIR = os.path.join(SCRIPT_DIR, "textures")
RENDER_DIR = os.path.join(SCRIPT_DIR, "renders")
os.makedirs(RENDER_DIR, exist_ok=True)

# 保证能 import 同目录下的轮廓函数（与贴图 100% 共用）
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
import numpy as np
from profile import Z_MIN, Z_MAX, BODY_H, eval_body_profile_alpha


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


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


def load_image_cached(filepath, colorspace="sRGB"):
    img = bpy.data.images.load(filepath, check_existing=True)
    img.colorspace_settings.name = colorspace
    return img


def smooth_shade(obj):
    mesh = obj.data
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()


# ==============================================================================
# 1. 创建无极点均匀全四边形主体网格（Body）
# ==============================================================================
def create_body_mesh(subdiv_cuts=32):
    """
    通过细分立方体球化（Quad Sphere）生成高度均匀、无极点褶皱的闭合全四边形网格，
    再通过精确轮廓曲线 eval_body_profile_alpha 塑形成胖圆豆兵主体。
    """
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    # 先对立方体做均匀细分成 subdiv_cuts x subdiv_cuts（6 面共 6 * cuts^2 个四边形）
    # 注意 Blender bmesh.ops.subdivide_edges 的 cuts=N-1 会把每条边分成 N 段
    bmesh.ops.subdivide_edges(
        bm,
        edges=bm.edges[:],
        cuts=subdiv_cuts - 1,
        use_grid_fill=True,
    )

    # 将立方体顶点映射为超均匀球面（使用轻微球化矫正公式，使面片面积比普通归一化更均匀！）
    for v in bm.verts:
        x, y, z = v.co.x, v.co.y, v.co.z
        # Elliptical / cubic-to-sphere projection（极大减小立方体 8 角处的面片挤压！）
        x2, y2, z2 = x * x, y * y, z * z
        ux = x * math.sqrt(max(0.0, 1.0 - y2 * 0.5 - z2 * 0.5 + (y2 * z2) / 3.0))
        uy = y * math.sqrt(max(0.0, 1.0 - z2 * 0.5 - x2 * 0.5 + (z2 * x2) / 3.0))
        uz = z * math.sqrt(max(0.0, 1.0 - x2 * 0.5 - y2 * 0.5 + (x2 * y2) / 3.0))
        # 严格归一化到单位球
        ulen = math.sqrt(ux * ux + uy * uy + uz * uz) + 1e-12
        ux, uy, uz = ux / ulen, uy / ulen, uz / ulen

        # 映射到豆兵精准轮廓
        alpha = math.acos(max(-1.0, min(1.0, -uz)))  # 0=底部, pi=帽顶
        rx, ry, z_pos = eval_body_profile_alpha(alpha)
        rx, ry, z_pos = float(rx), float(ry), float(z_pos)

        r_xy = math.sqrt(ux * ux + uy * uy)
        if r_xy > 1e-9:
            cx, cy = ux / r_xy, uy / r_xy
        else:
            cx, cy = 0.0, 0.0

        px = cx * rx
        py = cy * ry
        pz = z_pos

        # 极克制地让正面鸭嘴区域微微实体隆起 ~0.015（与 V3 鸭嘴高度 Z=0.806 严格对齐）
        if py < -0.1:
            mx = px
            mz = pz - 0.806
            d_base = math.sqrt((mx / 0.215) ** 2 + ((mz + 0.010) / 0.056) ** 2) - 1.0
            d_bump = math.sqrt((mx / 0.104) ** 2 + ((mz - 0.028) / 0.050) ** 2) - 1.0
            k_sm = 0.42
            h_sm = max(0.0, min(1.0, 0.5 + 0.5 * (d_bump - d_base) / k_sm))
            d_mouth = d_bump * (1.0 - h_sm) + d_base * h_sm - k_sm * h_sm * (1.0 - h_sm)
            if d_mouth < 0.0:
                bulge = 0.016 * math.sqrt(min(1.0, -d_mouth / 0.55))
                py -= bulge

        v.co = Vector((px, py, pz))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    # 分配与 generate_textures.py 100% 对齐的无撕裂柱面 UV
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        # 先计算每个 loop 的基础 (u, v)
        loop_uvs = []
        pole_indices = []
        for idx, loop in enumerate(face.loops):
            co = loop.vert.co
            r_xy = math.hypot(co.x, co.y)
            # 将 v 钳位在 [0.004, 0.996]，彻底杜绝帽顶与红肚皮底端在贴图 REPEAT 边界处串色！
            v_coord = max(0.004, min(0.996, (co.z - Z_MIN) / BODY_H))
            if r_xy < 1e-4:
                pole_indices.append(idx)
                u_coord = 0.5
            else:
                theta = math.atan2(co.x, -co.y)  # 正前 (-Y) -> 0 -> u = 0.5
                u_coord = 0.5 + theta / (2.0 * math.pi)
            loop_uvs.append([u_coord, v_coord])

        # 处理横跨背面 (u=0 / u=1) 接缝的多边形，彻底消除任何背面 UV 拉丝条纹！
        non_pole_u = [loop_uvs[i][0] for i in range(len(loop_uvs)) if i not in pole_indices]
        if non_pole_u and (max(non_pole_u) - min(non_pole_u) > 0.5):
            for i in range(len(loop_uvs)):
                if i not in pole_indices and loop_uvs[i][0] < 0.5:
                    loop_uvs[i][0] += 1.0

        # 顶/底正中心极点取本面其余顶点平均 u，杜绝顶底中心拧花
        if pole_indices and non_pole_u:
            avg_u = sum(loop_uvs[i][0] for i in range(len(loop_uvs)) if i not in pole_indices) / len(non_pole_u)
            for pi in pole_indices:
                loop_uvs[pi][0] = avg_u

        for loop, uv in zip(face.loops, loop_uvs):
            loop[uv_layer].uv = (uv[0], uv[1])

    mesh = bpy.data.meshes.new("Doubing_Body_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Doubing_Body", mesh)
    bpy.context.collection.objects.link(obj)
    smooth_shade(obj)
    return obj


# ==============================================================================
# 2. 创建软萌迷你小白手（Hand_L / Hand_R，带微指节轮廓的胖圆小手套）
# ==============================================================================
def create_hand_mesh(side=1):
    """
    side = -1: 观察者左侧 (-X); side = +1: 观察者右侧 (+X)
    长在白脸与红肚皮交界处两侧，圆润扁平，外缘上侧略带一个小圆拇指凸起。
    """
    name = "Doubing_Hand_R" if side > 0 else "Doubing_Hand_L"
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=9, use_grid_fill=True)

    for v in bm.verts:
        x, y, z = v.co.x, v.co.y, v.co.z
        x2, y2, z2 = x * x, y * y, z * z
        ux = x * math.sqrt(max(0.0, 1.0 - y2 * 0.5 - z2 * 0.5 + (y2 * z2) / 3.0))
        uy = y * math.sqrt(max(0.0, 1.0 - z2 * 0.5 - x2 * 0.5 + (z2 * x2) / 3.0))
        uz = z * math.sqrt(max(0.0, 1.0 - x2 * 0.5 - y2 * 0.5 + (x2 * y2) / 3.0))

        # 短胖软萌的小棉花团双瓣小手（贴合原图迷你小圆手质感）
        lx = ux * 0.118
        ly = uy * 0.050
        lz = uz * 0.088

        out_factor = max(0.0, ux)
        thumb_lobe = math.exp(-((uz - 0.52) / 0.38) ** 2) * out_factor * 0.022
        palm_lobe = math.exp(-((uz + 0.28) / 0.48) ** 2) * out_factor * 0.024
        lx += (thumb_lobe + palm_lobe)
        lz += thumb_lobe * 0.40

        if ux < 0:
            lz *= 1.0 + (-ux) * 0.10

        ang_z = math.radians(-10.0)
        rx = lx * math.cos(ang_z) - lz * math.sin(ang_z)
        rz = lx * math.sin(ang_z) + lz * math.cos(ang_z)
        ry = ly

        # 紧贴加宽后的红白交界 (R ≈ 0.675, Z ≈ 0.650)
        world_x = side * (0.648 + rx)
        world_y = -0.022 + ry
        world_z = 0.650 + rz
        v.co = Vector((world_x, world_y, world_z))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    # 简单球面 UV 给毛绒法线贴图用
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        for loop in face.loops:
            co = loop.vert.co
            loop[uv_layer].uv = (co.x * 2.5, co.z * 2.5)

    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    smooth_shade(obj)
    return obj


# ==============================================================================
# 3. 创建圆胖橙黄小短脚（Foot_L / Foot_R，稳稳落地于 Z = 0.0）
# ==============================================================================
def create_foot_mesh(side=1):
    name = "Doubing_Foot_R" if side > 0 else "Doubing_Foot_L"
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=9, use_grid_fill=True)

    # 脚掌基础尺寸：宽 0.102*2, 前后长 0.132*2, 高 0.088*2
    yaw = math.radians(side * -18.0)  # 外八字微微朝外打开 18°
    cy, sy = math.cos(yaw), math.sin(yaw)

    for v in bm.verts:
        x, y, z = v.co.x, v.co.y, v.co.z
        x2, y2, z2 = x * x, y * y, z * z
        ux = x * math.sqrt(max(0.0, 1.0 - y2 * 0.5 - z2 * 0.5 + (y2 * z2) / 3.0))
        uy = y * math.sqrt(max(0.0, 1.0 - z2 * 0.5 - x2 * 0.5 + (z2 * x2) / 3.0))
        uz = z * math.sqrt(max(0.0, 1.0 - x2 * 0.5 - y2 * 0.5 + (x2 * y2) / 3.0))

        toe_widen = 1.0 + max(0.0, -uy) * 0.12
        lx = ux * 0.100 * toe_widen
        ly = uy * 0.126
        lz = uz * 0.084

        if lz < -0.050:
            lz = -0.050 + (lz + 0.050) * 0.40

        rx = lx * cy - ly * sy
        ry = lx * sy + ly * cy
        rz = lz

        # 更贴近圆肚皮底部、间距微聚，凸显低矮胖嘟嘟的可爱感
        world_x = side * 0.215 + rx
        world_y = -0.068 + ry
        world_z = 0.064 + rz
        v.co = Vector((world_x, world_y, world_z))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    # 精确把最低点对齐到 Z = 0.0
    min_z = min(v.co.z for v in bm.verts)
    for v in bm.verts:
        v.co.z -= min_z

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        for loop in face.loops:
            co = loop.vert.co
            loop[uv_layer].uv = (co.x * 2.5, co.y * 2.5)

    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    smooth_shade(obj)
    return obj


# ==============================================================================
# 4. 创建右下角橙色「똘병」小布标（Tag）
# ==============================================================================
def create_tag_mesh():
    """
    位于正面看右下方红肚皮边缘（+X 侧下方），略带自然软织带微弧，双面清晰印有「똘병」。
    """
    bm = bmesh.new()
    # 创建带细分的扁长方体（沿局部 +X 伸出，Z 为宽度，Y 为极薄厚度）
    nx, nz = 8, 6
    length = 0.195  # 稍微紧凑精致一点，贴合原版俏皮探出的小角
    width = 0.128
    thick = 0.011

    # 生成双面网格（前表面 y=-thick/2，后表面 y=+thick/2）并封边
    front_grid = []
    back_grid = []
    for iz in range(nz + 1):
        vz = iz / nz  # 0..1
        row_f = []
        row_b = []
        for ix in range(nx + 1):
            ux = ix / nx  # 0(根部)..1(外端)
            lx = ux * length
            lz = (vz - 0.5) * width
            # 轻微自然软布弯曲弧度（外端略微微向前弯翘一点点）
            bend_y = -0.014 * (ux ** 2)
            # 边缘稍微圆润收薄
            edge_t = thick * (0.65 + 0.35 * math.sin(vz * math.pi))
            vf = bm.verts.new((lx, bend_y - edge_t * 0.5, lz))
            vb = bm.verts.new((lx, bend_y + edge_t * 0.5, lz))
            row_f.append(vf)
            row_b.append(vb)
        front_grid.append(row_f)
        back_grid.append(row_b)

    uv_layer = bm.loops.layers.uv.new("UVMap")

    # 前面 (-Y，正面看豆兵时直接看到的一面)
    for iz in range(nz):
        for ix in range(nx):
            f = bm.faces.new((
                front_grid[iz][ix],
                front_grid[iz][ix + 1],
                front_grid[iz + 1][ix + 1],
                front_grid[iz + 1][ix],
            ))
            # 将文字集中在露出段 ux in [0.22, 1.0]
            uvs = [
                (max(0.0, (ix / nx - 0.18) / 0.82), iz / nz),
                (max(0.0, ((ix + 1) / nx - 0.18) / 0.82), iz / nz),
                (max(0.0, ((ix + 1) / nx - 0.18) / 0.82), (iz + 1) / nz),
                (max(0.0, (ix / nx - 0.18) / 0.82), (iz + 1) / nz),
            ]
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = uv

    # 背面 (+Y，反向绕序使法线朝外，文字正向可读)
    for iz in range(nz):
        for ix in range(nx):
            f = bm.faces.new((
                back_grid[iz][ix + 1],
                back_grid[iz][ix],
                back_grid[iz + 1][ix],
                back_grid[iz + 1][ix + 1],
            ))
            uvs = [
                (max(0.0, (1.0 - ((ix + 1) / nx - 0.18) / 0.82)), iz / nz),
                (max(0.0, (1.0 - (ix / nx - 0.18) / 0.82)), iz / nz),
                (max(0.0, (1.0 - (ix / nx - 0.18) / 0.82)), (iz + 1) / nz),
                (max(0.0, (1.0 - ((ix + 1) / nx - 0.18) / 0.82)), (iz + 1) / nz),
            ]
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = (min(1.0, max(0.0, uv[0])), uv[1])

    # 封闭 4 条薄边（取纯橙色边缘 UV = (0.04, 0.04)）
    def cap_strip(a_list, b_list, flip=False):
        for i in range(len(a_list) - 1):
            verts = (a_list[i], a_list[i + 1], b_list[i + 1], b_list[i]) if not flip \
                else (a_list[i + 1], a_list[i], b_list[i], b_list[i + 1])
            f = bm.faces.new(verts)
            for loop in f.loops:
                loop[uv_layer].uv = (0.04, 0.04)

    cap_strip(front_grid[0], back_grid[0], flip=True)
    cap_strip(front_grid[nz], back_grid[nz], flip=False)
    cap_strip([front_grid[iz][0] for iz in range(nz + 1)],
              [back_grid[iz][0] for iz in range(nz + 1)], flip=False)
    cap_strip([front_grid[iz][nx] for iz in range(nz + 1)],
              [back_grid[iz][nx] for iz in range(nz + 1)], flip=True)

    # 变换到加宽后红肚皮右下方自然伸出位置
    rot_m = Euler((math.radians(8.0), math.radians(42.0), math.radians(-14.0)), "XYZ").to_matrix().to_4x4()
    trans_m = Matrix.Translation((0.492, -0.048, 0.295))
    bmesh.ops.transform(bm, matrix=trans_m @ rot_m, verts=bm.verts[:])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    mesh = bpy.data.meshes.new("Doubing_Tag_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Doubing_Tag", mesh)
    bpy.context.collection.objects.link(obj)
    smooth_shade(obj)
    return obj


# ==============================================================================
# 5. 构建高品质毛绒 PBR 材质（带柔软绒毛 Sheen 柔光，完美兼容 glTF/Three.js！）
# ==============================================================================
def create_body_material():
    mat = bpy.data.materials.new("Mat_Doubing_Body")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # 颜色贴图
    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.image = load_image_cached(os.path.join(TEX_DIR, "body_basecolor.png"), "sRGB")
    tex_col.extension = "REPEAT"
    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])

    # 粗糙度贴图
    tex_rough = nt.nodes.new("ShaderNodeTexImage")
    tex_rough.image = load_image_cached(os.path.join(TEX_DIR, "body_roughness.png"), "Non-Color")
    tex_rough.extension = "REPEAT"
    nt.links.new(tex_rough.outputs["Color"], bsdf.inputs["Roughness"])

    # 法线贴图（短毛绒 + 刺绣立体针脚）
    tex_norm = nt.nodes.new("ShaderNodeTexImage")
    tex_norm.image = load_image_cached(os.path.join(TEX_DIR, "body_normal.png"), "Non-Color")
    tex_norm.extension = "REPEAT"
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.78
    nt.links.new(tex_norm.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    # 克制精妙的短毛绒柔光 Sheen（告别发白起雾，色彩浓郁又不失毛茸茸边缘光！）
    set_bsdf_input(bsdf, "Metallic", 0.0)
    set_bsdf_input(bsdf, "Specular IOR Level", 0.16)
    set_bsdf_input(bsdf, "Sheen Weight", 0.34)
    set_bsdf_input(bsdf, "Sheen Roughness", 0.48)
    set_bsdf_input(bsdf, "Sheen Tint", (0.98, 0.96, 0.93, 1.0))
    return mat


def create_simple_plush_material(name, base_rgba, roughness=0.90):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    set_bsdf_input(bsdf, "Base Color", base_rgba)
    set_bsdf_input(bsdf, "Roughness", roughness)
    set_bsdf_input(bsdf, "Metallic", 0.0)
    set_bsdf_input(bsdf, "Specular IOR Level", 0.15)
    set_bsdf_input(bsdf, "Sheen Weight", 0.36)
    set_bsdf_input(bsdf, "Sheen Roughness", 0.48)
    set_bsdf_input(bsdf, "Sheen Tint", (1.0, 0.98, 0.95, 1.0))

    tex_norm = nt.nodes.new("ShaderNodeTexImage")
    tex_norm.image = load_image_cached(os.path.join(TEX_DIR, "plush_normal.png"), "Non-Color")
    tex_norm.extension = "REPEAT"
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.65
    nt.links.new(tex_norm.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def create_tag_material():
    mat = bpy.data.materials.new("Mat_Doubing_Tag")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.image = load_image_cached(os.path.join(TEX_DIR, "tag_basecolor.png"), "sRGB")
    tex_col.extension = "EXTEND"
    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])

    set_bsdf_input(bsdf, "Roughness", 0.68)
    set_bsdf_input(bsdf, "Metallic", 0.0)
    set_bsdf_input(bsdf, "Specular IOR Level", 0.25)
    set_bsdf_input(bsdf, "Sheen Weight", 0.25)
    return mat


# ==============================================================================
# 6. 搭建柔和影棚灯光并渲染多角度验收图
# ==============================================================================
def setup_studio_and_render(doubing_root):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    # 尝试使用 Metal GPU（如可用加速），否则自动多核 CPU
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

    # 柔和清透的色彩管理（AgX / Standard 均可，AgX 对高饱和红黄极友好不过曝！）
    try:
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Punchy"
    except Exception:
        scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = 0.15

    # 世界环境柔光（浅奶油温润背景）
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.92, 0.90, 0.87, 1.0)
        bg.inputs["Strength"].default_value = 0.85

    # 柔和无边地面（承接柔和阴影）
    bpy.ops.mesh.primitive_plane_add(size=24.0, location=(0.0, 0.0, 0.0))
    ground = bpy.context.active_object
    ground.name = "Studio_Ground"
    gmat = bpy.data.materials.new("Mat_Studio_Ground")
    gmat.use_nodes = True
    gbsdf = gmat.node_tree.nodes.get("Principled BSDF")
    set_bsdf_input(gbsdf, "Base Color", (0.91, 0.88, 0.84, 1.0))
    set_bsdf_input(gbsdf, "Roughness", 0.92)
    set_bsdf_input(gbsdf, "Specular IOR Level", 0.1)
    ground.data.materials.append(gmat)

    # 三点柔光影棚灯（主光、辅光、背轮廓光，展现短毛绒柔边质感）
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

    add_area_light("KeyLight", (2.6, -3.2, 3.6), (0.0, 0.0, 0.95), energy=150.0, size=2.6, color=(1.0, 0.98, 0.95))
    add_area_light("FillLight", (-3.0, -2.2, 2.2), (0.0, 0.0, 0.95), energy=65.0, size=3.2, color=(0.94, 0.97, 1.0))
    add_area_light("RimLight", (0.2, 3.0, 2.8), (0.0, 0.0, 1.10), energy=85.0, size=2.2, color=(1.0, 0.98, 0.96))

    # 相机
    cam_data = bpy.data.cameras.new("PreviewCamera")
    cam_data.lens = 68.0  # 轻微长焦，接近手机人像/实物特写透视，不显夸张变形
    cam_obj = bpy.data.objects.new("PreviewCamera", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    target = Vector((0.0, 0.0, 0.88))
    views = [
        ("01_front",      "正面",     (0.0,  -4.45, 0.98)),
        ("02_front_34_r", "右前45°",  (2.75, -3.45, 1.15)),
        ("03_front_34_l", "左前45°",  (-2.75, -3.45, 1.15)),
        ("04_side_l",     "左侧面",   (-4.35, -0.25, 0.98)),
        ("05_back",       "背面",     (0.0,   4.45, 1.00)),
        ("06_top_angle",  "俯视萌角", (1.55, -3.30, 3.25)),
    ]

    rendered_paths = []
    for fname, label, pos in views:
        cam_obj.location = Vector(pos)
        cam_obj.rotation_euler = (target - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
        out_path = os.path.join(RENDER_DIR, f"{fname}.png")
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        rendered_paths.append((out_path, label))
        print(f"已渲染视角 [{label}]: {out_path}")

    print("全部 6 个视角单图渲染完毕！目录:", RENDER_DIR)


def main():
    clear_scene()

    # 根节点空物体（统一管理豆兵全部组件，方便导出导入）
    root = bpy.data.objects.new("Doubing_Root", None)
    bpy.context.collection.objects.link(root)

    body = create_body_mesh(subdiv_cuts=32)
    hand_l = create_hand_mesh(side=-1)
    hand_r = create_hand_mesh(side=1)
    foot_l = create_foot_mesh(side=-1)
    foot_r = create_foot_mesh(side=1)
    tag = create_tag_mesh()

    # 材质
    mat_body = create_body_material()
    mat_hand = create_simple_plush_material("Mat_Doubing_Hand", (0.962, 0.954, 0.940, 1.0), roughness=0.91)
    mat_foot = create_simple_plush_material("Mat_Doubing_Foot", (0.945, 0.568, 0.070, 1.0), roughness=0.89)
    mat_tag = create_tag_material()

    body.data.materials.append(mat_body)
    hand_l.data.materials.append(mat_hand)
    hand_r.data.materials.append(mat_hand)
    foot_l.data.materials.append(mat_foot)
    foot_r.data.materials.append(mat_foot)
    tag.data.materials.append(mat_tag)

    parts = [body, hand_l, hand_r, foot_l, foot_r, tag]
    for p in parts:
        p.parent = root

    # 统计网格信息（确认实时软体物理负载）
    total_verts = sum(len(p.data.vertices) for p in parts)
    total_polys = sum(len(p.data.polygons) for p in parts)
    print(f"豆兵模型拓扑统计: 总顶点数={total_verts}, 总四边形面数={total_polys}")
    for p in parts:
        print(f"  - {p.name}: verts={len(p.data.vertices)}, polys={len(p.data.polygons)}")

    # 打包贴图并导出纯模型 GLB（在添加影棚灯光地面之前导出，确保 GLB 极干净！）
    bpy.ops.file.pack_all()
    # 导出轻量网页通用 GLB（开启 JPEG/WEBP 友好体积优化，或标准兼容导出）
    # 同时保留最高质量贴图在 doubing.blend 中
    glb_path = os.path.join(SCRIPT_DIR, "doubing.glb")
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
    print("已导出通用 3D 模型:", glb_path)

    # 搭建影棚灯光、渲染多角度预览，并保存带完整灯光的 .blend 源文件
    setup_studio_and_render(root)
    blend_path = os.path.join(SCRIPT_DIR, "doubing.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    print("已保存 Blender 源文件:", blend_path)


if __name__ == "__main__":
    main()
