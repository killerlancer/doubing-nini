#!/usr/bin/env python3
"""
龙石 (Song Yongdori / 송용돌이 - RIIZE 宋银硕官方卡通形象) 3D 轮廓数学参数模块。
参照实拍压力球三视图：超圆滚、重心略偏下、略宽胖的“鹅卵石 / 大饭团”球形轮廓。
本文件为贴图生成器 (generate_textures.py) 与 Blender 建模脚本 (build_longshi.py) 的唯一共享几何真值。
"""

import math
import numpy as np

# 脚底精确落在 Z = 0.0；主体底部略悬空于小黄脚上方自然相交融合
Z_MIN = 0.088
Z_MAX = 1.438
BODY_H = Z_MAX - Z_MIN  # 1.350（整体宽高比约 1.11，胖嘟嘟滚圆鹅卵石比例）


def _build_dense_envelope():
    """
    构造极光滑、无折痕的胖圆鹅卵石半径包络 M(s) = Rx(s) / sin(alpha)。
    - 重心略偏下（最宽在 s ≈ 0.44，Rx ≈ 0.748，总宽 ~1.496），充满软糯敦实的“好肥”感；
    - 底部饱满微平托（s < 0.20 过渡丰满圆润）；
    - 顶部极柔和地微微收圆（带一丝自然鹅卵石/饭团萌顶感，绝不尖锐）。
    """
    ctrl_s = np.array([
        0.000, 0.045, 0.115, 0.205, 0.315, 0.435,
        0.555, 0.675, 0.785, 0.875, 0.940, 0.980, 1.000
    ], dtype=np.float64)

    # 对应各归一化高度 s 处的水平 X 半径 Rx
    target_r = np.array([
        0.000, 0.340, 0.515, 0.642, 0.722, 0.748,
        0.734, 0.680, 0.588, 0.462, 0.326, 0.188, 0.000
    ], dtype=np.float64)

    sin_c = 2.0 * np.sqrt(np.clip(ctrl_s * (1.0 - ctrl_s), 0.0, 1.0))
    M_c = np.zeros_like(ctrl_s)
    M_c[0] = 0.83
    M_c[-1] = 0.67
    M_c[1:-1] = target_r[1:-1] / sin_c[1:-1]

    dense_s = np.linspace(0.0, 1.0, 513)
    dense_M = np.interp(dense_s, ctrl_s, M_c)
    kernel = np.array([0.12, 0.22, 0.32, 0.22, 0.12], dtype=np.float64)
    for _ in range(18):
        padded = np.pad(dense_M, 2, mode="edge")
        dense_M = np.convolve(padded, kernel, mode="valid")
    return dense_s, dense_M


_DENSE_S, _DENSE_M = _build_dense_envelope()


def eval_body_profile_alpha(alpha):
    """
    参数化光滑轮廓曲线：alpha in [0, pi]（0 = 底部中心, pi = 头顶中心）。
    返回 (Rx, Ry, Z)：
    - Rx: 左右半宽（最宽 ~0.748）
    - Ry: 前后半厚（Rx * 0.905，略扁圆球，从侧面看饱满圆润如实拍）
    - Z : 世界高度（Z_MIN .. Z_MAX）
    """
    alpha = np.clip(alpha, 0.0, math.pi)
    s = 0.5 * (1.0 - np.cos(alpha))
    M = np.interp(s, _DENSE_S, _DENSE_M)
    Rx = M * np.sin(alpha)
    Ry = Rx * 0.905
    Z = Z_MIN + s * BODY_H
    return Rx, Ry, Z


def body_profile_from_s(s):
    """给定归一化高度 s in [0, 1]，返回 (Rx, Ry)。"""
    s = np.clip(s, 0.0, 1.0)
    alpha = np.arccos(np.clip(1.0 - 2.0 * s, -1.0, 1.0))
    rx, ry, _ = eval_body_profile_alpha(alpha)
    return rx, ry
