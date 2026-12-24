//! Turning bodies the right way out. The reader hands over the shapes Revit
//! saved with every face twice, once each way round, since the file doesn't say
//! which way is out. Volumes, and the solid fill where a view cuts through
//! something, need one face each, looking outward.

use crate::mesh::{Map, Set, V3, cross, dot, sub, unit};
use std::collections::VecDeque;
use std::f64::consts::TAU;

type Face = [u32; 3];

fn sides(t: Face) -> [(u32, u32); 3] {
    [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])]
}
fn area(v: &[V3], t: Face) -> V3 {
    let [a, b, c] = t.map(|i| v[i as usize]);
    cross(sub(b, a), sub(c, a))
}
fn size(v: &[V3], t: Face) -> f64 {
    dot(area(v, t), area(v, t)).sqrt()
}

/// `tris` are a body's faces with the piece each belongs to. If they come in
/// pairs, leaves one of each, looking outward. Returns whether the body closes,
/// as a solid does and a sheet doesn't.
pub fn outward(v: &[V3], tris: &mut Vec<(usize, Face)>) -> bool {
    if !halve(tris) {
        // Wound on purpose, as the reader's own solids are.
        return closes(v, tris);
    }
    let shells = joined(v, tris);
    let probe = shells.len() * tris.len() < 3_000_000;
    let all: Vec<[V3; 3]> = tris.iter().map(|(_, t)| t.map(|i| v[i as usize])).collect();
    for shell in &shells {
        let own: Vec<Face> = shell.iter().map(|&k| tris[k].1).collect();
        let (six, wide) = (holds(v, &own), own.iter().map(|&t| size(v, t)).sum::<f64>());
        let inside_out = if six.abs() > 1e-4 * wide.powf(1.5) {
            six < 0.0
        } else {
            probe && faces_in(v, &own, &all)
        };
        if inside_out {
            shell.iter().for_each(|&k| tris[k].1.swap(1, 2));
        }
    }
    closes(v, tris)
}

/// Whether next to no edge has nothing on its other side.
pub fn closes(v: &[V3], tris: &[(usize, Face)]) -> bool {
    gaps(v, tris.iter().map(|(_, t)| t)) < 0.01
}

/// Keep one of each pair of faces. False, and nothing changed, if they don't
/// all come in pairs. One there twice over is where two solids touch, so each
/// solid keeps its own, unless it is one solid that is there twice.
fn halve(tris: &mut Vec<(usize, Face)>) -> bool {
    let twin = |t: Face| {
        let mut s = t;
        s.sort_unstable();
        // Even or odd: which of the two ways round it goes.
        (s, [[s[0], s[1], s[2]], [s[1], s[2], s[0]], [s[2], s[0], s[1]]].contains(&t))
    };
    struct Place {
        turns: [u32; 2],
        piece: usize,
        other: usize,
        first: Option<bool>,
        second: bool,
    }
    let mut places: Map<Face, Place> = Map::with_capacity_and_hasher(tris.len(), Default::default());
    for &(piece, t) in tris.iter() {
        let (key, even) = twin(t);
        let place = places.entry(key).or_insert(Place {
            turns: [0; 2],
            piece,
            other: piece,
            first: None,
            second: false,
        });
        place.turns[usize::from(even)] += 1;
        if place.piece != piece {
            place.other = piece;
        }
    }
    if tris.is_empty() || places.values().any(|p| p.turns[0] != p.turns[1]) {
        return false;
    }
    for t in copies(places.iter().map(|(t, p)| (*t, p.turns[0] % 2 == 0))) {
        if let Some(place) = places.get_mut(&t) {
            place.second = true;
        }
    }
    tris.retain(|&(piece, t)| {
        let (key, even) = twin(t);
        let Some(place) = places.get_mut(&key) else {
            return false;
        };
        match place.first {
            None => {
                place.first = Some(even);
                true
            }
            Some(first) => {
                let keep = place.turns[0] % 2 == 0 && !place.second && even != first && piece == place.other;
                place.second |= keep;
                keep
            }
        }
    });
    true
}

