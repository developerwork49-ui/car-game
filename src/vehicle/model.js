// Procedural car models built from extruded side profiles. No model files:
// every car is ~2-4k triangles generated at startup from a few numbers.
//
// Local frame: car faces -z, origin at the centre of gravity on the ground.
import { vehicleLibrary } from './vehicleLibrary.js';
import { vehicleMaterials, buildVehicleRig, vehicleTrafficGeometry } from './carAsset.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Profile parameters per body style, as fractions of length (f: -0.5 rear .. 0.5 front)
// and height (h: 0..1 of overall height).
const BODIES = {
  hatch: { noseH: 0.42, hoodH: 0.58, hoodF: 0.25, tailH: 0.62, tailF: -0.48, beltH: 0.6, wsF: 0.24, roofF: 0.06, roofR: -0.38, rwR: -0.47, roofH: 1.0, deckH: 0.62, clearance: 0.13 },
  sedan: { noseH: 0.4, hoodH: 0.56, hoodF: 0.25, tailH: 0.56, tailF: -0.47, beltH: 0.58, wsF: 0.2, roofF: 0.02, roofR: -0.2, rwR: -0.33, roofH: 1.0, deckH: 0.6, clearance: 0.12 },
  pickup: { noseH: 0.5, hoodH: 0.62, hoodF: 0.3, tailH: 0.6, tailF: -0.49, beltH: 0.62, wsF: 0.2, roofF: 0.1, roofR: -0.12, rwR: -0.14, roofH: 1.0, deckH: 0.6, clearance: 0.2, bed: true },
  muscle: { noseH: 0.44, hoodH: 0.55, hoodF: 0.32, tailH: 0.58, tailF: -0.48, beltH: 0.56, wsF: 0.12, roofF: -0.05, roofR: -0.25, rwR: -0.38, roofH: 1.0, deckH: 0.58, clearance: 0.11, scoop: true },
  coupe: { noseH: 0.3, hoodH: 0.46, hoodF: 0.32, tailH: 0.58, tailF: -0.48, beltH: 0.5, wsF: 0.16, roofF: -0.02, roofR: -0.18, rwR: -0.4, roofH: 1.0, deckH: 0.58, clearance: 0.1, spoiler: true },
  ev: { noseH: 0.42, hoodH: 0.54, hoodF: 0.3, tailH: 0.6, tailF: -0.48, beltH: 0.56, wsF: 0.24, roofF: 0.04, roofR: -0.26, rwR: -0.44, roofH: 1.0, deckH: 0.6, clearance: 0.13 },
  // Traffic-only shapes.
  van: { noseH: 0.42, hoodH: 0.5, hoodF: 0.38, tailH: 0.95, tailF: -0.5, beltH: 0.55, wsF: 0.34, roofF: 0.25, roofR: -0.49, rwR: -0.5, roofH: 1.0, deckH: 0.95, clearance: 0.16 },
  bus: { noseH: 0.3, hoodH: 0.32, hoodF: 0.49, tailH: 0.95, tailF: -0.5, beltH: 0.38, wsF: 0.48, roofF: 0.47, roofR: -0.49, rwR: -0.5, roofH: 1.0, deckH: 0.95, clearance: 0.1 },
  taxi: null,
};
BODIES.taxi = BODIES.sedan;

