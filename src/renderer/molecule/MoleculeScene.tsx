import { shortcutMatches } from "../app/shortcuts";
import { useEffect, useImperativeHandle, useMemo, useRef, type CSSProperties, type Ref } from "react";
import {
  AmbientLight,
  Box3,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DynamicDrawUsage,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { atomDisplayRadius, atomicNumber } from "./elements";
import { cellCorners } from "./cellMath";
import { atomInFrame, atomViewColor, defaultMoleculeDisplay, type MoleculeDisplaySettings } from "./moleculeView";
import { makeSceneFrame, measurementSegments, trackPath, traceRange, type SceneFrame } from "./trajectoryView";
import { drawSceneOverlay, type LabelAnchor } from "./sceneOverlay";
import type { MoleculeDataset, Vector3Tuple } from "./types";

export type ViewAxis = "X" | "Y" | "Z" | "iso";
export interface MoleculeSceneHandle {
  resetView(axis?: ViewAxis, fullCell?: boolean): void;
  centerOn(index: number): void;
  capturePNG(): string | undefined;
}
export interface MoleculeSceneProps {
  dataset: MoleculeDataset;
  frameIndex: number;
  selectedIndices: readonly number[];
  onAtomPick(index: number, additive?: boolean): void;
  onTogglePlay?(): void;
  onStep?(delta: number): void;
  display?: MoleculeDisplaySettings;
  geometry?: SceneFrame;
  className?: string;
  style?: CSSProperties;
  ref?: Ref<MoleculeSceneHandle>;
}
interface View {
  dataset: MoleculeDataset;
  frameIndex: number;
  selectedIndices: readonly number[];
  onAtomPick: MoleculeSceneProps["onAtomPick"];
  display: MoleculeDisplaySettings;
  geometry: SceneFrame;
}

const vec = (point: Vector3Tuple) => new Vector3(...point);
const edges = [
  [0, 1],
  [0, 2],
  [0, 4],
  [1, 3],
  [1, 5],
  [2, 3],
  [2, 6],
  [3, 7],
  [4, 5],
  [4, 6],
  [5, 7],
  [6, 7],
];
const vdw: Record<string, number> = {
  H: 1.2,
  D: 1.2,
  C: 1.7,
  N: 1.55,
  O: 1.52,
  F: 1.47,
  P: 1.8,
  S: 1.8,
  Cl: 1.75,
};

function createViewer(host: HTMLDivElement) {
  const scene = new Scene();
  const camera = new PerspectiveCamera(38, 1, 0.01, 10000);
  const renderer = new WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute(
    "aria-label",
    "分子三维视图。拖动旋转，右键平移，滚轮缩放，Ctrl 多选，双击复位。空格播放或暂停，左右箭头切换帧。",
  );
  const overlay = document.createElement("canvas");
  overlay.className = "trajectory-annotations";
  overlay.setAttribute("aria-hidden", "true");
  const hint = document.createElement("div");
  hint.className = "trajectory-hover";
  hint.hidden = true;
  host.append(canvas, overlay, hint);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  controls.dampingFactor = 0.14;
  controls.minDistance = 0.15;
  controls.maxDistance = 10_000_000;
  scene.add(new AmbientLight(0xe8efff, 1.7));
  const key = new DirectionalLight(0xfffaff, 2.1),
    fill = new DirectionalLight(0xb3dcff, 1.15);
  // Keep the key light in camera space so atoms stay legible from both sides.
  key.position.set(-4, 6, 7);
  fill.position.set(5, -2, 3);
  camera.add(key, fill);
  scene.add(camera);
  const sphere = new SphereGeometry(1, 24, 16);
  const lowSphere = new SphereGeometry(1, 10, 8);
  const cylinder = new CylinderGeometry(1, 1, 1, 10);
  const atomMaterial = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.46, metalness: 0.04 });
  const bondMaterial = new MeshStandardMaterial({ color: 0x8797ad, roughness: 0.55 });
  const cellMaterial = new LineBasicMaterial({ transparent: true, opacity: 0.58 });
  const measureMaterial = new LineBasicMaterial({ color: 0x157bff, depthTest: false, transparent: true });
  const trailMaterial = new LineBasicMaterial({ depthTest: false, transparent: true, opacity: 0.92 });
  const cellLines = new LineSegments(new BufferGeometry(), cellMaterial);
  const measure = new LineSegments(new BufferGeometry(), measureMaterial);
  measure.renderOrder = 3;
  scene.add(cellLines, measure);
  const trails: { line: LineSegments; ends: number[] }[] = [];
  const clearTrails = () => {
    for (const { line } of trails) {
      scene.remove(line);
      line.geometry.dispose();
    }
    trails.length = 0;
  };
  let atoms: InstancedMesh | undefined, bonds: InstancedMesh | undefined;
  function instances(
    current: InstancedMesh | undefined,
    count: number,
    geometry: BufferGeometry,
    material: MeshStandardMaterial,
  ) {
    if (!current || current.instanceMatrix.count < count || current.geometry !== geometry) {
      if (current) {
        scene.remove(current);
        current.dispose();
      }
      current = new InstancedMesh(geometry, material, Math.max(1, Math.ceil(count * 1.15)));
      current.instanceMatrix.setUsage(DynamicDrawUsage);
      current.frustumCulled = false;
      scene.add(current);
    }
    current.count = count;
    return current;
  }

  let view: View | undefined,
    trailKey = "",
    followKey = "",
    lastRepeat = "";
  let animation = 0,
    disposed = false;
  let anchors: LabelAnchor[] = [];
  const center = new Vector3(),
    bounds = new Box3(),
    atomBounds = new Box3(),
    background = new Color();
  scene.background = background;
  const positions: Vector3[] = [];
  function render() {
    if (!view || disposed) return;
    renderer.render(scene, camera);
    const dark = background.r * 0.213 + background.g * 0.715 + background.b * 0.072 < 0.33;
    drawSceneOverlay(overlay, camera, anchors, view.display, view.dataset, view.frameIndex, dark);
  }
  function schedule() {
    if (animation || disposed) return;
    animation = requestAnimationFrame(() => {
      animation = 0;
      controls.update();
      render();
    });
  }
  controls.addEventListener("change", schedule);

  const fit = (axis?: ViewAxis, fullCell = false) => {
    const box = fullCell || atomBounds.isEmpty() ? bounds : atomBounds;
    const target = box.getCenter(new Vector3());
    const direction =
      axis === "X"
        ? new Vector3(1, 0, 0)
        : axis === "Y"
          ? new Vector3(0, 1, 0)
          : axis === "Z"
            ? new Vector3(0, -0.000001, 1)
            : axis === "iso"
              ? view?.dataset.frames[view.frameIndex].cell
                ? new Vector3(0.24, -1, 0.19)
                : new Vector3(0.2, -0.42, 1)
              : camera.position.clone().sub(controls.target).normalize();
    // Fit against the screen extents, not the bounding sphere of vacuum plus atoms.
    direction.normalize();
    const right = new Vector3().crossVectors(camera.up, direction).normalize();
    const up = new Vector3().crossVectors(direction, right);
    const half = box.getSize(new Vector3()).multiplyScalar(0.5);
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    let distance = 2.6;
    for (const i of [-1, 1])
      for (const j of [-1, 1])
        for (const k of [-1, 1]) {
          const p = new Vector3(i * half.x, j * half.y, k * half.z);
          const size = Math.max(Math.abs(p.dot(right)) / camera.aspect, Math.abs(p.dot(up)));
          distance = Math.max(distance, p.dot(direction) + (1.1 * size) / tan);
        }
    camera.near = Math.max(distance / 5000, 0.001);
    camera.far = Math.max(distance * 200, 1000);
    camera.position.copy(target).addScaledVector(direction.normalize(), distance);
    camera.updateProjectionMatrix();
    controls.target.copy(target);
    controls.update();
    render();
  };
  function centerOn(index: number) {
    if (!view?.geometry.points[index]) return;
    const target = vec(view.geometry.points[index]).sub(center);
    camera.position.add(target.clone().sub(controls.target));
    controls.target.copy(target);
    controls.update();
    render();
  }

  function update(next: View) {
    const { dataset, frameIndex, selectedIndices, display, geometry } = next;
    const { indices, shifts, offsets, points } = geometry;
    const frame = dataset.frames[frameIndex];
    const reset = view?.dataset.frames[0].positions !== dataset.frames[0].positions;
    const rebuild = view?.geometry !== geometry;
    view = next;
    hint.hidden = true;
    if (reset)
      center.copy(new Box3().setFromPoints(dataset.frames[0].positions.map(vec)).getCenter(new Vector3()));
    const css = getComputedStyle(host);
    background.set(display.background || css.backgroundColor || "#f7f9fc");
    const dark = background.r * 0.213 + background.g * 0.715 + background.b * 0.072 < 0.33;
    cellMaterial.color.set(dark ? "#8cafe0" : "#8096b4");
    trailMaterial.color.set(display.trailColor);
    const selected = new Set(selectedIndices),
      tracked = new Set(display.trackedSerials);
    const count = indices.length * shifts.length;
    atoms = instances(atoms, count, count > 5000 ? lowSphere : sphere, atomMaterial);
    const transform = new Matrix4(),
      q = new Quaternion(),
      scale = new Vector3();
    const translations = offsets.map(vec);
    positions.length = count;
    anchors = [];
    bounds.makeEmpty();
    let labelBudget = 5000;
    let instance = 0;
    const paint = indices.map((index) => {
      const atom = atomInFrame(dataset, index, frameIndex);
      const r =
        display.style === "space-filling"
          ? (vdw[atom.element] ?? 1.8)
          : display.style === "sticks"
            ? display.bondRadius * 1.2
            : display.style === "backbone"
              ? 0.2
              : atomDisplayRadius(atom);
      return {
        color: new Color(atomViewColor(atom, display)),
        radius: r * display.atomScale,
        tracked: tracked.has(atom.serial),
      };
    });
    for (let tile = 0; tile < translations.length; tile++) {
      const translation = translations[tile];
      for (let i = 0; i < indices.length; i++) {
        const index = indices[i],
          { radius, color, tracked: isTracked } = paint[i];
        const p = (positions[instance] ??= new Vector3());
        p.fromArray(points[index]).sub(center).add(translation);
        bounds.expandByPoint(p);
        transform.compose(p, q, scale.setScalar(radius));
        atoms.setMatrixAt(instance, transform);
        atoms.setColorAt(instance, color);
        const picked = selected.has(index);
        const primary = tile === 0;
        if (
          primary &&
          (picked || isTracked || (display.labels !== "off" && display.labelScope === "all" && labelBudget-- > 0))
        ) {
          anchors.push({ atom: index, position: p, radius, selected: picked, tracked: isTracked, primary });
        }
        instance++;
      }
    }
    atoms.instanceMatrix.needsUpdate = true;
    atoms.boundingSphere = null;
    if (atoms.instanceColor) atoms.instanceColor.needsUpdate = true;
    atomBounds.copy(bounds).expandByScalar(paint.reduce((max, a) => Math.max(max, a.radius), 0.4));

    if (rebuild) {
      bonds = instances(bonds, geometry.edges.length, cylinder, bondMaterial);
      const delta = new Vector3(),
        midpoint = new Vector3(),
        up = new Vector3(0, 1, 0);
      for (let i = 0; i < geometry.edges.length; i++) {
        const [a, b] = geometry.edges[i];
        delta.subVectors(positions[b], positions[a]);
        const length = delta.length();
        midpoint.copy(positions[a]).addScaledVector(delta, 0.5);
        q.setFromUnitVectors(up, delta.normalize());
        bonds.setMatrixAt(
          i,
          transform.compose(midpoint, q, scale.set(display.bondRadius, length, display.bondRadius)),
        );
      }
      bonds.instanceMatrix.needsUpdate = true;
      const vertices: Vector3[] = [];
      if (frame.cell && display.showCell) {
        const corners = cellCorners(frame.cell).map((point) => vec(point).sub(center));
        for (const offset of translations)
          for (const [a, b] of edges)
            vertices.push(corners[a].clone().add(offset), corners[b].clone().add(offset));
      }
      cellLines.visible = vertices.length > 0;
      cellLines.geometry.dispose();
      cellLines.geometry = new BufferGeometry().setFromPoints(vertices);
    }
    if (frame.cell && display.showCell)
      for (const point of cellCorners(frame.cell)) {
        for (const offset of translations) bounds.expandByPoint(vec(point).sub(center).add(offset));
      }
    measure.visible = selectedIndices.length === 2;
    if (measure.visible) {
      const [a, b] = selectedIndices;
      const segments = measurementSegments(points[a], points[b], display.wrap ? frame.cell : undefined);
      measure.geometry.dispose();
      measure.geometry = new BufferGeometry().setFromPoints(segments.map((p) => vec(p).sub(center)));
    }

    const traceID = [...tracked].join(",") + ":" + display.wrap + ":" + display.showTrails;
    if (reset || traceID !== trailKey) {
      clearTrails();
      if (display.showTrails)
        for (const serial of tracked) {
          const index = dataset.atoms.findIndex((a) => a.serial === serial);
          if (index < 0) continue;
          const { segments, ends } = trackPath(dataset, index, display.wrap);
          const line = new LineSegments(
            new BufferGeometry().setFromPoints(segments.map((p) => vec(p).sub(center))),
            trailMaterial,
          );
          line.renderOrder = 2;
          line.frustumCulled = false;
          scene.add(line);
          trails.push({ line, ends });
        }
      trailKey = traceID;
    }
    for (const { line, ends } of trails) {
      const { first, count } = traceRange(ends, frameIndex, display.trailFrames);
      line.geometry.setDrawRange(first, count);
    }
    if (bounds.isEmpty()) bounds.set(new Vector3(-1, -1, -1), new Vector3(1, 1, 1));
    else bounds.expandByScalar(paint.reduce((max, a) => Math.max(max, a.radius), 0.4));
    const repeat = shifts.length + ":" + shifts.at(-1)?.join(",");
    if (reset || lastRepeat !== repeat) fit(reset ? "iso" : undefined);
    lastRepeat = repeat;
    const following = display.followTracked ? display.trackedSerials[0] : undefined;
    if (following !== undefined) {
      const index = dataset.atoms.findIndex((a) => a.serial === following);
      const id = following + ":" + frameIndex + ":" + repeat + ":" + display.wrap;
      if (index >= 0 && (reset || followKey !== id)) centerOn(index);
      followKey = id;
    } else followKey = "";
    render();
  }
  const resize = () => {
    const w = Math.max(1, host.clientWidth),
      h = Math.max(1, host.clientHeight);
    if (w < 2 || h < 2) return;
    renderer.setSize(w, h, false);
    overlay.width = canvas.width;
    overlay.height = canvas.height;
    const before = camera.aspect;
    camera.aspect = w / h;
    if (view) {
      const tan = Math.tan((camera.fov * Math.PI) / 360);
      const ratio =
        Math.sin(Math.atan(tan * Math.min(before, 1))) / Math.sin(Math.atan(tan * Math.min(camera.aspect, 1)));
      camera.position.sub(controls.target).multiplyScalar(ratio).add(controls.target);
    }
    camera.updateProjectionMatrix();
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  const themeChanged = () => {
    if (view) update(view);
  };
  const themeObserver = new MutationObserver(themeChanged);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const theme = window.matchMedia("(prefers-color-scheme: dark)");
  theme.addEventListener("change", themeChanged);

  let start: Vector2 | undefined,
    hover = 0;
  const ray = new Raycaster();
  function pick(e: PointerEvent) {
    if (!atoms?.count || !view) return;
    const box = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2),
      camera,
    );
    const hit = ray.intersectObject(atoms, false)[0]?.instanceId;
    if (hit !== undefined) return view.geometry.indices[hit % view.geometry.indices.length];
  }
  const leave = () => {
    hint.hidden = true;
    cancelAnimationFrame(hover);
  };
  const down = (e: PointerEvent) => {
    leave();
    start = e.button === 0 ? new Vector2(e.clientX, e.clientY) : undefined;
  };
  const up = (e: PointerEvent) => {
    const down = start;
    start = undefined;
    if (!down || down.distanceTo(new Vector2(e.clientX, e.clientY)) > 4 || !view) return;
    const index = pick(e);
    if (index !== undefined) view.onAtomPick(index, e.ctrlKey || e.metaKey || e.shiftKey);
  };
  const move = (event: PointerEvent) => {
    leave();
    if (event.buttons || !atoms || atoms.count > 25000) return;
    hover = requestAnimationFrame(() => {
      const index = pick(event);
      if (index === undefined || !view) return;
      const atom = atomInFrame(view.dataset, index, view.frameIndex);
      const z = atomicNumber(atom.element);
      hint.textContent = [
        "#" + atom.serial,
        atom.atomType && "类型 " + atom.atomType,
        z ? atom.element + " · Z=" + z : "元素未指定",
      ]
        .filter(Boolean)
        .join("  ·  ");
      hint.hidden = false;
      hint.style.left = Math.max(4, Math.min(host.clientWidth - hint.offsetWidth - 5, event.offsetX + 12)) + "px";
      hint.style.top =
        Math.max(4, Math.min(host.clientHeight - hint.offsetHeight - 5, event.offsetY + 12)) + "px";
    });
  };
  const reset = () => fit("iso");
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerleave", leave);
  canvas.addEventListener("dblclick", reset);

  return {
    update,
    centerOn,
    resetView(axis: ViewAxis = "iso", fullCell = false) {
      fit(axis, fullCell);
    },
    capturePNG() {
      render();
      const output = document.createElement("canvas");
      output.width = canvas.width;
      output.height = canvas.height;
      const ctx = output.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(canvas, 0, 0);
      ctx.drawImage(overlay, 0, 0);
      return output.toDataURL("image/png");
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(animation);
      cancelAnimationFrame(hover);
      theme.removeEventListener("change", themeChanged);
      observer.disconnect();
      themeObserver.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("dblclick", reset);
      controls.removeEventListener("change", schedule);
      controls.dispose();
      atoms?.dispose();
      bonds?.dispose();
      clearTrails();
      for (const resource of [
        sphere,
        lowSphere,
        cylinder,
        atomMaterial,
        bondMaterial,
        trailMaterial,
        cellMaterial,
        measureMaterial,
        measure.geometry,
        cellLines.geometry,
      ])
        resource.dispose();
      scene.clear();
      renderer.renderLists.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      overlay.remove();
      hint.remove();
    },
  };
}

