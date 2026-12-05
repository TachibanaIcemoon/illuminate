import { useEffect, useImperativeHandle, useRef, type CSSProperties, type Ref } from "react";
import { ACESFilmicToneMapping, AmbientLight, Box3, BufferGeometry, Color, CylinderGeometry, DirectionalLight, DynamicDrawUsage, Group, InstancedMesh, Line, LineBasicMaterial, LineSegments, Matrix4, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, Quaternion, Raycaster, Scene, SphereGeometry, SRGBColorSpace, Vector2, Vector3, WebGLRenderer } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { atomDisplayRadius } from "./elements";
import { displayBonds } from "./bonds";
import { cellCorners, minimumImageVector, wrapPoint } from "./cellMath";
import { atomInFrame, atomViewColor, defaultMoleculeDisplay, periodicShifts, visibleAtomIndices, type MoleculeDisplaySettings } from "./moleculeView";
import type { MoleculeBond, MoleculeDataset, Vector3Tuple } from "./types";

export interface MoleculeSceneHandle { resetView(): void; capturePNG(): string | undefined }
export interface MoleculeSceneProps {
  dataset: MoleculeDataset;
  frameIndex: number;
  selectedIndices: readonly number[];
  onAtomPick(index: number, additive?: boolean): void;
  display?: MoleculeDisplaySettings;
  className?: string;
  style?: CSSProperties;
  ref?: Ref<MoleculeSceneHandle>;
}
interface Runtime {
  scene: Scene; camera: PerspectiveCamera; renderer: WebGLRenderer; controls: OrbitControls;
  group: Group; atoms?: InstancedMesh; bonds?: InstancedMesh; cell?: LineSegments; traces: Group; halo?: InstancedMesh; measure?: LineSegments;
  atomGeometry: SphereGeometry; bondGeometry: CylinderGeometry; atomMaterial: MeshStandardMaterial; bondMaterial: MeshStandardMaterial; cellMaterial: LineBasicMaterial; haloMaterial: MeshBasicMaterial; measureMaterial: LineBasicMaterial;
  center: Vector3; bounds: Box3; atomIndices: number[]; lastDataset?: MoleculeDataset; lastFrame?: number; lastDisplay?: MoleculeDisplaySettings;
  traceDataset?: MoleculeDataset; traceKey?: string; selectedColor: Color; background: Color; animationFrame: number;
  followKey?: string; followCenter?: Vector3;
}
const vector = (point: Vector3Tuple) => new Vector3(...point);
const cellEdges = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7]];
function clearTraces(runtime: Runtime) {
  for (const child of [...runtime.traces.children]) {
    const line = child as Line<BufferGeometry, LineBasicMaterial>;
    line.geometry.dispose(); line.material.dispose();
  }
  runtime.traces.clear();
}
function fitCamera(runtime: Runtime) {
  const center = runtime.bounds.getCenter(new Vector3());
  const radius = Math.max(runtime.bounds.getSize(new Vector3()).length() / 2, 1.5);
  const halfFov = Math.atan(Math.tan(runtime.camera.fov * Math.PI / 360) * Math.min(runtime.camera.aspect, 1));
  const distance = Math.max(radius / Math.sin(halfFov), 4);
  runtime.camera.near = Math.max(distance / 1000, .01);
  runtime.camera.far = Math.max(distance * 100, 1000);
  runtime.camera.position.copy(center).add(new Vector3(distance * .36, distance * .24, distance));
  runtime.camera.updateProjectionMatrix();
  runtime.controls.target.copy(center); runtime.controls.update();
}
function updateFrame(runtime: Runtime, dataset: MoleculeDataset, frameIndex: number, selected: readonly number[], display: MoleculeDisplaySettings) {
  const frame = dataset.frames[frameIndex];
  if (!frame) return;
  const datasetChanged = runtime.lastDataset !== dataset;
  const geometryChanged = datasetChanged || runtime.lastFrame !== frameIndex || runtime.lastDisplay !== display;
  if (datasetChanged) {
    const initialBounds = new Box3().setFromPoints(dataset.frames[0].positions.map(vector));
    runtime.center.copy(initialBounds.getCenter(new Vector3()));
  }
  const indices = visibleAtomIndices(dataset, frameIndex, display);
  const shifts = frame.cell ? periodicShifts(display, indices.length, frame.cell.periodic) : display.selfImage ? [[0, 0, 0] as Vector3Tuple] : [];
  const count = indices.length * shifts.length;
  if (!runtime.atoms || runtime.atoms.count !== count) {
    if (runtime.atoms) { runtime.group.remove(runtime.atoms); runtime.atoms.dispose(); }
    runtime.atoms = new InstancedMesh(runtime.atomGeometry, runtime.atomMaterial, count);
    runtime.atoms.instanceMatrix.setUsage(DynamicDrawUsage); runtime.atoms.frustumCulled = false; runtime.group.add(runtime.atoms);
  }
  const matrix = new Matrix4(), rotation = new Quaternion(), scale = new Vector3();
  const picked = new Set(selected);
  const tracked = new Set(display.trackedSerials);
  const haloCount = indices.filter(index => tracked.has(dataset.atoms[index].serial)).length * shifts.length;
  if (!runtime.halo || runtime.halo.count !== haloCount) {
    if (runtime.halo) { runtime.group.remove(runtime.halo); runtime.halo.dispose(); }
    runtime.halo = new InstancedMesh(runtime.atomGeometry, runtime.haloMaterial, haloCount);
    runtime.halo.frustumCulled = false; runtime.group.add(runtime.halo);
  }
  const points = frame.cell && display.wrap ? frame.positions.map(point => wrapPoint(frame.cell!, point)) : frame.positions;
  const translations = shifts.map(shift => frame.cell ? vector(frame.cell.a).multiplyScalar(shift[0]).addScaledVector(vector(frame.cell.b), shift[1]).addScaledVector(vector(frame.cell.c), shift[2]) : new Vector3());
  runtime.atomIndices = [];
  runtime.bounds.makeEmpty();
  let instance = 0, haloIndex = 0;
  shifts.forEach((shift, shiftIndex) => {
    const translation = translations[shiftIndex];
    indices.forEach(index => {
      const atom = atomInFrame(dataset, index, frameIndex);
      const position = vector(points[index]).add(translation).sub(runtime.center);
      runtime.bounds.expandByPoint(position);
      const radius = display.style === "space-filling" ? ({ H: 1.2, D: 1.2, C: 1.7, N: 1.55, O: 1.52, F: 1.47, P: 1.8, S: 1.8, Cl: 1.75 }[atom.element] ?? 1.8) : display.style === "sticks" ? display.bondRadius * 1.15 : display.style === "backbone" ? .2 : atomDisplayRadius(atom);
      matrix.compose(position, rotation, scale.setScalar(radius));
      runtime.atoms!.setMatrixAt(instance, matrix);
      if (tracked.has(atom.serial)) {
        matrix.compose(position, rotation, scale.setScalar(radius * 1.18));
        runtime.halo!.setMatrixAt(haloIndex++, matrix);
      }
      const color = picked.has(index) ? runtime.selectedColor.clone() : new Color(atomViewColor(atom, display));
      if (shift.some(Boolean)) color.lerp(runtime.background, .2);
      runtime.atoms!.setColorAt(instance, color);
      runtime.atomIndices.push(index); instance += 1;
    });
  });
  runtime.atoms.instanceMatrix.needsUpdate = true;
  runtime.halo.instanceMatrix.needsUpdate = true;
  if (runtime.atoms.instanceColor) runtime.atoms.instanceColor.needsUpdate = true;
  if (geometryChanged) {
    const visible = new Set(indices);
    let bonds: MoleculeBond[] = display.style === "space-filling" ? [] : displayBonds(dataset, frameIndex, display).filter(bond => visible.has(bond.a) && visible.has(bond.b));
    if (display.style === "backbone") {
      bonds = [];
      for (let index = 1; index < indices.length; index += 1) {
        const a = indices[index - 1], b = indices[index];
        if (dataset.atoms[a].chain === dataset.atoms[b].chain && vector(points[a]).distanceTo(vector(points[b])) < 6) bonds.push({ a, b, source: "inferred" });
      }
    }
    if (runtime.bonds) { runtime.group.remove(runtime.bonds); runtime.bonds.dispose(); }
    runtime.bonds = new InstancedMesh(runtime.bondGeometry, runtime.bondMaterial, bonds.length * shifts.length);
    runtime.bonds.frustumCulled = false;
    runtime.group.add(runtime.bonds);
    const up = new Vector3(0, 1, 0);
    let bondIndex = 0;
    translations.forEach(translation => bonds.forEach(bond => {
      const start = vector(points[bond.a]).add(translation).sub(runtime.center);
      const delta = frame.cell && display.wrap ? vector(minimumImageVector(frame.cell, frame.positions[bond.a], frame.positions[bond.b])) : vector(points[bond.b]).sub(vector(points[bond.a]));
      const length = delta.length();
      const midpoint = start.clone().addScaledVector(delta, .5);
      rotation.setFromUnitVectors(up, delta.clone().normalize());
      matrix.compose(midpoint, rotation, scale.set(display.bondRadius, length, display.bondRadius));
      runtime.bonds!.setMatrixAt(bondIndex++, matrix);
    }));
    runtime.bonds.instanceMatrix.needsUpdate = true;
    if (runtime.cell) { runtime.group.remove(runtime.cell); runtime.cell.geometry.dispose(); runtime.cell = undefined; }
    if (frame.cell && display.showCell) {
      const corners = cellCorners(frame.cell).map(point => vector(point).sub(runtime.center));
      corners.forEach(point => runtime.bounds.expandByPoint(point));
      const geometry = new BufferGeometry().setFromPoints(cellEdges.flatMap(([a, b]) => [corners[a], corners[b]]));
      runtime.cell = new LineSegments(geometry, runtime.cellMaterial); runtime.group.add(runtime.cell);
    }
  }
  if (runtime.measure) { runtime.group.remove(runtime.measure); runtime.measure.geometry.dispose(); runtime.measure = undefined; }
  if (selected.length === 2) {
    const first = vector(points[selected[0]]).sub(runtime.center);
    const second = frame.cell && display.wrap ? first.clone().add(vector(minimumImageVector(frame.cell, frame.positions[selected[0]], frame.positions[selected[1]]))) : vector(points[selected[1]]).sub(runtime.center);
    runtime.measure = new LineSegments(new BufferGeometry().setFromPoints([first, second]), runtime.measureMaterial); runtime.group.add(runtime.measure);
  }
  const traceKey = `${display.trackedSerials.join(",")}:${display.wrap}`;
  if (runtime.traceDataset !== dataset || runtime.traceKey !== traceKey) {
    clearTraces(runtime);
    display.trackedSerials.forEach(serial => {
      const index = dataset.atoms.findIndex(atom => atom.serial === serial);
      if (index < 0) return;
      const vertices: Vector3[] = [];
      for (let position = 1; position < dataset.frames.length; position += 1) {
        const previous = dataset.frames[position - 1], current = dataset.frames[position];
        const a = display.wrap && previous.cell ? wrapPoint(previous.cell, previous.positions[index]) : previous.positions[index];
        const b = display.wrap && current.cell ? wrapPoint(current.cell, current.positions[index]) : current.positions[index];
        if (current.cell && display.wrap) {
          const shortest = vector(minimumImageVector(current.cell, a, b)).length();
          if (vector(a).distanceTo(vector(b)) > shortest + .001) continue;
        }
        vertices.push(vector(a).sub(runtime.center), vector(b).sub(runtime.center));
      }
      const line = new LineSegments(new BufferGeometry().setFromPoints(vertices), new LineBasicMaterial({ color: runtime.selectedColor, transparent: true, opacity: .65 }));
      runtime.traces.add(line);
    });
    runtime.traceDataset = dataset; runtime.traceKey = traceKey;
  }
  for (const child of runtime.traces.children) (child as LineSegments<BufferGeometry, LineBasicMaterial>).material.color.copy(runtime.selectedColor);
  if (display.followTracked && display.trackedSerials.length) {
    const trackedPoints = dataset.atoms.flatMap((atom, index) => display.trackedSerials.includes(atom.serial) ? [vector(points[index]).sub(runtime.center)] : []);
    if (trackedPoints.length) {
      const target = trackedPoints.reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(trackedPoints.length);
      const followKey = display.trackedSerials.join(",");
      if (!datasetChanged && runtime.followCenter && runtime.followKey === followKey) {
        const change = target.clone().sub(runtime.followCenter);
        runtime.camera.position.add(change); runtime.controls.target.add(change);
      }
      runtime.followCenter = target; runtime.followKey = followKey;
    }
  } else { runtime.followCenter = undefined; runtime.followKey = undefined; }
  if (runtime.bounds.isEmpty()) runtime.bounds.set(new Vector3(-1, -1, -1), new Vector3(1, 1, 1));
  if (datasetChanged) fitCamera(runtime);
  runtime.lastDataset = dataset; runtime.lastFrame = frameIndex; runtime.lastDisplay = display;
}

