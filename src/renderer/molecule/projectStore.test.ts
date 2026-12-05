import { describe, expect, it, vi } from "vitest";
import {
  InMemoryMoleculeProjectStore,
  loadMoleculeProject,
  type MoleculeProjectStore,
  type StoredMoleculeProject,
} from "./projectStore";
import type { MoleculeDataset } from "./types";

const TWO_FRAME_XYZ = `3
water frame 1
O 0.000 0.000 0.000
H 0.958 0.000 0.000
H -0.239 0.927 0.000
3
water frame 2
O 0.100 0.000 0.000
H 1.058 0.000 0.000
H -0.139 0.927 0.000
`;

function storedProject(
  overrides: Partial<StoredMoleculeProject> = {},
): StoredMoleculeProject {
  return {
    id: "project-1",
    title: "Water trajectory",
    filename: "water.xyz",
    createdAt: 100,
    source: new Blob([TWO_FRAME_XYZ], { type: "chemical/x-xyz" }),
    ...overrides,
  };
}

function expectedMetadata(overrides: Record<string, unknown> = {}) {
  return {
    id: "project-1",
    title: "Water trajectory",
    filename: "water.xyz",
    filenames: ["water.xyz"],
    revision: expect.any(String),
    createdAt: 100,
    ...overrides,
  };
}

const CACHED_DATASET: MoleculeDataset = {
  format: "xyz",
  title: "cached water",
  unit: "angstrom",
  sourceUnit: "angstrom",
  atoms: [
    { index: 0, serial: 1, name: "O", element: "O" },
    { index: 1, serial: 2, name: "H", element: "H" },
  ],
  frames: [{ label: "cached", positions: [[0, 0, 0], [0.95, 0, 0]] }],
  bonds: [{ a: 0, b: 1, source: "inferred" }],
};

/** The same contract can be reused for another backend without a DOM IndexedDB shim. */
function verifyStoreContract(createStore: () => MoleculeProjectStore): void {
  it("upgrades a version-one source lazily while listing only lightweight metadata", async () => {
    const store = createStore();
    await store.putProject(storedProject());

    const projects = await store.listProjects();
    expect(projects).toEqual([expectedMetadata()]);
    expect("source" in projects[0]).toBe(false);

    const project = await store.getProject("project-1");
    expect(project?.sources?.map((source) => source.name)).toEqual(["water.xyz"]);
    await expect(project?.source.text()).resolves.toBe(TWO_FRAME_XYZ);
    await expect(project?.sources?.[0].blob.text()).resolves.toBe(TWO_FRAME_XYZ);
  });

  it("renames and moves a project without replacing its file group", async () => {
    const store = createStore();
    await store.putFolder({ id: "folder-a", name: "Simulations", createdAt: 1 });
    await store.putProject(storedProject());

    await store.renameProject("project-1", "Relaxed water");
    await store.moveProject("project-1", "folder-a");

    expect(await store.listProjects()).toEqual([
      expectedMetadata({ title: "Relaxed water", folderID: "folder-a" }),
    ]);
    await expect((await store.getProject("project-1"))?.source.text()).resolves.toBe(
      TWO_FRAME_XYZ,
    );
  });

  it("deletes a folder while retaining its projects, files, and saved state", async () => {
    const store = createStore();
    await store.putFolder({ id: "folder-a", name: "Simulations", createdAt: 1 });
    await store.putProject(storedProject({ folderID: "folder-a" }));
    await store.saveProjectState("project-1", { frameIndex: 1, selected: [0, 2] });
    await store.renameFolder("folder-a", "Dynamics");

    expect(await store.listFolders()).toEqual([
      { id: "folder-a", name: "Dynamics", createdAt: 1 },
    ]);
    await store.deleteFolder("folder-a");

    expect(await store.listFolders()).toEqual([]);
    expect(await store.listProjects()).toEqual([expectedMetadata()]);
    await expect((await store.getProject("project-1"))?.source.text()).resolves.toBe(
      TWO_FRAME_XYZ,
    );
    await expect(store.getProjectState("project-1")).resolves.toEqual({
      frameIndex: 1,
      selected: [0, 2],
    });
  });

  it("deletes metadata, every source, and state for only the selected project", async () => {
    const store = createStore();
    await store.putProject(storedProject());
    await store.putProject(storedProject({ id: "project-2", title: "Second batch" }));
    await store.saveProjectState("project-1", { frameIndex: 1 });
    await store.saveProjectState("project-2", { frameIndex: 0 });

    await store.deleteProject("project-1");

    await expect(store.getProject("project-1")).resolves.toBeUndefined();
    await expect(store.getProjectState("project-1")).resolves.toBeUndefined();
    await expect(store.getProject("project-2")).resolves.toBeDefined();
    await expect(store.getProjectState("project-2")).resolves.toEqual({ frameIndex: 0 });
  });
}

