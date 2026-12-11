// Vehicle dynamics: a dynamic bicycle model with non-linear (Pacejka-style)
// tyre curves, longitudinal weight transfer, traction-limited drive with
// combined slip, an automatic gearbox with clutch slip, arcade reverse and a
// kinematic blend at low speed for precise parking.
//
// Pure JavaScript - no rendering dependencies - so it runs in unit tests.
// Frame: yaw = 0 faces -z. forward = (-sin yaw, -cos yaw), left = (-cos yaw, sin yaw).
// Positive yaw rate turns left. Steering input +1 = right.
import { maxWheelAngle } from './steering.js';
import { GRAVITY } from '../config.js';
import { clamp, lerp } from '../core/rng.js';

const TYRE_B = 11.5;
const TYRE_C = 1.45;
const tyreCurve = (alpha) => Math.sin(TYRE_C * Math.atan(TYRE_B * alpha));

export const SURFACES = {
  asphalt: { grip: 1.0, roll: 1.0 },
  curb: { grip: 0.95, roll: 1.2 },
  grass: { grip: 0.62, roll: 6.0 },
  sand: { grip: 0.5, roll: 14.0 },
  water: { grip: 0.3, roll: 60.0 },
  // Packed dirt (off-road track): loose, slidey, draggy.
  dirt: { grip: 0.72, roll: 3.2 },
  // Airborne (jumps): no tyre forces at all.
  air: { grip: 0, roll: 0, air: true },
};

export class VehiclePhysics {
  constructor(spec) {
    this.setSpec(spec);
    this.reset(0, 0, 0);
  }

  setSpec(spec) {
    this.spec = spec;
    const L = spec.a + spec.b;
    this.L = L;
    // Yaw inertia approximated from mass and length.
    this.inertia = spec.mass * (spec.dims.length * spec.dims.length + spec.dims.width * spec.dims.width) / 12 * 1.15;
    this.halfL = spec.dims.length / 2;
    this.halfW = spec.dims.width / 2;
  }

  reset(x, z, yaw) {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = 0; // world velocity
    this.vz = 0;
    this.r = 0; // yaw rate
    this.steer = 0; // front wheel angle (rad, + = left)
    this.steerInput = 0; // driver's steering-wheel position (-1..1, + = right)
    this.gear = 1;
    this.rpm = this.spec.idle || 0;
    this.shiftTimer = 0;
    this.reverseTimer = 0;
    this.ax = 0; // filtered longitudinal accel (body)
    this.ay = 0; // filtered lateral accel
    this.surface = SURFACES.asphalt;
    this.wet = 0;
    this.grade = 0; // rise over run along the heading
    this.engineOn = true;
    // Telemetry for audio/visual effects.
    this.speed = 0;
    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.slipFront = 0;
    this.slipRear = 0;
    this.wheelspin = 0;
    this.skid = 0;
    this.throttleOut = 0;
    this.brakeOut = 0;
    this.wheelRot = 0;
    this.load = 0;
    this.limiter = false;
    this.shiftEvent = 0; // +1 up, -1 down for one frame
    this.boosting = false;
  }

  get forwardX() { return -Math.sin(this.yaw); }
  get forwardZ() { return -Math.cos(this.yaw); }

  engineTorque(rpm) {
    const s = this.spec;
    if (s.electric) {
      // Flat torque up to base speed, then constant power.
      const base = s.peakRpm;
      return rpm <= base ? s.torque : s.torque * base / rpm;
    }
    const x = rpm / s.peakRpm;
    let shape;
    if (x < 1) shape = 0.55 + 0.45 * Math.sin(x * Math.PI / 2);
    else shape = 1 - 0.32 * Math.pow((rpm - s.peakRpm) / (s.redline - s.peakRpm), 1.6);
    return s.torque * Math.max(0.2, shape);
  }

  gearRatio(gear) {
    const s = this.spec;
    if (gear < 0) return -s.reverse * s.final;
    if (gear === 0) return 0;
    return s.gears[gear - 1] * s.final;
  }

