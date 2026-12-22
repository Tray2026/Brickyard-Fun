//! The opening cutter and the edge finder on shapes with known answers.

use rvt_web::mesh::{Prism, Tri, Weld, feature_edges, subtract};
use rvt_web::outward::outward;

fn cube(size: [f64; 3]) -> Tri {
    let [x, y, z] = size;
    Tri {
        v: vec![
            [0.0, 0.0, 0.0], [x, 0.0, 0.0], [x, y, 0.0], [0.0, y, 0.0],
            [0.0, 0.0, z], [x, 0.0, z], [x, y, z], [0.0, y, z],
        ],
        t: vec![
            [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
            [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
        ],
    }
}

fn volume(m: &Tri) -> f64 {
    m.t.iter()
        .map(|t| {
            let [a, b, c] = t.map(|i| m.v[i as usize]);
            (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
                + a[2] * (b[0] * c[1] - b[1] * c[0]))
                / 6.0
        })
        .sum()
}

fn length(edges: &[[[f64; 3]; 2]]) -> f64 {
    edges
        .iter()
        .map(|[a, b]| ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt())
        .sum()
}

fn hole(u0: f64, u1: f64, v0: f64, v1: f64) -> Prism {
    Prism {
        o: [0.0; 3],
        a: [1.0, 0.0, 0.0],
        b: [0.0, 0.0, 1.0],
        c: [0.0, -1.0, 0.0],
        poly: vec![[u0, v0], [u1, v0], [u1, v1], [u0, v1]],
        c0: -1.0,
        c1: 1.0,
    }
}

#[test]
fn plain_box_has_twelve_edges() {
    let e = feature_edges(&cube([10.0, 0.5, 8.0]));
    assert_eq!(e.len(), 12);
    assert!((length(&e) - 4.0 * 18.5).abs() < 1e-9);
}

#[test]
fn window_leaves_a_closed_wall_and_only_its_own_outline() {
    let wall = cube([10.0, 0.5, 8.0]);
    let cut = subtract(&wall, &hole(3.0, 6.0, 3.0, 7.0));
    assert!((volume(&cut) - (10.0 * 8.0 - 12.0) * 0.5).abs() < 1e-6, "{}", volume(&cut));
    let e = feature_edges(&cut);
    // The box's edges, the window's outline on both faces and its four corners.
    let want = 4.0 * 18.5 + 2.0 * 14.0 + 4.0 * 0.5;
    assert!((length(&e) - want).abs() < 1e-3, "{} not {want}", length(&e));
}

#[test]
fn door_reaches_the_floor() {
    let cut = subtract(&cube([10.0, 0.5, 8.0]), &hole(2.0, 5.0, 0.0, 7.0));
    // Nothing is left under the door, so the solid stays closed.
    assert!((volume(&cut) - (80.0 - 21.0) * 0.5).abs() < 1e-6, "{}", volume(&cut));
    let across = cut.t.iter().any(|t| {
        let p = t.map(|i| cut.v[i as usize]);
        p.iter().all(|v| v[2].abs() < 1e-9) && p.iter().map(|v| v[0]).sum::<f64>() / 3.0 > 2.1
            && p.iter().map(|v| v[0]).sum::<f64>() / 3.0 < 4.9
    });
    assert!(!across, "a skin is left across the threshold");
}

#[test]
fn two_windows_side_by_side() {
    let a = subtract(&cube([20.0, 0.5, 8.0]), &hole(2.0, 5.0, 3.0, 7.0));
    let b = subtract(&a, &hole(8.0, 12.0, 3.0, 7.0));
    assert!((volume(&b) - (160.0 - 12.0 - 16.0) * 0.5).abs() < 1e-6);
    let want = 4.0 * 28.5 + 2.0 * (14.0 + 16.0) + 8.0 * 0.5;
    assert!((length(&feature_edges(&b)) - want).abs() < 1e-3);
}

/// Every face twice, once each way round, as the reader gives what Revit saved.
fn doubled(m: &Tri, turn: impl Fn(usize) -> bool, piece: impl Fn(usize) -> usize) -> Vec<(usize, [u32; 3])> {
    let one: Vec<[u32; 3]> = m
        .t
        .iter()
        .enumerate()
        .map(|(i, &[a, b, c])| if turn(i) { [a, c, b] } else { [a, b, c] })
        .collect();
    let two = one.iter().map(|&[a, b, c]| [a, c, b]);
    one.iter().copied().chain(two).enumerate().map(|(i, t)| (piece(i % m.t.len()), t)).collect()
}

fn settled(m: &Tri, turn: impl Fn(usize) -> bool) -> (Tri, bool) {
    let mut t = doubled(m, turn, |_| 0);
    let closed = outward(&m.v, &mut t);
    (Tri { v: m.v.clone(), t: t.into_iter().map(|t| t.1).collect() }, closed)
}

#[test]
fn doubled_faces_come_back_single_and_facing_out() {
    let wall = cube([10.0, 0.5, 8.0]);
    for turn in [|_: usize| false, |_: usize| true, |i: usize| i % 3 == 0] {
        let (m, closed) = settled(&wall, turn);
        assert_eq!(m.t.len(), 12);
        assert!(closed);
        assert!((volume(&m) - 40.0).abs() < 1e-9, "{}", volume(&m));
    }
}

#[test]
fn an_edge_split_on_one_side_still_closes() {
    // The front face is cut at the middle of its lower edge, the bottom isn't:
    // no edge down there is shared, and the front is a shell of its own.
    let mut m = cube([10.0, 0.5, 8.0]);
    m.v.push([4.0, 0.0, 0.0]);
    m.t.retain(|t| *t != [0, 1, 5]);
    m.t.extend([[0, 8, 5], [8, 1, 5]]);
    let (s, closed) = settled(&m, |i| i % 2 == 0);
    assert!(closed);
    assert_eq!(s.t.len(), 13);
    assert!((volume(&s) - 40.0).abs() < 1e-9, "{}", volume(&s));
}

#[test]
fn loose_ends_turn_the_right_way_by_what_is_in_front_of_them() {
    // The lid is quartered, the walls are not, so no edge of it matches.
    let mut m = cube([4.0, 6.0, 2.0]);
    m.t.retain(|t| t.iter().any(|&i| i < 4));
    let mid = m.v.len() as u32;
    m.v.extend([[2.0, 3.0, 2.0], [2.0, 0.0, 2.0], [4.0, 3.0, 2.0], [2.0, 6.0, 2.0], [0.0, 3.0, 2.0]]);
    let (s, e, n, w) = (mid + 1, mid + 2, mid + 3, mid + 4);
    m.t.extend([[4, s, mid], [s, 5, mid], [5, e, mid], [e, 6, mid], [6, n, mid], [n, 7, mid], [7, w, mid], [w, 4, mid]]);
    for turn in [|_: usize| false, |_: usize| true] {
        let (m, closed) = settled(&m, turn);
        assert!(closed);
        assert!((volume(&m) - 48.0).abs() < 1e-9, "{}", volume(&m));
    }
}

#[test]
fn a_sheet_is_known_not_to_close() {
    let mut m = cube([4.0, 6.0, 2.0]);
    m.t.truncate(2);
    let (m, closed) = settled(&m, |_| false);
    assert_eq!(m.t.len(), 2);
    assert!(!closed);
}

#[test]
fn solids_wound_on_purpose_are_left_alone() {
    let m = cube([1.0, 1.0, 1.0]);
    let mut t: Vec<_> = m.t.iter().map(|&t| (0, t)).collect();
    assert!(outward(&m.v, &mut t));
    assert_eq!(t.iter().map(|t| t.1).collect::<Vec<_>>(), m.t);
}

#[test]
fn solids_that_touch_stay_whole() {
    // Two cubes sharing a face, corner for corner.
    let mut m = cube([2.0, 2.0, 2.0]);
    let other = cube([2.0, 2.0, 2.0]);
    let shift = |p: [f64; 3]| [p[0] + 2.0, p[1], p[2]];
    for t in other.t {
        let t = t.map(|i| {
            let p = shift(other.v[i as usize]);
            m.v.iter().position(|q| *q == p).unwrap_or_else(|| {
                m.v.push(p);
                m.v.len() - 1
            }) as u32
        });
        m.t.push(t);
    }
    let shared: Vec<usize> = (0..m.t.len()).filter(|&k| m.t[k].iter().all(|&i| m.v[i as usize][0] == 2.0)).collect();
    assert_eq!(shared.len(), 4);
    let both = |m: &Tri| {
        for turn in [|_: usize| false, |i: usize| i % 2 == 0] {
            let (m, closed) = settled(m, turn);
            assert!(closed);
            assert!((volume(&m) - 16.0).abs() < 1e-9, "{}", volume(&m));
            assert_eq!(m.t.len(), 24, "each keeps its own side");
        }
    };
    // The shared face cut along one diagonal in one and the other in the other,
    let ends = |k: usize| m.t[shared[k]];
    let seam = |a: [u32; 3], b: [u32; 3]| a.iter().filter(|i| b.contains(i)).copied().collect::<Vec<_>>();
    assert_ne!(
        { let mut s = seam(ends(0), ends(1)); s.sort_unstable(); s },
        { let mut s = seam(ends(2), ends(3)); s.sort_unstable(); s },
    );
    both(&m);
    // and along the same.
    let (a, b) = (m.t[shared[0]], m.t[shared[1]]);
    m.t[shared[2]] = [a[0], a[2], a[1]];
    m.t[shared[3]] = [b[0], b[2], b[1]];
    both(&m);
    // Each its own piece, as glass and its frame are.
    let mut t = doubled(&m, |_| false, |i| usize::from(i >= 12));
    assert!(outward(&m.v, &mut t));
    assert_eq!(t.len(), 24);
    for piece in 0..2 {
        let own = Tri { v: m.v.clone(), t: t.iter().filter(|t| t.0 == piece).map(|t| t.1).collect() };
        assert_eq!(own.t.len(), 12);
        assert!((volume(&own) - 8.0).abs() < 1e-9, "{}", volume(&own));
    }
}

#[test]
fn a_hair_apart_is_the_same_point_wherever_it_falls() {
    for k in 0..400 {
        let c = f64::from(k) * 0.000_013_7;
        let mut w = Weld::default();
        let i = w.point([c, 2.0 - c, 5.0 + c]);
        assert_eq!(w.point([c + 8e-6, 2.0 - c - 8e-6, 5.0 + c + 8e-6]), i);
        assert_ne!(w.point([c + 0.001, 2.0 - c, 5.0 + c]), i);
    }
}

#[test]
fn layers_of_a_bent_slab_are_one_solid() {
    // Two layers of a gabled roof, divided along different diagonals.
    let mut v = Vec::new();
    for up in [0.0, 1.0, 1.5] {
        for (x, z) in [(0.0, 0.0), (5.0, 4.0), (10.0, 0.0)] {
            v.push([x, 0.0, z + up]);
            v.push([x, 8.0, z + up]);
        }
    }
    let mut t: Vec<[u32; 3]> = Vec::new();
    let mut quad = |a: u32, b: u32, c: u32, d: u32, alt: bool| {
        if alt { t.extend([[a, b, c], [a, c, d]]) } else { t.extend([[a, b, d], [b, c, d]]) }
    };
    for k in 0..2 {
        let (lo, hi) = (k * 6, k * 6 + 6);
        for s in [0, 2] {
            quad(hi + s, hi + s + 2, hi + s + 3, hi + s + 1, k == 0);
            quad(lo + s, lo + s + 1, lo + s + 3, lo + s + 2, k == 0);
            quad(lo + s, lo + s + 2, hi + s + 2, hi + s, true);
            quad(lo + s + 3, lo + s + 1, hi + s + 1, hi + s + 3, true);
        }
        quad(lo + 1, lo, hi, hi + 1, false);
        quad(lo + 4, lo + 5, hi + 5, hi + 4, false);
    }
    let m = Tri { v, t };
    assert!((volume(&m) - 120.0).abs() < 1e-9, "{}", volume(&m));
    for turn in [|_: usize| false, |_: usize| true, |i: usize| i % 5 < 2] {
        let (s, closed) = settled(&m, turn);
        assert!(closed);
        assert!((volume(&s) - 120.0).abs() < 1e-9, "{}", volume(&s));
        assert_eq!(s.t.len(), m.t.len());
    }
}

#[test]
fn boards_against_a_slab_face_out_with_it() {
    // A slab with a board on each of two sides, as deep as it is thick, so that
    // the boards' backs lie on its edges and share all their corners with it.
    let mut m = Tri::default();
    let mut add = |lo: [f64; 3], size: [f64; 3], alt: bool| {
        let c = cube(size);
        let ids: Vec<u32> = c
            .v
            .iter()
            .map(|p| {
                let p = [p[0] + lo[0], p[1] + lo[1], p[2] + lo[2]];
                m.v.iter().position(|q| *q == p).unwrap_or_else(|| {
                    m.v.push(p);
                    m.v.len() - 1
                }) as u32
            })
            .collect();
        for q in [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]] {
            let [a, b, c, d] = q.map(|i: usize| ids[i]);
            m.t.extend(if alt { [[a, b, c], [a, c, d]] } else { [[a, b, d], [b, c, d]] });
        }
    };
    add([0.0; 3], [20.0, 10.0, 0.5], true);
    add([20.0, 0.0, 0.0], [0.1, 10.0, 0.5], false);
    add([0.0, -0.1, 0.0], [20.0, 0.1, 0.5], true);
    for turn in [|_: usize| false, |_: usize| true, |i: usize| i % 4 == 1] {
        let (s, closed) = settled(&m, turn);
        assert!(closed);
        assert!((volume(&s) - 101.5).abs() < 1e-9, "{}", volume(&s));
    }
}
