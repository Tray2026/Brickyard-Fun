# Draftyard

Building modelling in the browser, in the spirit of Revit: draw walls, doors, windows, floors, roofs,
stairs and rooms in plan, and the 3D view, elevations, sections and schedules follow. It opens Revit's
`.rvt` files. It works with a finger, a pencil, or a mouse and keyboard.

Open `draftyard/` on the site. On an iPad, tap Share → Add to Home Screen to use it full screen and
offline. Projects are kept in the browser; File → Save a copy writes a `.draftyard` file.

## Opening Revit files

A file is read on your own device and is never uploaded; it can be in a zip. Revit's format isn't published, so reading it
is a best effort by [rvt-rs](https://github.com/DrunkOnJava/rvt-rs), and how much comes across depends
on the version that saved the file:

| Saved by | What to expect |
| --- | --- |
| Revit 2023–2025 | Best. Walls with their layers, floors, roofs, rooms and levels, and most doors, windows and furniture in their own shapes |
| Revit 2008–2022 | Experimental. Walls, floors, rooms and levels come across, but many other things only as a box of the right size. Draftyard draws doors, windows, trees and lights of its own where it can tell what a box stands for |
| Revit 2026–2027 | Experimental |
| Before 2008 | Not read |
| Families (`.rfa`) | What is in them is listed, but their shape isn't read |

Reading takes Safari 16.4 or later, or Chrome, Edge or Firefox from 2021 on, and a few seconds for every
20 MB. Big files need a lot of memory (about 800 MB for one of 140 MB), so a tablet may not manage what a
computer can.

Grids, sheets, saved views, dimensions, tags, text, links and which side doors are hung aren't read.
After opening a file, File → What came across says what was and wasn't.

Only Revit can write `.rvt` files. To take work back to Revit, use File → Export IFC for Revit and
open or link the IFC there.

## Working on it

Plain ES modules, no build step. Serve the folder with any web server, for example
`python3 -m http.server` from here, and open it.

    node --test "tests/*.test.js"     # the tests (Node 22)
    node tools/offline.mjs            # after changing any file the app loads: updates the list in sw.js

`rvt/` is the Revit reader, built to WebAssembly from `tools/rvt-web` (needs Rust; see `build.sh`
there). `node tests/fixture.mjs` remakes the file the import tests use.

## Licences

- [rvt-rs](https://github.com/DrunkOnJava/rvt-rs) 0.29.0, Apache License 2.0, with the changes in
  `tools/rvt-web/rvt-memory.patch`, which make it use less memory and time. See `rvt/rvt-rs-LICENSE.txt` and
  `rvt/rvt-rs-NOTICE.txt`.
- [earcut](https://github.com/mapbox/earcut) 3.0.1, ISC License, in `js/lib/earcut.js`.
- [Barlow](https://github.com/jpt/barlow), SIL Open Font License 1.1. See `fonts/Barlow-OFL.txt`.

Draftyard is an independent project and is not affiliated with Autodesk. Revit is a trademark of
Autodesk, Inc.
