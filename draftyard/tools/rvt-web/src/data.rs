//! What the app needs to know about each element, as compact JSON.

use rvt::ifc::entities::{
    CurveSegment, IfcEntity, IndexedCurve, ProfileDef, PropertySet, PropertyValue,
};
use rvt::ifc::saved_meshes::SAVED_MESH_PARTIAL_BODY_SOURCE;
use rvt::ifc::{IfcModel, body_geometry, export_content};
use serde_json::{Map, Value, json};

/// A curve's points, its arcs drawn as short chords.
fn flatten(points: &[(f64, f64)], segments: &[CurveSegment]) -> Vec<[f64; 2]> {
    let at = |i: usize| points.get(i.wrapping_sub(1)).copied();
    let mut out: Vec<[f64; 2]> = Vec::new();
    let mut push = |p: (f64, f64)| {
        if out.last().is_none_or(|q| (q[0] - p.0).abs() > 1e-9 || (q[1] - p.1).abs() > 1e-9) {
            out.push([p.0, p.1]);
        }
    };
    for segment in segments {
        match segment {
            CurveSegment::Line([a, b]) => {
                for i in [a, b] {
                    if let Some(p) = at(*i) {
                        push(p);
                    }
                }
            }
            CurveSegment::Arc([a, m, b]) => {
                let (Some(a), Some(m), Some(b)) = (at(*a), at(*m), at(*b)) else {
                    continue;
                };
                let d = 2.0 * (a.0 * (m.1 - b.1) + m.0 * (b.1 - a.1) + b.0 * (a.1 - m.1));
                if d.abs() < 1e-12 {
                    push(a);
                    push(b);
                    continue;
                }
                let sq = |p: (f64, f64)| p.0 * p.0 + p.1 * p.1;
                let c = (
                    (sq(a) * (m.1 - b.1) + sq(m) * (b.1 - a.1) + sq(b) * (a.1 - m.1)) / d,
                    (sq(a) * (b.0 - m.0) + sq(m) * (a.0 - b.0) + sq(b) * (m.0 - a.0)) / d,
                );
                let angle = |p: (f64, f64)| (p.1 - c.1).atan2(p.0 - c.0);
                let r = (a.0 - c.0).hypot(a.1 - c.1);
                let tau = std::f64::consts::TAU;
                let (start, mid, end) = (angle(a), angle(m), angle(b));
                let ccw = (mid - start).rem_euclid(tau) < (end - start).rem_euclid(tau);
                let sweep = if ccw {
                    (end - start).rem_euclid(tau)
                } else {
                    -(start - end).rem_euclid(tau)
                };
                let steps = ((sweep.abs() / 0.2618).ceil() as usize).clamp(2, 48);
                push(a);
                for i in 1..steps {
                    let t = start + sweep * i as f64 / steps as f64;
                    push((c.0 + r * t.cos(), c.1 + r * t.sin()));
                }
                push(b);
            }
            _ => {}
        }
    }
    out
}

fn curve(c: &IndexedCurve) -> Vec<[f64; 2]> {
    flatten(&c.points, &c.segments)
}

/// A profile's outline and holes, or its name where it is a steel shape.
fn profile(p: &ProfileDef, out: &mut Map<String, Value>) {
    let ring = |points: &[(f64, f64)]| points.iter().map(|p| [p.0, p.1]).collect::<Vec<_>>();
    let mut poly = |outer: Vec<[f64; 2]>, voids: Vec<Vec<[f64; 2]>>| {
        out.insert("poly".into(), json!(outer));
        if !voids.is_empty() {
            out.insert("voids".into(), json!(voids));
        }
    };
    match p {
        ProfileDef::ArbitraryClosed { points } => poly(ring(points), Vec::new()),
        ProfileDef::ArbitraryWithVoids { points, voids } => {
            poly(ring(points), voids.iter().map(|v| ring(v)).collect())
        }
        ProfileDef::IndexedPolyCurve { points, segments } => {
            poly(flatten(points, segments), Vec::new())
        }
        ProfileDef::IndexedPolyCurveWithVoids { outer, voids } => {
            poly(curve(outer), voids.iter().map(curve).collect())
        }
        ProfileDef::Circle { radius_feet } => {
            out.insert("r".into(), json!(radius_feet));
        }
        ProfileDef::Rectangle { .. } => {}
        other => {
            out.insert("shape".into(), serde_json::to_value(other).unwrap_or(Value::Null));
        }
    }
}

