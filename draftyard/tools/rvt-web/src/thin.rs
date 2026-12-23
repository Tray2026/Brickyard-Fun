//! Fewer triangles for shapes drawn far more finely than anyone sees. A
//! maker's bath can be 30,000 of them, with one in every flat of a block.

use crate::mesh::{Map, Set, V3, Weld, cross, dot, is_feature, sub, unit};
use rvt::saved_shapes::Primitive;

type Face = [u32; 3];
type Lines = Set<(u32, u32)>;

/// Planes a point lay on, to tell how far off them another point is.
#[derive(Clone, Copy, Default)]
struct Planes {
    /// Half of a symmetric 4 × 4 matrix, row by row.
    sums: [f64; 10],
    weight: f64,
}

impl Planes {
    fn plane(&mut self, n: V3, through: V3, weight: f64) {
        let q = [n[0], n[1], n[2], -dot(n, through)];
        let mut k = 0;
        for i in 0..4 {
            for j in i..4 {
                self.sums[k] += q[i] * q[j] * weight;
                k += 1;
            }
        }
        self.weight += weight;
    }
    fn join(&mut self, o: &Planes) {
        for (a, b) in self.sums.iter_mut().zip(o.sums) {
            *a += b;
        }
        self.weight += o.weight;
    }
    /// The mean of the squares of how far `p` is off them.
    fn off(&self, [x, y, z]: V3) -> f64 {
        let s = &self.sums;
        let sum = x * (s[0] * x + 2.0 * (s[1] * y + s[2] * z + s[3]))
            + y * (s[4] * y + 2.0 * (s[5] * z + s[6]))
            + z * (s[7] * z + 2.0 * s[8])
            + s[9];
        if self.weight > 0.0 { (sum / self.weight).max(0.0) } else { 0.0 }
    }
}

/// Which faces are at each point.
struct Around {
    from: Vec<u32>,
    faces: Vec<u32>,
}

impl Around {
    fn new(points: usize, tris: &[(usize, Face)]) -> Self {
        let mut from = vec![0u32; points + 2];
        for i in tris.iter().flat_map(|t| t.1) {
            from[i as usize + 2] += 1;
        }
        for i in 2..from.len() {
            from[i] += from[i - 1];
        }
        let mut faces = vec![0; tris.len() * 3];
        for (k, (_, t)) in tris.iter().enumerate() {
            for i in *t {
                let at = &mut from[i as usize + 1];
                faces[*at as usize] = k as u32;
                *at += 1;
            }
        }
        Around { from, faces }
    }
    fn at(&self, i: u32) -> &[u32] {
        &self.faces[self.from[i as usize] as usize..self.from[i as usize + 1] as usize]
    }
}

/// A point next to another, and whether the edge between must keep its course.
#[derive(Clone, Copy)]
struct Next {
    to: u32,
    faces: u32,
    piece: usize,
    fixed: bool,
}

fn key(a: u32, b: u32) -> (u32, u32) {
    (a.min(b), a.max(b))
}

/// The points around `u`. An edge keeps its course where a drawing shows a
/// line, where two pieces meet, and where a face has nothing beside it.
fn ring(u: u32, own: &[u32], tris: &[(usize, Face)], lines: &Lines, out: &mut Vec<Next>) {
    out.clear();
    for &k in own {
        let (piece, t) = tris[k as usize];
        for to in t.into_iter().filter(|&i| i != u) {
            match out.iter_mut().find(|n| n.to == to) {
                Some(n) => {
                    n.faces += 1;
                    n.fixed |= n.piece != piece;
                }
                None => out.push(Next { to, faces: 1, piece, fixed: false }),
            }
        }
    }
    for n in out.iter_mut() {
        n.fixed |= n.faces != 2 || lines.contains(&key(u, n.to));
    }
}

