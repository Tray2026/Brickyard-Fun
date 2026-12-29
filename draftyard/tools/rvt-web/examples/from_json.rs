//! Runs a model written as the `rvt` crate's own JSON through what the browser
//! runs after a file is read. The app's tests use it to try the importer on
//! buildings whose every measurement is known.
//!
//!   cargo run --example from_json -- model.json out-folder

use std::{env, fs, path::Path};

fn bytes<T: Copy, const N: usize>(list: &[T], f: fn(T) -> [u8; N]) -> Vec<u8> {
    list.iter().flat_map(|&v| f(v)).collect()
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    let (Some(from), Some(to)) = (args.next(), args.next()) else {
        return Err("usage: from_json <model.json> <folder>".into());
    };
    let model: rvt::ifc::IfcModel = serde_json::from_slice(&fs::read(from)?)?;
    let mesh = rvt_web::mesh::build(&model, &mut |_, _| {});
    let to = Path::new(&to);
    fs::create_dir_all(to)?;
    fs::write(to.join("model.json"), rvt_web::data::model(&model, mesh.shift).to_string())?;
    fs::write(to.join("materials.json"), serde_json::to_string(&mesh.materials)?)?;
    fs::write(to.join("pos.bin"), bytes(&mesh.pos, f32::to_le_bytes))?;
    fs::write(to.join("idx.bin"), bytes(&mesh.idx, u32::to_le_bytes))?;
    fs::write(to.join("edges.bin"), bytes(&mesh.edges, f32::to_le_bytes))?;
    fs::write(to.join("parts.bin"), bytes(&mesh.parts, u32::to_le_bytes))?;
    Ok(())
}
