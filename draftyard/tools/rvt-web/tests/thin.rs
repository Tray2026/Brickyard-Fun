//! Leaving out what no one sees, on shapes with known answers.

use rvt::saved_shapes::Primitive;
use rvt_web::mesh::{Laid, three};
use rvt_web::outward::closes;
use rvt_web::thin::{Corners, lines, refine, settle, trim};
use std::f64::consts::TAU;

type P = [f64; 3];
type T = [u32; 3];

fn turned(v: &[P], t: &[(usize, T)]) -> f64 {
    t.iter()
        .map(|(_, t)| {
            let [a, b, c] = t.map(|i| v[i as usize]);
            (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
                + a[2] * (b[0] * c[1] - b[1] * c[0]))
                / 6.0
        })
        .sum()
}

/// A post one foot wide and four high with `n` sides, its side cut into
/// `rows`, and the two ends: points, faces and which surface each face is on.
fn post(n: u32, rows: u32) -> (Vec<P>, Vec<(usize, T)>, Vec<usize>) {
    let mut v = Vec::new();
    for r in 0..=rows {
        for i in 0..n {
            let a = TAU * f64::from(i) / f64::from(n);
            v.push([0.5 * a.cos(), 0.5 * a.sin(), 4.0 * f64::from(r) / f64::from(rows)]);
        }
    }
    let (mut t, mut on) = (Vec::new(), Vec::new());
    for r in 0..rows {
        for i in 0..n {
            let (a, b) = (r * n + i, r * n + (i + 1) % n);
            t.extend([(0, [a, b, b + n]), (0, [a, b + n, a + n])]);
            on.extend([0, 0]);
        }
    }
    for i in 1..n - 1 {
        t.extend([(0, [0, i + 1, i]), (0, [rows * n, rows * n + i, rows * n + i + 1])]);
        on.extend([1, 2]);
    }
    (v, t, on)
}

/// Corners as the reader numbers them: each surface has points of its own.
fn apart(v: &[P], t: &[(usize, T)], on: &[usize]) -> Vec<T> {
    t.iter().zip(on).map(|((_, t), on)| t.map(|i| i + (on * v.len()) as u32)).collect()
}

#[test]
fn a_round_post_needs_few_faces_and_shows_only_its_rims() {
    let (mut v, mut t, on) = post(96, 40);
    let (before, whole) = (t.len(), turned(&v, &t));
    let mut shown = lines(&v, &t, &apart(&v, &t, &on), Corners::Surfaces(&[]));
    assert_eq!(shown.len(), 2 * 96);
    settle(&mut v, &mut t, &mut shown, 60);
    assert!(t.len() * 20 < before, "{} of {before} faces left", t.len());
    assert!((turned(&v, &t) / whole - 1.0).abs() < 0.02);
    assert!(closes(&v, &t));
    assert!(shown.iter().all(|&(a, b)| v[a as usize][2] == v[b as usize][2]), "no line up its side");
    let rims: usize = [0.0, 4.0].iter().filter(|z| shown.iter().any(|l| v[l.0 as usize][2] == **z)).count();
    assert_eq!(rims, 2);
}

#[test]
fn corners_and_borders_between_pieces_stay_where_they_were() {
    // A flat plate cut into many squares, half of it of another material.
    const N: u32 = 24;
    let mut v: Vec<P> = Vec::new();
    for y in 0..=N {
        for x in 0..=N {
            v.push([f64::from(x) / 4.0, f64::from(y) / 4.0, 0.0]);
        }
    }
    let mut t = Vec::new();
    for y in 0..N {
        for x in 0..N {
            let a = y * (N + 1) + x;
            let piece = usize::from(x >= N / 2);
            t.extend([(piece, [a, a + 1, a + N + 2]), (piece, [a, a + N + 2, a + N + 1])]);
        }
    }
    let size = |t: &[(usize, T)], piece: usize| -> f64 {
        t.iter()
            .filter(|t| t.0 == piece)
            .map(|(_, t)| {
                let [a, b, c] = t.map(|i| v[i as usize]);
                ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2.0
            })
            .sum()
    };
    let mut points = v.clone();
    settle(&mut points, &mut t, &mut Default::default(), 0);
    assert!(t.len() < 40, "{} faces left", t.len());
    assert!((size(&t, 0) - 18.0).abs() < 1e-9 && (size(&t, 1) - 18.0).abs() < 1e-9);
}