/// Leave out points of a shape for as long as it stays about `slack` from what
/// it was, or until it has `enough` faces. The points left are where they were.
/// `tris` are its faces with the piece each belongs to, and `lines` the edges
/// a drawing shows, which keep their course.
pub fn thin(v: &[V3], tris: &mut Vec<(usize, Face)>, lines: &mut Lines, slack: f64, enough: usize) {
    const CROWD: usize = 100;
    let mut planes = vec![Planes::default(); v.len()];
    // The way each face first looked. It may not turn far from that.
    let mut facing: Vec<V3> = Vec::with_capacity(tris.len());
    for (_, t) in tris.iter() {
        let [a, b, c] = t.map(|i| v[i as usize]);
        let n = cross(sub(b, a), sub(c, a));
        let size = dot(n, n).sqrt();
        let n = unit(n).unwrap_or_default();
        t.iter().for_each(|&i| planes[i as usize].plane(n, a, size));
        facing.push(n);
    }
    let mut near: Vec<Next> = Vec::new();
    let around = Around::new(v.len(), tris);
    for u in 0..v.len() as u32 {
        let own = around.at(u);
        ring(u, own, tris, lines, &mut near);
        for n in near.iter().filter(|n| n.fixed && n.to > u) {
            let run = sub(v[n.to as usize], v[u as usize]);
            for &k in own.iter().filter(|&&k| tris[k as usize].1.contains(&n.to)) {
                if let Some(side) = unit(cross(facing[k as usize], run)) {
                    planes[u as usize].plane(side, v[u as usize], dot(run, run));
                    planes[n.to as usize].plane(side, v[u as usize], dot(run, run));
                }
            }
        }
    }
    let far = slack * slack;
    let mut seen = vec![0u32; v.len()];
    let mut stamp = 0;
    for _ in 0..80 {
        if tris.len() <= enough {
            break;
        }
        let around = Around::new(v.len(), tris);
        // Where `u` could go, the least change first.
        let ways = |u: u32, planes: &[Planes], near: &mut Vec<Next>, out: &mut Vec<(f64, u32, u32)>| {
            out.clear();
            let own = around.at(u);
            if own.is_empty() || own.len() > CROWD {
                return;
            }
            ring(u, own, tris, lines, near);
            // On a line only along it, and at a corner nowhere.
            let fixed = near.iter().filter(|n| n.fixed).count();
            if fixed != 0 && fixed != 2 {
                return;
            }
            out.extend(
                near.iter()
                    .filter(|n| fixed == 0 || n.fixed)
                    .map(|n| (planes[u as usize].off(v[n.to as usize]), n.to, n.faces))
                    .filter(|w| w.0 <= far),
            );
            out.sort_unstable_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        };
        let mut to = Vec::new();
        let mut moves: Vec<(f64, u32)> = Vec::new();
        for u in 0..v.len() as u32 {
            ways(u, &planes, &mut near, &mut to);
            moves.extend(to.first().map(|w| (w.0, u)));
        }
        moves.sort_unstable_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        let mut goes: Vec<u32> = (0..v.len() as u32).collect();
        // Next to one that has gone, or gone to: these wait for the next round.
        let mut waits = vec![false; v.len()];
        let mut gone = 0;
        for &(_, u) in &moves {
            if waits[u as usize] {
                continue;
            }
            if tris.len() - gone <= enough {
                break;
            }
            ways(u, &planes, &mut near, &mut to);
            let own = around.at(u);
            let way = to.iter().take(5).find(|&&(cost, w, faces)| {
                // The two may have no neighbours in common but those beside
                // the edge between them, or faces would end up back to back.
                stamp += 2;
                near.iter().for_each(|n| seen[n.to as usize] = stamp);
                let mut shared = 0;
                for i in around.at(w).iter().flat_map(|&k| tris[k as usize].1) {
                    if i != u && i != w && seen[i as usize] == stamp {
                        seen[i as usize] = stamp + 1;
                        shared += 1;
                    }
                }
                // The smaller the change, the more a face may turn.
                let turn = if cost < far * 0.05 { 0.906 } else { 0.985 };
                shared == faces
                    && own.iter().all(|&k| {
                        let t = tris[k as usize].1;
                        if t.contains(&w) {
                            return true;
                        }
                        let [a, b, c] = t.map(|i| v[if i == u { w } else { i } as usize]);
                        let n = cross(sub(b, a), sub(c, a));
                        let size = dot(n, n).sqrt();
                        size > 1e-10 && (facing[k as usize] == [0.0; 3] || dot(n, facing[k as usize]) >= turn * size)
                    })
            });
            let Some(&(_, w, faces)) = way else {
                continue;
            };
            goes[u as usize] = w;
            let gathered = planes[u as usize];
            planes[w as usize].join(&gathered);
            near.iter().for_each(|n| waits[n.to as usize] = true);
            gone += faces as usize;
        }
        if gone == 0 {
            break;
        }
        let few = gone * 100 < tris.len();
        let mut k = 0;
        for i in 0..tris.len() {
            let (piece, t) = tris[i];
            let t = t.map(|i| goes[i as usize]);
            if t[0] != t[1] && t[1] != t[2] && t[2] != t[0] {
                tris[k] = (piece, t);
                facing[k] = facing[i];
                k += 1;
            }
        }
        tris.truncate(k);
        facing.truncate(k);
        *lines = lines
            .iter()
            .map(|&(a, b)| key(goes[a as usize], goes[b as usize]))
            .filter(|(a, b)| a != b)
            .collect();
        if few {
            break;
        }
    }
}

