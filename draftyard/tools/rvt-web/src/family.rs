//! A family file (`.rfa`): one door, window or piece of furniture rather than a
//! building. Revit keeps its solids as they stand at the size of one of its
//! types, and for every type what its sizes are and which solids it shows.

use crate::mesh::{self, FT, Meshes, PART, V3};
use rvt::RevitFile;
use rvt::research::graph_value::Fv;
use rvt::research::native_parameters::{GraphObject, ObjectGraph, decode_graph};
use rvt::research::native_saved_mesh::{GraphicsMeshes, graphics_pre2023, graphics_with_resolver};
use rvt::research::{native_form_geometry as forms, native_saved_mesh::Primitive};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// The parameters Revit ties a solid's being there and its material to.
const VISIBLE: i64 = -1_006_205;
const MATERIAL: i64 = -1_002_107;
/// Whether a solid is there in a plan, or where a plan cuts it, and whether it
/// is there when things are drawn finely. What is only there otherwise is a
/// rough stand-in for the rest.
const IN_PLAN: i64 = 0x04 | 0x08;
const FINE: i64 = 0x8000;

/// The number at the bottom of a value that holds one thing in another.
fn number(v: Option<&Fv>) -> Option<i64> {
    let mut v = v?;
    loop {
        if let Some(n) = v.as_i64() {
            return Some(n);
        }
        let o = v.as_object()?;
        let mut all = o.iter();
        let first = all.next()?;
        if all.next().is_some() {
            return None;
        }
        v = first.1;
    }
}

fn point(v: Option<&Fv>) -> Option<V3> {
    let a = v?.as_array()?;
    Some([a.first()?.as_f64()?, a.get(1)?.as_f64()?, a.get(2)?.as_f64()?])
}

fn along(o: V3, a: V3, t: f64, b: V3, u: f64) -> V3 {
    std::array::from_fn(|k| o[k] + a[k] * t + b[k] * u)
}

/// Solids made in the family, and other families put in it. What else it draws
/// is the wall it was made in, or signs.
fn solid(class: &str) -> bool {
    const ALL: [&str; 9] = ["Extrusion", "Revolution", "Sweep", "Swept", "Blend", "FreeForm", "Import", "DirectShape", "FormElem"];
    matches!(class, "FamilyInstance" | "FamilyGeomCombination" | "Text3dElem") || ALL.iter().any(|c| class.starts_with(c))
}

fn kept(class: &str) -> bool {
    solid(class) || class == "SWall" || matches!(class, "Family" | "ParamElemFamily" | "CurveElem" | "MaterialElem" | "GStyleElem" | "CategoryElem")
}

/// A line or an arc as a run of points.
fn run(o: &GraphObject) -> Option<(Vec<V3>, bool)> {
    let f = |k: &str| o.fields.get(k);
    let ends = f("m_endParams")?.as_array()?;
    let (a, b) = (ends.first()?.as_f64()?, ends.get(1)?.as_f64()?);
    if !(a.is_finite() && b.is_finite()) || (b - a).abs() < 1e-6 || (b - a).abs() > 1e4 {
        return None;
    }
    match o.class_name.as_str() {
        "GLine" => {
            let (at, dir) = (point(f("m_origin"))?, point(f("m_dirVec"))?);
            Some((vec![along(at, dir, a, dir, 0.0), along(at, dir, b, dir, 0.0)], false))
        }
        "GArc" => {
            let (c, x, y, r) = (point(f("m_center"))?, point(f("m_xVec"))?, point(f("m_yVec"))?, f("m_radius")?.as_f64()?);
            let n = ((b - a).abs() / 0.13).ceil().clamp(4.0, 64.0) as usize;
            let at = |i: usize| (a + (b - a) * i as f64 / n as f64).sin_cos();
            Some(((0..=n).map(|i| { let (s, k) = at(i); along(c, x, r * k, y, r * s) }).collect(), true))
        }
        _ => None,
    }
}

/// What a type says: the length, whole number or element each parameter is set
/// to, by the parameter's number.
fn says(params: Option<&Fv>) -> BTreeMap<String, Value> {
    let mut out = BTreeMap::new();
    for p in params.and_then(Fv::as_array).unwrap_or_default() {
        let Some(id) = number(p.get("m_paramId")) else { continue };
        let (v, i, e) = (
            p.get("m_value").and_then(Fv::as_f64).unwrap_or(0.0),
            number(p.get("m_int")).unwrap_or(0),
            number(p.get("m_elemId")).unwrap_or(-1),
        );
        out.insert(id.to_string(), json!([v, i, e]));
    }
    out
}

