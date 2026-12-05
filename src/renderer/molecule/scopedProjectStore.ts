import {
  DEFAULT_PROJECT_ID,
  deleteDocument,
  listDocuments,
  saveDocument,
} from "../workbench/persistence";
import {
  MoleculeProjectStorageError,
  type MoleculeProjectMetadata,
  type MoleculeProjectStore,
} from "./projectStore";

/** Adds unified project ownership without replacing the existing source/revision storage. */
export function scopedMoleculeProjectStore(
  base: MoleculeProjectStore,
  projectID: string,
): MoleculeProjectStore {
  const belongs = (item: { workspaceProjectID?: string }) =>
    (item.workspaceProjectID ?? DEFAULT_PROJECT_ID) === projectID;
  const owned = async (id: string) => {
    const item = (await base.listProjects()).find((item) => item.id === id);
    if (!item || !belongs(item))
      throw new MoleculeProjectStorageError("该分子资料不属于当前项目。");
    return item;
  };
  const ownedFolder = async (id: string) => {
    if (
      !(await base.listFolders()).some(
        (item) => item.id === id && belongs(item),
      )
    ) {
      throw new MoleculeProjectStorageError("该分组不属于当前项目。");
    }
  };
  const register = (item: MoleculeProjectMetadata) =>
    saveDocument("molecules", projectID, {
      ...item,
      updatedAt: item.createdAt,
    });
  return {
    async listProjects() {
      const rows = (await base.listProjects()).filter(belongs);
      const registered = new Map(
        (
          await listDocuments<MoleculeProjectMetadata>("molecules", projectID)
        ).map((item) => [item.id, item]),
      );
      for (const row of rows) {
        const previous = registered.get(row.id);
        if (
          !previous ||
          previous.title !== row.title ||
          previous.revision !== row.revision
        )
          await register(row);
      }
      return rows;
    },
    async getProject(id) {
      await owned(id);
      return base.getProject(id);
    },
    async putProject(item) {
      const existing = (await base.listProjects()).find(
        (row) => row.id === item.id,
      );
      if (existing && !belongs(existing))
        throw new MoleculeProjectStorageError("不能覆盖其他项目的分子资料。");
      if (item.folderID) await ownedFolder(item.folderID);
      const result = await base.putProject({
        ...item,
        workspaceProjectID: projectID,
      });
      await register(result);
      return result;
    },
    async renameProject(id, title) {
      await owned(id);
      await base.renameProject(id, title);
      await register(await owned(id));
    },
    async moveProject(id, folderID) {
      await owned(id);
      if (folderID) await ownedFolder(folderID);
      await base.moveProject(id, folderID);
    },
    async deleteProject(id) {
      await owned(id);
      await base.deleteProject(id);
      await deleteDocument("molecules", projectID, id);
    },
    async listFolders() {
      return (await base.listFolders()).filter(belongs);
    },
    async putFolder(folder) {
      const existing = (await base.listFolders()).find(
        (item) => item.id === folder.id,
      );
      if (existing && !belongs(existing))
        throw new MoleculeProjectStorageError("不能覆盖其他项目的分组。");
      await base.putFolder({ ...folder, workspaceProjectID: projectID });
    },
    async renameFolder(id, name) {
      await ownedFolder(id);
      await base.renameFolder(id, name);
    },
    async deleteFolder(id) {
      await ownedFolder(id);
      await base.deleteFolder(id);
    },
    async getProjectState(id) {
      await owned(id);
      return base.getProjectState(id);
    },
    async saveProjectState(id, state, expectedRevision) {
      await owned(id);
      await base.saveProjectState(id, state, expectedRevision);
    },
  };
}
