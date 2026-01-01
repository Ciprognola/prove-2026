# The furniture of the hall as pieces of its own (0.9.4, ADR-024): the bench, the table, the vase and
# the three plants, cut out of the approved hall pictures, and the wall and floor behind them.
#   pip install numpy opencv-python-headless scipy pillow
#   python3 scripts/mobili-ingresso/genera.py [folder for check pictures]
# Reads assets/approved/A-0.1-01-ingresso*.png and src/data/ingresso-sala.json; writes
# src/assets/ingresso/mobili-{orizzontale,verticale}.webp and src/data/ingresso-mobili.json.
# Everything below is measured on the wide picture, in its px; the upright one shows the same furniture,
# and each group is found there by itself.
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve

RADICE = Path(__file__).resolve().parents[2]
PROVE = Path(sys.argv[1]) if len(sys.argv) > 1 else None
OCCHIO = 141
SALE = json.loads((RADICE / 'src/data/ingresso-sala.json').read_text())
FILE = {'orizzontale': 'A-0.1-01-ingresso.png', 'verticale': 'A-0.1-01-ingresso-verticale.png'}

# Each group: its box in the wide picture, and roughly how it lies in the upright one (scale x, y; offset).
GRUPPI = {
    'panca': {'box': (3380, 1960, 4300, 2800), 'verso': (0.5687, 0.584, -33, 1859)},
    'tavolo': {'box': (1380, 1330, 2300, 2760), 'verso': (0.557, 0.5845, -12, 1860)},
}

# The solid pieces. A plane is `z` (upright, facing the visitor, at the floor point (x, y)), `y` (level) or
# `bordo` (upright, going away from the visitor along an edge of another plane). Polygons are convex.
SEDUTA_Y = -90
SOLIDI = {
    'panca': [
        ('gamba', {'z': 2388}, [(3522, 2110), (3566, 2140), (3521, 2388), (3474, 2388)]),
        ('gamba', {'z': 2388}, [(3694, 2240), (3762, 2300), (3768, 2384), (3712, 2345)]),
        ('traversa', {'z': 2388}, [(3530, 2277), (3702, 2273), (3706, 2325), (3524, 2325)]),
        ('fianco', {'bordo': [(3522, 2110), (3474, 2388)], 'z': 2388}, [(3499, 2092), (3524, 2110), (3475, 2388), (3459, 2382)]),
        ('lunga', {'x': (3872, 2557), 'z': 2720}, [(3596, 2283), (3642, 2280), (3907, 2558), (3836, 2562), (3614, 2324)]),
        ('traversa', {'z': 2722}, [(3836, 2558), (4082, 2556), (4092, 2628), (3826, 2634)]),
        ('fianco', {'bordo': [(4046, 2340), (4106, 2716)], 'z': 2722}, [(4018, 2340), (4048, 2340), (4107, 2717), (4094, 2700)]),
        ('gamba', {'z': 2722}, [(4044, 2338), (4104, 2338), (4166, 2716), (4104, 2717)]),
        ('fianco', {'bordo': [(3805, 2338), (3756, 2723)], 'z': 2722}, [(3783, 2325), (3807, 2340), (3757, 2724), (3733, 2706)]),
        ('gamba', {'z': 2722}, [(3804, 2338), (3870, 2338), (3818, 2723), (3755, 2723)]),
        ('fianco', {'bordo': [(3457, 2031), (3808, 2290)], 'y': SEDUTA_Y}, [(3456, 2030), (3808, 2289), (3808, 2343), (3457, 2067)]),
        ('piano', {'y': SEDUTA_Y}, [(3456, 2031), (3700, 2028), (3716, 2032), (4180, 2289), (3808, 2291)]),
        ('fronte', {'zy': (3808, 2290), 'y': SEDUTA_Y}, [(3807, 2289), (4180, 2287), (4182, 2341), (4020, 2347), (3807, 2344)]),
    ],
    'tavolo': [
        ('gamba', {'z': 2400}, [(1974, 1960), (1993, 1950), (1992, 2400), (1975, 2400)]),
        ('fianco', {'bordo': [(1992, 1950), (1991, 2400)], 'z': 2400}, [(1991, 1880), (2001, 1875), (2000, 2396), (1990, 2401)]),
        ('gamba', {'z': 2400}, [(1779, 2050), (1801, 2050), (1801, 2400), (1779, 2400)]),
        ('gamba', {'z': 2578}, [(1557, 2050), (1592, 2050), (1592, 2578), (1562, 2578)]),
        ('gamba', {'z': 2578}, [(1816, 2050), (1843, 2050), (1844, 2577), (1824, 2577)]),
        ('fronte', {'z': 2578}, [(1557, 1955), (1843, 1955), (1843, 2056), (1557, 2056)]),
        ('fianco', {'bordo': [(1842, 1965), (1843, 2577)], 'z': 2578}, [(1841, 1965), (1852, 1960), (1852, 2574), (1843, 2578)]),
        ('fianco', {'bordo': [(1842, 1965), (1843, 2577)], 'z': 2578}, [(1841, 1963), (1992, 1873), (1992, 1962), (1876, 2032), (1851, 2065), (1841, 2075)]),
        ('fianco', {'bordo': [(1853, 1946), (2022, 1861)], 'y': 'piano'}, [(1849, 1947), (2021, 1861), (2022, 1876), (1849, 1970)]),
        ('piano', {'y': 'piano'}, [(1526, 1946), (1722, 1862), (2019, 1859), (2022, 1862), (1850, 1948)]),
        ('fronte', {'zy': (1850, 1946), 'y': 'piano'}, [(1526, 1945), (1850, 1945), (1850, 1970), (1526, 1966)]),
    ],
}
PIANO_Y = -61.2