function lowerShape(b, L, H, wheelZs, R, lod = 0) {
  // Points along the silhouette, front-to-rear top then rear-to-front bottom with wheel arches.
  const P = (f, h) => new THREE.Vector2(f * L, h * H);
  const s = new THREE.Shape();
  const bottom = b.clearance * H + 0.04;
  s.moveTo(0.5 * L - 0.08, bottom);
  s.lineTo(0.5 * L, b.noseH * H * 0.55);
  s.quadraticCurveTo(0.5 * L + 0.02, b.noseH * H, 0.47 * L, b.noseH * H + 0.04);
  s.quadraticCurveTo(b.hoodF * L + 0.2, b.hoodH * H * 0.98, b.wsF * L, b.hoodH * H);
  // Beltline to rear deck.
  const rearDeckF = b.bed ? b.rwR : b.rwR;
  s.lineTo(rearDeckF * L, b.deckH * H);
  s.lineTo(b.tailF * L, b.tailH * H);
  s.quadraticCurveTo(-0.5 * L - 0.02, b.tailH * H * 0.9, -0.5 * L, b.tailH * H * 0.55);
  s.lineTo(-0.5 * L + 0.06, bottom);
  // Bottom edge with wheel arch cut-outs (rear then front).
  const arch = R + 0.07;
  const zs = [...wheelZs].sort((p, q) => p - q);
  for (const wz of zs) {
    s.lineTo(wz - arch, bottom);
    if (lod) {
      // Low-detail arch: three straight segments.
      s.lineTo(wz - arch, R);
      s.lineTo(wz - arch * 0.55, R + arch * 0.85);
      s.lineTo(wz + arch * 0.55, R + arch * 0.85);
      s.lineTo(wz + arch, R);
    } else s.absarc(wz, R, arch, Math.PI, 0, true);
    // absarc ends at (wz+arch, R); drop back to the sill.
    s.lineTo(wz + arch, bottom);
  }
  s.lineTo(0.5 * L - 0.08, bottom);
  return s;
  void P;
}

function polyShape(points) {
  const s = new THREE.Shape();
  s.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) s.lineTo(points[i][0], points[i][1]);
  s.closePath();
  return s;
}

// Extrude a side profile (in f/y) across the car's width and orient it so
// profile +f maps to -z (forward).
function extrudeProfile(shape, width, bevel = 0.06, curveSegments = 8, bevelSegments = 2) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, width - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
    curveSegments,
  });
  geo.translate(0, 0, -(width - bevel * 2) / 2);
  // Map: shape x (f) -> -z, shape y -> y, extrude z -> x.
  geo.rotateY(Math.PI / 2);
  return geo;
}

function boxAt(w, h, d, x, y, z) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

// Thin bar from profile point A to B ([f, y], f forward) at lateral x.
// Profile f maps to world z = -f.
function pillar(x, a, b, thick, depth) {
  const dz = -(b[0] - a[0]);
  const dy = b[1] - a[1];
  const len = Math.hypot(dz, dy);
  const g = new THREE.BoxGeometry(depth, len, thick);
  g.rotateX(Math.atan2(dz, dy));
  g.translate(x, (a[1] + b[1]) / 2, -(a[0] + b[0]) / 2);
  return g;
}

/**
 * Build the parts of a car.
 * Returns { paint, glass, trim, chrome, tire, rim, headlight, taillight, wheels:[{x,y,z,front}], dims }
 * Each value is a BufferGeometry in the car's local frame.
 */
