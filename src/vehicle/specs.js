// Vehicle line-up. Each car has its own mass, engine, gearing, grip and
// sound character so they genuinely feel different on the road.
//
// a/b: CG to front/rear axle (m).  torque: peak engine torque (Nm).
// grip: tyre friction coefficient.  drag: 0.5*rho*Cd*A.  brake: max brake force (N).

export const CARS = [
  {
    id: 'pip',
    name: 'Pip',
    maker: 'Kestrel',
    blurb: 'A cheerful city hatchback. Nimble, forgiving, and happy to squeeze through traffic.',
    class: 'Compact',
    price: 0,
    body: 'hatch',
    dims: { length: 3.85, width: 1.74, height: 1.48, wheelbase: 2.45, track: 1.48, wheelR: 0.31 },
    mass: 1080, a: 1.0, b: 1.45, cgH: 0.52,
    drive: 'FWD',
    torque: 165, idle: 850, peakRpm: 4300, redline: 6800,
    gears: [3.45, 2.05, 1.42, 1.08, 0.86], final: 4.05, reverse: 3.3,
    grip: 1.02, drag: 0.40, roll: 14, brake: 11500, downforce: 0,
    steerLock: 0.69, steerSpeed: 3.6,
    sound: { cyl: 4, pitch: 1.0, rough: 0.25, bass: 0.35, whine: 0.0, pop: 0.1 },
    colors: [0xf2c14e, 0x4ec3f2, 0xe8e6e1, 0xe8574e, 0x5fbf7a],
  },
  {
    id: 'marlin',
    name: 'Marlin',
    maker: 'Aurelia',
    blurb: 'A refined touring sedan. Smooth power, composed handling, built for long coastal drives.',
    class: 'Sedan',
    price: 6000,
    body: 'sedan',
    dims: { length: 4.75, width: 1.85, height: 1.45, wheelbase: 2.85, track: 1.58, wheelR: 0.33 },
    mass: 1520, a: 1.35, b: 1.5, cgH: 0.53,
    drive: 'RWD',
    torque: 310, idle: 700, peakRpm: 4000, redline: 6500,
    gears: [3.6, 2.2, 1.52, 1.15, 0.92, 0.75], final: 3.45, reverse: 3.4,
    grip: 1.05, drag: 0.36, roll: 15, brake: 15500, downforce: 0.4,
    steerLock: 0.66, steerSpeed: 3.0,
    sound: { cyl: 6, pitch: 0.9, rough: 0.15, bass: 0.5, whine: 0.0, pop: 0.05 },
    colors: [0x9aa3ad, 0x1d2b3a, 0xf0f0f0, 0x6b1f2a, 0x2f4a3a],
  },
  {
    id: 'ridgeback',
    name: 'Ridgeback',
    maker: 'Hollis',
    blurb: 'A torque-rich pickup. Heavy, lazy to turn, impossible to push around.',
    class: 'Pickup',
    price: 9000,
    body: 'pickup',
    dims: { length: 5.3, width: 2.0, height: 1.85, wheelbase: 3.25, track: 1.72, wheelR: 0.40 },
    mass: 2150, a: 1.45, b: 1.8, cgH: 0.78,
    drive: 'AWD',
    torque: 450, idle: 650, peakRpm: 2800, redline: 5200,
    gears: [3.2, 1.95, 1.35, 1.0, 0.78], final: 3.55, reverse: 3.2,
    grip: 0.95, drag: 0.78, roll: 22, brake: 19000, downforce: 0,
    steerLock: 0.64, steerSpeed: 2.4,
    sound: { cyl: 8, pitch: 0.72, rough: 0.45, bass: 0.8, whine: 0.0, pop: 0.15 },
    colors: [0x8a2c1d, 0x2c3e2a, 0xd9d4c7, 0x22252a, 0x3a5f8a],
  },
  {
    id: 'bruiser',
    name: 'Bruiser',
    maker: 'Stanton',
    blurb: 'Old-school muscle. A thundering V8, a loose rear end and zero apologies.',
    class: 'Muscle',
    price: 16000,
    body: 'muscle',
    dims: { length: 4.8, width: 1.92, height: 1.32, wheelbase: 2.8, track: 1.6, wheelR: 0.34 },
    mass: 1620, a: 1.28, b: 1.52, cgH: 0.5,
    drive: 'RWD',
    torque: 590, idle: 750, peakRpm: 3900, redline: 6200,
    gears: [2.95, 1.94, 1.34, 1.0, 0.8], final: 3.3, reverse: 3.0,
    grip: 0.98, drag: 0.42, roll: 16, brake: 15000, downforce: 0.2,
    steerLock: 0.66, steerSpeed: 3.0,
    sound: { cyl: 8, pitch: 0.82, rough: 0.7, bass: 1.0, whine: 0.0, pop: 0.6 },
    colors: [0xc22a2a, 0x111111, 0x2a5fc2, 0xe8a33d, 0xe8e6e1],
  },
  {
    id: 'vesper',
    name: 'Vesper GT',
    maker: 'Corsa',
    blurb: 'A mid-engined grand tourer. Razor-sharp, screaming flat-six, rewards a delicate touch.',
    class: 'Sports',
    price: 28000,
    body: 'coupe',
    dims: { length: 4.5, width: 1.95, height: 1.2, wheelbase: 2.62, track: 1.65, wheelR: 0.34 },
    mass: 1390, a: 1.4, b: 1.22, cgH: 0.44,
    drive: 'RWD',
    torque: 460, idle: 950, peakRpm: 5800, redline: 8600,
    gears: [3.3, 2.25, 1.68, 1.32, 1.08, 0.9, 0.76], final: 3.65, reverse: 3.2,
    grip: 1.18, drag: 0.34, roll: 13, brake: 19000, downforce: 1.1,
    steerLock: 0.64, steerSpeed: 4.2,
    sound: { cyl: 6, pitch: 1.25, rough: 0.2, bass: 0.55, whine: 0.15, pop: 0.45 },
    colors: [0xe8e6e1, 0xd8432a, 0x1f6fd1, 0xf2b630, 0x222222],
  },
  {
    id: 'volt',
    name: 'Volt S',
    maker: 'Lumen',
    blurb: 'Silent, electric, brutally quick off the line. One gear, endless shove.',
    class: 'Electric',
    price: 36000,
    body: 'ev',
    dims: { length: 4.7, width: 1.93, height: 1.42, wheelbase: 2.9, track: 1.66, wheelR: 0.35 },
    mass: 2050, a: 1.45, b: 1.45, cgH: 0.46,
    drive: 'AWD',
    electric: true,
    torque: 720, idle: 0, peakRpm: 4500, redline: 15000,
    gears: [1.0], final: 8.5, reverse: 8.5,
    grip: 1.12, drag: 0.3, roll: 13, brake: 21000, downforce: 0.6,
    steerLock: 0.67, steerSpeed: 3.6,
    sound: { cyl: 0, pitch: 1.0, rough: 0, bass: 0, whine: 1.0, pop: 0 },
    colors: [0xf4f4f4, 0x16181c, 0x3d6b8f, 0x8f2d3d, 0x9aa3ad],
  },
];

export const CAR_BY_ID = Object.fromEntries(CARS.map((c) => [c.id, c]));

// Normalised 0..1 ratings for the garage screen, computed from physics specs.
export function ratings(spec) {
  const kw = (spec.torque * spec.peakRpm) / 9549;
  const powerToWeight = kw / (spec.mass / 1000);
  const topRatio = spec.gears[spec.gears.length - 1] * spec.final;
  const redlineSpeed = ((spec.redline / 60) * 2 * Math.PI * spec.dims.wheelR) / topRatio;
  const dragTop = Math.cbrt((kw * 1000 * 0.85) / spec.drag);
  const top = Math.min(redlineSpeed, dragTop);
  return {
    speed: Math.min(1, top / 85),
    accel: Math.min(1, powerToWeight / 260),
    handling: Math.min(1, (spec.grip * spec.steerSpeed) / 5.2 - spec.cgH * 0.2),
    braking: Math.min(1, spec.brake / spec.mass / 12),
    topSpeedKmh: Math.round(top * 3.6),
  };
}