# The pieces that stand on one sheet each and turn towards the visitor. `piede`: the nearest point of what
# they stand on, `raggio` in cm; `forme`: outlines filled as they are; `foglie`: where green belongs to it.
FOGLI = {
    'dietro': {
        'piede': (2040, 2308), 'raggio': 14,
        'forme': [[(1953, 2150), (1965, 2142), (2115, 2140), (2128, 2150), (2126, 2180), (2112, 2192), (2095, 2275), (2118, 2282), (2108, 2300), (2040, 2310), (1985, 2306), (1978, 2285), (1970, 2195), (1955, 2180)], [(2010, 1950), (2085, 1930), (2088, 2045), (2072, 2170), (2008, 2170), (2003, 2045)]],
        'foglie': [(1870, 1720), (2130, 1720), (2270, 1860), (2270, 2110), (2130, 2130), (2090, 2170), (1998, 2170), (1998, 2125), (1870, 2125), (1870, 2005), (1974, 1962), (1994, 1950), (1994, 1882), (2023, 1868), (2020, 1858), (1886, 1858)],
        'coperto': [[(1970, 1950), (2004, 1945), (2004, 2308), (1970, 2308)]],
    },
    'sotto': {
        'piede': (1800, 2492), 'raggio': 11,
        'forme': [[(1748, 2385), (1885, 2370), (1886, 2395), (1876, 2402), (1858, 2484), (1810, 2492), (1770, 2486)]],
        'foglie': [(1722, 2155), (1900, 2130), (1990, 2180), (2000, 2360), (1955, 2420), (1890, 2395), (1860, 2390), (1790, 2420), (1755, 2400), (1735, 2400), (1700, 2380), (1672, 2360), (1690, 2300), (1690, 2230)],
        'coperto': [[(1813, 2130), (1855, 2130), (1855, 2492), (1813, 2492)]],
    },
    'davanti': {
        'piede': (1640, 2708), 'raggio': 13,
        'forme': [[(1501, 2470), (1520, 2442), (1580, 2430), (1720, 2430), (1762, 2458), (1770, 2475), (1768, 2512), (1752, 2522), (1728, 2645), (1752, 2645), (1752, 2668), (1730, 2690), (1680, 2706), (1610, 2706), (1550, 2692), (1526, 2668), (1532, 2645), (1550, 2640), (1518, 2528), (1503, 2512)]],
        'foglie': [(1445, 2120), (1550, 1930), (1830, 1930), (1830, 1985), (1755, 2110), (1720, 2160), (1712, 2215), (1700, 2235), (1690, 2300), (1690, 2350), (1735, 2330), (1765, 2360), (1700, 2440), (1500, 2440)],
        'coperto': [],
    },
    'vaso': {
        'piede': (1790, 1913), 'raggio': 12, 'sopra': True,
        'forme': [[(1712, 1668), (1735, 1662), (1850, 1660), (1874, 1668), (1880, 1690), (1874, 1722), (1884, 1755), (1887, 1800), (1875, 1850), (1858, 1902), (1830, 1910), (1790, 1913), (1745, 1909), (1732, 1890), (1712, 1830), (1704, 1775), (1712, 1735), (1702, 1700)]],
        'buchi': [[(1728, 1684), (1742, 1682), (1740, 1702), (1727, 1718), (1721, 1702)], [(1848, 1682), (1860, 1684), (1862, 1702), (1856, 1716), (1848, 1700)]],
        'fiori': [(1595, 1515), (1660, 1385), (1730, 1375), (1850, 1360), (1960, 1400), (2005, 1560), (1945, 1625), (1870, 1640), (1855, 1664), (1735, 1664), (1665, 1655), (1625, 1630)],
        'folto': [(1700, 1500), (1760, 1430), (1850, 1430), (1905, 1480), (1910, 1560), (1860, 1660), (1745, 1660), (1705, 1580)],
        'coperto': [],
    },
}

