# Cookie Cutter Studio

A browser app that turns a shape into a 3D-printable **cookie cutter** or **cookie stamp**
(embosser) and exports it as **STL** or a parametric **OpenSCAD** script. It was built for
Christmas cookies printed on a Bambu Lab printer, but it works with any FDM printer and slicer.

The UI is in English and Czech (switch with **EN / CZ** in the top right corner).

## Features

- **Shape sources**
  - Built-in presets: star, heart, Christmas tree, yin-yang, hedgehog, hedgehog 2, hedgehog 3, moon, snowflake,
    gingerbread man, shark, diamond with bars, punk cat, bat emblem, beer mug (with a see-through
    handle), punk cat 2, gorilla, shark 2, circle.
  - **Image import** (PNG/JPG, e.g. a photo or scan of a hand drawing), traced in one of three modes:
    - *Line art*: thin outlines are turned into centre lines. Closed loops become closed shapes.
    - *Filled shapes*: contours of dark silhouettes.
    - *Grey levels*: several grey levels become a stepped relief for stamps.
  - **SVG import**: paths, polygons, polylines, rectangles, circles, ellipses and lines, with transforms.
  - **Drawing**: freehand and polyline tools in the 2D editor.
- **Cookie cutter**: wall height and thickness, wall position (centred, outside or inside the line),
  a reinforced lip on the bottom, an optional thinner cutting edge, and inner imprint lines that are
  lower than the cutting edge. Automatic **bridges** hold inner details that would otherwise float.
- **Stamp**: a base plate (optionally inset so it fits inside the matching cutter), raised lines,
  raised areas or engraved grooves, multi-level relief from images, an optional rim, and an optional
  handle knob printed as a separate part.
- **Cutter + stamp** set in one file.
- **Mirror for use**: the model is mirrored so that the cookie matches your drawing after you flip
  the printed part over to use it.
- **Live WebGL preview** on a 256 × 256 mm plate.
- **Export**
  - Binary STL. The mesh is watertight, with no internal faces and no T-junctions.
  - OpenSCAD script with all parameters exposed (it also works in the OpenSCAD Customizer).
- Projects can be saved to and loaded from JSON. The current work is also stored in `localStorage`.
  Undo is available.

## Quick start

1. Open `index.html` in a current browser (Chrome, Edge, Firefox or Safari). It needs no build step,
   no server and no internet: all libraries are in `vendor/`.
2. Pick a preset from the list (it loads immediately). You can also **Import image**, **Import SVG**, drop a file onto
   the window, or draw in the 2D view.
3. Choose the **Model type** and adjust the parameters. The 3D preview updates live.
4. Press **Download STL** (or **Download OpenSCAD**) and open the file in Bambu Studio or another
   slicer. Print it as exported, with the lip or plate on the bed. It needs no supports.

URL parameters are also supported:
`index.html?lang=cs&preset=hedgehog&mode=both`.

## Documentation

- [User guide](docs/USER_GUIDE.md): all tools and parameters, tracing tips and printing advice.
- [Architecture](docs/ARCHITECTURE.md): how the geometry is generated, and the code layout.

## Project layout

```
index.html          app shell
css/style.css       styles
js/i18n.js          English / Czech strings
js/geom.js          Clipper 2D ops, 2.5D slab mesher, T-junction repair, STL writer
js/model.js         parameters, cutter / stamp builders, OpenSCAD generator
js/presets.js       built-in shapes
js/trace.js         raster tracing (skeleton line tracing, marching squares, levels)
js/svgimport.js     SVG → paths
js/editor2d.js      2D canvas editor
js/viewer3d.js      three.js preview
js/app.js           UI glue, import/export, persistence
vendor/             three.js r147 (MIT), OrbitControls, Clipper 6.4.2 (Boost), earcut 2.2.4 (ISC)
tests/              Node geometry tests
```

## Tests

```
node tests/geometry.test.js
```

The tests build every preset in every mode. For each one they check that the mesh is closed and has
positive volume, and that both STL and OpenSCAD output are produced. They also test the image tracer
on a synthetic image. Set `SCAD_OUT=<dir>` to write the generated `.scad` files, which you can then
render with OpenSCAD to check them against the in-app STL. During development the volumes agreed to
within 0.1 %.

## Food safety note

FDM prints have small gaps between layers where dough can stay. Use a food-safe filament such as
PLA or PETG from a manufacturer that states food contact suitability, wash the parts by hand, and
consider cutters to be seasonal consumables. Do not put PLA cutters in a dishwasher or near a hot
oven.

## License

The application itself has no license file yet. Add one before you publish the project. The bundled
libraries keep their own licenses: three.js (MIT), Clipper (Boost Software License 1.0) and earcut (ISC).