  /**
   * Advance the simulation.
   * @param {number} dt seconds
   * @param {{throttle:number, brake:number, steer:number, handbrake:boolean}} input
   */
  step(dt, input) {
    const s = this.spec;
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fx = -sinY;
    const fz = -cosY;
    const lx = -cosY;
    const lz = sinY;
    let vxB = this.vx * fx + this.vz * fz; // forward speed
    let vyB = this.vx * lx + this.vz * lz; // leftward speed
    const speed = Math.hypot(this.vx, this.vz);
    this.shiftEvent = 0;

    // ---- arcade pedal mapping (brake at standstill engages reverse) ----
    let throttle = clamp(input.throttle, 0, 1);
    let brake = clamp(input.brake, 0, 1);
    if (this.gear > 0) {
      if (this.engineOn && brake > 0.1 && throttle < 0.1 && Math.abs(vxB) < 0.6) {
        this.reverseTimer += dt;
        if (this.reverseTimer > 0.5) {
          this.gear = -1;
          this.reverseTimer = 0;
        }
      } else this.reverseTimer = 0;
    } else if (this.gear < 0) {
      if (throttle > 0.1 && Math.abs(vxB) < 0.6) {
        this.gear = 1;
        this.reverseTimer = 0;
      }
    }
    if (this.gear < 0) {
      // In reverse the pedals swap roles: brake pedal drives backwards.
      const t = throttle;
      throttle = brake;
      brake = t;
    }
    if (!this.engineOn) throttle = 0;
    // Reverse is limited to a sensible manoeuvring speed (~25 km/h).
    if (this.gear < 0 && -vxB > 7) throttle = 0;
    // Pulling away: a car that came to rest in a high gear (hard stop, crash)
    // drops straight into first instead of downshifting one gear at a time
    // with a dead shift pause each - the throttle must bite immediately.
    if (this.gear > 1 && Math.abs(vxB) < 1.5) {
      this.gear = 1;
      this.shiftTimer = 0;
    }
    if (throttle > 0.05 && Math.abs(vxB) < 3 && this.shiftTimer > 0) this.shiftTimer = 0;
    // Electronic speed limiter (hypercar tops out at exactly its rated speed).
    if (s.vmax && vxB > s.vmax) throttle = 0;
    // Nitro: extra thrust while the boost is lit (see Nitro in gameplay).
    const boost = this.engineOn && this.gear > 0 && input.boost ? (s.boost || 1) : 0;

    // ---- steering: speed-sensitive lock and rate ----
    this.steerInput = clamp(input.steer, -1, 1);
    const target = -this.steerInput * maxWheelAngle(s, speed);
    const rate = s.steerSpeed * (Math.abs(target) < Math.abs(this.steer) ? 1.6 : 1.0);
    const dSteer = target - this.steer;
    this.steer += clamp(dSteer, -rate * dt, rate * dt);

    // ---- vertical loads with longitudinal weight transfer ----
    const m = s.mass;
    const L = this.L;
    const down = (s.downforce || 0) * speed * speed;
    const transfer = m * this.ax * s.cgH / L;
    const fzF = Math.max(0, m * GRAVITY * s.b / L - transfer + down * 0.45);
    const fzR = Math.max(0, m * GRAVITY * s.a / L + transfer + down * 0.55);
    // Off-road tyres/suspension shrug off part of the grass/sand penalty.
    const off = s.offroad || 0;
    const surfGrip = this.surface.air ? 0 : this.surface.grip < 1 ? this.surface.grip + (1 - this.surface.grip) * off * 0.7 : this.surface.grip;
    const mu = s.grip * surfGrip * (1 - 0.16 * this.wet);

    // ---- engine, clutch and gearbox ----
    const ratio = this.gearRatio(this.gear);
    const wheelOmega = vxB / s.dims.wheelR;
    let engineRpm = Math.abs(wheelOmega * ratio) * 60 / (2 * Math.PI);
    const idle = s.idle || 0;
    if (!s.electric) {
      // Slipping clutch at launch keeps revs up.
      // Launch revs near the torque peak so the car pulls away crisply.
      const launch = idle + throttle * (s.peakRpm * 0.8 - idle);
      if (this.gear === 1 || this.gear === -1) engineRpm = Math.max(engineRpm, launch);
      engineRpm = Math.max(engineRpm, idle);
    }
    this.limiter = false;
    let driveTorque = 0;
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
    } else if (this.engineOn) {
      driveTorque = this.engineTorque(engineRpm) * throttle;
      if (engineRpm >= s.redline) {
        driveTorque = 0;
        this.limiter = true;
      }
    }
    let driveForce = driveTorque * ratio * 0.86 / s.dims.wheelR;
    // Nitro: an arcade push on the body (not through the tyres, so it is
    // felt even when the car is traction-limited), fading near the limiter.
    const boostF = boost > 0 && vxB > 0 ? boost * m * GRAVITY * 0.42 * clamp(((s.vmax || Infinity) - vxB) / 3, 0, 1) : 0;
    // Engine braking when off throttle.
    if (throttle < 0.05 && this.gear !== 0 && !s.electric) {
      driveForce -= Math.sign(vxB) * Math.min(Math.abs(vxB) * 40, engineRpm / s.redline * m * 0.9);
    } else if (throttle < 0.05 && s.electric) {
      driveForce -= Math.sign(vxB) * Math.min(Math.abs(vxB) * 60, m * 1.1); // regen
    }