/// `[kind, value]`: `t` text, `n` number, `b` yes/no, `L` feet, `A` square
/// feet, `V` cubic feet, `a` radians, or the unit's own name.
fn value(v: &PropertyValue) -> Value {
    match v {
        PropertyValue::Text(s) | PropertyValue::Label(s) | PropertyValue::Identifier(s) => {
            json!(["t", s])
        }
        PropertyValue::Integer(n) | PropertyValue::CountValue(n) => json!(["n", n]),
        PropertyValue::Real(n) => json!(["n", n]),
        PropertyValue::Boolean(b) => json!(["b", b]),
        PropertyValue::Logical(b) => json!(["b", b]),
        PropertyValue::LengthFeet(n) | PropertyValue::PositiveLengthFeet(n) => json!(["L", n]),
        PropertyValue::AngleRadians(n) => json!(["a", n]),
        PropertyValue::AreaSquareFeet(n) => json!(["A", n]),
        PropertyValue::VolumeCubicFeet(n) => json!(["V", n]),
        other => serde_json::to_value(other).map_or(Value::Null, |v| {
            json!([v["kind"].as_str().unwrap_or("t"), v["value"]])
        }),
    }
}

/// Whether a property of the reader's own record set is about the building
/// rather than about how it was read. Type parameters keep the names Revit
/// shows, which have spaces or are one word.
fn telling(name: &str) -> bool {
    const KEPT: [&str; 11] = [
        "RevitClass",
        "FamilyName",
        "TypeName",
        "LevelElementId",
        "AxisLength",
        "SectionShape",
        "SectionWidth",
        "SectionDepth",
        "SectionWebThickness",
        "SectionFlangeThickness",
        "SpaceKind",
    ];
    KEPT.contains(&name)
        || name.contains(' ')
        || !name.chars().skip(1).any(char::is_uppercase)
        || name.chars().all(|c| !c.is_lowercase())
}

fn set(s: &PropertySet) -> Value {
    let own = s.name == export_content::ELEMENT_RECORD_PROPERTY_SET;
    json!([
        s.name,
        s.properties
            .iter()
            .filter(|p| !own || telling(&p.name))
            .map(|p| json!([p.name, value(&p.value)]))
            .collect::<Vec<_>>()
    ])
}

fn text<'a>(s: Option<&'a PropertySet>, key: &str) -> Option<&'a str> {
    s?.properties.iter().find_map(|p| match &p.value {
        PropertyValue::Text(t) | PropertyValue::Label(t) if p.name == key && !t.is_empty() => {
            Some(t.as_str())
        }
        _ => None,
    })
}

