"""Check the exported PNG and cell map using Python's standard library."""

import json
from pathlib import Path
import struct
import zlib

HERE = Path(__file__).resolve().parent


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def decode_png(path):
    data = path.read_bytes()
    require(data.startswith(b"\x89PNG\r\n\x1a\n"), "Invalid PNG signature")
    offset = 8
    idat = []
    kinds = []
    while offset < len(data):
        size, kind = struct.unpack_from(">I4s", data, offset)
        payload = data[offset+8:offset+8+size]
        crc, = struct.unpack_from(">I", data, offset+8+size)
        require(crc == zlib.crc32(kind + payload), f"Bad CRC for {kind!r}")
        kinds.append(kind)
        if kind == b"IHDR":
            width, height, *format_fields = struct.unpack(">IIBBBBB", payload)
            require(format_fields == [8, 6, 0, 0, 0], "Expected RGBA8 PNG")
        elif kind == b"IDAT":
            idat.append(payload)
        offset += size + 12
    require(kinds == [b"IHDR"] + [b"IDAT"] * len(idat) + [b"IEND"] and idat,
            "Unexpected PNG chunk sequence")
    raw = zlib.decompress(b"".join(idat))
    stride = width*4 + 1
    require(len(raw) == stride*height, "Wrong raster size")
    require(all(value == 0 for value in raw[::stride]), "Expected filter None")
    return width, height, [raw[i+1:i+stride] for i in range(0, len(raw), stride)]


def main():
    mapping = json.loads((HERE / "backgrounds.json").read_text())
    width, height, rows = decode_png(HERE / mapping["image"])
    require((width, height) == (960, 384) == (mapping["width"], mapping["height"]),
            "Wrong atlas size")
    require((mapping["cellWidth"], mapping["cellHeight"], mapping["horizonY"])
            == (320, 128, 104), "Wrong cell dimensions or horizon")
    layers = ["far", "mid", "near"]
    require(mapping["layerOrder"] == layers, "Wrong layer order")
    far, mid, near = (mapping["scrollRatios"][layer] for layer in layers)
    require(0 < far < mid < near < 1, "Expected increasing parallax ratios")
    worlds = mapping["worlds"]
    require([world["id"] for world in worlds] ==
            ["lily-marsh", "neon-rooftops", "ruined-observatory"], "Wrong world order")
    starts = [world["startDistanceMeters"] for world in worlds]
    require(0 == starts[0] < starts[1] < starts[2], "Invalid transition distances")

    print(f"{width}x{height} RGBA8 atlas, 320x128 tiles, horizon y=104")
    for row, world in enumerate(worlds):
        for col, layer in enumerate(layers):
            label = f"{world['id']}/{layer}"
            x, y = col*320, row*128
            require(world["cells"][layer] == {"x": x, "y": y, "width": 320, "height": 128},
                    f"{label}: invalid cell rectangle")
            tile = [line[x*4:(x+320)*4] for line in rows[y:y+128]]
            mismatches = sum(line[:4] != line[-4:] for line in tile)
            require(mismatches == 0, f"{label}: {mismatches} mismatched seam rows")
            alpha = b"".join(line[3::4] for line in tile)
            clear, opaque = alpha.count(0), alpha.count(255)
            require(clear + opaque == 320*128, f"{label}: partial alpha")
            require(all(pixel[3] or pixel[:3] == b"\0\0\0"
                        for line in tile
                        for pixel in (line[i:i+4] for i in range(0, len(line), 4))),
                    f"{label}: transparent pixels must have zero RGB")
            if layer == "far":
                require(clear == 0, f"{label}: sky must be opaque")
            elif layer == "mid":
                require(clear > 0 and opaque > 0 and not any(alpha[104*320:]),
                        f"{label}: skyline must be transparent below horizon")
            else:
                require(clear > 0 and 0 not in alpha[104*320:]
                        and 0 in alpha[103*320:104*320],
                        f"{label}: expected continuous ground starting at horizon")
            print(f"{label}: {mismatches}/128 seam mismatches, "
                  f"{clear} transparent, {opaque} opaque")


if __name__ == "__main__":
    main()
