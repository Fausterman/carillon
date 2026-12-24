#!/usr/bin/env python3
"""
CARILLON v1.0 — Deterministic 1080x1920 @ 60fps Showcase Frame Renderer
Owned by Orpheus (showcase/render_frames.py, invoked by scripts/render_reel.mjs).

Consumes exact simulation trajectories, sub-step meridian crossing timestamps,
sling preview polyline, and palette tokens exported from CARILLON's real
src/engine/* and src/render/palettes.js, composites 900 vertical 9:16 frames
using Muse's dual-theme art direction (SHADER_ART_DIRECTION.md & UX_SPEC_CARILLON.md)
and Grimmtale's ratified captions (SL-D1 & SL-D2), and streams raw RGB24 frames
directly into ffmpeg H.264 + 48kHz stereo AAC.
"""

from __future__ import annotations

import json
import math
import os
import subprocess
import sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFont

W = 1080
H = 1920
CX = 540.0
CY = 920.0
SKY_RADIUS = 380.0
WORLD_EXTENT = 4.2
SCALE_PX = SKY_RADIUS / WORLD_EXTENT  # 90.4761904762 px / world unit

# Stage sub-canvas crop for supersampled dynamic orbital drawing:
# Covers x in [120, 960] (840 px), y in [500, 1340] (840 px), centered on (540, 920).
STAGE_X0 = 120
STAGE_Y0 = 500
STAGE_W = 840
STAGE_H = 840
SS = 2  # 2x supersampling on dynamic celestial geometry -> 1680x1680


def hex_rgb(hex_str: str) -> tuple[int, int, int]:
    s = hex_str.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


def hex_rgba(hex_str: str, alpha: float) -> tuple[int, int, int, int]:
    r, g, b = hex_rgb(hex_str)
    a = max(0, min(255, int(round(alpha * 255.0))))
    return (r, g, b, a)