    // Automatic shifting.
    if (this.gear > 0 && this.shiftTimer <= 0 && s.gears.length > 1) {
      const upAt = lerp(s.peakRpm * 1.05, s.redline * 0.96, clamp(throttle, 0, 1));
      const downAt = lerp(s.peakRpm * 0.42, s.peakRpm * 0.75, throttle);
      if (engineRpm > upAt && this.gear < s.gears.length && vxB > 1) {
        this.gear++;
        this.shiftTimer = 0.22;
        this.shiftEvent = 1;
      } else if (this.gear > 1) {
        const lowerRpm = Math.abs(wheelOmega * this.gearRatio(this.gear - 1)) * 60 / (2 * Math.PI);
        if (engineRpm < downAt && lowerRpm < s.redline * 0.85) {
          this.gear--;
          this.shiftTimer = 0.12;
          this.shiftEvent = -1;
        }
      }
    }

    // ---- traction limits per axle ----
    const driveF = s.drive === 'FWD' ? 1 : s.drive === 'RWD' ? 0 : 0.4;
    let fxF = driveForce * driveF;
    let fxR = driveForce * (1 - driveF);
    // Brakes (always resist motion), ABS-style capped at grip.
    const brakeF = brake * s.brake;
    const dir = Math.abs(vxB) > 0.05 ? Math.sign(vxB) : 0;
    fxF -= dir * brakeF * 0.64;
    fxR -= dir * brakeF * 0.36;
    let rearGrip = 1;
    if (input.handbrake) {
      fxR -= dir * Math.min(mu * fzR * 0.9, s.brake * 0.6);
      rearGrip = 0.38;
    }
    const maxF = mu * fzF;
    const maxR = mu * fzR * rearGrip;
    let spin = 0;
    if (Math.abs(fxF) > maxF) {
      spin = Math.max(spin, (Math.abs(fxF) - maxF) / (maxF + 1));
      fxF = Math.sign(fxF) * maxF * 0.92;
    }
    if (Math.abs(fxR) > maxR) {
      spin = Math.max(spin, (Math.abs(fxR) - maxR) / (maxR + 1));
      fxR = Math.sign(fxR) * maxR * 0.92;
    }
    this.wheelspin = clamp(spin, 0, 1) * (speed < 25 ? 1 : 0.5);

    // ---- lateral tyre forces (combined slip reduces lateral capacity) ----
    const vxAbs = Math.max(Math.abs(vxB), 0.8);
    const sgn = vxB >= 0 ? 1 : -1;
    const alphaF = Math.atan2(vyB + this.r * s.a, vxAbs) - this.steer * sgn;
    const alphaR = Math.atan2(vyB - this.r * s.b, vxAbs);
    const latCapF = Math.sqrt(Math.max(0.05, 1 - (fxF / (maxF + 1)) ** 2));
    const latCapR = Math.sqrt(Math.max(0.05, 1 - (fxR / (maxR + 1)) ** 2));
    // Force opposes the contact patch's lateral velocity in both travel
    // directions (alpha uses |vx| and steer*sign(vx)).
    const fyF = -mu * fzF * latCapF * tyreCurve(alphaF);
    const fyR = -mu * fzR * rearGrip * latCapR * tyreCurve(alphaR);
    this.slipFront = Math.abs(alphaF);
    this.slipRear = Math.abs(alphaR);

