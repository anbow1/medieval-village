#!/usr/bin/env python3
"""Mends the figures that thinning tore: takes off the loose straps that hang in the air round them, puts a
closed body under the armour so that no gap shows the meadow behind, and gives the hussar his forearms.
Run once per model (a mended one carries "mended"):  python3 tools/assets/mend_figures.py"""
import json
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parents[2] / 'public/assets/marchland/soldiers'
RINGS, SIDES = 7, 10
# Bones that hold a limb or the trunk; hands, feet and weapons keep only their own surface
CORE = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm',
        'LeftUpLeg', 'LeftLeg', 'RightUpLeg', 'RightLeg']


def parts(p, t):
    ids, par = {}, []

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a
    w = np.empty(len(p), int)
    for i, q in enumerate(np.round(p, 3)):
        w[i] = ids.setdefault(tuple(q), len(ids))
    par = list(range(len(ids)))
    for a, b, c in w[t]:
        par[find(a)] = find(b)
        par[find(b)] = find(c)
    return np.array([find(a) for a in w[t[:, 0]]])


def area(p, t):
    return np.linalg.norm(np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]), axis=1) / 2


def without_straps(p, t, keep, thin):
    """Leaves out the slivers with nothing broad beside them: laces and straps that lost what they held."""
    q = p[t]
    long = np.max([np.linalg.norm(q[:, k] - q[:, k - 1], axis=1) for k in range(3)], axis=0)
    tall = 2 * area(p, t) / np.maximum(long, 1e-6)
    broad = (tall > thin * 1.4) | keep[t].any(1)
    rng = np.random.default_rng(2)
    mix = rng.dirichlet([1, 1, 1], 60)
    solid = np.einsum('sk,tkx->tsx', mix, q[broad]).reshape(-1, 3)
    ok = np.ones(len(t), bool)
    for k in np.where(~broad & (tall < thin))[0]:
        gap = max(np.min(((solid - c) ** 2).sum(1)) for c in (q[k].mean(0), *q[k]))
        ok[k] = gap < 0.016 ** 2
    return t[ok]


def tube(s, axis):
    """A closed barrel just under the points `s` (their places), along `axis`; None where there is too little."""
    mid = np.median(s, 0)
    side = np.cross(axis, [0.3, 0.1, 0.9])
    side /= np.linalg.norm(side)
    up = np.cross(axis, side)
    h = (s - mid) @ axis
    lo, hi = np.percentile(h, [2, 98])
    ring = np.clip(((h - lo) / (hi - lo) * RINGS).astype(int), 0, RINGS - 1)
    centre = [np.zeros(3)] * RINGS
    r = np.full((RINGS, SIDES), np.nan)
    for i in range(RINGS):
        q = s[ring == i] - mid
        if len(q) < 12:
            continue
        a, b = q @ side, q @ up
        ca, cb = (np.percentile(a, 5) + np.percentile(a, 95)) / 2, (np.percentile(b, 5) + np.percentile(b, 95)) / 2
        centre[i] = side * ca + up * cb
        ang = ((np.arctan2(b - cb, a - ca) / (2 * np.pi) + 1) % 1 * SIDES).astype(int) % SIDES
        d = np.hypot(a - ca, b - cb)
        for k in range(SIDES):
            if (ang == k).sum() >= 3:
                r[i, k] = np.percentile(d[ang == k], 8)
        good = ~np.isnan(r[i])
        if good.sum() >= 4:
            x = np.arange(SIDES)
            r[i] = np.interp(x, x[good], r[i][good], period=SIDES)
        else:
            r[i] = np.nan
    # Where the plates bow in, the body goes with its neighbours, or its flat sides would show through
    r = np.fmin(r, np.fmin(np.roll(r, 1, 1), np.roll(r, -1, 1)) * 1.06)
    r = np.fmin(r, np.nanmedian(r) * 1.4)
    good = np.where(~np.isnan(r[:, 0]))[0]
    if len(good) < 3:
        return None
    pts = []
    for i in good:
        for k in range(SIDES):
            a = (k + 0.5) / SIDES * 2 * np.pi
            rr = max(0.01, min(r[i, k], np.median(r[i]) * 1.5) * 0.92 - 0.008)
            pts.append(mid + centre[i] + axis * (lo + (i + 0.5) / RINGS * (hi - lo)) + (side * np.cos(a) + up * np.sin(a)) * rr)
    n = len(good)
    tris = []
    for i in range(n - 1):
        for k in range(SIDES):
            a, b = i * SIDES + k, i * SIDES + (k + 1) % SIDES
            tris += [[a, b, a + SIDES], [b, b + SIDES, a + SIDES]]
    for i, turn in ((0, False), (n - 1, True)):
        for k in range(1, SIDES - 1):
            q = [i * SIDES, i * SIDES + k, i * SIDES + k + 1]
            tris.append(q if turn else q[::-1])
    return np.array(pts), np.array(tris)