# Lines between wall and skirting: the end nearer to the visitor (px), the corner's height.
ZOCCOLO = {'panca': ((4300, 2693), 2150), 'tavolo': ((1400, 2588), 2160)}
LATO = {'panca': 1, 'tavolo': -1}
FONDO_ZOCCOLO = 2163
OMBRA = {'panca': None, 'tavolo': 1836}  # where the shade by the corner ends; None: gradually


class Vista:
    """One hall picture: its own camera and where each group of the wide picture lies in it."""

    def __init__(self, nome):
        self.o = SALE[nome]
        img = cv2.imread(str(RADICE / 'assets/approved' / FILE[nome]))
        self.passo = 2 if nome == 'orizzontale' else 1.5
        self.H, self.W = img.shape[:2]
        self.img = img
        self.prop = self.W / self.H
        self.nome = nome

    def raggio(self, p):
        """Direction of a px: x, y for z = 1."""
        o = self.o
        return np.array([(p[0] / self.W - o['punto'][0]) / o['fuoco'], -(p[1] / self.H - o['punto'][1]) / (o['fuoco'] * self.prop), 1.0])

    def px(self, x, y, z):
        o = self.o
        return ((o['punto'][0] + o['fuoco'] * x / z) * self.W, (o['punto'][1] - o['fuoco'] * self.prop * y / z) * self.H)

    def terra(self, p):
        """Depth of a point of the floor."""
        return -OCCHIO / self.raggio(p)[1]


def trova(largo, alto, g):
    """The affine map from the wide picture to the upright one, for one group."""
    x0, y0, x1, y1 = g['box']
    sx, sy, dx, dy = g['verso']
    M = np.array([[sx, 0, dx], [0, sy, dy]], np.float32)
    # Matching works from the upright crop back to the wide one, both small and grey.
    ax0, ay0 = int(sx * x0 + dx), int(sy * y0 + dy)
    aw, ah = int(sx * (x1 - x0)), int(sy * (y1 - y0))
    pezzo = cv2.cvtColor(alto[ay0:ay0 + ah, ax0:ax0 + aw], cv2.COLOR_BGR2GRAY)
    grande = cv2.cvtColor(largo[y0 - 100:y1 + 100, x0 - 100:x1 + 100], cv2.COLOR_BGR2GRAY)
    grande = cv2.GaussianBlur(grande, (0, 0), 1)
    # crop px -> wide crop px
    W = np.array([[1 / sx, 0, (ax0 - dx) / sx - x0 + 100], [0, 1 / sy, (ay0 - dy) / sy - y0 + 100]], np.float32)
    ok, W = cv2.findTransformECC(pezzo, grande, W, cv2.MOTION_AFFINE, (3, 300, 1e-7), None, 9)
    inv = cv2.invertAffineTransform(W)
    M = np.hstack([inv[:, :2], (inv @ np.array([100 - x0, 100 - y0, 1.0]) + [ax0, ay0]).reshape(2, 1)])
    print(f'  found, match {ok:.3f}, map {np.round(M, 4).tolist()}')
    return M


