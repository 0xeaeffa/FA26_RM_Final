import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import GUI from 'three/addons/libs/lil-gui.module.min.js';

/* ---------------- Config ---------------- */
const MODEL_PATH = './public/tomato_plant.glb';
const LEAF_NAME = /_L\d+$/i; // tested first
const SWAY_NAME = /stem/i; // other nodes that sway
const LEAF_NORMAL_LOCAL = new THREE.Vector3(0, 1, 0); // leaf face normal in leaf-local space (press D to check)

const rad = THREE.MathUtils.degToRad;
const LEAF_MAX_ANGLE = rad(70); // max tilt away from rest pose
const LEAF_WEIGHT = 0.9; // 1 = leaf fully faces sun (within max angle)
const SWAY_AMPLITUDE = 0.03; // radians per node (stacks down the hierarchy)
const SWAY_SPEED = 0.8;
const FRAME = 1.15; // view padding around the sun sphere
const EL_MIN = rad(5),
  EL_MAX = rad(89);

/* ---------------- Setup ---------------- */
const $ = (id) => document.getElementById(id);
const status = $('status');

const renderer = new THREE.WebGLRenderer({
  canvas: $('canvas'),
  antialias: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // update shadows once per frame, not once per view

const scene = new THREE.Scene();
const mkCam = () => new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
const views = [
  { el: $('view-main'), cam: mkCam() },
  { el: $('view-top'), cam: mkCam() },
  { el: $('view-side'), cam: mkCam() },
];
const [mainView, topView, sideView] = views;

const sun = { az: rad(45), el: rad(50), dir: new THREE.Vector3() };
const center = new THREE.Vector3(),
  size = new THREE.Vector3();
const box = new THREE.Box3();
let maxDim = 1, // max dimension my ass
  R = 1; // R = radius of the sun sphere
let ready = false,
  sunLight,
  marker,
  line,
  sunSphere,
  model,
  ground,
  backdrop,
  baseDim, // plant size at load; helpers scale relative to this
  gui,
  guiShown = true;
const leaves = [],
  swayers = [];
const swayInput = $('sway');

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
}
window.addEventListener('resize', resize);
resize();

/* ---------------- Load model ---------------- */
new GLTFLoader().load(
  MODEL_PATH,
  (gltf) => {
    init(gltf.scene);
    status.hidden = true;
    ready = true;
  },
  undefined,
  (err) => {
    console.error(err);
    status.textContent = `Could not load ${MODEL_PATH}.`;
  },
);

function init(loaded) {
  scene.background = new THREE.Color(0xf0f0f0);
  model = loaded;
  scene.add(model);
  measure();
  baseDim = maxDim;
  sunSphere = new THREE.Sphere(center, R);

  model.rotation.set(0, 100, 0);
  const plantMat = new THREE.MeshStandardMaterial({
    color: 0x688F5E,
    roughness: 0.5,
  });

  // const boxBounds = new THREE.Box3Helper(box, 0xff0000);
  // scene.add(boxBounds);

  // Sort nodes into leaves and swaying parts. Check the console for your node names.
  const names = [];
  model.traverse((o) => {
    o.material = plantMat;
    if (o === model) return;

    names.push(o.name);

    if (o.isMesh) o.castShadow = o.receiveShadow = true;
    if (LEAF_NAME.test(o.name)) {
      if (leaves.some((l) => l.obj === o.parent)) return;
      o.traverse((m) => {
        if (m.isMesh) m.material.side = THREE.DoubleSide;
      });
      leaves.push({
        obj: o,
        rest: o.quaternion.clone(),
        speed: 2 + Math.random() * 2,
      });
    } else if (SWAY_NAME.test(o.name)) {
      swayers.push({
        obj: o,
        rest: o.quaternion.clone(),
        p: Array.from({ length: 4 }, () => Math.random() * 6.283),
      });
    }
  });
  console.log(
    `Leaves: ${leaves.length}, swaying parts: ${swayers.length}\nNodes:`,
    names,
  );

  // Ground and lighting
  const backdropMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, //0x3a4658
    roughness: 1,
  });
  ground = new THREE.Mesh(
    new THREE.PlaneGeometry(maxDim * 8, maxDim * 8),
    backdropMat,
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(maxDim * 8, maxDim * 8),
    backdropMat,
  );
  // backdrop.rotation.y = Math.PI / 2;
  backdrop.receiveShadow = true;
  backdrop.layers.set(1);
  sideView.cam.layers.enable(1);
  scene.add(backdrop);

  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(
    new RoomEnvironment(),
    0.04,
  ).texture;
  scene.environmentIntensity = 0.4;

  sunLight = new THREE.DirectionalLight(0xfff2dd, 3);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.bias = -0.0004;
  scene.add(sunLight, sunLight.target);

  // Sun indicator (visible in all three views)
  marker = new THREE.Mesh(
    new THREE.SphereGeometry(maxDim * 0.03),
    new THREE.MeshBasicMaterial({ color: 0xffd54a }),
  );
  line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([center, center]),
    new THREE.LineBasicMaterial({ color: 0xffd54a }),
  );
  line.frustumCulled = false;
  scene.add(marker, line);

  refit(); // positions ground, backdrop, shadow frustum and the three cameras
  applySun(true);
  // buildGUI();
}

