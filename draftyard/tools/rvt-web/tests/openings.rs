//! The opening cutter and the edge finder on shapes with known answers.

use rvt_web::mesh::{Prism, Tri, feature_edges, subtract};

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
