#!/usr/bin/env python3
"""Generate the launcher icon procedurally (no image libraries required).

Draws a golden-hour sky, a setting sun with horizontal bands, a dark
silhouette skyline and a road vanishing toward the sun. Writes PNGs for the
Android drawable folders and a web favicon.
"""
import math
import os
import struct
import sys
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def png_bytes(w, h, rows):
    raw = b"".join(b"\x00" + bytes(r) for r in rows)

    def chunk(tag, data):
        c = tag + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def lerp(a, b, t):
    return a + (b - a) * t


def mix(c1, c2, t):
    return tuple(lerp(a, b, t) for a, b in zip(c1, c2))


# Deterministic skyline (heights as fraction of icon size).
SKYLINE = [0.10, 0.18, 0.14, 0.26, 0.21, 0.33, 0.16, 0.12, 0.24, 0.29, 0.15, 0.20, 0.11, 0.17]


def shade(u, v):
    """Return RGBA (0..1) for normalized coords u,v in [0,1], v down."""
    # Rounded-square mask.
    r = 0.22
    dx = max(abs(u - 0.5) - (0.5 - r), 0.0)
    dy = max(abs(v - 0.5) - (0.5 - r), 0.0)
    if math.hypot(dx, dy) > r:
        return (0, 0, 0, 0)

    horizon = 0.62
    # Sky gradient: deep indigo -> magenta -> amber at horizon.
    if v < horizon:
        t = v / horizon
        if t < 0.55:
            col = mix((0.10, 0.08, 0.25), (0.55, 0.16, 0.42), t / 0.55)
        else:
            col = mix((0.55, 0.16, 0.42), (1.0, 0.58, 0.22), (t - 0.55) / 0.45)
        # Sun.
        sx, sy, sr = 0.5, 0.47, 0.20
        d = math.hypot(u - sx, v - sy)
        if d < sr:
            band = (v - (sy - sr)) / (2 * sr)
            cut = band > 0.55 and int((v * 60)) % 3 == 0
            if not cut:
                col = mix((1.0, 0.92, 0.45), (1.0, 0.42, 0.30), max(0.0, band))
        else:
            glow = max(0.0, 1.0 - (d - sr) / 0.25)
            col = mix(col, (1.0, 0.7, 0.4), glow * 0.35)
        # Skyline silhouette.
        idx = int(u * len(SKYLINE))
        idx = min(idx, len(SKYLINE) - 1)
        if v > horizon - SKYLINE[idx]:
            col = (0.09, 0.07, 0.16)
            # Lit windows.
            wx = (u * 70) % 1.0
            wy = (v * 90) % 1.0
            if wx < 0.35 and wy < 0.4 and (int(u * 70) * 7 + int(v * 90) * 3) % 5 == 0:
                col = (1.0, 0.78, 0.4)
        return col + (1.0,)
    # Ground + road in perspective.
    t = (v - horizon) / (1 - horizon)
    half = lerp(0.015, 0.42, t)
    col = mix((0.12, 0.09, 0.18), (0.05, 0.04, 0.08), t)
    if abs(u - 0.5) < half:
        col = mix((0.22, 0.18, 0.28), (0.16, 0.14, 0.2), t)
        # Edge lines.
        if abs(abs(u - 0.5) - half * 0.92) < half * 0.04:
            col = (1.0, 0.85, 0.5)
        # Center dashes.
        if abs(u - 0.5) < half * 0.04 and math.sin(1.0 / max(t, 0.02) * 2.2) > 0:
            col = (1.0, 0.95, 0.85)
    return col + (1.0,)


def render(size, ss=3):
    rows = []
    for y in range(size):
        row = []
        for x in range(size):
            acc = [0.0, 0.0, 0.0, 0.0]
            for sy in range(ss):
                for sx in range(ss):
                    c = shade((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size)
                    a = c[3]
                    acc[0] += c[0] * a
                    acc[1] += c[1] * a
                    acc[2] += c[2] * a
                    acc[3] += a
            n = ss * ss
            a = acc[3] / n
            if a > 0:
                rgb = [min(255, int(acc[i] / acc[3] * 255 + 0.5)) for i in range(3)]
            else:
                rgb = [0, 0, 0]
            row.extend(rgb + [int(a * 255 + 0.5)])
        rows.append(row)
    return png_bytes(size, size, rows)


def main():
    targets = [
        (os.path.join(ROOT, "android", "res", "drawable-xxxhdpi", "icon.png"), 192),
        (os.path.join(ROOT, "android", "res", "drawable-xhdpi", "icon.png"), 96),
        (os.path.join(ROOT, "android", "res", "drawable", "icon.png"), 48),
        (os.path.join(ROOT, "web", "icon.png"), 192),
    ]
    for path, size in targets:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(render(size))
        print("wrote", os.path.relpath(path, ROOT), size)


if __name__ == "__main__":
    sys.exit(main())
