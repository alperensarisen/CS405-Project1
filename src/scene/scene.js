import * as vec3 from '../math/vec3.js';
import * as mat4 from '../math/mat4.js';
import * as curves from '../math/curves.js';
import { SceneNode } from './node.js';
import { cube } from './geometry.js';
import { curveToJSON, downloadJSON } from './curveExport.js';
import { createShader, fragmentConstants } from '../render/shader.js';
import { DEPTH_FORMAT } from '../render/renderer.js';

const MESH_WGSL = `
struct Uniforms {
  mvp: mat4x4f,
  color: vec4f,
};
@group(0) @binding(0) var<uniform> u: Uniforms;

struct VSOut {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
};

@vertex
fn vs(@location(0) pos: vec3f, @location(1) normal: vec3f) -> VSOut {
  var o: VSOut;
  o.position = u.mvp * vec4f(pos, 1.0);
  let lightDir = normalize(vec3f(0.5, 0.8, 0.6));
  let shade = 0.45 + 0.55 * max(dot(normal, lightDir), 0.0);
  o.color = u.color.rgb * shade;
  return o;
}

@fragment
fn fs(i: VSOut) -> @location(0) vec4f {
  return toOutput(vec4f(i.color, 1.0));
}
`;

const LINE_WGSL = `
struct Uniforms {
  mvp: mat4x4f,
};
@group(0) @binding(0) var<uniform> u: Uniforms;

struct VSOut {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
};

@vertex
fn vs(@location(0) pos: vec3f, @location(1) color: vec3f) -> VSOut {
  var o: VSOut;
  o.position = u.mvp * vec4f(pos, 1.0);
  o.color = color;
  return o;
}

@fragment
fn fs(i: VSOut) -> @location(0) vec4f {
  return toOutput(vec4f(i.color, 1.0));
}
`;

const INITIAL_CONTROL_POINTS = [
  [-0.78, -0.38],
  [-0.55,  0.05],
  [-0.25,  0.22],
  [-0.05,  0.28],
  [ 0.15,  0.34],
  [ 0.42,  0.24],
  [ 0.62, -0.02],
  [ 0.82, -0.28],
  [ 0.92, -0.45],
  [ 0.96, -0.66],
];

