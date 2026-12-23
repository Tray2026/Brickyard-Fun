//! Sews up hairline gaps. Two surfaces of a solid that meet along a curve were
//! each given points of their own along it, which leaves a gap no wider than a
//! hair between them, and a drawing would show a line on either side of it.

use crate::mesh::{V3, cross, dot, sub, unit};

type Face = [u32; 3];

/// How far apart, in feet, the two courses of one edge may run at the least,
/// how much more for each foot between two points of one, and at the most.
const APART: [f64; 3] = [0.002, 0.12, 0.1];
/// How many points two courses may have between them.
const LONG: usize = 1000;
/// The number of no point.
const NONE: u32 = u32::MAX;

fn far(a: V3, b: V3) -> f64 {
    let d = sub(a, b);
    dot(d, d).sqrt()
}

/// How far `p` is from the line between `a` and `b`, and where on it the point
/// nearest to it is, from 0 to 1.
fn beside(p: V3, a: V3, b: V3) -> (f64, f64) {
    let (d, e) = (sub(b, a), sub(p, a));
    let long = dot(d, d);
    let t = if long > 0.0 { (dot(e, d) / long).clamp(0.0, 1.0) } else { 0.0 };
    (far(p, std::array::from_fn(|k| a[k] + d[k] * t)), t)
}

/// An open edge at a point: where it goes, the one face it has, and whether
/// that face goes along it from the point or towards it.
struct Open {
    to: u32,
    face: u32,
    way: V3,
    leaves: bool,
}

/// One side of a gap: its points in order, how far along each of them is, and
/// the face at its last edge.
struct Course {
    points: Vec<u32>,
    along: Vec<f64>,
    face: u32,
}

impl Course {
    fn end(&self) -> f64 {
        self.along[self.along.len() - 1]
    }
}

/// The faces of a solid while they are sewn.
struct Cloth<'a> {
    points: &'a [V3],
    tris: &'a mut Vec<(usize, Face)>,
    corners: &'a mut Vec<Face>,
    ways: &'a mut Vec<V3>,
    /// The faces at each point.
    at: Vec<Vec<u32>>,
}

