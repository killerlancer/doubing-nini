#!/usr/bin/env python3
"""
生成龙石 (Song Yongdori / 송용돌이 - RIIZE 宋银硕官方卡通形象)
全套 2048x2048 高清 PBR 贴图。
严格对齐 profile.py 唯一几何真值与 UV-3D 坐标映射。
"""

import os
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from profile import Z_MIN, Z_MAX, BODY_H, body_profile_from_s

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "textures")
os.makedirs(OUT_DIR, exist_ok=True)


def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0 + 1e-8), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def make_tileable_noise(size, scale, seed=42):
    rng = np.random.default_rng(seed)
    grid = rng.random((scale, scale), dtype=np.float32)
    tiled = np.tile(grid, (3, 3))
    img = Image.fromarray((tiled * 255).astype(np.uint8))
    up = img.resize((size * 3, size * 3), resample=Image.Resampling.BICUBIC)
    arr = np.asarray(up, dtype=np.float32) / 255.0
    return arr[size:size * 2, size:size * 2]


def make_plush_fbm(size, seed=101):
    """生成真实短毛绒纤维质感（宏观顺毛明暗 + 中频毛簇 + 高频细绒）。"""
    n1 = make_tileable_noise(size, 18, seed + 1)
    n2 = make_tileable_noise(size, 56, seed + 2)
    n3 = make_tileable_noise(size, 180, seed + 3)
    n4 = make_tileable_noise(size, 420, seed + 4)

    rng = np.random.default_rng(seed + 5)
    fine = rng.normal(0.0, 1.0, (size, size)).astype(np.float32)
    fine_img = Image.fromarray(np.clip((fine * 0.24 + 0.5) * 255, 0, 255).astype(np.uint8))
    fine_blur = fine_img.filter(ImageFilter.GaussianBlur(radius=0.65))
    fine_arr = (np.asarray(fine_blur, dtype=np.float32) / 255.0 - 0.5) * 2.0

    macro = (n1 - 0.5) * 0.48 + (n2 - 0.5) * 0.36
    micro = (n3 - 0.5) * 0.52 + (n4 - 0.5) * 0.68 + fine_arr * 0.38
    return macro, micro


def height_to_normal(height, strength=4.0):
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -dx
    ny = dy
    nz = np.ones_like(height)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-8
    rgb = np.stack([nx / norm * 0.5 + 0.5, ny / norm * 0.5 + 0.5, nz / norm * 0.5 + 0.5], axis=-1)
    return np.clip(rgb * 255.0, 0, 255).astype(np.uint8)


def surface_point_from_front_xz(cx, cz):
    """给定正面投影点 (cx, cz)，返回其在 3D 表面上的位置及局部正交切架 (P0, Tx, Tz, N)。"""
    s0 = float(np.clip((cz - Z_MIN) / BODY_H, 0.002, 0.998))
    rx0, ry0 = body_profile_from_s(s0)
    rx0, ry0 = float(rx0), float(ry0)

    sin_t = float(np.clip(cx / (rx0 + 1e-8), -0.985, 0.985))
    cos_t = math.sqrt(max(1.0 - sin_t * sin_t, 1e-6))
    p0 = np.array([rx0 * sin_t, -ry0 * cos_t, cz], dtype=np.float32)

    # 沿 +theta（画面向右）切向量
    tx = np.array([rx0 * cos_t, ry0 * sin_t, 0.0], dtype=np.float32)
    tx /= (np.linalg.norm(tx) + 1e-8)

    # 沿 +s（表面向上）切向量
    eps = 1e-4
    rx_p, ry_p = body_profile_from_s(min(s0 + eps, 0.9995))
    rx_m, ry_m = body_profile_from_s(max(s0 - eps, 0.0005))
    ds = min(s0 + eps, 0.9995) - max(s0 - eps, 0.0005)
    drx = (float(rx_p) - float(rx_m)) / ds
    dry = (float(ry_p) - float(ry_m)) / ds
    tz = np.array([drx * sin_t, -dry * cos_t, BODY_H], dtype=np.float32)
    # 施密特正交化确保与 tx 严格垂直
    tz = tz - np.dot(tz, tx) * tx
    tz /= (np.linalg.norm(tz) + 1e-8)

    # 朝向外部（正面 -Y 方向）的单位法线
    n = np.cross(tx, tz)
    n /= (np.linalg.norm(n) + 1e-8)
    return p0, tx, tz, n


