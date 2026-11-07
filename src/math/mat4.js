/**
 * mat4 — 4×4 matrices for Parts A and C.
 *
 * CONVENTIONS (the tests check exactly these):
 *   • A matrix is a Float32Array(16) in COLUMN-MAJOR order — the layout WebGPU
 *     expects for a mat4x4f in a uniform buffer. Element (row r, column c)
 *     lives at index  c * 4 + r.  The translation of an affine matrix is
 *     therefore at indices 12, 13, 14.
 *   • Column vectors: a point p is transformed as  M · p.
 *     multiply(A, B) returns A·B, so B is applied FIRST.
 *   • Right-handed world space. Angles in RADIANS. A positive angle rotates
 *     counter-clockwise when you look down the axis towards the origin
 *     (rotateZ(π/2) takes +x to +y).
 *   • View space: the camera sits at the origin and looks down −z, +y is up.
 *   • Clip space is WebGPU's: after the divide by w, x and y are in [−1, 1]
 *     and z is in [0, 1] (near → 0, far → 1). NOT OpenGL's [−1, 1].
 *
 * No maths libraries (no gl-matrix, no Three.js). Tests: tests/mat4.test.js
 */
import { todo } from './todo.js';
import {sub, normalize, cross, dot, length} from './vec3.js'
/* ------------------------------------------------------------- Part A ---- */

/** The 4×4 identity. */
export function identity() { return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]); }

/** A · B (apply B first, then A). Must not modify a or b. */
export function multiply(a, b) { 
  const o = new Float32Array(16);
  for (let c = 0; c<4 ; c++){
    for(let r = 0; r<4; r++){
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[4*k + r] * b[4*c + k];
      o[4*c + r] = s;
    }
  }
  return o;
}

/** Translation by (tx, ty, tz). */
export function translate(tx, ty, tz) { return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, tx,ty,tz,1]); }

/** Rotation by `rad` about the x axis. */
export function rotateX(rad) { 
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return new Float32Array([
    1,0,0,0,
    0,c,s,0,
    0,-s,c,0,
    0,0,0,1
  ]);
}

/** Rotation by `rad` about the y axis. */
export function rotateY(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return new Float32Array([c,0,-s,0 ,0,1,0,0, s,0,c,0, 0,0,0,1]);
}

/** Rotation by `rad` about the z axis. */
export function rotateZ(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]);
}

/** Non-uniform scale by (sx, sy, sz). */
export function scale(sx, sy, sz) { return new Float32Array([sx,0,0,0, 0,sy,0,0, 0,0,sz,0, 0,0,0,1]); }

/** Mᵀ */
export function transpose(m) {
  return new Float32Array([m[0],m[4],m[8],m[12], m[1],m[5],m[9],m[13], m[2],m[6],m[10],m[14],m[3],m[7],m[11],m[15]]);
}

/**
 * Inverse of a RIGID transform M = T·R (rotation + translation only, no scale).
 * Do not write a general 4×4 inverse: use the structure (Week 3).
 */
export function invertRigid(m) { 
  const tx = m[12];
  const ty = m[13];
  const tz = m[14];
  const rt = new Float32Array([
  m[0], m[4], m[8],  0,
  m[1], m[5], m[9],  0,
  m[2], m[6], m[10], 0,
  0,0,0,1
  ]);
  return multiply(rt, translate(-tx, -ty, -tz));
}

/** M · v for a 4-component v = [x, y, z, w]; returns [x', y', z', w']. */
export function transformVec4(m, v) { 
  const [x,y,z,w] = v;
  return[
    m[0]*x + m[4]*y + m[8]*z  + m[12]*w,
    m[1]*x + m[5]*y + m[9]*z  + m[13]*w,
    m[2]*x + m[6]*y + m[10]*z + m[14]*w,
    m[3]*x + m[7]*y + m[11]*z + m[15]*w,
  ];
 }

/* ------------------------------------------------------------- Part C ---- */

/**
 * View matrix for a camera at `eye` looking at `target`, with `up` as the
 * approximate up direction. Build the camera basis with two cross products.
 * Must stay finite when `up` is parallel to the view direction — handle it.
 * eye, target, up: [x, y, z]
 */
export function lookAt(eye, target, up = [0,1,0]) {
  // w is backward vector of our camera 
  const w = normalize(sub(eye,target));
  // to find u (right vector of camera) take cross product of up and w
  let uRaw = cross(up,w);
  if(length(uRaw) < 1e-6){
    // if up and w is parallel to each other we need to use helper.
    const helper = Math.abs(w[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    uRaw = cross(helper, w);
  }
  const u = normalize(uRaw);
  // We will find the real Up axis of the camera by find a axis which is perpendicular to w(backward) and u(right) axises.
  const v = cross(w,u)
  return new Float32Array([
      u[0],v[0],w[0],0,
      u[1],v[1],w[1],0,
      u[2],v[2],w[2],0,
      -dot(u,eye), -dot(v,eye), -dot(w,eye), 1]);
  
}

/**
 * Perspective projection for WebGPU (depth z ∈ [0, 1]).
 * fovY: vertical field of view in radians; aspect = width / height;
 * near, far: positive distances along −z.
 */
export function perspective(fovY, aspect, near, far) {
  const f = 1/Math.tan(fovY/2);
  return new Float32Array([
    f/aspect,0,0,0,
    0,f,0,0,
    0,0,far/(near - far),-1,
    0,0,(near*far) / (near-far), 0,
  ]);
}

/**
 * Orthographic projection for WebGPU (depth z ∈ [0, 1]) of the box
 * x ∈ [left, right], y ∈ [bottom, top], z ∈ [−near, −far] in view space.
 */
export function orthographic(left, right, bottom, top, near, far) {
  const lr = 1/(right - left);
  const bt = 1/(top-bottom);
  const nf = 1/(near-far);
  return new Float32Array([
    2*lr, 0,0,0,
    0,2*bt,0,0,
    0,0,nf,0,
    -(right+left)*lr, -(top+bottom)*bt, near*nf,1,
  ]);
}

/* ------------------------------------------------- provided (not graded) - */

/**
 * Pretty-print a column-major matrix as four rows, for showing matrices on
 * screen (Part A asks you to display T·R·S and S·R·T).
 */
export function format(m, digits = 2) {
  if (!m) return '(none)';
  const w = digits + 4;
  let s = '';
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) s += (+m[c * 4 + r]).toFixed(digits).padStart(w);
    if (r < 3) s += '\n';
  }
  return s;
}