impl Cloth<'_> {
    fn p(&self, i: u32) -> V3 {
        self.points[i as usize]
    }

    /// The face at the edge between two points if it has only one.
    fn only(&self, a: u32, b: u32) -> Option<u32> {
        let mut all = self.at[a as usize].iter().filter(|&&t| self.tris[t as usize].1.contains(&b));
        let first = *all.next()?;
        all.next().is_none().then_some(first)
    }

    /// From face to face round `u`, beginning with `t` at its edge to `v`: where
    /// the open edge goes that they end at, its face, and the angle they fill.
    fn round(&self, v: u32, u: u32, t: u32) -> Option<(u32, u32, f64)> {
        let (mut from, mut t, mut angle) = (v, t, 0.0);
        let side = |to: u32| unit(sub(self.p(to), self.p(u))).unwrap_or_default();
        for _ in 0..self.at[u as usize].len() {
            let to = self.tris[t as usize].1.into_iter().find(|&i| i != u && i != from)?;
            angle += dot(side(from), side(to)).clamp(-1.0, 1.0).acos();
            let mut next = self.at[u as usize].iter().filter(|&&o| o != t && self.tris[o as usize].1.contains(&to));
            let Some(&beyond) = next.next() else {
                return Some((to, t, angle));
            };
            if next.next().is_some() {
                return None;
            }
            (from, t) = (to, beyond);
        }
        None
    }

    /// The open edges at a point. `sides` is room to work in.
    fn open(&self, v: u32, sides: &mut Vec<(u32, u32, bool)>, out: &mut Vec<Open>) {
        out.clear();
        sides.clear();
        for &t in &self.at[v as usize] {
            let face = self.tris[t as usize].1;
            if let Some(k) = face.iter().position(|&i| i == v) {
                sides.extend([(face[(k + 1) % 3], t, true), (face[(k + 2) % 3], t, false)]);
            }
        }
        sides.sort_unstable();
        for same in sides.chunk_by(|a, b| a.0 == b.0) {
            if let [(to, face, leaves)] = *same
                && let Some(way) = unit(sub(self.p(to), self.p(v)))
            {
                out.push(Open { to, face, way, leaves });
            }
        }
    }

    /// Where gaps may begin, the likeliest first: a point, and the ends of two
    /// open edges that leave it nearly the same way.
    fn starts(&self) -> Vec<[u32; 3]> {
        const ALIKE: f64 = 0.8;
        let mut out: Vec<(f64, [u32; 3])> = Vec::new();
        let (mut sides, mut open) = (Vec::new(), Vec::new());
        for v in 0..self.at.len() as u32 {
            self.open(v, &mut sides, &mut open);
            for (i, one) in open.iter().enumerate() {
                let mut other = None;
                for two in &open[i + 1..] {
                    // Faces the same way up go along an edge in opposite ways.
                    let near = dot(one.way, two.way);
                    let alike = near - if one.leaves == two.leaves { 0.1 } else { 0.0 };
                    if alike < ALIKE {
                        continue;
                    }
                    // The sides of a sheet's sharp tip are not those of a gap.
                    let round = *other.get_or_insert_with(|| self.round(one.to, v, one.face));
                    if round.is_none_or(|(to, _, angle)| to != two.to || angle > near.min(1.0).acos() + 0.5) {
                        out.push((alike, [v, one.to, two.to]));
                    }
                }
            }
        }
        out.sort_by(|a, b| b.0.total_cmp(&a.0));
        out.into_iter().map(|s| s.1).collect()
    }

    /// The two sides of the gap that begins at `v` with the edges to `a` and to
    /// `b`, as far as the next point they have in common.
    fn gap(&self, v: u32, a: u32, b: u32) -> Option<[Course; 2]> {
        let start = |to: u32| {
            let face = self.only(v, to)?;
            Some(Course { points: vec![v, to], along: vec![0.0, far(self.p(v), self.p(to))], face })
        };
        let mut sides = [start(a)?, start(b)?];
        while sides[0].points.len() + sides[1].points.len() < LONG {
            // The one that is behind goes on, unless the other gets to it first.
            let behind = usize::from(sides[1].end() < sides[0].end());
            let mut step = None;
            for on in [behind, 1 - behind] {
                let (own, other) = (&sides[on], &sides[1 - on]);
                let [.., last, end] = own.points[..] else { return None };
                if end == v {
                    continue;
                }
                let Some((to, face, _)) = self.round(last, end, own.face) else { continue };
                if own.points[1..].contains(&to) {
                    continue;
                }
                // Back at the start, both must have gone all the way round.
                let met = other.points[1..].iter().position(|&p| p == to);
                if met.is_some() || step.is_none() {
                    step = Some((on, to, face, met));
                }
                if met.is_some() {
                    break;
                }
            }
            let (on, to, face, met) = step?;
            let own = &mut sides[on];
            let long = own.end() + far(self.p(own.points[own.points.len() - 1]), self.p(to));
            own.points.push(to);
            own.along.push(long);
            own.face = face;
            if let Some(met) = met {
                sides[1 - on].points.truncate(met + 2);
                sides[1 - on].along.truncate(met + 2);
                return Some(sides);
            }
            // Edges that part are not one. Only the points the other has passed
            // can be told.
            let (own, other) = (&sides[on], &sides[1 - on]);
            let past = own.points.len() - 2;
            if own.along[past] < other.end() && self.nearest(own.points[past], other, 0).is_none() {
                return None;
            }
        }
        None
    }

    /// How far along `course` the point nearest to `p` is, and on which of its
    /// edges, if it is near enough. Those before `from` do not count.
    fn nearest(&self, p: u32, course: &Course, from: usize) -> Option<(f64, usize)> {
        let p = self.p(p);
        let mut best: Option<(f64, f64, usize)> = None;
        for k in from..course.points.len() - 1 {
            let (off, t) = beside(p, self.p(course.points[k]), self.p(course.points[k + 1]));
            let long = course.along[k + 1] - course.along[k];
            if off <= (APART[0] + APART[1] * long).min(APART[2]) && best.is_none_or(|b| off < b.0) {
                best = Some((off, course.along[k] + t * long, k));
            }
        }
        best.map(|(_, along, k)| (along, k))
    }

    /// How far along `other` each point of `own` is, if every one is near it and
    /// they come in the same order.
    fn places(&self, own: &Course, other: &Course) -> Option<Vec<f64>> {
        let (mut out, mut edge) = (vec![0.0], 0);
        for &p in &own.points[1..own.points.len() - 1] {
            let (along, k) = self.nearest(p, other, edge)?;
            if along < out[out.len() - 1] - 1e-9 {
                return None;
            }
            edge = k;
            out.push(along);
        }
        out.push(other.end());
        Some(out)
    }

    /// Close a gap: afterwards both of its sides go by the same points.
    fn close(&mut self, [one, mut two]: [Course; 2]) -> bool {
        let (Some(places), Some(_)) = (self.places(&one, &two), self.places(&two, &one)) else {
            return false;
        };
        // Two points that are all but in the same place become one.
        let mut k = 1;
        for i in 1..one.points.len() - 1 {
            let off = |k: usize| (two.along[k] - places[i]).abs();
            while k + 2 < two.points.len() && off(k + 1) < off(k) {
                k += 1;
            }
            if k + 1 >= two.points.len() {
                break;
            }
            let (p, q) = (one.points[i], two.points[k]);
            let room = [one.along[i] - one.along[i - 1], one.along[i + 1] - one.along[i]]
                .into_iter()
                .chain([two.along[k] - two.along[k - 1], two.along[k + 1] - two.along[k]])
                .fold(f64::INFINITY, f64::min);
            if far(self.p(p), self.p(q)) < (0.15 * room).max(1e-4)
                && !one.points.contains(&q)
                && !two.points.contains(&p)
            {
                self.join(q, p);
                two.points[k] = p;
                k += 1;
            }
        }
        let mut all: Vec<(f64, u32)> = places.into_iter().zip(one.points.iter().copied()).collect();
        all.extend(two.along.iter().copied().zip(two.points.iter().copied()).filter(|p| !one.points.contains(&p.1)));
        all.sort_by(|a, b| a.0.total_cmp(&b.0));
        let all: Vec<u32> = all.into_iter().map(|p| p.1).collect();
        for side in [&one, &two] {
            let mut at = 0;
            for &p in &side.points[1..] {
                let Some(next) = all[at + 1..].iter().position(|&q| q == p) else { break };
                self.split(&all[at..=at + 1 + next]);
                at += 1 + next;
            }
        }
        true
    }

    /// How true a face is to its surface: 1 if it looks the way that does at its
    /// corners, 0 if it stands across it. Nothing if either is not known.
    fn lies(&self, face: Face, read: Face) -> Option<f64> {
        let [a, b, c] = face.map(|i| self.p(i));
        let [d, e, f] = read.map(|i| self.ways.get(i as usize).copied().unwrap_or_default());
        let way = unit(std::array::from_fn(|k| d[k] + e[k] + f[k]))?;
        Some(dot(unit(cross(sub(b, a), sub(c, a)))?, way))
    }

    /// Three points along a border may have been joined to a sliver that stands
    /// across the surface. Its point between the others goes to the face beyond.
    fn lay(&mut self) {
        let across = |t: &u32| {
            let t = *t as usize;
            self.lies(self.tris[t].1, self.corners[t]).is_some_and(|c| c.abs() < 0.5)
        };
        let mut slivers: Vec<u32> = (0..self.tris.len() as u32).filter(across).collect();
        loop {
            let before = slivers.len();
            slivers.retain(|&t| !self.swap(t));
            if slivers.len() == before {
                return;
            }
        }
    }

    /// Cut a face and the one beyond its longest edge apart the other way, if
    /// both lie along their surface then.
    fn swap(&mut self, t: u32) -> bool {
        let (face, read) = (self.tris[t as usize].1, self.corners[t as usize]);
        let long = |k: usize| far(self.p(face[k]), self.p(face[(k + 1) % 3]));
        let k = (0..3).max_by(|&i, &j| long(i).total_cmp(&long(j))).unwrap_or(0);
        let [a, b, m] = [k, (k + 1) % 3, (k + 2) % 3];
        let beside = |&o: &u32| o != t && self.tris[o as usize].1.contains(&face[b]);
        let mut beyond = self.at[face[a] as usize].iter().copied().filter(beside);
        let (Some(o), None) = (beyond.next(), beyond.next()) else { return false };
        let ((piece, other), own) = (self.tris[o as usize], self.corners[o as usize]);
        let at = |i: u32| other.iter().position(|&j| j == i).unwrap_or(0);
        let (i, j) = (at(face[a]), at(face[b]));
        let far = other[3 - i - j];
        if (own[i], own[j]) != (read[a], read[b])
            || far == face[m]
            || self.at[face[m] as usize].iter().any(|&f| f != t && self.tris[f as usize].1.contains(&far))
        {
            return false;
        }
        let cut = |k: usize| {
            let (mut new, mut corners) = (other, own);
            (new[k], corners[k]) = (face[m], read[m]);
            (new, corners)
        };
        let halves = [cut(j), cut(i)];
        if !halves.iter().all(|h| self.lies(h.0, h.1).is_some_and(|c| c > 0.6)) {
            return false;
        }
        self.drop(t);
        self.drop(o);
        for (t, (new, corners)) in [t, o].into_iter().zip(halves) {
            (self.tris[t as usize], self.corners[t as usize]) = ((piece, new), corners);
            new.into_iter().for_each(|i| self.at[i as usize].push(t));
        }
        true
    }

    fn drop(&mut self, t: u32) {
        for i in std::mem::replace(&mut self.tris[t as usize].1, [NONE; 3]) {
            self.at[i as usize].retain(|&o| o != t);
        }
    }

    /// Put `new` in the place of `old`.
    fn join(&mut self, old: u32, new: u32) {
        for t in self.at[old as usize].clone() {
            if self.tris[t as usize].1.contains(&new) {
                self.drop(t);
                continue;
            }
            self.tris[t as usize].1.iter_mut().filter(|i| **i == old).for_each(|i| *i = new);
            self.at[new as usize].push(t);
        }
        self.at[old as usize].clear();
    }

    /// Cut the face at the open edge between the ends of `course` so that its
    /// edge goes by the points between them.
    fn split(&mut self, course: &[u32]) {
        let (a, b) = (course[0], course[course.len() - 1]);
        if course.len() < 3 {
            return;
        }
        let Some(t) = self.only(a, b) else { return };
        let (piece, face) = self.tris[t as usize];
        let Some(k) = (0..3).find(|&k| face[k] != a && face[k] != b) else { return };
        // A face that only bridges the gap goes, and what is beyond it is cut.
        if let Some(m) = course.iter().position(|&p| p == face[k]) {
            self.drop(t);
            self.split(&course[..=m]);
            self.split(&course[m..]);
            return;
        }
        let read = self.corners[t as usize];
        let (i, j) = ((k + 1) % 3, (k + 2) % 3);
        let mut course = course.to_vec();
        if face[i] != a {
            course.reverse();
        }
        let steps: Vec<f64> = course.windows(2).map(|w| far(self.p(w[0]), self.p(w[1]))).collect();
        let long: f64 = steps.iter().sum();
        let [from, to] = [i, j].map(|k| self.ways.get(read[k] as usize).copied().unwrap_or_default());
        let mut names = vec![read[i]];
        let mut gone = 0.0;
        for step in &steps[..steps.len() - 1] {
            gone += step;
            let s = if long > 0.0 { gone / long } else { 0.5 };
            names.push(self.ways.len() as u32);
            self.ways.push(unit(std::array::from_fn(|k| from[k] * (1.0 - s) + to[k] * s)).unwrap_or_default());
        }
        names.push(read[j]);
        self.drop(t);
        for (n, (w, own)) in course.windows(2).zip(names.windows(2)).enumerate() {
            let (face, read) = ([w[0], w[1], face[k]], [own[0], own[1], read[k]]);
            let new = if n == 0 { t } else { self.tris.len() as u32 };
            if n == 0 {
                (self.tris[t as usize], self.corners[t as usize]) = ((piece, face), read);
            } else {
                self.tris.push((piece, face));
                self.corners.push(read);
            }
            face.into_iter().for_each(|i| self.at[i as usize].push(new));
        }
    }
}

