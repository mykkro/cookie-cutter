/*
 * viewer3d.js - WebGL preview using three.js (Z up, millimetres).
 * Shows a 256 x 256 mm build plate grid (Bambu Lab X1/P1/A1 size).
 */
(function (G) {
  'use strict';
  const CC = (G.CC = G.CC || {});
  const THREE = G.THREE;

  class Viewer3D {
    constructor(host) {
      this.host = host;
      if (!THREE || !window.WebGLRenderingContext) {
        host.textContent = 'WebGL is not available in this browser.';
        return;
      }
      const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true }));
      r.setPixelRatio(window.devicePixelRatio || 1);
      r.setClearColor(0xf3f1ec);
      host.appendChild(r.domElement);

      const scene = (this.scene = new THREE.Scene());
      const cam = (this.camera = new THREE.PerspectiveCamera(35, 1, 1, 5000));
      cam.up.set(0, 0, 1);
      cam.position.set(120, -180, 160);

      scene.add(new THREE.HemisphereLight(0xffffff, 0x8d7f6a, 0.75));
      const d1 = new THREE.DirectionalLight(0xffffff, 0.7);
      d1.position.set(80, -120, 200);
      scene.add(d1);
      const d2 = new THREE.DirectionalLight(0xffffff, 0.25);
      d2.position.set(-150, 100, 60);
      scene.add(d2);

      // build plate
      const plate = new THREE.Mesh(
        new THREE.PlaneGeometry(256, 256),
        new THREE.MeshBasicMaterial({ color: 0xe4e0d6, side: THREE.DoubleSide })
      );
      plate.position.z = -0.05;
      scene.add(plate);
      const grid = new THREE.GridHelper(256, 25.6, 0xb9b1a2, 0xd3cdc1);
      grid.rotation.x = Math.PI / 2;
      grid.position.z = -0.02;
      scene.add(grid);

      this.material = new THREE.MeshStandardMaterial({ color: 0xd98e32, roughness: 0.55, metalness: 0.05, flatShading: true });
      this.mesh = null;

      this.controls = new THREE.OrbitControls(cam, r.domElement);
      this.controls.addEventListener('change', () => this.render());
      new ResizeObserver(() => this.resize()).observe(host);
      this.resize();
    }

    resize() {
      if (!this.renderer) return;
      const w = Math.max(50, this.host.clientWidth), h = Math.max(50, this.host.clientHeight);
      this.renderer.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.render();
    }

    setMesh(tris, refit) {
      if (!this.renderer) return;
      if (this.mesh) {
        this.scene.remove(this.mesh);
        this.mesh.geometry.dispose();
        this.mesh = null;
      }
      if (tris && tris.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(tris, 3));
        g.computeVertexNormals();
        g.computeBoundingBox();
        // centre on the plate (x/y), keep z
        const bb = g.boundingBox;
        const cx = (bb.min.x + bb.max.x) / 2, cy = (bb.min.y + bb.max.y) / 2;
        g.translate(-cx, -cy, 0);
        g.computeBoundingBox();
        this.mesh = new THREE.Mesh(g, this.material);
        this.scene.add(this.mesh);
        if (refit || !this._fitted) { this.fit(); this._fitted = true; }
      }
      this.render();
    }

    fit() {
      if (!this.mesh) return;
      const bb = this.mesh.geometry.boundingBox;
      const size = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z, 20);
      const target = new THREE.Vector3(0, 0, (bb.max.z - bb.min.z) / 3);
      const fovV = (this.camera.fov * Math.PI) / 180;
      const fovH = 2 * Math.atan(Math.tan(fovV / 2) * this.camera.aspect);
      const dist = (size * 0.62) / Math.tan(Math.min(fovV, fovH) / 2);
      this.controls.target.copy(target);
      this.camera.position.set(target.x + dist * 0.45, target.y - dist * 0.75, target.z + dist * 0.7);
      this.controls.update();
      this.render();
    }

    render() {
      if (this.renderer) this.renderer.render(this.scene, this.camera);
    }
  }

  CC.Viewer3D = Viewer3D;
})(typeof window !== 'undefined' ? window : globalThis);
