"""Editable PEPE RUN pixel art. Run with Python 3 to export backgrounds.png."""

from pathlib import Path
from random import Random
from math import ceil, isqrt
import struct
import zlib

WIDTH, HEIGHT = 320, 128
HORIZON = 104
HERE = Path(__file__).resolve().parent
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


class Tile:
    def __init__(self):
        self.rows = [bytearray(WIDTH * 4) for _ in range(HEIGHT)]

    def span(self, x, y, width, color):
        if not 0 <= y < HEIGHT or width <= 0:
            return
        ink = bytes.fromhex(color) + b"\xff"
        x %= WIDTH
        first = min(width, WIDTH - x)
        self.rows[y][4*x:4*(x+first)] = ink * first
        remainder = width - first
        if remainder:
            self.rows[y][:4*remainder] = ink * remainder

    def rect(self, x, y, w, h, color):
        for row in range(y, y+h):
            self.span(x, row, w, color)

    def polygon(self, vertices, color):
        edges = list(zip(vertices, vertices[1:] + vertices[:1]))
        for y in range(min(p[1] for p in vertices), max(p[1] for p in vertices)):
            intersections = sorted(
                ax + (y+.5-ay)*(bx-ax)/(by-ay)
                for (ax, ay), (bx, by) in edges
                if min(ay, by) <= y+.5 < max(ay, by)
            )
            for left, right in zip(intersections[::2], intersections[1::2]):
                x = ceil(left-.5)
                self.span(x, y, ceil(right-.5)-x, color)

    def ridge(self, points, bottom, color):
        self.polygon(points + [(WIDTH, bottom), (0, bottom)], color)

    def disk(self, x, y, radius, color):
        for dy in range(-radius, radius+1):
            w = isqrt(radius*radius-dy*dy)
            self.span(x-w, y+dy, 2*w+1, color)


def sky(palette, glow, seed):
    tile = Tile()
    for y, end, color in zip((0, 25, 49, 71, 90, 104),
                             (25, 49, 71, 90, 104, 128), palette):
        tile.rect(0, y, WIDTH, end-y, color)
    mx, my, radius, colors = glow
    for extra, color in zip((10, 5, 0), colors):
        tile.disk(mx, my, radius+extra, color)
    rng = Random(seed)
    for _ in range(65):
        x, y = rng.randrange(5, 315), rng.randrange(4, 90)
        if (x-mx)**2 + (y-my)**2 > (radius+12)**2:
            tile.rect(x, y, rng.choice((1, 1, 2)), 1, palette[3])
    return tile


def marsh():
    far = sky(["101e29", "132630", "193339", "224044", "294a48", "263f3c"],
              (235, 46, 15, ("233a40", "314a49", "627e69")), 1)
    for x, y, w in [(25, 54, 52), (118, 63, 39), (212, 51, 50), (279, 69, 29)]:
        far.polygon([(x,y+2),(x+8,y),(x+w,y),(x+w-6,y+2)], "354d4c")
    for x, y, w in [(16,97,46),(99,91,53),(179,98,38),(231,93,63)]:
        far.polygon([(x,y+1),(x+7,y),(x+w,y),(x+w-4,y+1)], "365350")

    mid = Tile()
    mid.ridge([(0,94),(8,94),(33,83),(58,85),(81,74),(110,78),(143,88),
               (173,83),(202,89),(241,81),(258,83),(284,92),(311,94),(320,94)],
              HORIZON, "193234")
    for x, y, s in [(15,87,4),(42,79,5),(75,72,7),(99,76,4),(160,82,5),
                    (203,86,3),(253,77,7),(275,85,4)]:
        mid.rect(x, y, 2, HORIZON-y, "15292b")
        mid.polygon([(x-s,y+3),(x-2,y-4),(x+3,y-5),(x+s,y+2),
                     (x+4,y+6),(x-4,y+6)], "1b3736")

    near = Tile()
    near.rect(0, HORIZON, WIDTH, 24, "132928")
    for x, y, w in [(-8,112,26),(32,108,33),(81,120,40),(134,111,27),
                    (193,116,26),(223,106,36),(271,122,34)]:
        near.rect(x, y, w, 1, "294943")
        near.rect(x+5, y+3, w-9, 1, "203d39")
    for x, y in [(27,117),(68,111),(107,113),(159,123),(213,111),(249,118),(287,112)]:
        near.polygon([(x-7,y),(x-4,y-2),(x+5,y-2),(x+8,y),
                      (x+2,y+2),(x-5,y+2)], "365443")
        near.rect(x-2, y-3, 3, 1, "576353")
    for x, y in [(24,91),(56,99),(122,94),(179,96),(230,91),(298,96)]:
        for dx, dy in [(0,2),(4,0),(8,4)]:
            near.rect(x+dx, y+dy, 1, 110-y-dy, "20382e")
            near.rect(x+dx-1, y+dy, 2, 4, "3a4a36")
    return far, mid, near


