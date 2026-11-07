import './ui/style.css';
import { initWebGPU, showFatal } from './render/gpu.js';
import { Renderer } from './render/renderer.js';
import { Painting } from './render/painting.js';
import { createCamera, viewProjection } from './scene/camera.js';
import { createScene } from './scene/scene.js';
import { createPanel } from './ui/panel.js';
import { Stats } from './ui/stats.js';
import { attachPointer } from './ui/input.js';
import { PAINTINGS, DEFAULT_PAINTING, paintingURL } from './config.js';
import * as mat4 from './math/mat4.js';

async function main() {
  const canvas = document.getElementById('gfx');
  const gpu = await initWebGPU(canvas);
  const renderer = new Renderer(gpu);
  const painting = new Painting(gpu);

  const params = new URLSearchParams(location.search);
  let current = PAINTINGS.find((p) => p.id === params.get('painting'))
    ?? PAINTINGS.find((p) => p.id === DEFAULT_PAINTING);
  await painting.load(paintingURL(current));

  const panelRoot = document.getElementById('panel');
  const panel = createPanel(panelRoot);
  const title = document.createElement('h1');
  title.textContent = 'CS405 · Project 1';
  panelRoot.appendChild(title);
  const stats = new Stats(panelRoot);

  const pf = panel.folder('Painting');
  pf.select('painting', PAINTINGS.map((p) => ({ value: p.id, label: `${p.artist} — ${p.title}` })), current.id,
    async (id) => {
      current = PAINTINGS.find((p) => p.id === id);
      await painting.load(paintingURL(current));
      history.replaceState(null, '', `?painting=${id}`);
    });

  const camera = createCamera();
  camera.near = 0.4;
  camera.far = 6.0;
  const orbit = { yaw: 0, pitch: 0, radius: 2.8 };

  const inspCamera = {
    eye: [3.8, 2.2, 4.2],
    target: [0, 0, 0.8],
    up: [0, 1, 0],
    fovY: Math.PI / 3.6,
    near: 0.1,
    far: 50,
    projection: 'perspective',
    orthoHeight: 4.0,
  };
  const camUI = { inspectionView: false };

  function syncCamera() {
    const cp = Math.cos(orbit.pitch);
    camera.eye = [
      camera.target[0] + orbit.radius * cp * Math.sin(orbit.yaw),
      camera.target[1] + orbit.radius * Math.sin(orbit.pitch),
      camera.target[2] + orbit.radius * cp * Math.cos(orbit.yaw),
    ];
  }
  syncCamera();

  const cf = panel.folder('Camera');
  const camStatus = cf.text('');
  const projSel = cf.select('projection', ['perspective', 'orthographic'], camera.projection, (v) => (camera.projection = v));
  const inspToggle = cf.toggle('inspection camera (frustum)', camUI, 'inspectionView');
  const fovSlider = cf.slider('fovY (rad)', camera, 'fovY', 0.25, 1.8, 0.01);
  const orthoSlider = cf.slider('ortho height', camera, 'orthoHeight', 0.8, 5.0, 0.05);
  const nearSlider = cf.slider('near', camera, 'near', 0.1, 2.0, 0.05);
  const farSlider = cf.slider('far', camera, 'far', 2.5, 15.0, 0.25);
  const presetSel = cf.select('preset view', ['front', 'angled', 'side', 'top'], 'front', (v) => {
    if (v === 'front')  Object.assign(orbit, { yaw: 0, pitch: 0, radius: 2.8 });
    if (v === 'angled') Object.assign(orbit, { yaw: 0.65, pitch: 0.35, radius: 3.0 });
    if (v === 'side')   Object.assign(orbit, { yaw: 1.25, pitch: 0.1, radius: 3.0 });
    if (v === 'top')    Object.assign(orbit, { yaw: 0, pitch: 1.57, radius: 3.2 });
    syncCamera();
  });
  const camReadout = cf.text('');

  const scene = createScene({ gpu, renderer, painting, panel });

  const vf = panel.folder('View');
  vf.button('reset', () => {
    Object.assign(camera, createCamera(), { near: 0.4, far: 6.0 });
    Object.assign(orbit, { yaw: 0, pitch: 0, radius: 2.8 });
    camUI.inspectionView = false;
    projSel.set(camera.projection);
    inspToggle.update();
    fovSlider.update();
    orthoSlider.update();
    nearSlider.update();
    farSlider.update();
    presetSel.set('front');
    syncCamera();
    scene.reset();
  });
  vf.note(gpu.encodeSRGB ? 'sRGB: encoded in shader (fallback)' : 'sRGB: canvas -srgb view');

  let currentVPMatrix = mat4.identity();
  let draggingPoint = false;

  attachPointer(canvas, {
    down(e) {
      if (!camUI.inspectionView && scene.pickControlPoint(e.ndc, currentVPMatrix)) {
        draggingPoint = true;
      } else {
        draggingPoint = false;
      }
    },
    drag(e) {
      const aspect = canvas.width / canvas.height;
      if (draggingPoint) {
        scene.dragControlPoint(e.ndc, camera, aspect);
        return;
      }
      orbit.yaw -= e.dx * 0.007;
      orbit.pitch = Math.max(-1.55, Math.min(1.55, orbit.pitch + e.dy * 0.007));
      syncCamera();
    },
    up() {
      draggingPoint = false;
      scene.releaseControlPoint();
    },
    wheel(e) {
      orbit.radius = Math.max(0.6, Math.min(12.0, orbit.radius * Math.exp(e.delta * 0.001)));
      camera.orthoHeight = orbit.radius * 0.8;
      orthoSlider.update();
      syncCamera();
    },
  });

  let last = performance.now();
  function frame(now) {
    stats.begin(now);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;

    scene.update(dt, now / 1000);

    const aspect = canvas.width / canvas.height;
    const activeCam = camUI.inspectionView ? inspCamera : camera;
    const vp = viewProjection(activeCam, aspect, painting.aspect);
    currentVPMatrix = vp.matrix;

    camStatus.set(vp.fallback
      ? `PLACEHOLDER view (no camera yet)\n${vp.missing}`
      : camUI.inspectionView
        ? `INSPECTION CAMERA (showing 1st camera frustum)`
        : `camera: P · V (${camera.projection})`);
    camStatus.el.classList.toggle('warn', vp.fallback);
    camReadout.set(
      `eye    ${camera.eye.map((x) => x.toFixed(2)).join(', ')}\n` +
      `target ${camera.target.map((x) => x.toFixed(2)).join(', ')}\n` +
      `fovY ${(camera.fovY * 180 / Math.PI).toFixed(1)}°  near ${camera.near.toFixed(2)}  far ${camera.far.toFixed(2)}`
    );

    const paintingMVP = vp.fallback ? vp.matrix : mat4.multiply(vp.matrix, painting.model);
    renderer.render((pass) => {
      painting.draw(pass, paintingMVP, renderer);
      scene.draw(pass, vp.matrix, {
        mainCamera: camera,
        aspect,
        showFrustum: camUI.inspectionView,
      });
    });

    stats.end(renderer.stats);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch((e) => {
  console.error(e);
  showFatal(e.message ?? String(e));
});
