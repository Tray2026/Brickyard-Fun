# Draftyard

Building modelling in the browser, in the spirit of Revit: draw walls, doors, windows, floors, roofs,
stairs and rooms in plan, and the 3D view, elevations, sections and schedules follow. It opens Revit's
`.rvt` files. It works with a finger, a pencil, or a mouse and keyboard.

Open `draftyard/` on the site. On an iPad, tap Share → Add to Home Screen to use it full screen.

It works offline, opening Revit files included. Open it once with a connection (on an iPad, from the
Home Screen icon) and wait until the first page says "Ready to work offline". Projects are kept in the browser; File → Save a copy writes a `.draftyard` file.

## Opening Revit files

A file is read on your own device and is never uploaded; it can be in a zip. Revit's format isn't
published, so reading it is a best effort by [rvt-rs](https://github.com/DrunkOnJava/rvt-rs), and how
much comes across depends on the version that saved the file:

| Saved by | What to expect |
| --- | --- |
| Revit 2015–2025 | Best. Walls with their layers, floors, roofs, rooms and levels, and most doors, windows, furniture and fittings in their own shapes and colours |
| Revit 2008–2014 | Experimental. Walls, floors, rooms and levels should come across, but many other things only as a box of the right size. Draftyard draws doors, windows, trees and lights of its own where it can tell what a box stands for |
| Revit 2026–2027 | Experimental |
| Before 2008 | Not read |

It has been tried with real projects saved by Revit 2015 to 2020 and 2023 to 2025, and with one very
small file from 2022. The other versions haven't been tried.

Reading takes Safari 16.4 or later, or Chrome, Edge or Firefox from 2021 on, and on a computer about five
seconds for every 20 MB. It needs memory for five to seven times the size of the file (870 MB for one of
148 MB), so a tablet may not manage what a computer can.

Grids, sheets, saved views, dimensions, tags, text, links and which side doors are hung aren't read.
After opening a file, File → What came across says what was and wasn't.

What came across can be changed. Doors, windows and furniture keep their own shapes wherever they go. A
wall is drawn afresh when its length, height or type changes, with its doors, windows and openings; if it
had a sloping or stepped outline of its own that is lost, and Draftyard says so and offers to undo it.
Shapes modelled in place can be moved, turned and copied, but not reshaped.

Only Revit can write `.rvt` files. To take work back to Revit, use File → Export IFC for Revit and
open or link the IFC there.

## Loading Revit families

Load family (Insert and Architecture tabs, File menu, or the foot of the door, window, component and column pickers)
brings `.rfa` files into the open project, several at once or in a zip. Doors and windows then go in walls
and everything else stands on a level, with the family's types, materials and, where it has one, its plan
symbol. Loading a family again updates what is already placed.

- A family file keeps the shape of one size only. Types of other sizes are that shape stretched: frames
  and edges keep their width, the middle gives. Edit type says which. Formulas and other parameters of the
  family don't run here.
- Families from Revit 2014 and later are read. It has been tried with doors, windows and generic models
  from 2014, 2015, 2018 and 2020; not with furniture, nor with families saved by 2021 or later.
- Beams and other families drawn along a line, profiles, tags, title blocks and detail items can't be loaded.

## Importing OBJ files

Import OBJ (Insert tab, File menu, or the foot of the component picker) brings in 3D models (`.obj`), several at
once or in a zip. Each becomes a component to place like furniture, and importing one again under the same name
updates those already placed.

- An OBJ doesn't say what it counts in or which way is up, so Draftyard guesses, shows a picture and asks.
- Colours are in a separate `.mtl` file: choose it together with the `.obj`, or add it when asked. Pictures
  (textures) aren't painted on; their average colour is used.
- They are components only: an OBJ can't be made into a wall, or a door that cuts its own opening.
- Curves, lines, points and colours given to single points are left out.

## Camera views

Camera (View tab, or CA) makes a 3D view from where someone stands: tap that spot in a plan, then what to look
at. Eye height, the height looked at and the angle of view can be changed before or after.

- In a camera view one finger looks around on the spot and a pinch or the wheel walks. The camera itself stays
  where it was: Back returns to it, and Keep this view moves it here.
- Plans of its level show the camera. Select it and drag its two dots to move it or what it looks at.
- An ordinary 3D view can be kept as a camera from its properties.

## Working on it

Plain ES modules, no build step. Serve the folder with any web server, for example
`python3 -m http.server` from here, and open it.

    node --test "tests/*.test.js"     # the tests (Node 22)
    node tools/offline.mjs            # after changing any file the app loads: updates the list in sw.js

`rvt/` is the Revit reader, built to WebAssembly from `tools/rvt-web` (needs Rust; see `build.sh`
there). `node tests/fixture.mjs` remakes the file the import tests use.

## Licences

- [rvt-rs](https://github.com/DrunkOnJava/rvt-rs) 0.29.0, Apache License 2.0, with the changes in
  `tools/rvt-web/rvt.patch`: it takes less memory and time, reads the shapes Revit saved in files from
  2015 to 2022, and draws surfaces it would leave out. See `rvt/rvt-rs-LICENSE.txt` and
  `rvt/rvt-rs-NOTICE.txt`.
- [earcut](https://github.com/mapbox/earcut) 3.0.1, ISC License, in `js/lib/earcut.js`.
- [Barlow](https://github.com/jpt/barlow), SIL Open Font License 1.1. See `fonts/Barlow-OFL.txt`.

Draftyard is an independent project and is not affiliated with Autodesk. Revit is a trademark of
Autodesk, Inc.
