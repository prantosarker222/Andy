"""Generate a crisp multi-resolution Windows .ico for Andy (pure Python stdlib)."""
from __future__ import annotations

import math
import os
import struct
import zlib
from pathlib import Path


def make_png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def render_andy_rgba(size: int) -> bytes:
    # Supersample 2x for smooth anti-aliased edges
    ss = 2
    hi = size * ss
    raw_hi = []
    cx = (hi - 1) / 2.0
    cy = (hi - 1) / 2.0
    radius = hi * 0.455
    corner = hi * 0.23
    half_box = hi * 0.44

    for y in range(hi):
        row = []
        for x in range(hi):
            # Rounded-square SDF for modern Windows 11 app icon look
            dx = abs(x - cx) - (half_box - corner)
            dy = abs(y - cy) - (half_box - corner)
            outside = math.hypot(max(dx, 0.0), max(dy, 0.0)) + min(max(dx, dy), 0.0) - corner

            if outside > 1.0:
                row.append((0.0, 0.0, 0.0, 0.0))
                continue

            alpha = max(0.0, min(1.0, 1.0 - outside))

            # Diagonal gradient: Teal (#14b8a6) -> Violet (#8b5cf6)
            t = max(0.0, min(1.0, (x + y) / (2.0 * hi)))
            r = 20.0 + (139.0 - 20.0) * t
            g = 184.0 + (92.0 - 184.0) * t
            b = 166.0 + (246.0 - 166.0) * t

            # Subtle inner highlight glow near top-left
            nx = (x - cx) / radius
            ny = (y - cy) / radius
            gloss = max(0.0, 1.0 - math.hypot(nx + 0.35, ny + 0.35) * 0.9) * 0.24
            r = r + (255.0 - r) * gloss
            g = g + (255.0 - g) * gloss
            b = b + (255.0 - b) * gloss

            # Subtle darker rim for depth
            if outside > -hi * 0.025:
                r *= 0.88
                g *= 0.88
                b *= 0.92

            # Crisp 4-point sparkle emblem (main star centered slightly left-down + tiny accent star)
            sx = (x - (cx - hi * 0.03)) / (hi * 0.24)
            sy = (y - (cy + hi * 0.02)) / (hi * 0.24)
            star_d = (abs(sx) ** 0.55 + abs(sy) ** 0.55) if (sx != 0 or sy != 0) else 0.0
            main_star = max(0.0, min(1.0, (1.0 - star_d) * 16.0))

            # Small companion sparkle top-right
            tx = (x - (cx + hi * 0.20)) / (hi * 0.10)
            ty = (y - (cy - hi * 0.20)) / (hi * 0.10)
            tiny_d = (abs(tx) ** 0.58 + abs(ty) ** 0.58) if (tx != 0 or ty != 0) else 0.0
            tiny_star = max(0.0, min(1.0, (1.0 - tiny_d) * 14.0))

            star = max(main_star, tiny_star)
            r = r + (255.0 - r) * star
            g = g + (255.0 - g) * star
            b = b + (255.0 - b) * star

            row.append((r, g, b, alpha))
        raw_hi.append(row)

    out = bytearray()
    for y in range(size):
        out.append(0)  # PNG filter type 0
        for x in range(size):
            r_sum = g_sum = b_sum = a_sum = 0.0
            for sy in range(ss):
                for sx in range(ss):
                    pr, pg, pb, pa = raw_hi[y * ss + sy][x * ss + sx]
                    r_sum += pr * pa
                    g_sum += pg * pa
                    b_sum += pb * pa
                    a_sum += pa
            if a_sum > 1e-6:
                r_avg = int(round(max(0.0, min(255.0, r_sum / a_sum))))
                g_avg = int(round(max(0.0, min(255.0, g_sum / a_sum))))
                b_avg = int(round(max(0.0, min(255.0, b_sum / a_sum))))
                a_avg = int(round(max(0.0, min(255.0, (a_sum / (ss * ss)) * 255.0))))
            else:
                r_avg = g_avg = b_avg = a_avg = 0
            out.extend((r_avg, g_avg, b_avg, a_avg))

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(out), level=9)
    return (
        b"\x89PNG\r\n\x1a\n"
        + make_png_chunk(b"IHDR", ihdr)
        + make_png_chunk(b"IDAT", idat)
        + make_png_chunk(b"IEND", b"")
    )


def write_ico(out_path: Path, sizes: list[int]) -> None:
    images = [(s, render_andy_rgba(s)) for s in sizes]
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = []
    blobs = []
    for s, png in images:
        w = 0 if s >= 256 else s
        h = 0 if s >= 256 else s
        entries.append(struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(png), offset))
        blobs.append(png)
        offset += len(png)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(header + b"".join(entries) + b"".join(blobs))


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    ico_path = root / "build" / "icon.ico"
    png_path = root / "build" / "icon.png"
    sizes = [16, 24, 32, 48, 64, 128, 256]
    write_ico(ico_path, sizes)
    png_path.write_bytes(render_andy_rgba(256))
    print(f"Generated {ico_path} ({ico_path.stat().st_size} bytes) and {png_path} ({png_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
