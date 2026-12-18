# Architecture

Cookie Cutter Studio is a static web app with no build step. The scripts are classic
`<script>` files that attach to one global namespace, `window.CC`, so the app also runs from
`file://`. The geometry modules (`geom.js`, `model.js`, `presets.js`, `trace.js`) do not touch the
DOM, so they also run in Node for the tests.

```
          ┌────────────┐   paths    ┌──────────┐   parts    ┌──────────┐  triangles  ┌──────────┐
 presets ─┤            │──────────▶│ model.js │──────────▶│ geom.js  │────────────▶│ viewer3d │
 trace   ─┤  design    │           │ resolve  │           │ buildMesh│             │ toSTL    │
 svg     ─┤ (app.js)   │           │ cutter   │           └──────────┘             └──────────┘
 editor  ─┘            │           │ stamp    │──── toSCAD ───▶ .scad
          └────────────┘           └──────────┘
```

## Data model

```js
design = { paths: [ {
  id,            // unique integer
  pts,           // [[x, y], ...] in design units, y up
  closed,        // boolean
  role,          // 'auto' | 'outline' | 'detail' | 'off'
  style,         // 'line' | 'fill' | 'groove'   (stamp relief)
  height,        // null or mm (overrides the default height)
  level,         // relief multiplier from grey-level tracing (default 1)
  group,         // paths sharing a group are filled together (even-odd)
} ] }
```

The design has no units. `model.resolve()` computes its bounding box, scales it so that the longer
side equals `params.size` mm, centres it on the origin, optionally mirrors X, and resolves the
*auto* roles. A closed path is an outline unless its first vertex lies inside a larger closed path.

## 2D geometry (`geom.js`, `CC.R`)

All boolean and offset operations use **Clipper** (Angus Johnson, JS port 6.4.2) on integer
coordinates, with 1 unit = 1 µm. A *region* is a Clipper `Paths` array that has been normalised by
a union, so outer contours are counter-clockwise and holes are clockwise. Helper functions:
`union`, `unionEO`, `sub`, `and`, `offset` (round joins, 0.015 mm arc tolerance), `strokeOpen`
(round caps), `strokeClosed` (a ring centred on the contour), `expolys` (a PolyTree giving outer
contours with their holes).

## Building parts (`model.js`)

A model is described as a list of **parts**: `{ region, z0, z1, sub }`. This is a prism of a 2D
region between two heights. A part either adds material or, when `sub` is true, removes it.

**Cutter**: `R0 = evenOdd(outlines)`
- wall: `offset(R0, outer) − offset(R0, inner)`, with offsets given by the wall position. For
  example, a centred wall uses ±t/2.
- taper: the top `taperH` is replaced by 4 bands of decreasing thickness.
- lip: `offset(R0, outer + flangeW) − offset(R0, inner)`, from 0 to `flangeH`.
- details: a stroke of each detail path, clipped to the outer face of the wall, from 0 to
  `detailHeight`.
- bridges: details are first checked for connectivity. A detail is anchored if it overlaps the wall,
  or overlaps a detail that is already anchored (repeated until nothing changes). For each detail
  that is still floating, a long bar through one of its vertices at `bridgeAngle` is intersected
  with the cutter footprint. Only the piece of the bar that contains the anchor vertex is kept.

**Stamp**: `plate = offset(R0, −inset)` from 0 to `plateT`. Lines and filled groups are clipped to
the plate and added from `plateT` to `plateT + h`. Grooves are `sub` parts. The rim is
`plate − offset(plate, −rimW)`. The knob is two discs placed to the right of the plate.

**Both**: the stamp parts are moved in +X so they sit 10 mm clear of the cutter's bounding box.

## Mesher (`CC.mesh.buildMesh`)

1. Collect all distinct z values, and for each slab between neighbouring z values compute
   `union(add parts covering the slab) − union(sub parts covering it)`.
2. **Caps**: at every z<sub>j</sub>, `slab below − slab above` gets an up-facing cap and
   `slab above − slab below` gets a down-facing cap. Each cap is triangulated with **earcut**
   (outer contour plus holes). Because caps come from these differences, stacked slabs never
   create internal faces.
3. **Walls**: every contour edge of every slab becomes a vertical quad. The orientation from
   Clipper (counter-clockwise outer contours, clockwise holes) gives outward normals directly.
4. **T-junction repair**: Clipper adds intersection vertices to the cap boundaries that the wall
   contours do not contain, and the other way round. For each unmatched horizontal edge, the
   vertices that lie on it are found through a grid lookup and the triangle is split into a fan.
5. **Hole fill**: if a planar boundary loop is left over, for example a sliver that earcut
   skipped, it is triangulated.

The tests check that every directed edge has a matching reverse edge (a watertight 2-manifold
surface) and that the signed volume is positive.

## OpenSCAD export (`model.toSCAD`)

The SCAD file contains the parameters, the resolved shape data and a small library that rebuilds
the same parts with `offset()`, `linear_extrude()`, `hull()` (for stroking open lines) and
`polygon(points, paths)`. OpenSCAD's `polygon()` with several paths uses the even-odd rule, the
same as `R0`. Only the bridges are exported as finished polygons. They need the connectivity test
and the piece selection described above, which would be awkward to write in OpenSCAD.

## Image tracing (`trace.js`)

- **Line art**: luminance threshold, then dilation by *Close gaps*, then **Zhang–Suen thinning**,
  then skeleton tracing. Pixels are classified by crossing number: CN=1 is an end point, CN≥3 a
  junction, CN=2 a line pixel. Next come spur pruning, closing of self loops, and greedy joining of
  end points that are near each other and continue in a similar direction. Junction ends join
  within 3 px; free ends join within a gap that depends on *Close gaps*. Finally Douglas–Peucker
  simplification and optional Chaikin smoothing.
- **Filled**: threshold, then morphological closing, then **marching squares**. Saddle cells are
  resolved so that diagonal pixels stay separate, and segments are linked into oriented loops.
- **Levels**: marching squares at N thresholds. Each level gets its own fill group.

## UI (`app.js`, `editor2d.js`, `viewer3d.js`, `i18n.js`)

- The parameter form is generated from `model.SCHEMA` (key, type, range, group and an optional
  `when` visibility condition). Labels come from the i18n keys `p.<key>`.
- Every change schedules a rebuild after 90 ms. Building presets takes roughly 10–250 ms.
- The undo stack keeps up to 60 JSON snapshots of the design. The state is saved to `localStorage`.
- The 3D view uses three.js r147 (the last release with classic `examples/js` OrbitControls), with
  Z up and a 256 mm plate grid.

## Adding a language

Copy the `en` block in `js/i18n.js`, translate it, and add a button with `data-lang="xx"` to the
header in `index.html`.

## Adding a preset

Add a function to `presets` in `js/presets.js` that returns `{ paths: [...] }`. Use
`path(pts, closed, extra)`. Then add the label `preset.<name>` to both languages.
