//! The opening cutter and the edge finder on shapes with known answers.

use rvt::ifc::IfcModel;
use rvt_web::mesh::{Prism, Tri, Weld, feature_edges, fronts, prisms, subtract};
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

#[test]
fn a_hole_goes_right_through_or_not_at_all() {
    // A wall in two layers, 0.1 and 0.4 thick, which stand from y = 0 to 0.5.
    let layer = |from: f64, thick: f64| {
        let mut m = cube([10.0, thick, 8.0]);
        m.v.iter_mut().for_each(|v| v[1] += from);
        m
    };
    let (skin, core) = (layer(0.0, 0.1), layer(0.1, 0.4));
    let cut = |from: f64, to: f64| {
        let hole = Prism { c: [0.0, 1.0, 0.0], c0: from, c1: to, ..hole(3.0, 6.0, 3.0, 7.0) }.through(&[&skin, &core]);
        hole.map_or(40.0, |h| volume(&subtract(&skin, &h)) + volume(&subtract(&core, &h)))
    };
    // 3 by 4 through all of it, wherever it ends in there.
    for (from, to) in [(-1.0, 1.0), (-1.0, 0.3), (0.2, 1.0), (0.1, 0.4)] {
        assert!((cut(from, to) - 34.0).abs() < 1e-6, "from {from} to {to}: {}", cut(from, to));
    }
    // One made for a wall next to it leaves no notch, not even in the skin.
    for (from, to) in [(-1.0, 0.1), (-1.0, 0.04), (0.45, 1.0), (0.2, 0.3), (0.6, 1.0)] {
        assert!((cut(from, to) - 40.0).abs() < 1e-6, "from {from} to {to}: {}", cut(from, to));
    }
}

#[test]
fn a_hole_in_a_slope_comes_out_at_its_far_corner_too() {
    let mut slab = cube([20.0, 20.0, 0.5]);
    slab.v.iter_mut().for_each(|v| v[2] += v[0]);
    let hole = Prism {
        a: [1.0, 0.0, 0.0],
        b: [0.0, 1.0, 0.0],
        c: [0.0, 0.0, 1.0],
        poly: vec![[6.0, 6.0], [10.0, 6.0], [10.0, 9.0], [6.0, 9.0]],
        c0: 7.9,
        c1: 8.6,
        ..hole(0.0, 1.0, 0.0, 1.0)
    };
    let cut = subtract(&slab, &hole.through(&[&slab]).unwrap());
    assert!((volume(&cut) - (400.0 - 12.0) * 0.5).abs() < 1e-6, "{}", volume(&cut));
}

/// A wall and what stands in it. Sizes are length or width, thickness and height.
fn walled(wall: [f64; 3], turn: f64, door: [f64; 3], size: Option<[f64; 2]>) -> IfcModel {
    let part = |kind: &str, [w, d, h]: [f64; 3], at: [f64; 3]| {
        serde_json::json!({
            "kind": "BuildingElement", "ifc_type": kind, "name": "", "type_guid": null, "location_feet": at,
            "extrusion": { "width_feet": w, "depth_feet": d, "height_feet": h },
        })
    };
    let mut entities = [part("IFCWALL", wall, [10.0, 20.0, 0.0]), part("IFCDOOR", door, [11.0, 21.0, 0.0])];
    entities[0]["rotation_radians"] = turn.into();
    entities[1]["host_element_index"] = 0.into();
    let mut model = IfcModel { entities: entities.map(|e| serde_json::from_value(e).unwrap()).into(), ..IfcModel::default() };
    if let Some([width_feet, height_feet]) = size {
        model.filler_sizes.insert(1, rvt::ifc::entities::FillerSize { width_feet, height_feet, cut_loop: false });
    }
    model
}

#[test]
fn a_door_in_a_wall_at_an_angle_has_its_hole_along_the_wall() {
    // All that is known of the door is the box round it, square to the grid.
    let turn = std::f64::consts::FRAC_PI_4;
    for (size, wide) in [(Some([2.5, 7.0]), 2.5), (None, 4.2 / 2f64.sqrt())] {
        let holes = prisms(&walled([12.0, 0.5, 9.0], turn, [4.2, 4.2, 7.0], size));
        let [hole] = &holes[&0][..] else { panic!("{holes:?}") };
        // The same as cutting a straight wall that wide.
        let mut wall = cube([12.0, 0.5, 9.0]);
        for v in &mut wall.v {
            let (x, y) = (v[0] - 6.0, v[1] - 0.25);
            *v = [10.0 + x * turn.cos() - y * turn.sin(), 20.0 + x * turn.sin() + y * turn.cos(), v[2]];
        }
        let cut = subtract(&wall, &hole.through(&[&wall]).unwrap());
        assert!((volume(&cut) - (108.0 - wide * 7.0) * 0.5).abs() < 1e-6, "{}", volume(&cut));
    }
}