def project_to_tangent(X3, Y3, Z3, cx, cz):
    """将全图 3D 坐标投影到正面点 (cx, cz) 的表面局部切平面，返回 (lx, lz, local_mask)。"""
    p0, tx, tz, n = surface_point_from_front_xz(cx, cz)
    dx = X3 - p0[0]
    dy = Y3 - p0[1]
    dz = Z3 - p0[2]
    lx = dx * tx[0] + dy * tx[1] + dz * tx[2]
    lz = dx * tz[0] + dy * tz[1] + dz * tz[2]
    ln = dx * n[0] + dy * n[1] + dz * n[2]
    # 避免投射到球体背面（ln 为切平面法向距离，附近表面点 ln 略负但绝不小于 -0.35）
    local_mask = ((Y3 < -0.02) & (ln > -0.32)).astype(np.float32)
    return lx, lz, local_mask


def sample_cubic_bezier(p0, p1, p2, p3, n_samples=48):
    t = np.linspace(0.0, 1.0, n_samples, dtype=np.float32)
    omt = 1.0 - t
    pts = (
        (omt ** 3)[:, None] * np.array(p0, dtype=np.float32)[None, :]
        + 3.0 * (omt ** 2 * t)[:, None] * np.array(p1, dtype=np.float32)[None, :]
        + 3.0 * (omt * t ** 2)[:, None] * np.array(p2, dtype=np.float32)[None, :]
        + (t ** 3)[:, None] * np.array(p3, dtype=np.float32)[None, :]
    )
    return pts, t


def polyline_sdf(lx, lz, pts, radii=None):
    """
    计算 2D 网格 (lx, lz) 到多段线的精确最小距离（及对应参数 s_param）。
    若提供 radii（与 pts 等长），返回带变粗细的有符号距离 d - r(t)。
    """
    best_d = np.full_like(lx, 1e9, dtype=np.float32)
    best_t = np.zeros_like(lx, dtype=np.float32)
    best_signed = np.full_like(lx, 1e9, dtype=np.float32)

    n_seg = len(pts) - 1
    for i in range(n_seg):
        ax, az = float(pts[i, 0]), float(pts[i, 1])
        bx, bz = float(pts[i + 1, 0]), float(pts[i + 1, 1])
        vx, vz = bx - ax, bz - az
        seg_len2 = vx * vx + vz * vz + 1e-12
        proj = np.clip(((lx - ax) * vx + (lz - az) * vz) / seg_len2, 0.0, 1.0)
        qx = ax + proj * vx
        qz = az + proj * vz
        d = np.sqrt((lx - qx) ** 2 + (lz - qz) ** 2)
        t_global = (i + proj) / n_seg

        if radii is not None:
            r_seg = float(radii[i]) * (1.0 - proj) + float(radii[i + 1]) * proj
            sd = d - r_seg
            better = sd < best_signed
            best_signed = np.where(better, sd, best_signed)
            best_d = np.where(better, d, best_d)
            best_t = np.where(better, t_global, best_t)
        else:
            better = d < best_d
            best_d = np.where(better, d, best_d)
            best_t = np.where(better, t_global, best_t)

    if radii is not None:
        return best_signed, best_d, best_t
    return best_d, best_t


def surface_point_from_theta_s(theta_val, s_val):
    rx, ry = body_profile_from_s(s_val)
    rx, ry = float(rx), float(ry)
    return (
        rx * math.sin(theta_val),
        -ry * math.cos(theta_val),
        Z_MIN + s_val * BODY_H,
    )


