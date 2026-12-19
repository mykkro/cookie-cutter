# User guide

This guide covers every part of Cookie Cutter Studio: the shapes, how roles work, all parameters,
image tracing, export and printing.

## 1. Concepts

A **design** is a set of 2D **paths**. Each path is either **closed** (a loop) or **open**
(a line with two ends). Every path has a **role**:

| Role | Meaning in a cutter | Meaning in a stamp |
|------|--------------------|--------------------|
| **Outline** | Cutting wall at full height. | Edge of the base plate. |
| **Detail** | Inner imprint line, lower than the cutting edge. | Relief on the plate face. |
| **Off** | Ignored. | Ignored. |
| **Auto** (default) | A closed path that is not inside another closed path becomes an outline. Everything else becomes a detail. | Same rule. |

Outlines are combined with the **even-odd rule**. An outline placed inside another outline is
therefore a hole: a ring-shaped cookie gets an inner cutting wall, and a stamp plate gets a hole.
To make a hole, set the inner path's role to *Outline*.

The 2D view shows outlines in **blue**, details in **orange** and ignored paths as grey dashed
lines. The path list shows the role each *Auto* path resolved to, for example `auto → outline`.

### Stamp relief style (per path)

- **Raised line**: the path is drawn as a line *Relief line width* wide and raised by *Relief height*.
- **Raised area**: a closed path is filled and raised. Paths imported as one grey level share a
  *group* and are filled together, so holes inside a level are kept.
- **Engraved groove**: the line is cut into the plate. At least 0.6 mm of plate is always left
  under the groove.

**Own height** overrides the default height of a single path: the inner line height in a cutter,
or the relief height in a stamp.

## 2. Getting a shape

### Presets
Choose one from the list; it loads immediately and replaces the current design (Ctrl+Z restores the previous one). The presets are a star, a heart, a Christmas tree with baubles,
yin-yang, three hedgehogs, a moon, a snowflake, a gingerbread man, a shark, a diamond with three bars, a punk cat, a bat emblem, a beer mug (its handle opening has its own cutting wall, so it is cut all the way through), a second punk cat, a gorilla, a second shark and a circle.

### Image import (PNG/JPG)
Press **Import image**, or drop a file onto the window. The image is shown under the paths as a
reference, and you can hide it with the **Reference image** checkbox. Open **Image tracing** to
adjust the result, then press **Trace again**.

| Setting | Effect |
|---------|--------|
| Mode: *Line art* | For drawings made of thin lines (pen on paper, scans). Lines are thinned to centre lines and connected where they meet. Closed loops become closed paths. |
| Mode: *Filled shapes* | For dark silhouettes. Every contour becomes an outline (holes follow the even-odd rule). |
| Mode: *Grey levels* | For stamps with a stepped relief. Level 1 (lightest non-white) is the outline. Darker levels become raised areas at 1×, 2×, … × *Relief height*. |
| Darkness threshold | Pixels darker than this count as ink. Raise it for faint pencil lines. |
| Close gaps | Thickens the lines before thinning, so small breaks in a drawn line are closed. Raise it if loops come out open. Lower it if separate lines merge. |
| Simplify | Tolerance for removing points, in pixels. |
| Smooth curves | Rounds off the pixel steps. |
| Number of levels | Number of grey levels (*Grey levels* mode only). |
| Working resolution | Longest side, in pixels, that the image is scaled to before tracing. Higher values keep more detail but are slower. |
| Invert | Use this for a light drawing on a dark background. |

**Tips for drawings:**
- Draw with a dark felt-tip pen on white paper and photograph it straight on in even light.
- Close every outline. A gap of a few pixels is closed automatically, but larger gaps need a
  higher *Close gaps* value.
- If the image contains several figures, select the outline of the one you want and press
  **Keep only this shape**. This keeps that outline and everything inside it.

### SVG import
Press **Import SVG**. Every sub-path becomes its own path, and transforms are applied. Content in
`<defs>`, masks and clip paths is ignored. Absolute size does not matter, because the design is
always scaled to **Size**.

### Drawing
- **Freehand**: drag to draw. If you finish near the starting point, the shape is closed
  automatically and smoothed.
