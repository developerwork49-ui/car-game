// Distance culling for chunked meshes. Frustum culling alone still draws
// every chunk in front of the camera out to the far plane; small props are
// invisible in the fog long before that, so hide them by distance as well.
import * as THREE from 'three';

export class DistanceCuller {
  constructor(scene, drawDistance) {
    this.items = [];
    this.drawDistance = drawDistance;
    this.timer = 0;
    const sphere = new THREE.Sphere();
    scene.traverse((o) => {
      if (!o.isMesh || !o.userData.cull) return;
      if (o.isInstancedMesh) {
        if (!o.boundingSphere) o.computeBoundingSphere();
        sphere.copy(o.boundingSphere);
      } else {
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        sphere.copy(o.geometry.boundingSphere);
      }
      sphere.applyMatrix4(o.matrixWorld);
      this.items.push({ o, x: sphere.center.x, z: sphere.center.z, r: sphere.radius, k: o.userData.cull, abs: o.userData.cullDist || 0 });
    });
  }

  update(dt, cam) {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.25;
    const D = this.drawDistance;
    for (const it of this.items) {
      const d = Math.hypot(cam.x - it.x, cam.z - it.z) - it.r;
      it.o.visible = d < (it.abs || D * it.k);
    }
  }
}
