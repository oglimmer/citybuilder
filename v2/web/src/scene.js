// 3D board: building models from assets/manifest.json, boxes where a model is missing.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadModels, modelId } from './models.js';

// house type 1 (villa) .. 10 (ghetto tower)
const HOUSE_HEIGHT = [0, 0.5, 0.6, 0.6, 0.8, 1.4, 0.35, 2.2, 4, 1.6, 4];
const HOUSE_COLOR = [0, 0xf2d16b, 0xe8b86d, 0xd9a273, 0xc98f6b, 0xb07a62, 0xa9b38f, 0x8f9ba6, 0x76828f, 0x8a7f7a, 0x5d5654];
const SHOP_COLOR = { 1: 0xe4572e, 2: 0x5fb34a, 3: 0x3c7ddb, 4: 0xb05fd6, 5: 0x23b5b5, 6: 0xf0f0f0, 7: 0x2b2b2b };
export const PLAYER_COLOR = [0xff4d6d, 0x4dabff, 0xffd84d, 0x6bff8f, 0xff9f4d, 0xc77dff, 0x4dfff0, 0xffffff];

const box = new THREE.BoxGeometry(0.86, 1, 0.86);
box.translate(0, 0.5, 0); // origin at the bottom
const plate = new THREE.BoxGeometry(0.96, 0.06, 0.96);
const mats = new Map();
const mat = color => {
  if (!mats.has(color)) mats.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
  return mats.get(color);
};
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
  g.position.set(f.x, 0, f.y);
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
  scene.add(board);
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

  renderer.setAnimationLoop(() => {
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
