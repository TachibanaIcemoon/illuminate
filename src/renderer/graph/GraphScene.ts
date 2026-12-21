import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import type { GraphEdge, GraphPosition } from "./graphData";
import {
  GRAPH_THEME_PALETTES,
  graphNodeColor,
  type GraphTheme,
} from "./graphTheme";
import { fitCloud, fitSelection, type ConceptMark } from "./graphPresentation";
import type { ProjectedGraphNode } from "./labelLayout";

export type { GraphTheme } from "./graphTheme";

export interface GraphSceneNode {
  name: string;
  position: GraphPosition;
  mark: ConceptMark;
}

export interface GraphSceneCallbacks {
  onSelect: (name: string | null) => void;
  onHover: (name: string | null) => void;
  onProjection: (nodes: readonly Omit<ProjectedGraphNode, "emphasis">[]) => void;
}

export interface GraphCameraState {
  position: GraphPosition;
  target: GraphPosition;
}

interface NodeVisual {
  group: THREE.Group;
  mark: ConceptMark;
  halo: THREE.Sprite;
  strength: number;
  fill: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  outline: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  hitTarget: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
}

export function isFiniteGraphCameraState(state: GraphCameraState): boolean {
  return [...state.position, ...state.target].every(Number.isFinite);
}

/** Disposes each shared Three.js resource exactly once. */
export function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    const meshLike = object as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (meshLike.geometry) geometries.add(meshLike.geometry);
    if (Array.isArray(meshLike.material)) {
      for (const material of meshLike.material) materials.add(material);
    } else if (meshLike.material) {
      materials.add(meshLike.material);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}