describe("MoleculeProjectStore contract", () => {
  verifyStoreContract(() => new InMemoryMoleculeProjectStore());
});

describe("grouped molecule projects", () => {
  it("stores an ordered multi-file batch atomically with import metadata", async () => {
    const store = new InMemoryMoleculeProjectStore();
    const structure = new Blob(["structure-a"]);
    const trajectory = new Blob(["trajectory-a"]);

    await store.putProject(
      storedProject({
        filename: "ignored-legacy.xyz",
        source: new Blob(["ignored legacy source"]),
        sources: [
          { name: "input.lammps-data", blob: structure },
          { name: "traj.lammpstrj", blob: trajectory },
        ],
        atomCount: 192,
        frameCount: 10_001,
        importOptions: { units: "angstrom", frameStride: 2 },
      }),
    );

    expect(await store.listProjects()).toEqual([
      expectedMetadata({
        filename: "input.lammps-data",
        filenames: ["input.lammps-data", "traj.lammpstrj"],
        atomCount: 192,
        frameCount: 10_001,
        importOptions: { units: "angstrom", frameStride: 2 },
      }),
    ]);
    const restored = await store.getProject("project-1");
    expect(restored?.sources?.map((source) => source.name)).toEqual([
      "input.lammps-data",
      "traj.lammpstrj",
    ]);
    await expect(restored?.sources?.[0].blob.text()).resolves.toBe("structure-a");
    await expect(restored?.sources?.[1].blob.text()).resolves.toBe("trajectory-a");
    await expect(restored?.source.text()).resolves.toBe("structure-a");
  });

  it("isolates same-named files in separate project batches", async () => {
    const store = new InMemoryMoleculeProjectStore();
    const batch = (id: string, marker: string) =>
      storedProject({
        id,
        title: marker,
        sources: [
          { name: "input.lammps-data", blob: new Blob([`${marker}-structure`]) },
          { name: "traj.lammpstrj", blob: new Blob([`${marker}-trajectory`]) },
        ],
      });

    await store.putProject(batch("batch-a", "first"));
    await store.putProject(batch("batch-b", "second"));

    const first = await store.getProject("batch-a");
    const second = await store.getProject("batch-b");
    await expect(first?.sources?.[1].blob.text()).resolves.toBe("first-trajectory");
    await expect(second?.sources?.[1].blob.text()).resolves.toBe("second-trajectory");
  });

  it("replaces a project's whole file group without leaving removed inputs behind", async () => {
    const store = new InMemoryMoleculeProjectStore();
    await store.putProject(
      storedProject({
        sources: [
          { name: "structure.xyz", blob: new Blob(["old structure"]) },
          { name: "run-a.xyz", blob: new Blob(["old trajectory a"]) },
          { name: "run-b.xyz", blob: new Blob(["old trajectory b"]) },
        ],
      }),
    );

    await store.putProject(
      storedProject({
        title: "Updated batch",
        sources: [
          { name: "structure.xyz", blob: new Blob(["new structure"]) },
          { name: "run-c.xyz", blob: new Blob(["new trajectory c"]) },
        ],
      }),
    );

    const restored = await store.getProject("project-1");
    expect(restored?.title).toBe("Updated batch");
    expect(restored?.filenames).toEqual(["structure.xyz", "run-c.xyz"]);
    expect(restored?.sources?.map((source) => source.name)).toEqual([
      "structure.xyz",
      "run-c.xyz",
    ]);
    await expect(restored?.sources?.[1].blob.text()).resolves.toBe("new trajectory c");
  });

  it("keeps the previous complete file group when replacement validation fails", async () => {
    const store = new InMemoryMoleculeProjectStore();
    await store.putProject(
      storedProject({
        sources: [
          { name: "input.xyz", blob: new Blob(["old structure"]) },
          { name: "run.xyz", blob: new Blob(["old trajectory"]) },
        ],
        dataset: CACHED_DATASET,
      }),
    );
    await store.saveProjectState("project-1", { frameIndex: 4 });

    await expect(
      store.putProject(
        storedProject({
          title: "Broken replacement",
          sources: [
            { name: "input.xyz", blob: new Blob(["new structure"]) },
            { name: "   ", blob: new Blob(["new trajectory"]) },
          ],
        }),
      ),
    ).rejects.toThrow("源文件名不能为空");

    const restored = await store.getProject("project-1");
    expect(restored?.title).toBe("Water trajectory");
    await expect(restored?.sources?.[0].blob.text()).resolves.toBe("old structure");
    await expect(restored?.sources?.[1].blob.text()).resolves.toBe("old trajectory");
    expect(restored?.dataset?.title).toBe("cached water");
    await expect(store.getProjectState("project-1")).resolves.toEqual({ frameIndex: 4 });
  });
});