/* ---------------- Measuring and re-framing (runs again when the GUI changes the model) ---------------- */
const UP = new THREE.Vector3(0, 1, 0);

function measure() {
  model.updateMatrixWorld(true);
  box.setFromObject(model);
  box.getCenter(center);
  box.getSize(size);
  maxDim = Math.max(size.x, size.y, size.z);
  R = maxDim * 0.8;
  if (sunSphere) sunSphere.radius = R;
}

function refit() {
  measure();
  const k = maxDim / baseDim;
  ground.scale.setScalar(k);
  ground.position.set(center.x, box.min.y, center.z);
  backdrop.scale.setScalar(k);
  backdrop.position.set(center.x, center.y, center.z - R * 2);
  marker.scale.setScalar(k);
  const sc = sunLight.shadow.camera;
  Object.assign(sc, {
    left: -maxDim,
    right: maxDim,
    top: maxDim,
    bottom: -maxDim,
    near: R * 0.5,
    far: R * 6,
  });
  sc.updateProjectionMatrix();
  sunLight.shadow.normalBias = maxDim * 0.01;
  sunLight.target.position.copy(center);
  place(mainView.cam, new THREE.Vector3(1, 1, 1).normalize(), UP);
  place(topView.cam, new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1));
  place(sideView.cam, new THREE.Vector3(1, 0, 0), UP);

  mainView.cam.zoom = 1.9;
  topView.cam.zoom = 1.8;
  topView.cam.rotation.z = rad(90);

  sideView.cam.zoom = 2.2;
  sideView.cam.setViewOffset(
    renderer.domElement.clientWidth,
    renderer.domElement.clientHeight,
    0,
    -80,
    renderer.domElement.clientWidth,
    renderer.domElement.clientHeight,
  );

  applySun(false);
}

function place(cam, dir, up) {
  cam.up.copy(up);
  cam.position.copy(center).addScaledVector(dir, R * 6);
  cam.near = R * 0.5;
  cam.far = R * 12;
  cam.lookAt(center);
}
function fit(cam, rect) {
  const aspect = rect.width / rect.height,
    ext = R * FRAME;
  const h = aspect >= 1 ? ext : ext / aspect,
    w = h * aspect;
  Object.assign(cam, { left: -w, right: w, top: h, bottom: -h });
  cam.updateProjectionMatrix();
}