/// The model without its bodies.
pub fn model(model: &IfcModel, shift: [f64; 3]) -> Value {
    let mut extra: std::collections::HashMap<usize, Vec<Value>> = Default::default();
    let mut aggregates = Vec::new();
    let mut openings = Vec::new();
    for entity in &model.entities {
        match entity {
            IfcEntity::ElementPropertySet { element, set: s } if !s.properties.is_empty() => {
                extra.entry(*element).or_default().push(set(s));
            }
            IfcEntity::Aggregate { whole, parts } => aggregates.push(json!([whole, parts])),
            // Holes with nothing in them. In a wall the ring runs along its
            // axis and up; in anything else it lies in plan.
            IfcEntity::WallProfileOpening {
                host,
                outline_feet,
                axis_turn_radians,
                plane_offset_feet,
                thickness_feet,
                ..
            } => openings.push(json!({
                "host": host, "ring": outline_feet, "turn": axis_turn_radians,
                "off": plane_offset_feet, "thick": thickness_feet,
            })),
            IfcEntity::WallCutOpening {
                host,
                tag,
                outline_feet,
                axis_turn_radians,
                plane_offset_feet,
                thickness_feet,
                recess,
                ..
            } => openings.push(json!({
                "host": host, "ring": outline_feet, "turn": axis_turn_radians,
                "off": plane_offset_feet, "thick": thickness_feet, "by": tag, "recess": recess,
            })),
            IfcEntity::VoidOpening {
                host,
                outline_feet,
                depth_feet,
                ..
            }
            | IfcEntity::HostedCutOpening {
                host,
                outline_feet,
                depth_feet,
                ..
            } => openings.push(json!({"host": host, "plan": outline_feet, "thick": depth_feet})),
            _ => {}
        }
    }
    let mut elements = Vec::new();
    for (index, entity) in model.entities.iter().enumerate() {
        let IfcEntity::BuildingElement {
            ifc_type,
            name,
            type_guid,
            predefined_type,
            storey_index,
            material_index,
            property_set,
            location_feet,
            rotation_radians,
            extrusion,
            host_element_index,
            material_layer_set_index,
            solid_shape,
            representation_map_index,
            ..
        } = entity
        else {
            continue;
        };
        if ifc_type == "IFCOPENINGELEMENT" {
            continue;
        }
        let mut e = Map::new();
        e.insert("i".into(), json!(index));
        e.insert("t".into(), json!(ifc_type));
        e.insert("n".into(), json!(name));
        let mut put = |key: &str, v: Value| {
            if !v.is_null() {
                e.insert(key.into(), v);
            }
        };
        put("id", json!(type_guid));
        put("pt", json!(predefined_type));
        put("s", json!(storey_index.filter(|&s| s < model.building_storeys.len())));
        put("m", json!(material_index));
        put("host", json!(host_element_index));
        put("ls", json!(material_layer_set_index));
        put("gid", json!(model.global_ids.elements.get(&index)));
        put("fam", json!(text(property_set.as_ref(), export_content::FAMILY_NAME_PROPERTY)));
        put("typ", json!(text(property_set.as_ref(), export_content::TYPE_NAME_PROPERTY)));
        put("room", json!(text(property_set.as_ref(), export_content::ROOM_NAME_PROPERTY)));
        put("num", json!(text(property_set.as_ref(), export_content::ROOM_NUMBER_PROPERTY)));
        if let Some(p) = location_feet.filter(|p| p.iter().all(|c| c.is_finite())) {
            put("at", json!([p[0] + shift[0], p[1] + shift[1], p[2] + shift[2]]));
        }
        put("rot", json!(rotation_radians.filter(|r| r.is_finite())));
        if let Some(x) = extrusion {
            let mut ex = Map::new();
            ex.insert("w".into(), json!(x.width_feet));
            ex.insert("d".into(), json!(x.depth_feet));
            ex.insert("h".into(), json!(x.height_feet));
            if let Some(p) = &x.profile_override {
                profile(p, &mut ex);
            }
            put("ex", Value::Object(ex));
        }
        // Revit saved lines for it at most: there may be nothing solid to it.
        if text(property_set.as_ref(), export_content::SAVED_MESH_REFUSAL_PROPERTY)
            == Some(export_content::SAVED_MESH_NO_MESH)
        {
            put("void", json!(true));
        }
        // Some of its surfaces could not be read.
        if text(property_set.as_ref(), "BodySource") == Some(SAVED_MESH_PARTIAL_BODY_SOURCE) {
            put("some", json!(true));
        }
        // Whether the drawn body is something other than that extrusion.
        if solid_shape.is_some() || representation_map_index.is_some() {
            put("solid", json!(true));
        }
        if let Some(body) = body_geometry::element_body(entity, &model.representation_maps)
            .and_then(body_geometry::body_mesh)
        {
            let mut b = [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
            for v in &body.vertices {
                for k in 0..3 {
                    b[k] = b[k].min(v[k]);
                    b[k + 3] = b[k + 3].max(v[k]);
                }
            }
            if b.iter().all(|c| c.is_finite()) {
                put("bb", json!(b));
            }
        }
        if let Some(c) = model.opening_cuts.get(&index) {
            put(
                "cut",
                json!([c.x_dim_feet, c.y_dim_feet, c.centre_feet[0], c.centre_feet[1], c.z_range_feet]),
            );
        }
        if let Some(s) = model.filler_sizes.get(&index) {
            put("size", json!([s.width_feet, s.height_feet]));
        }
        let mut sets: Vec<Value> = property_set
            .iter()
            .filter(|s| !s.properties.is_empty())
            .map(set)
            .collect();
        sets.extend(extra.remove(&index).unwrap_or_default());
        if !sets.is_empty() {
            put("ps", Value::Array(sets));
        }
        elements.push(Value::Object(e));
    }
    json!({
        "project": model.project_name,
        "description": model.description,
        "units": model.units.iter().map(|u| u.forge_identifier.as_str()).collect::<Vec<_>>(),
        "storeys": model.building_storeys.iter().map(|s| json!([s.name, s.elevation_feet])).collect::<Vec<_>>(),
        "materials": model.materials.iter().map(|m| json!([m.name, m.color_packed, m.transparency])).collect::<Vec<_>>(),
        "layerSets": model.material_layer_sets.iter().map(|s| json!({
            "name": s.name,
            "layers": s.layers.iter().map(|l| json!([l.material_index, l.thickness_feet, l.name])).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
        "layers": model.element_layers.iter().map(|(id, l)| (id.to_string(), json!({
            "out": l.exterior_normal,
            "stacked": l.stacked,
            "family": l.system_family,
            "bands": l.layers.iter().map(|b| json!([b.width_feet, b.color_packed, b.name])).collect::<Vec<_>>(),
        }))).collect::<Map<String, Value>>(),
        "aggregates": aggregates,
        "openings": openings,
        "shift": shift,
        "elements": elements,
    })
}