describe("per-project saved state", () => {
  it("isolates cloned state and does not touch a large source Blob", async () => {
    const store = new InMemoryMoleculeProjectStore();
    const source = new Blob([TWO_FRAME_XYZ]);
    const slice = vi.spyOn(source, "slice");
    await store.putProject(storedProject({ source }));
    const sourceCopiesAfterImport = slice.mock.calls.length;
    const firstState = { frameIndex: 1, selected: [0, 2] };

    await store.saveProjectState("project-1", firstState);
    firstState.selected.push(99);
    expect(slice).toHaveBeenCalledTimes(sourceCopiesAfterImport);

    const restored = await store.getProjectState("project-1");
    expect(restored).toEqual({ frameIndex: 1, selected: [0, 2] });
    (restored?.selected as number[]).push(88);
    await expect(store.getProjectState("project-1")).resolves.toEqual({
      frameIndex: 1,
      selected: [0, 2],
    });
  });

  it("rejects state for an unknown project", async () => {
    const store = new InMemoryMoleculeProjectStore();
    await expect(store.saveProjectState("missing", { frameIndex: 0 })).rejects.toThrow(
      "找不到要保存状态的项目",
    );
  });

  it("drops a delayed state write from the source revision replaced by append", async () => {
    const store = new InMemoryMoleculeProjectStore();
    await store.putProject(storedProject());
    const oldRevision = (await store.listProjects())[0].revision!;
    await store.saveProjectState("project-1", { frameIndex: 1 }, oldRevision);

    await store.putProject(storedProject({
      sources: [
        { name: "water.xyz", blob: new Blob([TWO_FRAME_XYZ]) },
        { name: "water-more.xyz", blob: new Blob([TWO_FRAME_XYZ]) },
      ],
    }));
    const newRevision = (await store.listProjects())[0].revision!;
    expect(newRevision).not.toBe(oldRevision);
    await expect(store.getProjectState("project-1")).resolves.toBeUndefined();

    await expect(
      store.saveProjectState("project-1", { frameIndex: 99 }, oldRevision),
    ).resolves.toBeUndefined();
    await expect(store.getProjectState("project-1")).resolves.toBeUndefined();

    await store.saveProjectState("project-1", { frameIndex: 0 }, newRevision);
    await expect(store.getProjectState("project-1")).resolves.toEqual({ frameIndex: 0 });
  });

  it("quietly drops revision-guarded writes after the project was deleted", async () => {
    const store = new InMemoryMoleculeProjectStore();
    await store.putProject(storedProject());
    const revision = (await store.listProjects())[0].revision!;
    await store.deleteProject("project-1");

    await expect(
      store.saveProjectState("project-1", { frameIndex: 1 }, revision),
    ).resolves.toBeUndefined();
    await expect(store.getProjectState("project-1")).resolves.toBeUndefined();
  });
});