fn face(vertices: Vec<P>, normals: Vec<P>, triangles: Vec<T>, style: i64) -> Primitive {
    Primitive {
        source_owner_id: Some(1),
        object_index: 7,
        face_tag: 0,
        render_style_id: style,
        material_id: None,
        vertices,
        normals,
        triangles,
        hidden: false,
        filtered: false,
    }
}

#[test]
fn a_family_comes_back_thinner_with_its_lines_and_materials() {
    let (v, t, on) = post(96, 40);
    let part = |surface: usize, style: i64| {
        let own: Vec<T> = t.iter().zip(&on).filter(|(_, on)| **on == surface).map(|(t, _)| t.1).collect();
        let normals = v
            .iter()
            .map(|p| match surface {
                0 => [p[0] * 2.0, p[1] * 2.0, 0.0],
                1 => [0.0, 0.0, -1.0],
                _ => [0.0, 0.0, 1.0],
            })
            .collect();
        face(v.clone(), normals, own, style)
    };
    let mut faces = vec![part(0, 5), part(1, 5), part(2, 9)];
    refine(&mut faces);
    assert_eq!(faces.iter().map(|f| f.render_style_id).collect::<Vec<_>>(), [5, 9]);
    assert!(faces.iter().map(|f| f.triangles.len()).sum::<usize>() < 400);
    for f in &faces {
        assert_eq!(f.vertices.len(), f.normals.len());
        // No point is shared by its side and an end, so the rim is a line.
        for t in &f.triangles {
            let flat = |i: &u32| f.normals[*i as usize][2].abs() > 0.99;
            assert!(t.iter().all(flat) || !t.iter().any(flat));
        }
    }
    let mut plate = vec![face(v.clone(), vec![[0.0, 0.0, 1.0]; v.len()], t.iter().map(|t| t.1).collect(), 5)];
    let before = plate[0].triangles.clone();
    refine(&mut plate);
    assert_eq!(plate[0].triangles, before, "flat faces are left as they were read");
}

#[test]
fn halves_that_meet_smoothly_show_no_line_between_them() {
    // A post with so few sides that they meet at an angle a line would show at.
    let (v, t, on) = post(12, 20);
    let half = |right: bool, normals: &dyn Fn(P) -> P| {
        let mine = |t: &T| t.iter().map(|&i| v[i as usize][0]).sum::<f64>() > 0.0;
        let own = t.iter().zip(&on).filter(|(t, on)| **on == 0 && mine(&t.1) == right).map(|(t, _)| t.1).collect();
        face(v.clone(), v.iter().map(|&p| normals(p)).collect(), own, 5)
    };
    // How many places along its height have more than one point where the halves meet.
    let parted = |faces: &[Primitive]| {
        let all: Vec<P> = faces.iter().flat_map(|f| f.vertices.clone()).filter(|p| p[2] > 0.0 && p[2] < 4.0).collect();
        all.iter().enumerate().filter(|(i, p)| all[..*i].contains(p)).count()
    };
    let round = |p: P| [p[0] * 2.0, p[1] * 2.0, 0.0];
    let mut smooth = vec![half(true, &round), half(false, &round)];
    refine(&mut smooth);
    assert_eq!(parted(&smooth), 0, "one surface to look at");
    // The same shape where the halves say they meet at an edge.
    let mut ridge = vec![half(true, &|_| [1.0, 0.0, 0.0]), half(false, &|_| [-1.0, 0.0, 0.0])];
    refine(&mut ridge);
    assert!(ridge.iter().map(|f| f.vertices.len()).sum::<usize>() > smooth.iter().map(|f| f.vertices.len()).sum());
}