def normals(p, t):
    n = np.zeros_like(p)
    f = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
    for k in range(3):
        np.add.at(n, t[:, k], f)
    return n / np.maximum(1e-9, np.linalg.norm(n, axis=1))[:, None]


def outward(p, t):
    f = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
    return t if ((p[t].mean(1) - p.mean(0)) * f).sum() > 0 else t[:, ::-1]


def write(path, m, arrays):
    for key, (a, digits) in arrays.items():
        m[key] = [int(v) if digits == 0 else round(float(v), digits) for v in np.asarray(a).ravel()]
    m['mended'] = True
    path.write_text(json.dumps(m, separators=(',', ':')))


def foot(name, thin):
    path = HERE / f'{name}.json'
    m = json.loads(path.read_text())
    if m.get('mended'):
        return print(name, 'is mended already')
    g = lambda k, w: np.array(m[k], float).reshape(-1, w)
    p, nor, col, surf, skin, wt = g('positions', 3), g('normals', 3), g('colours', 3), g('surface', 3), g('skin', 4), g('weights', 4)
    t = np.array(m['triangles']).reshape(-1, 3)
    before = len(t)
    main = skin[np.arange(len(p)), wt.argmax(1)].astype(int)
    arms = np.isin(main, [i for i, b in enumerate(m['bones']) if 'joint' in b.lower() or 'Hand' in b])
    neck = np.isin(main, [m['bones'].index('Neck'), m['bones'].index('Head')])
    nb = len(m['bones'])
    bone = np.array(m['frames'], float).reshape(-1, nb, 3, 4)
    h = np.c_[p, np.ones(len(p))]
    # A strap that lies along the hip in the rest pose hangs clear of it once he moves
    for f in [c['start'] + c['frames'] // 3 for c in m['clips'] if not c['name'].startswith('death')]:
        posed = sum(np.einsum('nij,nj->ni', bone[f][skin[:, k].astype(int)], h) * wt[:, k:k + 1] for k in range(4))
        t = without_straps(posed, t, arms | neck, thin)
    rng = np.random.default_rng(1)
    ar = area(p, t)
    pick = rng.choice(len(t), 60000, p=ar / ar.sum())
    u = np.sort(rng.random((60000, 2)), axis=1)
    mix = np.c_[u[:, 0], u[:, 1] - u[:, 0], 1 - u[:, 1]]
    s = (p[t[pick]] * mix[..., None]).sum(1)
    # A corner of a triangle speaks for the bones it hangs on
    near = t[pick][np.arange(60000), mix.argmax(1)]
    out = [[p], [nor], [col], [surf], [skin], [wt], [t]]
    size = len(p)
    for bone in CORE:
        b = m['bones'].index(bone)
        mine = ((skin[near] == b) & (wt[near] > 0.4)).any(1) & ~arms[near]
        q = s[mine]
        if len(q) < 200:
            continue
        axis = np.linalg.svd(q - q.mean(0), full_matrices=False)[2][0] if ('Arm' in bone or 'Leg' in bone) else np.array([0.0, 1, 0])
        made = tube(q, axis)
        if made is None:
            continue
        cp, ct = made
        ct = outward(cp, ct)
        src = near[mine]
        nn = np.array([src[((q - v) ** 2).sum(1).argsort()[:24]] for v in cp])
        own = np.zeros((len(cp), 4))
        own[:, 0] = b
        one = np.zeros((len(cp), 4))
        one[:, 0] = 1
        cs = np.median(surf[nn], 1)
        for lst, a in zip(out, (cp, normals(cp, ct), np.median(col[nn], 1) * 0.85, cs, own, one, ct + size)):
            lst.append(a)
        size += len(cp)
    p, nor, col, surf, skin, wt, t = [np.vstack(a) for a in out]
    used = np.unique(t)
    new = np.zeros(len(p), int)
    new[used] = np.arange(len(used))
    write(path, m, {'positions': (p[used], 4), 'normals': (nor[used], 3), 'colours': (col[used], 3), 'surface': (surf[used], 3),
                    'skin': (skin[used], 0), 'weights': (wt[used], 4), 'triangles': (new[t], 0)})
    print(name, before, '->', len(t), 'triangles')


def forearms(name):
    """A sleeve from the elbow, where the thinned coat ends, to the wrist."""
    path = HERE / f'{name}.json'
    m = json.loads(path.read_text())
    if m.get('mended'):
        return print(name, 'is mended already')
    p, nor, col = (np.array(m[k], float).reshape(-1, 3) for k in ('positions', 'normals', 'colours'))
    surf = np.array(m['surface'], float).reshape(-1, 2)
    limbs = np.array(m['limbs'])
    t = np.array(m['triangles']).reshape(-1, 3)
    size, before = len(p), len(t)
    for limb in (3, 4):
        side = -1 if p[limbs == limb, 0].mean() < 0 else 1
        hand = p[(limbs == limb) & (p[:, 1] < 0.92)]
        wrist = hand[hand[:, 2].argsort()[-14:]].mean(0)
        sleeve = (p[:, 0] * side > 0.17) & (p[:, 1] > 1.0) & (p[:, 1] < 1.16)
        elbow = p[sleeve].mean(0)
        axis = (wrist - elbow) / np.linalg.norm(wrist - elbow)
        a = np.cross(axis, [0, 1, 0])
        a /= np.linalg.norm(a)
        b = np.cross(axis, a)
        rows = [(elbow - axis * 0.02, 0.052), (elbow * 0.6 + wrist * 0.4, 0.05), (wrist + axis * 0.015, 0.036)]
        cp = np.array([c + (a * np.cos(x) + b * np.sin(x)) * r for c, r in rows for x in np.arange(8) / 8 * 2 * np.pi])
        ct = np.array([q for i in (0, 8) for k in range(8) for q in
                       ([i + k, i + (k + 1) % 8, i + k + 8], [i + (k + 1) % 8, i + (k + 1) % 8 + 8, i + k + 8])])
        ct = outward(cp, ct)
        p, nor = np.vstack([p, cp]), np.vstack([nor, normals(cp, ct)])
        col = np.vstack([col, np.tile(np.median(col[np.where(sleeve)[0]], 0), (24, 1))])
        surf = np.vstack([surf, np.tile([0.0, 0.85], (24, 1))])
        limbs = np.r_[limbs, np.full(24, limb)]
        t = np.vstack([t, ct + size])
        size += 24
    write(path, m, {'positions': (p, 4), 'normals': (nor, 3), 'colours': (col, 3), 'surface': (surf, 3), 'limbs': (limbs, 0), 'triangles': (t, 0)})
    print(name, before, '->', len(t), 'triangles')


foot('swordsman', 0.03)
foot('landsknecht', 0.012)
forearms('hussar_rider')