def riempi(img, buco, regioni):
    """Fills `buco` smoothly, each region from its own clean px only."""
    out = img.astype(np.float32).copy()
    for r in regioni:
        ys, xs = np.nonzero(buco & r)
        if len(ys) == 0:
            continue
        idx = -np.ones(buco.shape, np.int64)
        idx[ys, xs] = np.arange(len(ys))
        n = len(ys)
        righe, col, val = [], [], []
        diag = np.zeros(n)
        b = np.zeros((n, 3))
        for ddy, ddx, peso in ((1, 0, 1), (-1, 0, 1), (0, 1, 1), (0, -1, 1)):
            yy, xx = ys + ddy, xs + ddx
            dentro = (yy >= 0) & (yy < buco.shape[0]) & (xx >= 0) & (xx < buco.shape[1])
            yy, xx = np.clip(yy, 0, buco.shape[0] - 1), np.clip(xx, 0, buco.shape[1] - 1)
            dentro &= r[yy, xx]
            diag += peso * dentro
            i = np.nonzero(dentro & buco[yy, xx])[0]
            righe.append(i); col.append(idx[yy[i], xx[i]]); val.append(np.full(len(i), -float(peso)))
            i = np.nonzero(dentro & ~buco[yy, xx])[0]
            b[i] += peso * out[yy[i], xx[i]]
        righe.append(np.arange(n)); col.append(np.arange(n)); val.append(diag + 1e-6)
        A = coo_matrix((np.concatenate(val), (np.concatenate(righe), np.concatenate(col))), (n, n)).tocsc()
        out[ys, xs] = np.stack([spsolve(A, b[:, k]) for k in range(3)], 1)
    return out