    // ---- resistances ----
    const roll = s.roll * (1 + (this.surface.roll - 1) * (1 - off * 0.75));
    const dragX = -s.drag * vxB * speed - roll * vxB;
    const dragY = -s.drag * vyB * speed * 2 - roll * vyB * 0.5;

    const cosD = Math.cos(this.steer);
    const sinD = Math.sin(this.steer);
    const slope = -m * GRAVITY * this.grade / Math.sqrt(1 + this.grade * this.grade);
    const Fx = fxR + fxF * cosD - fyF * sinD + dragX + slope + boostF;
    const Fy = fyR + fyF * cosD + fxF * sinD + dragY;
    const torque = s.a * (fyF * cosD + fxF * sinD) - s.b * fyR;

    // ---- integrate (world frame) ----
    const axB = Fx / m;
    const ayB = Fy / m;
    this.vx += (axB * fx + ayB * lx) * dt;
    this.vz += (axB * fz + ayB * lz) * dt;
    this.r += torque / this.inertia * dt;
    // Stability assist: gentle yaw damping that grows with speed.
    this.r *= 1 - clamp(0.3 + speed * 0.012, 0, 2) * dt;

    // ---- low-speed kinematic blend (no jitter, precise parking) ----
    vxB = this.vx * fx + this.vz * fz;
    vyB = this.vx * lx + this.vz * lz;
    const k = this.surface.air ? 0 : clamp(1 - (Math.abs(vxB) - 1.5) / 5, 0, 1);
    if (k > 0) {
      const rKin = vxB * Math.tan(this.steer) / L;
      this.r = lerp(this.r, rKin, k);
      vyB *= Math.max(0, 1 - k * 14 * dt);
      // Hold the car still when braking at a standstill.
      if (brake > 0.2 && throttle < 0.05 && Math.abs(vxB) < 0.25) vxB *= 0.5;
      this.vx = vxB * fx + vyB * lx;
      this.vz = vxB * fz + vyB * lz;
    }

    this.yaw += this.r * dt;
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // ---- telemetry ----
    this.ax = lerp(this.ax, axB, clamp(dt * 8, 0, 1));
    this.ay = lerp(this.ay, ayB - 0, clamp(dt * 8, 0, 1));
    this.forwardSpeed = vxB;
    this.lateralSpeed = vyB;
    this.speed = Math.hypot(this.vx, this.vz);
    const targetRpm = s.electric ? Math.abs(wheelOmega * ratio) * 60 / (2 * Math.PI) : engineRpm;
    this.rpm = lerp(this.rpm, this.engineOn ? targetRpm : 0, clamp(dt * 18, 0, 1));
    this.throttleOut = throttle;
    this.boosting = boost > 0;
    this.brakeOut = brake;
    this.load = clamp(throttle * (this.shiftTimer > 0 ? 0.2 : 1), 0, 1);
    this.wheelRot += wheelOmega * dt;
    const slide = Math.abs(vyB) > 1.2 ? clamp((Math.abs(vyB) - 1.2) / 5, 0, 1) : 0;
    this.skid = clamp(Math.max(slide, this.wheelspin * 0.9, input.handbrake && speed > 4 ? 0.7 : 0), 0, 1) * (speed > 2 ? 1 : speed / 2);
  }

  // Corners of the body rectangle in world space (for collision).
  corners(out = []) {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const hl = this.halfL;
    const hw = this.halfW;
    const signs = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      const [sl, sw] = signs[i];
      out[i] = { x: this.x + fx * hl * sl + rx * hw * sw, z: this.z + fz * hl * sl + rz * hw * sw };
    }
    return out;
  }

  // Apply an impulse (N*s) at world point (px,pz).
  applyImpulse(jx, jz, px, pz) {
    this.vx += jx / this.spec.mass;
    this.vz += jz / this.spec.mass;
    const rx = px - this.x;
    const rz = pz - this.z;
    // 2D cross product r x j, mapped to our yaw sign (CCW from above = +).
    // With y up, x east, z south: CCW (left turn) about +y.
    const torque = rz * jx - rx * jz;
    this.r += torque / this.inertia;
  }
}
