#!/usr/bin/env python3
"""PEPE RUN obstacle atlas generator (original source, pure stdlib, no deps).
Usage: python3 build_obstacles.py   (run in this directory; writes obstacles.png + obstacles.json)
Atlas: 256x128, 64x64 cells, 4 columns (animation frames) x 2 rows (0 ground, 1 overhead).
Silhouette masks are frame-independent; only interior accent colours animate."""
import zlib, struct, json, os
C, R, S = 4, 2, 64
W, H = C*S, R*S
DUR = [120, 120, 120, 120]  # ms per frame
OUT_LIGHT=(244,241,255,255); OUT_DARK=(20,8,38,255)

def tri(cx, apex, base, hw):
    def f(x, y):
        if y < apex or y > base: return False
        return abs(x-cx) <= hw*(y-apex)/(base-apex)+0.5
    return f
def ground_mask(x, y):
    if 50 <= y <= 61 and 6 <= x <= 57:
        if (x in (6,57)) and y in (50,61): return False
        return True
    return any(t(x, y) for t in (tri(16,32,50,9.5), tri(32,25,50,10), tri(48,32,50,9.5)))
def gate_mask(x, y):
    if 9 <= y <= 27 and 3 <= x <= 60:
        if (x-3)+(y-9) < 3 or (60-x)+(y-9) < 3: return False  # chamfer top corners
        return True
    return False
def mix(a, b, t): return tuple(int(a[i]+(b[i]-a[i])*t) for i in range(3))+(255,)

def render(row, fr):
    mask = ground_mask if row == 0 else gate_mask
    cell = [[None]*S for _ in range(S)]
    m = [[mask(x, y) for x in range(S)] for y in range(S)]
    def inm(x, y): return 0 <= x < S and 0 <= y < S and m[y][x]
    def edge(x, y, d):
        return any(not inm(x+dx, y+dy) for dx in range(-d, d+1) for dy in range(-d, d+1) if abs(dx)+abs(dy) <= d+0)
    for y in range(S):
        for x in range(S):
            if not m[y][x]: continue
            if edge(x, y, 1): cell[y][x] = OUT_LIGHT; continue
            if edge(x, y, 2): cell[y][x] = OUT_DARK; continue
            if row == 0:
                body = (190, 24, 78, 255); hi = (255, 90, 140, 255)
                if y >= 50:  # slab with moving rivet / warning chevrons
                    on = ((x + y - fr*4) // 4) % 2 == 0
                    c = (60, 20, 70, 255) if on else (255, 214, 64, 255)
                else:
                    c = body
                    if (x+y) % 7 == 0 or x % 16 in (14, 15): c = (150, 14, 62, 255)
                    # glowing core pulse climbing each spike (interior only)
                    tipy = {16: 32, 32: 25, 48: 32}
                    for cx, ty in tipy.items():
                        if abs(x-cx) <= 1 and ty+5 <= y <= 46 and ((y - ty + fr*3) % 12) < 4: c = hi
                cell[y][x] = c
            else:
                if y <= 23:
                    on = ((x - y + fr*4) // 6) % 2 == 0  # scrolling hazard stripes
                    c = (92, 40, 235, 255) if on else (44, 18, 120, 255)
                    if y in (12, 13): c = (130, 90, 255, 255)
                else:  # underside lip: bright, stable, with blinking lights
                    c = (255, 244, 170, 255)
                    if y == 25 and x % 8 == 4:
                        c = (255, 60, 60, 255) if (x//8 + fr) % 4 == 0 else (120, 40, 40, 255)
                cell[y][x] = c
    return cell

def bounds(cell):
    xs=[x for y in range(S) for x in range(S) if cell[y][x]]
    ys=[y for y in range(S) for x in range(S) if cell[y][x]]
    return min(xs), min(ys), max(xs), max(ys)

def write_png(path, px):
    raw = b''.join(b'\x00'+bytes(v for p in row for v in p) for row in px)
    def ch(t, d): return struct.pack('>I', len(d))+t+d+struct.pack('>I', zlib.crc32(t+d) & 0xffffffff)
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n'+ch(b'IHDR', struct.pack('>IIBBBBB', W, H, 8, 6, 0, 0, 0))+ch(b'IDAT', zlib.compress(bytes(raw), 9))+ch(b'IEND', b''))

def main():
    px = [[(0, 0, 0, 0)]*W for _ in range(H)]
    frames = []
    for r in range(R):
        for f in range(C):
            cell = render(r, f)
            for y in range(S):
                for x in range(S):
                    if cell[y][x]: px[r*S+y][f*S+x] = cell[y][x]
            frames.append((r, f, bounds(cell)))
    here = os.path.dirname(os.path.abspath(__file__))
    write_png(os.path.join(here, 'obstacles.png'), px)
    kinds = {0: ('ground_hazard', 'jump'), 1: ('overhead_gate', 'duck')}
    b0 = [b for r, f, b in frames if r == 0][0]; b1 = [b for r, f, b in frames if r == 1][0]
    def ent(r, b):
        n, act = kinds[r]; x0, y0, x1, y1 = b
        e = {'id': n, 'row': r, 'action': act, 'frameCount': C, 'frameDurationsMs': DUR,
             'frames': [{'index': f, 'cell': {'x': f*S, 'y': r*S, 'w': S, 'h': S}} for f in range(C)],
             'solidBounds': {'x': x0, 'y': y0, 'w': x1-x0+1, 'h': y1-y0+1},
             'stableSilhouette': True}
        if r == 0:
            e['anchor'] = {'name': 'bottom-center', 'x': (x0+x1+1)/2, 'y': y1+1, 'note': 'align to simulation rect bottom-center (ground contact)'}
        else:
            e['anchor'] = {'name': 'top-center', 'x': (x0+x1+1)/2, 'y': y0, 'note': 'align to simulation rect top-center'}
            e['safeGapBelow'] = {'fromY': y1+1, 'toY': 61, 'h': 61-y1, 'note': 'cell pixels below solid art are empty; simulation clearance is set by the rect, art must not be lowered'}
        return e
    atlas = {'image': 'obstacles.png', 'size': {'w': W, 'h': H}, 'cell': {'w': S, 'h': S}, 'columns': C, 'rows': R,
             'coordinateOrigin': 'cell top-left, y down, pixels', 'collisionNote': 'solidBounds are the stable collision silhouette bounding box (identical in every frame); animated accents are interior only',
             'obstacles': [ent(0, b0), ent(1, b1)]}
    json.dump(atlas, open(os.path.join(here, 'obstacles.json'), 'w'), indent=2); print(atlas['obstacles'][0]['solidBounds'], atlas['obstacles'][1]['solidBounds'])
if __name__ == '__main__': main()