def lavora(v, mappe):
    """The pieces of one picture: sheets with alpha, wall and floor behind, faces in cm."""
    pezzi, facce = {}, []
    for gruppo, g in GRUPPI.items():
        M = mappe[gruppo]
        T = lambda p: (M @ np.array([p[0], p[1], 1.0]))
        x0, y0, x1, y1 = g['box']
        a, b = T((x0, y0)), T((x1, y1))
        bx0, by0, bx1, by1 = [int(round(t / 24) * 24) for t in (*a, *b)]
        s = v.passo
        rit = cv2.resize(v.img[by0:by1, bx0:bx1], (round((bx1 - bx0) / s), round((by1 - by0) / s)), interpolation=cv2.INTER_AREA)
        h, w = rit.shape[:2]
        L = lambda p: ((T(p) - [bx0, by0]) / s)

        def maschera(poligoni, sfuma=0.6):
            m = np.zeros((h * 4, w * 4), np.uint8)
            for q in poligoni:
                cv2.fillPoly(m, [np.round(np.array([L(p) for p in q]) * 4).astype(np.int32)], 255)
            m = cv2.resize(m, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
            return cv2.GaussianBlur(m, (0, 0), sfuma) if sfuma else m

        f32 = rit.astype(np.float32)
        B, G, R = [f32[..., i] for i in range(3)]
        # Leaves: nearly as green as red, and with little blue. Cream walls and grey wood have more blue, clay and tiles less green.
        morbido = cv2.GaussianBlur(f32, (0, 0), 0.8)
        mB, mG, mR = [morbido[..., i] for i in range(3)]
        verde = np.clip((mG / (mR + 1) - 0.70) / 0.07, 0, 1) * np.clip((0.735 - mB / (mG + 1)) / 0.07, 0, 1)
        verde = cv2.morphologyEx(verde, cv2.MORPH_CLOSE, np.ones((3, 3)))
        verde = cv2.GaussianBlur(verde, (0, 0), 0.6)
        # Plain wall between the flowers: bright or smooth.
        grigio = cv2.cvtColor(rit, cv2.COLOR_BGR2GRAY).astype(np.float32)
        media = cv2.blur(grigio, (7, 7))
        liscio = np.sqrt(np.maximum(0, cv2.blur(grigio * grigio, (7, 7)) - media * media)) < 4.5
        liscio = cv2.morphologyEx(liscio.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5))) > 0
        alfa = {}
        solidi = maschera([q for _, _, q in SOLIDI[gruppo]])
        coperti = np.zeros((h, w), np.float32)
        if gruppo == 'tavolo':
            for nome, d in FOGLI.items():
                m = maschera(d['forme'])
                if 'buchi' in d:
                    m = np.minimum(m, 1 - maschera(d['buchi']))
                if 'foglie' in d:
                    m = np.maximum(m, verde * maschera([d['foglie']], 0))
                if 'fiori' in d:
                    m = np.maximum(m, maschera([d['fiori']], 0) * ~liscio)  # refined once the wall behind is there
                alfa[nome] = m
        tutto = np.maximum.reduce([solidi, *alfa.values()])
        buco = cv2.dilate((tutto > 0.04).astype(np.uint8), np.ones((11, 11))) > 0
        # Specks of wall between the leaves are too small to go by.
        _, isole, misure, _ = cv2.connectedComponentsWithStats((~buco).astype(np.uint8), connectivity=4)
        buco |= misure[isole, cv2.CC_STAT_AREA] < 400

        # What is behind: side wall, end wall, their skirtings, floor.
        yy, xx = np.mgrid[0:h, 0:w]
        X, Y = xx * s + bx0, yy * s + by0
        o, lato = v.o, LATO[gruppo]
        zf = o['fondo']
        cx = v.px(lato * o['mezzaLarghezza'], 0, zf)[0]
        t = (X - o['punto'][0] * v.W) / (cx - o['punto'][0] * v.W)  # 1 at the corner, more nearer to the visitor
        cy = o['punto'][1] * v.H
        giu = v.px(0, -OCCHIO, zf)[1]
        terra_lato = cy + (giu - cy) * t
        (zx, zy), zc = ZOCCOLO[gruppo]
        p, q = T((zx, zy)), T((cx, zc))
        q = np.array([cx, T(((cx - M[0, 2]) / M[0, 0], zc))[1]])
        zocc_lato = q[1] + (X - q[0]) * (p[1] - q[1]) / (p[0] - q[0])
        zocc_fondo = T(((cx - M[0, 2]) / M[0, 0], FONDO_ZOCCOLO))[1]
        fianco = (X - cx) * lato > 0
        terra = np.where(fianco, terra_lato, giu)
        zocc = np.where(fianco, zocc_lato, zocc_fondo)
        pav, zoc = Y >= terra, (Y < terra) & (Y >= zocc)
        muro = ~pav & ~zoc
        ante_x = v.px(o['porte']['dimmi']['ante'][0][0], 0, o['porte']['dimmi']['ante'][0][1])[0]
        anta = (X > ante_x - 6) if lato < 0 else np.zeros_like(fianco)
        # By the corner the side wall is in the shade, with a sharp edge.
        ombra = fianco & ((X - T((OMBRA[gruppo], 0))[0]) * lato < 0) if OMBRA[gruppo] else np.zeros_like(fianco)
        regioni = [muro & fianco & ~ombra, muro & ombra, muro & ~fianco & ~anta, zoc & fianco, zoc & ~fianco & ~anta, pav & ~anta, anta]
        pulito = riempi(rit, buco, regioni)
        # The tiles' lines, from as far away on the floor's free side.
        z = OCCHIO * o['fuoco'] * v.prop * v.H / np.maximum(1, Y - cy)
        dx = -lato * 95 * o['fuoco'] * v.W / z
        fonte = cv2.remap(v.img, (X + dx).astype(np.float32), Y.astype(np.float32), cv2.INTER_LINEAR).astype(np.float32)
        fine = np.clip(fonte - cv2.GaussianBlur(fonte, (0, 0), 14), -45, 30)
        peso = cv2.GaussianBlur((buco & pav & ~anta).astype(np.float32), (0, 0), 1.5)[..., None] * (buco & pav & ~anta)[..., None]
        pulito = np.clip(pulito + fine * peso * 0.8, 0, 255)

        colori = {}
        if gruppo == 'tavolo':
            # Flowers: as far as they differ from the wall behind them.
            d = np.abs(f32 - pulito).max(2)
            fiori = np.clip((d - 12) / 24, 0, 1) * maschera([FOGLI['vaso']['fiori']], 0) * ~liscio
            # The lit wall on the left is brighter than any flower at the edge.
            fiori *= np.where(fianco, np.clip((212 - media) / 25, 0, 1), 1)
            fiori = np.maximum(fiori, maschera([FOGLI['vaso']['folto']], 5))
            vaso = np.minimum(maschera(FOGLI['vaso']['forme']), 1 - maschera(FOGLI['vaso']['buchi']))
            alfa['vaso'] = np.maximum(vaso, cv2.GaussianBlur(fiori, (0, 0), 0.6))
            davanti = {'dietro': ['vaso', 'sotto', 'davanti'], 'sotto': ['davanti'], 'davanti': [], 'vaso': []}
            for nome, d in FOGLI.items():
                c, al = rit, alfa[nome]
                if d['coperto']:
                    cop = maschera(d['coperto'], 0) > 0.02
                    # Behind a leg of the table: from what is on its two sides.
                    m8 = (al * 255).astype(np.uint8)
                    c = cv2.inpaint(rit, cop.astype(np.uint8), 3, cv2.INPAINT_TELEA)
                    al = np.where(cop, cv2.inpaint(m8, cop.astype(np.uint8), 5, cv2.INPAINT_TELEA).astype(np.float32) / 255, al)
                colori[nome] = (c.astype(np.float32), al)
            # The table where leaves and the vase hide it.
            tav = solidi > 0.02
            nasc = cv2.dilate((np.maximum.reduce([alfa['davanti'], alfa['vaso'], alfa['sotto'] * (1 - maschera([q for _, _, q in SOLIDI[gruppo][4:5]]))]) > 0.03).astype(np.uint8), np.ones((5, 5))) > 0
            parti = [maschera([q], 0) > 0.3 for _, _, q in SOLIDI[gruppo]]
            colori[gruppo] = (riempi(rit, nasc & tav, parti[::-1]), solidi)
        else:
            colori[gruppo] = (f32, solidi)
        velo = np.clip(cv2.GaussianBlur(cv2.dilate(buco.astype(np.float32), np.ones((3, 3))), (0, 0), 1.2), 0, 1)
        colori[f'dietro-{gruppo}'] = (pulito, velo)

        for nome, (c, al) in colori.items():
            ys, xs = np.nonzero(al > 0.01)
            m = 3
            r = (max(0, xs.min() - m), max(0, ys.min() - m), min(w, xs.max() + 1 + m), min(h, ys.max() + 1 + m))
            pezzi[nome] = {
                'rgba': np.dstack([c, al * 255])[r[1]:r[3], r[0]:r[2]].clip(0, 255).astype(np.uint8),
                'quadro': [(r[0] * s + bx0) / v.W, (r[1] * s + by0) / v.H, (r[2] * s + bx0) / v.W, (r[3] * s + by0) / v.H],
            }

        # Faces, in cm.
        def su_piano(piano, p):
            d, k = v.raggio(p), piano
            t = np.dot(k[0], k[1]) / np.dot(k[1], d)
            return d * t

        def piano(q):
            y = {'piano': PIANO_Y}.get(q.get('y'), q.get('y'))
            if 'bordo' in q:
                base = piano({'z': q['z']}) if 'z' in q else piano({'y': y})
                p1, p2 = [su_piano(base, T(p)) for p in q['bordo']]
                verso = np.array([0, 0, 1.0]) if 'z' in q else np.array([0, 1.0, 0])
                n = np.cross(p2 - p1, verso)
                return p1, n / np.linalg.norm(n)
            if 'x' in q:
                p1 = su_piano(piano({'z': q['z']}), T(q['x']))
                return p1, np.array([1.0, 0, 0])
            if 'zy' in q:
                return su_piano(piano({'y': y}), T(q['zy'])), np.array([0, 0, 1.0])
            if 'z' in q:
                return np.array([0, 0, v.terra(T((0, q['z'])))]), np.array([0, 0, 1.0])
            return np.array([0, float(y), 0]), np.array([0, 1.0, 0])

        for nome, q, poligono in SOLIDI[gruppo]:
            k = piano(q)
            facce.append({'pezzo': gruppo, 'punti': [su_piano(k, T(p)) for p in poligono]})
        if gruppo == 'tavolo':
            for nome, d in FOGLI.items():
                pp = T(d['piede'])
                if d.get('sopra'):
                    z = PIANO_Y / v.raggio(pp)[1]
                else:
                    z = v.terra(pp)
                z += d['raggio']
                u0, v0, u1, v1 = pezzi[nome]['quadro']
                punti = [v.raggio((a * v.W, b * v.H)) * z for a, b in ((u0, v0), (u1, v0), (u1, v1), (u0, v1))]
                facce.append({'pezzo': nome, 'punti': punti, 'perno': [float((v.raggio(pp) * z)[0]), float(z)]})
        if PROVE:
            cv2.imwrite(str(PROVE / f'{v.nome}-{gruppo}-pulito.png'), pulito)
            seg = rit.copy()
            for _, _, q in SOLIDI[gruppo]:
                cv2.polylines(seg, [np.round(np.array([L(p) for p in q])).astype(np.int32)], True, (255, 255, 0), 1, cv2.LINE_AA)
            cv2.imwrite(str(PROVE / f'{v.nome}-{gruppo}-facce.png'), seg)
            for nome, (c, al) in colori.items():
                cv2.imwrite(str(PROVE / f'{v.nome}-{gruppo}-{nome}.png'), (c * al[..., None] + np.array([255, 0, 255]) * (1 - al[..., None])).clip(0, 255).astype(np.uint8))
    return pezzi, facce


