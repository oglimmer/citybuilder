// 3D board: building models from assets/manifest.json, boxes where a model is missing.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadModels, modelId, FOOTPRINT } from './models.js';

// house type 1 (villa) .. 10 (ghetto tower)
const HOUSE_HEIGHT = [0, 0.5, 0.6, 0.6, 0.8, 1.4, 0.35, 2.2, 4, 1.6, 4];
const HOUSE_COLOR = [0, 0xf2d16b, 0xe8b86d, 0xd9a273, 0xc98f6b, 0xb07a62, 0xa9b38f, 0x8f9ba6, 0x76828f, 0x8a7f7a, 0x5d5654];
const SHOP_COLOR = { 1: 0xe4572e, 2: 0x5fb34a, 3: 0x3c7ddb, 4: 0xb05fd6, 5: 0x23b5b5, 6: 0xf0f0f0, 7: 0x2b2b2b };
export const PLAYER_COLOR = [0xff4d6d, 0x4dabff, 0xffd84d, 0x6bff8f, 0xff9f4d, 0xc77dff, 0x4dfff0, 0xffffff];

const box = new THREE.BoxGeometry(0.86, 1, 0.86);
box.translate(0, 0.5, 0); // origin at the bottom
const plate = new THREE.BoxGeometry(0.96, 0.06, 0.96);
// Blocks are 3x3 lots. Streets run between blocks, so every lot touches one (the center lot would not: it stays empty).
const STREET = 0.6;
const pos = v => v + STREET * Math.floor(v / 3);
const flats = new Map(); // shared geometry: build() runs on every update
const flat = (size, color, y) => {
  if (!flats.has(size)) flats.set(size, new THREE.PlaneGeometry(size, size));
  const m = new THREE.Mesh(flats.get(size), mat(color));
  m.rotation.x = -Math.PI / 2;
  m.position.y = y;
  m.receiveShadow = true;
  return m;
};
const mats = new Map();
const mat = color => {
  if (!mats.has(color)) mats.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
  return mats.get(color);
};

// ---- streets ----
const center = b => pos(b * 3 + 1); // middle of block b
const line = i => center(i) - 1.5 - STREET / 2; // middle of the street before block i
// Some crossings get zebra stripes and traffic lights. Hash, so the same crossings keep them on every redraw.
const busy = (ix, iz) => (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) % 4 === 0;
const unit = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const dummy = new THREE.Object3D();
// One mesh for many flat marks: [x, z, width, depth]
function marks(list, color, y) {
  const m = new THREE.InstancedMesh(unit, mat(color), list.length);
  list.forEach(([x, z, w, d], i) => {
    dummy.position.set(x, y, z);
    dummy.scale.set(w, 1, d);
    dummy.updateMatrix();
    m.setMatrixAt(i, dummy.matrix);
  });
  m.receiveShadow = true;
  return m;
}
const lamp = color => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.8 });
const LAMPS = [[lamp(0xff4d4d), 0.57], [lamp(0xffc93c), 0.51], [lamp(0x4dff88), 0.45]];
const poleGeo = new THREE.CylinderGeometry(0.018, 0.022, 0.42).translate(0, 0.21, 0);
const headGeo = new THREE.BoxGeometry(0.07, 0.2, 0.07);
const bulbGeo = new THREE.SphereGeometry(0.022, 8, 6);
const trunkGeo = new THREE.CylinderGeometry(0.03, 0.04, 0.14).translate(0, 0.07, 0);
const crownGeo = new THREE.SphereGeometry(0.2, 12, 8);
const solid = (geo, material, x, y, z) => {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
};

function trafficLight(x, z, sx, sz) {
  const g = new THREE.Group();
  g.add(solid(poleGeo, mat(0x3d4a45), 0, 0, 0), solid(headGeo, mat(0x2f3437), 0, 0.51, 0));
  for (const [m, y] of LAMPS) g.add(solid(bulbGeo, m, sx * 0.036, y, sz * 0.036)); // lamps face the crossing
  g.position.set(x, 0, z);
  return g;
}