/// Sew up the gaps between the surfaces of a solid, and say how many there were.
/// `tris` are its faces with the piece each belongs to, `corners` the numbers of
/// their corners as they were read, and `ways` which way the surface looks at
/// each of those, or nothing where that is not known.
pub fn sew(points: &[V3], tris: &mut Vec<(usize, Face)>, corners: &mut Vec<Face>, ways: &mut Vec<V3>) -> usize {
    let mut at: Vec<Vec<u32>> = vec![Vec::new(); points.len()];
    for (t, (_, face)) in tris.iter().enumerate() {
        face.iter().for_each(|&i| at[i as usize].push(t as u32));
    }
    let mut cloth = Cloth { points, tris, corners, ways, at };
    cloth.lay();
    let mut sewn = 0;
    // One that ends where another was closed can be followed only after that.
    for _ in 0..4 {
        let before = sewn;
        for [v, a, b] in cloth.starts() {
            if let Some(gap) = cloth.gap(v, a, b) {
                sewn += usize::from(cloth.close(gap));
            }
        }
        if sewn == before {
            break;
        }
    }
    if sewn > 0 {
        let left: Vec<bool> = tris.iter().map(|(_, face)| face[0] != NONE).collect();
        let mut keep = left.iter();
        tris.retain(|_| keep.next().is_some_and(|k| *k));
        let mut keep = left.iter();
        corners.retain(|_| keep.next().is_some_and(|k| *k));
    }
    sewn
}