export function buildCarParts(bodyName, dims, opts = {}) {
  const b = BODIES[bodyName] || BODIES.sedan;
  const L = dims.length;
  const H = dims.height;
  const W = dims.width;
  const R = dims.wheelR;
  const wb = dims.wheelbase;
  // Wheel positions along the profile axis (f, metres): body centred on wheelbase.
  const frontF = wb / 2;
  const rearF = -wb / 2;
  const zOffset = opts.zOffset || 0; // shift so origin = CG

  const paint = [];
  const glass = [];
  const trim = [];
  const chrome = [];
  const head = [];
  const tail = [];

  // Lower body.
  const lod = opts.lod || 0;
  const lower = extrudeProfile(lowerShape(b, L, H, [rearF, frontF], R, lod), W, lod ? 0.06 : 0.08, lod ? 3 : 10, lod ? 1 : 2);
  paint.push(lower);

  // Greenhouse (glass) - narrower for tumblehome.
  const beltY = b.beltH * H;
  const roofY = b.roofH * H;
  const gW = W * 0.84;
  const gh = polyShape([
    [b.wsF * L, beltY - 0.02],
    [b.roofF * L, roofY - 0.03],
    [b.roofR * L, roofY - 0.03],
    [b.rwR * L, b.bed ? beltY - 0.02 : Math.max(beltY, b.deckH * H) - 0.02],
  ]);
  glass.push(extrudeProfile(gh, gW, lod ? 0 : 0.04, 1, 1));
  // Roof cap in body colour.
  const capInset = 0.06;
  const roofCap = polyShape([
    [b.roofF * L + capInset, roofY - 0.06],
    [b.roofF * L - 0.02, roofY + 0.015],
    [b.roofR * L + 0.02, roofY + 0.015],
    [b.roofR * L - capInset, roofY - 0.06],
  ]);
  paint.push(extrudeProfile(roofCap, gW + 0.02, lod ? 0 : 0.03, 1, 1));
  // Pillars (A, B, C) both sides.
  const px = gW / 2 + 0.005;
  const aBase = [b.wsF * L, beltY];
  const aTop = [b.roofF * L, roofY - 0.02];
  const cBase = [b.rwR * L, b.bed ? beltY : Math.max(beltY, b.deckH * H)];
  const cTop = [b.roofR * L, roofY - 0.02];
  const midF = (b.roofF + b.roofR) / 2 * L;
  for (const sx of [-1, 1]) {
    paint.push(pillar(sx * px, [aBase[0], aBase[1]], [aTop[0], aTop[1]], 0.09, 0.06));
    paint.push(pillar(sx * px, [cBase[0], cBase[1]], [cTop[0], cTop[1]], bodyName === 'bus' || bodyName === 'van' ? 0.12 : 0.16, 0.06));
    if (L > 3.6 && bodyName !== 'bus') paint.push(pillar(sx * px, [midF, beltY], [midF, roofY - 0.02], 0.1, 0.06));
  }

  // Pickup bed: walls + dark liner.
  if (b.bed) {
    const bedF0 = b.rwR * L - 0.05;
    const bedF1 = b.tailF * L + 0.05;
    const bedLen = bedF0 - bedF1;
    const bedTop = b.deckH * H;
    trim.push(boxAt(W * 0.86, 0.04, bedLen, 0, bedTop + 0.005, -(bedF0 + bedF1) / 2));
    for (const sx of [-1, 1]) paint.push(boxAt(0.08, 0.16, bedLen, sx * (W / 2 - 0.06), bedTop + 0.08, -(bedF0 + bedF1) / 2));
    paint.push(boxAt(W - 0.04, 0.16, 0.08, 0, bedTop + 0.08, -bedF1));
  }

  // Bumpers, grille, sills.
  const noseZ = -(0.5 * L);
  const tailZ = 0.5 * L;
  trim.push(boxAt(W * 0.96, 0.16, 0.14, 0, b.clearance * H + 0.12, noseZ + 0.05));
  trim.push(boxAt(W * 0.96, 0.16, 0.14, 0, b.clearance * H + 0.14, tailZ - 0.05));
  trim.push(boxAt(W * 0.5, b.noseH * H * 0.32, 0.06, 0, b.noseH * H * 0.62, noseZ - 0.005));
  trim.push(boxAt(W * 0.98, 0.07, (frontF - rearF) - R * 2.3, 0, b.clearance * H + 0.05, -(frontF + rearF) / 2));
  // Hood scoop / spoiler accents.
  if (b.scoop) paint.push(boxAt(W * 0.28, 0.08, L * 0.18, 0, b.hoodH * H + 0.02, -(b.hoodF * L - 0.25)));
  if (b.spoiler) {
    paint.push(boxAt(W * 0.9, 0.04, 0.32, 0, b.tailH * H + 0.18, tailZ - 0.3));
    trim.push(boxAt(0.06, 0.16, 0.12, -W * 0.3, b.tailH * H + 0.09, tailZ - 0.3));
    trim.push(boxAt(0.06, 0.16, 0.12, W * 0.3, b.tailH * H + 0.09, tailZ - 0.3));
  }
  // Mirrors.
  for (const sx of [-1, 1]) {
    paint.push(boxAt(0.18, 0.1, 0.14, sx * (W / 2 + 0.06), beltY + 0.08, -(b.wsF * L) + 0.12));
  }
  // Lights.
  const lightY = b.noseH * H * 0.82;
  for (const sx of [-1, 1]) {
    head.push(boxAt(W * 0.2, 0.09, 0.06, sx * W * 0.33, lightY, noseZ + 0.03));
    tail.push(boxAt(W * 0.22, 0.08, 0.06, sx * W * 0.34, b.tailH * H * 0.82, tailZ - 0.02));
  }
  // Plates.
  chrome.push(boxAt(0.5, 0.12, 0.02, 0, b.clearance * H + 0.3, tailZ + 0.0));
  if (!lod) {
    // Front plate.
    chrome.push(boxAt(0.46, 0.11, 0.02, 0, b.clearance * H + 0.22, noseZ - 0.04));
    for (const sx of [-1, 1]) {
      const sideX = sx * (W / 2 + 0.006);
      // Chrome beltline strip under the side windows.
      const f0 = b.wsF * L - 0.05;
      const f1 = (b.bed ? b.rwR : b.rwR) * L + 0.05;
      chrome.push(boxAt(0.012, 0.025, f0 - f1, sideX, beltY - 0.035, -(f0 + f1) / 2));
      // Door seams (front door leading edge, B-pillar line, rear door / quarter).
      const sill = b.clearance * H + 0.09;
      const seamH = beltY - 0.06 - sill;
      const seams = L > 4.2 && bodyName !== 'coupe' && bodyName !== 'muscle' ? [b.wsF * L - 0.15, midF, b.rwR * L + 0.12] : [b.wsF * L - 0.15, b.rwR * L + 0.25];
      for (const f of seams) trim.push(boxAt(0.01, seamH, 0.02, sideX, sill + seamH / 2, -f));
      // Door handles.
      const handles = seams.length === 3 ? [midF + 0.25, b.rwR * L + 0.45] : [(b.wsF * L + b.rwR * L) / 2 - 0.2];
      for (const f of handles) chrome.push(boxAt(0.03, 0.035, 0.16, sideX + sx * 0.012, beltY - 0.14, -f));
    }
  }
  // Exhaust.
  if (!opts.electric) {
    const ex = new THREE.CylinderGeometry(0.045, 0.045, 0.2, 8);
    ex.rotateX(Math.PI / 2);
    ex.translate(W * 0.28, b.clearance * H + 0.08, tailZ + 0.02);
    chrome.push(ex);
  }

  const shift = (arr) => arr.map((g) => g.translate(0, 0, zOffset));
  const merge = (arr) => (arr.length ? mergeGeometries(shift(arr).map(clean), false) : null);

  const wheels = [];
  for (const [f, front] of [[frontF, true], [rearF, false]]) {
    for (const sx of [-1, 1]) wheels.push({ x: sx * (dims.track / 2), y: R, z: -f + zOffset, front, side: sx });
  }
  return {
    paint: merge(paint),
    glass: merge(glass),
    trim: merge(trim),
    chrome: merge(chrome),
    headlight: merge(head),
    taillight: merge(tail),
    wheels,
    exhaust: new THREE.Vector3(W * 0.28, b.clearance * H + 0.08, tailZ + 0.15 + zOffset),
    tailZ: tailZ + zOffset,
    noseZ: noseZ + zOffset,
    lightY,
    cabin: { beltY, roofY, wsZ: -(b.wsF * L) + zOffset, roofFZ: -(b.roofF * L) + zOffset, roofRZ: -(b.roofR * L) + zOffset, width: W },
  };
}

