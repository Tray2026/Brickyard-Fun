//! Leaving out what no one sees, on shapes with known answers.

use rvt::saved_shapes::Primitive;
use rvt_web::mesh::{Laid, three};
use rvt_web::outward::closes;
use rvt_web::thin::{lines, refine, settle};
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
    let mut shown = lines(&v, &t, &apart(&v, &t, &on), true);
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
fn standing(v: &[P], t: &[(usize, T)], turn: f64, tag: &str) -> serde_json::Value {
    serde_json::json!({
        "kind": "BuildingElement", "ifc_type": "IFCBUILDINGELEMENTPROXY", "name": "Post", "type_guid": tag,
        "storey_index": 0, "material_index": null, "location_feet": [30.0, 5.0, 1.0], "rotation_radians": turn,
        "extrusion": null, "host_element_index": null,
        "property_set": {"name": "RvtElementRecordGeometry", "properties": [
            {"name": "BodySource", "value": {"kind": "Text", "value": "saved_graphics_mesh"}}
        ]},
        "solid_shape": {"TriangulatedFaceSet": {
            "vertices_feet": v, "triangles": t.iter().map(|t| t.1).collect::<Vec<_>>()
        }},
    })
}

#[test]
fn a_curved_side_says_which_way_it_looks_and_a_flat_end_does_not() {
    let (v, t, _) = post(24, 1);
    let model: rvt::ifc::IfcModel = serde_json::from_value(serde_json::json!({
        "project_name": "Posts", "description": null, "units": [], "classifications": [],
        "building_storeys": [{"name": "Ground", "elevation_feet": 0.0}], "materials": [], "material_layer_sets": [],
        "material_profile_sets": [], "representation_maps": [], "element_layers": {}, "opening_cuts": {},
        "filler_sizes": {}, "part_materials": {},
        "entities": [standing(&v, &t, 0.0, "1"), standing(&v, &t, 0.7, "2")],
    }))
    .expect("a model");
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