export function MoleculeScene({ dataset, frameIndex, selectedIndices, onAtomPick, display, className, style, ref }: MoleculeSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<Runtime | undefined>(undefined);
  const defaultDisplay = useRef(defaultMoleculeDisplay());
  const view = useRef({ dataset, frameIndex, selectedIndices, display: display ?? defaultDisplay.current, onAtomPick });
  useEffect(() => { view.current = { dataset, frameIndex, selectedIndices, display: display ?? defaultDisplay.current, onAtomPick }; });
  useImperativeHandle(ref, () => ({
    resetView() { const runtime = runtimeRef.current; if (runtime) { fitCamera(runtime); runtime.renderer.render(runtime.scene, runtime.camera); } },
    capturePNG() { const runtime = runtimeRef.current; if (!runtime) return undefined; runtime.renderer.render(runtime.scene, runtime.camera); return runtime.renderer.domElement.toDataURL("image/png"); },
  }), []);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const scene = new Scene(), camera = new PerspectiveCamera(42, 1, .01, 10000);
    const renderer = new WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = SRGBColorSpace; renderer.toneMapping = ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    const canvas = renderer.domElement;
    canvas.tabIndex = 0; canvas.setAttribute("aria-label", "分子三维视图。拖动旋转，滚轮缩放，Ctrl 多选原子，双击复位。");
    Object.assign(canvas.style, { display: "block", width: "100%", height: "100%", touchAction: "none" });
    container.appendChild(canvas);
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    controls.dampingFactor = .08; controls.minDistance = .25; controls.maxDistance = 100000;
    scene.add(new AmbientLight(0xcfe4ec, 1.8));
    const key = new DirectionalLight(0xffffff, 3.1); key.position.set(5, 7, 9); scene.add(key);
    const fill = new DirectionalLight(0x81a9c5, 1.3); fill.position.set(-7, -2, 5); scene.add(fill);
    const group = new Group(), traces = new Group(); scene.add(group, traces);
    const runtime: Runtime = { scene, camera, renderer, controls, group, traces, atomGeometry: new SphereGeometry(1, 24, 18), bondGeometry: new CylinderGeometry(1, 1, 1, 10), atomMaterial: new MeshStandardMaterial({ color: 0xffffff, roughness: .48, metalness: .03 }), bondMaterial: new MeshStandardMaterial({ color: 0x9aa8ae, roughness: .58 }), cellMaterial: new LineBasicMaterial({ transparent: true, opacity: .8 }), haloMaterial: new MeshBasicMaterial({ color: 0xc66da4, wireframe: true, transparent: true, opacity: .65 }), measureMaterial: new LineBasicMaterial({ color: 0x1769e0 }), center: new Vector3(), bounds: new Box3(), atomIndices: [], selectedColor: new Color(), background: new Color(), animationFrame: 0 };
    runtimeRef.current = runtime;
    const draw = () => {
      const current = view.current;
      const css = getComputedStyle(container);
      runtime.background.set(current.display.background || css.getPropertyValue("--molecule-stage").trim() || "#f7f9fc");
      scene.background = runtime.background;
      runtime.selectedColor.set(css.getPropertyValue("--system-blue").trim() || "#1769e0");
      runtime.measureMaterial.color.copy(runtime.selectedColor);
      runtime.cellMaterial.color.set(css.getPropertyValue("--line-strong").trim() || "#c4cedb");
      updateFrame(runtime, current.dataset, current.frameIndex, current.selectedIndices, current.display);
      renderer.render(scene, camera);
    };
    const resize = () => {
      const previous = camera.aspect;
      const width = Math.max(container.clientWidth, 1), height = Math.max(container.clientHeight, 1);
      renderer.setSize(width, height, false); camera.aspect = width / height;
      if (runtime.lastDataset) {
        const tan = Math.tan(camera.fov * Math.PI / 360);
        const ratio = Math.sin(Math.atan(tan * Math.min(previous, 1))) / Math.sin(Math.atan(tan * Math.min(camera.aspect, 1)));
        camera.position.sub(controls.target).multiplyScalar(ratio).add(controls.target);
      }
      camera.updateProjectionMatrix(); renderer.render(scene, camera);
    };
    const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(container); resize(); draw();
    const themeObserver = new MutationObserver(draw); themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const systemTheme = window.matchMedia("(prefers-color-scheme: dark)"); systemTheme.addEventListener("change", draw);
    let pointerDown: Vector2 | undefined;
    const coordinates = (event: PointerEvent) => new Vector2(event.clientX, event.clientY);
    const onDown = (event: PointerEvent) => { pointerDown = coordinates(event); };
    const onUp = (event: PointerEvent) => {
      if (!pointerDown || pointerDown.distanceTo(coordinates(event)) > 5 || !runtime.atoms) return;
      pointerDown = undefined;
      const box = canvas.getBoundingClientRect();
      const ray = new Raycaster(); ray.setFromCamera(new Vector2((event.clientX - box.left) / box.width * 2 - 1, -(event.clientY - box.top) / box.height * 2 + 1), camera);
      const hit = ray.intersectObject(runtime.atoms)[0];
      if (hit?.instanceId !== undefined) view.current.onAtomPick(runtime.atomIndices[hit.instanceId], event.ctrlKey || event.metaKey || event.shiftKey);
    };
    const onDouble = () => { fitCamera(runtime); renderer.render(scene, camera); };
    canvas.addEventListener("pointerdown", onDown); canvas.addEventListener("pointerup", onUp); canvas.addEventListener("dblclick", onDouble);
    const animate = () => { controls.update(); renderer.render(scene, camera); runtime.animationFrame = requestAnimationFrame(animate); }; animate();
    return () => {
      cancelAnimationFrame(runtime.animationFrame); resizeObserver.disconnect(); themeObserver.disconnect(); systemTheme.removeEventListener("change", draw);
      canvas.removeEventListener("pointerdown", onDown); canvas.removeEventListener("pointerup", onUp); canvas.removeEventListener("dblclick", onDouble);
      controls.dispose(); runtime.atoms?.dispose(); runtime.bonds?.dispose(); runtime.halo?.dispose(); runtime.cell?.geometry.dispose(); runtime.measure?.geometry.dispose(); clearTraces(runtime);
      runtime.atomGeometry.dispose(); runtime.bondGeometry.dispose(); runtime.atomMaterial.dispose(); runtime.bondMaterial.dispose(); runtime.cellMaterial.dispose(); runtime.haloMaterial.dispose(); runtime.measureMaterial.dispose();
      renderer.renderLists.dispose(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); scene.clear(); runtimeRef.current = undefined;
    };
  }, []);
  useEffect(() => {
    const runtime = runtimeRef.current, container = containerRef.current;
    if (!runtime || !container) return;
    const settings = display ?? defaultDisplay.current;
    runtime.background.set(settings.background || getComputedStyle(container).getPropertyValue("--molecule-stage").trim() || "#f7f9fc");
    updateFrame(runtime, dataset, frameIndex, selectedIndices, settings);
    runtime.renderer.render(runtime.scene, runtime.camera);
  }, [dataset, frameIndex, selectedIndices, display]);
  return <div ref={containerRef} className={className} style={style} />;
}