// Normalise attributes so geometries from different generators merge.
function clean(g) {
  const geo = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(geo.attributes)) if (!['position', 'normal'].includes(k)) geo.deleteAttribute(k);
  return geo;
}

export function wheelGeometry(R, width, detailed = true, seg = 10) {
  const tire = new THREE.CylinderGeometry(R, R, width, detailed ? 18 : seg, 1);
  tire.rotateZ(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(R * 0.64, R * 0.64, width + 0.015, detailed ? 14 : 6, 1, !detailed);
  rim.rotateZ(Math.PI / 2);
  const parts = { tire: clean(tire), rim: clean(rim) };
  if (detailed) {
    const spokes = [];
    for (let k = 0; k < 5; k++) {
      const s = new THREE.BoxGeometry(0.03, R * 1.1, 0.07);
      s.rotateX((k / 5) * Math.PI * 2);
      s.translate(width / 2 + 0.012, 0, 0);
      const cs = clean(s);
      spokes.push(cs);
      spokes.push(cs.clone().translate(-width - 0.024, 0, 0));
    }
    const hub = new THREE.CylinderGeometry(R * 0.18, R * 0.18, width + 0.04, 8);
    hub.rotateZ(Math.PI / 2);
    spokes.push(clean(hub));
    parts.spokes = mergeGeometries(spokes, false);
  }
  return parts;
}

// ---------------- materials ----------------
export function carMaterials(envMap) {
  return {
    paint: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.32, roughness: 0.26, envMap, envMapIntensity: 1.45 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x1c2a36, metalness: 0.55, roughness: 0.06, envMap, envMapIntensity: 1.6 }),
    trim: new THREE.MeshLambertMaterial({ color: 0x15171a }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xd8d8d8, metalness: 1, roughness: 0.25, envMap }),
    tire: new THREE.MeshLambertMaterial({ color: 0x161616 }),
    rim: new THREE.MeshStandardMaterial({ color: 0xbfc3c8, metalness: 0.9, roughness: 0.3, envMap }),
    headlight: new THREE.MeshBasicMaterial({ color: 0xfff6e0, toneMapped: false }),
    taillight: new THREE.MeshBasicMaterial({ color: 0x7a0a0a, toneMapped: false }),
  };
}

