#!/usr/bin/env python3
"""
豆兵 (Ttolbyeong) 3D 轮廓数学参数模块（V3 肥肥敦实精修版）。
参照原图调整整体高宽比更胖嘟嘟圆滚滚、帽身更厚实圆筒饱满、帽檐过渡更自然不显瘦腰。
"""

import math
import numpy as np

Z_MIN = 0.068
Z_MAX = 1.768
BODY_H = Z_MAX - Z_MIN  # 1.700（更敦实肥肥的高宽比 ~1.30！）


def _build_dense_envelope():
    ctrl_s = np.array([
        0.000, 0.035, 0.095, 0.175, 0.265, 0.340,
        0.415, 0.495, 0.575, 0.630,
        0.665, 0.740, 0.835, 0.905, 0.950, 0.982, 1.000
    ], dtype=np.float64)
    # 整体加宽更肥肥圆润：红肚皮最宽 R=0.675，白脸圆润胖嘟嘟，帽檐微收而不瘦腰，帽身厚实直筒高帽 + 饱满平圆顶！
    target_r = np.array([
        0.000, 0.335, 0.515, 0.625, 0.672, 0.676,
        0.642, 0.592, 0.552, 0.538,
        0.554, 0.568, 0.568, 0.548, 0.468, 0.315, 0.000
    ], dtype=np.float64)

    sin_c = 2.0 * np.sqrt(np.clip(ctrl_s * (1.0 - ctrl_s), 0.0, 1.0))
    M_c = np.zeros_like(ctrl_s)
    M_c[0] = 0.84
    M_c[-1] = 1.15
    M_c[1:-1] = target_r[1:-1] / sin_c[1:-1]

    dense_s = np.linspace(0.0, 1.0, 513)
    dense_M = np.interp(dense_s, ctrl_s, M_c)
    kernel = np.array([0.12, 0.22, 0.32, 0.22, 0.12], dtype=np.float64)
    for _ in range(15):
        padded = np.pad(dense_M, 2, mode="edge")
        dense_M = np.convolve(padded, kernel, mode="valid")
    return dense_s, dense_M


_DENSE_S, _DENSE_M = _build_dense_envelope()


def eval_body_profile_alpha(alpha):
    """
    参数化光滑轮廓曲线：alpha in [0, pi]（0=底部红屁股中心, pi=帽顶中心）。
    """
    alpha = np.clip(alpha, 0.0, math.pi)
    s = 0.5 * (1.0 - np.cos(alpha))
    M = np.interp(s, _DENSE_S, _DENSE_M)
    Rx = M * np.sin(alpha)
    # 极其克制的帽檐柔和缝合压痕（约 0.9%，保留蓬松分节又不凹成细腰）
    hat_dip = 1.0 - 0.009 * np.exp(-((s - 0.630) / 0.018) ** 2)
    Rx = Rx * hat_dip
    Ry = Rx * 0.92
    Z = Z_MIN + s * BODY_H
    return Rx, Ry, Z


def body_profile_from_s(s):
    s = np.clip(s, 0.0, 1.0)
    alpha = np.arccos(np.clip(1.0 - 2.0 * s, -1.0, 1.0))
    rx, ry, _ = eval_body_profile_alpha(alpha)
    return rx, ry