/* ---------------- Debug GUI (lil-gui, bundled with three.js examples) ---------------- */
function buildGUI() {
  gui = new GUI({ title: 'Plant debug (G to hide)' });

  // Transform
  const T = { scale: 1, rotX: 0, rotY: 0, rotZ: 0 };
  const applyT = () => {
    model.scale.setScalar(T.scale);
    model.rotation.set(rad(T.rotX), rad(T.rotY), rad(T.rotZ));
    refit();
  };
  const ft = gui.addFolder('Transform');
  ft.add(T, 'scale', 0.1, 5, 0.01).onChange(applyT);
  ft.add(T, 'rotX', -180, 180, 1).name('rotate X (deg)').onChange(applyT);
  ft.add(T, 'rotY', -180, 180, 1).name('rotate Y (deg)').onChange(applyT);
  ft.add(T, 'rotZ', -180, 180, 1).name('rotate Z (deg)').onChange(applyT);
  ft.add(
    {
      reset() {
        Object.assign(T, { scale: 1, rotX: 0, rotY: 0, rotZ: 0 });
        ft.controllersRecursive().forEach((c) => c.updateDisplay());
        applyT();
      },
    },
    'reset',
  ).name('Reset transform');

  // Materials: optional override for leaves and for everything else (stems)
  const groups = {
    leaves: {
      meshes: [],
      p: { override: false, color: '#4caf50', roughness: 0.6, metalness: 0 },
      mat: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }),
    },
    stems: {
      meshes: [],
      p: { override: false, color: '#6b8e3a', roughness: 0.8, metalness: 0 },
      mat: new THREE.MeshStandardMaterial(),
    },
  };
  const isLeaf = (m) => {
    for (let o = m; o && o !== model; o = o.parent)
      if (LEAF_NAME.test(o.name)) return true;
    return false;
  };
  model.traverse((m) => {
    if (!m.isMesh) return;
    m.userData.origMat = m.material;
    (isLeaf(m) ? groups.leaves : groups.stems).meshes.push(m);
  });

  let wire = false;
  const applyMat = () => {
    for (const g of Object.values(groups)) {
      g.mat.color.set(g.p.color);
      g.mat.roughness = g.p.roughness;
      g.mat.metalness = g.p.metalness;
      g.mat.wireframe = wire;
      for (const m of g.meshes) {
        m.userData.origMat.wireframe = wire;
        m.material = g.p.override ? g.mat : m.userData.origMat;
      }
    }
  };

  const fm = gui.addFolder('Material');
  for (const [name, g] of Object.entries(groups)) {
    const f = fm.addFolder(name === 'leaves' ? 'Leaves' : 'Stems');
    f.add(g.p, 'override').name('override material').onChange(applyMat);
    f.addColor(g.p, 'color').onChange(applyMat);
    f.add(g.p, 'roughness', 0, 1, 0.01).onChange(applyMat);
    f.add(g.p, 'metalness', 0, 1, 0.01).onChange(applyMat);
  }
  fm.add({ wireframe: false }, 'wireframe').onChange((v) => {
    wire = v;
    applyMat();
  });
  applyMat();
}

/* ---------------- Sun control ---------------- */
function applySun(syncUI) {
  sun.dir.set(
    Math.cos(sun.el) * Math.sin(sun.az),
    Math.sin(sun.el),
    Math.cos(sun.el) * Math.cos(sun.az),
  );
  sunLight.position.copy(center).addScaledVector(sun.dir, R * 3);
  marker.position.copy(center).addScaledVector(sun.dir, R);
  const p = line.geometry.attributes.position;
  p.setXYZ(0, center.x, center.y, center.z);
  p.setXYZ(1, marker.position.x, marker.position.y, marker.position.z);
  p.needsUpdate = true;
  if (syncUI) {
    $('az').value = ((THREE.MathUtils.radToDeg(sun.az) % 360) + 360) % 360;
    $('el').value = THREE.MathUtils.radToDeg(sun.el);
  }
}

const raycaster = new THREE.Raycaster();
const _p = new THREE.Vector3(),
  _ndc = new THREE.Vector2();
let dragging = false;

function dragSun(e) {
  const r = mainView.el.getBoundingClientRect();
  _ndc.set(
    ((e.clientX - r.left) / r.width) * 2 - 1,
    -(((e.clientY - r.top) / r.height) * 2 - 1),
  );
  raycaster.setFromCamera(_ndc, mainView.cam);
  // Hit the sun sphere; if the cursor is off its silhouette, use the closest point instead.
  if (!raycaster.ray.intersectSphere(sunSphere, _p))
    raycaster.ray.closestPointToPoint(center, _p);
  _p.sub(center).normalize();
  sun.el = THREE.MathUtils.clamp(Math.asin(_p.y), EL_MIN, EL_MAX);
  sun.az = Math.atan2(_p.x, _p.z);
  applySun(true);
}

const mainEl = mainView.el;
mainEl.addEventListener('pointerdown', (e) => {
  if (!ready || e.target.closest('#controls')) return;
  dragging = true;
  mainEl.setPointerCapture(e.pointerId);
  dragSun(e);
});
mainEl.addEventListener('pointermove', (e) => {
  if (dragging) dragSun(e);
});
['pointerup', 'pointercancel'].forEach((t) =>
  mainEl.addEventListener(t, () => {
    dragging = false;
  }),
);

