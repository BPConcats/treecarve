# Makes the sample heightmap and 3D model used by the tests and screenshots.
import math, random, struct, os
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__))
random.seed(7)
def noise(n):
    return Image.frombytes('L', (n, n), bytes(random.randrange(256) for _ in range(n * n))).resize((400, 300), Image.BICUBIC)
layers = [(noise(5).load(), .6), (noise(11).load(), .25), (noise(31).load(), .1), (noise(80).load(), .05)]
img = Image.new('L', (400, 300))
img.putdata([int(sum(l[x, y] * w for l, w in layers)) for y in range(300) for x in range(400)])
lo, hi = img.getextrema()
img.point(lambda v: (v - lo) * 255 // (hi - lo)).save(os.path.join(here, 'terrain.png'))

# A flower medallion: a low dome with two rings of petals.
def height(r, a):
    z = 2 + 3 * math.sqrt(max(0, 1 - r * r)) + 5 * math.sqrt(max(0, 1 - (r / .24) ** 2))
    for start, end, n, turn, top in [(.22, .62, 8, 0, 3.2), (.55, .97, 12, .26, 2.4)]:
        if start < r < end:
            t = (r - start) / (end - start)
            z += top * math.sin(math.pi * t) ** .6 * max(0, abs(math.sin((a + turn) * n / 2)) ** .35 - t ** 3 * .5)
    return z
R, N, A = 30, 90, 360
pt = lambda i, j: (R * i / N * math.cos(2 * math.pi * j / A), R * i / N * math.sin(2 * math.pi * j / A), height(i / N, 2 * math.pi * j / A))
tris = []
for i in range(N):
    for j in range(A):
        a, b, c, d = pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)
        tris += [(a, b, c), (a, c, d)]
for j in range(A):  # side wall and base
    a, b = pt(N, j), pt(N, j + 1)
    a0, b0 = (a[0], a[1], 0), (b[0], b[1], 0)
    tris += [(a, a0, b0), (a, b0, b), ((0, 0, 0), b0, a0)]
with open(os.path.join(here, 'flower.stl'), 'wb') as f:
    f.write(b'\0' * 80 + struct.pack('<I', len(tris)))
    for t in tris:
        f.write(struct.pack('<12fH', 0, 0, 0, *[v for p in t for v in p], 0))