/// A folded sheet three high that goes along and across by turns, `sides` of
/// them, each two long, with roundings `r` wide in between: its surfaces.
fn folded(r: f64, sides: u32) -> Vec<Primitive> {
    const STEPS: u32 = 8;
    const ROWS: u32 = 12;
    let strip = |across: Vec<(P, P)>| {
        let n = across.len() as u32;
        let points = (0..=ROWS).flat_map(|k| across.iter().map(move |(p, _)| [p[0], p[1], f64::from(k) / 4.0]));
        let looks = (0..=ROWS).flat_map(|_| across.iter().map(|(_, n)| *n));
        let cells = (0..ROWS).flat_map(|k| (0..n - 1).map(move |i| k * n + i));
        let faces = cells.flat_map(|a| [[a, a + 1, a + n + 1], [a, a + n + 1, a + n]]).collect();
        face(points.collect(), looks.collect(), faces, 5)
    };
    let mut out = Vec::new();
    for k in 0..sides {
        let (x, y) = (f64::from(k.div_ceil(2)) * 2.0, f64::from(k / 2) * 2.0);
        // The rounding at its end turns about `mid`, out of it or into it.
        let (from, to, n, mid, out_of) = if k % 2 == 0 {
            ([x + r, y], [x + 2.0 - r, y], [0.0, -1.0, 0.0], [x + 2.0 - r, y + r], 1.0)
        } else {
            ([x, y + r], [x, y + 2.0 - r], [1.0, 0.0, 0.0], [x + r, y + 2.0 - r], -1.0)
        };
        out.push(strip(vec![([from[0], from[1], 0.0], n), ([to[0], to[1], 0.0], n)]));
        let turn = (0..=STEPS).map(|s| {
            let part = if out_of > 0.0 { s } else { STEPS - s };
            let (sin, cos) = (TAU / 4.0 * f64::from(part) / f64::from(STEPS)).sin_cos();
            ([mid[0] + out_of * r * sin, mid[1] - out_of * r * cos, 0.0], [sin, -cos, 0.0])
        });
        out.push(strip(turn.collect()));
    }
    out
}

#[test]
fn a_corner_whose_rounding_goes_shows_a_line_and_a_wide_one_stays_round() {
    // How many faces are left, how many of them slant, and whether two sides
    // that are square to each other have a point in common.
    let left = |r: f64| {
        let mut faces = folded(r, 80);
        refine(&mut faces);
        let f = &faces[0];
        let mut looks: Vec<[bool; 2]> = vec![[false; 2]; f.vertices.len()];
        let mut slant = 0;
        for t in &f.triangles {
            let [a, b, c] = t.map(|i| f.vertices[i as usize]);
            let (u, v): (P, P) = ([0, 1, 2].map(|k| b[k] - a[k]), [0, 1, 2].map(|k| c[k] - a[k]));
            let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2]];
            match (n[0].abs() < n[1].abs() * 0.1, n[1].abs() < n[0].abs() * 0.1) {
                (true, _) => t.iter().for_each(|&i| looks[i as usize][0] = true),
                (_, true) => t.iter().for_each(|&i| looks[i as usize][1] = true),
                _ => slant += 1,
            }
        }
        (f.triangles.len(), slant, looks.contains(&[true; 2]))
    };
    let (faces, slant, joined) = left(0.004);
    assert!(slant < 30 && !joined, "{slant} of {faces} faces slant, joined: {joined}");
    let (faces, slant, joined) = left(0.6);
    assert!(slant > 300 && !joined, "{slant} of {faces} faces slant, joined: {joined}");
}

