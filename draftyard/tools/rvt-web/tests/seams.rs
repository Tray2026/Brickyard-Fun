//! Closing hairline gaps between surfaces, on shapes with known answers.

use rvt_web::seams::sew;
use rvt_web::thin::{Corners, lines};
use std::collections::BTreeMap;
use std::f64::consts::TAU;

type P = [f64; 3];
type T = [u32; 3];

/// Surfaces put together: points that are in the same place are one, and each
/// surface has corners of its own.
#[derive(Default)]
struct Solid {
    points: Vec<P>,
    tris: Vec<(usize, T)>,
    corners: Vec<T>,
    ways: Vec<P>,
}

impl Solid {
    fn add(&mut self, v: &[P], ways: &[P], t: &[T]) {
        let first = self.ways.len() as u32;
        self.ways.extend(ways);
        let met: Vec<u32> = v
            .iter()
            .map(|p| {
                let same = |q: &P| (0..3).all(|k| (p[k] - q[k]).abs() < 1e-9);
                let at = self.points.iter().position(same).unwrap_or_else(|| {
                    self.points.push(*p);
                    self.points.len() - 1
                });
                at as u32
            })
            .collect();
        for t in t {
            self.tris.push((0, t.map(|i| met[i as usize])));
            self.corners.push(t.map(|i| first + i));
        }
    }

    /// A ring of the round surface that is `r(z)` wide, from `low` to `high`,
    /// with `n` points at its lower edge and `m` at its upper one.
    fn ring(&mut self, low: [f64; 2], high: [f64; 2], n: usize, m: usize, looks: &dyn Fn(f64) -> P) {
        let at = |[r, z]: [f64; 2], k: usize, n: usize| {
            let a = TAU * (k % n) as f64 / n as f64;
            ([r * a.cos(), r * a.sin(), z], looks(a))
        };
        let all: Vec<(P, P)> = (0..n).map(|k| at(low, k, n)).chain((0..m).map(|k| at(high, k, m))).collect();
        let (v, ways): (Vec<P>, Vec<P>) = all.into_iter().unzip();
        let (mut i, mut j, mut t) = (0, 0, Vec::new());
        while i < n || j < m {
            let (a, b) = ((i % n) as u32, (n + j % m) as u32);
            if j == m || (i < n && (i + 1) * m <= (j + 1) * n) {
                t.push([a, ((i + 1) % n) as u32, b]);
                i += 1;
            } else {
                t.push([a, (n + (j + 1) % m) as u32, b]);
                j += 1;
            }
        }
        self.add(&v, &ways, &t);
    }

    fn sew(&mut self) -> usize {
        sew(&self.points, &mut self.tris, &mut self.corners, &mut self.ways)
    }

    /// How many edges have one face, two, and more.
    fn edges(&self) -> [usize; 3] {
        let mut all: BTreeMap<(u32, u32), usize> = BTreeMap::new();
        for (_, [a, b, c]) in &self.tris {
            for (i, j) in [(a, b), (b, c), (c, a)] {
                *all.entry((*i.min(j), *i.max(j))).or_default() += 1;
            }
        }
        [1, 2, 3].map(|n| all.values().filter(|&&c| c == n || (n == 3 && c > 3)).count())
    }

    fn size(&self) -> f64 {
        let at = |i: u32| self.points[i as usize];
        self.tris
            .iter()
            .map(|(_, t)| {
                let [a, b, c] = t.map(at);
                (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
                    + a[2] * (b[0] * c[1] - b[1] * c[0]))
                    / 6.0
            })
            .sum()
    }
}

fn outward(a: f64) -> P {
    [a.cos(), a.sin(), 0.0]
}

/// The end of a post `n` points round, looking up or down.
fn end(solid: &mut Solid, z: f64, n: usize) {
    let v: Vec<P> = (0..n).map(|k| TAU * k as f64 / n as f64).map(|a| [a.cos(), a.sin(), z]).collect();
    let up = z > 0.0;
    let t: Vec<T> = (1..n as u32 - 1).map(|i| if up { [0, i, i + 1] } else { [0, i + 1, i] }).collect();
    solid.add(&v, &vec![[0.0, 0.0, if up { 1.0 } else { -1.0 }]; n], &t);
}

#[test]
fn rings_with_other_points_along_their_joint_become_one_surface() {
    let mut post = Solid::default();
    // In common they have every eighth of the way round.
    post.ring([1.0, 0.0], [1.0, 1.0], 24, 24, &outward);
    post.ring([1.0, 1.0], [1.0, 2.0], 32, 32, &outward);
    end(&mut post, 0.0, 24);
    end(&mut post, 2.0, 32);
    assert_eq!(post.edges()[0], 24 + 32);
    let size = post.size();
    assert_eq!(post.sew(), 8);
    assert_eq!(post.edges()[0], 0, "nothing is left open");
    assert_eq!(post.edges()[2], 0);
    assert_eq!(post.tris.len(), post.corners.len());
    assert!((post.size() / size - 1.0).abs() < 0.01);
    let shown = lines(&post.points, &post.tris, &post.corners, Corners::Surfaces(&post.ways));
    let heights: Vec<f64> = shown.iter().map(|l| post.points[l.0 as usize][2]).collect();
    assert!(heights.iter().all(|z| *z != 1.0), "no line where the rings meet");
    assert_eq!(shown.len(), 24 + 32, "but one round either end");
}