/// The faces of solids that are there twice, in the same place. `all` says of
/// each face whether it is there twice over. So are all the faces around it
/// then, and around those, while two solids that touch have others beside.
fn copies(all: impl Iterator<Item = (Face, bool)>) -> Vec<Face> {
    let (twice, once): (Vec<_>, Vec<_>) = all.partition(|t| t.1);
    if twice.is_empty() {
        return Vec::new();
    }
    let mut edges: Map<(u32, u32), Vec<Face>> = Map::default();
    for (t, _) in twice.iter().chain(&once) {
        for (i, j) in sides(*t) {
            edges.entry((i.min(j), i.max(j))).or_default().push(*t);
        }
    }
    let mut next: Vec<Face> = once.into_iter().map(|t| t.0).collect();
    let mut beside: Set<Face> = next.iter().copied().collect();
    while let Some(t) = next.pop() {
        for (i, j) in sides(t) {
            // Whoever comes to an edge first sees to all the faces there.
            for o in edges.remove(&(i.min(j), i.max(j))).unwrap_or_default() {
                if beside.insert(o) {
                    next.push(o);
                }
            }
        }
    }
    twice.into_iter().map(|t| t.0).filter(|t| !beside.contains(t)).collect()
}

/// The shells the faces make, each a list of places in `tris`. Between one face
/// and the next around an edge there is only solid or only air, so the two run
/// opposite ways along it. That is spread from the first face of each shell to
/// the rest, across plain edges before crowded ones.
fn joined(v: &[V3], tris: &mut [(usize, Face)]) -> Vec<Vec<usize>> {
    let mut edges: Map<(u32, u32), Vec<usize>> = Map::with_capacity_and_hasher(tris.len() * 3 / 2, Default::default());
    for (k, (_, t)) in tris.iter().enumerate() {
        for (i, j) in sides(*t) {
            edges.entry((i.min(j), i.max(j))).or_default().push(k);
        }
    }
    for (&(i, j), list) in edges.iter_mut().filter(|e| e.1.len() > 2) {
        around(v, tris, (i, j), list);
    }
    let mut seen = vec![false; tris.len()];
    let mut shells = Vec::new();
    for first in 0..tris.len() {
        if seen[first] {
            continue;
        }
        // Each face waits with the edge it is reached by.
        let mut next = VecDeque::from([(first, None)]);
        let (mut shell, mut turned) = (Vec::new(), 0.0);
        while let Some((k, by)) = next.pop_front() {
            if seen[k] {
                continue;
            }
            seen[k] = true;
            shell.push(k);
            if by.is_some_and(|by| sides(tris[k].1).contains(&by)) {
                tris[k].1.swap(1, 2);
                turned += size(v, tris[k].1);
            }
            for (i, j) in sides(tris[k].1) {
                let list = &edges[&(i.min(j), i.max(j))];
                let n = list.len();
                let Some(at) = list.iter().position(|&o| o == k) else {
                    continue;
                };
                if n == 2 {
                    next.push_front((list[1 - at], Some((i, j))));
                } else if n > 2 {
                    // An odd one out means something ends here, and nothing can
                    // be said across the gap in the list.
                    let round = n % 2 == 0;
                    if at + 1 < n || round {
                        next.push_back((list[(at + 1) % n], Some((i, j))));
                    }
                    if at > 0 || round {
                        next.push_back((list[(at + n - 1) % n], Some((i, j))));
                    }
                }
            }
        }
        // Most of it knew better than the face it started from.
        if turned * 2.0 > shell.iter().map(|&k| size(v, tris[k].1)).sum::<f64>() {
            shell.iter().for_each(|&k| tris[k].1.swap(1, 2));
        }
        shells.push(shell);
    }
    shells
}

