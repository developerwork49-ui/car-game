// Steering geometry shared by physics, the cockpit wheel and the touch wheel.
//
// One normalised steering value (-1..1, + = right) comes from every input
// device (touch wheel, arrow buttons, tilt, keyboard). It represents how far
// the driver has turned the steering wheel:
//
//   steering wheel angle = steer * STEERING_WHEEL_MAX_DEG   (±450°, 2.5 turns lock to lock)
//   front wheel angle    = steer * lockAt(speed)            (up to ~38° when parking)
//
// Speed-sensitive assist: the full lock is available up to 20 km/h and then
// eases down to ~32% of it at 150 km/h (≈12°), so the car stays calm on the
// highway without needing a smaller wheel movement from the player.

export const STEERING_WHEEL_MAX_DEG = 450;
export const FULL_LOCK_UNTIL_KMH = 20;
export const TAPER_END_KMH = 150;
export const HIGH_SPEED_LOCK_FRACTION = 0.32;

/** Fraction of full lock available at a given speed (m/s). */
export function lockScale(speed) {
  const kmh = Math.abs(speed) * 3.6;
  if (kmh <= FULL_LOCK_UNTIL_KMH) return 1;
  const f = Math.min(1, (kmh - FULL_LOCK_UNTIL_KMH) / (TAPER_END_KMH - FULL_LOCK_UNTIL_KMH));
  const eased = f * (2 - f); // tapers quickly at first, flattens at the top end
  return 1 - (1 - HIGH_SPEED_LOCK_FRACTION) * eased;
}

/** Maximum front-wheel angle (rad) at a speed for a car spec. */
export function maxWheelAngle(spec, speed) {
  return spec.steerLock * lockScale(speed);
}

/** Steering-wheel rotation (rad) for a normalised steering value. */
export function steeringWheelAngle(steer) {
  return steer * STEERING_WHEEL_MAX_DEG * Math.PI / 180;
}