def mix_rgb(c1: tuple[int, int, int], c2: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    u = max(0.0, min(1.0, t))
    return (
        int(round(c1[0] + (c2[0] - c1[0]) * u)),
        int(round(c1[1] + (c2[1] - c1[1]) * u)),
        int(round(c1[2] + (c2[2] - c1[2]) * u)),
    )


def smoothstep(e0: float, e1: float, x: float) -> float:
    if e1 <= e0:
        return 1.0 if x >= e1 else 0.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def ease_out_horological(t: float) -> float:
    u = max(0.0, min(1.0, t))
    return 1.0 - pow(1.0 - u, 3.0)


def ease_in_horological(t: float) -> float:
    u = max(0.0, min(1.0, t))
    return u * u * u


def mulberry32(seed: int):
    state = seed & 0xFFFFFFFF

    def rnd() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & 0xFFFFFFFF
        t = state
        t = ((t ^ (t >> 15)) * (t | 1)) & 0xFFFFFFFF
        t = (t ^ (t + ((t ^ (t >> 7)) * (t | 61)) & 0xFFFFFFFF)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return rnd


def load_fonts() -> dict[str, ImageFont.FreeTypeFont]:
    iowan_path = "/System/Library/Fonts/Supplemental/Iowan Old Style.ttc"
    georgia_path = "/System/Library/Fonts/Supplemental/Georgia.ttf"
    sfns_path = "/System/Library/Fonts/SFNS.ttf"
    helv_path = "/System/Library/Fonts/Helvetica.ttc"

    serif_path = iowan_path if os.path.exists(iowan_path) else georgia_path
    sans_path = sfns_path if os.path.exists(sfns_path) else helv_path

    def load_serif(size: int) -> ImageFont.FreeTypeFont:
        if serif_path.endswith(".ttc"):
            return ImageFont.truetype(serif_path, size, index=0)
        return ImageFont.truetype(serif_path, size)

    return {
        "hook60": load_serif(60),
        "body54": load_serif(54),
        "wordmark28": load_serif(28),
        "badge26": ImageFont.truetype(sans_path, 26),
    }


def build_midnight_backdrop(pal: dict, ring_radii: list[float]) -> Image.Image:
    c_zenith = hex_rgb(pal["skyCenter"]["hex"])
    c_mid = hex_rgb(pal["skyMid"]["hex"])
    c_void = hex_rgb(pal["skyEdge"]["hex"])
    c_neb_cool = hex_rgb(pal["nebulaCool"]["hex"])
    c_neb_warm = hex_rgb(pal["nebulaWarm"]["hex"])

    # Quarter-res continuous radial + silk nebula field -> bicubic upsample + IGN dither tile
    qw, qh = W // 4, H // 4
    buf = bytearray(qw * qh * 3)
    idx = 0
    for qy in range(qh):
        py = (qy + 0.5) * 4.0
        dy = (py - CY) / float(W)
        for qx in range(qw):
            px = (qx + 0.5) * 4.0
            dx = (px - CX) / float(W)
            d = math.hypot(dx, dy)
            col = mix_rgb(c_zenith, c_mid, smoothstep(0.0, 0.48, d))
            col = mix_rgb(col, c_void, smoothstep(0.42, 0.98, d))
            # Subtle silk nebula veil
            veil = smoothstep(0.10, 0.58, d) * (1.0 - smoothstep(0.66, 1.12, d))
            n1 = 0.5 + 0.5 * math.sin(dx * 5.2 + dy * 3.4) * math.cos(dx * 2.7 - dy * 4.1)
            n2 = 0.5 + 0.5 * math.cos(dx * 6.3 - dy * 4.8 + 1.4)
            r = col[0] + (c_neb_cool[0] - c_mid[0]) * n1 * 0.13 * veil + (c_neb_warm[0] - c_mid[0]) * n2 * 0.08 * veil
            g = col[1] + (c_neb_cool[1] - c_mid[1]) * n1 * 0.13 * veil + (c_neb_warm[1] - c_mid[1]) * n2 * 0.08 * veil
            b = col[2] + (c_neb_cool[2] - c_mid[2]) * n1 * 0.13 * veil + (c_neb_warm[2] - c_mid[2]) * n2 * 0.08 * veil
            buf[idx] = max(0, min(255, int(round(r))))
            buf[idx + 1] = max(0, min(255, int(round(g))))
            buf[idx + 2] = max(0, min(255, int(round(b))))
            idx += 3

    base = Image.frombytes("RGB", (qw, qh), bytes(buf)).resize((W, H), Image.Resampling.BICUBIC)

    # 1/255 deterministic IGN anti-banding dither tile (256x256 tiled)
    tile_w = 256
    add_buf = bytearray(tile_w * tile_w * 3)
    sub_buf = bytearray(tile_w * tile_w * 3)
    t_idx = 0
    for ty in range(tile_w):
        for tx in range(tile_w):
            ign = (52.9829189 * ((tx * 0.06711056 + ty * 0.00583715) % 1.0)) % 1.0
            if ign > 0.66:
                add_buf[t_idx] = add_buf[t_idx + 1] = add_buf[t_idx + 2] = 1
            elif ign < 0.33:
                sub_buf[t_idx] = sub_buf[t_idx + 1] = sub_buf[t_idx + 2] = 1
            t_idx += 3
    add_tile = Image.frombytes("RGB", (tile_w, tile_w), bytes(add_buf))
    sub_tile = Image.frombytes("RGB", (tile_w, tile_w), bytes(sub_buf))
    add_full = Image.new("RGB", (W, H))
    sub_full = Image.new("RGB", (W, H))
    for yy in range(0, H, tile_w):
        for xx in range(0, W, tile_w):
            add_full.paste(add_tile, (xx, yy))
            sub_full.paste(sub_tile, (xx, yy))
    base = ImageChops.subtract(ImageChops.add(base, add_full), sub_full).convert("RGBA")

    # Supersampled 2x starfield + astrolabe + 12 o'clock Golden Solstice Meridian
    ov = Image.new("RGBA", (W * 2, H * 2), (0, 0, 0, 0))
    dr = ImageDraw.Draw(ov)
    rnd = mulberry32(0xCA711104)
    spectral = [
        hex_rgb("#F4D39B"),
        hex_rgb("#F3ECE0"),
        hex_rgb("#C9DCF8"),
        hex_rgb("#E6B69C"),
    ]
    planes = [
        (62.0, 0.60, 0.55, 0.95, 0.20, 0.42, False),
        (104.0, 0.56, 0.90, 1.40, 0.42, 0.70, False),
        (196.0, 0.62, 1.45, 2.15, 0.68, 0.90, True),
    ]
    for cell_sz, thresh, r_lo, r_hi, a_lo, a_hi, cross in planes:
        nx = int(math.ceil(W / cell_sz))
        ny = int(math.ceil(H / cell_sz))
        for cy_i in range(ny):
            for cx_i in range(nx):
                ox = (rnd() - 0.5) * 0.72
                oy = (rnd() - 0.5) * 0.72
                occ = rnd()
                spec_u = rnd()
                if occ <= thresh:
                    continue
                sx = (cx_i + 0.5 + ox) * cell_sz
                sy = (cy_i + 0.5 + oy) * cell_sz
                if sx < 8 or sx >= W - 8 or sy < 8 or sy >= H - 8:
                    continue
                d_sun = math.hypot(sx - CX, sy - CY)
                solar_att = smoothstep(42.0, 128.0, d_sun)
                # Keep upper caption safe band (y in 250..465) calm so glyphs never collide with bright stars
                band_att = 0.22 if (248.0 <= sy <= 468.0) else 1.0
                # Also calm extreme top/bottom feed margins slightly
                margin_att = 0.55 if (sy < 250.0 or sy > 1480.0) else 1.0
                alpha = (a_lo + (a_hi - a_lo) * ((occ - thresh) / (1.0 - thresh))) * solar_att * band_att * margin_att
                if alpha < 0.03:
                    continue
                if spec_u < 0.35:
                    sc = spectral[0]
                elif spec_u < 0.72:
                    sc = spectral[1]
                elif spec_u < 0.92:
                    sc = spectral[2]
                else:
                    sc = spectral[3]
                rad = (r_lo + (r_hi - r_lo) * rnd()) * 2.0
                sx2, sy2 = sx * 2.0, sy * 2.0
                rgba = (sc[0], sc[1], sc[2], int(round(alpha * 255)))
                dr.ellipse((sx2 - rad, sy2 - rad, sx2 + rad, sy2 + rad), fill=rgba)
                if cross and band_att > 0.5:
                    arm = rad * 4.2
                    c_rgba = (sc[0], sc[1], sc[2], int(round(alpha * 0.30 * 255)))
                    dr.line((sx2 - arm, sy2, sx2 + arm, sy2), fill=c_rgba, width=2)
                    dr.line((sx2, sy2 - arm, sx2, sy2 + arm), fill=c_rgba, width=2)

    # 8 Concentric Harmonic Astrolabe Rings + 72/12 Degree Ticks
    brass_p = pal["brassPrimary"]["hex"]
    brass_s = pal["brassStrong"]["hex"]
    cx2, cy2 = CX * 2.0, CY * 2.0
    for k, r_w in enumerate(ring_radii):
        r_px = r_w * SCALE_PX * 2.0
        is_tonic = k in (0, 3, 7)
        w_line = 2 if is_tonic else 2
        alpha = 0.19 if is_tonic else 0.095
        dr.ellipse((cx2 - r_px, cy2 - r_px, cx2 + r_px, cy2 + r_px), outline=hex_rgba(brass_p, alpha), width=w_line)

    r_outer_px = ring_radii[-1] * SCALE_PX
    for deg_i in range(72):
        ang = (deg_i * 5.0) * math.pi / 180.0
        is_maj = (deg_i % 6) == 0
        t_len = 8.5 if is_maj else 4.0
        r0 = r_outer_px * 2.0
        r1 = (r_outer_px + t_len) * 2.0
        col = hex_rgba(brass_s, 0.30) if is_maj else hex_rgba(brass_p, 0.17)
        dr.line(
            (cx2 + math.cos(ang) * r0, cy2 + math.sin(ang) * r0, cx2 + math.cos(ang) * r1, cy2 + math.sin(ang) * r1),
            fill=col,
            width=2 if is_maj else 1,
        )

    # Equinox horizontal hairline + lower counter-meridian
    r_clear = 0.42 * SCALE_PX * 2.0
    r_out2 = r_outer_px * 2.0
    dr.line((cx2 - r_out2, cy2, cx2 - r_clear, cy2), fill=hex_rgba(brass_p, 0.085), width=2)
    dr.line((cx2 + r_clear, cy2, cx2 + r_out2, cy2), fill=hex_rgba(brass_p, 0.085), width=2)
    dr.line((cx2, cy2 + r_clear, cx2, cy2 + r_out2), fill=hex_rgba(brass_p, 0.14), width=2)

    # Active 12 o'clock Golden Solstice Meridian (worldX = 0, worldY > 0) + Upright Brass Diamond Finial
    y_mer_bot = cy2 - r_clear
    y_mer_top = cy2 - (r_outer_px + 12.0) * 2.0
    # Subtle golden wire bloom
    for bw, ba in ((12, 0.045), (6, 0.09)):
        dr.line((cx2, y_mer_top, cx2, y_mer_bot), fill=hex_rgba(brass_p, ba), width=bw)
    dr.line((cx2, y_mer_top, cx2, y_mer_bot), fill=hex_rgba(brass_s, 0.48), width=3)

    # Upright Solstice Finial Diamond at r_outer + 12 px
    fy = y_mer_top - 4.5 * 2.0
    fr = 4.8 * 2.0
    diamond = [(cx2, fy - fr), (cx2 + fr * 0.78, fy), (cx2, fy + fr), (cx2 - fr * 0.78, fy)]
    dr.polygon(diamond, outline=hex_rgba(brass_s, 0.66), fill=hex_rgba("#0A101F", 0.85))
    dr.line((cx2, fy - fr, cx2 + fr * 0.78, fy, cx2, fy + fr, cx2 - fr * 0.78, fy, cx2, fy - fr), fill=hex_rgba(brass_s, 0.72), width=2)

    ov_1x = ov.resize((W, H), Image.Resampling.LANCZOS)
    return Image.alpha_composite(base, ov_1x).convert("RGB")


def build_daylight_backdrop(pal: dict, ring_radii: list[float]) -> Image.Image:
    c_center = hex_rgb(pal["skyCenter"]["hex"])
    c_mid = hex_rgb(pal["skyMid"]["hex"])
    c_edge = hex_rgb(pal["skyEdge"]["hex"])
    c_corner = hex_rgb(pal["skyCorner"]["hex"])

    qw, qh = W // 4, H // 4
    buf = bytearray(qw * qh * 3)
    idx = 0
    for qy in range(qh):
        py = (qy + 0.5) * 4.0
        dy = (py - CY) / float(W)
        for qx in range(qw):
            px = (qx + 0.5) * 4.0
            dx = (px - CX) / float(W)
            d = math.hypot(dx, dy)
            col = mix_rgb(c_center, c_mid, smoothstep(0.0, 0.52, d))
            col = mix_rgb(col, c_edge, smoothstep(0.45, 0.82, d))
            col = mix_rgb(col, c_corner, smoothstep(0.78, 1.16, d))
            # Soft rag mottling
            rag = math.sin(dx * 7.5 + 0.6) * math.cos(dy * 6.8 - 0.4) * 3.0
            buf[idx] = max(0, min(255, int(round(col[0] + rag))))
            buf[idx + 1] = max(0, min(255, int(round(col[1] + rag * 0.92))))
            buf[idx + 2] = max(0, min(255, int(round(col[2] + rag * 0.80))))
            idx += 3

    base = Image.frombytes("RGB", (qw, qh), bytes(buf)).resize((W, H), Image.Resampling.BICUBIC)

    # Cotton-rag tooth & 26px laid-paper horizontal wire cadence tile (256x260)
    tw, th = 256, 260
    rnd_p = mulberry32(0xF0110A7E)
    add_b = bytearray(tw * th * 3)
    sub_b = bytearray(tw * th * 3)
    ti = 0
    for ty in range(th):
        laid = int(round((math.sin(ty * (2.0 * math.pi / 26.0)) * 0.5 + 0.5) * 2.2))
        for tx in range(tw):
            tooth = int(round((rnd_p() - 0.5) * 6.5))
            delta = tooth - laid
            if delta > 0:
                add_b[ti] = delta
                add_b[ti + 1] = max(0, int(round(delta * 0.94)))
                add_b[ti + 2] = max(0, int(round(delta * 0.84)))
            elif delta < 0:
                s = -delta
                sub_b[ti] = s
                sub_b[ti + 1] = s
                sub_b[ti + 2] = min(255, int(round(s * 1.1)))
            ti += 3
    t_add = Image.frombytes("RGB", (tw, th), bytes(add_b))
    t_sub = Image.frombytes("RGB", (tw, th), bytes(sub_b))
    f_add = Image.new("RGB", (W, H))
    f_sub = Image.new("RGB", (W, H))
    for yy in range(0, H, th):
        for xx in range(0, W, tw):
            f_add.paste(t_add, (xx, yy))
            f_sub.paste(t_sub, (xx, yy))
    base = ImageChops.subtract(ImageChops.add(base, f_add), f_sub).convert("RGBA")

    # 2x supersampled copperplate compass bezel, cartographic stars, astrolabe & bronze/gilt meridian
    ov = Image.new("RGBA", (W * 2, H * 2), (0, 0, 0, 0))
    dr = ImageDraw.Draw(ov)
    bronze_line = pal["brassPrimary"]["hex"]  # #8C6422 non-text hairlines only
    bronze_deep = pal["brassStrong"]["hex"]   # #6E4D16
    gilt_leaf = pal["brassGiltLeaf"]["hex"]   # #C99A3B
    cx2, cy2 = CX * 2.0, CY * 2.0

    # Outer Celestial Compass Bezel (R_compass = 0.96 * 380 = 364.8 px; outer tick 373.8 px <= 913.8 px!)
    r_comp = 0.96 * SKY_RADIUS
    for rc, al in ((r_comp * 2.0, 0.25), ((r_comp + 5.0) * 2.0, 0.22)):
        dr.ellipse((cx2 - rc, cy2 - rc, cx2 + rc, cy2 + rc), outline=hex_rgba(bronze_line, al), width=2)

    for deg_i in range(72):
        ang = (deg_i * 5.0) * math.pi / 180.0
        is_maj = (deg_i % 6) == 0
        r0 = r_comp * 2.0
        r1 = (r_comp + (9.0 if is_maj else 4.0)) * 2.0
        col = hex_rgba(bronze_deep, 0.36) if is_maj else hex_rgba(bronze_line, 0.22)
        dr.line(
            (cx2 + math.cos(ang) * r0, cy2 + math.sin(ang) * r0, cx2 + math.cos(ang) * r1, cy2 + math.sin(ang) * r1),
            fill=col,
            width=2 if is_maj else 1,
        )

    # 4 Cardinal Diamond Finials on Compass Bezel
    for c_ang in (0.0, 0.5 * math.pi, math.pi, 1.5 * math.pi):
        fx = cx2 + math.cos(c_ang) * (r_comp + 2.5) * 2.0
        fy = cy2 + math.sin(c_ang) * (r_comp + 2.5) * 2.0
        ds = 3.8 * 2.0
        dr.polygon([(fx, fy - ds), (fx + ds, fy), (fx, fy + ds), (fx - ds, fy)], fill=hex_rgba(bronze_deep, 0.44))

    # Static Cartographic Engraved Stars (strictly inside stage safe envelope: y in [485, 1450], x in [85, 925])
    rnd_s = mulberry32(0xCE11A710)
    cell = 168.0
    for gy in range(int(H / cell) + 1):
        for gx in range(int(W / cell) + 1):
            ox = (rnd_s() - 0.5) * 0.70
            oy = (rnd_s() - 0.5) * 0.70
            occ = rnd_s()
            kind = rnd_s()
            if occ <= 0.58:
                continue
            sx = (gx + 0.5 + ox) * cell
            sy = (gy + 0.5 + oy) * cell
            if sy < 485.0 or sy > 1445.0 or sx < 82.0 or sx > 922.0:
                continue
            d_rel = math.hypot(sx - CX, sy - CY) / SKY_RADIUS
            if d_rel < 0.24 or (0.90 <= d_rel <= 1.04):
                continue
            sx2, sy2 = sx * 2.0, sy * 2.0
            al = 0.17 + 0.10 * rnd_s()
            if kind > 0.45:
                # Concave 4-point copperplate astroid
                ra = (3.8 + 1.8 * rnd_s()) * 2.0
                pts = []
                for pi in range(24):
                    th = (pi / 24.0) * 2.0 * math.pi
                    ct, st = math.cos(th), math.sin(th)
                    px = math.copysign(pow(abs(ct), 2.4), ct) * ra
                    py = math.copysign(pow(abs(st), 2.4), st) * ra
                    pts.append((sx2 + px, sy2 + py))
                dr.polygon(pts, fill=hex_rgba(bronze_deep, al))
            else:
                dr.ellipse((sx2 - 2.4, sy2 - 2.4, sx2 + 2.4, sy2 + 2.4), fill=hex_rgba(bronze_deep, al + 0.05))
                dr.ellipse((sx2 - 6.0, sy2 - 6.0, sx2 + 6.0, sy2 + 6.0), outline=hex_rgba(bronze_deep, al), width=1)

    # 8 Astrolabe Harmonic Rings + Ticks
    for k, r_w in enumerate(ring_radii):
        r_px = r_w * SCALE_PX * 2.0
        is_tonic = k in (0, 3, 7)
        alpha = 0.24 if is_tonic else 0.13
        dr.ellipse((cx2 - r_px, cy2 - r_px, cx2 + r_px, cy2 + r_px), outline=hex_rgba(bronze_line, alpha), width=2)

    r_outer_px = ring_radii[-1] * SCALE_PX
    r_clear = 0.36 * SCALE_PX * 2.0
    r_out2 = r_outer_px * 2.0
    dr.line((cx2 - r_out2, cy2, cx2 - r_clear, cy2), fill=hex_rgba(bronze_line, 0.13), width=2)
    dr.line((cx2 + r_clear, cy2, cx2 + r_out2, cy2), fill=hex_rgba(bronze_line, 0.13), width=2)
    dr.line((cx2, cy2 + r_clear, cx2, cy2 + r_out2), fill=hex_rgba(bronze_line, 0.19), width=2)

    # Active 12 o'clock Oxidized-Bronze + Parallel Gilt Solstice Meridian
    y_mer_bot = cy2 - r_clear
    y_mer_top = cy2 - (r_outer_px + 12.0) * 2.0
    dr.line((cx2 + 3.0, y_mer_top, cx2 + 3.0, y_mer_bot), fill=hex_rgba(gilt_leaf, 0.32), width=2)
    dr.line((cx2, y_mer_top, cx2, y_mer_bot), fill=hex_rgba(bronze_deep, 0.60), width=3)

    fy = y_mer_top - 4.5 * 2.0
    fr = 4.8 * 2.0
    diamond = [(cx2, fy - fr), (cx2 + fr * 0.78, fy), (cx2, fy + fr), (cx2 - fr * 0.78, fy)]
    dr.polygon(diamond, fill=hex_rgba("#F4EFE4", 0.95))
    dr.line((cx2, fy - fr, cx2 + fr * 0.78, fy, cx2, fy + fr, cx2 - fr * 0.78, fy, cx2, fy - fr), fill=hex_rgba(bronze_deep, 0.78), width=2)

    # Barycentre Engraved Compass Rose at (540, 920) for Figure-8 Waltz (SHADER_ART_DIRECTION §4.2.1)
    for rr in (8.0, 20.0):
        dr.ellipse((cx2 - rr, cy2 - rr, cx2 + rr, cy2 + rr), outline=hex_rgba(bronze_line, 0.34), width=2)
    for c_ang in (0.0, 0.5 * math.pi, math.pi, 1.5 * math.pi):
        dr.line(
            (cx2 + math.cos(c_ang) * 14.0, cy2 + math.sin(c_ang) * 14.0, cx2 + math.cos(c_ang) * 26.0, cy2 + math.sin(c_ang) * 26.0),
            fill=hex_rgba(bronze_deep, 0.38),
            width=2,
        )

    ov_1x = ov.resize((W, H), Image.Resampling.LANCZOS)
    return Image.alpha_composite(base, ov_1x).convert("RGB")


def build_midnight_sun_sprite(pal: dict, r_star_px: float) -> Image.Image:
    # 3-stop bounded radial corona (<= 5.2 * R_star) + Eddington limb-darkened golden FBM photosphere
    extent = int(math.ceil(r_star_px * 5.3))
    size = extent * 2
    buf = bytearray(size * size * 4)
    c_core = hex_rgb(pal["sunA"]["core"]["hex"])
    c_mid = hex_rgb(pal["sunA"]["mid"]["hex"])
    c_limb = hex_rgb(pal["sunA"]["limb"]["hex"])
    c_c1 = hex_rgb(pal["sunA"]["corona1"]["hex"])
    c_c2 = hex_rgb(pal["sunA"]["corona2"]["hex"])
    c_c3 = hex_rgb(pal["sunA"]["corona3"]["hex"])

    idx = 0
    for py in range(size):
        ny = (py - extent + 0.5) / r_star_px
        for px in range(size):
            nx = (px - extent + 0.5) / r_star_px
            r = math.hypot(nx, ny)
            if r > 5.2:
                idx += 4
                continue
            ang = math.atan2(ny, nx)
            stream = 0.90 + 0.10 * math.sin(ang * 5.0 + 0.8) * math.cos(ang * 3.0 - r * 0.9)
            edge_clip = smoothstep(5.2, 3.65, r)
            d_edge = max(0.0, r - 0.96)
            s1 = 0.84 * math.exp(-pow(d_edge / 0.34, 1.30))
            s2 = 0.38 * math.exp(-d_edge / 1.05) * stream
            s3 = 0.13 * math.exp(-d_edge / 2.25)

            cr = (c_c1[0] * s1 + c_c2[0] * s2 + c_c3[0] * s3) * edge_clip
            cg = (c_c1[1] * s1 + c_c2[1] * s2 + c_c3[1] * s3) * edge_clip
            cb = (c_c1[2] * s1 + c_c2[2] * s2 + c_c3[2] * s3) * edge_clip
            ca = min(1.0, (s1 * 0.90 + s2 * 0.58 + s3 * 0.28) * edge_clip)

            if r <= 1.04:
                disc = 1.0 - smoothstep(0.96, 1.04, r)
                mu = math.sqrt(max(0.0, 1.0 - min(1.0, r * r)))
                # Subtle solar granulation
                gran = 0.5 + 0.28 * math.sin(nx * 7.5 + ny * 5.2) * math.cos(nx * 4.8 - ny * 8.1) + 0.16 * math.sin(nx * 14.0 - ny * 11.0)
                limb = 0.30 + 0.70 * pow(mu, 0.58)
                tf = max(0.0, min(1.0, limb * (0.78 + 0.34 * gran)))
                if tf < 0.52:
                    p_col = mix_rgb(c_limb, c_mid, tf / 0.52)
                else:
                    p_col = mix_rgb(c_mid, c_core, (tf - 0.52) / 0.48)
                # Blend photosphere cleanly over inner corona
                out_a = disc + ca * (1.0 - disc)
                if out_a > 1e-4:
                    out_r = (p_col[0] * disc + min(255.0, cr) * ca * (1.0 - disc)) / out_a
                    out_g = (p_col[1] * disc + min(255.0, cg) * ca * (1.0 - disc)) / out_a
                    out_b = (p_col[2] * disc + min(255.0, cb) * ca * (1.0 - disc)) / out_a
                    buf[idx] = max(0, min(255, int(round(out_r))))
                    buf[idx + 1] = max(0, min(255, int(round(out_g))))
                    buf[idx + 2] = max(0, min(255, int(round(out_b))))
                    buf[idx + 3] = max(0, min(255, int(round(out_a * 255.0))))
                idx += 4
            else:
                if ca > 0.003:
                    scale_c = 1.0 / max(1.0, max(cr, cg, cb) / 255.0)
                    buf[idx] = max(0, min(255, int(round(min(255.0, cr * scale_c)))))
                    buf[idx + 1] = max(0, min(255, int(round(min(255.0, cg * scale_c)))))
                    buf[idx + 2] = max(0, min(255, int(round(min(255.0, cb * scale_c)))))
                    buf[idx + 3] = max(0, min(255, int(round(ca * 255.0))))
                idx += 4

    return Image.frombytes("RGBA", (size, size), bytes(buf))


def build_caption_strips(fonts: dict, captions_cfg: dict) -> dict[str, Image.Image]:
    """
    Pre-render the 3 crisp upper-band caption strips (x in [0..1080], y_strip in [250..470], height=220).
    All text sits strictly inside x in [120..960], y in [260..460] at 2x supersampled precision!
    """
    strip_h = 220
    strips = {}

    def make_two_line_strip(lines: list[str], font_key: str, color_hex: str, y1_top: int, line_gap: int, wordmark: bool = False, wm_color_hex: str = "#6E4D16") -> Image.Image:
        # Render directly at 1x with FreeType sub-pixel grayscale hinting for maximum serif crispness
        img = Image.new("RGBA", (W, strip_h), (0, 0, 0, 0))
        dr = ImageDraw.Draw(img)
        if wordmark:
            wm_font = fonts["wordmark28"]
            word = captions_cfg["wordmark"]  # "CARILLON"
            tracking = 28.0 * 0.28  # +0.28em = 7.84 px per UX_SPEC T1
            advs = [wm_font.getlength(ch) for ch in word]
            total_w = sum(advs) + tracking * (len(word) - 1)
            cur_x = CX - total_w * 0.5
            wm_y = 278 - 250  # y = 278 on 1080x1920
            wm_col = hex_rgba(wm_color_hex, 1.0)
            for idx_c, ch in enumerate(word):
                dr.text((cur_x, wm_y), ch, font=wm_font, fill=wm_col)
                cur_x += advs[idx_c] + tracking
            # Flanking 36x1 px engraved horizontal bronze rules (16 px gap)
            rule_y = wm_y + 14
            rule_col = hex_rgba(wm_color_hex, 0.46)
            lx1 = int(round(CX - total_w * 0.5 - 16))
            rx0 = int(round(CX + total_w * 0.5 + 16))
            dr.rectangle((lx1 - 36, rule_y, lx1, rule_y + 1), fill=rule_col)
            dr.rectangle((rx0, rule_y, rx0 + 36, rule_y + 1), fill=rule_col)

        fnt = fonts[font_key]
        col = hex_rgba(color_hex, 1.0)
        for i, line in enumerate(lines):
            bb = fnt.getbbox(line)
            lw = bb[2] - bb[0]
            lx = CX - lw * 0.5 - bb[0]
            ly = (y1_top - 250) + i * line_gap
            dr.text((lx, ly), line, font=fnt, fill=col)
        return img

    strips["beat1"] = make_two_line_strip(
        captions_cfg["beat1Lines"],
        "hook60",
        "#F3ECE0",
        y1_top=296,
        line_gap=72,
    )
    strips["beat2a"] = make_two_line_strip(
        captions_cfg["beat2aLines"],
        "body54",
        "#F3ECE0",
        y1_top=302,
        line_gap=66,
    )
    strips["beat3"] = make_two_line_strip(
        captions_cfg["beat3Lines"],
        "body54",
        "#1E1A16",
        y1_top=326,
        line_gap=64,
        wordmark=True,
        wm_color_hex="#6E4D16",
    )
    return strips


def apply_strip_with_alpha(canvas_rgba: Image.Image, strip: Image.Image, alpha: float) -> None:
    if alpha <= 0.002:
        return
    if alpha >= 0.998:
        canvas_rgba.alpha_composite(strip, (0, 250))
        return
    r, g, b, a = strip.split()
    a_mod = a.point(lambda p: int(round(p * alpha)))
    canvas_rgba.alpha_composite(Image.merge("RGBA", (r, g, b, a_mod)), (0, 250))


def world_to_stage_ss(wx: float, wy: float) -> tuple[float, float]:
    sx = CX + wx * SCALE_PX
    sy = CY - wy * SCALE_PX
    return ((sx - STAGE_X0) * SS, (sy - STAGE_Y0) * SS)


def draw_Figure8_compass_rose_midnight(dr: ImageDraw.ImageDraw, pal: dict) -> None:
    cx_s, cy_s = (CX - STAGE_X0) * SS, (CY - STAGE_Y0) * SS
    bp = pal["brassPrimary"]["hex"]
    bs = pal["brassStrong"]["hex"]
    for rr in (8.0, 20.0):
        dr.ellipse((cx_s - rr, cy_s - rr, cx_s + rr, cy_s + rr), outline=hex_rgba(bp, 0.30), width=2)
    for c_ang in (0.0, 0.5 * math.pi, math.pi, 1.5 * math.pi):
        dr.line(
            (cx_s + math.cos(c_ang) * 14.0, cy_s + math.sin(c_ang) * 14.0, cx_s + math.cos(c_ang) * 26.0, cy_s + math.sin(c_ang) * 26.0),
            fill=hex_rgba(bs, 0.34),
            width=2,
        )


def draw_meridian_pulses(dr: ImageDraw.ImageDraw, pulses: list[dict], theme: str, pal: dict) -> None:
    is_day = theme == "daylight"
    c_spark = pal["brassSpark"]["hex"]
    c_strong = pal["brassStrong"]["hex"]
    c_prim = pal["brassPrimary"]["hex"]

    for p in pulses:
        age = p["age"]
        if age < 0.0 or age > 1.15:
            continue
        intensity = p["intensity"]
        attack = smoothstep(0.0, 0.045, age)
        decay = math.exp(-age * 3.35) * (1.0 - smoothstep(0.95, 1.15, age))
        env = attack * decay * intensity
        if env < 0.01:
            continue

        px_s, py_s = world_to_stage_ss(p["worldX"], p["worldY"])

        # 1. Vertical Meridian Wire Shimmer
        sigma_y = (18.0 + 62.0 * math.sqrt(age)) * SS
        for band_w, a_mul, col_h in (
            (18 * SS, 0.16 if not is_day else 0.12, c_strong if not is_day else pal["washAmber"]["hex"]),
            (7 * SS, 0.34 if not is_day else 0.28, c_strong if not is_day else c_spark),
            (3 * SS, 0.85 if not is_day else 0.72, c_spark if not is_day else c_spark),
        ):
            dr.line((px_s, py_s - sigma_y * 0.85, px_s, py_s + sigma_y * 0.85), fill=hex_rgba(col_h, min(1.0, env * a_mul)), width=int(band_w))

        # 2. Concentric Expanding Brass/Bronze Ripple + Harmonic Echo Ring
        r1 = (6.0 + 52.0 * (1.0 - math.exp(-age * 4.2))) * SS
        w1 = max(2, int(round((1.75 - 0.9 * min(1.0, age / 1.15)) * SS * 1.4)))
        a1 = env * (0.82 if not is_day else 0.70)
        col_r1 = c_strong if not is_day else c_strong
        if not is_day:
            dr.ellipse((px_s - r1 - 2, py_s - r1 - 2, px_s + r1 + 2, py_s + r1 + 2), outline=hex_rgba(c_prim, a1 * 0.32), width=w1 + 4)
        dr.ellipse((px_s - r1, py_s - r1, px_s + r1, py_s + r1), outline=hex_rgba(col_r1, min(1.0, a1)), width=w1)

        r2 = r1 * 0.62
        a2 = env * (0.34 if not is_day else 0.38)
        dr.ellipse((px_s - r2, py_s - r2, px_s + r2, py_s + r2), outline=hex_rgba(c_prim, min(1.0, a2)), width=max(1, w1 - 1))

        # 3. 4-Point Brass Glint (first 260ms)
        if age <= 0.28:
            g_env = smoothstep(0.0, 0.025, age) * math.exp(-age * 10.5) * intensity
            if g_env > 0.02:
                arm = (15.0 + 10.0 * (1.0 - math.exp(-age * 14.0))) * SS
                g_col = c_spark if not is_day else c_strong
                dr.line((px_s - arm, py_s, px_s + arm, py_s), fill=hex_rgba(g_col, min(1.0, g_env * 0.88)), width=3)
                dr.line((px_s, py_s - arm, px_s, py_s + arm), fill=hex_rgba(g_col, min(1.0, g_env * 0.88)), width=3)
                dot_r = 3.8 * SS
                dot_col = "#FFF0C8" if not is_day else "#E5C374"
                dr.ellipse((px_s - dot_r, py_s - dot_r, px_s + dot_r, py_s + dot_r), fill=hex_rgba(dot_col, min(1.0, g_env * 0.92)))


def draw_trails(dr: ImageDraw.ImageDraw, trails: list[dict], theme: str, pal: dict) -> None:
    is_day = theme == "daylight"
    spark_rgb = hex_rgb(pal["brassSpark"]["hex"])

    for tr in trails:
        pts = tr["points"]  # list of [wx, wy] from head (index 0) to tail (index N-1)
        n = len(pts)
        if n < 2:
            continue
        base_rgb = hex_rgb(tr["hex"])
        r_body = tr["radiusPx"]
        w_head = (max(1.9, min(3.8, r_body * 0.36)) if not is_day else max(1.6, min(2.9, r_body * 0.28))) * SS
        chime_age = tr.get("lastChimeAge", 999.0)
        has_flash = 0.0 <= chime_age <= 0.90

        # Partition into 16 smooth buckets from tail -> head so brighter head composites cleanly on top
        num_b = min(18, n - 1)
        for b_rev in range(num_b - 1, -1, -1):
            i0 = int(round((b_rev * (n - 1)) / num_b))
            i1 = int(round(((b_rev + 1) * (n - 1)) / num_b))
            if i1 <= i0:
                continue
            s_mid = 0.5 * (i0 + i1) / max(1, n - 1)
            tail_fade = pow(1.0 - s_mid, 1.75)
            base_alpha = (0.66 if not is_day else 0.54) * tail_fade
            width = w_head * (0.24 + 0.76 * pow(1.0 - s_mid, 1.30))

            col_rgb = base_rgb
            if has_flash:
                wave_pos = chime_age * 0.85
                wave_bell = math.exp(-pow((s_mid - wave_pos) / 0.14, 2.0))
                wave_env = smoothstep(0.0, 0.04, chime_age) * math.exp(-chime_age * 2.85)
                flash = wave_bell * wave_env
                if flash > 0.01:
                    width *= 1.0 + 0.48 * flash
                    col_rgb = mix_rgb(base_rgb, spark_rgb, flash * (0.72 if not is_day else 0.60))
                    base_alpha = min(0.95, base_alpha + flash * (0.38 if not is_day else 0.30) * tail_fade)

            if base_alpha < 0.015:
                continue

            seg_pts = [world_to_stage_ss(pts[k][0], pts[k][1]) for k in range(i0, i1 + 1)]
            w_int = max(1, int(round(width)))
            if not is_day and w_int >= 3:
                # Soft luminous Midnight silk halo
                dr.line(seg_pts, fill=(col_rgb[0], col_rgb[1], col_rgb[2], int(round(base_alpha * 0.30 * 255))), width=w_int + 4, joint="curve")
            dr.line(seg_pts, fill=(col_rgb[0], col_rgb[1], col_rgb[2], int(round(base_alpha * 255))), width=w_int, joint="curve")


def draw_comet_tails(dr: ImageDraw.ImageDraw, body: dict, theme: str, pal: dict) -> None:
    is_day = theme == "daylight"
    wx, wy = body["x"], body["y"]
    vx, vy = body["vx"], body["vy"]
    dist = max(0.32, math.hypot(wx, wy))
    dir_ix, dir_iy = wx / dist, wy / dist
    v_mag = math.hypot(vx, vy)
    if v_mag > 1e-4:
        dx_raw = 0.74 * dir_ix - 0.26 * (vx / v_mag)
        dy_raw = 0.74 * dir_iy - 0.26 * (vy / v_mag)
        d_len = max(1e-6, math.hypot(dx_raw, dy_raw))
        dir_dx, dir_dy = dx_raw / d_len, dy_raw / d_len
    else:
        dir_dx, dir_dy = dir_ix, dir_iy

    activity = max(0.42, min(2.15, pow(1.45 / max(dist, 0.38), 1.30)))
    l_ion = max(28.0, min(128.0, 56.0 * activity)) * SS
    l_dust = max(22.0, min(96.0, 42.0 * activity)) * SS
    r_nuc = body["radiusPx"] * SS
    bx, by = world_to_stage_ss(wx, wy)

    c_arch = pal["archetypes"][4]
    ion_h = hex_rgb(c_arch["ionHead"]["hex"] if not is_day else c_arch["ion"]["hex"])
    ion_t = hex_rgb(c_arch["ionTail"]["hex"] if not is_day else c_arch["ion"]["hex"])
    dust_h = hex_rgb(c_arch["dustHead"]["hex"] if not is_day else c_arch["dust"]["hex"])
    dust_t = hex_rgb(c_arch["dustTail"]["hex"] if not is_day else c_arch["dust"]["hex"])

    # Draw layered translucent slices from base to tip for smooth longitudinal gradient
    steps = 14
    for tail_kind in ("dust", "ion"):
        t_len = l_dust if tail_kind == "dust" else l_ion
        dx_t = dir_dx if tail_kind == "dust" else dir_ix
        dy_t = -dir_dy if tail_kind == "dust" else -dir_iy  # screen +y is down!
        px_n, py_n = -dy_t, dx_t
        c0 = dust_h if tail_kind == "dust" else ion_h
        c1 = dust_t if tail_kind == "dust" else ion_t
        a_peak = (0.42 if tail_kind == "dust" else 0.56) * min(activity, 1.35) * (0.78 if is_day else 1.0)

        for s_i in range(steps):
            u0 = s_i / float(steps)
            u1 = (s_i + 1) / float(steps)
            um = 0.5 * (u0 + u1)
            w0 = r_nuc * ((0.90 + 4.0 * pow(u0, 1.15)) if tail_kind == "dust" else (0.60 + 2.2 * u0))
            w1 = r_nuc * ((0.90 + 4.0 * pow(u1, 1.15)) if tail_kind == "dust" else (0.60 + 2.2 * u1))
            al = a_peak * pow(1.0 - um, 1.75)
            if al < 0.012:
                continue
            col = mix_rgb(c0, c1, um)
            x0, y0 = bx + dx_t * (t_len * u0), by + dy_t * (t_len * u0)
            x1, y1 = bx + dx_t * (t_len * u1), by + dy_t * (t_len * u1)
            poly = [
                (x0 + px_n * w0, y0 + py_n * w0),
                (x1 + px_n * w1, y1 + py_n * w1),
                (x1 - px_n * w1, y1 - py_n * w1),
                (x0 - px_n * w0, y0 - py_n * w0),
            ]
            dr.polygon(poly, fill=(col[0], col[1], col[2], int(round(al * 255))))


def draw_planet_with_rings(stage_img: Image.Image, body: dict, has_central_star: bool, theme: str, pal: dict) -> None:
    is_day = theme == "daylight"
    r_css = body["radiusPx"]
    r_ss = r_css * SS
    has_rings = body["hasRings"]
    arch = body["archetype"]
    triad_idx = body["triadIndex"]
    wx, wy = body["x"], body["y"]
    bx_s, by_s = world_to_stage_ss(wx, wy)

    pad = int(math.ceil(r_ss * (2.85 if has_rings else 2.10)))
    sz = pad * 2
    loc = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
    ldr = ImageDraw.Draw(loc)
    c0 = float(pad)

    # Light direction in screen space (+y down)
    if has_central_star:
        dist = max(1e-4, math.hypot(-wx, -wy))
        lx_s = (-wx) / dist
        ly_s = (wy) / dist  # since screenY = CY - wy*scale, vector from body to star in screen Y is +wy!
    else:
        # Gentle studio upper-left lantern light for Figure-8 Waltz
        lx_s, ly_s = -0.55, -0.55

    roll = -22.0 * math.pi / 180.0  # screen tilt

    def draw_ring_half(is_front: bool) -> None:
        ring_tok = pal["rings"]
        ring_layer = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
        rdr = ImageDraw.Draw(ring_layer)
        # In unrotated local frame around c0, upper half [180..360] is back-arc, lower half [0..180] is front-arc
        start_deg, end_deg = (0, 180) if is_front else (180, 360)
        bands = [
            (1.37 * r_ss, max(2, int(round(0.14 * r_ss))), ring_tok["cRing"]["hex"], ring_tok["cAlpha"]),
            (1.585 * r_ss, max(3, int(round(0.28 * r_ss))), ring_tok["bRing"]["hex"], ring_tok["bAlpha"]),
            # Cassini gap [1.73..1.84] left crisply open!
            (2.10 * r_ss, max(3, int(round(0.50 * r_ss))), ring_tok["aRing"]["hex"], ring_tok["aAlpha"]),
        ]
        for rx_e, lw_e, col_h, al_e in bands:
            ry_e = rx_e * 0.342
            rdr.arc((c0 - rx_e, c0 - ry_e, c0 + rx_e, c0 + ry_e), start=start_deg, end=end_deg, fill=hex_rgba(col_h, al_e), width=lw_e)
        if is_day:
            edge_h = ring_tok["edgeInk"]["hex"]
            for rx_edge in (1.44 * r_ss, 1.73 * r_ss, 2.35 * r_ss):
                ry_edge = rx_edge * 0.342
                rdr.arc((c0 - rx_edge, c0 - ry_edge, c0 + rx_edge, c0 + ry_edge), start=start_deg, end=end_deg, fill=hex_rgba(edge_h, 0.42), width=1)
        rot_deg = 22.0  # CCW rotation in PIL
        ring_rot = ring_layer.rotate(rot_deg, resample=Image.Resampling.BICUBIC, center=(c0, c0))
        loc.alpha_composite(ring_rot)

    if has_rings:
        draw_ring_half(is_front=False)

    # Soft exterior atmospheric / triad lantern halo
    if triad_idx >= 0:
        t_hex = pal["triad"][triad_idx]["hex"]
        for hr_m, ha in ((1.85, 0.10 if not is_day else 0.08), (1.42, 0.22 if not is_day else 0.14)):
            hr = r_ss * hr_m
            ldr.ellipse((c0 - hr, c0 - hr, c0 + hr, c0 + hr), fill=hex_rgba(t_hex, ha))
    elif arch == 4:
        coma_h = pal["archetypes"][4]["comaOuter"]["hex"] if not is_day else pal["archetypes"][4]["comaWash"]["hex"]
        for hr_m, ha in ((2.35, 0.14), (1.65, 0.30)):
            hr = r_ss * hr_m
            ldr.ellipse((c0 - hr, c0 - hr, c0 + hr, c0 + hr), fill=hex_rgba(coma_h, ha))
    elif not is_day:
        rim_h = pal["archetypes"][arch]["rim"]["hex"]
        hr = r_ss * 1.24
        ldr.ellipse((c0 - hr, c0 - hr, c0 + hr, c0 + hr), fill=hex_rgba(rim_h, 0.16))

    # Ray-shaded sphere disc (sz_disc ~ 24..56 px -> < 0.3ms exact per-pixel 3D normal shading!)
    ri = int(math.ceil(r_ss + 2))
    d_sz = ri * 2
    s_buf = bytearray(d_sz * d_sz * 4)
    seed = body.get("seed", 11.0)

    # Resolve surface palette
    a_tok = pal["archetypes"][arch]
    triad_rgb = hex_rgb(pal["triad"][triad_idx]["hex"]) if triad_idx >= 0 else None
    rim_rgb = hex_rgb(a_tok["rim"]["hex"]) if not is_day else (0, 0, 0)
    night_rgb = hex_rgb(a_tok["night"]["hex"]) if not is_day else (40, 32, 24)
    ink_rgb = hex_rgb(a_tok["ink"]["hex"]) if is_day else (0, 0, 0)

    if arch == 0:
        c_o1, c_o2 = hex_rgb(a_tok["oceanDeep"]["hex"]), hex_rgb(a_tok["oceanMid"]["hex"])
        c_l1, c_l2 = hex_rgb(a_tok["landLow"]["hex"]), hex_rgb(a_tok["landHigh"]["hex"])
        c_cl = hex_rgb(a_tok["cloud"]["hex"])
    elif arch == 1:
        c_cr, c_oc, c_si, c_po = hex_rgb(a_tok["cream"]["hex"]), hex_rgb(a_tok["ochre"]["hex"]), hex_rgb(a_tok["sienna"]["hex"]), hex_rgb(a_tok["pole"]["hex"])
    elif arch == 2:
        c_ch, c_rb, c_po = hex_rgb(a_tok["champagne"]["hex"]), hex_rgb(a_tok["roseBrass"]["hex"]), hex_rgb(a_tok["pole"]["hex"])
    elif arch == 3:
        c_ba, c_fr, c_fc = hex_rgb(a_tok["base"]["hex"]), hex_rgb(a_tok["frost"]["hex"]), hex_rgb(a_tok["fracture"]["hex"])
    else:
        c_nu = hex_rgb(a_tok["nucleus"]["hex"])
        c_ci = hex_rgb(a_tok["comaInner"]["hex"] if not is_day else a_tok["comaWash"]["hex"])

    s_idx = 0
    for py in range(d_sz):
        ny = (py - ri + 0.5) / r_ss
        for px in range(d_sz):
            nx = (px - ri + 0.5) / r_ss
            r2 = nx * nx + ny * ny
            r = math.sqrt(r2)
            if r > 1.06:
                s_idx += 4
                continue
            disc = 1.0 - smoothstep(0.95, 1.05, r)
            nz = math.sqrt(max(0.0, 1.0 - min(1.0, r2)))

            # Surface albedo
            if triad_rgb is not None:
                band = 0.5 + 0.35 * math.sin(ny * 5.2 + nx * 2.1 + seed)
                albedo = mix_rgb(triad_rgb, (255, 248, 232) if not is_day else mix_rgb(triad_rgb, (248, 242, 228), 0.42), band * 0.42)
            elif arch == 0:
                h = 0.5 + 0.32 * math.sin(nx * 3.4 + seed) * math.cos(ny * 3.1 - seed * 0.5) + 0.18 * math.cos((nx + ny) * 5.5 + seed)
                ocean = mix_rgb(c_o1, c_o2, smoothstep(0.25, 0.55, h))
                land = mix_rgb(c_l1, c_l2, smoothstep(0.52, 0.80, h))
                albedo = mix_rgb(ocean, land, smoothstep(0.50, 0.58, h))
                cl = smoothstep(0.62, 0.84, 0.5 + 0.5 * math.sin(nx * 5.2 - ny * 6.4 + seed * 1.3))
                albedo = mix_rgb(albedo, c_cl, cl * 0.35)
            elif arch == 1:
                yb = ny * 0.96 + nx * 0.22 + 0.06 * math.sin(nx * 5.0 + seed)
                b = 0.5 + 0.30 * math.sin(yb * 13.0 + seed) + 0.18 * math.cos(yb * 24.0)
                albedo = mix_rgb(c_si, c_oc, smoothstep(0.18, 0.52, b))
                albedo = mix_rgb(albedo, c_cr, smoothstep(0.52, 0.84, b))
                albedo = mix_rgb(albedo, c_po, smoothstep(0.64, 0.96, abs(yb)))
            elif arch == 2:
                yb = ny * 0.95 + nx * 0.25
                b = 0.5 + 0.35 * math.sin(yb * 9.5 + seed) + 0.12 * math.sin(yb * 18.5 + 1.1)
                albedo = mix_rgb(c_rb, c_ch, smoothstep(0.22, 0.78, b))
                albedo = mix_rgb(albedo, c_po, smoothstep(0.68, 0.98, abs(yb)))
            elif arch == 3:
                bv = 0.5 + 0.5 * math.sin(nx * 3.0 + ny * 2.8 + seed)
                albedo = mix_rgb(c_ba, c_fr, smoothstep(0.35, 0.72, bv))
                vein = pow(1.0 - min(1.0, abs(math.sin(nx * 4.8 - ny * 4.2 + seed))), 5.0)
                albedo = mix_rgb(albedo, c_fc, vein * 0.45)
            else:
                albedo = mix_rgb(c_nu, c_ci, smoothstep(0.25, 0.95, r))

            # Terminator illumination
            ndotl = nx * (lx_s * 0.92) + ny * (ly_s * 0.92) + nz * 0.39
            diff = smoothstep(-0.22, 0.86, ndotl)
            if triad_rgb is not None or arch == 4:
                diff = max(diff, 0.58 if not is_day else 0.52)

            if not is_day:
                lit_r = albedo[0] * (0.12 + 0.88 * diff) + night_rgb[0] * (1.0 - diff) * 0.32
                lit_g = albedo[1] * (0.12 + 0.88 * diff) + night_rgb[1] * (1.0 - diff) * 0.32
                lit_b = albedo[2] * (0.12 + 0.88 * diff) + night_rgb[2] * (1.0 - diff) * 0.32
                fres = pow(1.0 - nz, 2.7) * (0.22 + 0.78 * smoothstep(-0.30, 0.45, ndotl)) * 0.62
                lit_r += rim_rgb[0] * fres
                lit_g += rim_rgb[1] * fres
                lit_b += rim_rgb[2] * fres
                col = (max(0, min(255, int(round(lit_r)))), max(0, min(255, int(round(lit_g)))), max(0, min(255, int(round(lit_b)))))
            else:
                sh = 0.42 + 0.58 * diff
                col = (int(round(albedo[0] * sh)), int(round(albedo[1] * sh)), int(round(albedo[2] * sh)))
                # Crisp Daylight iron-gall ink contour ring at r = 1.0 (SHADER_ART_DIRECTION §4.4.2)
                contour = 1.0 - smoothstep(0.0, 0.13, abs(r - 0.94))
                if contour > 0.01:
                    col = mix_rgb(col, ink_rgb, contour * 0.82)

            s_buf[s_idx] = col[0]
            s_buf[s_idx + 1] = col[1]
            s_buf[s_idx + 2] = col[2]
            s_buf[s_idx + 3] = max(0, min(255, int(round(disc * 255.0))))
            s_idx += 4

    sphere_img = Image.frombytes("RGBA", (d_sz, d_sz), bytes(s_buf))
    loc.alpha_composite(sphere_img, (int(round(c0 - ri)), int(round(c0 - ri))))

    if has_rings:
        draw_ring_half(is_front=True)

    dst_x = int(round(bx_s - c0))
    dst_y = int(round(by_s - c0))
    # Clip-safe composite onto stage_img
    stage_img.alpha_composite(loc, (dst_x, dst_y))


def draw_sling_overlay(dr: ImageDraw.ImageDraw, frame_1x: Image.Image, sling: dict, fonts: dict, pal: dict, t_sec: float) -> None:
    alpha = sling.get("alpha", 1.0)
    if alpha <= 0.01:
        return
    c_strong = pal["brassStrong"]["hex"]  # #E8C987
    c_spark = pal["brassSpark"]["hex"]    # #FFF0C8
    c_prim = pal["brassPrimary"]["hex"]   # #D4AF6A

    ox_s, oy_s = world_to_stage_ss(sling["origin"][0], sling["origin"][1])
    dx_s, dy_s = world_to_stage_ss(sling["drag"][0], sling["drag"][1])

    # 1. Placement reticle + ghost comet preview disc at origin (active pre-release)
    if not sling.get("released", False):
        rr = 8.0 * SS
        dr.ellipse((ox_s - rr, oy_s - rr, ox_s + rr, oy_s + rr), outline=hex_rgba(c_strong, 0.86 * alpha), width=3)
        gr = 4.6 * SS
        dr.ellipse((ox_s - gr, oy_s - gr, ox_s + gr, oy_s + gr), fill=hex_rgba("#E8DFC8", 0.72 * alpha))

        # Tension pull cord + 22px speed notches + directional launch chevron
        dr.line((ox_s, oy_s, dx_s, dy_s), fill=hex_rgba(c_strong, 0.78 * alpha), width=3)
        cord_vx, cord_vy = dx_s - ox_s, dy_s - oy_s
        cord_len = math.hypot(cord_vx, cord_vy)
        if cord_len > 8.0:
            ux, uy = cord_vx / cord_len, cord_vy / cord_len
            px_n, py_n = -uy, ux
            step_px = 22.0 * SS
            d_cur = step_px
            while d_cur < cord_len - 8.0:
                nx = ox_s + ux * d_cur
                ny = oy_s + uy * d_cur
                dr.line((nx - px_n * 4 * SS, ny - py_n * 4 * SS, nx + px_n * 4 * SS, ny + py_n * 4 * SS), fill=hex_rgba(c_prim, 0.75 * alpha), width=2)
                d_cur += step_px
            # Launch chevron on opposite side of origin (throw direction)
            lx_h = ox_s - ux * (14.0 * SS)
            ly_h = oy_s - uy * (14.0 * SS)
            ch_sz = 6.0 * SS
            dr.line(
                (lx_h + ux * ch_sz + px_n * ch_sz * 0.75, ly_h + uy * ch_sz + py_n * ch_sz * 0.75, lx_h, ly_h, lx_h + ux * ch_sz - px_n * ch_sz * 0.75, ly_h + uy * ch_sz - py_n * ch_sz * 0.75),
                fill=hex_rgba(c_spark, 0.90 * alpha),
                width=3,
            )

    # 2. 180-step Flowing Dashed Brass Trajectory Preview Arc
    pts_w = sling["points"]
    if len(pts_w) >= 2:
        pts_s = [world_to_stage_ss(pt[0], pt[1]) for pt in pts_w]
        dash_len = 7.0 * SS
        gap_len = 5.5 * SS
        period = dash_len + gap_len
        flow = (t_sec * 18.0 * SS) % period
        cum = 0.0
        n_pts = len(pts_s)
        for i in range(n_pts - 1):
            x0, y0 = pts_s[i]
            x1, y1 = pts_s[i + 1]
            seg = math.hypot(x1 - x0, y1 - y0)
            if seg < 0.5:
                continue
            ph = (cum - flow) % period
            if ph < dash_len:
                fade = 0.88 * (1.0 - 0.60 * (i / max(1.0, n_pts - 1.0))) * alpha
                if fade > 0.02:
                    dr.line((x0, y0, x1, y1), fill=hex_rgba(c_strong, fade), width=3)
            cum += seg

    # 3. Perihelion (filled #FFF0C8 diamond) & Aphelion (hollow #D4AF6A diamond) markers
    if sling.get("perihelion"):
        px_p, py_p = world_to_stage_ss(sling["perihelion"][0], sling["perihelion"][1])
        dp = 5.2 * SS
        dr.polygon([(px_p, py_p - dp), (px_p + dp, py_p), (px_p, py_p + dp), (px_p - dp, py_p)], fill=hex_rgba(c_spark, 0.92 * alpha))
    if sling.get("aphelion"):
        ax_p, ay_p = world_to_stage_ss(sling["aphelion"][0], sling["aphelion"][1])
        da = 5.6 * SS
        dr.polygon([(ax_p, ay_p - da), (ax_p + da, ay_p), (ax_p, ay_p + da), (ax_p - da, ay_p)], fill=hex_rgba("#0A101F", 0.90 * alpha))
        dr.line((ax_p, ay_p - da, ax_p + da, ay_p, ax_p, ay_p + da, ax_p - da, ay_p, ax_p, ay_p - da), fill=hex_rgba(c_prim, 0.85 * alpha), width=2)

def draw_sling_pill_badge(frame_1x: Image.Image, sling: dict, fonts: dict, pal: dict) -> None:
    alpha = sling.get("alpha", 1.0)
    if alpha <= 0.01 or sling.get("released", False):
        return
    c_strong = pal["brassStrong"]["hex"]
    c_prim = pal["brassPrimary"]["hex"]
    fnt = fonts["badge26"]
    note_txt = sling["note"]
    dot_txt = " · "
    shape_txt = sling["shapeLabel"]
    w_note = fnt.getlength(note_txt)
    w_dot = fnt.getlength(dot_txt)
    w_shape = fnt.getlength(shape_txt)
    glyph_w = 22
    pad_x = 18
    pill_h = 48
    pill_w = int(round(pad_x * 2 + glyph_w + 10 + w_note + w_dot + w_shape))

    drag_1x_x = CX + sling["drag"][0] * SCALE_PX
    drag_1x_y = CY - sling["drag"][1] * SCALE_PX
    bx0 = int(round(max(88.0, min(880.0 - pill_w, drag_1x_x - pill_w * 0.5))))
    by0 = int(round(max(500.0, min(1410.0, drag_1x_y + 34.0))))

    pill = Image.new("RGBA", (pill_w + 4, pill_h + 4), (0, 0, 0, 0))
    pdr = ImageDraw.Draw(pill)
    pdr.rounded_rectangle(
        (1, 1, pill_w + 1, pill_h + 1),
        radius=24,
        fill=(15, 23, 41, int(round(0.92 * alpha * 255))),
        outline=hex_rgba(c_prim, 0.38 * alpha),
        width=1,
    )
    ecc = min(0.95, max(0.0, sling.get("eccentricity", 0.6)))
    gx_c = 1 + pad_x + glyph_w * 0.5
    gy_c = 1 + pill_h * 0.5
    rx_g = 9.0
    ry_g = max(3.5, rx_g * math.sqrt(max(0.05, 1.0 - ecc * ecc)))
    pdr.ellipse((gx_c - rx_g, gy_c - ry_g, gx_c + rx_g, gy_c + ry_g), outline=hex_rgba(c_strong, 0.92 * alpha), width=2)

    tx = 1 + pad_x + glyph_w + 10
    bb_t = fnt.getbbox(note_txt + shape_txt)
    ty = 1 + (pill_h - (bb_t[3] - bb_t[1])) * 0.5 - bb_t[1]
    pdr.text((tx, ty), note_txt, font=fnt, fill=hex_rgba(c_prim, alpha))
    pdr.text((tx + w_note, ty), dot_txt, font=fnt, fill=hex_rgba("#C9C1B3", alpha))
    pdr.text((tx + w_note + w_dot, ty), shape_txt, font=fnt, fill=hex_rgba("#F3ECE0", alpha))
    frame_1x.alpha_composite(pill, (bx0, by0))


def caption_alpha(frame_idx: int, f_start: int, f_end: int, ramp_frames: int = 9) -> float:
    if frame_idx < f_start or frame_idx > f_end:
        return 0.0
    if frame_idx < f_start + ramp_frames:
        return ease_out_horological((frame_idx - f_start + 1) / float(ramp_frames))
    if frame_idx > f_end - ramp_frames:
        return 1.0 - ease_in_horological((frame_idx - (f_end - ramp_frames)) / float(ramp_frames))
    return 1.0


def main() -> None:
    if len(sys.argv) < 5:
        print("Usage: render_frames.py <timeline.json> <audio.wav> <out.mp4> <keyframes_dir>", file=sys.stderr)
        sys.exit(1)

    timeline_path = Path(sys.argv[1])
    wav_path = Path(sys.argv[2])
    mp4_path = Path(sys.argv[3])
    kf_dir = Path(sys.argv[4])
    mp4_path.parent.mkdir(parents=True, exist_ok=True)
    kf_dir.mkdir(parents=True, exist_ok=True)

    with timeline_path.open("r", encoding="utf-8") as fh:
        spec = json.load(fh)

    pal_mn = spec["palettes"]["midnight"]
    pal_dl = spec["palettes"]["daylight"]
    ring_radii = spec["ringRadii"]
    r_star_px = spec["starRadiusPx"]
    frames = spec["frames"]
    captions_cfg = spec["captions"]

    fonts = load_fonts()
    mn_plate = build_midnight_backdrop(pal_mn, ring_radii)
    dl_plate = build_daylight_backdrop(pal_dl, ring_radii)
    mn_sun = build_midnight_sun_sprite(pal_mn, r_star_px)
    strips = build_caption_strips(fonts, captions_cfg)

    # Keyframe map (exact 60fps integer frames)
    kf_map = {
        114: kf_dir / "kf1_1900ms.png",
        264: kf_dir / "kf2_4400ms.png",
        510: kf_dir / "kf3_8500ms.png",
        663: kf_dir / "kf4_11050ms.png",
        840: kf_dir / "kf5_14000ms.png",
    }

    ffmpeg_cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{W}x{H}",
        "-r",
        "60",
        "-i",
        "pipe:0",
        "-i",
        str(wav_path),
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-crf",
        "17",
        "-pix_fmt",
        "yuv420p",
        "-profile:v",
        "high",
        "-level",
        "4.2",
        "-r",
        "60",
        "-fps_mode",
        "cfr",
        "-c:a",
        "aac",
        "-b:a",
        "256k",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-shortest",
        "-movflags",
        "+faststart",
        str(mp4_path),
    ]

    proc = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None

    saved_kfs: list[tuple[str, Image.Image]] = []

    for f_idx, fr in enumerate(frames):
        theme = fr["theme"]
        is_day = theme == "daylight"
        pal = pal_dl if is_day else pal_mn
        canvas = (dl_plate if is_day else mn_plate).copy().convert("RGBA")

        # 2x supersampled stage layer (840x840 -> 1680x1680)
        stage_ss = Image.new("RGBA", (STAGE_W * SS, STAGE_H * SS), (0, 0, 0, 0))
        sdr = ImageDraw.Draw(stage_ss)

        has_star = fr["starCount"] > 0
        if not has_star and not is_day:
            draw_Figure8_compass_rose_midnight(sdr, pal)

        # Pass 2/3: Trails + Meridian Ripples
        draw_trails(sdr, fr["trails"], theme, pal)
        draw_meridian_pulses(sdr, fr["pulses"], theme, pal)

        # Pass 4: Sling Preview (Beat 2A)
        sling = fr.get("sling")
        if sling:
            draw_sling_overlay(sdr, canvas, sling, fonts, pal, fr["tSec"])

        # Pass 6: Comet Tails
        for b in fr["bodies"]:
            if not b["isStar"] and b["archetype"] == 4:
                draw_comet_tails(sdr, b, theme, pal)

        # Pass 8: Shaded Planets & Tilted Cassini Rings
        for b in fr["bodies"]:
            if not b["isStar"]:
                draw_planet_with_rings(stage_ss, b, has_star, theme, pal)

        stage_1x = stage_ss.resize((STAGE_W, STAGE_H), Image.Resampling.LANCZOS)
        canvas.alpha_composite(stage_1x, (STAGE_X0, STAGE_Y0))

        # Pass 5/7: Central Golden Sun + Corona (Shots 1 & 2A)
        if has_star and not is_day:
            sun_x = int(round(CX + fr["starPos"][0] * SCALE_PX - mn_sun.width * 0.5))
            sun_y = int(round(CY - fr["starPos"][1] * SCALE_PX - mn_sun.height * 0.5))
            canvas.alpha_composite(mn_sun, (sun_x, sun_y))

        # Composite floating sling pill badge ABOVE stage & sun (UX_SPEC §5.1 z-order)
        if sling:
            draw_sling_pill_badge(canvas, sling, fonts, pal)

        # Upper Safe-Band Captions (SL-D1 & SL-D2)
        # Beat 1: frames 9..171 (0.15s..2.85s) -> full 1.0 across 18..162 (incl. KF1 f=114)
        a_b1 = caption_alpha(f_idx, 9, 171, 9)
        if a_b1 > 0.0:
            apply_strip_with_alpha(canvas, strips["beat1"], a_b1)

        # Beat 2A: frames 189..411 (3.15s..6.85s) -> full 1.0 across 198..402 (incl. KF2 f=264)
        a_b2 = caption_alpha(f_idx, 189, 411, 9)
        if a_b2 > 0.0:
            apply_strip_with_alpha(canvas, strips["beat2a"], a_b2)

        # Beat 3: frames 678..891 (11.30s..14.85s) -> absent on KF4 f=663, full 1.0 on KF5 f=840
        a_b3 = caption_alpha(f_idx, 678, 891, 9)
        if a_b3 > 0.0:
            apply_strip_with_alpha(canvas, strips["beat3"], a_b3)

        rgb_frame = canvas.convert("RGB")
        proc.stdin.write(rgb_frame.tobytes())

        if f_idx in kf_map:
            saved_kfs.append((kf_map[f_idx].name, rgb_frame.copy()))

    proc.stdin.close()
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ffmpeg exited with code {rc}")

    # Extract the 5 canonical 1080x1920 review keyframes directly from the encoded H.264 MP4
    # so Argus & Cerberus inspect actual post-encode YUV420P frames!
    kf_specs = [
        (114, "kf1_1900ms.png"),
        (264, "kf2_4400ms.png"),
        (510, "kf3_8500ms.png"),
        (663, "kf4_11050ms.png"),
        (840, "kf5_14000ms.png"),
    ]
    phone_thumbs: list[Image.Image] = []
    for frame_num, fname in kf_specs:
        out_p = kf_dir / fname
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(mp4_path),
                "-vf",
                f"select=eq(n\\,{frame_num})",
                "-frames:v",
                "1",
                str(out_p),
            ],
            check=True,
        )
        im_kf = Image.open(out_p).convert("RGB")
        assert im_kf.size == (W, H), f"Unexpected keyframe size {im_kf.size} for {fname}"
        phone_thumbs.append(im_kf.resize((390, 693), Image.Resampling.LANCZOS))

    # Build a 5-up phone-dimension (390x693 each, <= 6.7" logical display scale) contact sheet for self-check & Argus convenience
    pad_s = 16
    sheet_w = pad_s + 5 * (390 + pad_s)
    sheet_h = 693 + 2 * pad_s
    sheet = Image.new("RGB", (sheet_w, sheet_h), (18, 20, 28))
    for i, th in enumerate(phone_thumbs):
        sheet.paste(th, (pad_s + i * (390 + pad_s), pad_s))
    sheet.save(kf_dir / "phone_contact_sheet_390x693.png")


if __name__ == "__main__":
    main()