/**
 * Detailed player car as a THREE.Group with handles for animation.
 */
export function buildPlayerCar(spec, color, envMap, opts = {}) {
  const prep = vehicleLibrary.player.get(spec.id);
  if (prep) return buildAssetPlayerCar(prep, spec, color, envMap, opts);
  const zOffset = (spec.b - spec.a) / 2;
  const parts = buildCarParts(spec.body, spec.dims, { zOffset, electric: spec.electric });
  const mats = carMaterials(envMap);
  mats.paint.color.setHex(color);
  const root = new THREE.Group();
  const body = new THREE.Group(); // pitches/rolls on suspension
  root.add(body);
  for (const k of ['paint', 'glass', 'trim', 'chrome', 'headlight', 'taillight']) {
    if (!parts[k]) continue;
    const m = new THREE.Mesh(parts[k], mats[k]);
    m.castShadow = k === 'paint' || k === 'glass';
    body.add(m);
  }
  const wg = wheelGeometry(spec.dims.wheelR, 0.24, true);
  const wheels = [];
  for (const w of parts.wheels) {
    const pivot = new THREE.Group(); // steering
    pivot.position.set(w.x, w.y, w.z);
    const spin = new THREE.Group(); // rolling
    pivot.add(spin);
    spin.add(new THREE.Mesh(wg.tire, mats.tire));
    spin.add(new THREE.Mesh(wg.rim, mats.rim));
    spin.add(new THREE.Mesh(wg.spokes, mats.rim));
    root.add(pivot);
    wheels.push({ pivot, spin, front: w.front, baseY: w.y, side: w.side });
  }
  // Interior (only shown in the cockpit camera).
  const interior = buildInterior(parts.cabin, spec);
  interior.group.visible = false;
  body.add(interior.group);

  // Blob contact shadow (works even when shadow maps are off).
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(spec.dims.width * 1.25, spec.dims.length * 1.15), blobMaterial());
  blob.rotation.x = -Math.PI / 2;
  blob.position.set(0, 0.03, zOffset);
  blob.renderOrder = 1;
  root.add(blob);
  return { root, body, wheels, mats, parts, zOffset, interior };
}

