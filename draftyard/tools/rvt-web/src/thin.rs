//! Fewer triangles for shapes drawn far more finely than anyone sees. A
//! maker's bath can be 30,000 of them, with one in every flat of a block.

use crate::mesh::{Map, Quick, Set, V3, Weld, cross, dot, is_feature, sub, unit};
use crate::seams::sew;
use rvt::saved_shapes::Primitive;
use std::cell::RefCell;
use std::hash::Hasher;
use std::rc::Rc;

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
    (size(points) * 0.0015).clamp(0.0033, 0.03)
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

/// What the corners say that each face was read with.
#[derive(Clone, Copy)]
pub enum Corners<'a> {
    /// Nothing: faces show a line wherever they meet at an angle.
    Loose,
    /// Every surface has its own, and these are the ways it looks there. Two
    /// faces of one surface have both ends of the edge between them in common,
    /// however coarse the flat strips it is drawn with.
    Surfaces(&'a [V3]),
    /// They are as `refine` leaves them: faces of a curved shape have both ends
    /// of an edge in common unless it shows as a line.
    Refined,
}

/// The edges where a drawing shows a line.
pub fn lines(points: &[V3], tris: &[(usize, Face)], corners: &[Face], read: Corners) -> Lines {
    /// At less than 20° between flat strips, or 12° between the surfaces
    /// themselves, there is no line to see.
    const STRIPS: f64 = 0.94;
    const SURFACES: f64 = 0.978;
    /// A face at an edge: its third point, which way it looks, which way its
    /// surface does there, the ends of the edge as it has them, and which way
    /// round it goes there.
    #[derive(Clone, Copy)]
    struct Side {
        third: u32,
        flat: V3,
        way: Option<V3>,
        ends: (u32, u32),
        up: bool,
    }
    /// The first two faces at an edge, and any others. One that is there twice
    /// counts once.
    struct Meets {
        first: Side,
        second: Option<Side>,
        more: Vec<Side>,
    }
    // Two halves of a bowl meet smoothly, though the flat strips they are drawn
    // with meet at an angle, here more and there less than shows as a line.
    let along = |i: u32, j: u32| match read {
        Corners::Surfaces(ways) => {
            let (a, b) = (ways.get(i as usize)?, ways.get(j as usize)?);
            unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]])
        }
        _ => None,
    };
    let mut edges: Map<(u32, u32), Meets> = Map::with_capacity_and_hasher(tris.len() * 3 / 2, Default::default());
    // The way the first face at each corner looks, and whether others there
    // look another way: only a curved shape has such.
    let count = corners.iter().flatten().max().map_or(0, |&c| c as usize + 1);
    let mut bent: Vec<(V3, bool)> = vec![([0.0; 3], false); if matches!(read, Corners::Refined) { count } else { 0 }];
    for ((_, t), own) in tris.iter().zip(corners) {
        let [a, b, c] = t.map(|i| points[i as usize]);
        let across = cross(sub(b, a), sub(c, a));
        let flat = unit(across).unwrap_or_default();
        for (i, j, k) in [(0, 1, 2), (1, 2, 0), (2, 0, 1)] {
            let up = t[i] < t[j];
            let (i, j) = if up { (i, j) } else { (j, i) };
            let side = Side { third: t[k], flat, way: along(own[i], own[j]), ends: (own[i], own[j]), up };
            edges
                .entry((t[i], t[j]))
                .and_modify(|m| match m.second {
                    _ if m.first.third == t[k] => {}
                    None => m.second = Some(side),
                    Some(second) if second.third == t[k] || m.more.iter().any(|s| s.third == t[k]) => {}
                    Some(_) => m.more.push(side),
                })
                .or_insert(Meets { first: side, second: None, more: Vec::new() });
        }
        let long = [sub(b, a), sub(c, b), sub(a, c)].map(|d| dot(d, d)).into_iter().fold(0.0, f64::max);
        if !bent.is_empty() && dot(across, across).sqrt() > 1e-3 * long {
            for &c in own {
                let (first, other) = &mut bent[c as usize];
                if *first == [0.0; 3] {
                    *first = flat;
                }
                *other |= dot(*first, flat) < 0.9999;
            }
        }
    }
    let shows = |m: &Meets| {
        let (Some(mut second), first) = (m.second, m.first) else {
            return false;
        };
        let loose = matches!(read, Corners::Loose);
        let mut sides = Vec::with_capacity(2 + m.more.len());
        if m.more.is_empty() {
            if !loose && first.ends == second.ends {
                return false;
            }
            // Two faces the same way up go along the edge between them in
            // opposite ways. If these do not, one of them is inside out.
            if first.up == second.up {
                second.flat = second.flat.map(|c| -c);
                second.way = second.way.map(|w| w.map(|c| -c));
            }
            sides.extend([first, second]);
        } else {
            // Of several, those with both ends in common go on into each other,
            // and what the others do there is what counts.
            for side in [first, second].into_iter().chain(m.more.iter().copied()) {
                match sides.iter().position(|o: &Side| !loose && o.ends == side.ends) {
                    Some(k) => drop(sides.swap_remove(k)),
                    None => sides.push(side),
                }
            }
        }
        let flats = || is_feature(&sides.iter().map(|s| s.flat).collect::<Vec<_>>(), STRIPS);
        match read {
            Corners::Loose => flats(),
            Corners::Surfaces(_) => match sides.iter().map(|s| s.way).collect::<Option<Vec<_>>>() {
                Some(ways) => is_feature(&ways, SURFACES),
                None => is_feature(&sides.iter().map(|s| s.way.unwrap_or(s.flat)).collect::<Vec<_>>(), STRIPS),
            },
            Corners::Refined => {
                let curved = |s: &Side| bent[s.ends.0 as usize].1 || bent[s.ends.1 as usize].1;
                sides.iter().any(curved) || flats()
            }
        }
    };
    let mut out = edges.iter().filter(|(_, m)| shows(m)).map(|(&edge, _)| edge).collect();
    folds(points, tris, &mut out);
    out
}