#[test]
fn faces_that_are_inside_out_show_no_lines_for_that() {
    // A post with every other face the wrong way round, as some meshes are.
    let (v, t, on) = post(40, 6);
    let corners = apart(&v, &t, &on);
    let odd = |t: &T, k: usize| if k % 2 == 0 { *t } else { [t[1], t[0], t[2]] };
    let turned: Vec<(usize, T)> = t.iter().enumerate().map(|(k, t)| (0, odd(&t.1, k))).collect();
    let own: Vec<T> = corners.iter().enumerate().map(|(k, t)| odd(t, k)).collect();
    for read in [Corners::Loose, Corners::Surfaces(&[]), Corners::Refined] {
        assert_eq!(lines(&v, &turned, &own, read), lines(&v, &t, &corners, read));
    }
    // And as a mesh whose triangles have corners and a direction of their own.
    let mesh = |t: &[(usize, T)]| {
        let points: Vec<P> = t.iter().flat_map(|t| t.1).map(|i| v[i as usize]).collect();
        let looks = points
            .chunks(3)
            .flat_map(|p| {
                let (a, b): (P, P) = ([0, 1, 2].map(|k| p[1][k] - p[0][k]), [0, 1, 2].map(|k| p[2][k] - p[0][k]));
                [[0, 1, 2].map(|k| a[(k + 1) % 3] * b[(k + 2) % 3] - a[(k + 2) % 3] * b[(k + 1) % 3]); 3]
            })
            .collect();
        let faces = (0..t.len() as u32).map(|k| [k * 3, k * 3 + 1, k * 3 + 2]).collect();
        let mut all = vec![face(points, looks, faces, 5)];
        refine(&mut all);
        all[0].vertices.len() as f64 / all[0].triangles.len() as f64
    };
    // Few of the faces around a point have one of their own there.
    assert!(mesh(&t) < 1.1 && mesh(&turned) < 1.1);
}

#[test]
fn a_surface_that_is_there_twice_shows_the_lines_of_one() {
    let (v, t, on) = post(24, 4);
    let corners = apart(&v, &t, &on);
    let one = lines(&v, &t, &corners, Corners::Refined);
    assert_eq!(one.len(), 48);
    let count = corners.iter().flatten().max().map_or(0, |m| m + 1);
    // The other may have corners of its own or the same, and look the other way.
    let turn = |t: &T| [t[0], t[2], t[1]];
    for (more, back) in [(0, false), (count, false), (0, true), (count, true)] {
        let as_is = |t: &T| if back { turn(t) } else { *t };
        let twice: Vec<(usize, T)> = t.iter().copied().chain(t.iter().map(|t| (0, as_is(&t.1)))).collect();
        let own: Vec<T> = corners.iter().copied().chain(corners.iter().map(|c| as_is(c).map(|i| i + more))).collect();
        for read in [Corners::Loose, Corners::Surfaces(&[]), Corners::Refined] {
            assert_eq!(lines(&v, &twice, &own, read), one, "{more} {back}");
        }
    }
    // A fin on its side does show where it stands: from the lowest row's first
    // point to the next row's.
    let mut points = v.clone();
    points.push([2.0, 0.0, 0.0]);
    let fin = (0, [0, v.len() as u32, 24]);
    let with: Vec<(usize, T)> = t.iter().copied().chain([fin]).collect();
    let own: Vec<T> = corners.iter().copied().chain([[count, count + 1, count + 2]]).collect();
    let shown = lines(&points, &with, &own, Corners::Refined);
    assert_eq!(shown.difference(&one).collect::<Vec<_>>(), [&(0, 24)]);
}

#[test]
fn the_same_solid_read_again_is_the_same_but_for_whose_it_is() {
    let (mut one, mut two) = (folded(0.5, 6), folded(0.5, 6));
    two.iter_mut().for_each(|f| (f.source_owner_id, f.object_index) = (Some(2), 9));
    refine(&mut one);
    refine(&mut two);
    assert_eq!(one.len(), two.len());
    for (a, b) in one.iter().zip(&two) {
        assert_eq!((&a.vertices, &a.triangles, &a.normals), (&b.vertices, &b.triangles, &b.normals));
        assert_eq!((a.source_owner_id, a.object_index), (Some(1), 7));
        assert_eq!((b.source_owner_id, b.object_index), (Some(2), 9));
    }
}

