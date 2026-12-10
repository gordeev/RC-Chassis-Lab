import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Dimension, Finish, Instance } from '../assembly/types';
import type { MeshPayload, PartMeta } from '../worker/protocol';

export interface ViewOptions {
  explode: number; // 0..1
  showBought: boolean;
  xray: boolean;
  dims: boolean;
  edges: boolean;
}

interface PartView {
  meta: PartMeta;
  geo: THREE.BufferGeometry;
  obj: THREE.Mesh | THREE.InstancedMesh;
  edges?: THREE.LineSegments;
  instances: Instance[];
  key: string;
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly labels: CSS2DRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private readonly root = new THREE.Group(); // Z-up vehicle frame -> Y-up world
  private readonly dimGroup = new THREE.Group();
  private readonly clashGroup = new THREE.Group();
  private clashMat = new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.85, depthTest: false });
  private clashParts = new Set<string>();
  private instList: Instance[] = [];
  private pose = new Map<Instance, THREE.Matrix4>();
  private parts = new Map<string, PartView>();
  private mats = new Map<string, THREE.MeshPhysicalMaterial>();
  private edgeMat = new THREE.LineBasicMaterial({ color: 0x0b0d10, transparent: true, opacity: 0.35 });
  private opts: ViewOptions = { explode: 0, showBought: true, xray: false, dims: true, edges: true };
  private colors = { plastic: '#f2a33a', accent: '#2b2f36' };
  private hovered: string | null = null;
  private selected: string | null = null;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private needsFit = true;
  private ground: THREE.Mesh;
  private grid: THREE.GridHelper;
  private explodeScale = 60;
  onPick: (id: string | null) => void = () => {};
  onHover: (id: string | null) => void = () => {};

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'dim-layer';
    host.appendChild(this.labels.domElement);

    this.camera = new THREE.PerspectiveCamera(32, 1, 1, 20000);
    this.camera.position.set(420, 300, 420);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 40;
    this.controls.maxDistance = 4000;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;

    const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x1a1c20, 0.7);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(300, 600, 250);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -500;
    key.shadow.camera.right = 500;
    key.shadow.camera.top = 500;
    key.shadow.camera.bottom = -500;
    key.shadow.camera.far = 2000;
    key.shadow.bias = -0.0004;
    key.shadow.radius = 4;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fb8ff, 0.9);
    rim.position.set(-400, 250, -350);
    this.scene.add(rim);

    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.ShadowMaterial({ opacity: 0.28 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);
    this.grid = new THREE.GridHelper(2000, 100, 0x5a8f7c, 0x2b5a4c);
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.7;
    this.grid.position.y = 0.05;
    this.scene.add(this.grid);

    this.root.rotation.x = -Math.PI / 2;
    this.scene.add(this.root);
    this.root.add(this.dimGroup);
    this.root.add(this.clashGroup);

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(host);
    this.resize();
    this.renderer.domElement.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.renderer.domElement.addEventListener('pointerleave', () => this.setHover(null));
    let down = { x: 0, y: 0 };
    this.renderer.domElement.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
    this.renderer.domElement.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) this.pick(e);
    });
    const loop = () => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.labels.render(this.scene, this.camera);
      requestAnimationFrame(loop);
    };
    loop();
  }

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setColors(plastic: string, accent: string) {
    this.colors = { plastic, accent };
    for (const [k, m] of this.mats) {
      if (k === 'plastic') m.color.set(plastic);
      if (k === 'accent') m.color.set(accent);
    }
  }

  private material(f: Finish): THREE.MeshPhysicalMaterial {
    let m = this.mats.get(f);
    if (m) return m;
    const P = (o: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(o);
    switch (f) {
      case 'plastic': m = P({ color: this.colors.plastic, roughness: 0.5, metalness: 0, clearcoat: 0.25, clearcoatRoughness: 0.6 }); break;
      case 'accent': m = P({ color: this.colors.accent, roughness: 0.45, metalness: 0, clearcoat: 0.3 }); break;
      case 'tpu': m = P({ color: 0x1d1f22, roughness: 0.92 }); break;
      case 'rubber': m = P({ color: 0x151515, roughness: 0.95 }); break;
      case 'steel': m = P({ color: 0xc9ced6, roughness: 0.28, metalness: 1 }); break;
      case 'alu': m = P({ color: 0xd8dde3, roughness: 0.35, metalness: 0.95 }); break;
      case 'brass': m = P({ color: 0xd6ae5f, roughness: 0.3, metalness: 1 }); break;
      case 'pcb': m = P({ color: 0x1d6b44, roughness: 0.55, clearcoat: 0.6 }); break;
      case 'motor': m = P({ color: 0xb4bac2, roughness: 0.32, metalness: 0.9 }); break;
      case 'battery': m = P({ color: 0x2b5fc4, roughness: 0.4, clearcoat: 0.7 }); break;
      case 'servo': m = P({ color: 0x24272c, roughness: 0.5, clearcoat: 0.2 }); break;
      case 'dark': m = P({ color: 0x3a3e45, roughness: 0.55 }); break;
    }
    this.mats.set(f, m);
    return m;
  }

  /** Replace the scene content. Geometry is reused for unchanged parts (same id + same CSG hash). */
  /** Steering preview: extra transforms by instance index (cleared by every new assembly). */
  setPose(pose: { k: number; m: number[] }[] | null) {
    this.pose = new Map((pose ?? []).filter((p) => this.instList[p.k]).map((p) => [this.instList[p.k], new THREE.Matrix4().fromArray(p.m)]));
    this.applyTransforms();
  }

  setAssembly(parts: PartMeta[], meshes: MeshPayload[], instances: Instance[], dims: Dimension[]) {
    this.instList = instances;
    this.pose = new Map();
    const byId = new Map(meshes.map((m) => [m.id, m]));
    const inst = new Map<string, Instance[]>();
    for (const i of instances) {
      const arr = inst.get(i.part) ?? [];
      arr.push(i);
      inst.set(i.part, arr);
    }
    const next = new Map<string, PartView>();
    for (const meta of parts) {
      const mesh = byId.get(meta.id);
      const list = inst.get(meta.id) ?? [];
      if (!mesh || list.length === 0) continue;
      const key = mesh.key;
      const old = this.parts.get(meta.id);
      let geo: THREE.BufferGeometry;
      if (old && old.key === key) {
        geo = old.geo;
      } else {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
        g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
        geo = mesh.indices.length / 3 > 120000 ? (g.computeVertexNormals(), g) : toCreasedNormals(g, (32 * Math.PI) / 180);
        if (geo !== g) g.dispose();
        geo.computeBoundingSphere();
      }
      if (old) this.disposeView(old, old.geo !== geo);
      const material = this.material(meta.finish);
      let obj: THREE.Mesh | THREE.InstancedMesh;
      if (list.length > 1) {
        obj = new THREE.InstancedMesh(geo, material, list.length);
      } else {
        obj = new THREE.Mesh(geo, material);
        obj.matrixAutoUpdate = false;
      }
      obj.castShadow = true;
      obj.receiveShadow = true;
      obj.userData.partId = meta.id;
      this.root.add(obj);
      const view: PartView = { meta, geo, obj, instances: list, key };
      if (this.opts.edges && mesh.indices.length / 3 < 40000 && list.length < 24) {
        const eg = new THREE.EdgesGeometry(geo, 35);
        const lines = new THREE.LineSegments(eg, this.edgeMat);
        lines.matrixAutoUpdate = false;
        lines.userData.instances = list.length;
        view.edges = lines;
        if (list.length === 1) this.root.add(lines);
        else {
          // edges for instanced parts: one LineSegments per instance
          const grp = new THREE.Group();
          for (let k = 0; k < list.length; k++) {
            const l = new THREE.LineSegments(eg, this.edgeMat);
            l.matrixAutoUpdate = false;
            grp.add(l);
          }
          (view as PartView & { edgeGroup?: THREE.Group }).edgeGroup = grp;
          this.root.add(grp);
        }
      }
      next.set(meta.id, view);
    }
    for (const [id, v] of this.parts) if (!next.has(id)) this.disposeView(v, true);
    this.parts = next;
    this.applyTransforms();
    this.applyVisibility();
    this.setDims(dims);
    if (this.needsFit) {
      this.fit();
      this.needsFit = false;
    }
    if (this.selected && !this.parts.has(this.selected)) this.select(null);
    else this.refreshHighlight();
  }

  private disposeView(v: PartView, disposeGeo: boolean) {
    this.root.remove(v.obj);
    if (v.obj instanceof THREE.InstancedMesh) v.obj.dispose();
    if (v.edges) {
      this.root.remove(v.edges);
      v.edges.geometry.dispose();
    }
    const eg = (v as PartView & { edgeGroup?: THREE.Group }).edgeGroup;
    if (eg) this.root.remove(eg);
    if (disposeGeo) v.geo.dispose();
  }

  private instMatrix(i: Instance): THREE.Matrix4 {
    const m = new THREE.Matrix4().fromArray(i.m);
    const p = this.pose.get(i);
    if (p) m.premultiply(p);
    if (this.opts.explode > 0 && i.explode) {
      const k = this.opts.explode * this.explodeScale;
      m.premultiply(new THREE.Matrix4().makeTranslation(i.explode[0] * k, i.explode[1] * k, i.explode[2] * k));
    }
    return m;
  }

  private applyTransforms() {
    for (const v of this.parts.values()) {
      if (v.obj instanceof THREE.InstancedMesh) {
        v.instances.forEach((inst, k) => (v.obj as THREE.InstancedMesh).setMatrixAt(k, this.instMatrix(inst)));
        v.obj.instanceMatrix.needsUpdate = true;
        v.obj.computeBoundingSphere();
        const eg = (v as PartView & { edgeGroup?: THREE.Group }).edgeGroup;
        if (eg) eg.children.forEach((l, k) => (l.matrix.copy(this.instMatrix(v.instances[k])), l.matrixWorldNeedsUpdate = true));
      } else {
        v.obj.matrix.copy(this.instMatrix(v.instances[0]));
        v.obj.matrixWorldNeedsUpdate = true;
        if (v.edges) {
          v.edges.matrix.copy(v.obj.matrix);
          v.edges.matrixWorldNeedsUpdate = true;
        }
      }
    }
  }

  private applyVisibility() {
    for (const v of this.parts.values()) {
      const vis = this.opts.showBought || v.meta.role === 'print';
      v.obj.visible = vis;
      if (v.edges) v.edges.visible = vis && this.opts.edges;
      const eg = (v as PartView & { edgeGroup?: THREE.Group }).edgeGroup;
      if (eg) eg.visible = vis && this.opts.edges;
    }
    for (const [k, m] of this.mats) {
      const ghost = this.opts.xray && (k === 'plastic' || k === 'accent' || k === 'dark');
      m.transparent = ghost;
      m.opacity = ghost ? 0.28 : 1;
      m.depthWrite = !ghost;
      m.needsUpdate = true;
    }
    this.dimGroup.visible = this.opts.dims;
  }

  /** Geometry changed: the shown clashes are from the previous build until new ones arrive. */
  markClashesStale() {
    this.clashMat.opacity = 0.3;
  }

  /** Red volumes where parts overlap (assembled pose only); the parts get a red tint. */
  setClashes(list: { a: string; b: string; positions: Float32Array; indices: Uint32Array }[]) {
    for (const c of [...this.clashGroup.children]) {
      (c as THREE.Mesh).geometry.dispose();
      this.clashGroup.remove(c);
    }
    this.clashParts = new Set(list.flatMap((c) => [c.a, c.b]));
    this.clashMat.opacity = 0.85;
    for (const c of list) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(c.positions, 3));
      g.setIndex(new THREE.BufferAttribute(c.indices, 1));
      const mesh = new THREE.Mesh(g, this.clashMat);
      mesh.renderOrder = 10;
      this.clashGroup.add(mesh);
    }
    this.clashGroup.visible = this.opts.explode === 0;
    this.refreshHighlight();
  }

  setOptions(o: Partial<ViewOptions>) {
    const prevEdges = this.opts.edges;
    this.opts = { ...this.opts, ...o };
    if (o.explode !== undefined) {
      this.applyTransforms();
      this.clashGroup.visible = this.opts.explode === 0;
    }
    if (prevEdges !== this.opts.edges || o.showBought !== undefined || o.xray !== undefined || o.dims !== undefined || o.edges !== undefined) this.applyVisibility();
    this.labels.domElement.style.display = this.opts.dims ? '' : 'none';
  }

  requestFit() {
    this.needsFit = true;
  }

  fit() {
    const box = new THREE.Box3();
    for (const v of this.parts.values()) if (v.obj.visible) box.expandByObject(v.obj);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const r = Math.max(size.x, size.y, size.z) * 0.75;
    const dist = r / Math.sin((this.camera.fov * Math.PI) / 360) * 0.95;
    const dir = new THREE.Vector3(1, 0.62, 1.05).normalize();
    this.camera.position.copy(center.clone().add(dir.multiplyScalar(dist)));
    this.controls.target.copy(center);
    this.explodeScale = Math.max(30, r * 0.35);
    this.controls.update();
  }

  view(kind: 'iso' | 'front' | 'side' | 'top') {
    const t = this.controls.target.clone();
    const d = this.camera.position.distanceTo(t);
    const dirs = { iso: new THREE.Vector3(1, 0.62, 1.05), front: new THREE.Vector3(1, 0.15, 0), side: new THREE.Vector3(0, 0.15, 1), top: new THREE.Vector3(0.001, 1, 0) };
    this.camera.position.copy(t.clone().add(dirs[kind].normalize().multiplyScalar(d)));
    this.controls.update();
  }

  private setDims(dims: Dimension[]) {
    for (const c of [...this.dimGroup.children]) {
      this.dimGroup.remove(c);
      if (c instanceof CSS2DObject) c.element.remove();
      if (c instanceof THREE.Line) c.geometry.dispose();
    }
    const mat = new THREE.LineBasicMaterial({ color: 0x7cc4ff, transparent: true, opacity: 0.9, depthTest: false });
    for (const d of dims) {
      const a = new THREE.Vector3(...d.a);
      const b = new THREE.Vector3(...d.b);
      const g = new THREE.BufferGeometry().setFromPoints([a, b]);
      const line = new THREE.Line(g, mat);
      line.renderOrder = 10;
      this.dimGroup.add(line);
      const tickLen = 3;
      for (const p of [a, b]) {
        const tg = new THREE.BufferGeometry().setFromPoints([p.clone().add(new THREE.Vector3(0, 0, -tickLen)), p.clone().add(new THREE.Vector3(0, 0, tickLen))]);
        const t = new THREE.Line(tg, mat);
        t.renderOrder = 10;
        this.dimGroup.add(t);
      }
      const el = document.createElement('div');
      el.className = 'dim-label';
      el.innerHTML = `<span>${d.label}</span><b>${d.value.toFixed(d.value < 20 ? 1 : 0)}</b>`;
      const lab = new CSS2DObject(el);
      lab.position.copy(a.clone().add(b).multiplyScalar(0.5));
      this.dimGroup.add(lab);
    }
  }

  // ---------------------------------------------------------------- picking

  private hit(e: PointerEvent): string | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const objs = [...this.parts.values()].filter((v) => v.obj.visible).map((v) => v.obj);
    const hits = this.raycaster.intersectObjects(objs, false);
    return hits.length ? (hits[0].object.userData.partId as string) : null;
  }

  private onPointerMove(e: PointerEvent) {
    if (e.buttons) return;
    this.setHover(this.hit(e));
  }

  setHover(id: string | null) {
    if (id === this.hovered) return;
    this.hovered = id;
    this.renderer.domElement.style.cursor = id ? 'pointer' : '';
    this.refreshHighlight();
    this.onHover(id);
  }

  private pick(e: PointerEvent) {
    const id = this.hit(e);
    this.select(id === this.selected ? null : id);
    this.onPick(this.selected);
  }

  select(id: string | null) {
    this.selected = id;
    this.refreshHighlight();
  }

  private refreshHighlight() {
    for (const v of this.parts.values()) {
      const base = this.material(v.meta.finish);
      const on = v.meta.id === this.selected || v.meta.id === this.hovered;
      const bad = this.clashParts.has(v.meta.id);
      if (on || bad) {
        const m = base.clone();
        m.emissive = new THREE.Color(on ? (v.meta.id === this.selected ? 0x3d8bff : 0x2a5db0) : 0x8a1810);
        m.emissiveIntensity = on ? (v.meta.id === this.selected ? 0.55 : 0.3) : 0.45;
        m.transparent = false;
        m.opacity = 1;
        m.depthWrite = true;
        if (v.obj.material !== base) (v.obj.material as THREE.Material).dispose();
        v.obj.material = m;
      } else if (v.obj.material !== base) {
        (v.obj.material as THREE.Material).dispose();
        v.obj.material = base;
      }
    }
  }

  screenshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }
}