def generate_body_textures(size=2048):
    print(f"正在生成 {size}x{size} 龙石（송용돌이）主体 PBR 贴图...")
    u = (np.arange(size, dtype=np.float32) + 0.5) / size
    v = 1.0 - (np.arange(size, dtype=np.float32) + 0.5) / size
    U, V = np.meshgrid(u, v)

    theta = (U - 0.5) * (2.0 * math.pi)
    Rx, Ry = body_profile_from_s(V)
    X3 = Rx * np.sin(theta)
    Y3 = -Ry * np.cos(theta)
    Z3 = Z_MIN + V * BODY_H

    macro_plush, micro_plush = make_plush_fbm(size, seed=137)
    # 极点附近（头顶 V->1 / 底心 V->0）柔和淡出 UV 空间纹理起伏，彻底消除极点辐射纹
    pole_fade = smoothstep(0.0, 0.045, V) * smoothstep(0.0, 0.045, 1.0 - V)
    macro_plush = macro_plush * (0.25 + 0.75 * pole_fade)
    micro_plush = micro_plush * (0.20 + 0.80 * pole_fade)

    # ==========================================================================
    # 1. 主体浅石灰色 + 底部双色深灰阴影分区 + 柔和拼接缝线
    # ==========================================================================
    # 参考实拍底面图 (_2) 与侧/背面图 (_3, _4)：拼接缝从两只小黄脚连线处横穿包覆底面后半段，
    # 纯背面平视时仅在最底缘露出很矮（Z3 上界 ~0.295）、中间微拱向两侧圆弧收敛的温柔底边，
    # 彻底避免硬横直线；正面平视（Y3 < -0.18）100% 为干净浅石灰色！
    z_seam = 0.160 + 0.142 * np.tanh((Y3 + 0.01) * 4.0) - 0.085 * (X3 ** 2)
    seam_jitter = micro_plush * 0.0032 + macro_plush * 0.0022
    # 越小于 0 越深入深灰区（收紧过渡带宽，还原真实毛绒拼接车缝边！）
    d_seam = (Z3 - z_seam) + seam_jitter
    is_dark = 1.0 - smoothstep(-0.0038, 0.0038, d_seam)

    # 浅石灰色 #CCD4D8 / (0.800, 0.831, 0.847)
    col_light = np.array([0.800, 0.831, 0.847], dtype=np.float32)
    # 底部中深石灰色 #8E979C / (0.558, 0.592, 0.612)
    col_dark = np.array([0.558, 0.592, 0.612], dtype=np.float32)

    light_var = 1.0 + macro_plush * 0.044 + micro_plush * 0.024
    dark_var = 1.0 + macro_plush * 0.072 + micro_plush * 0.032

    c_light = np.clip(col_light[None, None, :] * light_var[:, :, None], 0.0, 1.0)
    c_dark = np.clip(col_dark[None, None, :] * dark_var[:, :, None], 0.0, 1.0)

    base = c_light * (1.0 - is_dark[:, :, None]) + c_dark * is_dark[:, :, None]

    # 底部双色交界处柔和车缝压痕与微弱针缝阴影
    seam_groove = np.exp(-((d_seam) / 0.0068) ** 2)
    base *= (1.0 - 0.048 * seam_groove)[:, :, None]

    height = 0.50 + micro_plush * 0.050 + macro_plush * 0.020 - 0.034 * seam_groove
    roughness = np.full((size, size), 0.915, dtype=np.float32) + micro_plush * 0.032
    roughness = roughness * (1.0 - is_dark) + (0.870 + macro_plush * 0.040 + micro_plush * 0.025) * is_dark

    # ==========================================================================
    # 2. 淡雅天然小石头斑点（25 颗，3D 球面零畸变分布，极柔和不发黑）
    # ==========================================================================
    # 前半部分以正面 (cx, cz) 指定，后半部分以 (theta, s) 指定侧面与背面
    front_spots = [
        # 额头上方与眉间周围（自然零落，严格避开眼睛和挑眉）
        (-0.245, 1.245, 0.0155, 0.125),
        (-0.075, 1.165, 0.0130, 0.115),
        ( 0.165, 1.265, 0.0160, 0.130),
        ( 0.340, 1.145, 0.0135, 0.115),
        (-0.425, 1.075, 0.0145, 0.120),
        ( 0.455, 1.025, 0.0125, 0.110),
        (-0.030, 1.355, 0.0150, 0.120),
        # 脸颊下方与下腹部（严格避开嘴巴、舌头和腮红）
        (-0.345, 0.495, 0.0155, 0.125),
        (-0.155, 0.545, 0.0135, 0.115),
        ( 0.195, 0.535, 0.0140, 0.120),
        ( 0.395, 0.470, 0.0160, 0.130),
        (-0.215, 0.305, 0.0145, 0.120),
        ( 0.085, 0.335, 0.0130, 0.115),
        (-0.045, 0.195, 0.0150, 0.120),
    ]
    back_side_spots = [
        # 左右侧面与头顶
        (-1.35, 0.69, 0.0165, 0.125),
        (-1.75, 0.46, 0.0155, 0.120),
        ( 1.38, 0.66, 0.0145, 0.120),
        ( 1.82, 0.44, 0.0170, 0.130),
        ( 2.40, 0.88, 0.0160, 0.120),
        # 背面浅灰区
        (-2.52, 0.72, 0.0175, 0.130),
        ( 2.68, 0.66, 0.0155, 0.120),
        (-2.88, 0.52, 0.0145, 0.115),
        ( 2.35, 0.49, 0.0160, 0.125),
        (-2.64, 0.39, 0.0135, 0.115),
        ( 3.04, 0.42, 0.0150, 0.120),
    ]

    spot_pts = []
    for cx, cz, sr, strength in front_spots:
        p0, _, _, _ = surface_point_from_front_xz(cx, cz)
        spot_pts.append((float(p0[0]), float(p0[1]), float(p0[2]), sr, strength))
    for th, sv, sr, strength in back_side_spots:
        px, py, pz = surface_point_from_theta_s(th, sv)
        spot_pts.append((px, py, pz, sr, strength))

    spot_accum = np.zeros((size, size), dtype=np.float32)
    for px, py, pz, sr, strength in spot_pts:
        d3 = np.sqrt((X3 - px) ** 2 + (Y3 - py) ** 2 + (Z3 - pz) ** 2)
        # 柔和羽化雾面边缘，叠轻微绒面纹理扰动
        d_eff = d3 + micro_plush * 0.0020
        m_spot = 1.0 - smoothstep(sr * 0.42, sr * 1.18, d_eff)
        spot_accum = np.maximum(spot_accum, m_spot * strength)

    # 斑点主要印在浅灰毛绒体表，深灰底部大幅弱化以贴合实拍
    spot_mask = spot_accum * (1.0 - is_dark * 0.80)
    # 简洁直观：将底色柔和压深 10~15%，带极轻微冷石色调（绝不发黑）
    base = np.clip(
        base * (1.0 - spot_mask[:, :, None] * np.array([1.08, 1.02, 0.96], dtype=np.float32)[None, None, :]),
        0.0, 1.0,
    )

    # 预生成通用高频刺绣针脚纹路
    stitch_v = np.sin(X3 * 980.0 + micro_plush * 1.0) * 0.5 + 0.5
    stitch_h = np.sin(Z3 * 980.0 + micro_plush * 1.0) * 0.5 + 0.5

    # ==========================================================================
    # 3. 灵魂大星星眼（深巧克力眼仁 + 焦糖棕放射锁边 + 眼顶外翘小勾眉 + 闪亮白星高光）
    # ==========================================================================
    eye_cx = 0.218
    eye_cz = 0.890
    rx_in = 0.124
    rz_in = 0.128
    border_w = 0.0185
    rx_out = rx_in + border_w
    rz_out = rz_in + border_w

    col_iris = np.array([0.180, 0.098, 0.063], dtype=np.float32)   # 浓郁深巧克力棕 #2E1910
    col_rim = np.array([0.353, 0.200, 0.125], dtype=np.float32)    # 暖焦糖深棕锁边 #5A3320
    col_brow = np.array([0.320, 0.178, 0.108], dtype=np.float32)   # 眼顶外翘小勾眉焦糖深棕 #522D1B
    col_hl = np.array([0.990, 0.982, 0.974], dtype=np.float32)     # 清澈米白色刺绣高光

    # 预先采样眼顶俏皮外翘小勾眉贝塞尔曲线（在镜像局部坐标 ex > 0 为外侧）
    # 对照实拍 _1 与大特写：从眼顶正中紧贴眼眶起笔，秀气圆润地向外上方微微平翘出一小截俏皮短勾！
    brow_pts, brow_t = sample_cubic_bezier(
        (-0.016, 0.145),
        ( 0.036, 0.156),
        ( 0.082, 0.158),
        ( 0.114, 0.150),
        n_samples=36,
    )
    # 起点顺滑融入眼眶、中段饱满秀气、外端圆钝微微收细
    brow_radii = 0.0080 + 0.0038 * np.sin(brow_t * math.pi)

    for side in (-1.0, 1.0):
        lx, lz, lmask = project_to_tangent(X3, Y3, Z3, side * eye_cx, eye_cz)
        # 局部裁剪加速：只计算眼睛周围区域
        roi = (lmask > 0.5) & (np.abs(lx) < 0.24) & (np.abs(lz) < 0.24)
        ys, xs = np.where(roi)
        if len(ys) == 0:
            continue

        lx_r = lx[ys, xs]
        lz_r = lz[ys, xs]
        ex = side * lx_r   # ex > 0 恒为外眼角侧，ex < 0 恒为内眼角侧
        ez = lz_r
        mic_r = micro_plush[ys, xs]

        # 眼仁与焦糖棕锁边外框
        d_in = np.sqrt((ex / rx_in) ** 2 + (ez / rz_in) ** 2)
        d_out = np.sqrt((ex / rx_out) ** 2 + (ez / rz_out) ** 2)

        m_out = 1.0 - smoothstep(1.0 - 0.024, 1.0 + 0.024, d_out)
        m_in = 1.0 - smoothstep(1.0 - 0.026, 1.0 + 0.026, d_in)
        m_rim = np.clip(m_out - m_in, 0.0, 1.0)

        # 眼仁细腻横向略斜刺绣针脚 + 锁边放射状针脚
        ang = np.arctan2(ez, ex)
        st_iris = np.sin(ez * 760.0 + ex * 95.0 + mic_r * 0.85) * 0.5 + 0.5
        st_rad = np.sin(ang * 82.0 + mic_r * 0.95) * 0.5 + 0.5

        # 眼仁外圈极细微深邃过渡（增加宝石大眼深邃度）
        iris_edge_shade = 1.0 - 0.16 * smoothstep(0.75, 1.02, d_in)
        c_ir = col_iris[None, :] * (0.93 + 0.11 * st_iris)[:, None] * iris_edge_shade[:, None]
        c_rm = col_rim[None, :] * (0.91 + 0.15 * st_rad)[:, None]

        # 眼顶俏皮外翘小勾眉
        sd_brow, d_brow, t_brow = polyline_sdf(ex, ez, brow_pts, radii=brow_radii)
        m_brow = 1.0 - smoothstep(-0.0022, 0.0022, sd_brow)
        st_brow = np.sin(t_brow * 75.0 + mic_r * 0.8) * 0.5 + 0.5
        c_br = col_brow[None, :] * (0.92 + 0.13 * st_brow)[:, None]

        # 先画小勾眉（与眼眶外缘自然融接），再画眼眶锁边与眼仁（使锁边圆环无比饱满精致）
        base_r = base[ys, xs].copy()
        h_r = height[ys, xs].copy()
        rg_r = roughness[ys, xs].copy()

        base_r = base_r * (1.0 - m_brow[:, None]) + c_br * m_brow[:, None]
        h_r += m_brow * (0.072 + 0.015 * st_brow)
        rg_r = rg_r * (1.0 - m_brow) + (0.54 + 0.05 * st_brow) * m_brow

        # 叠加锁边外框与深巧克力眼仁
        base_r = base_r * (1.0 - m_out[:, None]) + c_rm * m_out[:, None]
        base_r = base_r * (1.0 - m_in[:, None]) + c_ir * m_in[:, None]

        # 锁边外圈明显凸起，眼仁微凸带精致针脚
        h_r += m_out * (0.060 + 0.015 * st_iris) + m_rim * (0.036 + 0.014 * st_rad)
        rg_r = rg_r * (1.0 - m_out) + (0.55 + 0.06 * st_iris) * m_out
        rg_r = rg_r * (1.0 - m_rim) + (0.50 + 0.06 * st_rad) * m_rim

        # 闪亮亮白色星星高光（4 颗错落主次星光，严格约束在眼仁内，洁白清澈不糊团！）
        # 1. 中上方偏内侧主大亮斑（圆润微斜，聚神灵动）
        hx1, hz1 = ex - (-0.013), ez - 0.048
        ca1, sa1 = math.cos(-0.26), math.sin(-0.26)
        u1 = hx1 * ca1 - hz1 * sa1
        v1 = hx1 * sa1 + hz1 * ca1
        d_hl1 = np.sqrt((u1 / 0.0250) ** 2 + (v1 / 0.0215) ** 2)
        m_hl1 = 1.0 - smoothstep(0.85, 1.08, d_hl1)

        # 2. 偏外下方中等副亮斑
        d_hl2 = np.sqrt(((ex - 0.047) / 0.0150) ** 2 + ((ez - (-0.026)) / 0.0145) ** 2)
        m_hl2 = 1.0 - smoothstep(0.84, 1.10, d_hl2)

        # 3. 偏内下方小巧副星点
        d_hl3 = np.sqrt(((ex - (-0.036)) / 0.0118) ** 2 + ((ez - (-0.047)) / 0.0115) ** 2)
        m_hl3 = 1.0 - smoothstep(0.82, 1.12, d_hl3)

        # 4. 外侧中上迷你小星点
        d_hl4 = np.sqrt(((ex - 0.056) / 0.0095) ** 2 + ((ez - 0.022) / 0.0092) ** 2)
        m_hl4 = 1.0 - smoothstep(0.80, 1.12, d_hl4)

        m_hl = np.clip(np.maximum.reduce([m_hl1, m_hl2, m_hl3, m_hl4]), 0.0, 1.0) * m_in
        c_hl = col_hl[None, :] * (0.985 + 0.015 * st_iris)[:, None]

        base_r = base_r * (1.0 - m_hl[:, None]) + c_hl * m_hl[:, None]
        h_r += m_hl * 0.028
        rg_r = rg_r * (1.0 - m_hl) + 0.44 * m_hl

        base[ys, xs] = base_r
        height[ys, xs] = h_r
        roughness[ys, xs] = rg_r

    # ==========================================================================
    # 4. 歪嘴吐小粉舌头（紧贴双眼正下方，画面左侧 X3 < 0 嘴角向左下方斜吐出！）
    # ==========================================================================
    mouth_cz = 0.708
    mlx, mlz, mlmask = project_to_tangent(X3, Y3, Z3, 0.0, mouth_cz)
    m_roi = (mlmask > 0.5) & (np.abs(mlx) < 0.22) & (np.abs(mlz) < 0.16)
    mys, mxs = np.where(m_roi)

    if len(mys) > 0:
        mx = mlx[mys, mxs]
        mz = mlz[mys, mxs]
        mic_m = micro_plush[mys, mxs]
        st_mv = stitch_v[mys, mxs]

        col_mouth_line = np.array([0.200, 0.106, 0.067], dtype=np.float32)  # 浓郁深棕绣线 #331B11
        col_tongue = np.array([0.941, 0.722, 0.776], dtype=np.float32)      # 柔嫩樱花粉 #F0B8C6
        col_tongue_hi = np.array([0.990, 0.918, 0.940], dtype=np.float32)   # 舌心浅奶白粉亮斑

        # --- (a) 甜美微歪小笑弧（左端圆润上勾，谷底饱满，右端舒展上扬） ---
        smile_pts, smile_t = sample_cubic_bezier(
            (-0.056,  0.048),
            (-0.048, -0.014),
            ( 0.036, -0.022),
            ( 0.114,  0.038),
            n_samples=44,
        )
        # 线半宽约 0.0124，饱满圆润
        smile_radii = 0.0114 + 0.0018 * np.sin(smile_t * math.pi)
        sd_smile, d_smile, t_smile = polyline_sdf(mx, mz, smile_pts, radii=smile_radii)
        m_smile = 1.0 - smoothstep(-0.0022, 0.0022, sd_smile)

        # --- (b) 画面左侧 (mx < 0) 斜向左下方探出的圆钝小粉舌头（严格位于微笑线外下方，绝不穿透到线上方！） ---
        # 舌根锚定在微笑左侧弯段 (-0.036, +0.004)，沿左下方 43° 方向探出
        t_ang = math.radians(43.0)
        dir_x, dir_z = -math.cos(t_ang), -math.sin(t_ang)   # 指向左下方
        perp_x, perp_z = -dir_z, dir_x                      # 垂直于舌轴

        tx0, tz0 = -0.035, 0.005
        dx_t = mx - tx0
        dz_t = mz - tz0
        u_t = dx_t * dir_x + dz_t * dir_z    # 沿舌头伸出方向（>= 0 为伸出侧，< 0 为微笑线上方口腔内侧）
        v_t = dx_t * perp_x + dz_t * perp_z  # 横跨舌头宽度方向

        # 使用单侧半胶囊 + 严格半平面裁剪 (u_t >= -0.004)，彻底杜绝粉红透出到微笑线上方！
        # V4 精调：小舌头微微加胖加圆约 8%，更敦实软萌
        u_clamped = np.clip(u_t, 0.0, 0.034)
        dist_axis = np.sqrt((u_t - u_clamped) ** 2 + (v_t * 0.94) ** 2)
        b_in = 0.0320
        outline_w = 0.0132
        b_out = b_in + outline_w

        # 严格单侧裁剪：在 u_t < -0.002 的微笑线上方区域完全裁净（零穿帮！）
        root_clip_in = smoothstep(-0.004, 0.003, u_t)
        root_clip_out = smoothstep(-0.008, 0.000, u_t)

        m_tg_out = (1.0 - smoothstep(b_out - 0.0024, b_out + 0.0024, dist_axis)) * root_clip_out
        m_tg_in = (1.0 - smoothstep(b_in - 0.0024, b_in + 0.0024, dist_axis)) * root_clip_in

        # 舌头内部中心柔和奶白粉亮斑（让小舌头水嫩软萌）
        d_tghi = np.sqrt(((u_t - 0.033) / 0.0235) ** 2 + (v_t / 0.0190) ** 2)
        m_tghi = (1.0 - smoothstep(0.40, 1.15, d_tghi)) * m_tg_in

        # 舌根正中极短一小笔温柔小舌纹（还原实拍特写！）
        u_seg = np.clip(u_t, 0.002, 0.028)
        d_tg_groove = np.sqrt((u_t - u_seg) ** 2 + v_t ** 2)
        m_tg_groove = (1.0 - smoothstep(0.0040, 0.0068, d_tg_groove)) * m_tg_in

        st_ml = np.sin(t_smile * 90.0 + mic_m * 0.8) * 0.5 + 0.5
        c_ml_smile = col_mouth_line[None, :] * (0.93 + 0.11 * st_ml)[:, None]
        c_ml_tg = col_mouth_line[None, :] * (0.93 + 0.11 * st_mv)[:, None]
        c_tg = (col_tongue[None, :] * (1.0 - 0.52 * m_tghi[:, None])
                + col_tongue_hi[None, :] * (0.52 * m_tghi[:, None])) * (0.97 + 0.05 * st_mv)[:, None]
        col_groove = np.array([0.36, 0.19, 0.16], dtype=np.float32)

        base_m = base[mys, mxs].copy()
        h_m = height[mys, mxs].copy()
        rg_m = roughness[mys, mxs].copy()

        # 层叠顺序：1) 舌头深棕外描边 -> 2) 樱花粉舌肉+亮斑+小舌纹 -> 3) 微笑主深棕弧线严密封口
        base_m = base_m * (1.0 - m_tg_out[:, None]) + c_ml_tg * m_tg_out[:, None]
        base_m = base_m * (1.0 - m_tg_in[:, None]) + c_tg * m_tg_in[:, None]
        base_m = base_m * (1.0 - m_tg_groove[:, None] * 0.78) + col_groove[None, :] * (m_tg_groove[:, None] * 0.78)
        base_m = base_m * (1.0 - m_smile[:, None]) + c_ml_smile * m_smile[:, None]

        m_mouth_any = np.maximum(m_tg_out, m_smile)
        tg_dome = np.clip(1.0 - dist_axis / (b_in + 1e-6), 0.0, 1.0) * m_tg_in
        h_m += m_tg_out * 0.068 + tg_dome * 0.025 - m_tg_groove * 0.018 + m_smile * (0.074 + 0.014 * st_ml)
        rg_m = rg_m * (1.0 - m_mouth_any) + (0.54 + 0.05 * st_mv) * m_mouth_any
        rg_m = rg_m * (1.0 - m_tg_in) + 0.50 * m_tg_in

        base[mys, mxs] = base_m
        height[mys, mxs] = h_m
        roughness[mys, mxs] = rg_m

    # ==========================================================================
    # 5. 超大淡粉红椭圆腮红（双眼外侧斜下方，带细腻亮丝刺绣感与浮雕）
    # ==========================================================================
    cheek_cx = 0.448
    cheek_cz = 0.708
    # 在约 37° 侧曲面的切平面上画 (0.128, 0.122)，正面投影呈现约 (0.103, 0.121) 饱满略竖椭圆！
    cheek_rx_surf = 0.128
    cheek_rz_surf = 0.122
    col_cheek = np.array([0.878, 0.655, 0.737], dtype=np.float32)       # 温柔樱花粉 #E0A7BC
    col_cheek_silk = np.array([0.925, 0.735, 0.805], dtype=np.float32)  # 细腻亮丝高光粉

    for side in (-1.0, 1.0):
        clx, clz, clmask = project_to_tangent(X3, Y3, Z3, side * cheek_cx, cheek_cz)
        c_roi = (clmask > 0.5) & (np.abs(clx) < 0.20) & (np.abs(clz) < 0.20)
        cys, cxs = np.where(c_roi)
        if len(cys) == 0:
            continue

        cx_r = clx[cys, cxs]
        cz_r = clz[cys, cxs]
        mic_c = micro_plush[cys, cxs]

        # 轻微向内斜 5° 更贴合肥肥圆脸弧度
        ang_c = side * 0.08
        ca_c, sa_c = math.cos(ang_c), math.sin(ang_c)
        uc = cx_r * ca_c + cz_r * sa_c
        vc = -cx_r * sa_c + cz_r * ca_c

        d_ck = np.sqrt((uc / cheek_rx_surf) ** 2 + (vc / cheek_rz_surf) ** 2)
        # 边缘极微弱绒毛扰动，柔和圆润
        d_ck_j = d_ck + mic_c * 0.012
        m_ck = 1.0 - smoothstep(0.955, 1.035, d_ck_j)

        # 密排细竖针亮丝刺绣质感（参考大特写实拍图！）
        st_ck = np.sin(uc * 760.0 + mic_c * 0.75) * 0.5 + 0.5
        # 中心轻微丝绒反光渐变（柔和克制，贴合实拍温润烟花粉 #E0A7BC）
        silk_glow = np.clip(1.0 - d_ck * 0.75, 0.0, 1.0) * (0.35 + 0.65 * st_ck)
        c_ck = col_cheek[None, :] * (1.0 - 0.22 * silk_glow[:, None]) \
               + col_cheek_silk[None, :] * (0.22 * silk_glow[:, None])
        # 外缘极细一圈微暗锁边感
        rim_ck = smoothstep(0.84, 1.0, d_ck) * m_ck
        c_ck *= (1.0 - 0.055 * rim_ck)[:, None]

        base[cys, cxs] = base[cys, cxs] * (1.0 - m_ck[:, None]) + c_ck * m_ck[:, None]
        height[cys, cxs] += m_ck * (0.046 + 0.014 * st_ck)
        roughness[cys, cxs] = roughness[cys, cxs] * (1.0 - m_ck) + (0.58 + 0.06 * st_ck) * m_ck

    # ==========================================================================
    # 6. 保存全套主体贴图
    # ==========================================================================
    base_u8 = np.clip(base * 255.0, 0, 255).astype(np.uint8)
    Image.fromarray(base_u8).save(os.path.join(OUT_DIR, "body_basecolor.png"))

    normal_u8 = height_to_normal(height, strength=8.0)
    Image.fromarray(normal_u8).save(os.path.join(OUT_DIR, "body_normal.png"))

    rough_u8 = np.clip(roughness * 255.0, 0, 255).astype(np.uint8)
    Image.fromarray(rough_u8).save(os.path.join(OUT_DIR, "body_roughness.png"))
    print("龙石主体 PBR 贴图生成完毕！")