/// Put the faces that meet at an edge in order round it.
fn around(v: &[V3], tris: &[(usize, Face)], (i, j): (u32, u32), list: &mut Vec<usize>) {
    let o = v[i as usize];
    let away = |k: usize| {
        let w = tris[k].1.iter().find(|&&w| w != i && w != j).map_or(o, |&w| v[w as usize]);
        sub(w, o)
    };
    let Some(d) = unit(sub(v[j as usize], o)) else {
        return;
    };
    let Some(y) = unit(cross(d, away(list[0]))) else {
        return;
    };
    let x = cross(y, d);
    let mut by: Vec<(f64, usize)> = list
        .iter()
        .map(|&k| (dot(away(k), y).atan2(dot(away(k), x)), k))
        .collect();
    by.sort_by(|a, b| a.0.total_cmp(&b.0));
    // Start after the widest gap, so faces that lie on one another are never at
    // opposite ends.
    let n = by.len();
    let gap = |k: usize| if k + 1 < n { by[k + 1].0 - by[k].0 } else { by[0].0 + TAU - by[k].0 };
    let widest = (0..n).max_by(|&a, &b| gap(a).total_cmp(&gap(b))).unwrap_or(0);
    by.rotate_left((widest + 1) % n);
    let mut k = 0;
    while k < n {
        let mut end = k + 1;
        while end < n && (by[end].0 - by[end - 1].0).rem_euclid(TAU) < 1e-3 {
            end += 1;
        }
        if end - k > 1 {
            // These have no order of their own, but it has to come out the same
            // at all the edges they share. A solid's faces are listed together,
            // so each goes next to the neighbour it is listed nearer.
            let (before, after) = (by[(k + n - 1) % n].1, by[end % n].1);
            let far = |a: usize, b: usize| a.abs_diff(before) + b.abs_diff(after);
            let (a, b) = (by[k].1, by[k + 1].1);
            let ahead = if end - k == 2 && far(a, b) != far(b, a) {
                (far(a, b) < far(b, a)) == (a < b)
            } else {
                dot(cross(d, away(a)), [0.3817, 0.5713, 0.7264]) > 0.0
            };
            by[k..end].sort_by_key(|f| if ahead { f.1 } else { usize::MAX - f.1 });
        }
        k = end;
    }
    list.clear();
    list.extend(by.into_iter().map(|f| f.1));
}

/// The edges no other face runs back along, and how many times each is left.
fn loose<'a>(tris: impl Iterator<Item = &'a Face>) -> Map<(u32, u32), i32> {
    let mut turns = Map::default();
    for t in tris {
        for (i, j) in sides(*t) {
            *turns.entry((i.min(j), i.max(j))).or_default() += if i < j { 1 } else { -1 };
        }
    }
    turns.retain(|_, n| *n != 0);
    turns
}

/// Whether a flat shell looks inward: a face joined to the rest only by edges
/// that don't match up, or a loose sheet. Counts what lies in front of it.
fn faces_in(v: &[V3], own: &[Face], all: &[[V3; 3]]) -> bool {
    let Some(&t) = own.iter().max_by(|a, b| size(v, **a).total_cmp(&size(v, **b))) else {
        return false;
    };
    let [a, b, c] = t.map(|i| v[i as usize]);
    let (Some(n), Some(e)) = (unit(area(v, t)), unit(sub(b, a))) else {
        return false;
    };
    // Off centre, and a shade off square, so as not to graze an edge.
    let o: V3 = std::array::from_fn(|i| a[i] * 0.31 + b[i] * 0.36 + c[i] * 0.33);
    let d: V3 = std::array::from_fn(|i| n[i] + e[i] * 0.00137);
    all.iter().filter(|t| hits(o, d, **t)).count() % 2 == 1
}