export function createScene({ gpu, renderer, painting, panel }) {
  const { device } = gpu;

  const cubeVerts = cube();
  const cubeBuffer = device.createBuffer({
    label: 'cube vertices',
    size: cubeVerts.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(cubeBuffer, 0, cubeVerts);

  const meshModule = createShader(device, MESH_WGSL, 'mesh');
  const meshPipeline = device.createRenderPipeline({
    label: 'mesh pipeline',
    layout: 'auto',
    vertex: {
      module: meshModule,
      entryPoint: 'vs',
      buffers: [{
        arrayStride: 6 * 4,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 3 * 4, format: 'float32x3' },
        ],
      }],
    },
    fragment: {
      module: meshModule,
      entryPoint: 'fs',
      targets: [{ format: gpu.viewFormat }],
      constants: fragmentConstants(gpu),
    },
    primitive: { topology: 'triangle-list', cullMode: 'back' },
    depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
  });

  const lineModule = createShader(device, LINE_WGSL, 'line');
  const linePipeline = device.createRenderPipeline({
    label: 'line pipeline',
    layout: 'auto',
    vertex: {
      module: lineModule,
      entryPoint: 'vs',
      buffers: [{
        arrayStride: 6 * 4,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 3 * 4, format: 'float32x3' },
        ],
      }],
    },
    fragment: {
      module: lineModule,
      entryPoint: 'fs',
      targets: [{ format: gpu.viewFormat }],
      constants: fragmentConstants(gpu),
    },
    primitive: { topology: 'line-list' },
    depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
  });

  const lineUniformBuffer = device.createBuffer({
    label: 'line uniforms',
    size: 64,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const lineBindGroup = device.createBindGroup({
    layout: linePipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: lineUniformBuffer } }],
  });
  const MAX_LINE_VERTS = 8192;
  const lineVertexBuffer = device.createBuffer({
    label: 'dynamic lines',
    size: MAX_LINE_VERTS * 6 * 4,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });

  function makeCubeNode(name, color, shape = mat4.identity()) {
    const node = new SceneNode(name);
    node.color = color;
    node.shape = shape;
    node.uniformBuffer = device.createBuffer({
      label: `${name} uniforms`,
      size: 80,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    node.bindGroup = device.createBindGroup({
      layout: meshPipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: node.uniformBuffer } }],
    });
    return node;
  }

  const DEFAULTS = {
    debugAxes: true,
    trsOrder: true,
    tx: 0.55,
    ty: -0.25,
    tz: 0.4,
    rz: 0.6,
    sx: 0.35,
    sy: 0.18,
    animate: true,
    animSpeed: 1.0,
    baseYaw: 0.3,
    armAngle: 0.35,
    elbowAngle: -0.55,
    curveKind: 'bezier-c1',
    showCurve: true,
    showControlPolygon: true,
    showDeCasteljau: true,
    animateCurve: true,
    curveU: 0.35,
  };
  const state = { ...DEFAULTS };

  const CURVE_Z = 0.03;
  let ctrlPts = INITIAL_CONTROL_POINTS.map(([x, y]) => [x, y, CURVE_Z]);

  function enforceC1(movedIdx) {
    for (const k of [3, 6]) {
      if (movedIdx === k - 1) {
        const mirrored = curves.c1NextControl(ctrlPts[k - 1], ctrlPts[k]);
        ctrlPts[k + 1] = [mirrored[0], mirrored[1], CURVE_Z];
      } else if (movedIdx === k + 1) {
        const mirrored = curves.c1NextControl(ctrlPts[k + 1], ctrlPts[k]);
        ctrlPts[k - 1] = [mirrored[0], mirrored[1], CURVE_Z];
      }
    }
  }
  enforceC1(2);
  enforceC1(5);

  const root = new SceneNode('root');

  const orderNode = makeCubeNode('orderCube', [0.92, 0.45, 0.18, 1.0]);
  const baseNode = makeCubeNode(
    'base',
    [0.20, 0.55, 0.78, 1.0],
    mat4.multiply(mat4.translate(0, 0.10, 0), mat4.scale(0.42, 0.20, 0.42))
  );
  const armNode = makeCubeNode(
    'arm1',
    [0.25, 0.75, 0.45, 1.0],
    mat4.multiply(mat4.translate(0, 0.24, 0), mat4.scale(0.14, 0.48, 0.14))
  );
  const forearmNode = makeCubeNode(
    'arm2',
    [0.85, 0.38, 0.22, 1.0],
    mat4.multiply(mat4.translate(0, 0.18, 0), mat4.scale(0.11, 0.36, 0.11))
  );
  const handNode = makeCubeNode(
    'hand',
    [0.95, 0.80, 0.20, 1.0],
    mat4.multiply(mat4.translate(0, 0.06, 0), mat4.scale(0.18, 0.12, 0.18))
  );
  const runnerNode = makeCubeNode(
    'curveRunner',
    [0.95, 0.25, 0.55, 1.0],
    mat4.scale(0.12, 0.06, 0.06)
  );

  root.addChild(orderNode);
  root.addChild(baseNode);
  baseNode.addChild(armNode);
  armNode.addChild(forearmNode);
  forearmNode.addChild(handNode);
  root.addChild(runnerNode);

  const drawableNodes = [orderNode, baseNode, armNode, forearmNode, handNode, runnerNode];
  const hierarchyNodes = [baseNode, armNode, forearmNode, handNode, orderNode, runnerNode];

  function buildCurveData() {
    const s0 = [ctrlPts[0], ctrlPts[1], ctrlPts[2], ctrlPts[3]];
    const s1 = [ctrlPts[3], ctrlPts[4], ctrlPts[5], ctrlPts[6]];
    const s2 = [ctrlPts[6], ctrlPts[7], ctrlPts[8], ctrlPts[9]];
    const segments = [s0, s1, s2];
    const splinePoints = [
      ctrlPts[0], ctrlPts[1], ctrlPts[3], ctrlPts[5], ctrlPts[6], ctrlPts[8], ctrlPts[9],
    ];
    return { segments, splinePoints };
  }

  const controlsList = [];
  const fA = panel.folder('Part A · Transforms');
  controlsList.push(fA.toggle('T·R·S order (off = S·R·T)', state, 'trsOrder'));
  controlsList.push(fA.slider('translate X', state, 'tx', -1.2, 1.2, 0.01));
  controlsList.push(fA.slider('translate Y', state, 'ty', -1.0, 1.0, 0.01));
  controlsList.push(fA.slider('translate Z', state, 'tz', 0.1, 1.2, 0.01));
  controlsList.push(fA.slider('rotate Z (rad)', state, 'rz', -Math.PI, Math.PI, 0.01));
  controlsList.push(fA.slider('scale X', state, 'sx', 0.1, 0.8, 0.01));
  controlsList.push(fA.slider('scale Y', state, 'sy', 0.1, 0.8, 0.01));
  const matrixReadout = fA.text('');

  const fB = panel.folder('Part B · Hierarchy');
  controlsList.push(fB.toggle('animate hierarchy', state, 'animate'));
  controlsList.push(fB.slider('anim speed', state, 'animSpeed', 0, 3, 0.05));
  controlsList.push(fB.slider('base yaw', state, 'baseYaw', -Math.PI, Math.PI, 0.01));
  controlsList.push(fB.slider('arm1 angle', state, 'armAngle', -1.5, 1.5, 0.01));
  controlsList.push(fB.slider('arm2 angle', state, 'elbowAngle', -1.5, 1.5, 0.01));
  controlsList.push(fB.toggle('draw node local axes', state, 'debugAxes'));
  const hierarchyReadout = fB.text('');

  const fD = panel.folder('Part D · Curves');
  fD.note('Drag control points directly on the painting.');
  const kindSel = fD.select('family', ['bezier-c1', 'catmull-rom', 'bspline'], state.curveKind, (v) => {
    state.curveKind = v;
  });
  controlsList.push({ update() { kindSel.set(state.curveKind); } });
  controlsList.push(fD.toggle('show curve', state, 'showCurve'));
  controlsList.push(fD.toggle('show control polygon', state, 'showControlPolygon'));
  controlsList.push(fD.toggle('show de Casteljau', state, 'showDeCasteljau'));
  controlsList.push(fD.toggle('animate along curve', state, 'animateCurve'));
  const uSlider = fD.slider('parameter u', state, 'curveU', 0, 1, 0.005);
  controlsList.push(uSlider);
  fD.button('export curve.json', () => {
    const { segments, splinePoints } = buildCurveData();
    const json = curveToJSON({
      painting: 'kavunlu',
      kind: state.curveKind,
      aspect: painting.aspect || 1,
      segments,
      points: splinePoints,
    });
    downloadJSON(json, 'curve.json');
  });

  let animTime = 0;
  let activeDragIdx = -1;

  function pushSegment(arr, a, b, color) {
    arr.push(a[0], a[1], a[2], color[0], color[1], color[2]);
    arr.push(b[0], b[1], b[2], color[0], color[1], color[2]);
  }

  function pushPolyline(arr, pts, color) {
    for (let i = 0; i < pts.length - 1; i++) {
      pushSegment(arr, pts[i], pts[i + 1], color);
    }
  }

  function pushLocalAxes(arr, worldMat, len = 0.22) {
    const o = mat4.transformVec4(worldMat, [0, 0, 0, 1]);
    const x = mat4.transformVec4(worldMat, [len, 0, 0, 1]);
    const y = mat4.transformVec4(worldMat, [0, len, 0, 1]);
    const z = mat4.transformVec4(worldMat, [0, 0, len, 1]);
    pushSegment(arr, o, x, [0.95, 0.25, 0.20]);
    pushSegment(arr, o, y, [0.20, 0.85, 0.35]);
    pushSegment(arr, o, z, [0.25, 0.60, 0.98]);
  }

  function pushCameraFrustum(arr, cam, aspect) {
    const forward = vec3.normalize(vec3.sub(cam.target, cam.eye));
    let right = vec3.cross(forward, cam.up);
    if (vec3.length(right) < 1e-5) right = [1, 0, 0];
    else right = vec3.normalize(right);
    const up = vec3.cross(right, forward);

    const corner = (d, sx, sy) => {
      const hh = cam.projection === 'orthographic'
        ? cam.orthoHeight * 0.5
        : Math.tan(cam.fovY * 0.5) * d;
      const hw = hh * aspect;
      return vec3.add(
        vec3.add(cam.eye, vec3.scale(forward, d)),
        vec3.add(vec3.scale(right, sx * hw), vec3.scale(up, sy * hh))
      );
    };

    const nearCorners = [
      corner(cam.near, -1, -1),
      corner(cam.near,  1, -1),
      corner(cam.near,  1,  1),
      corner(cam.near, -1,  1),
    ];
    const farVis = Math.min(cam.far, 6.0);
    const farCorners = [
      corner(farVis, -1, -1),
      corner(farVis,  1, -1),
      corner(farVis,  1,  1),
      corner(farVis, -1,  1),
    ];

    const colNear = [0.98, 0.55, 0.20];
    const colFar  = [0.95, 0.78, 0.25];
    const colRay  = [0.85, 0.45, 0.20];

    for (let k = 0; k < 4; k++) {
      pushSegment(arr, nearCorners[k], nearCorners[(k + 1) % 4], colNear);
      pushSegment(arr, farCorners[k],  farCorners[(k + 1) % 4],  colFar);
      pushSegment(arr, nearCorners[k], farCorners[k], colRay);
      pushSegment(arr, cam.eye, nearCorners[k], colRay);
    }
    pushSegment(arr, cam.eye, cam.target, [0.95, 0.95, 0.95]);
  }

  return {
    state,

    pickControlPoint(ndc, viewProj) {
      let bestIdx = -1;
      let bestDist2 = 0.065 * 0.065;
      for (let i = 0; i < ctrlPts.length; i++) {
        const p = ctrlPts[i];
        const clip = mat4.transformVec4(viewProj, [p[0], p[1], p[2], 1]);
        if (clip[3] <= 0.001) continue;
        const cx = clip[0] / clip[3];
        const cy = clip[1] / clip[3];
        const d2 = (cx - ndc[0]) ** 2 + (cy - ndc[1]) ** 2;
        if (d2 < bestDist2) {
          bestDist2 = d2;
          bestIdx = i;
        }
      }
      activeDragIdx = bestIdx;
      return bestIdx >= 0;
    },

    dragControlPoint(ndc, camera, aspect) {
      if (activeDragIdx < 0) return false;
      const forward = vec3.normalize(vec3.sub(camera.target, camera.eye));
      let right = vec3.cross(forward, camera.up);
      right = vec3.length(right) < 1e-5 ? [1, 0, 0] : vec3.normalize(right);
      const up = vec3.cross(right, forward);

      let worldPos = null;
      if (camera.projection === 'orthographic') {
        const hh = camera.orthoHeight * 0.5;
        const hw = hh * aspect;
        const rayOrigin = vec3.add(
          camera.eye,
          vec3.add(vec3.scale(right, ndc[0] * hw), vec3.scale(up, ndc[1] * hh))
        );
        if (Math.abs(forward[2]) > 1e-5) {
          const t = (CURVE_Z - rayOrigin[2]) / forward[2];
          worldPos = vec3.add(rayOrigin, vec3.scale(forward, t));
        }
      } else {
        const tanHalf = Math.tan(camera.fovY * 0.5);
        const rayDir = vec3.normalize(
          vec3.add(
            forward,
            vec3.add(
              vec3.scale(right, ndc[0] * aspect * tanHalf),
              vec3.scale(up, ndc[1] * tanHalf)
            )
          )
        );
        if (Math.abs(rayDir[2]) > 1e-5) {
          const t = (CURVE_Z - camera.eye[2]) / rayDir[2];
          if (t > 0) worldPos = vec3.add(camera.eye, vec3.scale(rayDir, t));
        }
      }

      if (worldPos) {
        const idx = activeDragIdx;
        const dx = worldPos[0] - ctrlPts[idx][0];
        const dy = worldPos[1] - ctrlPts[idx][1];
        const isKnot = idx % 3 === 0;
        if (isKnot) {
          if (idx - 1 >= 0) {
            ctrlPts[idx - 1][0] += dx;
            ctrlPts[idx - 1][1] += dy;
          }
          if (idx + 1 < ctrlPts.length) {
            ctrlPts[idx + 1][0] += dx;
            ctrlPts[idx + 1][1] += dy;
          }
        }
        ctrlPts[idx] = [worldPos[0], worldPos[1], CURVE_Z];
        enforceC1(idx);
      }
      return true;
    },

    releaseControlPoint() {
      activeDragIdx = -1;
    },

    update(dt, time) {
      const T = mat4.translate(state.tx, state.ty, state.tz);
      const R = mat4.rotateZ(state.rz);
      const S = mat4.scale(state.sx, state.sy, 0.25);

      const trsMat = mat4.multiply(T, mat4.multiply(R, S));
      const srtMat = mat4.multiply(S, mat4.multiply(R, T));
      orderNode.local = state.trsOrder ? trsMat : srtMat;

      matrixReadout.set(
        `Active: ${state.trsOrder ? 'M = T · R · S' : 'M = S · R · T'}\n` +
        `--- M = T · R · S ---\n${mat4.format(trsMat)}\n` +
        `--- M = S · R · T ---\n${mat4.format(srtMat)}`
      );

      if (state.animate) animTime += dt * state.animSpeed;

      const baseYaw = state.baseYaw + Math.sin(animTime * 1.2) * 0.6;
      baseNode.local = mat4.multiply(
        mat4.translate(-0.55, -0.75, 0.35),
        mat4.rotateY(baseYaw)
      );

      const armZ = state.armAngle + Math.sin(animTime * 2.0) * 0.45;
      armNode.local = mat4.multiply(
        mat4.translate(0, 0.20, 0),
        mat4.rotateZ(armZ)
      );

      const elbowZ = state.elbowAngle + Math.cos(animTime * 2.5) * 0.55;
      forearmNode.local = mat4.multiply(
        mat4.translate(0, 0.48, 0),
        mat4.rotateZ(elbowZ)
      );

      const wristY = animTime * 2.2;
      handNode.local = mat4.multiply(
        mat4.translate(0, 0.36, 0),
        mat4.rotateY(wristY)
      );

      if (state.animateCurve) {
        state.curveU = (state.curveU + dt * 0.18) % 1;
        uSlider.update();
      }
      const { segments, splinePoints } = buildCurveData();
      const u = state.curveU;

      const nSeg = segments.length;
      const scaled = Math.max(0, Math.min(1, u)) * nSeg;
      const segIdx = Math.min(nSeg - 1, Math.floor(scaled));
      const localT = scaled - segIdx;

      let pos = curves.evalPiecewise(segments, u);
      let tan = curves.cubicBezierTangent(...segments[segIdx], localT);

      if (state.curveKind !== 'bezier-c1') {
        const numSpans = splinePoints.length - 3;
        const sc = Math.max(0, Math.min(1, u)) * numSpans;
        const idx = Math.min(numSpans - 1, Math.floor(sc));
        const tSpan = sc - idx;
        const fn = state.curveKind === 'catmull-rom' ? curves.catmullRom : curves.bspline;
        const pArgs = [splinePoints[idx], splinePoints[idx + 1], splinePoints[idx + 2], splinePoints[idx + 3]];
        pos = fn(...pArgs, tSpan);
        const eps = 1e-3;
        const pNext = fn(...pArgs, Math.min(1, tSpan + eps));
        tan = pos.map((v, i) => (pNext[i] - v) / eps);
      }

      const angleZ = Math.atan2(tan[1], tan[0]);
      runnerNode.local = mat4.multiply(
        mat4.translate(pos[0], pos[1], pos[2]),
        mat4.rotateZ(angleZ)
      );

      root.updateWorld();

      const handPos = [handNode.world[12], handNode.world[13], handNode.world[14]];
      hierarchyReadout.set(
        `root -> base -> arm1 -> arm2 -> hand\n` +
        `world(hand):\n${mat4.format(handNode.world)}\n` +
        `hand pos: (${handPos.map((x) => x.toFixed(2)).join(', ')})`
      );
    },

    draw(pass, viewProj, extra = {}) {
      pass.setPipeline(meshPipeline);
      pass.setVertexBuffer(0, cubeBuffer);

      for (const node of drawableNodes) {
        const model = mat4.multiply(node.world, node.shape);
        const mvp = mat4.multiply(viewProj, model);
        device.queue.writeBuffer(node.uniformBuffer, 0, mvp);
        device.queue.writeBuffer(node.uniformBuffer, 64, new Float32Array(node.color));
        pass.setBindGroup(0, node.bindGroup);
        pass.draw(36);
        renderer.countDraw(36);
      }

      const lines = [];
      const { segments, splinePoints } = buildCurveData();
      const u = state.curveU;
      const nSeg = segments.length;
      const scaled = Math.max(0, Math.min(1, u)) * nSeg;
      const segIdx = Math.min(nSeg - 1, Math.floor(scaled));
      const localT = scaled - segIdx;

      if (state.debugAxes) {
        pushLocalAxes(lines, root.world, 0.35);
        for (const node of hierarchyNodes) {
          pushLocalAxes(lines, node.world, 0.20);
        }
      }

      if (extra.showFrustum && extra.mainCamera) {
        pushCameraFrustum(lines, extra.mainCamera, extra.aspect || 1);
      }

      if (state.showControlPolygon) {
        if (state.curveKind === 'bezier-c1') {
          for (const seg of segments) pushPolyline(lines, seg, [0.60, 0.60, 0.68]);
        } else {
          pushPolyline(lines, splinePoints, [0.60, 0.60, 0.68]);
        }
        for (let i = 0; i < ctrlPts.length; i++) {
          const isKnot = i % 3 === 0;
          if (state.curveKind !== 'bezier-c1' && !isKnot && i !== 1 && i !== 5 && i !== 8) continue;
          const [cx, cy, cz] = ctrlPts[i];
          const r = isKnot ? 0.032 : 0.024;
          const col = isKnot ? [0.98, 0.45, 0.15] : [0.95, 0.95, 0.95];
          const marker = [
            [cx - r, cy - r, cz],
            [cx + r, cy - r, cz],
            [cx + r, cy + r, cz],
            [cx - r, cy + r, cz],
            [cx - r, cy - r, cz],
          ];
          pushPolyline(lines, marker, col);
        }
      }

      if (state.showCurve) {
        const sampled = [];
        const STEPS = 90;
        if (state.curveKind === 'bezier-c1') {
          for (let i = 0; i <= STEPS; i++) {
            sampled.push(curves.evalPiecewise(segments, i / STEPS));
          }
        } else {
          const fn = state.curveKind === 'catmull-rom' ? curves.catmullRom : curves.bspline;
          for (let s = 0; s < splinePoints.length - 3; s++) {
            for (let i = 0; i <= 25; i++) {
              sampled.push(fn(splinePoints[s], splinePoints[s + 1], splinePoints[s + 2], splinePoints[s + 3], i / 25));
            }
          }
        }
        pushPolyline(lines, sampled, [0.98, 0.82, 0.20]);
      }

      if (state.showDeCasteljau && state.curveKind === 'bezier-c1') {
        const lvls = curves.deCasteljau(segments[segIdx], localT);
        if (lvls[1]) pushPolyline(lines, lvls[1], [0.35, 0.75, 0.98]);
        if (lvls[2]) pushPolyline(lines, lvls[2], [0.35, 0.95, 0.45]);
      }

      const lineFloats = new Float32Array(lines);
      const lineVertexCount = Math.min(MAX_LINE_VERTS, Math.floor(lineFloats.length / 6));

      if (lineVertexCount > 0) {
        device.queue.writeBuffer(lineUniformBuffer, 0, viewProj);
        device.queue.writeBuffer(
          lineVertexBuffer,
          0,
          lineFloats.buffer,
          0,
          lineVertexCount * 6 * 4
        );
        pass.setPipeline(linePipeline);
        pass.setBindGroup(0, lineBindGroup);
        pass.setVertexBuffer(0, lineVertexBuffer);
        pass.draw(lineVertexCount);
        renderer.countDraw(lineVertexCount);
      }
    },

    reset() {
      Object.assign(state, DEFAULTS);
      ctrlPts = INITIAL_CONTROL_POINTS.map(([x, y]) => [x, y, CURVE_Z]);
      enforceC1(2);
      enforceC1(5);
      animTime = 0;
      for (const c of controlsList) c.update?.();
    },
  };
}
