export interface ProjectFileEntry {
  /** Relative to this project's working folder, using forward slashes. */
  path: string;
  name: string;
  size: number;
  directory: boolean;
}

export interface ProjectFileData {
  path: string;
  name: string;
  bytes: Uint8Array;
}

export interface ProjectFilesAPI {
  list(projectID: string, directory?: string): Promise<ProjectFileEntry[]>;
  read(projectID: string, path: string): Promise<ProjectFileData>;
  write(projectID: string, path: string, bytes: Uint8Array): Promise<{
    path: string;
    name: string;
    bytesWritten: number;
  }>;
  /** Copies selected originals; cancel returns an empty list. */
  importFiles(projectID: string): Promise<ProjectFileEntry[]>;
  reveal(projectID: string): Promise<void>;
}