/// Add the edges where faces that meet smoothly by their surfaces are at more
/// than 75° to each other all the same: a wire drawn with four sides, or a
/// corner so little rounded that the rounding was left out.
pub fn folds(points: &[V3], tris: &[(usize, Face)], lines: &mut Lines) {
    const FOLD: f64 = 0.26;
    /// A face less high than this, in feet, does not tell which way it looks.
    const HAIR: f64 = 1e-4;
    let flats: Vec<Option<V3>> = tris
        .iter()
        .map(|(_, t)| {
            let [a, b, c] = t.map(|i| points[i as usize]);
            let across = cross(sub(b, a), sub(c, a));
            let long = [sub(b, a), sub(c, b), sub(a, c)].map(|d| dot(d, d)).into_iter().fold(0.0, f64::max);
            unit(across).filter(|_| dot(across, across) > HAIR * HAIR * long)
        })
        .collect();
    let around = Around::new(points.len(), tris);
    for (k, (_, t)) in tris.iter().enumerate() {
        let Some(own) = flats[k] else { continue };
        for (a, b, c) in [(t[0], t[1], t[2]), (t[1], t[2], t[0]), (t[2], t[0], t[1])] {
            // One other face, though it may be there twice, and so may this.
            let beside = |&o: &usize| tris[o].1.contains(&b) && !tris[o].1.contains(&c);
            let mut others = around.at(a).iter().map(|&o| o as usize).filter(beside);
            let Some(o) = others.next() else { continue };
            if !others.all(|other| tris[other].1.iter().all(|i| tris[o].1.contains(i))) {
                continue;
            }
            let Some(other) = flats[o].filter(|_| o > k) else { continue };
            // One that goes along the edge the same way is inside out.
            let there = tris[o].1;
            let turned = (0..3).any(|i| (there[i], there[(i + 1) % 3]) == (a, b));
            if dot(own, other) * if turned { -1.0 } else { 1.0 } < FOLD {
                lines.insert(key(a, b));
            }
        }
    }
}

