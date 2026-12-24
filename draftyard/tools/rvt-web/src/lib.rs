//! Browser bindings for the `rvt` crate, used by Draftyard.
//!
//! The `rvt` crate (rvt-rs, Apache-2.0) reads the Revit file. This crate only
//! opens it, cuts the door and window openings out of the bodies it returns,
//! finds the edges a drawing shows, and hands the result to JavaScript.

pub mod data;
pub mod family;
pub mod mesh;
pub mod outward;
pub mod pieces;
pub mod seams;
pub mod thin;

use rvt::RevitFile;
use rvt::control::WalkerControl;
use rvt::reader::OpenLimits;
use rvt::saved_shapes::REFINE;
use rvt::ifc::{ExportOptions, ExportRun, SavedMeshChoice, run_export_with_limits_and_control};
use serde_json::json;
use std::{cell::RefCell, io, panic::AssertUnwindSafe};
use wasm_bindgen::prelude::*;

thread_local! {
    static PROGRESS: RefCell<Option<js_sys::Function>> = const { RefCell::new(None) };
}

fn report(stage: &str, done: u64, total: Option<u64>) {
    PROGRESS.with(|p| {
        if let Some(f) = p.borrow().as_ref() {
            let _ = f.call3(
                &JsValue::NULL,
                &JsValue::from_str(stage),
                &JsValue::from_f64(done as f64),
                &total.map_or(JsValue::NULL, |t| JsValue::from_f64(t as f64)),
            );
        }
    });
}

fn fail(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

/// A function of the page's. There is only one thread here, so it is never
/// really sent or shared.
struct Js(js_sys::Function);
unsafe impl Send for Js {}
unsafe impl Sync for Js {}

/// An open Revit file.
#[wasm_bindgen]
pub struct RvtFile {
    file: RevitFile,
    run: Option<ExportRun>,
    mesh: mesh::Meshes,
}

#[wasm_bindgen]
impl RvtFile {
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: Vec<u8>) -> Result<RvtFile, JsError> {
        Ok(RvtFile {
            file: RevitFile::open_bytes(bytes).map_err(fail)?,
            run: None,
            mesh: mesh::Meshes::default(),
        })
    }

    /// Open a file that stays outside: `read(from, to)` gives those bytes of it.
    pub fn open(size: f64, read: js_sys::Function) -> Result<RvtFile, JsError> {
        let read = AssertUnwindSafe(Js(read));
        let source = pieces::Pieces::new(size as u64, move |from, to| {
            let Js(f) = &{ &read }.0;
            let got = f.call2(&JsValue::NULL, &JsValue::from_f64(from as f64), &JsValue::from_f64(to as f64));
            got.map(|b| js_sys::Uint8Array::new(&b).to_vec()).map_err(|e| io::Error::other(format!("{e:?}")))
        });
        Ok(RvtFile {
            file: RevitFile::open_source_with_limits(Box::new(source), size as u64, OpenLimits::default()).map_err(fail)?,
            run: None,
            mesh: mesh::Meshes::default(),
        })
    }

    /// What the file says about itself, as JSON.
    pub fn info(&mut self) -> String {
        let meta = self.file.metadata().ok();
        let atom = self.file.document_atom().ok().flatten();
        let family = self.file.part_atom().ok();
        json!({
            "version": meta.as_ref().map(|m| m.revit_version),
            "build": meta.as_ref().and_then(|m| m.build.clone()),
            "title": meta.as_ref().and_then(|m| m.title.clone()),
            "saved": meta.as_ref().and_then(|m| m.last_saved.clone()),
            "workshared": meta.as_ref().and_then(|m| m.workshared),
            "locale": meta.as_ref().and_then(|m| m.locale.clone()),
            "categories": atom.as_ref().or(family.as_ref()).map(|a| {
                a.categories.iter().map(|c| c.term.clone()).collect::<Vec<_>>()
            }),
            "types": family.as_ref().and_then(|a| a.family_types().ok()).map(|types| {
                types.iter().map(|t| json!({
                    "name": t.name,
                    "params": t.parameters.iter().map(|p| {
                        serde_json::to_value(p).unwrap_or_default()
                    }).collect::<Vec<_>>(),
                })).collect::<Vec<_>>()
            }),
        })
        .to_string()
    }

    /// The preview picture Revit saved, as PNG.
    pub fn preview(&mut self) -> Option<Vec<u8>> {
        self.file.preview_png().ok()
    }

    /// Read the building. `progress` is called with a stage name, how much is
    /// done and, where it is known, how much there is.
    pub fn convert(&mut self, progress: js_sys::Function, all_meshes: bool) -> Result<(), JsError> {
        PROGRESS.with(|p| *p.borrow_mut() = Some(progress));
        let _ = REFINE.set(thin::refine);
        let options = ExportOptions::default().with_saved_meshes(if all_meshes {
            SavedMeshChoice::All
        } else {
            SavedMeshChoice::Default
        });
        let control = WalkerControl::new()
            .with_progress(|e| report(e.stage.as_str(), e.done, e.total));
        let run = run_export_with_limits_and_control(
            &mut self.file,
            &options,
            rvt::walker::WalkerLimits::default(),
            &control,
        );
        self.file.release_inflated_partitions();
        thin::forget();
        let run = run.map_err(fail)?;
        self.mesh = mesh::build(&run.model, &mut |done, total| {
            report("meshes", done as u64, Some(total as u64));
        });
        self.run = Some(run);
        PROGRESS.with(|p| *p.borrow_mut() = None);
        Ok(())
    }

    /// Read a family file: its types, and its solids as they stand at the size
    /// of one of them. The arrays below then hold those.
    pub fn family(&mut self) -> Result<String, JsError> {
        let _ = REFINE.set(thin::refine);
        let read = family::read(&mut self.file);
        thin::forget();
        let (said, mesh) = read.map_err(fail)?;
        self.mesh = mesh;
        Ok(said.to_string())
    }

    /// Elements, storeys, materials and layers, as JSON.
    pub fn model(&self) -> String {
        self.run
            .as_ref()
            .map_or_else(|| "null".into(), |r| data::model(&r.model, self.mesh.shift).to_string())
    }

    /// What was approximated or left out, as JSON.
    pub fn report(&self) -> String {
        self.run.as_ref().map_or_else(
            || "null".into(),
            |r| {
                json!({
                    "diagnostics": r.diagnostics,
                    "partial": r.diagnostics.is_partial(),
                    "notes": r.notes.iter().map(ToString::to_string).collect::<Vec<_>>(),
                })
                .to_string()
            },
        )
    }

    pub fn positions(&self) -> js_sys::Float32Array {
        js_sys::Float32Array::from(self.mesh.pos.as_slice())
    }
    /// Four to a point: which way a curved surface looks there, or nothing.
    pub fn normals(&self) -> js_sys::Int8Array {
        js_sys::Int8Array::from(self.mesh.nrm.as_slice())
    }
    pub fn indices(&self) -> js_sys::Uint32Array {
        js_sys::Uint32Array::from(self.mesh.idx.as_slice())
    }
    pub fn edges(&self) -> js_sys::Float32Array {
        js_sys::Float32Array::from(self.mesh.edges.as_slice())
    }
    pub fn parts(&self) -> js_sys::Uint32Array {
        js_sys::Uint32Array::from(self.mesh.parts.as_slice())
    }
    /// What the materials column of `parts` counts through: `[name, read]` each.
    pub fn materials(&self) -> String {
        json!(self.mesh.materials).to_string()
    }
}