// Returns the street map: crossing "ix:iz" -> crossings it connects to.
function drawStreets(group, fields) {
  const roads = new Map();
  const link = (a, b) => {
    for (const [p, q] of [[a, b], [b, a]]) roads.set(p, [...(roads.get(p) || []), q]);
  };
  const blocks = new Set(fields.map(f => `${Math.floor(f.x / 3)}:${Math.floor(f.y / 3)}`));
  const segs = new Set();
  const dashes = [], zebra = [];
  // A street piece along one side of a block; a and b say if the crossings at its two ends are busy.
  const seg = (cx, cz, alongX, a, b) => {
    const put = (list, u, v, lu, lv) => list.push(alongX ? [cx + u, cz + v, lu, lv] : [cx + v, cz + u, lv, lu]);
    for (let i = -2; i <= 2; i++) put(dashes, i * 0.5, 0, 0.22, 0.035);
    for (const [s, on] of [[-1, a], [1, b]]) {
      if (on) for (let i = -2; i <= 2; i++) put(zebra, s * 1.33, i * 0.11, 0.22, 0.06);
    }
  };
  for (const b of blocks) {
    const [bx, bz] = b.split(':').map(Number);
    const cx = center(bx), cz = center(bz);
    group.add(flat(3 + 2 * STREET, 0x4f535a, 0.004)); // a full street on each side, also where no block is next door yet
    group.add(flat(3, 0xe3d9c6, 0.01)); // sidewalk
    group.add(flat(0.9, 0x8cc26a, 0.016)); // the empty center lot is a little park
    for (const m of group.children.slice(-3)) m.position.set(cx, m.position.y, cz);
    group.add(solid(trunkGeo, mat(0x8a5a3b), cx, 0, cz), solid(crownGeo, mat(0x5fae4e), cx, 0.3, cz));
    for (const iz of [bz, bz + 1]) {
      if (!segs.has(`h${bx}:${iz}`)) {
        segs.add(`h${bx}:${iz}`);
        seg(cx, line(iz), true, busy(bx, iz), busy(bx + 1, iz));
        link(`${bx}:${iz}`, `${bx + 1}:${iz}`);
      }
    }
    for (const ix of [bx, bx + 1]) {
      if (!segs.has(`v${ix}:${bz}`)) {
        segs.add(`v${ix}:${bz}`);
        seg(line(ix), cz, false, busy(ix, bz), busy(ix, bz + 1));
        link(`${ix}:${bz}`, `${ix}:${bz + 1}`);
      }
    }
    for (const s of [-1, 1]) { // lights on two opposite corners of a busy crossing
      if (busy(bx + (s > 0), bz + (s > 0))) group.add(trafficLight(cx + s * 1.38, cz + s * 1.38, s, s));
    }
  }
  group.add(marks(dashes, 0xffd166, 0.008), marks(zebra, 0xffffff, 0.009));
  return roads;
}

// ---- cars: drive at random from crossing to crossing, on the right lane ----
const CARS = ['car_1', 'car_2', 'car_3'];
const CAR_LENGTH = 0.36;
const CAR_SPEED = 0.7; // units per second
const LANE = STREET / 4;
const node = k => k.split(':').map(Number).map(line);
const carBody = new THREE.BoxGeometry(0.16, 0.09, CAR_LENGTH).translate(0, 0.07, 0);
const CAR_COLORS = [0xe4572e, 0xffd166, 0x7fb7e6];

function makeCar(models, i) {
  const tpl = models.get(CARS[i % CARS.length]);
  if (!tpl) return solid(carBody, mat(CAR_COLORS[i % CAR_COLORS.length]), 0, 0, 0); // no model yet: a box
  const m = tpl.clone();
  m.scale.multiplyScalar(CAR_LENGTH / FOOTPRINT); // fit() made it FOOTPRINT long
  const g = new THREE.Group();
  g.add(m);
  return g;
}

// Next crossing: any street but the one we came from, unless it is a dead end.
function nextStop(roads, from, at) {
  const out = roads.get(at) || [];
  const ways = out.length > 1 ? out.filter(k => k !== from) : out;
  return ways[Math.floor(Math.random() * ways.length)];
}

function drive(car, roads, dt) {
  car.t += (dt * CAR_SPEED) / (3 + STREET);
  while (car.t >= 1) {
    car.t -= 1;
    [car.from, car.to] = [car.to, nextStop(roads, car.from, car.to)];
  }
  const [ax, az] = node(car.from), [bx, bz] = node(car.to);
  const dx = Math.sign(bx - ax), dz = Math.sign(bz - az);
  // right lane: right of the driving direction is (-dz, dx)
  car.mesh.position.set(ax + (bx - ax) * car.t - dz * LANE, 0.01, az + (bz - az) * car.t + dx * LANE);
  car.mesh.rotation.y = Math.atan2(dx, dz);
}
// A glowing copy of a material, shared by every mesh that uses the same base material.
const glows = new Map();
const glow = (base, emissive) => {
  if (!emissive) return base;
  const key = `${base.uuid}:${emissive}`;
  if (!glows.has(key)) {
    const m = base.clone();
    m.emissive = new THREE.Color(emissive);
    glows.set(key, m);
  }
  return glows.get(key);
};

export const MODES = ['Buildings', 'Population', 'Local level'];
const tmp = new THREE.Color();
// House color per view mode: 0 house type, 1 population (pale -> purple), 2 local level (red -> green).
function houseColor(f, mode) {
  if (mode === 1) return tmp.setHSL(0.78, 0.6, 0.85 - 0.6 * Math.sqrt(Math.min(f.pop / 240, 1))).getHex();
  if (mode === 2) return tmp.setHSL(0.33 * Math.min(Math.max((f.localLevel + 100) / 400, 0), 1), 0.7, 0.5).getHex();
  return HOUSE_COLOR[f.houseType];
}