def componi(pezzi, larghezza=1024, aria=6):
    """All pieces on one sheet, in rows; returns it and each one's place on it."""
    dove, x, y, riga = {}, 0, 0, 0
    for nome in sorted(pezzi, key=lambda n: -pezzi[n]['rgba'].shape[0]):
        h, w = pezzi[nome]['rgba'].shape[:2]
        if x + w > larghezza:
            x, y, riga = 0, y + riga + aria, 0
        dove[nome] = (x, y, w, h)
        x, riga = x + w + aria, max(riga, h)
    foglio = np.zeros((y + riga, larghezza, 4), np.uint8)
    for nome, (x, y, w, h) in dove.items():
        foglio[y:y + h, x:x + w] = pezzi[nome]['rgba']
    H, W = foglio.shape[:2]
    return foglio, {n: [x / W, y / H, (x + w) / W, (y + h) / H] for n, (x, y, w, h) in dove.items()}


def main():
    largo, alto = Vista('orizzontale'), Vista('verticale')
    identita = np.array([[1.0, 0, 0], [0, 1.0, 0]])
    dati = {'nota': 'Written by scripts/mobili-ingresso/genera.py, not by hand (0.9.4, ADR-024). The furniture of the hall: `sala`: the hall it was measured in (a test compares it with ingresso-sala.json); `pezzi`: where each piece lies in the hall picture (`quadro`) and on the sheet mobili-*.webp (`foglio`), as fractions: left, top, right, bottom; `dietro`: the wall and floor behind them; `facce`: polygons in cm, as in sala.mjs; with `perno` (x, z) a sheet that turns towards the visitor.'}
    for v in (largo, alto):
        print(v.nome)
        mappe = {g: identita if v is largo else trova(largo.img, alto.img, d) for g, d in GRUPPI.items()}
        pezzi, facce = lavora(v, mappe)
        foglio, posti = componi(pezzi)
        uscita = RADICE / f'src/assets/ingresso/mobili-{v.nome}.webp'
        Image.fromarray(cv2.cvtColor(foglio, cv2.COLOR_BGRA2RGBA)).save(uscita, quality=68, alpha_quality=70, method=6)
        print('  sheet', foglio.shape[1], 'x', foglio.shape[0], uscita.stat().st_size, 'bytes')
        g4 = lambda l: [round(float(x), 5) for x in l]
        voce = lambda n: {'quadro': g4(pezzi[n]['quadro']), 'foglio': g4(posti[n])}
        dati[v.nome] = {
            'sala': {k: v.o[k] for k in ('punto', 'fuoco', 'mezzaLarghezza', 'fondo')},
            'pezzi': {n: voce(n) for n in pezzi if not n.startswith('dietro-')},
            'dietro': [voce(n) for n in pezzi if n.startswith('dietro-')],
            'facce': [{**{k: ([round(x, 1) for x in w] if k == 'perno' else w) for k, w in f.items() if k != 'punti'}, 'punti': [[round(float(c), 1) for c in p] for p in f['punti']]} for f in facce],
        }
    testo = json.dumps(dati, ensure_ascii=False, separators=(', ', ': '))
    testo = testo.replace('{"pezzo"', '\n    {"pezzo"').replace(', "verticale"', ',\n  "verticale"').replace(', "orizzontale"', ',\n  "orizzontale"')
    (RADICE / 'src/data/ingresso-mobili.json').write_text(testo + '\n')


main()