def rooftops():
    far = sky(["151528", "1c1c35", "282544", "35304e", "403952", "2d293f"],
              (69, 53, 21, ("332e4b", "46374f", "75546c")), 2)
    for y, w in [(51,38),(56,44),(62,35),(68,29)]:
        far.rect(69-w//2, y, w, 2, "4c3d57")

    mid = Tile()
    mid.rect(0, 95, WIDTH, 9, "242539")
    rng = Random(82)
    towers = [(10,76,26),(31,86,21),(52,69,27),(82,79,17),(103,59,28),
              (136,75,20),(157,84,27),(183,66,29),(214,78,19),(238,62,33),
              (275,75,16),(289,86,20)]
    for x, y, w in towers:
        mid.rect(x, y, w, HORIZON-y, "26283e")
        mid.rect(x+2, y-2, w-4, 2, "373451")
        mid.rect(x+w-5, y, 5, HORIZON-y, "202237")
        for wy in range(y+6, 101, 5):
            for wx in range(x+3, x+w-5, 5):
                if rng.random() < .55:
                    mid.rect(wx, wy, 2, 1, rng.choice(("48405d","37525e","5b4768")))
    for x, y in [(62,69),(114,59),(191,66),(259,62)]:
        mid.rect(x, y-10, 1, 10, "35354e")
        mid.rect(x-1, y-10, 3, 1, "735373")
    for x, y, w in [(54,73,17),(106,65,18),(187,70,18),(241,67,22)]:
        mid.rect(x, y, w, 3, "443552")
        mid.rect(x+1, y+1, w-2, 1, "846382")
    for x, y in [(80,79),(129,59),(210,66),(269,62)]:
        mid.rect(x-4, y+7, 2, 11, "34616b")
        mid.rect(x-4, y+7, 1, 9, "56858a")

    near = Tile()
    near.rect(0, HORIZON, WIDTH, 24, "141c2c")
    near.rect(0, HORIZON, WIDTH, 2, "30364d")
    near.rect(0, 119, WIDTH, 2, "1e293d")
    for x, w in [(-9,23),(28,29),(77,34),(132,26),(180,40),(239,30),(291,16)]:
        near.rect(x, 109, w, 7, "202f40")
        near.rect(x+2, 110, w-4, 1, "385262")
        for vent in range(x+5, x+w-3, 5):
            near.rect(vent, 112, 1, 3, "273f51")
    for x, y, w in [(24,97,11),(95,92,15),(170,99,12),(226,94,16),(282,98,14)]:
        near.rect(x, y, w, HORIZON-y, "20283b")
        near.rect(x, y, w, 1, "426374")
        near.rect(x+3, y+3, w-6, 1, "3a5160")
    return far, mid, near


def observatory():
    far = sky(["211926", "2c202b", "392a33", "51383a", "5a4240", "473735"],
              (254, 56, 25, ("48313a", "684742", "987552")), 3)
    for y, w in [(49,48),(57,49),(65,40),(72,30)]:
        far.rect(254-w//2, y, w, 2, "745347")

    mid = Tile()
    mid.ridge([(0,96),(9,96),(40,79),(64,83),(76,93),(103,84),(144,89),
               (178,75),(202,82),(215,89),(238,88),(274,74),(300,87),(313,96),(320,96)],
              HORIZON, "423232")
    # Broken dome and exposed telescope on the central observatory.
    mid.polygon([(96,91),(96,75),(100,75),(100,66),(107,66),(107,60),
                 (117,60),(117,55),(135,55),(135,60),(127,60),(127,68),
                 (137,68),(137,72),(145,72),(145,67),(151,67),(151,76),
                 (156,76),(156,104),(91,104),(91,91)], "30292e")
    mid.polygon([(110,64),(137,46),(143,46),(145,51),(121,69)], "56403c")
    mid.rect(137, 46, 8, 2, "8a654b")
    mid.polygon([(98,75),(103,66),(110,60),(117,57),(124,57),(124,59),
                 (117,59),(111,62),(105,68),(100,75)], "725344")
    mid.polygon([(137,73),(143,77),(150,79),(152,82),(147,81),(141,79),
                 (136,76)], "74513e")
    mid.rect(90, 86, 68, 2, "583e39")
    for x in (101, 121, 141):
        mid.rect(x, 93, 6, 11, "463331")
        mid.rect(x+1, 93, 4, 2, "6a4c3d")
    for x, y in [(35,81),(70,88),(175,86),(202,85),(275,79),(293,88)]:
        mid.rect(x, y, 5, HORIZON-y, "372b2e")
        mid.rect(x-2, y, 9, 2, "64473c")

    near = Tile()
    near.rect(0, HORIZON, WIDTH, 24, "2b2528")
    near.rect(0, HORIZON, WIDTH, 2, "513b32")
    for x, w in [(-10,28),(24,32),(68,19),(100,40),(146,23),(181,35),(226,37),(271,33)]:
        near.rect(x, 110, w, 6, "3e302e")
        near.rect(x, 110, w, 1, "65483a")
        near.rect(x+6, 120, w-8, 1, "4a3631")
    for x, y, w in [(20,93,12),(59,98,10),(158,90,14),(216,96,11),(283,91,13)]:
        near.polygon([(x,104),(x,y+4),(x+3,y+4),(x+3,y),
                      (x+w-3,y),(x+w-3,y+2),(x+w,y+2),(x+w,104)], "473535")
        near.rect(x+3, y, w-6, 1, "75513c")
        near.rect(x+2, y+6, w-4, 1, "5f4438")
    return far, mid, near


def chunk(kind, data):
    return (struct.pack(">I", len(data)) + kind + data
            + struct.pack(">I", zlib.crc32(kind + data)))


def export():
    raw = bytearray()
    for world in (marsh(), rooftops(), observatory()):
        for y in range(HEIGHT):
            raw.append(0)  # PNG filter None
            for tile in world:
                raw.extend(tile.rows[y])
    header = struct.pack(">IIBBBBB", 3*WIDTH, 3*HEIGHT, 8, 6, 0, 0, 0)
    return (PNG_SIGNATURE + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(raw, level=9)) + chunk(b"IEND", b""))


if __name__ == "__main__":
    (HERE / "backgrounds.png").write_bytes(export())
