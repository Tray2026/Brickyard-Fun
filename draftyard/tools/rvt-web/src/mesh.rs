//! Element bodies as world-space triangles with their door and window
//! openings cut, plus the feature edges a drawing shows.

use crate::outward::{closes, outward};
use crate::thin::{lines, parted, settle};
use rvt::ifc::IfcModel;
use rvt::ifc::entities::{IfcEntity, PropertyValue};
use rvt::ifc::gltf::build_gltf;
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
    // Per side: along-edge and across-body extents of the cut.
    let mut cuts = vec![[f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY]; sides.len()];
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
                    for u in [x, y] {
                        let along = (u[0] - p[0]) * dir[0] + (u[1] - p[1]) * dir[1];
                        let c = &mut cuts[s];
                        c[0] = c[0].min(along);
                        c[1] = c[1].max(along);
                        c[2] = c[2].min(u[2]);
                        c[3] = c[3].max(u[2]);
                    }
                }
            }
        }
    }
    for (s, (p, dir, _, _)) in sides.iter().enumerate() {
        let [a0, a1, w0, w1] = cuts[s];
        if !(a1 - a0 > 1e-4 && w1 - w0 > 1e-4) {
            continue;
        }
        let at = |along: f64, w: f64| -> V3 {
            let (u, v) = (p[0] + dir[0] * along, p[1] + dir[1] * along);
            let mut r = prism.o;
            for k in 0..3 {
                r[k] += prism.a[k] * u + prism.b[k] * v + prism.c[k] * w;
            }
            r
        };
        // Facing into the hole.
        let q = [at(a0, w0), at(a0, w1), at(a1, w1), at(a1, w0)];
        let want = [
            -(prism.a[0] * dir[1] - prism.b[0] * dir[0]),
            -(prism.a[1] * dir[1] - prism.b[1] * dir[0]),
            -(prism.a[2] * dir[1] - prism.b[2] * dir[0]),
        ];
        let nrm = cross(sub(q[1], q[0]), sub(q[2], q[0]));
        if dot(nrm, want) >= 0.0 {
            weld.fan(&q);
        } else {
            weld.fan(&[q[3], q[2], q[1], q[0]]);
        }
    }
    weld.out
}