function makeMesh(f, mode, models) {
  const g = new THREE.Group();
  // The data views color houses, so they stay boxes there.
  const model = !(mode && f.type === 0) && models.get(modelId(f));
  if (model) {
    const m = model.clone();
    if (f.owner >= 0) { // owner color shows as a rim around the model's lot
      const rim = new THREE.Mesh(plate, mat(PLAYER_COLOR[f.owner % PLAYER_COLOR.length]));
      rim.position.y = 0.03;
      g.add(rim);
      m.position.y = 0.06;
    }
    g.add(m);
  } else {
    let h, color;
    if (f.type === -1) { h = 0.15; color = 0x777777; }
    else if (f.type === 0) { h = HOUSE_HEIGHT[f.houseType]; color = houseColor(f, mode); }
    else { h = f.type === 6 ? 1.1 : 0.8; color = SHOP_COLOR[f.type]; }
    const m = new THREE.Mesh(box, mat(color));
    m.scale.y = h;
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    if (f.owner >= 0) {
      const cap = new THREE.Mesh(plate, mat(PLAYER_COLOR[f.owner % PLAYER_COLOR.length]));
      cap.position.y = h + 0.03;
      g.add(cap);
    }
  }
  g.position.set(pos(f.x), 0, pos(f.y));
  g.traverse(o => { o.userData.field = f; if (o.isMesh) o.userData.baseMat = o.material; });
  return g;
}

export function createScene(canvas, { onClick, onHover }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xbfd8e8);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
  camera.position.set(4, 16, 22);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(4, 0, 4);
  controls.maxPolarAngle = Math.PI * 0.45;
  controls.enableDamping = true;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x667755, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(20, 30, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40 });
  scene.add(sun, sun.target);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), mat(0x9bb07a));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.01;
  ground.receiveShadow = true;
  scene.add(ground);

  const board = new THREE.Group();
  const streets = new THREE.Group(); // not in board, so clicks pass to the lots
  const traffic = new THREE.Group();
  scene.add(board, streets, traffic);
  let roads = new Map();
  let cars = [];
  let carModels = null; // the models map the cars were made with
  const byKey = new Map(); // "x:y" -> building group
  let fields = [];
  let models = new Map();
  loadModels().then(m => { models = m; build(); });
  let mode = 0;
  let targets = new Set();
  let range = 0; // range of the card being placed
  let inRange = new Set(); // lots the card would reach from the hovered target
  let hovered = null;
  // Glow by swapping in an emissive copy of the building's materials.
  const paint = key => {
    const emissive = key === hovered ? 0x666666 : inRange.has(key) ? 0x1f4f99 : targets.has(key) ? 0x997700 : 0;
    byKey.get(key)?.traverse(o => { if (o.isMesh) o.material = glow(o.userData.baseMat, emissive); });
  };
  const paintAll = () => { for (const k of byKey.keys()) paint(k); };
  const setHover = (key, force = false) => {
    if (key === hovered && !force) return;
    hovered = key;
    inRange = new Set();
    if (key && targets.has(key) && range > 0) {
      const [x, y] = key.split(':').map(Number);
      for (let dx = -range; dx <= range; dx++) {
        for (let dy = -range; dy <= range; dy++) inRange.add(`${x + dx}:${y + dy}`);
      }
    }
    paintAll();
  };
  const build = () => {
    board.clear();
    byKey.clear();
    streets.traverse(o => { if (o.isInstancedMesh) o.dispose(); });
    streets.clear();
    roads = drawStreets(streets, fields);
    // Streets only grow, so cars keep driving. Remake them once the models have loaded.
    if (carModels !== models) { traffic.clear(); cars = []; carModels = models; }
    const keys = [...roads.keys()];
    const want = Math.min(12, Math.ceil(keys.length / 4));
    while (cars.length < want) {
      const from = keys[Math.floor(Math.random() * keys.length)];
      const car = { mesh: makeCar(models, cars.length), from, to: nextStop(roads, null, from), t: Math.random() };
      traffic.add(car.mesh);
      cars.push(car);
    }
    for (const f of fields) {
      const g = makeMesh(f, mode, models);
      byKey.set(`${f.x}:${f.y}`, g);
      board.add(g);
    }
    paintAll();
  };

  function resize() {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pick = e => {
    ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.intersectObjects(board.children, true)[0]?.object.userData.field ?? null;
  };
  canvas.addEventListener('pointermove', e => {
    const f = pick(e);
    setHover(f && `${f.x}:${f.y}`);
    onHover(f, e);
  });
  canvas.addEventListener('pointerleave', e => { setHover(null); onHover(null, e); });
  let down = null; // tell a click from a camera drag
  canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', e => {
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) {
      const f = pick(e);
      if (f) onClick(f);
    }
    down = null;
  });

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1); // a hidden tab must not make cars jump
    for (const c of cars) drive(c, roads, dt);
    controls.update();
    renderer.render(scene, camera);
  });

  return {
    setFields(list) { fields = list; build(); },
    setMode(m) { mode = m; build(); },
    // list: [[x, y]] lots the card may go on; r: how far the card reaches from there
    setTargets(list, r = 0) {
      targets = new Set(list.map(([x, y]) => `${x}:${y}`));
      range = r;
      setHover(hovered, true);
    },
  };
}
