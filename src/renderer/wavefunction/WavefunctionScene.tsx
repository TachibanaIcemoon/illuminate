import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import {
  AmbientLight,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  position,
  type ElectronicVolume,
  type ElectronicReport,
  type Vec3,
} from "../../shared/wavefunction";
import type { SurfacePair } from "./geometry";
export interface WavefunctionSceneHandle {
  capturePNG(): string | undefined;
  reset(): void;
}
interface Props {
  volume?: ElectronicVolume;
  atoms?: { position: Vec3; atomicNumber: number }[];
  surfaces?: SurfacePair;
  report?: ElectronicReport;
  opacity: number;
  ref?: Ref<WavefunctionSceneHandle>;
}
export function WavefunctionScene({
  volume,
  atoms,
  surfaces,
  report,
  opacity,
  ref,
}: Props) {
  const container = useRef<HTMLDivElement>(null),
    runtime = useRef<
      | {
          renderer: WebGLRenderer;
          scene: Scene;
          camera: PerspectiveCamera;
          controls: OrbitControls;
          group: Group;
          fit: () => void;
        }
      | undefined
    >(undefined);
  const problem = useRef<HTMLParagraphElement>(null);
  const fittedInput = useRef<unknown>(undefined);
  useImperativeHandle(
    ref,
    () => ({
      capturePNG: () => {
        const r = runtime.current;
        if (!r) return undefined;
        r.renderer.render(r.scene, r.camera);
        return r.renderer.domElement.toDataURL("image/png");
      },
      reset: () => runtime.current?.fit(),
    }),
    [],
  );
  useEffect(() => {
    const host = container.current;
    if (!host) return;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({
        antialias: true,
        preserveDrawingBuffer: true,
      });
    } catch (e) {
      if (problem.current)
        problem.current.textContent =
          "三维绘制不可用：" + (e instanceof Error ? e.message : String(e));
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    const scene = new Scene();
    scene.background = new Color(
      getComputedStyle(host).getPropertyValue("--paper").trim() || "#f5f5f2",
    );
    const camera = new PerspectiveCamera(40, 1, 0.01, 10000),
      controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    const group = new Group();
    scene.add(group, new AmbientLight(0xffffff, 1.8));
    const light = new DirectionalLight(0xffffff, 2.5);
    light.position.set(8, 12, 10);
    scene.add(light);
    host.append(renderer.domElement);
    const fit = () => {
      const box = new Box3().setFromObject(group);
      if (box.isEmpty())
        box.setFromPoints([new Vector3(-2, -2, -2), new Vector3(2, 2, 2)]);
      const center = box.getCenter(new Vector3()),
        radius = Math.max(box.getSize(new Vector3()).length() / 2, 1),
        distance =
          radius /
          Math.sin(
            Math.atan(
              Math.tan((camera.fov * Math.PI) / 360) *
                Math.min(camera.aspect, 1),
            ),
          );
      camera.position
        .copy(center)
        .add(
          new Vector3(0.36, 0.25, 1).normalize().multiplyScalar(distance * 1.2),
        );
      camera.near = Math.max(distance / 1000, 0.005);
      camera.far = Math.max(distance * 100, 1000);
      camera.updateProjectionMatrix();
      controls.target.copy(center);
      controls.update();
    };
    runtime.current = { renderer, scene, camera, controls, group, fit };
    const resize = new ResizeObserver(() => {
      const w = host.clientWidth,
        h = host.clientHeight;
      if (w > 0 && h > 0) {
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
    });
    resize.observe(host);
    let frame = 0;
    const tick = () => {
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      controls.dispose();
      group.traverse((o) => {
        const m = o as Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          const ms = Array.isArray(m.material) ? m.material : [m.material];
          ms.forEach((x) => x.dispose());
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      runtime.current = undefined;
    };
  }, []);
  useEffect(() => {
    const r = runtime.current;
    if (!r) return;
    r.group.traverse((o) => {
      const m = o as Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material)
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) =>
          x.dispose(),
        );
    });
    r.group.clear();
    const atomList = volume?.atoms ?? atoms ?? [],
      sphere = new SphereGeometry(0.22, 16, 12),
      material = new MeshStandardMaterial({ roughness: 0.7 });
    const instanced = new InstancedMesh(sphere, material, atomList.length),
      mat = new Matrix4();
    atomList.forEach((a, i) => {
      mat.makeTranslation(...a.position);
      const radius = a.atomicNumber === 1 ? 0.7 : 1.2;
      mat.scale(new Vector3(radius, radius, radius));
      instanced.setMatrixAt(i, mat);
      instanced.setColorAt(
        i,
        new Color(
          (
            {
              1: "#d9dfe5",
              6: "#535b63",
              7: "#3466be",
              8: "#d5403c",
              9: "#65af70",
              15: "#ee934a",
              16: "#d3b83d",
              17: "#49a458",
            } as Record<number, string>
          )[a.atomicNumber] ?? "#b383bb",
        ),
      );
    });
    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    r.group.add(instanced);
    if (volume) {
      const corners = Array.from({ length: 8 }, (_, mask) =>
          position(
            volume,
            volume.dimensions.map((n, a) =>
              mask & (1 << a) ? n - (volume.periodic ? 0 : 1) : 0,
            ) as Vec3,
          ),
        ),
        segments: number[] = [];
      for (let i = 0; i < 8; i++)
        for (let a = 0; a < 3; a++)
          if (!(i & (1 << a)))
            segments.push(...corners[i], ...corners[i | (1 << a)]);
      const geo = new BufferGeometry();
      geo.setAttribute(
        "position",
        new BufferAttribute(new Float32Array(segments), 3),
      );
      r.group.add(
        new LineSegments(
          geo,
          new LineBasicMaterial({
            color: 0x8793a0,
            transparent: true,
            opacity: 0.55,
          }),
        ),
      );
    }
    if (surfaces) {
      [surfaces.positive, surfaces.negative].forEach((s, i) => {
        if (!s || !s.positions.length) return;
        const g = new BufferGeometry();
        g.setAttribute("position", new BufferAttribute(s.positions, 3));
        g.setAttribute("normal", new BufferAttribute(s.normals, 3));
        if (s.colors) g.setAttribute("color", new BufferAttribute(s.colors, 3));
        r.group.add(
          new Mesh(
            g,
            new MeshStandardMaterial({
              color: s.colors
                ? 0xffffff
                : (i === 0 ? surfaces.level : -surfaces.level) < 0
                  ? 0xda6058
                  : 0x3e7ed5,
              vertexColors: !!s.colors,
              side: DoubleSide,
              transparent: opacity < 1,
              opacity,
              roughness: 0.55,
              depthWrite: opacity > 0.95,
            }),
          ),
        );
      });
    }
    if (report?.paths?.length) {
      const vertices: number[] = [];
      for (const path of report.paths)
        for (let i = 1; i < path.length; i++)
          vertices.push(...path[i - 1], ...path[i]);
      const g = new BufferGeometry();
      g.setAttribute(
        "position",
        new BufferAttribute(new Float32Array(vertices), 3),
      );
      r.group.add(
        new LineSegments(g, new LineBasicMaterial({ color: 0x4ba668 })),
      );
    }
    const input = volume ?? atoms;
    if (fittedInput.current !== input) {
      fittedInput.current = input;
      r.fit();
    }
  }, [volume, atoms, surfaces, report, opacity]);
  return (
    <div className="wf-scene" ref={container} aria-label="电子结构三维视图">
      <p ref={problem} className="wf-scene-error" />
    </div>
  );
}