$('az').addEventListener('input', (e) => {
  sun.az = rad(+e.target.value);
  if (ready) applySun(false);
});
$('el').addEventListener('input', (e) => {
  sun.el = rad(+e.target.value);
  if (ready) applySun(false);
});

let axesOn = false;
window.addEventListener('keydown', (e) => {
  if (!ready || e.target.closest?.('.lil-gui')) return; // ignore keys typed into the GUI
  const k = e.key;
  if (k === 'r' || k === 'R') {
    sun.az = rad(45);
    sun.el = rad(50);
  } else if (k === 'd' || k === 'D') toggleAxes();
  else if (k === 'g' || k === 'G') {
    guiShown = !guiShown;
    gui.show(guiShown);
    return;
  } else return;
  applySun(true);
});
function toggleAxes() {
  // debug
  axesOn = !axesOn;
  for (const l of leaves) {
    if (!l.axes) {
      l.axes = new THREE.AxesHelper(1);
      l.axes.scale.setScalar((maxDim * 0.05) / l.obj.scale.x);
      l.obj.add(l.axes);
    }
    l.axes.visible = axesOn;
  }
}

/* ---------------- Animation ---------------- */
const _e = new THREE.Euler(),
  _q = new THREE.Quaternion(),
  _pq = new THREE.Quaternion();
const _restW = new THREE.Quaternion(),
  _delta = new THREE.Quaternion(),
  _tgt = new THREE.Quaternion();
const _local = new THREE.Quaternion(),
  _n = new THREE.Vector3();

function animate(dt, time) {
  // 1) Sway: small noise-driven rotations in each node's parent space. Rotations stack down the hierarchy.
  const t = time * SWAY_SPEED,
    amp = SWAY_AMPLITUDE * +swayInput.value;
  for (const s of swayers) {
    const x =
      (Math.sin(t + s.p[0]) * 0.6 + Math.sin(t * 2.3 + s.p[1]) * 0.4) * amp;
    const z =
      (Math.sin(t * 0.9 + s.p[2]) * 0.6 + Math.sin(t * 2.1 + s.p[3]) * 0.4) *
      amp;
    _q.setFromEuler(_e.set(x, 0, z));
    s.obj.quaternion.multiplyQuaternions(_q, s.rest);
  }
  // 2) Leaves: tilt the leaf normal toward the sun, limited and eased. Runs after sway so they combine.
  for (const l of leaves) {
    const o = l.obj;
    o.parent.getWorldQuaternion(_pq);
    _restW.copy(_pq).multiply(l.rest);
    _n.copy(LEAF_NORMAL_LOCAL).applyQuaternion(_restW);
    if (_n.dot(sun.dir) < 0) _n.negate(); // leaves are two-sided: use whichever face is nearer
    const angle = _n.angleTo(sun.dir);
    _delta.setFromUnitVectors(_n, sun.dir);
    const f =
      angle > 1e-4 ? Math.min(1, LEAF_MAX_ANGLE / angle) * LEAF_WEIGHT : 0;
    _tgt.set(0, 0, 0, 1).slerp(_delta, f).multiply(_restW);
    _local.copy(_pq).invert().multiply(_tgt);
    o.quaternion.slerp(_local, 1 - Math.exp(-dt * l.speed));
  }
}

/* ---------------- Render loop: one canvas, three viewports ---------------- */
let last = performance.now(),
  time = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  time += dt;

  renderer.setScissorTest(false);
  renderer.setClearColor(0x0e1116);
  renderer.clear();

  if (ready) {
    animate(dt, time);
    renderer.shadowMap.needsUpdate = true;
  }

  renderer.setScissorTest(true);
  renderer.setClearColor(0x1b2330);
  for (const v of views) {
    const r = v.el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const y = window.innerHeight - r.bottom;
    renderer.setViewport(r.left, y, r.width, r.height);
    renderer.setScissor(r.left, y, r.width, r.height);
    if (ready) fit(v.cam, r);
    renderer.render(scene, v.cam);
  }
}
requestAnimationFrame(frame);
