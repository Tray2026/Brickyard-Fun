# Brickyard

A touch-first 3D brick building app for iPad. Open the site in Safari, tap Share → Add to Home Screen.

Three.js (MIT) is bundled; see THREE-LICENSE.txt.

## Parts library

Beyond its ~200 built-in parts, Brickyard can load over 4,000 parts from the
[LDraw Parts Library](https://www.ldraw.org) (licensed CC BY 2.0), fetched on demand
from the [gkjohnson/ldraw-parts-library](https://github.com/gkjohnson/ldraw-parts-library)
mirror. Printed/pattern parts, stickers, minifigure and figure parts are not included.
`ldraw-index.json` lists the included parts. `elements.json` maps about 46,000
element IDs to those parts and a matching colour; it is built by `tools/build_elements.py`
from [Rebrickable](https://rebrickable.com/downloads/)'s element data. `LDrawLoader.js` is from three.js (MIT).

Brickyard is an independent project and is not affiliated with any toy company.

## Draftyard

[`draftyard/`](draftyard/) is a separate app on the same site: building modelling in the spirit of Revit,
which also opens Revit's `.rvt` files. See [its README](draftyard/README.md).