#[test]
fn rims_that_share_one_point_are_closed_all_the_way_round() {
    let mut post = Solid::default();
    post.ring([1.0, 0.0], [1.0, 1.0], 24, 25, &outward);
    end(&mut post, 0.0, 24);
    end(&mut post, 1.0, 36);
    assert_eq!(post.edges()[0], 25 + 36);
    assert_eq!(post.sew(), 1);
    assert_eq!(post.edges()[0], 0);
    let shown = lines(&post.points, &post.tris, &post.corners, Corners::Surfaces(&post.ways));
    assert!(shown.iter().all(|l| post.points[l.0 as usize][2] == post.points[l.1 as usize][2]));
}

#[test]
fn points_that_are_nearly_in_the_same_place_become_one() {
    let mut sheet = Solid::default();
    let bow = |x: f64| [x, 0.02 * x * (4.0 - x), 0.0];
    let up = [0.0, 0.0, 1.0];
    let own = |shift: f64| [bow(0.0), bow(1.0 + shift), bow(2.0 + shift), bow(3.0 + shift), bow(4.0)];
    let (low, high) = (own(0.0), own(0.03));
    let fan = |v: [P; 5], far: P| [v[0], v[1], v[2], v[3], v[4], far];
    sheet.add(&fan(low, [2.0, -3.0, 0.0]), &[up; 6], &[[5, 1, 0], [5, 2, 1], [5, 3, 2], [5, 4, 3]]);
    sheet.add(&fan(high, [2.0, 3.0, 0.0]), &[up; 6], &[[5, 0, 1], [5, 1, 2], [5, 2, 3], [5, 3, 4]]);
    assert_eq!(sheet.edges(), [12, 6, 0]);
    assert_eq!(sheet.sew(), 1);
    assert_eq!(sheet.tris.len(), 8, "no needles between them");
    assert_eq!(sheet.edges(), [4, 10, 0]);
}

#[test]
fn a_sliver_that_stands_across_its_surface_is_cut_the_other_way() {
    // Part of a round post's side: three of its points lie in the plane of the
    // rim, and were joined to a face there.
    let at = |deg: f64, z: f64| -> (P, P) {
        let n = outward(deg.to_radians());
        ([n[0], n[1], z], n)
    };
    let (v, ways): (Vec<P>, Vec<P>) =
        [at(0.0, 0.0), at(12.0, 0.0), at(30.0, 0.0), at(0.0, 1.0), at(30.0, 1.0)].into_iter().unzip();
    let mut side = Solid::default();
    side.add(&v, &ways, &[[0, 1, 2], [0, 2, 4], [0, 4, 3]]);
    side.sew();
    assert_eq!((side.tris.len(), side.edges()), (3, [5, 2, 0]));
    for (_, t) in &side.tris {
        let [a, b, c] = t.map(|i| side.points[i as usize]);
        let (u, v): (P, P) = ([0, 1, 2].map(|k| b[k] - a[k]), [0, 1, 2].map(|k| c[k] - a[k]));
        assert!((u[0] * v[1] - u[1] * v[0]).abs() < 0.2 * (u[1] * v[2] - u[2] * v[1]).abs(), "{t:?} stands up");
    }
}

#[test]
fn a_wire_with_four_sides_shows_all_four_edges() {
    let mut wire = Solid::default();
    wire.ring([0.01, 0.0], [0.01, 9.0], 4, 4, &outward);
    wire.sew();
    let shown = lines(&wire.points, &wire.tris, &wire.corners, Corners::Surfaces(&wire.ways));
    assert_eq!(shown.len(), 4);
    let mut rod = Solid::default();
    rod.ring([0.01, 0.0], [0.01, 9.0], 8, 8, &outward);
    assert!(lines(&rod.points, &rod.tris, &rod.corners, Corners::Surfaces(&rod.ways)).is_empty());
}

#[test]
fn what_is_open_stays_open() {
    let up = [0.0, 0.0, 1.0];
    // A sheet that ends in a sharp tip.
    let mut tip = Solid::default();
    let v = [[0.0, 0.0, 0.0], [2.0, 0.1, 0.0], [2.0, -0.1, 0.0], [4.0, 0.0, 0.0]];
    tip.add(&v, &[up; 4], &[[0, 2, 1], [1, 2, 3]]);
    let before = tip.tris.clone();
    assert_eq!(tip.sew(), 0);
    assert_eq!(tip.tris, before);
    // A round hole in a plate, and two sheets joined at their ends only.
    let mut plate = Solid::default();
    plate.ring([3.0, 0.0], [1.0, 0.0], 24, 24, &|_| up);
    assert_eq!((plate.sew(), plate.edges()[0]), (0, 48));
    let mut eye = Solid::default();
    let lid = |side: f64| {
        let mut v: Vec<P> = (0..=8).map(|k| f64::from(k) / 2.0).map(|x| [x, side * 0.2 * x * (4.0 - x), 0.0]).collect();
        v.push([2.0, side * 5.0, 0.0]);
        v
    };
    for side in [1.0, -1.0] {
        let t: Vec<T> = (0..8).map(|k| [k, k + 1, 9]).collect();
        eye.add(&lid(side), &[up; 10], &t);
    }
    assert_eq!((eye.sew(), eye.edges()[0]), (0, 20));
}
