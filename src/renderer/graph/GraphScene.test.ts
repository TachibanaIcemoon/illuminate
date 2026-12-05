import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

import { disposeObjectTree, isFiniteGraphCameraState } from "./GraphScene";

describe("disposeObjectTree", () => {
  it("disposes shared geometries and materials exactly once", () => {
    const root = new THREE.Group();
    const geometry = new THREE.SphereGeometry(1);
    const material = new THREE.MeshBasicMaterial();
    const secondMaterial = new THREE.LineBasicMaterial();
    root.add(new THREE.Mesh(geometry, material));
    root.add(new THREE.Mesh(geometry, [material, secondMaterial]));
    const geometryDispose = vi.spyOn(geometry, "dispose");
    const materialDispose = vi.spyOn(material, "dispose");
    const secondDispose = vi.spyOn(secondMaterial, "dispose");

    disposeObjectTree(root);

    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(materialDispose).toHaveBeenCalledTimes(1);
    expect(secondDispose).toHaveBeenCalledTimes(1);
  });
});

describe("isFiniteGraphCameraState", () => {
  it("rejects non-finite camera coordinates before restoring a saved view", () => {
    expect(
      isFiniteGraphCameraState({ position: [0, 0, 20], target: [0, 0, 0] }),
    ).toBe(true);
    expect(
      isFiniteGraphCameraState({ position: [0, Number.NaN, 20], target: [0, 0, 0] }),
    ).toBe(false);
  });
});
