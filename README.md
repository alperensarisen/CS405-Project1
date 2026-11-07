# CS405 Project 1

## How to Run

Make sure you have Node.js (20.19+) and a WebGPU-supported browser (like Chrome).

```bash
npm install
npm run dev
```

Then open the `http://localhost:5173` link shown in the terminal.

To run the unit tests:

```bash
npm test
```

## Project Structure

- `src/math/vec3.js`: 3D vector operations (`add`, `sub`, `scale`, `dot`, `cross`, `length`, `normalize`).
- `src/math/mat4.js`: Column-major 4x4 matrices (`identity`, `multiply`, `translate`, `rotateX/Y/Z`, `scale`, `transpose`, `invertRigid`, `transformVec4`, `lookAt`, `perspective`, `orthographic`).
- `src/math/curves.js`: Cubic Bézier, Bernstein basis, de Casteljau algorithm, $C^1$ joint helper (`c1NextControl`), piecewise evaluation, Catmull-Rom and uniform cubic B-spline functions.
- `src/scene/node.js`: `SceneNode` class and recursive `updateWorld()` calculation for the scene graph.
- `src/scene/curveExport.js`: Converts curve control points to normalized painting coordinates `(u, v)` and exports them as JSON.
- `src/scene/scene.js`: WebGPU mesh and line pipelines, 3D objects, hierarchical arm animation, local axes, camera frustum drawing, and curve rendering.
- `src/main.js`: Main render loop, camera/inspection camera setup, and mouse orbit/zoom/control-point drag handlers.
- `curve.json`: Exported curve control points in normalized painting coordinates.

## Controls

### Mouse Controls (Canvas)
- **Click + Drag on a Curve Control Point**: Move the control point in the plane of the painting ($C^1$ continuity is kept automatically at the joints).
- **Click + Drag on Empty Space**: Orbit the main camera around the target (`yaw` and `pitch`).
- **Mouse Wheel**: Zoom in and out (`radius` / `orthoHeight`).

### UI Panel
- **Painting**: Switch between the bundled paintings.
- **Camera (Part C)**:
  - `projection`: Switch between `perspective` and `orthographic` projection.
  - `inspection camera (frustum)`: Switch to a second fixed external camera and draw the first camera's 3D view frustum (`near`, `far`, and sight rays).
  - `fovY`, `ortho height`, `near`, `far`: Adjust lens and frustum planes.
  - `preset view`: Quick camera views (`front`, `angled`, `side`, `top`).
- **Part A · Transforms**:
  - `T·R·S order`: Toggle between `M = T · R · S` and `M = S · R · T` for the orange cube; both matrices are displayed numerically in the readout.
  - `translate X/Y/Z`, `rotate Z`, `scale X/Y`: Sliders to transform the cube.
- **Part B · Hierarchy**:
  - Controls for the 4-level articulated arm (`root -> base -> arm1 -> arm2 -> hand`).
  - `animate hierarchy`, `anim speed`, `base yaw`, `arm1 angle`, `arm2 angle`: Toggle animation or manually rotate the joints.
  - `draw node local axes`: Draw local X (red), Y (green), Z (blue) axes at every node's joint frame, and view `world(hand)` in the panel.
- **Part D · Curves**:
  - `family`: Choose between `bezier-c1`, `catmull-rom`, and `bspline`.
  - `show curve`, `show control polygon`, `show de Casteljau`: Toggle visibility of the curve and construction lines.
  - `animate along curve` / `parameter u`: Move the follower cube along the curve (oriented along the curve tangent).
  - `export curve.json`: Download the current curve in normalized painting coordinates.
- **View (Part E)**:
  - `reset`: Reset camera and all scene parameters back to default values.