/** Player car from a prepared CC0 model (see carAsset.js). */
function buildAssetPlayerCar(prep, spec, color, envMap, opts) {
  // The flagship always gets clear-coat metallic paint, whatever the preset.
  const mats = vehicleMaterials(envMap, color, { clearcoat: !!opts.clearcoat || !!spec.premium });
  if (spec.premium) {
    mats.paint.metalness = 0.62;
    mats.paint.roughness = 0.2;
  }
  const rig = buildVehicleRig(prep, mats);
  const { root, body, wheels } = rig;
  const met = prep.metrics;
  if (spec.premium) addHyperKit(body, prep, envMap);
  const interior = buildInterior(met.cabin, spec, { paint: mats.paint });
  interior.group.visible = false;
  body.add(interior.group);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(met.width * 1.2, met.length * 1.1), blobMaterial());
  blob.rotation.x = -Math.PI / 2;
  blob.position.set(0, 0.03, (met.noseZ + met.tailZ) / 2);
  blob.renderOrder = 1;
  root.add(blob);
  const parts = { noseZ: met.noseZ, tailZ: met.tailZ, lightY: met.lightY, exhaust: met.exhaust, cabin: met.cabin };
  return { root, body, wheels, mats, parts, zOffset: 0, interior, asset: true };
}

/**
 * Flagship aero kit on top of the CC0 body: carbon rear wing with endplates,
 * front splitter, side skirts, rear diffuser and an LED light blade. Sized
 * from the prepared body so it sits on any wedge-shaped supercar model.
 */
function addHyperKit(body, prep, envMap) {
  const met = prep.metrics;
  const pos = prep.geoms.paint ? prep.geoms.paint.attributes.position : null;
  let deckY = met.height * 0.7;
  if (pos) {
    deckY = 0;
    for (let i = 0; i < pos.count; i++) if (pos.getZ(i) > met.tailZ - 0.5) deckY = Math.max(deckY, pos.getY(i));
  }
  const w = met.width;
  const carbon = new THREE.MeshStandardMaterial({ color: 0x15171b, metalness: 0.55, roughness: 0.32, envMap, envMapIntensity: 1.1 });
  const led = new THREE.MeshStandardMaterial({ color: 0x400404, emissive: 0xff2a1a, emissiveIntensity: 2.2 });
  const kit = new THREE.Group();
  kit.name = 'hyper-kit';
  const box = (sx, sy, sz, x, y, z, mat = carbon, rx = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(x, y, z);
    m.rotation.x = rx;
    m.castShadow = true;
    kit.add(m);
    return m;
  };
  const wingZ = met.tailZ - 0.3;
  const wingY = deckY + 0.17;
  box(w * 0.8, 0.03, 0.3, 0, wingY, wingZ, carbon, -0.08); // main plane
  box(w * 0.78, 0.022, 0.1, 0, wingY + 0.04, wingZ + 0.15, carbon, -0.35); // gurney flap
  for (const sx of [-1, 1]) {
    box(0.02, 0.15, 0.36, sx * w * 0.4, wingY + 0.01, wingZ + 0.03); // endplates
    box(0.03, 0.18, 0.06, sx * w * 0.2, deckY + 0.08, wingZ - 0.02); // uprights
    box(0.035, 0.05, met.length * 0.4, sx * (w / 2 - 0.05), 0.15, (met.noseZ + met.tailZ) / 2); // side skirts
  }
  box(w * 0.84, 0.025, 0.2, 0, 0.12, met.noseZ + 0.12); // front splitter
  box(w * 0.74, 0.04, 0.34, 0, 0.17, met.tailZ - 0.12, carbon, 0.22); // diffuser
  for (const fx of [-0.3, -0.1, 0.1, 0.3]) box(0.02, 0.12, 0.3, fx * w, 0.17, met.tailZ - 0.14); // diffuser fins
  box(w * 0.72, 0.022, 0.03, 0, met.lightY + 0.06, met.tailZ - 0.005, led); // LED light blade
  body.add(kit);
}