export class GraphScene {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly controls: OrbitControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly nodeVisuals = new Map<string, NodeVisual>();
  private readonly hitTargets: THREE.Object3D[] = [];
  private readonly positions = new Map<string, THREE.Vector3>();
  private readonly edgeEndpoints: readonly GraphEdge[];
  private readonly edgeColors: Float32Array;
  private readonly edgeColorAttribute: THREE.BufferAttribute;
  private readonly edgeLines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly baseDistance: number;
  private readonly glow: THREE.CanvasTexture;
  private width = 0;
  private height = 0;
  private followSelection = false;
  private selectedName: string | null = null;
  private hoveredName: string | null = null;
  private pointerHoverName: string | null = null;
  private theme: GraphTheme;
  private pointerDown: { x: number; y: number } | null = null;
  private tweenFrame = 0;
  private autoRotateFrame = 0;
  private autoRotateEnabled = false;
  private disposed = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly nodes: readonly GraphSceneNode[],
    edges: readonly GraphEdge[],
    theme: GraphTheme,
    private readonly callbacks: GraphSceneCallbacks,
    private readonly reducedMotion: boolean,
  ) {
    this.theme = theme;
    this.edgeEndpoints = edges;
    this.baseDistance = Math.min(80, Math.max(12, (9 + Math.sqrt(nodes.length)) / Math.sin(Math.PI * 25 / 180) * 1.12));

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.domElement.setAttribute("aria-label", "三维知识网络");
    this.renderer.domElement.setAttribute("role", "img");
    this.renderer.domElement.tabIndex = 0;
    this.host.append(this.renderer.domElement);

    this.camera.position.set(0, 0, this.baseDistance);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableDamping = false;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 80;
    this.controls.minPolarAngle = Math.PI / 2 - 0.55;
    this.controls.maxPolarAngle = Math.PI / 2 + 0.55;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.8;
    this.controls.autoRotateSpeed = 0.72;

    const texture = document.createElement("canvas");
    texture.width = texture.height = 96;
    const context = texture.getContext("2d")!;
    const gradient = context.createRadialGradient(48,48,0,48,48,48);
    gradient.addColorStop(0, "#fff");
    gradient.addColorStop(.26, "rgba(255,255,255,.52)");
    gradient.addColorStop(.28, "rgba(255,255,255,.95)");
    gradient.addColorStop(.30, "rgba(255,255,255,.38)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.fillRect(0,0,96,96);
    this.glow = new THREE.CanvasTexture(texture);

    const fillGeometry = new THREE.SphereGeometry(.37, 24, 16);
    const outlineGeometry = new THREE.SphereGeometry(0.44, 24, 16);
    const hitGeometry = new THREE.SphereGeometry(0.68, 10, 8);
    const hiddenHitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });

    for (const node of nodes) {
      const group = new THREE.Group();
      group.name = `concept:${node.name}`;
      group.userData.conceptName = node.name;
      group.position.fromArray(node.position);
      const outlineMaterial = new THREE.MeshBasicMaterial({
        transparent: true,
        side: THREE.BackSide,
      });
      const fillMaterial = new THREE.MeshBasicMaterial({ transparent: true });
      const outline = new THREE.Mesh(outlineGeometry, outlineMaterial);
      const fill = new THREE.Mesh(fillGeometry, fillMaterial);
      const hitTarget = new THREE.Mesh(hitGeometry, hiddenHitMaterial);
      hitTarget.userData.conceptName = node.name;
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.glow, depthWrite: false, transparent: true,
      }));
      halo.scale.setScalar(node.mark.degree >= 2 ? 4.8 : 3.4);
      halo.renderOrder = -2;
      group.add(halo, outline, fill, hitTarget);
      this.scene.add(group);
      this.nodeVisuals.set(node.name, { group, fill, outline, hitTarget, halo, mark: node.mark, strength: 1 });
      this.hitTargets.push(hitTarget);
      this.positions.set(node.name, group.position);
    }

    const edgePositions = new Float32Array(edges.length * 6);
    this.edgeColors = new Float32Array(edges.length * 6);
    edges.forEach((edge, index) => {
      const source = this.positions.get(edge.source) ?? new THREE.Vector3();
      const target = this.positions.get(edge.target) ?? new THREE.Vector3();
      edgePositions.set([source.x, source.y, source.z, target.x, target.y, target.z], index * 6);
    });
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute("position", new THREE.BufferAttribute(edgePositions, 3));
    this.edgeColorAttribute = new THREE.BufferAttribute(this.edgeColors, 3);
    edgeGeometry.setAttribute("color", this.edgeColorAttribute);
    const edgeMaterial = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
    });
    this.edgeLines = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    this.edgeLines.renderOrder = -1;
    this.scene.add(this.edgeLines);

    this.controls.addEventListener("change", this.handleControlsChange);
    this.controls.addEventListener("start", this.handleControlsStart);
    this.renderer.domElement.addEventListener("pointerdown", this.handlePointerDown);
    this.renderer.domElement.addEventListener("pointerup", this.handlePointerUp);
    this.renderer.domElement.addEventListener("pointermove", this.handlePointerMove);
    this.renderer.domElement.addEventListener("pointerleave", this.handlePointerLeave);

    this.applyAppearance();
    this.resize();
  }

  resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    const frame = fitCloud(this.nodes.map(node => node.position), width, height, this.baseDistance, this.nodes.map(node => node.mark));
    const oldFocus = this.selectedName ? this.positions.get(this.selectedName)?.clone() : null;
    this.nodes.forEach(({name}, i) => this.positions.get(name)!.fromArray(frame.positions[i]));
    const geometry = this.edgeLines.geometry;
    const points = geometry.getAttribute("position");
    this.edgeEndpoints.forEach(({source,target},i) => {
      const a = this.positions.get(source)!;
      const b = this.positions.get(target)!;
      points.setXYZ(2*i, a.x, a.y, a.z);
      points.setXYZ(2*i+1, b.x, b.y, b.z);
    });
    points.needsUpdate = true;
    geometry.computeBoundingSphere();
    if (oldFocus && this.selectedName) {
      const delta = this.positions.get(this.selectedName)!.clone().sub(oldFocus);
      this.camera.position.add(delta);
      this.controls.target.add(delta);
    }
    this.camera.fov = frame.fov;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    if(this.followSelection && this.selectedName)this.focus(this.selectedName,false);
    else this.render();
  }

  setTheme(theme: GraphTheme): void {
    if (theme === this.theme || this.disposed) return;
    this.theme = theme;
    this.applyAppearance();
    this.render();
  }

  setAutoRotate(enabled: boolean): void {
    if (this.disposed) return;
    this.autoRotateEnabled = enabled && !this.reducedMotion;
    this.controls.autoRotate = this.autoRotateEnabled;
    if (!this.autoRotateEnabled) {
      cancelAnimationFrame(this.autoRotateFrame);
      this.autoRotateFrame = 0;
      return;
    }
    if (!this.autoRotateFrame) this.autoRotateFrame = requestAnimationFrame(this.handleAutoRotateFrame);
  }

  getCameraState(): GraphCameraState {
    return {
      position: this.camera.position.toArray() as [number, number, number],
      target: this.controls.target.toArray() as [number, number, number],
    };
  }

  restoreCameraState(state: GraphCameraState): boolean {
    if (this.disposed || !isFiniteGraphCameraState(state)) return false;
    const position = new THREE.Vector3().fromArray(state.position);
    const target = new THREE.Vector3().fromArray(state.target);
    const distance = position.distanceTo(target);
    if (distance < 0.001) return false;
    const clampedDistance = THREE.MathUtils.clamp(
      distance,
      this.controls.minDistance,
      this.controls.maxDistance,
    );
    position.sub(target).setLength(clampedDistance).add(target);
    this.camera.position.copy(position);
    this.controls.target.copy(target);
    this.controls.update();
    this.render();
    return true;
  }

  copyFrameTo(context: CanvasRenderingContext2D, width: number, height: number): void {
    if (this.disposed || width <= 0 || height <= 0) return;
    this.render();
    context.drawImage(this.renderer.domElement, 0, 0, width, height);
  }

  setEmphasis(selectedName: string | null, hoveredName: string | null): void {
    if (this.disposed) return;
    this.selectedName = this.nodeVisuals.has(selectedName ?? "") ? selectedName : null;
    this.hoveredName = this.nodeVisuals.has(hoveredName ?? "") ? hoveredName : null;
    this.applyAppearance();
    this.render();
  }

  focus(name: string | null, animate = true): void {
    if (this.disposed) return;
    const target = name ? this.positions.get(name) : undefined;
    const destinationTarget = target?.clone() ?? new THREE.Vector3();
    const direction = this.camera.position.clone().sub(this.controls.target);
    if (direction.lengthSq() < 0.001) direction.set(0, 0, 1);
    direction.normalize();
    let distance=this.baseDistance;
    this.followSelection=!!target;
    if(target){
      const local=this.camera.quaternion.clone().invert();
      const names=new Set<string>();
      for(const {source,target:end} of this.edgeEndpoints){
        if(source===name)names.add(end);
        if(end===name)names.add(source);
      }
      const cluster=this.positions.size<=10?[...this.positions.keys()]:[...names];
      const offsets=cluster.map(neighbor=>
        this.positions.get(neighbor)!.clone().sub(target).applyQuaternion(local).toArray() as GraphPosition);
      const frame=fitSelection(offsets,this.width,this.height,this.camera.fov,this.baseDistance);
      destinationTarget.add(new THREE.Vector3(frame.x,frame.y,0).applyQuaternion(this.camera.quaternion));
      this.controls.maxDistance=Math.min(240,Math.max(80,frame.distance));
      distance=Math.min(frame.distance,this.controls.maxDistance);
    }
    const destinationCamera = destinationTarget.clone().addScaledVector(direction, distance);
    this.moveCamera(destinationCamera, destinationTarget, animate);
  }

  zoomBy(factor: number): void {
    if (this.disposed || !Number.isFinite(factor) || factor <= 0) return;
    this.followSelection=false;
    const target = this.controls.target.clone();
    const direction = this.camera.position.clone().sub(target);
    const distance = THREE.MathUtils.clamp(direction.length() / factor, this.controls.minDistance, this.controls.maxDistance);
    this.moveCamera(direction.setLength(distance).add(target), target, false);
  }

  reset(animate = true): void {
    this.followSelection=false;
    this.controls.maxDistance=80;
    this.moveCamera(new THREE.Vector3(0,0,this.baseDistance), new THREE.Vector3(), animate);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.tweenFrame);
    cancelAnimationFrame(this.autoRotateFrame);
    this.tweenFrame = 0;
    this.autoRotateFrame = 0;
    this.controls.autoRotate = false;
    this.controls.removeEventListener("change", this.handleControlsChange);
    this.controls.removeEventListener("start", this.handleControlsStart);
    this.controls.dispose();
    this.renderer.domElement.removeEventListener("pointerdown", this.handlePointerDown);
    this.renderer.domElement.removeEventListener("pointerup", this.handlePointerUp);
    this.renderer.domElement.removeEventListener("pointermove", this.handlePointerMove);
    this.renderer.domElement.removeEventListener("pointerleave", this.handlePointerLeave);
    this.glow.dispose();
    disposeObjectTree(this.scene);
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    if (this.renderer.domElement.parentElement === this.host) this.host.removeChild(this.renderer.domElement);
  }

  private readonly handleControlsChange = (): void => this.render();

  private readonly handleControlsStart = (): void => {
    this.followSelection=false;
    cancelAnimationFrame(this.tweenFrame);
    this.tweenFrame = 0;
  };

  private readonly handleAutoRotateFrame = (): void => {
    this.autoRotateFrame = 0;
    if (this.disposed || !this.autoRotateEnabled) return;
    if (!this.tweenFrame) this.controls.update();
    this.autoRotateFrame = requestAnimationFrame(this.handleAutoRotateFrame);
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.pointerDown = { x: event.clientX, y: event.clientY };
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (!this.pointerDown) return;
    const moved = Math.hypot(event.clientX - this.pointerDown.x, event.clientY - this.pointerDown.y);
    this.pointerDown = null;
    if (moved > 5) return;
    this.callbacks.onSelect(this.pick(event));
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (event.buttons !== 0) return;
    const name = this.pick(event);
    if (name === this.pointerHoverName) return;
    this.pointerHoverName = name;
    this.renderer.domElement.style.cursor = name ? "pointer" : "grab";
    this.callbacks.onHover(name);
  };

  private readonly handlePointerLeave = (): void => {
    this.pointerDown = null;
    this.renderer.domElement.style.cursor = "grab";
    if (this.pointerHoverName !== null) {
      this.pointerHoverName = null;
      this.callbacks.onHover(null);
    }
  };

  private pick(event: PointerEvent): string | null {
    const bounds = this.renderer.domElement.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    this.pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.hitTargets, false)[0];
    return typeof hit?.object.userData.conceptName === "string" ? hit.object.userData.conceptName : null;
  }

  private applyAppearance(): void {
    const palette = GRAPH_THEME_PALETTES[this.theme];
    const backgroundColor = new THREE.Color(palette.background);
    const outlineColor = new THREE.Color(palette.outline);
    const selectionColor = new THREE.Color(palette.selection);
    const edgeColor = new THREE.Color(palette.edge);
    const edgeMutedColor = new THREE.Color(palette.edgeMuted);
    const focusNames = [this.selectedName, this.hoveredName].filter((name): name is string => Boolean(name));
    const neighbors = new Set<string>();
    for (const edge of this.edgeEndpoints) {
      if (focusNames.includes(edge.source)) neighbors.add(edge.target);
      if (focusNames.includes(edge.target)) neighbors.add(edge.source);
    }
    const hasFocus = focusNames.length > 0;

    this.renderer.setClearColor(backgroundColor, 0);
    for (const [name, visual] of this.nodeVisuals) {
      const selected = name === this.selectedName;
      const hovered = name === this.hoveredName;
      const neighbor = neighbors.has(name);
      const baseColor = new THREE.Color(graphNodeColor(name, this.theme, visual.mark.component));
      visual.fill.material.color.copy(selected || hovered ? selectionColor : neighbor ? baseColor.clone().lerp(selectionColor, 0.35) : baseColor);
      visual.outline.material.color.copy(selected || hovered ? selectionColor : outlineColor);
      const opacity = selected || hovered ? 1 : neighbor ? 0.96 : hasFocus ? 0.42 : 0.94;
      visual.fill.material.opacity = opacity;
      visual.outline.material.opacity = selected || hovered ? 0.92 : hasFocus && !neighbor ? 0.38 : 0.9;
      visual.strength = selected ? 1.36 : hovered ? 1.28 : neighbor ? 1.1 : 1;
      visual.halo.material.color.copy(visual.fill.material.color);
      visual.halo.material.opacity = selected || hovered ? .42 : hasFocus && !neighbor ? .03 :
        visual.mark.degree >= 2 ? .26 : visual.mark.degree ? .16 : .065;
    }

    this.edgeEndpoints.forEach((edge, index) => {
      const active = focusNames.includes(edge.source) || focusNames.includes(edge.target);
      const source = this.nodeVisuals.get(edge.source);
      const tint = new THREE.Color(graphNodeColor(edge.source,this.theme,source?.mark.component));
      const color = active ? selectionColor : hasFocus ? edgeMutedColor : edgeColor.clone().lerp(tint,.55);
      this.edgeColors.set([color.r, color.g, color.b, color.r, color.g, color.b], index * 6);
    });
    this.edgeColorAttribute.needsUpdate = true;
  }

  private moveCamera(destinationCamera: THREE.Vector3, destinationTarget: THREE.Vector3, animate: boolean): void {
    cancelAnimationFrame(this.tweenFrame);
    this.tweenFrame = 0;
    if (!animate || this.reducedMotion) {
      this.camera.position.copy(destinationCamera);
      this.controls.target.copy(destinationTarget);
      this.controls.update();
      this.render();
      return;
    }

    const startCamera = this.camera.position.clone();
    const startTarget = this.controls.target.clone();
    const startedAt = performance.now();
    const tick = (timestamp: number): void => {
      if (this.disposed) return;
      const progress = Math.min(1, (timestamp - startedAt) / 220);
      const eased = progress < 0.5 ? 2 * progress * progress : 1 - Math.pow(-2 * progress + 2, 2) / 2;
      this.camera.position.lerpVectors(startCamera, destinationCamera, eased);
      this.controls.target.lerpVectors(startTarget, destinationTarget, eased);
      this.controls.update();
      if (progress < 1) this.tweenFrame = requestAnimationFrame(tick);
      else this.tweenFrame = 0;
    };
    this.tweenFrame = requestAnimationFrame(tick);
  }

  private render(): void {
    if (this.disposed) return;
    this.camera.updateMatrixWorld();
    const width = this.renderer.domElement.clientWidth;
    const height = this.renderer.domElement.clientHeight;
    if (width <= 0 || height <= 0) return;
    const local = new THREE.Vector3();
    const verticalFactor = height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    const projected = [...this.nodeVisuals].map(([name, visual]) => {
      const world = visual.group.position;
      const depth = Math.max(.001, -local.copy(world).applyMatrix4(this.camera.matrixWorldInverse).z);
      const clip = local.copy(world).project(this.camera);
      const scale = THREE.MathUtils.clamp(Math.sqrt(this.baseDistance / depth), .72, 1.7);
      const radius = visual.mark.radius * scale * visual.strength;
      visual.group.scale.setScalar(radius * depth / (.44 * verticalFactor));
      visual.hitTarget.scale.setScalar(Math.max(1, 8 / radius));
      return {
        name,
        x: (clip.x * 0.5 + 0.5) * width,
        y: (-clip.y * 0.5 + 0.5) * height,
        depth: clip.z,
        radius,
        component: visual.mark.component,
      };
    });
    this.renderer.render(this.scene, this.camera);
    this.callbacks.onProjection(projected);
  }
}
