//! Element bodies as world-space triangles with their door and window
//! openings cut, plus the feature edges a drawing shows.

use crate::outward::{closes, outward};
use crate::thin::{Corners, folds, lines, parted, settle, trim};
use rvt::ifc::IfcModel;
use rvt::ifc::entities::{Extrusion, IfcEntity, PropertyValue};
use rvt::ifc::gltf::{GltfDocument, build_gltf};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};
use std::rc::Rc;

/// Spreads keys made of a few numbers, which is all there are here, much
/// faster than the usual way, which guards against keys chosen to do harm.
#[derive(Clone, Copy, Default)]
pub struct Quick(u64);

impl Hasher for Quick {
    fn write(&mut self, bytes: &[u8]) {
        for part in bytes.chunks(8) {
            let mut n = [0; 8];
            n[..part.len()].copy_from_slice(part);
            self.write_u64(u64::from_le_bytes(n));
        }
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0.rotate_left(5) ^ n).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    fn write_u32(&mut self, n: u32) {
        self.write_u64(n.into());
    }
    fn write_usize(&mut self, n: usize) {
        self.write_u64(n as u64);
    }
    fn finish(&self) -> u64 {
        self.0.rotate_left(26)
    }
}

pub type Map<K, V> = HashMap<K, V, BuildHasherDefault<Quick>>;
pub type Set<K> = HashSet<K, BuildHasherDefault<Quick>>;

const FT: f64 = 0.3048;
pub(crate) type V3 = [f64; 3];

pub(crate) fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
pub(crate) fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub(crate) fn cross(a: V3, b: V3) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
pub(crate) fn unit(a: V3) -> Option<V3> {
    let l = dot(a, a).sqrt();
    (l > 1e-12).then(|| [a[0] / l, a[1] / l, a[2] / l])
}

/// Triangles in feet, welded.
#[derive(Debug, Default, Clone)]
pub struct Tri {
    pub v: Vec<V3>,
    pub t: Vec<[u32; 3]>,
}

/// Merges points that agree to about 0.03 mm. They are looked up by the small
/// cube they fall in, and one near a cube's side is looked for next door too.
#[derive(Default)]
pub struct Weld {
    map: Map<[i64; 3], u32>,
    out: Tri,
}

impl Weld {
    pub fn point(&mut self, p: V3) -> u32 {
        const CUBE: f64 = 10_000.0;
        const NEAR: f64 = 0.15;
        let key = p.map(|c| (c * CUBE).round() as i64);
        if let Some(&i) = self.map.get(&key) {
            return i;
        }
        let lo = p.map(|c| (c * CUBE - NEAR).round() as i64);
        let hi = p.map(|c| (c * CUBE + NEAR).round() as i64);
        if lo != hi {
            for x in lo[0]..=hi[0] {
                for y in lo[1]..=hi[1] {
                    for z in lo[2]..=hi[2] {
                        let Some(&i) = self.map.get(&[x, y, z]) else {
                            continue;
                        };
                        let d = sub(self.out.v[i as usize], p);
                        if d.iter().all(|c| c.abs() * CUBE < NEAR) {
                            return i;
                        }
                    }
                }
            }
        }
        self.out.v.push(p);
        let i = (self.out.v.len() - 1) as u32;
        self.map.insert(key, i);
        i
    }
    pub(crate) fn points(self) -> Vec<V3> {
        self.out.v
    }
    fn tri(&mut self, a: V3, b: V3, c: V3) {
        let t = [self.point(a), self.point(b), self.point(c)];
        if t[0] != t[1] && t[1] != t[2] && t[2] != t[0] {
            self.out.t.push(t);
        }
    }
    fn fan(&mut self, poly: &[V3]) {
        for i in 1..poly.len().saturating_sub(1) {
            self.tri(poly[0], poly[i], poly[i + 1]);
        }
    }
}

/// A hole to cut: a convex outline in the plane of `a` and `b`, reaching from
/// `c0` to `c1` along `c`.
#[derive(Debug, Clone)]
pub struct Prism {
    pub o: V3,
    pub a: V3,
    pub b: V3,
    pub c: V3,
    pub poly: Vec<[f64; 2]>,
    pub c0: f64,
    pub c1: f64,
}

#[derive(Clone, Copy)]
struct P {
    w: V3,
    u: V3,
}

/// The parts of `poly` where `d` is positive and negative. A polygon lying in
/// the plane counts as positive, so it is kept.
fn split(poly: &[P], d: &dyn Fn(V3) -> f64) -> (Vec<P>, Vec<P>) {
    const EPS: f64 = 1e-6;
    let ds: Vec<f64> = poly.iter().map(|p| d(p.u)).collect();
    if !ds.iter().any(|&x| x < -EPS) {
        return (poly.to_vec(), Vec::new());
    }
    if !ds.iter().any(|&x| x > EPS) {
        return (Vec::new(), poly.to_vec());
    }
    let (mut pos, mut neg) = (Vec::new(), Vec::new());
    for i in 0..poly.len() {
        let j = (i + 1) % poly.len();
        let (di, dj) = (ds[i], ds[j]);
        if di >= -EPS {
            pos.push(poly[i]);
        }
        if di <= EPS {
            neg.push(poly[i]);
        }
        if (di > EPS && dj < -EPS) || (di < -EPS && dj > EPS) {
            // Ends in a fixed order, so both faces on an edge get the same point.
            let (p, q, dp, dq) = if poly[i].w < poly[j].w {
                (poly[i], poly[j], di, dj)
            } else {
                (poly[j], poly[i], dj, di)
            };
            let t = dp / (dp - dq);
            let mix = |a: V3, b: V3| {
                [
                    a[0] + (b[0] - a[0]) * t,
                    a[1] + (b[1] - a[1]) * t,
                    a[2] + (b[2] - a[2]) * t,
                ]
            };
            let m = P {
                w: mix(p.w, q.w),
                u: mix(p.u, q.u),
            };
            pos.push(m);
            neg.push(m);
        }
    }
    (pos, neg)
}

impl Prism {
    /// The hole as it goes through a solid made of these pieces: right through
    /// it, or not at all if it ends less than half-way in. Then it was made for
    /// something beside it.
    pub fn through(&self, pieces: &[&Tri]) -> Option<Prism> {
        /// Past the far side by this much, and layers this near are one.
        const PAST: f64 = 0.1;
        const TOUCH: f64 = 0.01;
        let n = self.poly.len() as f64;
        let mid = [0, 1].map(|k| self.poly.iter().map(|p| p[k]).sum::<f64>() / n);
        let faces: Vec<[V3; 3]> = pieces
            .iter()
            .flat_map(|m| m.t.iter().map(|t| t.map(|i| m.v[i as usize])))
            .map(|t| {
                t.map(|p| {
                    let r = sub(p, self.o);
                    [dot(r, self.a), dot(r, self.b), dot(r, self.c)]
                })
            })
            .collect();
        // Where the solid begins and ends along the hole, seen at one place in it.
        let hand = dot(cross(self.a, self.b), self.c).signum();
        let solid = |at: [f64; 2]| -> Vec<(f64, f64)> {
            let mut met: Vec<(f64, bool)> = faces
                .iter()
                .filter_map(|[a, b, c]| {
                    let side = |p: &V3, q: &V3| (q[0] - p[0]) * (at[1] - p[1]) - (q[1] - p[1]) * (at[0] - p[0]);
                    let s = [side(b, c), side(c, a), side(a, b)];
                    let whole: f64 = s.iter().sum();
                    let within = s.iter().all(|&x| x > 0.0) || s.iter().all(|&x| x < 0.0);
                    (within && whole.abs() > 1e-12)
                        .then(|| ((s[0] * a[2] + s[1] * b[2] + s[2] * c[2]) / whole, whole * hand < 0.0))
                })
                .collect();
            met.sort_by(|p, q| p.0.total_cmp(&q.0));
            let (mut runs, mut deep, mut from): (Vec<(f64, f64)>, i32, f64) = (Vec::new(), 0, 0.0);
            for (at, enters) in met {
                if enters && deep == 0 {
                    from = at;
                }
                deep += if enters { 1 } else { -1 };
                if deep < 0 {
                    return Vec::new();
                }
                if deep == 0 {
                    match runs.last_mut() {
                        Some(last) if from - last.1 < TOUCH => last.1 = at,
                        _ => runs.push((from, at)),
                    }
                }
            }
            if deep == 0 { runs } else { Vec::new() }
        };
        // Not quite the middle, which is often just where two faces meet.
        let place = |p: [f64; 2], k: f64| [0, 1].map(|i| mid[i] + (p[i] - mid[i]) * k + 1e-3 * (i as f64 + 1.7));
        let mut hole = self.clone();
        let here = solid(place(mid, 0.0));
        let share = |&(from, to): &(f64, f64)| (self.c1.min(to) - self.c0.max(from)) / (to - from).max(1e-9);
        for (from, to) in here.iter().copied().filter(|r| share(r) > 0.0 && share(r) < 0.5) {
            if self.c0 <= from {
                hole.c1 = hole.c1.min(from);
            } else if self.c1 >= to {
                hole.c0 = hole.c0.max(to);
            } else {
                return None;
            }
        }
        // It may slope, so that it ends elsewhere at the hole's corners.
        for at in std::iter::once(place(mid, 0.0)).chain(self.poly.iter().map(|&p| place(p, 0.98))) {
            let there = solid(at);
            if there.len() != here.len() {
                continue;
            }
            for ((from, to), _) in there.iter().zip(&here).filter(|(_, r)| share(r) >= 0.5) {
                hole.c0 = hole.c0.min(from - PAST);
                hole.c1 = hole.c1.max(to + PAST);
            }
        }
        (hole.c1 - hole.c0 > 1e-6).then_some(hole)
    }
}