// Dashboard, instrument binnacle with a live needle, and a steering wheel.
function buildInterior(cabin, spec, opts = {}) {
  // Laid out around the driver's eye point so it works for any body shape.
  const group = new THREE.Group();
  const W = cabin.width;
  const driverX = -W * 0.22;
  const eyeY = Math.min(cabin.roofY - 0.13, cabin.beltY + 0.3);
  const wsZ = cabin.wsZ;
  const eyeZ = wsZ + 0.98;
  const dashTop = cabin.beltY - 0.03;
  const leather = new THREE.MeshStandardMaterial({ color: 0x4a443c, roughness: 0.7, metalness: 0, emissive: 0x0c0b0a });
  const plastic = new THREE.MeshStandardMaterial({ color: 0x33363c, roughness: 0.55, metalness: 0.05, emissive: 0x08090a });
  const soft = new THREE.MeshStandardMaterial({ color: 0x6a655c, roughness: 0.9, emissive: 0x111010 });
  const satin = new THREE.MeshStandardMaterial({ color: 0x8a8d93, roughness: 0.35, metalness: 0.8 });
  const box = (w, h, d, x, y, z, mat, rx = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.x = rx;
    group.add(m);
    return m;
  };
  // Headliner and door cards hide the body shell's inner faces.
  const roofLen = cabin.roofRZ - cabin.roofFZ + 0.4;
  box(W * 0.9, 0.02, roofLen, 0, cabin.roofY - 0.05, (cabin.roofFZ + cabin.roofRZ) / 2, soft);
  for (const sx of [-1, 1]) {
    box(0.05, 0.42, eyeZ + 0.9 - wsZ, sx * (W / 2 - 0.06), dashTop - 0.2, (wsZ + eyeZ + 0.9) / 2, plastic);
    box(0.07, 0.05, 0.4, sx * (W / 2 - 0.08), dashTop - 0.02, eyeZ - 0.05, satin); // door handle trim
  }
  // Dashboard: top slab sloping to the windscreen, lower fascia.
  const dashDepth = eyeZ - 0.62 - wsZ;
  box(W * 0.94, 0.06, dashDepth, 0, dashTop - 0.03, wsZ + dashDepth / 2, plastic, 0.08);
  box(W * 0.94, 0.3, 0.08, 0, dashTop - 0.2, wsZ + dashDepth, plastic);
  // Centre console + stack with a glowing screen.
  box(0.26, 0.3, 0.9, 0, dashTop - 0.38, eyeZ - 0.2, plastic);
  box(0.24, 0.32, 0.06, 0, dashTop - 0.16, wsZ + dashDepth + 0.02, plastic, -0.25);
  const screen = box(0.2, 0.12, 0.01, 0, dashTop - 0.1, wsZ + dashDepth + 0.055, new THREE.MeshBasicMaterial({ color: 0x1a3a5a }), -0.25);
  screen.material.color.setRGB(0.12, 0.3, 0.5);
  // Seats (driver mostly out of view, passenger seat visible to the side).
  for (const sx of [-1, 1]) {
    const x = sx * Math.abs(driverX);
    box(0.5, 0.12, 0.5, x, dashTop - 0.48, eyeZ + 0.1, leather);
    box(0.5, 0.62, 0.12, x, dashTop - 0.12, eyeZ + 0.38, leather, -0.18);
    box(0.28, 0.2, 0.1, x, dashTop + 0.3, eyeZ + 0.46, leather, -0.18);
  }
  // Gauge binnacle with canvas faces and live needles.
  const binZ = eyeZ - 0.72;
  box(0.5, 0.07, 0.2, driverX, dashTop + 0.05, binZ - 0.04, plastic);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0c0d10';
  ctx.fillRect(0, 0, 256, 128);
  for (const [cx, label] of [[72, spec.electric ? 'kW' : 'RPM'], [184, 'KM/H']]) {
    ctx.strokeStyle = '#3a3d46';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, 70, 46, Math.PI * 0.75, Math.PI * 2.25);
    ctx.stroke();
    ctx.strokeStyle = '#ffb454';
    ctx.lineWidth = 2;
    for (let k = 0; k <= 10; k++) {
      const a = Math.PI * 0.75 + (k / 10) * Math.PI * 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 38, 70 + Math.sin(a) * 38);
      ctx.lineTo(cx + Math.cos(a) * 46, 70 + Math.sin(a) * 46);
      ctx.stroke();
    }
    ctx.fillStyle = '#c8c4bc';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, 104);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.2), new THREE.MeshBasicMaterial({ map: tex }));
  face.position.set(driverX, dashTop - 0.02, binZ + 0.07);
  face.rotation.x = -0.25;
  group.add(face);
  const needleGeo = new THREE.BoxGeometry(0.006, 0.07, 0.004).translate(0, 0.035, 0);
  const needleMat = new THREE.MeshBasicMaterial({ color: 0xff5a3a });
  const needles = [];
  for (const ox of [-0.0965, 0.0935]) {
    const n = new THREE.Mesh(needleGeo, needleMat);
    n.position.set(ox, -0.006, 0.003);
    face.add(n);
    needles.push(n);
  }
  // Steering column + wheel (rim, three spokes, boss), tilted towards the driver.
  const wheelPivot = new THREE.Group();
  wheelPivot.position.set(driverX, eyeY - 0.36, eyeZ - 0.5);
  wheelPivot.rotation.x = -0.42;
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.32, 10).rotateX(Math.PI / 2).translate(0, 0, -0.18), plastic);
  wheelPivot.add(col);
  const wheel = new THREE.Group();
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.02, 8, 32), leather));
  for (const a of [0, Math.PI, -Math.PI / 2]) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.028, 0.018), satin);
    sp.position.set(Math.cos(a) * 0.1, Math.sin(a) * 0.1, 0);
    sp.rotation.z = a;
    wheel.add(sp);
  }
  wheel.add(new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.045, 14).rotateX(Math.PI / 2), plastic));
  wheelPivot.add(wheel);
  group.add(wheelPivot);
  // Mirrors: rear-view inside, door mirrors outside (housings in body colour).
  const mirrorMat = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 1, roughness: 0.05 });
  const rv = new THREE.Group();
  rv.position.set(0, cabin.roofY - 0.085, wsZ + 0.42);
  const rvBody = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.03), plastic);
  const rvGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.048), mirrorMat);
  rvGlass.position.z = 0.019;
  rv.add(rvBody, rvGlass);
  rv.rotation.y = -0.12;
  group.add(rv);
  for (const sx of [-1, 1]) {
    const m = new THREE.Group();
    m.position.set(sx * (W / 2 + 0.07), dashTop + 0.08, wsZ + 0.12);
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.11, 0.08), opts.paint || plastic);
    const glassM = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.09), mirrorMat);
    glassM.position.z = 0.041;
    m.add(housing, glassM);
    m.rotation.y = sx * 0.25;
    group.add(m);
  }
  return {
    group,
    wheel,
    needles,
    head: new THREE.Vector3(driverX, eyeY, eyeZ),
  };
}