/// What ties a solid's parameter to one of the family's.
fn tied(g: &ObjectGraph, to: i64) -> Option<i64> {
    g.objects
        .iter()
        .filter(|o| o.class_name == "FamilyParametrizedElemParamsCell")
        .filter_map(|o| o.fields.get("m_paramDrivenData")?.as_array())
        .flatten()
        .find(|e| number(e.get("m_elemPropId")) == Some(to))
        .and_then(|e| number(e.get("m_famParamId")))
}

fn shown(g: &ObjectGraph) -> bool {
    g.objects
        .iter()
        .filter(|o| o.class_name == "ParamValueSetInt")
        .filter_map(|o| o.fields.get("m_paramSet")?.as_array())
        .flatten()
        .find(|e| number(e.get("m_paramId")) == Some(VISIBLE))
        .and_then(|e| number(e.get("m_value")))
        != Some(0)
}

/// The hole in the wall the family was made in, and between which faces.
fn hole(wall: &GraphicsMeshes) -> Option<Value> {
    let all: Vec<V3> = wall.primitives.iter().flat_map(|p| p.vertices.iter().copied()).collect();
    let (mut lo, mut hi) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for p in &all {
        for k in 0..3 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    let inside = |p: &&V3| p[0] > lo[0] + 0.01 && p[0] < hi[0] - 0.01;
    let ends = |k: usize| all.iter().filter(inside).fold([f64::INFINITY, f64::NEG_INFINITY], |[a, b], p| [a.min(p[k]), b.max(p[k])]);
    let (x, z) = (ends(0), ends(2));
    (x[1] - x[0] > 0.05 && z[1] - z[0] > 0.05).then(|| json!({ "x": x.map(m), "z": z.map(m), "y": [m(lo[1]), m(hi[1])] }))
}

fn m(feet: f64) -> f64 {
    (feet * FT * 1e6).round() / 1e6
}

/// What is in the family, for the page, and its shape. Lengths in the first are
/// metres but for those of the types, which are as the file has them.
pub fn read(file: &mut RevitFile) -> Result<(Value, Meshes), String> {
    let doc = forms::open(file).map_err(|e| format!("{e:#}"))?;
    let mut own: BTreeMap<u64, (String, ObjectGraph)> = BTreeMap::new();
    let mut drawn: BTreeMap<u64, ObjectGraph> = BTreeMap::new();
    let mut unread = 0;
    forms::walk(file, &doc, &[102, 103], |e| {
        let class = e.class.unwrap_or("");
        if e.channel == 102 && !kept(class) {
            return Ok(());
        }
        match decode_graph(e.body, &doc.registry) {
            Ok(g) if e.channel == 102 => {
                own.insert(e.id, (class.to_string(), g));
            }
            Ok(g) if g.objects.len() > 1 => {
                drawn.insert(e.id, g);
            }
            Ok(_) => {}
            Err(_) => unread += usize::from(e.channel == 103 || solid(class)),
        }
        Ok(())
    })
    .map_err(|e| format!("{e:#}"))?;
    file.release_inflated_partitions();
    let field = |g: &ObjectGraph, k: &str| g.objects.first().and_then(|o| number(o.fields.get(k)));

    // Families in it have their own records here too. Its own has no name and is
    // in none of the others.
    let root = own
        .iter()
        .find(|(_, (c, g))| {
            c == "Family" && field(g, "m_famId").unwrap_or(-1) < 0 && g.objects[0].fields.get("m_name").and_then(Fv::as_str).is_none_or(str::is_empty)
        })
        .map(|(id, _)| *id)
        .ok_or("the family's own record was not found")?;
    let mine = |g: &ObjectGraph| field(g, "m_famId") == i64::try_from(root).ok();
    let part = |class: &str| own[&root].1.objects.iter().find(|o| o.class_name == class);
    let now = says(part("FamilyParams").and_then(|o| o.fields.get("m_params")));
    let table = part("FamilyTypeTable");
    let types: Vec<Value> = table
        .and_then(|o| o.fields.get("m_pairs")?.as_array())
        .unwrap_or_default()
        .iter()
        .map(|t| json!({ "name": t.get("name").and_then(Fv::as_str).unwrap_or(""), "says": says(t.get("params").and_then(|p| p.get("m_params"))) }))
        .collect();
    let names: BTreeMap<String, String> = own
        .iter()
        .filter(|(_, (c, g))| c == "ParamElemFamily" && mine(g))
        .filter_map(|(id, (_, g))| Some((id.to_string(), g.objects.iter().find_map(|o| o.fields.get("m_caption")?.as_str())?.to_string())))
        .collect();

    // What each kind of thing in it is called, for the lines Revit doesn't draw.
    let mut called: BTreeMap<i64, String> = BTreeMap::new();
    for (id, (c, g)) in &own {
        if c == "CategoryElem" {
            if let Some(o) = g.objects.iter().find(|o| o.class_name == "Category") {
                let name = o.fields.get("m_name").and_then(Fv::as_str).unwrap_or("").to_string();
                for s in g.objects[0].fields.get("m_gstyleIds").and_then(Fv::as_array).unwrap_or_default() {
                    called.extend(number(Some(s)).map(|s| (s, name.clone())));
                }
                called.insert(*id as i64, name);
            }
        }
    }
    let kind = |style: i64| -> i64 {
        u64::try_from(style).ok().and_then(|s| own.get(&s)).and_then(|(_, g)| field(g, "m_categoryId")).unwrap_or(style)
    };

    let look = |id: u64| drawn.get(&id);
    let old = doc.release < 2023;
    fn shape<'a>(g: &'a ObjectGraph, look: &dyn Fn(u64) -> Option<&'a ObjectGraph>, old: bool) -> GraphicsMeshes {
        if old { graphics_pre2023(g, look, 3, false, false) } else { graphics_with_resolver(g, look) }
    }
    let mut out = Meshes::default();
    let mut materials: BTreeMap<i64, usize> = BTreeMap::new();
    let mut listed: Vec<Value> = Vec::new();
    let mut solids: Vec<Value> = Vec::new();
    let mut gap = Value::Null;
    let mut holed = 0;
    // The solids another is made of are there in that already.
    let used: BTreeSet<i64> = own
        .values()
        .filter(|(c, g)| c == "FamilyGeomCombination" && mine(g))
        .flat_map(|(_, g)| &g.objects)
        .filter(|o| o.class_name == "ElementIdIndexPairSet")
        .filter_map(|o| o.fields.get("m_data")?.as_array())
        .flatten()
        .filter_map(|e| number(e.get("m_elementId")))
        .collect();
    for (id, (class, g)) in own.iter().filter(|(_, (_, g))| mine(g)) {
        let Some(d) = drawn.get(id) else { continue };
        if class == "SWall" {
            if gap.is_null() {
                gap = hole(&shape(d, &look, old)).unwrap_or(Value::Null);
            }
            continue;
        }
        let seen = field(g, "m_famElemVisibility").unwrap_or(-1);
        let when = tied(g, VISIBLE).filter(|&p| p != -1);
        let there = when.map_or_else(|| shown(g), |p| now.get(&p.to_string()).is_none_or(|v| v[1] != json!(0)));
        if when.is_none() && !there {
            continue;
        }
        if class == "CurveElem" {
            // What is drawn on the plan for it, such as the way a door swings.
            if field(g, "m_unplacedOwnerId").unwrap_or(-1) >= 0 {
                continue; // the outline of a trim, kept wherever it was drawn
            }
            let style = field(g, "m_categoryId").unwrap_or(-1);
            let name = called.get(&style).or_else(|| called.get(&kind(style))).map_or("", String::as_str);
            if seen < 0 || seen & FINE == 0 || name.contains("nvisible") || kind(style) == -2_000_064 {
                continue;
            }
            for (points, bent) in d.objects.iter().filter_map(run) {
                if points.iter().any(|p| (p[2] - points[0][2]).abs() > 1e-4) {
                    continue; // on an elevation
                }
                let at = out.edges.len() / 3;
                for w in points.windows(2) {
                    out.edges.extend(w.iter().flatten().map(|c| (c * FT) as f32));
                }
                let row = [solids.len(), out.pos.len() / 3, 0, out.idx.len(), 0, 0, at, (points.len() - 1) * 2, u32::MAX as usize, 0];
                out.parts.extend(row.map(|n| n as u32));
                solids.push(json!({ "line": true, "bent": bent, "when": when, "shown": there }));
            }
            continue;
        }
        if !solid(class) || g.objects[0].fields.get("m_cutting").and_then(Fv::as_bool) == Some(true) || (seen >= 0 && seen & FINE == 0) || used.contains(&(*id as i64)) {
            continue;
        }
        let made = shape(d, &look, old);
        if made.primitives.is_empty() {
            continue;
        }
        // Whatever of it is one material makes one part.
        let mut styles: Vec<i64> = Vec::new();
        let mut points: Vec<[f32; 3]> = Vec::new();
        let mut faces: Vec<(usize, [u32; 3])> = Vec::new();
        for Primitive { render_style_id, vertices, triangles, .. } in &made.primitives {
            let piece = styles.iter().position(|s| s == render_style_id).unwrap_or_else(|| {
                styles.push(*render_style_id);
                styles.len() - 1
            });
            let base = points.len() as u32;
            points.extend(vertices.iter().map(|p| p.map(|c| c as f32)));
            faces.extend(triangles.iter().filter(|t| t.iter().all(|&i| (i as usize) < vertices.len())).map(|t| (piece, t.map(|i| base + i))));
        }
        let (bodies, closed) = mesh::shaped(styles.len(), &points, &faces, true, true, &|p| p);
        // A face without an edge is no loss in a solid that is closed without it.
        holed += usize::from(!closed && made.refused_faces + made.unbounded_faces > 0);
        let kinds = field(g, "m_categoryId").unwrap_or(-1);
        for (body, style) in bodies.iter().zip(&styles) {
            if body.tri.t.is_empty() {
                continue;
            }
            let material = u64::try_from(*style).ok().and_then(|s| own.get(&s)).filter(|(c, _)| c == "MaterialElem").map(|(_, g)| {
                *materials.entry(*style).or_insert_with(|| {
                    let of = g.objects.iter().find(|o| o.class_name == "Material");
                    let get = |k: &str| of.and_then(|o| o.fields.get(k));
                    listed.push(json!({
                        "id": style,
                        "name": get("m_name").and_then(Fv::as_str).unwrap_or(""),
                        "class": get("m_sMaterialClass").and_then(Fv::as_str).unwrap_or(""),
                        "color": number(get("m_color")).unwrap_or(0xb4b4b4),
                        "clear": get("m_transparency").and_then(Fv::as_f64).unwrap_or(0.0),
                    }));
                    listed.len() - 1
                })
            });
            out.add(body, solids.len(), 0, material.map_or(u32::MAX, |m| m as u32), closed);
        }
        solids.push(json!({
            "class": class, "kind": kinds, "style": called.get(&kinds), "when": when, "shown": there,
            "plan": seen < 0 || seen & IN_PLAN != 0, "made": if class == "FamilyInstance" { None } else { tied(g, MATERIAL) },
        }));
    }
    // A type may have it made of something that the one drawn isn't.
    let more: BTreeSet<i64> = types
        .iter()
        .flat_map(|t| solids.iter().filter_map(|s| s["made"].as_i64()).map(|p| t["says"][p.to_string()][2].as_i64().unwrap_or(-1)))
        .filter(|id| *id >= 0 && !materials.contains_key(id))
        .collect();
    for id in more {
        if let Some((_, g)) = own.get(&(id as u64)).filter(|(c, _)| c == "MaterialElem") {
            if let Some(o) = g.objects.iter().find(|o| o.class_name == "Material") {
                let get = |k: &str| o.fields.get(k);
                listed.push(json!({
                    "id": id, "name": get("m_name").and_then(Fv::as_str).unwrap_or(""), "class": get("m_sMaterialClass").and_then(Fv::as_str).unwrap_or(""),
                    "color": number(get("m_color")).unwrap_or(0xb4b4b4), "clear": get("m_transparency").and_then(Fv::as_f64).unwrap_or(0.0),
                }));
            }
        }
    }
    debug_assert_eq!(out.parts.len() % PART, 0);
    let flag = |k: &str| own[&root].1.objects[0].fields.get(k).and_then(Fv::as_bool).unwrap_or(false);
    let said = json!({
        "release": doc.release, "solids": solids, "materials": listed, "hole": gap, "names": names,
        "types": types, "now": now, "at": table.and_then(|o| number(o.fields.get("m_idx"))), "holed": holed, "category": field(&own[&root].1, "m_categoryId"), "flat": flag("m_is2d"), "long": flag("m_curveBased"), "unread": unread,
    });
    Ok((said, out))
}