impl Prism {
    /// The hole of something set into a solid, which goes on past the solid's
    /// edge if the two end at the same place or near it. None if the solid is
    /// open there already, or somewhere else altogether.
    pub fn set_into(&self, solid: &Tri) -> Option<Prism> {
        /// Half an inch.
        const NEAR: f64 = 0.042;
        let at: Vec<[f64; 2]> = solid.v.iter().map(|&p| [dot(sub(p, self.o), self.a), dot(sub(p, self.o), self.b)]).collect();
        let reach = |points: &[[f64; 2]], k: usize| {
            points.iter().map(|p| p[k]).fold([f64::INFINITY, f64::NEG_INFINITY], |r, x| [r[0].min(x), r[1].max(x)])
        };
        let (mut both, mut hole) = ([[0.0; 2]; 2], [[0.0; 2]; 2]);
        for k in 0..2 {
            let ([lo, hi], [from, to]) = (reach(&self.poly, k), reach(&at, k));
            both[k] = [lo.max(from), hi.min(to)];
            hole[k] = [if lo < from + NEAR { from - REACH } else { lo }, if hi > to - NEAR { to + REACH } else { hi }];
            if both[k][1] - both[k][0] < NEAR {
                return None;
            }
        }
        // Looked at in a few places, none where faces are likely to meet.
        let met = |s: [f64; 2]| {
            let p = [0, 1].map(|k| both[k][0] + (both[k][1] - both[k][0]) * s[k]);
            solid.t.iter().any(|t| {
                let [a, b, c] = t.map(|i| at[i as usize]);
                let side = |p: [f64; 2], q: [f64; 2], r: [f64; 2]| (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
                let s = [side(a, b, p), side(b, c, p), side(c, a, p)];
                s.iter().all(|&x| x > 0.0) || s.iter().all(|&x| x < 0.0)
            })
        };
        if ![[0.503, 0.507], [0.254, 0.251], [0.747, 0.258], [0.743, 0.752], [0.256, 0.749]].into_iter().any(met) {
            return None;
        }
        let [[x0, x1], [y0, y1]] = hole;
        Some(Prism { poly: vec![[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ..self.clone() })
    }
}

/// `mesh` with `prism` taken out and the sides of the hole closed.
pub fn subtract(mesh: &Tri, prism: &Prism) -> Tri {
    let to_u = |p: V3| {
        let r = sub(p, prism.o);
        [dot(r, prism.a), dot(r, prism.b), dot(r, prism.c)]
    };
    let us: Vec<V3> = mesh.v.iter().map(|&p| to_u(p)).collect();
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for u in &us {
        for k in 0..3 {
            lo[k] = lo[k].min(u[k]);
            hi[k] = hi[k].max(u[k]);
        }
    }
    let mut poly = prism.poly.clone();
    let area: f64 = (0..poly.len())
        .map(|i| {
            let (p, q) = (poly[i], poly[(i + 1) % poly.len()]);
            p[0] * q[1] - q[0] * p[1]
        })
        .sum();
    if poly.len() < 3 || area.abs() < 1e-9 {
        return mesh.clone();
    }
    if area < 0.0 {
        poly.reverse();
    }
    // An outline that stops at the body's own edge is carried just past it, so
    // no skin is left across the hole.
    for p in &mut poly {
        for k in 0..2 {
            if p[k] <= lo[k] + 2e-3 {
                p[k] = lo[k] - 1e-2;
            } else if p[k] >= hi[k] - 2e-3 {
                p[k] = hi[k] + 1e-2;
            }
        }
    }
    let n = poly.len();
    let (mut pl, mut ph) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
    for p in &poly {
        for k in 0..2 {
            pl[k] = pl[k].min(p[k]);
            ph[k] = ph[k].max(p[k]);
        }
    }
    if ph[0] <= lo[0]
        || pl[0] >= hi[0]
        || ph[1] <= lo[1]
        || pl[1] >= hi[1]
        || prism.c1 <= lo[2]
        || prism.c0 >= hi[2]
    {
        return mesh.clone();
    }
    // Outward unit normal and length of each side.
    let sides: Vec<([f64; 2], [f64; 2], [f64; 2], f64)> = (0..n)
        .filter_map(|i| {
            let (p, q) = (poly[i], poly[(i + 1) % n]);
            let d = [q[0] - p[0], q[1] - p[1]];
            let l = (d[0] * d[0] + d[1] * d[1]).sqrt();
            (l > 1e-9).then(|| (p, [d[0] / l, d[1] / l], [d[1] / l, -d[0] / l], l))
        })
        .collect();
    let mut weld = Weld::default();
    // Where the body's surface ends at each side of the hole: how far along the
    // side each piece of it begins and ends, and how deep it lies at both.
    let mut rims: Vec<Vec<[f64; 4]>> = vec![Vec::new(); sides.len()];
    for t in &mesh.t {
        let tri: Vec<P> = t
            .iter()
            .map(|&i| P {
                w: mesh.v[i as usize],
                u: us[i as usize],
            })
            .collect();
        let out = |k: usize, lo: f64, hi: f64| {
            tri.iter().all(|p| p.u[k] <= lo) || tri.iter().all(|p| p.u[k] >= hi)
        };
        if out(0, pl[0], ph[0]) || out(1, pl[1], ph[1]) || out(2, prism.c0, prism.c1) {
            weld.tri(tri[0].w, tri[1].w, tri[2].w);
            continue;
        }
        let mut inside = tri.clone();
        let mut kept: Vec<Vec<P>> = Vec::new();
        for (p, _, nrm, _) in &sides {
            let (o, i) = split(&inside, &|u| {
                (u[0] - p[0]) * nrm[0] + (u[1] - p[1]) * nrm[1]
            });
            if o.len() >= 3 {
                kept.push(o);
            }
            inside = i;
            if inside.len() < 3 {
                break;
            }
        }
        for (sign, at) in [(-1.0, prism.c0), (1.0, prism.c1)] {
            if inside.len() < 3 {
                break;
            }
            let (o, i) = split(&inside, &|u| sign * (u[2] - at));
            if o.len() >= 3 {
                kept.push(o);
            }
            inside = i;
        }
        if inside.len() < 3 {
            weld.tri(tri[0].w, tri[1].w, tri[2].w);
            continue;
        }
        for k in &kept {
            weld.fan(&k.iter().map(|p| p.w).collect::<Vec<_>>());
        }
        for (s, (p, dir, nrm, _)) in sides.iter().enumerate() {
            for i in 0..inside.len() {
                let (x, y) = (inside[i].u, inside[(i + 1) % inside.len()].u);
                let d = |u: V3| (u[0] - p[0]) * nrm[0] + (u[1] - p[1]) * nrm[1];
                if d(x).abs() < 1e-5 && d(y).abs() < 1e-5 {
                    let along = |u: V3| (u[0] - p[0]) * dir[0] + (u[1] - p[1]) * dir[1];
                    let (from, to) = (along(x), along(y));
                    if (to - from).abs() > 1e-6 {
                        rims[s].push(if from < to { [from, to, x[2], y[2]] } else { [to, from, y[2], x[2]] });
                    }
                }
            }
        }
    }
    for ((p, dir, _, _), rim) in sides.iter().zip(&rims) {
        let at = |along: f64, w: f64| -> V3 {
            let (u, v) = (p[0] + dir[0] * along, p[1] + dir[1] * along);
            let mut r = prism.o;
            for k in 0..3 {
                r[k] += prism.a[k] * u + prism.b[k] * v + prism.c[k] * w;
            }
            r
        };
        // Facing into the hole.
        let want = [
            -(prism.a[0] * dir[1] - prism.b[0] * dir[0]),
            -(prism.a[1] * dir[1] - prism.b[1] * dir[0]),
            -(prism.a[2] * dir[1] - prism.b[2] * dir[0]),
        ];
        for [from, to, a, b, c, d] in between(rim) {
            let q = [at(from, a), at(from, c), at(to, d), at(to, b)];
            let nrm = add(cross(sub(q[1], q[0]), sub(q[2], q[0])), cross(sub(q[2], q[0]), sub(q[3], q[0])));
            if dot(nrm, want) >= 0.0 {
                weld.fan(&q);
            } else {
                weld.fan(&[q[3], q[2], q[1], q[0]]);
            }
        }
    }
    weld.out
}

/// What a side of a hole needs to close it: from, to, and how deep it begins
/// and ends at each. `rim` is where the surface meets that side, front and back.
fn between(rim: &[[f64; 4]]) -> Vec<[f64; 6]> {
    const SAME: f64 = 1e-4;
    let deep = |r: &[f64; 4], x: f64| r[2] + (r[3] - r[2]) * (x - r[0]) / (r[1] - r[0]);
    let mut stops: Vec<f64> = rim.iter().flat_map(|r| [r[0], r[1]]).collect();
    stops.sort_by(f64::total_cmp);
    stops.dedup_by(|b, a| *b - *a < SAME);
    let mut out: Vec<[f64; 6]> = Vec::new();
    for pair in stops.windows(2) {
        let (from, to) = (pair[0], pair[1]);
        let mid = (from + to) / 2.0;
        let mut here: Vec<&[f64; 4]> = rim.iter().filter(|r| r[0] < mid && r[1] > mid).collect();
        here.sort_by(|a, b| deep(a, mid).total_cmp(&deep(b, mid)));
        if here.len() % 2 == 1 {
            // A gap in the surface: from the first of it to the last.
            here = vec![here[0], here[here.len() - 1]];
        }
        for two in here.chunks_exact(2) {
            let new = [deep(two[0], from), deep(two[0], to), deep(two[1], from), deep(two[1], to)];
            if new[2] - new[0] < SAME && new[3] - new[1] < SAME {
                continue;
            }
            // The one before, if this only carries it on.
            let last = out.iter_mut().find(|q| {
                let on = |a: f64, b: f64, x: f64| a + (b - a) * (x - q[0]) / (q[1] - q[0]);
                q[1] == from
                    && (q[3] - new[0]).abs() < SAME
                    && (q[5] - new[2]).abs() < SAME
                    && (on(q[2], q[3], to) - new[1]).abs() < SAME
                    && (on(q[4], q[5], to) - new[3]).abs() < SAME
            });
            match last {
                Some(q) => (q[1], q[3], q[5]) = (to, new[1], new[3]),
                None => out.push([from, to, new[0], new[1], new[2], new[3]]),
            }
        }
    }
    out
}

/// Whether faces with these normals leave a line where they meet: each
/// direction must be met by a partner facing the same way, or nearly so, with
/// at least `near` for the cosine of the angle between them.
pub(crate) fn is_feature(normals: &[V3], near: f64) -> bool {
    let mut used = vec![false; normals.len()];
    for i in 0..normals.len() {
        if used[i] {
            continue;
        }
        used[i] = true;
        let mut count = 1;
        for j in i + 1..normals.len() {
            if !used[j] && dot(normals[i], normals[j]) > near {
                used[j] = true;
                count += 1;
            }
        }
        if count % 2 == 1 {
            return true;
        }
    }
    false
}

/// Faces at less than 20° to each other leave no line.
const NEAR: f64 = 0.94;

/// The edges a drawing of `mesh` shows, as pairs of points.
pub fn feature_edges(mesh: &Tri) -> Vec<[V3; 2]> {
    drawn_edges(mesh, &|_, normals| is_feature(normals, NEAR))
}

/// The same, where `shows` says so of an edge that several faces meet at.
fn drawn_edges(mesh: &Tri, shows: &dyn Fn((u32, u32), &[V3]) -> bool) -> Vec<[V3; 2]> {
    let mut by_edge: Map<(u32, u32), Vec<V3>> = Map::with_capacity_and_hasher(mesh.t.len() * 2, Default::default());
    for t in &mesh.t {
        let [a, b, c] = t.map(|i| mesh.v[i as usize]);
        let Some(n) = unit(cross(sub(b, a), sub(c, a))) else {
            continue;
        };
        for (i, j) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
            by_edge.entry((i.min(j), i.max(j))).or_default().push(n);
        }
    }
    let mut out = Vec::new();
    // Edges with one face only: either a true border or half of an edge the
    // cutter split on one side. Those are paired up along their shared line.
    type Piece = (f64, f64, V3);
    let mut lines: BTreeMap<[i64; 6], (V3, V3, Vec<Piece>)> = BTreeMap::new();
    let mut keys: Vec<_> = by_edge.keys().copied().collect();
    keys.sort_unstable();
    for key in keys {
        let normals = &by_edge[&key];
        let (a, b) = (mesh.v[key.0 as usize], mesh.v[key.1 as usize]);
        if normals.len() > 1 {
            if shows(key, normals) {
                out.push([a, b]);
            }
            continue;
        }
        let Some(mut d) = unit(sub(b, a)) else {
            continue;
        };
        let lead = d.iter().copied().find(|c| c.abs() > 1e-6).unwrap_or(1.0);
        if lead < 0.0 {
            d = [-d[0], -d[1], -d[2]];
        }
        let along = dot(a, d);
        let base = [a[0] - d[0] * along, a[1] - d[1] * along, a[2] - d[2] * along];
        let q = |x: f64, s: f64| (x * s).round() as i64;
        let line = [
            q(d[0], 1e3),
            q(d[1], 1e3),
            q(d[2], 1e3),
            q(base[0], 500.0),
            q(base[1], 500.0),
            q(base[2], 500.0),
        ];
        let (x, y) = (dot(a, d), dot(b, d));
        lines
            .entry(line)
            .or_insert_with(|| (base, d, Vec::new()))
            .2
            .push((x.min(y), x.max(y), normals[0]));
    }
    for (base, d, pieces) in lines.values() {
        let mut stops: Vec<f64> = pieces.iter().flat_map(|p| [p.0, p.1]).collect();
        stops.sort_by(f64::total_cmp);
        stops.dedup_by(|a, b| (*a - *b).abs() < 1e-4);
        let mut open: Option<f64> = None;
        let at = |t: f64| [base[0] + d[0] * t, base[1] + d[1] * t, base[2] + d[2] * t];
        for w in stops.windows(2) {
            let mid = (w[0] + w[1]) / 2.0;
            let normals: Vec<V3> = pieces
                .iter()
                .filter(|p| p.0 < mid && p.1 > mid)
                .map(|p| p.2)
                .collect();
            let feature = !normals.is_empty() && is_feature(&normals, NEAR);
            match (feature, open) {
                (true, None) => open = Some(w[0]),
                (false, Some(from)) => {
                    out.push([at(from), at(w[0])]);
                    open = None;
                }
                _ => {}
            }
        }
        if let (Some(from), Some(&end)) = (open, stops.last()) {
            out.push([at(from), at(end)]);
        }
    }
    out
}

/// How much further than what it goes through a hole is made, in feet.
const REACH: f64 = 0.1;
/// Thicker than any door, and than all but the thickest walls.
const BOX: f64 = 2.0;

/// Which walls have an opening written for what else cuts them.
fn written(model: &IfcModel) -> Set<(usize, usize)> {
    model
        .entities
        .iter()
        .filter_map(|e| match e {
            IfcEntity::WallCutOpening { host, reference_from, .. } => Some((*host, *reference_from)),
            _ => None,
        })
        .collect()
}

/// Every hole the model cuts, by the entity it is cut in, but for those that
/// curtain walls make: see `fronts`.
pub fn prisms(model: &IfcModel) -> BTreeMap<usize, Vec<Prism>> {
    let mut out: BTreeMap<usize, Vec<Prism>> = BTreeMap::new();
    let frame = |index: usize| -> Option<(V3, f64, &str)> {
        match model.entities.get(index)? {
            IfcEntity::BuildingElement {
                location_feet,
                rotation_radians,
                ifc_type,
                ..
            } => Some((
                location_feet.unwrap_or([0.0; 3]),
                rotation_radians.filter(|r| r.is_finite()).unwrap_or(0.0),
                ifc_type,
            )),
            _ => None,
        }
    };
    let ring = |points: &[(f64, f64)]| points.iter().map(|p| [p.0, p.1]).collect::<Vec<_>>();
    let mut add = |host: usize, prism: Prism| {
        let pieces = convex_pieces(&prism.poly);
        for poly in pieces {
            out.entry(host).or_default().push(Prism {
                poly,
                ..prism.clone()
            });
        }
    };
    // How long something is and how thick.
    let sizes = |b: &Extrusion| (b.width_feet.max(b.depth_feet), b.width_feet.min(b.depth_feet));
    // Where a wall stands, which way its long side runs, and its sizes.
    let run = |index: usize| -> Option<(V3, f64, (f64, f64))> {
        let (o, turn, _) = frame(index)?;
        match model.entities.get(index)? {
            IfcEntity::BuildingElement { extrusion: Some(b), .. } => {
                let aside = if b.depth_feet > b.width_feet { std::f64::consts::FRAC_PI_2 } else { 0.0 };
                Some((o, turn + aside, sizes(b)))
            }
            _ => None,
        }
    };
    // The hole that what stands in a wall, a floor or a roof makes in it.
    let opening = |index: usize, host: usize| -> Option<Prism> {
        let Some(IfcEntity::BuildingElement { extrusion: Some(body), .. }) = model.entities.get(index) else {
            return None;
        };
        let ((o, turn, _), (_, host_turn, host_type)) = (frame(index)?, frame(host)?);
        let cut = model.opening_cuts.get(&index);
        let in_wall = host_type.starts_with("IFCWALL") || host_type == "IFCCURTAINWALL";
        let own = sizes(body);
        let (host_turn, wall) = match run(host) {
            Some((_, turn, wall)) if in_wall => (turn, wall),
            _ => (host_turn, (0.0, 0.0)),
        };
        if in_wall && cut.is_none() {
            if own.1 > BOX && wall.1 > BOX && wall.1 * 4.0 > wall.0 {
                // Boxes round a door and a wall that run at an angle.
                // Where in the wall's the hole would be, they don't say.
                return None;
            }
            let off = (turn - host_turn).rem_euclid(std::f64::consts::FRAC_PI_2);
            if off.min(std::f64::consts::FRAC_PI_2 - off) > 0.02 {
                // The wall runs at an angle to what is known of the
                // door: the hole goes the wall's way, as wide as the
                // door is said to be or as its box leaves room for.
                let (sin, cos) = host_turn.sin_cos();
                let (wide, high) = model
                    .filler_sizes
                    .get(&index)
                    .map_or((own.1 / (off.sin() + off.cos()), body.height_feet), |s| (s.width_feet, s.height_feet));
                let half = wide / 2.0;
                return Some(Prism {
                    o,
                    a: [cos, sin, 0.0],
                    b: [0.0, 0.0, 1.0],
                    c: [-sin, cos, 0.0],
                    poly: vec![[-half, 0.0], [half, 0.0], [half, high], [-half, high]],
                    c0: -wall.1 - REACH,
                    c1: wall.1 + REACH,
                });
            }
        }
        let (dx, dy) = cut.map_or((body.width_feet, body.depth_feet), |c| {
            (c.x_dim_feet, c.y_dim_feet)
        });
        let [cx, cy] = cut.map_or([0.0, 0.0], |c| c.centre_feet);
        let [z0, dz] = cut
            .and_then(|c| c.z_range_feet)
            .unwrap_or([0.0, body.height_feet]);
        let x = [turn.cos(), turn.sin(), 0.0];
        let y = [-turn.sin(), turn.cos(), 0.0];
        let z = [0.0, 0.0, 1.0];
        let box2 = |c: f64, d: f64, lo: f64, hi: f64| {
            vec![
                [c - d / 2.0, lo],
                [c + d / 2.0, lo],
                [c + d / 2.0, hi],
                [c - d / 2.0, hi],
            ]
        };
        Some(if in_wall {
            let across = [-host_turn.sin(), host_turn.cos(), 0.0];
            // The wall is cut through its thickness.
            let thin_y = match cut {
                Some(c) => c.y_dim_feet <= c.x_dim_feet,
                None => dot(across, y).abs() >= dot(across, x).abs(),
            };
            if thin_y {
                Prism {
                    o,
                    a: x,
                    b: z,
                    c: y,
                    poly: box2(cx, dx, z0, z0 + dz),
                    c0: cy - dy / 2.0 - wall.1 - REACH,
                    c1: cy + dy / 2.0 + wall.1 + REACH,
                }
            } else {
                Prism {
                    o,
                    a: y,
                    b: z,
                    c: x,
                    poly: box2(cy, dy, z0, z0 + dz),
                    c0: cx - dx / 2.0 - wall.1 - REACH,
                    c1: cx + dx / 2.0 + wall.1 + REACH,
                }
            }
        } else {
            Prism {
                o,
                a: x,
                b: y,
                c: z,
                poly: vec![
                    [cx - dx / 2.0, cy - dy / 2.0],
                    [cx + dx / 2.0, cy - dy / 2.0],
                    [cx + dx / 2.0, cy + dy / 2.0],
                    [cx - dx / 2.0, cy + dy / 2.0],
                ],
                c0: z0 - 2.0,
                c1: z0 + dz + 2.0,
            }
        })
    };
    for (index, entity) in model.entities.iter().enumerate() {
        match entity {
            IfcEntity::BuildingElement { host_element_index: Some(host), .. } => {
                if let Some(prism) = opening(index, *host) {
                    add(*host, prism);
                }
            }
            IfcEntity::VoidOpening {
                host,
                outline_feet,
                depth_feet,
                ..
            }
            | IfcEntity::HostedCutOpening {
                host,
                outline_feet,
                depth_feet,
                ..
            } => {
                let Some((o, turn, _)) = frame(*host) else {
                    continue;
                };
                add(
                    *host,
                    Prism {
                        o,
                        a: [turn.cos(), turn.sin(), 0.0],
                        b: [-turn.sin(), turn.cos(), 0.0],
                        c: [0.0, 0.0, 1.0],
                        poly: ring(outline_feet),
                        c0: -REACH,
                        c1: depth_feet + REACH,
                    },
                );
            }
            IfcEntity::WallProfileOpening {
                host,
                outline_feet,
                axis_turn_radians,
                plane_offset_feet,
                thickness_feet,
                ..
            }
            | IfcEntity::WallCutOpening {
                host,
                outline_feet,
                axis_turn_radians,
                plane_offset_feet,
                thickness_feet,
                recess: false,
                ..
            } => {
                let Some((o, turn, _)) = frame(*host) else {
                    continue;
                };
                let turn = turn + axis_turn_radians;
                add(
                    *host,
                    Prism {
                        o,
                        a: [turn.cos(), turn.sin(), 0.0],
                        b: [0.0, 0.0, 1.0],
                        c: [-turn.sin(), turn.cos(), 0.0],
                        poly: ring(outline_feet),
                        c0: plane_offset_feet - thickness_feet / 2.0 - REACH,
                        c1: plane_offset_feet + thickness_feet / 2.0 + REACH,
                    },
                );
            }
            _ => {}
        }
    }
    // A door or window may go through the wall next to its own as well.
    let done = written(model);
    for &(wall, index) in &model.wall_cutters {
        if done.contains(&(wall, index)) || frame(index).is_none_or(|f| f.2 == "IFCCURTAINWALL") {
            continue;
        }
        let own = match model.entities.get(index) {
            Some(IfcEntity::BuildingElement { host_element_index: Some(own), .. }) => *own,
            _ => wall,
        };
        let (Some(prism), Some((at, along, (_, thick)))) = (opening(index, own), run(wall)) else {
            continue;
        };
        // Of one that runs across its own it only meets the end, if that.
        if dot([along.cos(), along.sin(), 0.0], prism.c).abs() > 0.1 {
            continue;
        }
        let mid = dot(sub(at, prism.o), prism.c);
        add(
            wall,
            Prism {
                c0: prism.c0.min(mid - thick - REACH),
                c1: prism.c1.max(mid + thick + REACH),
                ..prism
            },
        );
    }
    out
}

/// The hole each curtain wall makes in a wall it is set into, by the wall:
/// as far as its panels, mullions and doors reach. `points` says where the
/// corners of an entity are, in feet.
pub fn fronts(model: &IfcModel, points: &dyn Fn(usize) -> Vec<V3>) -> BTreeMap<usize, Vec<Prism>> {
    /// Thicker than most walls whose own thickness isn't known.
    const WALL: f64 = 3.0;
    let mut out: BTreeMap<usize, Vec<Prism>> = BTreeMap::new();
    let element = |index: usize| match model.entities.get(index) {
        Some(IfcEntity::BuildingElement { ifc_type, location_feet, rotation_radians, extrusion, .. }) => {
            let turn = rotation_radians.filter(|r| r.is_finite()).unwrap_or(0.0);
            Some((ifc_type.as_str(), location_feet.unwrap_or([0.0; 3]), turn, extrusion.as_ref()))
        }
        _ => None,
    };
    let mut parts: Map<usize, Vec<usize>> = Map::default();
    for entity in &model.entities {
        if let IfcEntity::Aggregate { whole, parts: of } = entity {
            parts.entry(*whole).or_default().extend(of);
        }
    }
    let done = written(model);
    for &(wall, front) in &model.wall_cutters {
        let (Some((_, o, turn, body)), Some(("IFCCURTAINWALL", ..))) = (element(wall), element(front)) else {
            continue;
        };
        if done.contains(&(wall, front)) {
            continue;
        }
        let whole: Vec<usize> = std::iter::once(front).chain(parts.get(&front).into_iter().flatten().copied()).collect();
        let at: Vec<V3> = whole.iter().flat_map(|&part| points(part)).map(|p| sub(p, o)).collect();
        if at.is_empty() {
            continue;
        }
        // Along the wall, or the way its parts run if that fits it better: how
        // far it reaches that way, up and across.
        let mut best: Option<(V3, V3, [[f64; 2]; 3])> = None;
        for turn in std::iter::once(turn).chain(whole.iter().filter_map(|&part| Some(element(part)?.2))) {
            let (sin, cos) = turn.sin_cos();
            for (a, c) in [([cos, sin, 0.0], [-sin, cos, 0.0]), ([-sin, cos, 0.0], [-cos, -sin, 0.0])] {
                let reach = [a, [0.0, 0.0, 1.0], c].map(|way| {
                    at.iter().map(|&p| dot(p, way)).fold([f64::INFINITY, f64::NEG_INFINITY], |r, x| [r[0].min(x), r[1].max(x)])
                });
                let thick = reach[2][1] - reach[2][0];
                if best.as_ref().is_none_or(|b| thick < (b.2[2][1] - b.2[2][0]) * 0.95) {
                    best = Some((a, c, reach));
                }
            }
        }
        let Some((a, c, [along, up, across])) = best else {
            continue;
        };
        if across[1] - across[0] > BOX {
            continue;
        }
        let deep = body.map_or(WALL, |b| b.width_feet.min(b.depth_feet).min(WALL)) + REACH;
        out.entry(wall).or_default().push(Prism {
            o,
            a,
            b: [0.0, 0.0, 1.0],
            c,
            poly: vec![[along[0], up[0]], [along[1], up[0]], [along[1], up[1]], [along[0], up[1]]],
            c0: across[0] - deep,
            c1: across[1] + deep,
        });
    }
    out
}

/// `poly` as convex pieces: itself when it is convex, else its triangles.
fn convex_pieces(poly: &[[f64; 2]]) -> Vec<Vec<[f64; 2]>> {
    let mut ring: Vec<[f64; 2]> = Vec::new();
    for &p in poly {
        if !p.iter().all(|c| c.is_finite()) {
            return Vec::new();
        }
        let near = |q: [f64; 2]| (p[0] - q[0]).abs() < 1e-6 && (p[1] - q[1]).abs() < 1e-6;
        if !ring.last().is_some_and(|&q| near(q)) {
            ring.push(p);
        }
    }
    while ring.len() > 1 {
        let (a, b) = (ring[0], ring[ring.len() - 1]);
        if (a[0] - b[0]).abs() < 1e-6 && (a[1] - b[1]).abs() < 1e-6 {
            ring.pop();
        } else {
            break;
        }
    }
    let n = ring.len();
    if n < 3 {
        return Vec::new();
    }
    let turn = |a: [f64; 2], b: [f64; 2], c: [f64; 2]| {
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    };
    let area: f64 = (0..n)
        .map(|i| ring[i][0] * ring[(i + 1) % n][1] - ring[(i + 1) % n][0] * ring[i][1])
        .sum();
    if area < 0.0 {
        ring.reverse();
    }
    if (0..n).all(|i| turn(ring[i], ring[(i + 1) % n], ring[(i + 2) % n]) >= -1e-9) {
        return vec![ring];
    }
    let mut out = Vec::new();
    while ring.len() > 3 {
        let m = ring.len();
        let ear = (0..m).find(|&i| {
            let (a, b, c) = (ring[(i + m - 1) % m], ring[i], ring[(i + 1) % m]);
            turn(a, b, c) > 1e-12
                && !ring.iter().enumerate().any(|(j, &p)| {
                    j != i
                        && j != (i + m - 1) % m
                        && j != (i + 1) % m
                        && turn(a, b, p) >= 0.0
                        && turn(b, c, p) >= 0.0
                        && turn(c, a, p) >= 0.0
                })
        });
        let Some(i) = ear else { return out };
        out.push(vec![ring[(i + m - 1) % m], ring[i], ring[(i + 1) % m]]);
        ring.remove(i);
    }
    out.push(ring);
    out
}

/// Columns of [`Meshes::parts`].
pub const PART: usize = 10;

/// Everything the app draws, in metres with +Z up.
#[derive(Debug, Default)]
pub struct Meshes {
    /// Added to feet before the change to metres.
    pub shift: V3,
    pub pos: Vec<f32>,
    /// Four to a vertex: which way a curved surface looks there, 127 long, and
    /// 127; or nothing where the faces around it are flat.
    pub nrm: Vec<i8>,
    /// Vertex numbers counted from each part's first vertex.
    pub idx: Vec<u32>,
    /// Line ends, two points to a line.
    pub edges: Vec<f32>,
    /// Per part: entity, first vertex, vertices, first index, indices, RGBA,
    /// first line end, line ends, which of `materials` it is made of, and 1
    /// if the element's faces leave gaps, as a sheet's do.
    pub parts: Vec<u32>,
    /// Name, and whether its colour was read from the file.
    pub materials: Vec<(String, bool)>,
}

/// glTF colours are linear; the app stores screen colours.
fn srgb(c: f32) -> f32 {
    if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

/// A piece of a body.
#[derive(Default)]
struct Body {
    tri: Tri,
    /// Which way its surface looks at each point, or nothing where it is flat.
    looks: Vec<V3>,
    /// The lines a drawing of it shows.
    edges: Vec<[V3; 2]>,
}

/// A body worked out once for every place it is put.
struct Shape {
    /// Its points as the file has them, to know it again by.
    read: Vec<[f32; 3]>,
    /// Three of them, far apart.
    three: [usize; 3],
    bodies: Vec<Body>,
    closed: bool,
}

/// How a body lies compared with one that is the same but for its place.
pub struct Laid {
    from: (V3, [V3; 3]),
    to: (V3, [V3; 3]),
    pub mirrored: bool,
}

impl Default for Laid {
    fn default() -> Self {
        let still = ([0.0; 3], [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]);
        Laid { from: still, to: still, mirrored: false }
    }
}

impl Laid {
    /// Where a point of the one is in the other.
    pub fn at(&self, p: V3) -> V3 {
        let d = sub(p, self.from.0);
        let [x, y, z] = self.from.1.map(|axis| dot(d, axis));
        let [a, b, c] = self.to.1;
        std::array::from_fn(|k| self.to.0[k] + x * a[k] + y * b[k] + z * c[k])
    }

    /// How a body with the points `b` lies compared with that of `a`, if it is
    /// the same but for being moved, turned or mirrored. `three` of its points
    /// tell, and the others are held to it.
    pub fn between(a: &[[f32; 3]], b: &[[f32; 3]], three: [usize; 3]) -> Option<Laid> {
        const NEAR: f64 = 1e-3;
        let near = |a: V3, b: V3| (0..3).all(|k| (a[k] - b[k]).abs() < NEAR);
        if a.len() != b.len() {
            return None;
        }
        let pairs = || a.iter().zip(b).map(|(p, q)| (p.map(f64::from), q.map(f64::from)));
        if pairs().all(|(p, q)| near(p, q)) {
            return Some(Laid::default());
        }
        let (from, to) = (frame(a, three)?, frame(b, three)?);
        [false, true].into_iter().find_map(|mirrored| {
            let mut to = to;
            if mirrored {
                to.1[2] = to.1[2].map(|c| -c);
            }
            let laid = Laid { from, to, mirrored };
            pairs().all(|(p, q)| near(laid.at(p), q)).then_some(laid)
        })
    }
}

/// Three points far from one another.
pub fn three(read: &[[f32; 3]]) -> [usize; 3] {
    let p = |i: usize| read[i].map(f64::from);
    let far = |off: &dyn Fn(usize) -> f64| (0..read.len()).max_by(|&i, &j| off(i).total_cmp(&off(j))).unwrap_or(0);
    let gap = |a: V3, b: V3| dot(sub(a, b), sub(a, b));
    if read.is_empty() {
        return [0; 3];
    }
    let b = far(&|i| gap(p(i), p(0)));
    let along = unit(sub(p(b), p(0))).unwrap_or_default();
    let c = far(&|i| {
        let side = cross(sub(p(i), p(0)), along);
        dot(side, side)
    });
    [0, b, c]
}

/// Axes laid through three points.
fn frame(read: &[[f32; 3]], [a, b, c]: [usize; 3]) -> Option<(V3, [V3; 3])> {
    let p = |i: usize| read.get(i).map(|p| p.map(f64::from));
    let (a, b, c) = (p(a)?, p(b)?, p(c)?);
    let x = unit(sub(b, a))?;
    let z = unit(cross(x, sub(c, a)))?;
    Some((a, [x, cross(z, x), z]))
}

/// A number that bodies with the same faces share.
fn mark(faces: &[(usize, [u32; 3])]) -> u64 {
    faces.iter().fold(0xcbf2_9ce4_8422_2325, |h, (piece, t)| {
        t.iter().chain([&(*piece as u32)]).fold(h, |h, &n| (h ^ u64::from(n)).wrapping_mul(0x0100_0000_01b3))
    })
}

/// Which way the surface looks at each corner of each face, or nothing where it
/// is flat. `corners` are numbered so that faces share those no line parts.
fn looks(points: &[V3], tris: &[(usize, [u32; 3])], corners: &[[u32; 3]]) -> Vec<[Option<V3>; 3]> {
    /// The faces at a corner: which way the first looks, all of them together,
    /// and how far any looks from the first.
    #[derive(Clone, Copy, Default)]
    struct Look {
        first: V3,
        sum: V3,
        least: f64,
    }
    // What is left of a rounded edge does not turn the sides next to it.
    const LIKE: f64 = 0.5;
    let count = corners.iter().flatten().max().map_or(0, |&c| c as usize + 1);
    let mut looks = vec![Look { least: 1.0, ..Look::default() }; count];
    // Which way each face looks and how much it counts at each of its corners:
    // by the angle it fills there, however it is cut up, and by its size, so
    // that a flat side stays flat beside its rounded edge.
    let faces: Vec<Option<(V3, [f64; 3])>> = tris
        .iter()
        .map(|(_, t)| {
            let p = t.map(|i| points[i as usize]);
            let across = cross(sub(p[1], p[0]), sub(p[2], p[0]));
            let n = unit(across)?;
            let size = dot(across, across).sqrt();
            let angle = |k: usize| -> Option<f64> {
                let (a, b) = (unit(sub(p[(k + 1) % 3], p[k]))?, unit(sub(p[(k + 2) % 3], p[k]))?);
                Some(dot(a, b).clamp(-1.0, 1.0).acos())
            };
            Some((n, [angle(0)? * size, angle(1)? * size, angle(2)? * size]))
        })
        .collect();
    let add = |sum: V3, n: V3, much: f64| std::array::from_fn(|i| sum[i] + n[i] * much);
    for (face, own) in faces.iter().zip(corners) {
        let Some((n, much)) = face else { continue };
        for k in 0..3 {
            let look = &mut looks[own[k] as usize];
            if look.first == [0.0; 3] {
                look.first = *n;
            }
            look.least = look.least.min(dot(look.first, *n));
            look.sum = add(look.sum, *n, much[k]);
        }
    }
    // Where some may look away from others, each goes by those like it.
    let mut mixed: Map<u32, Vec<(V3, f64)>> = Map::default();
    for (face, own) in faces.iter().zip(corners) {
        let Some((n, much)) = face else { continue };
        for k in 0..3 {
            if looks[own[k] as usize].least < 0.87 {
                mixed.entry(own[k]).or_default().push((*n, much[k]));
            }
        }
    }
    let at = |n: V3, c: u32| {
        let look = &looks[c as usize];
        match mixed.get(&c) {
            Some(all) => unit(all.iter().filter(|o| dot(o.0, n) > LIKE).fold([0.0; 3], |sum, o| add(sum, o.0, o.1))),
            None => unit(look.sum).filter(|_| look.least < 0.9999),
        }
    };
    let own = |(face, own): (&Option<(V3, [f64; 3])>, &[u32; 3])| match face {
        Some((n, _)) => own.map(|c| at(*n, c)),
        None => [None; 3],
    };
    faces.iter().zip(corners).map(own).collect()
}

/// How many faces a body may have before it is looked at for ones to leave out.
const PLENTY: usize = 300;

/// The body with these points and faces, a piece at a time and the right way
/// out, and whether it closes. If it is `whole` its lines are worked out, and
/// what no one would see is left out; one to be cut must wait for that.
fn shaped(
    pieces: usize,
    read: &[[f32; 3]],
    faces: &[(usize, [u32; 3])],
    whole: bool,
    modelled: bool,
    place: &dyn Fn(V3) -> V3,
) -> (Vec<Body>, bool) {
    // All its pieces share one set of points until they are the right way out:
    // a door's glass and leaf may only close together.
    let mut weld = Weld::default();
    let met: Vec<u32> = read.iter().map(|p| weld.point(place(p.map(f64::from)))).collect();
    let mut points = weld.points();
    let mut tris: Vec<(usize, [u32; 3])> = faces
        .iter()
        .map(|&(piece, t)| (piece, t.map(|i| met[i as usize])))
        .filter(|(_, t)| t[0] != t[1] && t[1] != t[2] && t[2] != t[0])
        .collect();
    let mut closed = outward(&points, &mut tris);
    let mut shown = Default::default();
    if whole {
        // The corners each face was read with, in the order of its points now.
        let sorted = |mut t: [u32; 3]| {
            t.sort_unstable();
            t
        };
        let mut own: Map<[u32; 3], [u32; 3]> = Map::with_capacity_and_hasher(faces.len(), Default::default());
        for (_, t) in faces {
            let mut t = *t;
            t.sort_unstable_by_key(|&i| met[i as usize]);
            own.insert(t.map(|i| met[i as usize]), t);
        }
        let corners: Vec<[u32; 3]> = tris
            .iter()
            .map(|(_, t)| {
                let key = sorted(*t);
                let read = own.get(&key).copied().unwrap_or(key);
                t.map(|i| read[key.iter().position(|&k| k == i).unwrap_or(0)])
            })
            .collect();
        shown = lines(&points, &tris, &corners, if modelled { Corners::Refined } else { Corners::Loose });
        if tris.len() > PLENTY {
            settle(&mut points, &mut tris, &mut shown, PLENTY);
            folds(&points, &tris, &mut shown);
            trim(&points, &tris, &mut shown);
            closed &= closes(&points, &tris);
        }
    }
    // Which way the surface looks at each corner that no line parts it at.
    let corners = if whole { parted(points.len(), &tris, &shown) } else { Vec::new() };
    let looks = looks(&points, &tris, &corners);
    let bodies = (0..pieces)
        .map(|piece| {
            let mine = || tris.iter().enumerate().filter(move |(_, t)| t.0 == piece);
            let mut tri = Tri::default();
            let mut names: Vec<u32> = Vec::new();
            let mut own: Map<u32, u32> = Map::default();
            for (_, (_, t)) in mine() {
                tri.t.push(t.map(|i| {
                    *own.entry(i).or_insert_with(|| {
                        tri.v.push(points[i as usize]);
                        names.push(i);
                        (tri.v.len() - 1) as u32
                    })
                }));
            }
            if !whole {
                return Body { tri, ..Body::default() };
            }
            let edges = drawn_edges(&tri, &|(a, b), _| {
                let (a, b) = (names[a as usize], names[b as usize]);
                shown.contains(&(a.min(b), a.max(b)))
            });
            // A point where a curved surface ends is there for that and for
            // what it ends at.
            let mut ways = vec![[0.0; 3]; tri.v.len()];
            let mut bent: Map<(u32, [i32; 3]), u32> = Map::default();
            for (at, (k, (_, t))) in mine().enumerate() {
                for c in 0..3 {
                    let Some(n) = looks[k][c] else {
                        continue;
                    };
                    let near = n.map(|c| (c * 200.0).round() as i32);
                    tri.t[at][c] = *bent.entry((corners[k][c], near)).or_insert_with(|| {
                        tri.v.push(points[t[c] as usize]);
                        ways.push(n);
                        (tri.v.len() - 1) as u32
                    });
                }
            }
            // Leave out the points no face uses any more.
            let mut new = vec![u32::MAX; tri.v.len()];
            let mut body = Body { edges, ..Body::default() };
            for t in &tri.t {
                body.tri.t.push(t.map(|i| {
                    if new[i as usize] == u32::MAX {
                        new[i as usize] = body.tri.v.len() as u32;
                        body.tri.v.push(tri.v[i as usize]);
                        body.looks.push(ways[i as usize]);
                    }
                    new[i as usize]
                }));
            }
            body
        })
        .collect();
    (bodies, closed)
}

/// A mesh's points as the file has them and its faces, by the piece they
/// belong to.
fn raw(doc: &GltfDocument, bin: &[u8], mesh: usize) -> (Vec<[f32; 3]>, Vec<(usize, [u32; 3])>) {
    let f32_at = |at: usize| f32::from_le_bytes([bin[at], bin[at + 1], bin[at + 2], bin[at + 3]]);
    let mut read: Vec<[f32; 3]> = Vec::new();
    let mut faces: Vec<(usize, [u32; 3])> = Vec::new();
    let mut firsts: Vec<(usize, u32)> = Vec::new();
    for (piece, prim) in doc.meshes[mesh].primitives.iter().enumerate() {
        let (Some(&at), Some(ia)) = (prim.attributes.get("POSITION"), prim.indices) else {
            continue;
        };
        let (pa, ia) = (&doc.accessors[at], &doc.accessors[ia]);
        // Its pieces mostly pick from one list of points.
        let first = firsts.iter().find(|f| f.0 == at).map(|f| f.1).unwrap_or_else(|| {
            let base = doc.buffer_views[pa.buffer_view].byte_offset + pa.byte_offset;
            firsts.push((at, read.len() as u32));
            read.extend((0..pa.count).map(|i| [0, 4, 8].map(|k| f32_at(base + i * 12 + k))));
            firsts[firsts.len() - 1].1
        });
        let at = doc.buffer_views[ia.buffer_view].byte_offset + ia.byte_offset;
        let index = |i: usize| -> u32 {
            match ia.component_type {
                5123 => u32::from(u16::from_le_bytes([bin[at + i * 2], bin[at + i * 2 + 1]])),
                _ => u32::from_le_bytes([bin[at + i * 4], bin[at + i * 4 + 1], bin[at + i * 4 + 2], bin[at + i * 4 + 3]]),
            }
        };
        faces.extend(
            (0..ia.count / 3)
                .map(|t| [index(t * 3), index(t * 3 + 1), index(t * 3 + 2)])
                .filter(|t| t.iter().all(|&i| (i as usize) < pa.count))
                .map(|t| (piece, t.map(|i| first + i))),
        );
    }
    (read, faces)
}

/// Where the points of a mesh stand when it is put at `at`.
fn stand(doc: &GltfDocument, mesh: usize, m: [f32; 16], at: V3) -> impl Fn(V3) -> V3 {
    // The shared cube stands half its height above its placement; its matrix
    // says so, and only it has a scale.
    let cube = doc.meshes[mesh].primitives.iter().any(|p| p.attributes.get("POSITION") == Some(&0));
    let lift = if cube { f64::from(m[10]) * 0.5 } else { 0.0 };
    move |p: V3| {
        let r = |row: usize| f64::from(m[row]) * p[0] + f64::from(m[4 + row]) * p[1] + f64::from(m[8 + row]) * p[2];
        [r(0) + at[0], r(1) + at[1], r(2) + at[2] + lift]
    }
}

/// Bodies of every element. A model far from its origin is moved near it, so
/// 32-bit positions stay exact.
pub fn build(model: &IfcModel, step: &mut dyn FnMut(usize, usize)) -> Meshes {
    let (doc, bin) = build_gltf(model);
    let cuts = prisms(model);
    let mut nodes: Map<usize, Vec<usize>> = Map::default();
    if !model.wall_cutters.is_empty() {
        for (at, node) in doc.nodes.iter().enumerate() {
            if let Some(extras) = &node.extras {
                nodes.entry(extras.entity_index).or_default().push(at);
            }
        }
    }
    let fronts = fronts(model, &|entity| {
        let Some(IfcEntity::BuildingElement { location_feet, .. }) = model.entities.get(entity) else {
            return Vec::new();
        };
        let parts = nodes.get(&entity).into_iter().flatten().filter_map(|&at| Some((doc.nodes[at].mesh?, doc.nodes[at].matrix?)));
        parts
            .flat_map(|(mesh, m)| {
                let place = stand(&doc, mesh, m, location_feet.unwrap_or([0.0; 3]));
                raw(&doc, &bin, mesh).0.into_iter().map(move |p| place(p.map(f64::from)))
            })
            .collect()
    });
    let mut out = Meshes::default();
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for e in &model.entities {
        if let IfcEntity::BuildingElement {
            location_feet: Some(p),
            ..
        } = e
        {
            if p.iter().all(|c| c.is_finite()) {
                for k in 0..3 {
                    lo[k] = lo[k].min(p[k]);
                    hi[k] = hi[k].max(p[k]);
                }
            }
        }
    }
    for k in 0..2 {
        let mid = (lo[k] + hi[k]) / 2.0;
        if mid.is_finite() && mid.abs() > 2000.0 {
            out.shift[k] = -mid.round();
        }
    }
    out.materials = doc
        .materials
        .iter()
        .map(|m| {
            let read = m.extras.as_ref().is_some_and(|e| e.colour_source == "file");
            (m.name.clone().unwrap_or_default(), read)
        })
        .collect();
    let total = doc.nodes.len();
    let mut shapes: Map<u64, Vec<Rc<Shape>>> = Map::default();
    for (count, node) in doc.nodes.iter().enumerate() {
        if count % 256 == 0 {
            step(count, total);
        }
        let (Some(mesh), Some(extras), Some(m)) = (node.mesh, node.extras.as_ref(), node.matrix)
        else {
            continue;
        };
        let Some(IfcEntity::BuildingElement { ifc_type, location_feet, property_set, .. }) =
            model.entities.get(extras.entity_index)
        else {
            continue;
        };
        let prims = &doc.meshes[mesh].primitives;
        let (read, faces) = raw(&doc, &bin, mesh);
        let place = stand(&doc, mesh, m, add(location_feet.unwrap_or([0.0; 3]), out.shift));
        // Whether this is the shape Revit drew it with, and all of that.
        let modelled = |all: bool| {
            property_set.as_ref().is_some_and(|set| {
                set.properties.iter().any(|p| {
                    p.name == "BodySource"
                        && matches!(&p.value, PropertyValue::Text(t) if if all { t == "saved_graphics_mesh" } else { t.starts_with("saved_graphics") })
                })
            })
        };
        // What cuts it: what stands in it, and what else is set into it. Revit
        // drew a wall with its openings.
        let moved = |prism: &Prism| Prism { o: add(prism.o, out.shift), ..prism.clone() };
        let done = ifc_type.starts_with("IFCWALL") && modelled(true);
        let mut holes: Vec<Prism> = cuts.get(&extras.entity_index).into_iter().flatten().filter(|_| !done).map(moved).collect();
        if let Some(fronts) = fronts.get(&extras.entity_index).filter(|_| !done) {
            let solid = Tri { v: read.iter().map(|p| place(p.map(f64::from))).collect(), t: faces.iter().map(|f| f.1).collect() };
            holes.extend(fronts.iter().filter_map(|prism| moved(prism).set_into(&solid)));
        }
        let (bodies, closed): (Vec<Body>, bool) = match holes.is_empty() {
            false => {
                let (bodies, closed) = shaped(prims.len(), &read, &faces, false, false, &place);
                let pieces: Vec<Tri> = bodies.into_iter().map(|b| b.tri).collect();
                let whole: Vec<&Tri> = pieces.iter().collect();
                let holes: Vec<Prism> = holes.iter().filter_map(|prism| prism.through(&whole)).collect();
                let left: Vec<Tri> = pieces
                    .iter()
                    .map(|piece| holes.iter().fold(None, |tri: Option<Tri>, hole| Some(subtract(tri.as_ref().unwrap_or(piece), hole))).unwrap_or_else(|| piece.clone()))
                    .collect();
                // Something must be left of it, or it wouldn't be there.
                let shown = if left.iter().all(|tri| tri.t.is_empty()) { pieces } else { left };
                let bodies = shown.into_iter().map(|tri| Body { looks: vec![[0.0; 3]; tri.v.len()], edges: feature_edges(&tri), tri });
                (bodies.collect(), closed)
            }
            true => {
                let same = shapes.entry(mark(&faces)).or_default();
                let found = same.iter().find_map(|s| Some((s.clone(), Laid::between(&s.read, &read, s.three)?)));
                let (shape, laid) = found.unwrap_or_else(|| {
                    let (bodies, closed) = shaped(prims.len(), &read, &faces, true, modelled(false), &|p| p);
                    let shape = Rc::new(Shape { three: three(&read), read, bodies, closed });
                    same.push(shape.clone());
                    (shape, Laid::default())
                });
                let there = |p: V3| place(laid.at(p));
                let still = there([0.0; 3]);
                let bodies = shape.bodies.iter().map(|body| {
                    let mut tri = Tri { v: body.tri.v.iter().map(|&p| there(p)).collect(), t: body.tri.t.clone() };
                    if laid.mirrored {
                        tri.t.iter_mut().for_each(|t| t.swap(1, 2));
                    }
                    Body {
                        tri,
                        looks: body.looks.iter().map(|&n| unit(sub(there(n), still)).unwrap_or_default()).collect(),
                        edges: body.edges.iter().map(|e| e.map(there)).collect(),
                    }
                });
                (bodies.collect(), shape.closed)
            }
        };
        for (Body { tri: body, looks, edges }, prim) in bodies.iter().zip(prims) {
            if body.t.is_empty() {
                continue;
            }
            let rgba = prim
                .material
                .and_then(|m| doc.materials.get(m))
                .map_or([0.75, 0.75, 0.75, 1.0], |m| {
                    m.pbr_metallic_roughness.base_color_factor
                });
            let byte = |c: f32, colour: bool| -> u32 {
                let c = c.clamp(0.0, 1.0);
                ((if colour { srgb(c) } else { c }) * 255.0).round() as u32
            };
            let rgba = byte(rgba[0], true)
                | byte(rgba[1], true) << 8
                | byte(rgba[2], true) << 16
                | byte(rgba[3], false) << 24;
            let v0 = out.pos.len() / 3;
            let i0 = out.idx.len();
            let e0 = out.edges.len() / 3;
            for p in &body.v {
                out.pos.extend(p.map(|c| (c * FT) as f32));
            }
            for n in looks {
                let [x, y, z] = n.map(|c| (c * 127.0).round() as i8);
                out.nrm.extend([x, y, z, if *n == [0.0; 3] { 0 } else { 127 }]);
            }
            for t in &body.t {
                out.idx.extend_from_slice(t);
            }
            for e in edges {
                for p in e {
                    out.edges.extend(p.map(|c| (c * FT) as f32));
                }
            }
            out.parts.extend(
                [
                    extras.entity_index,
                    v0,
                    body.v.len(),
                    i0,
                    body.t.len() * 3,
                    rgba as usize,
                    e0,
                    edges.len() * 2,
                    prim.material.unwrap_or(u32::MAX as usize),
                    usize::from(!closed),
                ]
                .map(|n| n as u32),
            );
        }
    }
    step(total, total);
    out
}