describe("parsed dataset cache", () => {
  it("loads a valid cache for the current source revision without parsing the source again", async () => {
    const store = new InMemoryMoleculeProjectStore();
    await store.putProject(
      storedProject({
        filename: "broken.xyz",
        source: new Blob(["this source cannot be parsed"]),
        dataset: CACHED_DATASET,
        atomCount: CACHED_DATASET.atoms.length,
        frameCount: CACHED_DATASET.frames.length,
      }),
    );

    const loaded = await loadMoleculeProject(store, "project-1");
    expect(loaded.dataset.title).toBe("cached water");
    expect(loaded.dataset.frames).toHaveLength(1);
  });

  it("removes the old revision cache in the same replacement that changes the file group", async () => {
    const store = new InMemoryMoleculeProjectStore();
    await store.putProject(storedProject({ dataset: CACHED_DATASET }));
    const oldRevision = (await store.listProjects())[0].revision;

    await store.putProject(
      storedProject({
        filename: "broken.xyz",
        source: new Blob(["this replacement cannot be parsed"]),
      }),
    );
    const next = (await store.listProjects())[0];
    expect(next.revision).not.toBe(oldRevision);
    expect((await store.getProject("project-1"))?.dataset).toBeUndefined();
    await expect(loadMoleculeProject(store, "project-1")).rejects.toMatchObject({
      name: "MoleculeParseError",
    });
  });
});

describe("stored molecule parser round trip", () => {
  it("re-parses every frame from a saved version-one project", async () => {
    class LegacyViewStore extends InMemoryMoleculeProjectStore {
      override async getProject(id: string): Promise<StoredMoleculeProject | undefined> {
        const stored = await super.getProject(id);
        if (!stored) return undefined;
        const { sources: _sources, ...legacy } = stored;
        return legacy;
      }
    }
    const store = new LegacyViewStore();
    await store.putProject(storedProject());

    const loaded = await loadMoleculeProject(store, "project-1");
    expect(loaded.metadata.filename).toBe("water.xyz");
    expect(loaded.dataset.format).toBe("xyz");
    expect(loaded.dataset.atoms.map((atom) => atom.element)).toEqual(["O", "H", "H"]);
    expect(loaded.dataset.frames).toHaveLength(2);
    expect(loaded.dataset.frames[1].positions[0]).toEqual([0.1, 0, 0]);
  });

  it("keeps a valid project readable after another saved source fails to parse", async () => {
    const store = new InMemoryMoleculeProjectStore();
    await store.putProject(storedProject({ id: "good" }));
    await store.putProject(
      storedProject({
        id: "broken",
        title: "Broken input",
        filename: "broken.xyz",
        source: new Blob(["2\nincomplete\nH 0 0 0\n"]),
      }),
    );

    await expect(loadMoleculeProject(store, "broken")).rejects.toMatchObject({
      name: "MoleculeParseError",
    });
    const good = await loadMoleculeProject(store, "good");
    expect(good.dataset.frames).toHaveLength(2);
    expect(good.dataset.title).toBe("water frame 1");
  });
});