#[test]
fn no_hole_is_guessed_in_a_box_round_a_wall_at_an_angle() {
    let holes = |wall, door| prisms(&walled(wall, 0.0, door, None)).len();
    assert_eq!(holes([17.6, 16.5, 10.0], [5.8, 5.7, 7.0]), 0);
    // A thick wall is a wall, and so is one the door is known better for.
    assert_eq!(holes([30.0, 2.5, 10.0], [3.3, 3.3, 7.0]), 1);
    assert_eq!(holes([17.6, 16.5, 10.0], [3.0, 0.5, 7.0]), 1);
}

/// Parts of a building: kind, length, thickness and height, place, and turn.
type Part = (&'static str, [f64; 3], [f64; 3], f64);

/// These parts, and which of them stand in which.
fn building(parts: &[Part], hosts: &[(usize, usize)]) -> IfcModel {
    let mut entities: Vec<_> = parts
        .iter()
        .map(|(kind, [w, d, h], at, turn)| {
            serde_json::json!({
                "kind": "BuildingElement", "ifc_type": kind, "name": "", "type_guid": null, "location_feet": at,
                "rotation_radians": turn, "extrusion": { "width_feet": w, "depth_feet": d, "height_feet": h },
            })
        })
        .collect();
    for &(what, host) in hosts {
        entities[what]["host_element_index"] = host.into();
    }
    IfcModel { entities: entities.into_iter().map(|e| serde_json::from_value(e).unwrap()).collect(), ..IfcModel::default() }
}

/// A part as a solid where it stands.
fn stood(&(_, size, at, turn): &Part) -> Tri {
    let mut m = cube(size);
    for v in &mut m.v {
        let (x, y) = (v[0] - size[0] / 2.0, v[1] - size[1] / 2.0);
        *v = [at[0] + x * turn.cos() - y * turn.sin(), at[1] + x * turn.sin() + y * turn.cos(), at[2] + v[2]];
    }
    m
}

/// What is left of a part with these holes in it.
fn left(part: &Part, holes: &[Prism]) -> f64 {
    let whole = stood(part);
    volume(&holes.iter().filter_map(|h| h.through(&[&whole])).fold(whole.clone(), |m, h| subtract(&m, &h)))
}

#[test]
fn a_wall_is_cut_through_whichever_of_its_sides_comes_first() {
    for wall in [[12.0, 0.5, 9.0], [0.5, 12.0, 9.0]] {
        let along = |d: f64| if wall[0] > wall[1] { [10.0 + d, 20.0, 0.0] } else { [10.0, 20.0 + d, 0.0] };
        let door = if wall[0] > wall[1] { [3.0, 0.4, 7.0] } else { [0.4, 3.0, 7.0] };
        let parts = [("IFCWALL", wall, along(0.0), 0.0), ("IFCDOOR", door, along(2.0), 0.0)];
        let rest = left(&parts[0], &prisms(&building(&parts, &[(1, 0)]))[&0]);
        assert!((rest - (108.0 - 21.0) * 0.5).abs() < 1e-6, "{rest}");
    }
}

#[test]
fn a_door_goes_through_the_wall_next_to_its_own_if_that_says_so() {
    let parts = [
        ("IFCWALL", [12.0, 0.5, 9.0], [0.0, 0.0, 0.0], 0.0),
        ("IFCWALL", [12.0, 0.3, 9.0], [1.0, 0.9, 0.0], 0.0),
        ("IFCWALL", [0.5, 8.0, 9.0], [3.6, 4.25, 0.0], 0.0),
        ("IFCDOOR", [3.0, 0.5, 7.0], [2.0, 0.0, 0.0], 0.0),
    ];
    let mut model = building(&parts, &[(3, 0)]);
    assert_eq!(prisms(&model).keys().copied().collect::<Vec<_>>(), [0]);
    model.wall_cutters = vec![(1, 3), (2, 3)];
    let holes = prisms(&model);
    // The one that runs across its own wall only touches the door's side.
    assert_eq!(holes.keys().copied().collect::<Vec<_>>(), [0, 1]);
    for (k, thick) in [(0, 0.5), (1, 0.3)] {
        let rest = left(&parts[k], &holes[&k]);
        assert!((rest - (108.0 - 21.0) * thick).abs() < 1e-6, "{k}: {rest}");
    }
}

/// A wall with a glass front of two panes and a post set into it, 6 ft wide and
/// 7 high, from `at` along the wall on. The front itself has no shape.
fn glazed(turn: f64, at: f64) -> ([Part; 5], IfcModel) {
    let along = |d: f64, z: f64| [50.0 + d * turn.cos(), 60.0 + d * turn.sin(), z];
    let parts = [
        ("IFCWALL", [20.0, 0.5, 10.0], along(10.0, 1.0), turn),
        ("IFCCURTAINWALL", [6.0, 0.2, 7.0], along(at, 2.0), turn),
        ("IFCPLATE", [2.9, 0.1, 7.0], along(at + 1.45, 2.0), turn),
        ("IFCMEMBER", [0.2, 0.4, 7.0], along(at + 3.0, 2.0), turn),
        ("IFCPLATE", [2.9, 0.1, 7.0], along(at + 4.55, 2.0), turn),
    ];
    let mut model = building(&parts, &[]);
    model.entities.push(serde_json::from_value(serde_json::json!({ "kind": "Aggregate", "whole": 1, "parts": [2, 3, 4] })).unwrap());
    (parts, model)
}

#[test]
fn a_glass_front_opens_the_wall_it_is_set_into() {
    for turn in [0.0, 0.6, std::f64::consts::FRAC_PI_2] {
        let (parts, mut model) = glazed(turn, 5.0);
        let points = |k: usize| if k > 1 { stood(&parts[k]).v } else { Vec::new() };
        assert!(fronts(&model, &points).is_empty(), "only if the wall says so");
        model.wall_cutters = vec![(0, 1)];
        assert!(prisms(&model).is_empty());
        let holes = fronts(&model, &points);
        let [hole] = &holes[&0][..] else { panic!("{holes:?}") };
        let whole = stood(&parts[0]);
        let rest = left(&parts[0], &[hole.set_into(&whole).unwrap()]);
        assert!((rest - (200.0 - 42.0) * 0.5).abs() < 1e-6, "{rest}");
        // A wall whose own shape has the hole is left as it is.
        let open = subtract(&whole, &hole.set_into(&whole).unwrap().through(&[&whole]).unwrap());
        assert!(hole.set_into(&open).is_none());
        assert!(hole.set_into(&stood(&("IFCWALL", [3.0, 0.5, 10.0], [0.0; 3], 0.0))).is_none());
    }
}

#[test]
fn a_glass_front_that_ends_with_the_wall_leaves_no_sliver() {
    // A quarter of an inch from the wall's end.
    let (parts, mut model) = glazed(0.0, 13.98);
    model.wall_cutters = vec![(0, 1)];
    let holes = fronts(&model, &|k| if k > 1 { stood(&parts[k]).v } else { Vec::new() });
    let whole = stood(&parts[0]);
    let hole = holes[&0][0].set_into(&whole).unwrap().through(&[&whole]).unwrap();
    let cut = subtract(&whole, &hole);
    assert!((volume(&cut) - (200.0 - 6.02 * 7.0) * 0.5).abs() < 1e-6, "{}", volume(&cut));
    let near = |x: f64| cut.v.iter().filter(|v| (v[0] - x).abs() < 0.05 && v[2] > 2.5 && v[2] < 8.5).count();
    assert_eq!((near(70.0), near(69.98)), (0, 0));
}

#[test]
fn a_glass_front_has_one_hole_where_the_file_gives_it() {
    let (parts, mut model) = glazed(0.0, 5.0);
    model.wall_cutters = vec![(0, 1)];
    model.entities.push(
        serde_json::from_value(serde_json::json!({
            "kind": "WallCutOpening", "host": 0, "number": 1, "tag": "1", "name": "", "cutter_global_id": null, "reference_from": 1,
            "outline_feet": [[-5.0, 1.0], [1.0, 1.0], [1.0, 8.0], [-5.0, 8.0]], "axis_turn_radians": 0.0,
            "plane_offset_feet": 0.0, "thickness_feet": 1.5, "recess": false, "quantities": true,
        }))
        .unwrap(),
    );
    assert!(fronts(&model, &|k| stood(&parts[k]).v).is_empty());
    let rest = left(&parts[0], &prisms(&model)[&0]);
    assert!((rest - (200.0 - 42.0) * 0.5).abs() < 1e-6, "{rest}");
}

/// A wall as Revit drew it, one face in another material than the rest, with a door in it.
fn drawn(source: &str) -> IfcModel {
    let mut model = building(&[("IFCWALL", [10.0, 0.5, 8.0], [0.0; 3], 0.0), ("IFCDOOR", [3.0, 0.5, 7.0], [5.0, 0.25, 0.0], 0.0)], &[(1, 0)]);
    let Tri { v, t } = cube([10.0, 0.5, 8.0]);
    let text = |name: &str, value: &str| serde_json::json!({ "name": name, "value": { "kind": "Text", "value": value } });
    model.entities[0] = serde_json::from_value(serde_json::json!({
        "kind": "BuildingElement", "ifc_type": "IFCWALL", "name": "", "type_guid": "7", "location_feet": [0.0, 0.0, 0.0], "rotation_radians": 0.0,
        "property_set": { "name": "RvtElementRecordGeometry", "properties": [text("BodySource", source)] },
        "solid_shape": { "TriangulatedFaceSet": { "vertices_feet": v, "triangles": t } },
    }))
    .unwrap();
    let colour = |name: &str| serde_json::json!({ "name": name, "color_packed": 8421504, "transparency": 0.0 });
    model.materials = ["brick", "paint"].iter().map(|n| serde_json::from_value(colour(n)).unwrap()).collect();
    let run = |n: usize, m: usize| serde_json::json!({ "triangles": n, "material_index": m });
    model.part_materials.insert(0, [run(2, 0), run(10, 1)].into_iter().map(|r| serde_json::from_value(r).unwrap()).collect());
    model
}

#[test]
fn a_wall_as_revit_drew_it_is_one_solid_and_is_not_cut_again() {
    for (source, holds) in [("saved_graphics_mesh", 40.0), ("element_record_box", 40.0 - 21.0 * 0.5)] {
        let m = rvt_web::mesh::build(&drawn(source), &mut |_, _| {});
        let parts: Vec<&[u32]> = m.parts.chunks(10).filter(|p| p[0] == 0).collect();
        assert_eq!(parts.len(), 2, "a part for each material");
        assert!(parts.iter().all(|p| p[9] == 0), "together they close");
        let mut whole = Tri { v: Vec::new(), t: Vec::new() };
        for p in parts {
            let (v0, vn, i0, n) = (p[1] as usize, p[2] as usize, p[3] as usize, p[4] as usize);
            let from = whole.v.len() as u32;
            whole.v.extend(m.pos[v0 * 3..(v0 + vn) * 3].chunks(3).map(|c| [0, 1, 2].map(|k| f64::from(c[k]) / 0.3048)));
            whole.t.extend(m.idx[i0..i0 + n].chunks(3).map(|t| [0, 1, 2].map(|k| t[k] + from)));
        }
        assert!((volume(&whole) - holds).abs() < 1e-3, "{source}: {}", volume(&whole));
    }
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
fn a_solid_that_is_there_twice_comes_back_once() {
    // A seat that is stored twice in the same place, and a leg that is not. The
    // leg stands under the seat, or a face of it is part of the seat's own.
    let seat = cube([4.0, 4.0, 1.0]);
    for beside in [false, true] {
        let mut m = seat.clone();
        m.t.extend(&seat.t);
        let leg = cube([4.0, 4.0, 3.0]);
        let first = m.v.len() as u32;
        if beside {
            // Its top is the seat's underside.
            m.v.extend(leg.v.iter().take(4).map(|p| [p[0], p[1], -3.0]));
            m.t.extend(leg.t.iter().map(|t| t.map(|i| if i < 4 { first + i } else { i - 4 })));
        } else {
            m.v.extend(leg.v.iter().map(|p| [p[0] / 8.0 + 1.0, p[1] / 8.0 + 1.0, p[2] - 5.0]));
            m.t.extend(leg.t.iter().map(|t| t.map(|i| first + i)));
        }
        let (s, closed) = settled(&m, |i| i % 2 == 0);
        assert!(closed);
        // With other faces beside it, it could as well be two solids.
        if !beside {
            assert_eq!(s.t.len(), 24);
            assert!((volume(&s) - (16.0 + 0.75)).abs() < 1e-9, "{}", volume(&s));
        }
        assert!(s.t.len() <= 36);
    }
    // One in two materials keeps the first.
    let mut m = seat.clone();
    m.t.extend(&seat.t);
    let mut t = doubled(&m, |_| false, |i| usize::from(i >= 12));
    assert!(outward(&m.v, &mut t));
    assert_eq!((t.len(), t.iter().filter(|t| t.0 == 0).count()), (12, 12));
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
