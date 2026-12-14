import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { elementColor, covalentRadius } from "../molecule/elements";
import { cartesian, type AtomicStructure, type Vec3 } from "./types";

export interface ModelingSceneHandle {
  fit(preset?: string): void;
  configureView(options: { zoom?: number; camera_yaw?: number; camera_pitch?: number; fit?: boolean }): void;
  png(): string | undefined;
}
interface Props {
  structure: AtomicStructure;
  preview?: boolean;
  selected: string[];
  tool: "select" | "move" | "add";
  style: "ball-stick" | "space-filling" | "sticks";
  showCell: boolean;
  showLabels: boolean;
  imageRange: number;
  onSelect(ids: string[], additive: boolean): void;
  onMove(delta: Vec3, ids: string[]): void;
  onAdd(position: Vec3): void;
  ref?: Ref<ModelingSceneHandle>;
}
interface Runtime {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  group: THREE.Group;
  fit(preset?: string): void;
}
function release(group: THREE.Object3D) {
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const m of materials) {
      (m as THREE.MeshBasicMaterial).map?.dispose();
      m.dispose();
    }
  });
}
export function ModelingScene(props: Props) {
  const host = useRef<HTMLDivElement>(null),
    runtime = useRef<Runtime | undefined>(undefined),
    latest = useRef(props);
  const [error, setError] = useState("");
  latest.current = props;
  useImperativeHandle(
    props.ref,
    () => ({
      fit: (preset) => runtime.current?.fit(preset),
      configureView: (options) => {
        const r = runtime.current;
        if (!r) return;
        if (options.fit) r.fit();
        if (options.zoom !== undefined) {
          r.camera.zoom = options.zoom;
          r.camera.updateProjectionMatrix();
        }
        if (options.camera_yaw !== undefined || options.camera_pitch !== undefined) {
          const relative = r.camera.position.clone().sub(r.controls.target);
          const spherical = new THREE.Spherical().setFromVector3(relative);
          if (options.camera_yaw !== undefined) spherical.theta = THREE.MathUtils.degToRad(options.camera_yaw);
          if (options.camera_pitch !== undefined) spherical.phi = Math.PI / 2 - THREE.MathUtils.degToRad(options.camera_pitch);
          spherical.makeSafe();
          r.camera.position.copy(r.controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
        }
        r.controls.update();
      },
      png: () => {
        const r = runtime.current;
        if (!r) return;
        r.renderer.render(r.scene, r.camera);
        return r.renderer.domElement.toDataURL("image/png");
      },
    }),
    [],
  );
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
    } catch (e) {
      setError(`三维渲染初始化失败：${String(e)}`);
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    element.append(renderer.domElement);
    const scene = new THREE.Scene(),
      group = new THREE.Group(),
      camera = new THREE.PerspectiveCamera(42, 1, 0.01, 100000);
    camera.position.set(10, 8, 12);
    if (props.preview) camera.zoom=1.2;
    scene.add(group, new THREE.AmbientLight(0xffffff, 1.6));
    const light = new THREE.DirectionalLight(0xffffff, 2.2);
    light.position.set(8, 12, 15);
    scene.add(light);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.1;
    const fit = (preset = "fit") => {
      const box = new THREE.Box3().setFromObject(group),
        center = box.isEmpty()
          ? new THREE.Vector3()
          : box.getCenter(new THREE.Vector3()),
        size = box.isEmpty()
          ? 4
          : Math.max(2, box.getSize(new THREE.Vector3()).length());
      const distance =
        (size /
          Math.tan(THREE.MathUtils.degToRad(21)) /
          Math.min(1, camera.aspect)) *
        0.65;
      const direction =
        preset === "x"
          ? new THREE.Vector3(1, 0, 0)
          : preset === "y"
            ? new THREE.Vector3(0, 1, 0.00001)
            : preset === "z"
              ? new THREE.Vector3(0, 0, 1)
              : new THREE.Vector3(1, 0.8, 1.2).normalize();
      camera.position.copy(center).addScaledVector(direction, distance);
      controls.target.copy(center);
      controls.update();
    };
    runtime.current = { renderer, scene, camera, controls, group, fit };
    const resize = () => {
      const w = element.clientWidth,
        h = element.clientHeight;
      if (!w || !h) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    let frame = 0;
    const draw = () => {
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(draw);
    };
    draw();
    const ray = new THREE.Raycaster(),
      pointer = new THREE.Vector2();
    const point = (event: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      pointer.set(
        ((event.clientX - r.left) / r.width) * 2 - 1,
        (-(event.clientY - r.top) / r.height) * 2 + 1,
      );
      ray.setFromCamera(pointer, camera);
      return ray
        .intersectObjects(group.children, true)
        .find((h) => h.object.userData.atomID || h.object.userData.bondID);
    };
    let down:
      | {
          x: number;
          y: number;
          hit?: string;
          bond?: string;
          image?: boolean;
          plane?: THREE.Plane;
          start?: THREE.Vector3;
          ids?: string[];
          additive: boolean;
          marquee?: boolean;
        }
      | undefined;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.altKey) return;
      const hit = point(e),
        data = hit?.object.userData,
        p = latest.current;
      down = {
        x: e.clientX,
        y: e.clientY,
        hit: data?.atomID,
        bond: data?.bondID,
        image: data?.image,
        additive: e.shiftKey || e.ctrlKey,
      };
      if (data?.atomID && !data.image && p.tool === "move") {
        const a = p.structure.atoms.find((a) => a.id === data.atomID)!;
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
          camera.getWorldDirection(new THREE.Vector3()),
          new THREE.Vector3(...a.position),
        );
        down.plane = plane;
        down.start =
          ray.ray.intersectPlane(plane, new THREE.Vector3()) ?? undefined;
        down.ids = p.selected.includes(a.id) ? p.selected : [a.id];
        p.onSelect(down.ids, false);
        controls.enabled = false;
        e.stopImmediatePropagation();
        renderer.domElement.setPointerCapture(e.pointerId);
      } else if (!hit && e.shiftKey && p.tool === "select") {
        down.marquee = true;
        controls.enabled = false;
        e.stopImmediatePropagation();
        renderer.domElement.setPointerCapture(e.pointerId);
      }
    };
    const onUp = (e: PointerEvent) => {
      const start = down;
      down = undefined;
      controls.enabled = true;
      if (!start) return;
      const p = latest.current,
        moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4;
      if (start.plane && start.start && moved) {
        point(e);
        const q = ray.ray.intersectPlane(start.plane, new THREE.Vector3());
        if (q) p.onMove(q.sub(start.start).toArray() as Vec3, start.ids ?? []);
      } else if (start.marquee && moved) {
        const r = renderer.domElement.getBoundingClientRect(),
          x0 = Math.min(e.clientX, start.x),
          x1 = Math.max(e.clientX, start.x),
          y0 = Math.min(e.clientY, start.y),
          y1 = Math.max(e.clientY, start.y);
        const ids = p.structure.atoms
          .filter((a) => {
            const v = new THREE.Vector3(...a.position).project(camera),
              x = r.left + ((v.x + 1) / 2) * r.width,
              y = r.top + ((1 - v.y) / 2) * r.height;
            return (
              v.z > -1 && v.z < 1 && x >= x0 && x <= x1 && y >= y0 && y <= y1
            );
          })
          .map((a) => a.id);
        p.onSelect(ids, true);
      } else if (!moved) {
        if (start.image) return;
        if (start.hit) p.onSelect([start.hit], start.additive);
        else if (start.bond) {
          const b = p.structure.bonds.find((b) => b.id === start.bond);
          if (b) p.onSelect([b.begin, b.end], start.additive);
        } else if (p.tool === "add") {
          point(e);
          const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
            camera.getWorldDirection(new THREE.Vector3()),
            controls.target,
          );
          const q = ray.ray.intersectPlane(plane, new THREE.Vector3());
          if (q) p.onAdd(q.toArray() as Vec3);
        } else p.onSelect([], false);
      }
    };
    renderer.domElement.addEventListener("pointerdown", onDown, true);
    renderer.domElement.addEventListener("pointerup", onUp, true);
    const cancel = () => {
      down = undefined;
      controls.enabled = true;
    };
    renderer.domElement.addEventListener("pointercancel", cancel);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      renderer.domElement.removeEventListener("pointerdown", onDown, true);
      renderer.domElement.removeEventListener("pointerup", onUp, true);
      renderer.domElement.removeEventListener("pointercancel", cancel);
      controls.dispose();
      release(group);
      renderer.dispose();
      renderer.domElement.remove();
      runtime.current = undefined;
    };
  }, []);
  const previousID = useRef("");
  useEffect(() => {
    const r = runtime.current;
    if (!r) return;
    release(r.group);
    r.group.clear();
    const doc = props.structure,
      lookup = new Map(doc.atoms.map((a) => [a.id, a]));
    const material = (color: number, image = false) =>
      new THREE.MeshPhongMaterial({
        color,
        transparent: image,
        opacity: image ? 0.25 : 1,
      });
    const sphere = new THREE.SphereGeometry(
      1,
      doc.atoms.length > 1000 ? 10 : 20,
      12,
    );
    const cylinder = (
      start: THREE.Vector3,
      end: THREE.Vector3,
      radius: number,
      mat: THREE.Material,
      data: Record<string, unknown>,
    ) => {
      const delta = end.clone().sub(start),
        length = delta.length();
      if (length < 1e-8) return;
      const mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius, length, 8),
        mat,
      );
      mesh.position.copy(start).add(end).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        delta.normalize(),
      );
      mesh.userData = data;
      r.group.add(mesh);
    };
    const shifts: Vec3[] = [[0, 0, 0]];
    const range = Math.min(2, props.imageRange);
    if (range && doc.atoms.length)
      for (let x = -range; x <= range; x++)
        for (let y = -range; y <= range; y++)
          for (let z = -range; z <= range; z++)
            if (
              (x || y || z) &&
              (!x || doc.pbc[0]) &&
              (!y || doc.pbc[1]) &&
              (!z || doc.pbc[2]) &&
              shifts.length * doc.atoms.length < 5000
            )
              shifts.push([x, y, z]);
    for (const shift of shifts) {
      const delta = cartesian(shift, doc.cell),
        image = shift.some(Boolean);
      for (const [i, a] of doc.atoms.entries()) {
        const radius =
          props.style === "space-filling"
            ? Math.max(0.7, covalentRadius(a.element) * 1.6)
            : props.style === "sticks"
              ? 0.13
              : Math.max(0.2, covalentRadius(a.element) * 0.44);
        const mesh = new THREE.Mesh(
          sphere,
          material(elementColor(a.element), image),
        );
        mesh.scale.setScalar(radius);
        mesh.position.set(
          a.position[0] + delta[0],
          a.position[1] + delta[1],
          a.position[2] + delta[2],
        );
        mesh.userData = { atomID: a.id, image };
        r.group.add(mesh);
        if (!image && props.selected.includes(a.id)) {
          const halo = new THREE.Mesh(
            new THREE.SphereGeometry(radius * 1.26, 12, 10),
            new THREE.MeshBasicMaterial({ color: 0x579de1, wireframe: true }),
          );
          halo.position.copy(mesh.position);
          r.group.add(halo);
        }
        if (!image && props.showLabels && i < 1000) {
          const canvas = document.createElement("canvas");
          canvas.width = 256;
          canvas.height = 64;
          const ctx = canvas.getContext("2d")!;
          ctx.font = "32px sans-serif";
          ctx.textAlign = "center";
          ctx.fillStyle = "#77899f";
          ctx.fillText(
            `${i + 1} ${a.element}${a.fixed.some(Boolean) ? " ▣" : ""}`,
            128,
            42,
          );
          const sprite = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: new THREE.CanvasTexture(canvas),
              depthTest: false,
            }),
          );
          sprite.scale.set(1.8, 0.45, 1);
          sprite.position
            .copy(mesh.position)
            .add(new THREE.Vector3(0, radius + 0.3, 0));
          r.group.add(sprite);
        }
      }
      if (props.style !== "space-filling")
        for (const b of doc.bonds) {
          const a = lookup.get(b.begin),
            c = lookup.get(b.end);
          if (!a || !c) continue;
          const extra = cartesian(b.image, doc.cell),
            start = new THREE.Vector3(
              a.position[0] + delta[0],
              a.position[1] + delta[1],
              a.position[2] + delta[2],
            ),
            end = new THREE.Vector3(
              c.position[0] + delta[0] + extra[0],
              c.position[1] + delta[1] + extra[1],
              c.position[2] + delta[2] + extra[2],
            );
          const axis = end.clone().sub(start).normalize(),
            viewDirection = props.preview && b.order > 1 ? r.camera.getWorldDirection(new THREE.Vector3()) : undefined,
            side = new THREE.Vector3()
              .crossVectors(
                axis,
                viewDirection && Math.abs(axis.dot(viewDirection)) < 0.99 ? viewDirection :
                Math.abs(axis.z) < 0.9
                  ? new THREE.Vector3(0, 0, 1)
                  : new THREE.Vector3(0, 1, 0),
              )
              .normalize()
              .multiplyScalar(props.preview ? 0.165 : 0.12),
            offsets =
              b.order === 2 ? [-0.5, 0.5] : b.order === 3 ? [-1, 0, 1] : [0];
          for (const value of offsets)
            cylinder(
              start.clone().addScaledVector(side, value),
              end.clone().addScaledVector(side, value),
              b.order === 2 || b.order === 3 ? (props.preview ? 0.04 : 0.06) : b.order > 1 ? 0.06 : 0.085,
              material(
                props.selected.includes(a.id) && props.selected.includes(c.id)
                  ? 0x579de1
                  : 0x7e8997,
                image,
              ),
              { bondID: b.id, image },
            );
        }
    }
    if (props.showCell && doc.cell.some((v) => v.some(Boolean))) {
      const corners = Array.from(
        { length: 8 },
        (_, i) =>
          new THREE.Vector3(
            ...cartesian(
              [i & 1 ? 1 : 0, i & 2 ? 1 : 0, i & 4 ? 1 : 0],
              doc.cell,
            ),
          ),
      );
      for (let i = 0; i < 8; i++)
        for (const bit of [1, 2, 4])
          if (!(i & bit))
            cylinder(
              corners[i],
              corners[i | bit],
              0.025,
              material(0x8390a2),
              {},
            );
    }
    if (previousID.current !== doc.id) {
      r.fit();
      previousID.current = doc.id;
    }
    return () => {
      sphere.dispose();
    };
  }, [
    props.structure,
    props.selected,
    props.style,
    props.showCell,
    props.showLabels,
    props.imageRange,
  ]);
  return (
    <div
      className="modeling-scene"
      ref={host}
      tabIndex={0}
      aria-label="三维原子视图。拖动旋转，滚轮缩放，右键平移，Shift加选"
    >
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