#[test]
fn short_lines_that_end_nowhere_go() {
    // A plate of 80 by 80 squares.
    const N: u32 = 80;
    let at = |x: u32, y: u32| y * (N + 1) + x;
    let v: Vec<P> = (0..=N).flat_map(|y| (0..=N).map(move |x| [f64::from(x), f64::from(y), 0.0])).collect();
    let cells = (0..N).flat_map(|y| (0..N).map(move |x| at(x, y)));
    let t: Vec<(usize, T)> =
        cells.flat_map(|a| [(0, [a, a + 1, a + N + 2]), (0, [a, a + N + 2, a + N + 1])]).collect();
    // One line all across it, one that ends in the middle and one at its border.
    let mut kept: Vec<(u32, u32)> = (0..N).map(|x| (at(x, 20), at(x + 1, 20))).collect();
    kept.extend((20..40).map(|y| (at(8, y), at(8, y + 1))));
    kept.push((at(50, 0), at(50, 1)));
    kept.push((at(50, 1), at(51, 1)));
    kept.push((at(51, 0), at(51, 1)));
    // A crumb of two pieces at the first, and one by itself.
    let crumbs = [(at(25, 20), at(25, 21)), (at(25, 21), at(26, 21)), (at(30, 5), at(31, 5))];
    let mut shown = kept.iter().chain(&crumbs).copied().collect();
    trim(&v, &t, &mut shown);
    assert_eq!(shown, kept.into_iter().collect());
}

#[test]
fn a_body_is_known_again_when_it_is_moved_turned_or_mirrored() {
    let (v, ..) = post(17, 3);
    let bent: Vec<P> = v.iter().map(|p| [p[0] * 3.0 + p[2] * 0.2, p[1] + p[0] * 0.3, p[2]]).collect();
    let read = |f: &dyn Fn(P) -> P| -> Vec<[f32; 3]> { bent.iter().map(|&p| f(p).map(|c| c as f32)).collect() };
    let (sin, cos) = 0.7f64.sin_cos();
    let still = read(&|p| p);
    let moved = read(&|p| [p[0] * cos - p[1] * sin + 40.0, p[0] * sin + p[1] * cos - 3.0, p[2] + 9.0]);
    let mirrored = read(&|p| [-p[0] * cos - p[1] * sin, -p[0] * sin + p[1] * cos, p[2]]);
    let longer = read(&|p| [p[0], p[1], p[2] * 1.01]);
    let at = three(&still);
    for (other, turned) in [(&still, false), (&moved, false), (&mirrored, true)] {
        let laid = Laid::between(&still, other, at).expect("the same body");
        assert_eq!(laid.mirrored, turned);
        for (p, q) in still.iter().zip(other) {
            let r = laid.at(p.map(f64::from));
            assert!((0..3).all(|k| (r[k] - f64::from(q[k])).abs() < 1e-4));
        }
    }
    assert!(Laid::between(&still, &longer, at).is_none());
}

/// A post as an element of its own, in the crate's own JSON.
fn standing(v: &[P], t: &[T], turn: f64, tag: &str) -> serde_json::Value {
    serde_json::json!({
        "kind": "BuildingElement", "ifc_type": "IFCBUILDINGELEMENTPROXY", "name": "Post", "type_guid": tag,
        "storey_index": 0, "material_index": null, "location_feet": [30.0, 5.0, 1.0], "rotation_radians": turn,
        "extrusion": null, "host_element_index": null,
        "property_set": {"name": "RvtElementRecordGeometry", "properties": [
            {"name": "BodySource", "value": {"kind": "Text", "value": "saved_graphics_mesh"}}
        ]},
        "solid_shape": {"TriangulatedFaceSet": {
            "vertices_feet": v, "triangles": t
        }},
    })
}