/// How long a shape is from corner to corner of the box around it, in feet.
fn size(points: &[V3]) -> f64 {
    let (mut lo, mut hi) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for p in points {
        for k in 0..3 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    let d = sub(hi, lo);
    dot(d, d).sqrt()
}

/// Leave out the short lines that end where nothing else does: what is left of
/// a corner whose rounding went elsewhere, or a crease that soon runs out.
pub fn trim(points: &[V3], tris: &[(usize, Face)], lines: &mut Lines) {
    const SHORT: f64 = 0.03;
    let mut at: Map<u32, Vec<u32>> = Map::default();
    for &(a, b) in lines.iter() {
        at.entry(a).or_default().push(b);
        at.entry(b).or_default().push(a);
    }
    let mut loose: Vec<u32> = at.iter().filter(|(_, to)| to.len() == 1).map(|(&p, _)| p).collect();
    if loose.is_empty() {
        return;
    }
    loose.sort_unstable();
    let short = SHORT * size(points);
    let around = Around::new(points.len(), tris);
    // A line may well end at the border of a sheet.
    let border = |u: u32| {
        let own = around.at(u);
        own.iter().flat_map(|&k| tris[k as usize].1).any(|w| {
            w != u && own.iter().filter(|&&k| tris[k as usize].1.contains(&w)).count() == 1
        })
    };
    while let Some(end) = loose.pop() {
        // Along the line as far as the next point where others meet it.
        let (mut run, mut long) = (vec![end], 0.0);
        while long <= short {
            let here = run[run.len() - 1];
            let before = run.len().checked_sub(2).map(|k| run[k]);
            let to = &at[&here];
            if to.len() != run.len().min(2) || border(here) {
                break;
            }
            let next = if Some(to[0]) == before { to[1] } else { to[0] };
            let step = sub(points[next as usize], points[here as usize]);
            long += dot(step, step).sqrt();
            run.push(next);
        }
        if long > short {
            continue;
        }
        for w in run.windows(2) {
            lines.remove(&key(w[0], w[1]));
            for (a, b) in [(w[0], w[1]), (w[1], w[0])] {
                at.entry(a).or_default().retain(|&p| p != b);
            }
        }
        let last = run[run.len() - 1];
        if run.len() > 1 && at[&last].len() == 1 {
            loose.push(last);
        }
    }
}

/// The colour and the material of a face.
type Look = (i64, Option<i64>);

/// What a solid was made into: for each look its points, which way the surface
/// looks at each, and its faces.
type Made = Vec<(Look, Vec<V3>, Vec<V3>, Vec<Face>)>;

/// How many faces of solids made so far are kept.
const KEPT: usize = 400_000;

thread_local! {
    /// The same solid is often read again, for another type or another place:
    /// what those so far were made into, and how many faces that is.
    static MADE: RefCell<(Map<[u64; 2], Rc<Made>>, usize)> = RefCell::default();
}

/// Let go of what is kept from one file to know its solids again.
pub fn forget() {
    MADE.with(RefCell::take);
}

/// Two numbers that only the same solid has.
fn mark(faces: &[Primitive]) -> [u64; 2] {
    let mut one = Quick::default();
    let mut two = Quick::default();
    two.write_u64(0x9e37_79b9_7f4a_7c15);
    let mut add = |n: u64| {
        one.write_u64(n);
        two.write_u64(n);
    };
    for f in faces {
        let look = [f.render_style_id as u64, f.material_id.map_or(u64::MAX, |m| m as u64)];
        look.into_iter().chain([f.vertices.len() as u64, f.triangles.len() as u64]).for_each(&mut add);
        f.vertices.iter().chain(&f.normals).flatten().for_each(|c| add(c.to_bits()));
        f.triangles.iter().flatten().for_each(|&i| add(i.into()));
    }
    [one.finish(), two.finish()]
}

/// What the reader calls with the faces of each solid or mesh. Gaps between its
/// surfaces are closed, and one with many faces is thinned. A curved one comes
/// back with a point shared by the faces around it that no line parts.
pub fn refine(faces: &mut Vec<Primitive>) {
    // Flat faces have no more points than they need, and what is measured of
    // such a solid is exact.
    let flat = |f: &Primitive| {
        f.normals.iter().all(|n| (0..3).all(|k| (n[k] - f.normals[0][k]).abs() < 1e-6))
    };
    if faces.iter().all(flat) {
        return;
    }
    let mark = mark(faces);
    let made = MADE.with(|kept| kept.borrow().0.get(&mark).cloned()).unwrap_or_else(|| {
        let made = Rc::new(make(faces));
        let size: usize = made.iter().map(|m| m.3.len()).sum();
        MADE.with(|kept| {
            let mut kept = kept.borrow_mut();
            if kept.1 + size > KEPT {
                *kept = Default::default();
            }
            kept.1 += size;
            kept.0.insert(mark, made.clone());
        });
        made
    });
    let out: Vec<Primitive> = made
        .iter()
        .filter_map(|(look, vertices, normals, triangles)| {
            let f = faces.iter().find(|f| (f.render_style_id, f.material_id) == *look)?;
            let (vertices, normals, triangles) = (vertices.clone(), normals.clone(), triangles.clone());
            Some(Primitive { vertices, normals, triangles, ..*f })
        })
        .collect();
    if !out.is_empty() {
        *faces = out;
    }
}

fn make(faces: &[Primitive]) -> Made {
    const MANY: usize = 120;
    let mut weld = Weld::default();
    let mut looks: Vec<Look> = Vec::new();
    let mut tris: Vec<(usize, Face)> = Vec::new();
    let mut corners: Vec<Face> = Vec::new();
    let mut ways: Vec<V3> = Vec::new();
    let mut first = 0;
    for f in faces {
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
        // A mesh from elsewhere has corners of its own for every triangle, and
        // no more is known of its surface than the way each of them looks.
        if f.triangles.len() == 1 || f.vertices.len() != 3 * f.triangles.len() {
            ways.extend(&f.normals);
        }
        ways.resize(first as usize, [0.0; 3]);
    }
    let mut points = weld.points();
    sew(&points, &mut tris, &mut corners, &mut ways);
    let mut lines = lines(&points, &tris, &corners, Corners::Surfaces(&ways));
    settle(&mut points, &mut tris, &mut lines, MANY);
    folds(&points, &tris, &mut lines);
    trim(&points, &tris, &mut lines);
    let shared = parted(points.len(), &tris, &lines);
    let mut out: Made = looks.into_iter().map(|look| (look, Vec::new(), Vec::new(), Vec::new())).collect();
    let mut placed: Map<(usize, u32), u32> = Map::default();
    for (&(look, t), own) in tris.iter().zip(&shared) {
        let [a, b, c] = t.map(|i| points[i as usize]);
        let n = cross(sub(b, a), sub(c, a));
        let (_, vertices, normals, triangles) = &mut out[look];
        triangles.push([0, 1, 2].map(|k| {
            let i = *placed.entry((look, own[k])).or_insert_with(|| {
                vertices.push(points[t[k] as usize]);
                normals.push([0.0; 3]);
                (vertices.len() - 1) as u32
            });
            normals[i as usize] = std::array::from_fn(|k| normals[i as usize][k] + n[k]);
            i
        }));
    }
    out.retain(|m| !m.3.is_empty());
    for n in out.iter_mut().flat_map(|m| &mut m.2) {
        *n = unit(*n).unwrap_or([0.0, 0.0, 1.0]);
    }
    out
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