def generate_plush_normal(size=512):
    _, micro = make_plush_fbm(size, seed=219)
    h = 0.5 + micro * 0.052
    n = height_to_normal(h, strength=6.8)
    Image.fromarray(n).save(os.path.join(OUT_DIR, "plush_normal.png"))
    print("通用毛绒法线贴图 plush_normal.png 生成完毕！")


def generate_tag_texture(size=512):
    """生成浅中灰斜纹织带底色 #9EA6AB + 居中清晰白色韩文「송용돌이」布标贴图。"""
    # 底色 #9EA6AB = (158, 166, 171)
    base_col = np.array([158.0, 166.0, 171.0], dtype=np.float32)
    yy, xx = np.meshgrid(np.arange(size, dtype=np.float32), np.arange(size, dtype=np.float32), indexing="ij")

    # 细腻斜纹织带质感（45° 斜纹 + 细微经纬织线 + 极柔微噪）
    twill = np.sin((xx + yy) * 0.85) * 3.2 + np.sin((xx - yy) * 1.45) * 1.1
    weft = np.sin(yy * 1.15) * 1.4 + np.sin(xx * 0.95) * 0.9
    rng = np.random.default_rng(512)
    grain = rng.normal(0.0, 0.8, (size, size)).astype(np.float32)

    arr = np.clip(base_col[None, None, :] + (twill + weft + grain)[:, :, None], 0, 255).astype(np.uint8)
    img = Image.fromarray(arr)
    draw = ImageDraw.Draw(img)

    font_path = "/System/Library/Fonts/AppleSDGothicNeo.ttc"
    text = "송용돌이"

    # 自适应字号，保证四字清晰居中饱满、总宽约占画布 74%（留足四周边距绝不裁切）
    target_w = int(size * 0.74)
    font = None
    if os.path.exists(font_path):
        for fs in range(136, 56, -2):
            try:
                cand = ImageFont.truetype(font_path, size=fs, index=6)  # Bold
            except Exception:
                cand = ImageFont.truetype(font_path, size=fs, index=0)
            bbox = draw.textbbox((0, 0), text, font=cand)
            tw = bbox[2] - bbox[0]
            if tw <= target_w:
                font = cand
                break
    if font is None:
        font = ImageFont.load_default()

    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = (size - tw) // 2 - bbox[0]
    ty = (size - th) // 2 - bbox[1]

    # 极其轻微的柔印融合感，居中绘制清爽纯白色韩文
    draw.text((tx, ty), text, fill=(250, 252, 253), font=font)

    img.save(os.path.join(OUT_DIR, "tag_basecolor.png"))
    print(f"浅灰「{text}」布标贴图 tag_basecolor.png 生成完毕！(文字尺寸 {tw}x{th})")


if __name__ == "__main__":
    generate_body_textures(2048)
    generate_plush_normal(512)
    generate_tag_texture(512)
    print("全部龙石贴图输出完成:", OUT_DIR)