/// How much edge is left with nothing on its other side. An edge split into
/// pieces on one side only still counts as met.
fn gaps<'a>(v: &[V3], tris: impl Iterator<Item = &'a Face>) -> f64 {
    let mut left: Vec<(V3, V3, i32)> = loose(tris)
        .into_iter()
        .map(|((i, j), n)| (v[i as usize], v[j as usize], n))
        .collect();
    // Pieces on one line are looked up by where the line runs. Two sets of
    // bins, half a bin apart, so that rounding can't hide a match in both.
    for shift in [0.0, 0.5] {
        type Piece = (f64, f64, i32);
        let mut lines: Map<[i64; 6], (V3, V3, Vec<Piece>)> = Map::default();
        for (a, b, n) in left.drain(..) {
            let (Some(mut d), mut n) = (unit(sub(b, a)), n) else {
                continue;
            };
            if d.iter().copied().find(|c| c.abs() > 1e-4).unwrap_or(1.0) < 0.0 {
                d = d.map(|c| -c);
                n = -n;
            }
            let along = dot(a, d);
            let base = [a[0] - d[0] * along, a[1] - d[1] * along, a[2] - d[2] * along];
            let q = |x: f64, s: f64| (x * s + shift).round() as i64;
            let key = [
                q(d[0], 500.0),
                q(d[1], 500.0),
                q(d[2], 500.0),
                q(base[0], 300.0),
                q(base[1], 300.0),
                q(base[2], 300.0),
            ];
            let (x, y) = (along, dot(b, d));
            lines
                .entry(key)
                .or_insert_with(|| (base, d, Vec::new()))
                .2
                .push((x.min(y), x.max(y), n));
        }
        for (base, d, pieces) in lines.into_values() {
            let mut stops: Vec<f64> = pieces.iter().flat_map(|p| [p.0, p.1]).collect();
            stops.sort_by(f64::total_cmp);
            for w in stops.windows(2) {
                let mid = (w[0] + w[1]) / 2.0;
                let n: i32 = pieces
                    .iter()
                    .filter(|p| p.0 < mid && p.1 > mid)
                    .map(|p| p.2)
                    .sum();
                if n != 0 && w[1] - w[0] > 1e-3 {
                    let at = |t: f64| [base[0] + d[0] * t, base[1] + d[1] * t, base[2] + d[2] * t];
                    left.push((at(w[0]), at(w[1]), n));
                }
            }
        }
    }
    left.iter()
        .map(|(a, b, n)| {
            let d = sub(*b, *a);
            dot(d, d).sqrt() * f64::from(n.abs())
        })
        .sum()
}

/// Six times the volume a shell holds, with each hole in it closed by a fan
/// about the hole's middle. Negative when it is inside out.
fn holds(v: &[V3], tris: &[Face]) -> f64 {
    let Some(o) = tris.first().map(|t| v[t[0] as usize]) else {
        return 0.0;
    };
    let det = |a: V3, b: V3, c: V3| dot(sub(a, o), cross(sub(b, o), sub(c, o)));
    let mut six = 0.0;
    for t in tris {
        let [a, b, c] = t.map(|i| v[i as usize]);
        six += det(a, b, c);
    }
    let turns = loose(tris.iter());
    // Which edges go round the same hole.
    let mut up: Map<u32, u32> = Map::default();
    fn top(up: &mut Map<u32, u32>, i: u32) -> u32 {
        let mut at = i;
        while let Some(&n) = up.get(&at).filter(|&&n| n != at) {
            at = n;
        }
        up.insert(i, at);
        at
    }
    for &(i, j) in turns.keys() {
        let (a, b) = (top(&mut up, i), top(&mut up, j));
        up.insert(a, b);
        up.entry(b).or_insert(b);
    }
    let mut middles: Map<u32, (V3, f64)> = Map::default();
    for &(i, j) in turns.keys() {
        let (a, b) = (v[i as usize], v[j as usize]);
        let d = sub(b, a);
        let l = dot(d, d).sqrt();
        let m = middles.entry(top(&mut up, i)).or_insert(([0.0; 3], 0.0));
        for k in 0..3 {
            m.0[k] += (a[k] + b[k]) / 2.0 * l;
        }
        m.1 += l;
    }
    for (&(i, j), &n) in &turns {
        let (m, l) = middles[&top(&mut up, i)];
        if l > 0.0 {
            six += f64::from(n) * det(v[j as usize], v[i as usize], m.map(|c| c / l));
        }
    }
    six
}

/// Whether the ray from `o` along `d` passes through the triangle.
fn hits(o: V3, d: V3, [a, b, c]: [V3; 3]) -> bool {
    let (e, f) = (sub(b, a), sub(c, a));
    let p = cross(d, f);
    let det = dot(e, p);
    if det.abs() < 1e-14 {
        return false;
    }
    let s = sub(o, a);
    let u = dot(s, p) / det;
    let q = cross(s, e);
    let w = dot(d, q) / det;
    u >= 0.0 && w >= 0.0 && u + w <= 1.0 && dot(f, q) / det > 1e-6
}