/// Whether faces with these normals leave a line where they meet: each
/// direction must be met by a partner facing nearly the same way.
pub(crate) fn is_feature(normals: &[V3]) -> bool {
    const COS: f64 = 0.94;
    let mut used = vec![false; normals.len()];
    for i in 0..normals.len() {
        if used[i] {
            continue;
        }
        used[i] = true;
        let mut count = 1;
        for j in i + 1..normals.len() {
            if !used[j] && dot(normals[i], normals[j]) > COS {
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

/// The edges a drawing of `mesh` shows, as pairs of points.
pub fn feature_edges(mesh: &Tri) -> Vec<[V3; 2]> {
    drawn_edges(mesh, &|_, normals| is_feature(normals))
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
            let feature = !normals.is_empty() && is_feature(&normals);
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

/// Every hole the model cuts, by the entity it is cut in.
pub fn prisms(model: &IfcModel) -> BTreeMap<usize, Vec<Prism>> {
    const REACH: f64 = 0.1;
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
    for (index, entity) in model.entities.iter().enumerate() {
        match entity {
            IfcEntity::BuildingElement {
                host_element_index: Some(host),
                extrusion: Some(body),
                ..
            } => {
                let (Some((o, turn, _)), Some((_, host_turn, host_type))) =
                    (frame(index), frame(*host))
                else {
                    continue;
                };
                let cut = model.opening_cuts.get(&index);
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
                let prism = if host_type.starts_with("IFCWALL") || host_type == "IFCCURTAINWALL" {
                    let across = [-host_turn.sin(), host_turn.cos(), 0.0];
                    // The host's own long side decides, so a wall recorded
                    // along its Y axis is still cut through its thickness.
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
                            c0: cy - dy / 2.0 - REACH,
                            c1: cy + dy / 2.0 + REACH,
                        }
                    } else {
                        Prism {
                            o,
                            a: y,
                            b: z,
                            c: x,
                            poly: box2(cy, dy, z0, z0 + dz),
                            c0: cx - dx / 2.0 - REACH,
                            c1: cx + dx / 2.0 + REACH,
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
                };
                add(*host, prism);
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
        shown = lines(&points, &tris, &corners, modelled);
        if tris.len() > PLENTY {
            settle(&mut points, &mut tris, &mut shown, PLENTY);
            closed &= closes(&points, &tris);
        }
    }
    // Which way the surface looks at each corner that no line parts it at.
    let corners = if whole { parted(points.len(), &tris, &shown) } else { Vec::new() };
    #[derive(Clone, Default)]
    struct Look {
        first: V3,
        sum: V3,
        bent: bool,
    }
    let count = corners.iter().flatten().max().map_or(0, |&c| c as usize + 1);
    let mut looks: Vec<Look> = vec![Look::default(); count];
    for ((_, t), own) in tris.iter().zip(&corners) {
        let p = t.map(|i| points[i as usize]);
        let across = cross(sub(p[1], p[0]), sub(p[2], p[0]));
        let Some(n) = unit(across) else {
            continue;
        };
        let size = dot(across, across).sqrt();
        for k in 0..3 {
            // Each face counts by the angle it fills, however it is cut up, and
            // by its size: a flat side stays flat beside its rounded edge.
            let sides = (unit(sub(p[(k + 1) % 3], p[k])), unit(sub(p[(k + 2) % 3], p[k])));
            let (Some(a), Some(b)) = sides else { continue };
            let angle = dot(a, b).clamp(-1.0, 1.0).acos();
            let look = &mut looks[own[k] as usize];
            if look.first == [0.0; 3] {
                look.first = n;
            }
            look.bent |= dot(look.first, n) < 0.9999;
            look.sum = std::array::from_fn(|i| look.sum[i] + n[i] * angle * size);
        }
    }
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
            let mut bent: Map<u32, u32> = Map::default();
            for (at, (k, (_, t))) in mine().enumerate() {
                for c in 0..3 {
                    let look = &looks[corners[k][c] as usize];
                    let Some(n) = look.bent.then(|| unit(look.sum)).flatten() else {
                        continue;
                    };
                    tri.t[at][c] = *bent.entry(corners[k][c]).or_insert_with(|| {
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

/// Bodies of every element. A model far from its origin is moved near it, so
/// 32-bit positions stay exact.
pub fn build(model: &IfcModel, step: &mut dyn FnMut(usize, usize)) -> Meshes {
    let (doc, bin) = build_gltf(model);
    let cuts = prisms(model);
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
    let f32_at = |at: usize| f32::from_le_bytes([bin[at], bin[at + 1], bin[at + 2], bin[at + 3]]);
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
        let Some(IfcEntity::BuildingElement { location_feet, property_set, .. }) =
            model.entities.get(extras.entity_index)
        else {
            continue;
        };
        let origin = location_feet.unwrap_or([0.0; 3]);
        let prims = &doc.meshes[mesh].primitives;
        // Each piece's points as the file has them, and its faces.
        let mut read: Vec<[f32; 3]> = Vec::new();
        let mut faces: Vec<(usize, [u32; 3])> = Vec::new();
        let mut firsts: Vec<(usize, u32)> = Vec::new();
        for (piece, prim) in prims.iter().enumerate() {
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
                    _ => u32::from_le_bytes([
                        bin[at + i * 4],
                        bin[at + i * 4 + 1],
                        bin[at + i * 4 + 2],
                        bin[at + i * 4 + 3],
                    ]),
                }
            };
            faces.extend(
                (0..ia.count / 3)
                    .map(|t| [index(t * 3), index(t * 3 + 1), index(t * 3 + 2)])
                    .filter(|t| t.iter().all(|&i| (i as usize) < pa.count))
                    .map(|t| (piece, t.map(|i| first + i))),
            );
        }
        // The shared cube stands half its height above its placement; its
        // matrix says so, and only it has a scale.
        let cube = prims.iter().any(|p| p.attributes.get("POSITION") == Some(&0));
        let lift = if cube { f64::from(m[10]) * 0.5 } else { 0.0 };
        let place = |p: V3| -> V3 {
            let r = |row: usize| {
                f64::from(m[row]) * p[0] + f64::from(m[4 + row]) * p[1] + f64::from(m[8 + row]) * p[2]
            };
            [
                r(0) + origin[0] + out.shift[0],
                r(1) + origin[1] + out.shift[1],
                r(2) + origin[2] + out.shift[2] + lift,
            ]
        };
        let (bodies, closed): (Vec<Body>, bool) = match cuts.get(&extras.entity_index) {
            Some(prisms) => {
                let (bodies, closed) = shaped(prims.len(), &read, &faces, false, false, &place);
                let bodies = bodies.into_iter().map(|Body { mut tri, .. }| {
                    for prism in prisms {
                        let mut prism = prism.clone();
                        for k in 0..3 {
                            prism.o[k] += out.shift[k];
                        }
                        tri = subtract(&tri, &prism);
                    }
                    Body { looks: vec![[0.0; 3]; tri.v.len()], edges: feature_edges(&tri), tri }
                });
                (bodies.collect(), closed)
            }
            None => {
                let same = shapes.entry(mark(&faces)).or_default();
                let found = same.iter().find_map(|s| Some((s.clone(), Laid::between(&s.read, &read, s.three)?)));
                let (shape, laid) = found.unwrap_or_else(|| {
                    let modelled = property_set.as_ref().is_some_and(|set| {
                        set.properties.iter().any(|p| {
                            p.name == "BodySource"
                                && matches!(&p.value, PropertyValue::Text(t) if t.starts_with("saved_graphics"))
                        })
                    });
                    let (bodies, closed) = shaped(prims.len(), &read, &faces, true, modelled, &|p| p);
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
