#!/usr/bin/env python3
"""
生成豆兵 (Ttolbyeong) 3D 模型的全套高清 PBR 贴图（V3 肥肥敦实 + 浓郁毛绒 + 灵魂眼神精修版）。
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
    n1 = make_tileable_noise(size, 20, seed + 1)
    n2 = make_tileable_noise(size, 64, seed + 2)
    n3 = make_tileable_noise(size, 190, seed + 3)
    n4 = make_tileable_noise(size, 440, seed + 4)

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


def generate_body_textures(size=2048):
    print(f"正在生成 {size}x{size} 豆兵主体 PBR 贴图（V3 灵魂精修版）...")
    u = (np.arange(size, dtype=np.float32) + 0.5) / size
    v = 1.0 - (np.arange(size, dtype=np.float32) + 0.5) / size
    U, V = np.meshgrid(u, v)

    theta = (U - 0.5) * (2.0 * math.pi)
    Rx, Ry = body_profile_from_s(V)
    X3 = Rx * np.sin(theta)
    Y3 = -Ry * np.cos(theta)
    Z3 = Z_MIN + V * BODY_H
    front_mask = (Y3 < -0.05).astype(np.float32)

    macro_plush, micro_plush = make_plush_fbm(size, seed=77)

    # ==========================================================================
    # 1. 三段浓郁毛绒基础色块（调整饱和度与深浅以还原自然光实拍质感）
    # ==========================================================================
    # 帽檐：s = 0.630，正面略微极轻柔向下弧
    hat_line_s = 0.632 - 0.005 * np.clip(np.cos(theta), 0.0, 1.0) ** 2
    # 红白肚皮线：s ≈ 0.340，正面极其温柔的微 U 弧线
    belly_line_s = 0.342 - 0.011 * (np.cos(theta) ** 2) * (Y3 < 0).astype(np.float32) \
                   + 0.008 * (np.sin(theta) ** 2)

    edge_jitter = micro_plush * 0.0018
    is_hat = smoothstep(hat_line_s - 0.0032, hat_line_s + 0.0032, V + edge_jitter)
    is_belly = 1.0 - smoothstep(belly_line_s - 0.0032, belly_line_s + 0.0032, V + edge_jitter)

    # 更浓郁真实的三段主色（告别发灰发粉，直出实拍质感！）
    col_hat = np.array([0.168, 0.195, 0.258], dtype=np.float32)    # 浓郁深石板炭灰蓝 #2B3242
    col_white = np.array([0.962, 0.954, 0.940], dtype=np.float32)  # 干净柔和奶白 #F5F3F0
    col_red = np.array([0.875, 0.162, 0.195], dtype=np.float32)    # 饱满草莓鲜红 #DF2932

    # 真实短毛绒的顺毛/逆毛自然纹理变化（深灰帽顺毛丝绒感最明显）
    hat_var = 1.0 + macro_plush * 0.18 + micro_plush * 0.055
    white_var = 1.0 + macro_plush * 0.025 + micro_plush * 0.018
    red_var = 1.0 + macro_plush * 0.095 + micro_plush * 0.032

    c_hat = np.clip(col_hat[None, None, :] * hat_var[:, :, None], 0.0, 1.0)
    c_white = np.clip(col_white[None, None, :] * white_var[:, :, None], 0.0, 1.0)
    c_red = np.clip(col_red[None, None, :] * red_var[:, :, None], 0.0, 1.0)

    base = c_white * (1.0 - is_hat[:, :, None]) + c_hat * is_hat[:, :, None]
    base = base * (1.0 - is_belly[:, :, None]) + c_red * is_belly[:, :, None]

    hat_seam_groove = np.exp(-((V - hat_line_s) / 0.0045) ** 2)
    belly_seam_groove = np.exp(-((V - belly_line_s) / 0.0045) ** 2)
    height = 0.50 + micro_plush * 0.052 + macro_plush * 0.022 \
             - 0.032 * hat_seam_groove - 0.024 * belly_seam_groove

    roughness = np.full((size, size), 0.91, dtype=np.float32) + micro_plush * 0.035
    roughness = roughness * (1.0 - is_hat) + (0.84 + macro_plush * 0.05) * is_hat

    # 精细刺绣针脚纹路
    stitch_v = np.sin(X3 * 950.0 + micro_plush * 1.1) * 0.5 + 0.5
    stitch_h = np.sin(Z3 * 950.0 + micro_plush * 1.1) * 0.5 + 0.5

    # ==========================================================================
    # 2. 五官绘制（基于正面真实 3D 坐标 (X3, Z3)）
    # ==========================================================================
    # V3 白脸正面范围：Z ∈ [0.631, 1.134]，总高 0.503，中点 Z ≈ 0.883

    # ---------- (A) 灵魂“半睁/邪恶斜睨/半翻白眼”大眼 ----------
    eye_cx = 0.192    # 间距微聚拢，神态更专注传神
    eye_cz = 0.960    # 白脸偏上 65% 处
    eye_rx = 0.122    # 宽而扁的松弛杏仁眼
    eye_ry = 0.057    # 略微再眯扁一点点，“邪恶又淡定”的感觉立马上来！
    eye_tilt = 0.122  # 约 7.0° 外眼角微扬、内眼角微下斜
    border_w = 0.0155

    col_outline = np.array([0.165, 0.082, 0.050], dtype=np.float32)  # 浓郁深棕黑眼框 #2A150D
    col_iris = np.array([0.215, 0.108, 0.065], dtype=np.float32)     # 饱满深巧克力眼珠 #371B10
    col_eyewhite = np.array([0.985, 0.980, 0.972], dtype=np.float32) # 清澈眼白

    for side in (-1.0, 1.0):
        dx = X3 - side * eye_cx
        dz = Z3 - eye_cz
        ang = side * eye_tilt
        ca, sa = math.cos(ang), math.sin(ang)
        ex = dx * ca + dz * sa
        ez = -dx * sa + dz * ca

        # 上眼皮微平压，下眼皮饱满圆润
        ey_scale = np.where(ez > 0.0, eye_ry * 0.82, eye_ry * 1.10)
        d_eye = np.sqrt((ex / eye_rx) ** 2 + (ez / ey_scale) ** 2)

        outer_r = 1.0 + border_w / eye_ry
        m_eye_outer = (1.0 - smoothstep(outer_r - 0.045, outer_r + 0.045, d_eye)) * front_mask
        m_eye_inner = (1.0 - smoothstep(1.0 - 0.045, 1.0 + 0.045, d_eye)) * front_mask

        # 眼珠：比 V2 更大更饱满深邃，紧贴上眼皮并略微向中间聚一点，下方露出清晰弯月眼白！
        px = ex + side * 0.009
        pz = ez - 0.022
        d_pupil = np.sqrt((px / 0.064) ** 2 + (pz / 0.050) ** 2)
        m_pupil = (1.0 - smoothstep(0.94, 1.06, d_pupil)) * m_eye_inner

        c_ew = col_eyewhite[None, None, :] * (0.985 + 0.025 * stitch_v)[:, :, None]
        c_ir = col_iris[None, None, :] * (0.95 + 0.06 * stitch_v)[:, :, None]
        c_ol = col_outline[None, None, :] * (0.94 + 0.07 * stitch_h)[:, :, None]

        base = base * (1.0 - m_eye_outer[:, :, None]) + c_ol * m_eye_outer[:, :, None]
        base = base * (1.0 - m_eye_inner[:, :, None]) + c_ew * m_eye_inner[:, :, None]
        base = base * (1.0 - m_pupil[:, :, None]) + c_ir * m_pupil[:, :, None]

        emb_ring = np.clip(m_eye_outer - m_eye_inner * 0.45, 0.0, 1.0)
        height += m_eye_outer * (0.045 + 0.011 * stitch_v) + emb_ring * 0.025
        roughness = roughness * (1.0 - m_eye_outer) + (0.56 + 0.05 * stitch_v) * m_eye_outer

    # ---------- (B) 饱满姜橙黄“一”字鸭嘴 ----------
    # 稍微上移贴近眼睛一丢丢（Z ≈ 0.806），嘴唇略更圆厚饱满
    mouth_cz = 0.806
    mx = X3
    mz = Z3 - mouth_cz

    d_base = np.sqrt((mx / 0.215) ** 2 + ((mz + 0.010) / 0.056) ** 2) - 1.0
    d_bump = np.sqrt((mx / 0.104) ** 2 + ((mz - 0.028) / 0.050) ** 2) - 1.0
    k_sm = 0.42
    h_sm = np.clip(0.5 + 0.5 * (d_bump - d_base) / k_sm, 0.0, 1.0)
    d_mouth = d_bump * (1.0 - h_sm) + d_base * h_sm - k_sm * h_sm * (1.0 - h_sm)

    m_mouth_outer = (1.0 - smoothstep(-0.02, 0.038, d_mouth)) * front_mask
    m_mouth_inner = (1.0 - smoothstep(-0.17, -0.10, d_mouth)) * front_mask
    m_mouth_rim = np.clip(m_mouth_outer - m_mouth_inner, 0.0, 1.0)

    # 更浓郁明快的暖姜橙黄色
    col_beak = np.array([0.945, 0.575, 0.068], dtype=np.float32)      # #F19311
    col_beak_rim = np.array([0.825, 0.460, 0.035], dtype=np.float32)  # #D27509
    beak_stitch = 0.96 + 0.06 * stitch_v
    c_beak = (col_beak[None, None, :] * (1.0 - m_mouth_rim[:, :, None])
              + col_beak_rim[None, None, :] * m_mouth_rim[:, :, None]) * beak_stitch[:, :, None]

    line_half_len = 0.146
    line_z = -0.011
    line_r = 0.0092
    dx_seg = np.maximum(np.abs(mx) - line_half_len, 0.0)
    dz_seg = mz - line_z
    d_line = np.sqrt(dx_seg * dx_seg + dz_seg * dz_seg)
    m_line = (1.0 - smoothstep(line_r - 0.0025, line_r + 0.0025, d_line)) * m_mouth_outer

    col_line = np.array([0.145, 0.072, 0.042], dtype=np.float32)

    base = base * (1.0 - m_mouth_outer[:, :, None]) + c_beak * m_mouth_outer[:, :, None]
    base = base * (1.0 - m_line[:, :, None]) + col_line[None, None, :] * m_line[:, :, None]

    mouth_dome = np.clip(-d_mouth, 0.0, 0.45) / 0.45
    height += m_mouth_outer * (0.068 + 0.058 * np.sqrt(mouth_dome) + 0.014 * stitch_v)
    height += m_mouth_rim * 0.022
    height -= m_line * 0.040
    roughness = roughness * (1.0 - m_mouth_outer) + (0.52 + 0.05 * stitch_v) * m_mouth_outer

    # ---------- (C) 左 1 右 4 不对称雀斑 / 黑痣 ----------
    freckles = [
        (-0.208, 0.862, 0.0108),  # 左眼下方独 1 颗小泪痣
        (0.238,  0.864, 0.0098),  # 右眼下方偏内小点
        (0.278,  0.884, 0.0118),  # 右眼下外侧小点
        (0.376,  0.962, 0.0092),  # 右眼尾外侧平齐小点（留出清晰白边）
        (0.390,  0.848, 0.0125),  # 右脸颊外下方稍明显黑点
    ]
    col_freckle = np.array([0.175, 0.090, 0.058], dtype=np.float32)
    for fx, fz, fr in freckles:
        df = np.sqrt((X3 - fx) ** 2 + (Z3 - fz) ** 2)
        mf = (1.0 - smoothstep(fr - 0.0028, fr + 0.0028, df)) * front_mask
        base = base * (1.0 - mf[:, :, None]) + col_freckle[None, None, :] * mf[:, :, None]
        height += mf * 0.022
        roughness = roughness * (1.0 - mf) + 0.60 * mf

    # ---------- (D) 红肚皮正中两颗浓郁明金黄刺绣纽扣 ----------
    buttons = [
        (0.0, 0.475, 0.046),
        (0.0, 0.328, 0.044),
    ]
    col_btn = np.array([0.975, 0.825, 0.075], dtype=np.float32)      # 亮明金黄 #F9D213
    col_btn_rim = np.array([0.825, 0.655, 0.035], dtype=np.float32)  # 锁边深金黄
    for bx, bz, br in buttons:
        db = np.sqrt((X3 - bx) ** 2 + (Z3 - bz) ** 2)
        mb_outer = (1.0 - smoothstep(br - 0.0028, br + 0.0028, db)) * front_mask
        mb_inner = (1.0 - smoothstep(br * 0.74 - 0.0028, br * 0.74 + 0.0028, db)) * front_mask
        mb_rim = np.clip(mb_outer - mb_inner, 0.0, 1.0)
        btn_tex = 0.96 + 0.06 * stitch_h
        c_btn = (col_btn[None, None, :] * (1.0 - mb_rim[:, :, None])
                 + col_btn_rim[None, None, :] * mb_rim[:, :, None]) * btn_tex[:, :, None]
        base = base * (1.0 - mb_outer[:, :, None]) + c_btn * mb_outer[:, :, None]
        height += mb_outer * (0.056 + 0.026 * mb_inner + 0.012 * stitch_h)
        roughness = roughness * (1.0 - mb_outer) + 0.48 * mb_outer

    # ==========================================================================
    # 3. 保存贴图
    # ==========================================================================
    base_u8 = np.clip(base * 255.0, 0, 255).astype(np.uint8)
    Image.fromarray(base_u8).save(os.path.join(OUT_DIR, "body_basecolor.png"))

    normal_u8 = height_to_normal(height, strength=8.2)
    Image.fromarray(normal_u8).save(os.path.join(OUT_DIR, "body_normal.png"))

    rough_u8 = np.clip(roughness * 255.0, 0, 255).astype(np.uint8)
    Image.fromarray(rough_u8).save(os.path.join(OUT_DIR, "body_roughness.png"))
    print("主体贴图 V3 生成完毕！")


def generate_plush_normal(size=512):
    _, micro = make_plush_fbm(size, seed=202)
    h = 0.5 + micro * 0.052
    n = height_to_normal(h, strength=6.8)
    Image.fromarray(n).save(os.path.join(OUT_DIR, "plush_normal.png"))
    print("通用毛绒法线贴图生成完毕！")


def generate_tag_texture(size=512):
    img = Image.new("RGB", (size, size), (246, 128, 28))  # 更明快鲜亮橘橙 #F6801C
    arr = np.asarray(img, dtype=np.float32)
    yy = np.arange(size)[:, None]
    weave = (np.sin(yy * 0.85) * 3.0 + np.sin(np.arange(size)[None, :] * 1.35) * 1.5)
    arr = np.clip(arr + weave[:, :, None], 0, 255).astype(np.uint8)
    img = Image.fromarray(arr)

    draw = ImageDraw.Draw(img)
    font_candidates = [
        "/System/Library/Fonts/AppleSDGothicNeo.ttc",
        "/System/Library/Fonts/Supplemental/AppleGothic.ttf",
    ]
    font = None
    for fp in font_candidates:
        if os.path.exists(fp):
            try:
                try:
                    font = ImageFont.truetype(fp, size=130, index=6)
                except Exception:
                    font = ImageFont.truetype(fp, size=130, index=0)
                break
            except Exception:
                pass
    if font is None:
        font = ImageFont.load_default()

    text = "똘병"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = (size - tw) // 2 - bbox[0]
    ty = (size - th) // 2 - bbox[1]
    draw.text((tx, ty), text, fill=(255, 250, 244), font=font)

    img.save(os.path.join(OUT_DIR, "tag_basecolor.png"))
    print("橙色「똘병」布标贴图 V3 生成完毕！")


if __name__ == "__main__":
    generate_body_textures(2048)
    generate_plush_normal(512)
    generate_tag_texture(512)
    print("全部贴图 V3 输出完成:", OUT_DIR)