- **Polyline**: click to add points. Click the first point to close the shape, double-click or
  press Enter to finish it open, and press Esc to cancel.
- **Select / move**: click a path to select it (hold Shift to add more), drag to move the selection,
  drag empty space to pan, and use the wheel to zoom. **Del** deletes and **Ctrl+Z** undoes.
- In the 2D view, one grid square is 10 mm of the final model.

## 3. Parameters

### General
| Parameter | Default | Notes |
|-----------|---------|-------|
| Model type | Cookie cutter | *Cookie cutter*, *Stamp* or *Cutter + stamp* (both parts side by side in one file). |
| Size | 80 mm | Length of the longer side of the design. |
| Mirror for use | on | When printed, the lip or plate is on the bed. To use the part you flip it over, which mirrors the shape. With this option on, the model is pre-mirrored so the cookie matches the drawing. This matters only for asymmetric shapes such as a hedgehog or text. |

### Cutter
| Parameter | Default | Notes |
|-----------|---------|-------|
| Cutter height | 15 mm | Total height of the cutting wall. |
| Wall thickness | 1.0 mm | 0.8–1.2 mm suits a 0.4 mm nozzle (2–3 perimeters). |
| Wall position | centred | *Centred on the line*. *Outside the shape*: the cookie is exactly the drawn size. *Inside the shape*. |
| Reinforced bottom lip | on | A flat flange on the outside at the bottom (the print bed side). It stiffens the cutter and protects your fingers. |
| Lip width | 4 mm | How far the lip extends outward from the wall. |
| Lip / bridge thickness | 2 mm | Height of the lip, and also the thickness of the bridges. |
| Thinner cutting edge | off | Makes the top part of the wall thinner in 4 steps, down to *Edge thickness*, over *Taper height*. |
| Inner line height | 12 mm | Height of the detail lines. Keep it lower than the cutter height so details only mark the dough instead of cutting through it. |
| Inner line thickness | 1.0 mm | |
| Bridges for floating details | on | A detail that touches neither the wall nor another anchored detail is held by a bar at lip height. The bar runs through the detail at *Bridge angle* and is clipped to the cutter. |
| Bridge width / angle | 3 mm / 0° | Turn the angle to move bars away from important features. |

### Stamp
| Parameter | Default | Notes |
|-----------|---------|-------|
| Plate thickness | 3 mm | |
| Plate inset | 1.0 mm | Shrinks the plate against the outline, so the stamp fits inside the matching cutter. For a centred 1 mm wall, an inset of at least 0.5 mm plus clearance is needed. Negative values enlarge the plate. |
| Relief height | 2 mm | Default height of raised lines and areas (multiplied by the level for traced grey levels). |
| Relief line width | 1.2 mm | |
| Raised rim | off | A raised border along the plate edge. |
| Handle knob | off | A cylinder with a round base, printed next to the stamp. Glue it to the back of the plate. |

## 4. Export

- **Download STL**: a binary STL in millimetres. It is closed (watertight) and has no internal
  faces. Bambu Studio and other slicers load it without needing repair.
- **Download OpenSCAD**: a `.scad` file with all parameters at the top, grouped for the
  OpenSCAD Customizer. The shape coordinates are already scaled and mirrored. Cutter and stamp
  geometry is rebuilt in OpenSCAD with `offset()`, `linear_extrude()` and `hull()`, so you can
  change wall thickness, heights, the lip and so on there. Bridge polygons are precomputed.
  Rendering (F6) takes from a few seconds to a minute.
- **Save project** writes a `.cookie.json` file with the design, the parameters and the reference
  image. **Open project** (or dropping the file onto the window) restores it.

## 5. Printing (Bambu Lab and others)

- Load the STL and do not rotate it: the lip or plate goes on the bed. No supports are needed.
- Use PLA or PETG with a 0.4 mm nozzle, 0.2 mm layers, at least 2 walls and 15–20 % infill.
  The infill only matters for the stamp and the lip.
- For a *Cutter + stamp* file, right-click the model and choose **Split → To objects** so the
  slicer can arrange the parts separately.
- Large cutters, longer than about 120 mm, benefit from a 1.2 mm wall or a wider lip.
- Food safety: use a food-safe filament, wash by hand and keep the parts away from heat. See the
  note in the README.