let blobMat = null;
export function blobMaterial() {
  if (blobMat) return blobMat;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,0.75)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  blobMat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  return blobMat;
}

/**
 * Single merged geometry for instanced traffic: body parts white (tinted per
 * instance), glass dark, tyres black, lights coloured. Wheels baked in.
 */
export function buildTrafficGeometry(body, dims, near = false) {
  if (near) {
    const np = vehicleLibrary.trafficNear.get(body);
    return np ? { geometry: vehicleTrafficGeometry(np, { keepPaint: body === 'police' }), parts: null, asset: true } : { geometry: null, asset: false };
  }
  const prep = vehicleLibrary.traffic.get(body);
  if (prep) return { geometry: vehicleTrafficGeometry(prep, { keepPaint: body === 'police' }), parts: null, asset: true };
  const parts = buildCarParts(body === 'police' ? 'sedan' : body, dims, { zOffset: 0, lod: 1 });
  const col = (g, hex) => {
    const c = new THREE.Color(hex);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  };
  const list = [col(parts.paint, 0xffffff), col(parts.glass, 0x10161e), col(parts.trim, 0x1a1c20)];
  if (parts.chrome) list.push(col(parts.chrome, 0x9a9a9a));
  list.push(col(parts.headlight, 0xf0eee0), col(parts.taillight, 0x8a1010));
  const wg = wheelGeometry(dims.wheelR, 0.22, false, 8);
  for (const w of parts.wheels) {
    list.push(col(wg.tire.clone().translate(w.x, w.y, w.z), 0x141414));
    list.push(col(wg.rim.clone().translate(w.x, w.y, w.z), 0x8a8d92));
  }
  const g = mergeGeometries(list, false);
  g.computeBoundingSphere();
  return { geometry: g, parts };
}