export function MoleculeScene({
  dataset,
  frameIndex,
  selectedIndices,
  onAtomPick,
  onTogglePlay,
  onStep,
  display,
  geometry,
  className,
  style,
  ref,
}: MoleculeSceneProps) {
  const host = useRef<HTMLDivElement>(null);
  const runtime = useRef<ReturnType<typeof createViewer> | undefined>(undefined);
  const defaults = useMemo(defaultMoleculeDisplay, []);
  const settings = display ?? defaults;
  const frame = useMemo(
    () => geometry ?? makeSceneFrame(dataset, frameIndex, settings),
    [geometry, dataset, frameIndex, settings],
  );
  useImperativeHandle(
    ref,
    () => ({
      resetView: (axis, fullCell) => runtime.current?.resetView(axis, fullCell),
      centerOn: (index) => runtime.current?.centerOn(index),
      capturePNG: () => runtime.current?.capturePNG(),
    }),
    [],
  );
  useEffect(() => {
    if (!host.current) return;
    const viewer = createViewer(host.current);
    runtime.current = viewer;
    return () => {
      runtime.current = undefined;
      viewer.dispose();
    };
  }, []);
  useEffect(() => {
    runtime.current?.update({
      dataset,
      frameIndex,
      selectedIndices,
      onAtomPick,
      display: settings,
      geometry: frame,
    });
  }, [dataset, frameIndex, selectedIndices, onAtomPick, settings, frame]);
  return (
    <div
      ref={host}
      className={className}
      style={style}
      onKeyDown={(e) => {
        if (shortcutMatches("play",e.nativeEvent) && onTogglePlay) {
          e.preventDefault();
          if (!e.repeat) onTogglePlay();
        }
        const back=shortcutMatches("previousFrame",e.nativeEvent);
        if ((back || shortcutMatches("nextFrame",e.nativeEvent)) && onStep) {
          e.preventDefault();
          onStep(back ? -1 : 1);
        }
      }}
      data-atoms={frame.indices.length * frame.shifts.length}
      data-bonds={frame.edges.length}
      data-cells={frame.shifts.length}
      data-tracked={settings.trackedSerials.join(",")}
    />
  );
}