/// How far a shape may stray when it is thinned: more for a car than for a tap.
/// From 1 mm to 9 mm, in feet.
fn slack(points: &[V3]) -> f64 {
    let (mut lo, mut hi) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for p in points {
        for k in 0..3 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    let d = sub(hi, lo);
    (dot(d, d).sqrt() * 0.0015).clamp(0.0033, 0.03)
}

/// Thin a whole body, and again more roughly while it is still very large.
pub fn settle(points: &mut [V3], tris: &mut Vec<(usize, Face)>, lines: &mut Lines, enough: usize) {
    const LARGE: usize = 6000;
    let slack = slack(points);
    // Measured from one of its own points, so that small differences are not
    // lost in a body far from where its points are counted from.
    let Some(&from) = points.first() else { return };
    points.iter_mut().for_each(|p| *p = sub(*p, from));
    thin(points, tris, lines, slack, enough);
    for rough in [2.0, 4.0] {
        if tris.len() > LARGE {
            thin(points, tris, lines, slack * rough, LARGE);
        }
    }
    points.iter_mut().for_each(|p| *p = std::array::from_fn(|k| p[k] + from[k]));
}

/// The edges where a drawing shows a line. `corners` are those of each face as
/// they were read: two faces of one smooth surface have both ends of the edge
/// between them in common, however coarse the flat strips it is drawn with.
/// `modelled` says that they are kept apart where one surface ends.
pub fn lines(points: &[V3], tris: &[(usize, Face)], corners: &[Face], modelled: bool) -> Lines {
    /// The first two faces at an edge with its ends as they have them, and
    /// which way any others look.
    struct Meets {
        first: (V3, u32, u32),
        second: Option<(V3, u32, u32)>,
        more: Vec<V3>,
    }
    let mut edges: Map<(u32, u32), Meets> = Map::with_capacity_and_hasher(tris.len() * 3 / 2, Default::default());
    for ((_, t), read) in tris.iter().zip(corners) {
        let [a, b, c] = t.map(|i| points[i as usize]);
        let n = unit(cross(sub(b, a), sub(c, a))).unwrap_or_default();
        for (i, j) in [(0, 1), (1, 2), (2, 0)] {
            let (i, j) = if t[i] < t[j] { (i, j) } else { (j, i) };
            let face = (n, read[i], read[j]);
            edges
                .entry((t[i], t[j]))
                .and_modify(|m| match m.second {
                    None => m.second = Some(face),
                    Some(_) => m.more.push(n),
                })
                .or_insert(Meets { first: face, second: None, more: Vec::new() });
        }
    }
    let shows = |m: &Meets| {
        let (Some(second), first) = (m.second, m.first) else {
            return false;
        };
        if modelled && m.more.is_empty() && (first.1, first.2) == (second.1, second.2) {
            return dot(first.0, second.0) < 0.26;
        }
        let mut all = vec![first.0, second.0];
        all.extend(&m.more);
        is_feature(&all)
    };
    edges.iter().filter(|(_, m)| shows(m)).map(|(&edge, _)| edge).collect()
}

/// What the reader calls with the faces of each solid or mesh, once for a
/// family however often it is placed. Those with many are thinned, and come
/// back with a point shared by the faces around it that no line parts.
pub fn refine(faces: &mut Vec<Primitive>) {
    const MANY: usize = 120;
    if faces.iter().map(|f| f.triangles.len()).sum::<usize>() < MANY {
        return;
    }
    // Flat faces have no more points than they need, and what is measured of
    // such a solid is exact.
    let flat = |f: &Primitive| {
        f.normals.iter().all(|n| (0..3).all(|k| (n[k] - f.normals[0][k]).abs() < 1e-6))
    };
    if faces.iter().all(flat) {
        return;
    }
    let mut weld = Weld::default();
    let mut looks: Vec<(i64, Option<i64>)> = Vec::new();
    let mut tris: Vec<(usize, Face)> = Vec::new();
    let mut corners: Vec<Face> = Vec::new();
    let mut first = 0;
    for f in faces.iter() {
        let own = (f.render_style_id, f.material_id);
        let look = looks.iter().position(|l| *l == own).unwrap_or_else(|| {
            looks.push(own);
            looks.len() - 1
        });
        let met: Vec<u32> = f.vertices.iter().map(|&p| weld.point(p)).collect();
        for t in f.triangles.iter().filter(|t| t.iter().all(|&i| (i as usize) < met.len())) {
            let mut read = *t;
            let [a, b, c] = t.map(|i| f.vertices[i as usize]);
            if f.normals.get(t[0] as usize).is_some_and(|&n| dot(cross(sub(b, a), sub(c, a)), n) < 0.0) {
                read.swap(1, 2);
            }
            let t = read.map(|i| met[i as usize]);
            if t[0] != t[1] && t[1] != t[2] && t[2] != t[0] {
                tris.push((look, t));
                corners.push(read.map(|i| first + i));
            }
        }
        first += met.len() as u32;
    }
    let mut points = weld.points();
    let mut lines = lines(&points, &tris, &corners, true);
    settle(&mut points, &mut tris, &mut lines, MANY);
    if tris.is_empty() {
        return;
    }
    let shared = parted(points.len(), &tris, &lines);
    let mut out: Vec<Primitive> = looks
        .iter()
        .filter_map(|&look| faces.iter().find(|f| (f.render_style_id, f.material_id) == look))
        .map(|f| Primitive { vertices: Vec::new(), normals: Vec::new(), triangles: Vec::new(), ..*f })
        .collect();
    let mut placed: Map<(usize, u32), u32> = Map::default();
    for (&(look, t), own) in tris.iter().zip(&shared) {
        let [a, b, c] = t.map(|i| points[i as usize]);
        let n = cross(sub(b, a), sub(c, a));
        let f = &mut out[look];
        let t = [0, 1, 2].map(|k| {
            let i = *placed.entry((look, own[k])).or_insert_with(|| {
                f.vertices.push(points[t[k] as usize]);
                f.normals.push([0.0; 3]);
                (f.vertices.len() - 1) as u32
            });
            f.normals[i as usize] = std::array::from_fn(|k| f.normals[i as usize][k] + n[k]);
            i
        });
        f.triangles.push(t);
    }
    for f in &mut out {
        for i in 0..f.normals.len() {
            f.normals[i] = unit(f.normals[i]).unwrap_or([0.0, 0.0, 1.0]);
        }
    }
    out.retain(|f| !f.triangles.is_empty());
    *faces = out;
}

/// Each face's corners numbered so that two faces have a corner in common only
/// if one can go round it from one to the other without crossing a line.
pub fn parted(points: usize, tris: &[(usize, Face)], lines: &Lines) -> Vec<Face> {
    let around = Around::new(points, tris);
    let mut out = vec![[0; 3]; tris.len()];
    let mut count = 0;
    for u in 0..points as u32 {
        let own = around.at(u);
        let mut group: Vec<usize> = (0..own.len()).collect();
        fn top(group: &[usize], mut i: usize) -> usize {
            while group[i] != i {
                i = group[i];
            }
            i
        }
        let mut sides: Vec<(u32, usize)> = own
            .iter()
            .enumerate()
            .flat_map(|(i, &k)| tris[k as usize].1.into_iter().filter(|&w| w != u).map(move |w| (w, i)))
            .collect();
        sides.sort_unstable();
        for side in sides.chunk_by(|a, b| a.0 == b.0) {
            if let [(w, i), (_, j)] = *side
                && !lines.contains(&key(u, w))
            {
                let (i, j) = (top(&group, i), top(&group, j));
                group[i.max(j)] = i.min(j);
            }
        }
        let mut names: Vec<u32> = vec![u32::MAX; own.len()];
        for (i, &k) in own.iter().enumerate() {
            let g = top(&group, i);
            if names[g] == u32::MAX {
                names[g] = count;
                count += 1;
            }
            for (at, &w) in tris[k as usize].1.iter().enumerate() {
                if w == u {
                    out[k as usize][at] = names[g];
                }
            }
        }
    }
    out
}
