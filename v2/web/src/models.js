// Loads the building models listed in assets/manifest.json (written by pipeline/optimize.ts).
// A missing or broken model is skipped: the board draws a box for it instead.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import manifest from '../assets/manifest.json';

const urls = import.meta.glob('../assets/models/*.glb', { query: '?url', import: 'default', eager: true });

export const FOOTPRINT = 0.92; // a model fills this much of its 1x1 lot

// Tripo puts the model's front on +X; the camera looks from +Z.
const YAW = -Math.PI / 2;

// Scale to the lot, center it, stand it on y = 0.
function fit(root) {
  root.rotation.y = YAW;
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const s = FOOTPRINT / Math.max(size.x, size.z);
  const center = box.getCenter(new THREE.Vector3());
  const wrap = new THREE.Group();
  root.position.set(-center.x, -box.min.y, -center.z);
  wrap.add(root);
  wrap.scale.setScalar(s);
  wrap.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  return wrap;
}

/** Map of model id -> fitted template. Clone it with template.clone() (shares geometry and materials). */
export async function loadModels() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const out = new Map();
  await Promise.all(Object.entries(manifest).map(async ([id, m]) => {
    const url = urls[`../assets/${m.file}`];
    if (!url) return console.warn(`model ${id}: ${m.file} not found`);
    try {
      out.set(id, fit((await loader.loadAsync(url)).scene));
    } catch (e) {
      console.warn(`model ${id} failed`, e);
    }
  }));
  return out;
}

const HOUSE = [null, 'house_1_villa', 'house_2_large', 'house_3_two_family', 'house_4_row', 'house_5_apartment',
  'house_6_bungalow', 'house_7_small_tower', 'house_8_large_tower', 'house_9_charity', 'house_10_ghetto'];
const SHOP = { 1: 'shop_food', 2: 'shop_groceries', 3: 'shop_clothing', 4: 'shop_jewelry', 5: 'shop_electronics', 7: 'shop_criminal' };
const PUBLIC = { 600: 'public_police', 601: 'public_hospital', 602: 'public_fire' };

// Test switch: ?villa in the URL draws every house as the villa (to see the 10k-tris model en masse).
const ALL_VILLA = new URLSearchParams(location.search).has('villa');

/** The model id for a board field. */
export function modelId(f) {
  if (f.type === -1) return 'construction';
  if (f.type === 0) return ALL_VILLA ? 'house_1_villa' : HOUSE[f.houseType];
  if (f.type === 6) return PUBLIC[f.card?.no];
  return SHOP[f.type];
}
