import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ScrewAccess } from '../assembly/fasten';
import type { Block, Dimension, Finish, Fixing, Instance } from '../assembly/types';
import type { Mat4 } from '../cad/transform';
import type { ScrewHead } from '../model/catalog/hardware';
import type { MeshPayload, PartMeta } from '../worker/protocol';
import { ScrewLayer } from './screws';

export interface ViewOptions {
  explode: number; // 0..1
  showBought: boolean;
  xray: boolean;
  dims: boolean;
  edges: boolean;
  screws: boolean;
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
  private readonly screws = new ScrewLayer();
  private clashMat = new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.85, depthTest: false });
  private clashParts = new Set<string>();
  private instList: Instance[] = [];
  private pose = new Map<Instance, THREE.Matrix4>();
  private parts = new Map<string, PartView>();
  private mats = new Map<string, THREE.MeshPhysicalMaterial>();
  private edgeMat = new THREE.LineBasicMaterial({ color: 0x0b0d10, transparent: true, opacity: 0.35 });
  private opts: ViewOptions = { explode: 0, showBought: true, xray: false, dims: true, edges: true, screws: false };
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
  /** a screw of the screws layer was clicked: its index in `Assembly.fixings` */
  onScrew: (n: number) => void = () => {};
  onHover: (id: string | null) => void = () => {};
  /** moving blocks by hand (`setMoveMode`): the block's centre is wanted at `to`; `done` on release */
  onDrag: (id: Block['id'], to: [number, number], done: boolean) => void = () => {};
  /** a block double-clicked in that mode */
  onAutoPlace: (id: Block['id']) => void = () => {};
  private blocks: Block[] = [];
  private moveMode = false;
  private hoverBlock = new Set<string>();
  private drag: { id: Block['id']; pointer: number; at: [number, number]; range: Block['range'] | null; plane: THREE.Plane; from: THREE.Vector3; ghost: THREE.Group; label: HTMLElement; to: [number, number]; moved: boolean } | null = null;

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
    this.root.add(this.screws.group);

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
    // before the orbit controls see it: a press on a block takes the block, not the camera
    host.addEventListener('pointerdown', (e) => this.grab(e), { capture: true });
    host.addEventListener('pointermove', (e) => this.dragTo(e), { capture: true });
    for (const t of ['pointerup', 'pointercancel'] as const) host.addEventListener(t, (e) => this.drop(e), { capture: true });
    this.renderer.domElement.addEventListener('dblclick', (e) => {
      const b = this.moveMode ? this.blockAt(e) : null;
      if (b) this.onAutoPlace(b.b.id);
    });
    const loop = () => {
      if (!this.drive?.frame()) this.controls.update();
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

  /** The test drive has the scene: what the editor's view was, to give it back. */
  private drive: { frame: () => boolean; back: () => void } | null = null;

  /**
   * Lend the scene to the test drive: `frame` runs before every picture and says whether it
   * has placed the camera itself. The editor's floor, dimensions,
   * clashes, highlights and picking step aside; null brings all of it back as it was.
   */
  setDrive(frame: (() => boolean) | null): { vehicle: THREE.Group; light: THREE.DirectionalLight } {
    this.drive?.back();
    this.drive = null;
    const light = this.scene.children.find((o): o is THREE.DirectionalLight => o instanceof THREE.DirectionalLight && o.castShadow)!;
    if (frame) {
      const c = this.controls;
      const was = { opts: { ...this.opts }, pose: this.pose, list: this.instList, at: this.camera.position.clone(), to: c.target.clone(), far: c.maxDistance, near: c.minDistance, pan: c.enablePan, sun: light.position.clone() };
      const own = [this.ground, this.grid];
      for (const o of own) o.visible = false;
      this.root.remove(this.dimGroup, this.clashGroup);
      this.setHover(null);
      const back = () => {
        for (const o of own) o.visible = true;
        this.root.add(this.dimGroup, this.clashGroup);
        this.root.position.set(0, 0, 0);
        this.root.rotation.set(-Math.PI / 2, 0, 0);
        this.root.updateMatrixWorld(true);
        light.position.copy(was.sun);
        light.target.position.set(0, 0, 0);
        light.target.updateMatrixWorld();
        this.camera.position.copy(was.at);
        Object.assign(c, { maxDistance: was.far, minDistance: was.near, enablePan: was.pan });
        c.target.copy(was.to);
        // (another vehicle may have been picked on the way)
        this.pose = was.list === this.instList ? was.pose : new Map();
        this.setOptions(was.opts);
      };
      this.drive = { frame, back };
      this.setOptions({ explode: 0, dims: false, screws: false });
    } else if (this.needsFit) {
      this.fit();
      this.needsFit = false;
    }
    this.refreshHighlight();
    return { vehicle: this.root, light };
  }

  /** The driven vehicle: where its frame stands (Z-up world) and the instances that moved in it. */
  setDrivePose(at: Mat4, moves: Map<number, Mat4>) {
    this.root.matrix.makeRotationX(-Math.PI / 2).multiply(new THREE.Matrix4().fromArray(at));
    this.root.matrix.decompose(this.root.position, this.root.quaternion, this.root.scale);
    this.pose = new Map([...moves].map(([k, m]) => [this.instList[k], new THREE.Matrix4().fromArray(m)]));
    this.applyTransforms();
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

  setAssembly(parts: PartMeta[], meshes: MeshPayload[], instances: Instance[], dims: Dimension[], blocks: Block[] = []) {
    this.instList = instances;
    this.blocks = blocks;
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
    if (this.needsFit && !this.drive) {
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

  /** The screws of the assembly on screen, and what the checks found out about them. */
  setScrews(fix: Fixing[], head: ScrewHead) {
    this.screws.set(fix, head);
  }

  setScrewAccess(list: ScrewAccess[]) {
    this.screws.setAccess(list);
    this.placeScrews();
  }

  pickScrew(n: number | null) {
    this.screws.pick(n);
  }

  /** The screws go where the parts their heads rest on went; an exploded view draws them out as well. */
  private placeScrews() {
    if (!this.opts.screws) return; // placed when they are shown
    this.screws.place((k) => {
      const i = this.instList[k];
      return i ? this.instMatrix(i).multiply(new THREE.Matrix4().fromArray(i.m).invert()) : null;
    }, this.opts.explode);
  }

  private applyTransforms() {
    this.placeScrews();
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
    this.screws.group.visible = this.opts.screws;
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
    if (o.screws) this.placeScrews();
    if (prevEdges !== this.opts.edges || o.showBought !== undefined || o.xray !== undefined || o.dims !== undefined || o.edges !== undefined || o.screws !== undefined) this.applyVisibility();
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
    const h = this.rayHit(e);
    return h ? (h.object.userData.partId as string) : null;
  }

  /** the ray under the pointer */
  private aim(e: MouseEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  private rayHit(e: MouseEvent): THREE.Intersection | null {
    this.aim(e);
    const objs = [...this.parts.values()].filter((v) => v.obj.visible).map((v) => v.obj);
    const hits = this.raycaster.intersectObjects(objs, false);
    return hits[0] ?? null;
  }

  private screwAt(e: MouseEvent): number | null {
    if (!this.opts.screws) return null;
    this.aim(e);
    return this.screws.hit(this.raycaster);
  }

  private onPointerMove(e: PointerEvent) {
    if (e.buttons || this.drag || this.drive) return;
    if (!this.moveMode && this.screwAt(e) !== null) {
      this.setHover(null);
      this.renderer.domElement.style.cursor = 'pointer';
      return;
    }
    if (this.moveMode) {
      const b = this.blockAt(e)?.b;
      this.markBlock(b ? b.inst.map((k) => this.instList[k].part) : []);
      this.setHover(b ? null : this.hit(e));
      this.renderer.domElement.style.cursor = b ? 'grab' : '';
      return;
    }
    this.setHover(this.hit(e));
  }

  // ---------------------------------------------------------------- moving blocks by hand

  setMoveMode(on: boolean) {
    this.moveMode = on;
    this.endDrag();
    this.markBlock([]);
    this.renderer.domElement.style.cursor = '';
  }

  private markBlock(parts: string[]) {
    if (parts.length === this.hoverBlock.size && parts.every((p) => this.hoverBlock.has(p))) return;
    this.hoverBlock = new Set(parts);
    this.refreshHighlight();
  }

  /** The block under the pointer, and where on it. */
  private blockAt(e: MouseEvent): { b: Block; p: THREE.Vector3 } | null {
    const h = this.rayHit(e);
    const view = h && this.parts.get(h.object.userData.partId as string);
    if (!h || !view) return null;
    const k = this.instList.indexOf(view.instances[h.instanceId ?? 0]);
    const b = this.blocks.find((x) => x.inst.includes(k));
    return b ? { b, p: h.point } : null;
  }

  private grab(e: PointerEvent) {
    if (!this.moveMode || this.drag || e.button !== 0 || e.target !== this.renderer.domElement) return;
    const at = this.blockAt(e);
    if (!at) return;
    e.stopPropagation();
    e.preventDefault();
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = 'grabbing';
    const box = new THREE.Box3();
    for (const k of at.b.inst) {
      const v = this.parts.get(this.instList[k].part);
      if (!v) continue;
      v.geo.computeBoundingBox();
      box.union(v.geo.boundingBox!.clone().applyMatrix4(this.instMatrix(this.instList[k])));
    }
    const size = box.getSize(new THREE.Vector3());
    const ghost = new THREE.Group();
    const solid = new THREE.BoxGeometry(size.x, size.y, size.z);
    const frame = new THREE.LineSegments(new THREE.EdgesGeometry(solid), new THREE.LineBasicMaterial({ color: 0x7cc4ff, transparent: true, depthTest: false }));
    const glass = new THREE.Mesh(solid, new THREE.MeshBasicMaterial({ color: 0x7cc4ff, transparent: true, opacity: 0.16, depthTest: false }));
    box.getCenter(frame.position);
    glass.position.copy(frame.position);
    frame.renderOrder = 12;
    glass.renderOrder = 11;
    const label = document.createElement('div');
    label.className = 'dim-label';
    const tag = new CSS2DObject(label);
    tag.position.set(frame.position.x, frame.position.y, box.max.z + 6);
    ghost.add(frame, glass, tag);
    this.root.add(ghost);
    // the pointer slides over the level it took the block at
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -at.p.y);
    this.drag = { id: at.b.id, pointer: e.pointerId, at: at.b.at, range: at.b.id === 'servo' ? null : at.b.range, plane, from: this.root.worldToLocal(at.p.clone()), ghost, label, to: at.b.at, moved: false };
    this.markBlock(at.b.inst.map((k) => this.instList[k].part));
  }

  private dragTo(e: PointerEvent) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    e.stopPropagation();
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.ray.intersectPlane(d.plane, new THREE.Vector3());
    if (!hit) return; // above the horizon
    const p = this.root.worldToLocal(hit);
    let to: [number, number] = [d.at[0] + p.x - d.from.x, d.at[1] + p.y - d.from.y];
    if (d.range) to = [Math.max(d.range.x0, Math.min(d.range.x1, to[0])), Math.max(d.range.y0, Math.min(d.range.y1, to[1]))];
    if (!d.moved && Math.hypot(to[0] - d.at[0], to[1] - d.at[1]) < 1) return;
    d.moved = true;
    d.to = to;
    d.ghost.position.set(to[0] - d.at[0], to[1] - d.at[1], 0);
    d.label.innerHTML = `<span>вперёд</span><b>${Math.round(to[0])}</b> <span>влево</span><b>${Math.round(to[1])}</b>`;
    this.onDrag(d.id, to, false);
  }

  private drop(e: PointerEvent) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    if (d.moved) {
      e.stopPropagation(); // (a press without a move still selects the part)
      this.onDrag(d.id, d.to, true);
    }
    this.endDrag();
    this.renderer.domElement.style.cursor = 'grab';
  }

  private endDrag() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    d.label.remove();
    this.root.remove(d.ghost);
    for (const o of d.ghost.children) if (o instanceof THREE.LineSegments || o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }

  setHover(id: string | null) {
    if (id === this.hovered) return;
    this.hovered = id;
    this.renderer.domElement.style.cursor = id ? 'pointer' : '';
    this.refreshHighlight();
    this.onHover(id);
  }

  private pick(e: PointerEvent) {
    if (this.drive) return;
    const n = this.screwAt(e);
    if (n !== null) {
      this.onScrew(n);
      return;
    }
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
      const on = !this.drive && (v.meta.id === this.selected || v.meta.id === this.hovered || this.hoverBlock.has(v.meta.id));
      const bad = !this.drive && this.clashParts.has(v.meta.id);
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