fn model_of(entities: &[serde_json::Value]) -> serde_json::Value {
    serde_json::json!({
        "project_name": "Posts", "description": null, "units": [], "classifications": [],
        "building_storeys": [{"name": "Ground", "elevation_feet": 0.0}], "materials": [], "material_layer_sets": [],
        "material_profile_sets": [], "representation_maps": [], "element_layers": {}, "opening_cuts": {},
        "filler_sizes": {}, "part_materials": {}, "entities": entities,
    })
}

#[test]
fn a_curved_side_says_which_way_it_looks_and_a_flat_end_does_not() {
    let (v, t, on) = post(24, 1);
    // The side and the ends have points of their own at the rims.
    let t = apart(&v, &t, &on);
    let v = [&v[..]; 3].concat();
    let entities = [standing(&v, &t, 0.0, "1"), standing(&v, &t, 0.7, "2")];
    let model: rvt::ifc::IfcModel = serde_json::from_value(model_of(&entities)).expect("a model");
    let made = rvt_web::mesh::build(&model, &mut |_, _| {});
    assert_eq!(made.parts.len(), 20, "one piece each");
    assert_eq!(made.nrm.len() / 4, made.pos.len() / 3);
    let (mut round, mut flat) = (0, 0);
    for (n, p) in made.nrm.chunks(4).zip(made.pos.chunks(3)) {
        if n[3] == 0 {
            assert_eq!(n, [0; 4]);
            flat += 1;
            continue;
        }
        round += 1;
        let out = [f64::from(p[0]) / 0.3048 - 30.0, f64::from(p[1]) / 0.3048 - 5.0];
        for k in 0..2 {
            assert!((f64::from(n[k]) / 127.0 - out[k] * 2.0).abs() < 0.02, "{n:?} at {out:?}");
        }
        assert!(n[2] == 0 && n[3] == 127);
    }
    // Each rim's points are there twice: once for the side, once for the end.
    assert_eq!((round, flat), (2 * 48, 2 * 48));
}

#[test]
fn two_sides_that_look_apart_do_not_shade_into_each_other() {
    // They are at 70° and have the edge in common, as where most of a rounding
    // was left out; a third goes on from one of them at 10°.
    let (sin, cos) = 70f64.to_radians().sin_cos();
    let (low, up) = 80f64.to_radians().sin_cos();
    let bend = [2.0 + 2.0 * cos, 2.0 * sin];
    let across = [[0.0, 0.0], [2.0, 0.0], bend, [bend[0] + 2.0 * up, bend[1] + 2.0 * low]];
    let v: Vec<P> = [0.0, 3.0].iter().flat_map(|z| across.map(|[x, y]| [x, y, *z])).collect();
    let t: Vec<T> = (0..3).flat_map(|a| [[a, a + 1, a + 5], [a, a + 5, a + 4]]).collect();
    let model: rvt::ifc::IfcModel = serde_json::from_value(model_of(&[standing(&v, &t, 0.0, "1")])).expect("a model");
    let made = rvt_web::mesh::build(&model, &mut |_, _| {});
    let at = |p: &[f32]| (f64::from(p[0]) / 0.3048 - 30.0, f64::from(p[1]) / 0.3048 - 5.0);
    let mut seen = [0; 3];
    for (n, p) in made.nrm.chunks(4).zip(made.pos.chunks(3)) {
        let ((x, y), n) = (at(p), [0, 1].map(|k| f64::from(n[k]) / 127.0));
        // At the edge between them each looks its own way, or is flat.
        if (x - 2.0).abs() < 1e-3 && y.abs() < 1e-3 && n != [0.0; 2] {
            let first = n[0].abs() < 0.02 && n[1] < -0.98;
            let second = (n[0] - sin).abs() < 0.02 && (n[1] + cos).abs() < 0.02;
            assert!(first || second, "{n:?}");
            seen[usize::from(second)] += 1;
        }
        // The other two shade into each other.
        if (x - bend[0]).abs() < 1e-3 {
            assert!(n[0] > sin + 0.005 && n[0] < low - 0.005, "{n:?}");
            seen[2] += 1;
        }
    }
    assert!(seen[1] == 2 && seen[2] == 2, "{seen:?}");
}
