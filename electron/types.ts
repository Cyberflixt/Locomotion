export type ColumnType = 'text' | 'number' | 'enum' | 'checkbox' | 'progress' | 'date';

export type ProgressDisplayMode = 'text' | 'bar' | 'bar-text';

export type DateShowMode = 'target' | 'remaining';

export type DateFormatMode = 'local' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY/MM/DD';

export type DropIntent = 'above' | 'inside' | 'below';

export type ProgressScopeMode = 'children' | 'descendants';

export interface DatabaseFileData {
  columns: ColumnDef[];
  enumOptions: EnumOption[];
  rows: RowRecord[];
}

export type DocSortMode =
  | 'name-asc'
  | 'name-desc'
  | 'modified-asc'
  | 'modified-desc'
  | 'created-asc'
  | 'created-desc';

export interface DocEntry {
  name: string;
  relativePath: string; // e.g. "Guides/combat.md" or "Images"
  parentPath: string;   // "" for docs root, or "Images"
  kind: 'file' | 'folder' | 'database';
  extension: string;    // ".md", ".png", "" for folders
  createdAt: number;    // ms epoch
  modifiedAt: number;   // ms epoch
}

export interface ColumnConfig {
    sourceColumnId?: string;
    progressScope?: ProgressScopeMode;
    displayMode?: ProgressDisplayMode;
    startColor?: string;
    endColor?: string;
    dateShow?: DateShowMode;
    dateFormat?: DateFormatMode;
    leafOnlyCheckbox?: boolean;
}

export interface ColumnDef {
  id: string;
  name: string;
  type: ColumnType;
  position: number;
  width: number;
  config?: string | null;
}

export interface EnumOption {
  id: string;
  column_id: string;
  label: string;
  color: string;
  position: number;
}

export interface RowRecord {
  id: string;
  parent_id: string | null;
  position: number;
  is_open: number;
  cells: Record<string, string | null>;
}

export interface ProjectInfo {
  id: string;
  name: string;
  rootPath: string;
  dbPath: string;
  createdAt: string;
}

export interface DatabaseSnapshot {
  project: ProjectInfo;
  projects: ProjectInfo[];
  columns: ColumnDef[];
  enumOptions: EnumOption[];
  rows: RowRecord[];
}

export interface DbApi {
  getSnapshot: () => Promise<DatabaseSnapshot>;
  pickFolder: (title?: string) => Promise<string | null>;
  createProject: (payload: { name: string; parentFolder: string }) => Promise<DatabaseSnapshot>;
  openProject: (folderPath: string) => Promise<DatabaseSnapshot>;
  renameProject: (name: string) => Promise<DatabaseSnapshot>;
  moveProject: (destParentFolder: string) => Promise<DatabaseSnapshot>;
  deleteCurrentProject: () => Promise<DatabaseSnapshot>;
  createColumn: (name: string, type: ColumnType, config?: ColumnConfig | null) => Promise<ColumnDef>;
  updateColumn: (
    id: string,
    patch: { name?: string; type?: ColumnType; width?: number; config?: ColumnConfig | null }
  ) => Promise<void>;
  reorderColumns: (orderedIds: string[]) => Promise<void>;
  deleteColumn: (id: string) => Promise<void>;
  createRow: (parentId: string | null) => Promise<RowRecord>;
  toggleRowOpen: (id: string, isOpen: boolean) => Promise<void>;
  moveRow: (payload: {
    rowId: string;
    newParentId: string | null;
    newPosition: number;
  }) => Promise<void>;
  deleteRows: (ids: string[]) => Promise<void>;
  setCell: (rowId: string, columnId: string, value: string | null) => Promise<void>;
  createEnumOption: (columnId: string, label: string, color: string) => Promise<EnumOption>;
  updateEnumOption: (id: string, patch: { label?: string; color?: string }) => Promise<void>;
  reorderEnumOptions: (columnId: string, orderedIds: string[]) => Promise<void>;

  listDocs: () => Promise<DocEntry[]>;
  createDocFile: (parentPath: string, name: string) => Promise<string>;
  createDocFolder: (parentPath: string, name: string) => Promise<string>;
  renameDocEntry: (relativePath: string, newName: string) => Promise<string>;
  deleteDocEntry: (relativePath: string) => Promise<void>;
  moveDocEntry: (sourceRelativePath: string, destFolderPath: string) => Promise<string>;
  copyDocEntry: (sourceRelativePath: string, destFolderPath: string) => Promise<string>;
  revealDocInExplorer: (relativePath: string) => Promise<void>;
  readDocText: (relativePath: string) => Promise<string>;
  writeDocText: (relativePath: string, content: string) => Promise<void>;

  resolveDocMediaUrl: (relativeOrAbsPath: string) => Promise<string>;
  saveClipboardImage: (base64Data: string, mimeType: string) => Promise<string>;
  pickImageFile: () => Promise<string | null>;
  readDocBinaryBase64: (relativePath: string) => Promise<{ mime: string; dataUrl: string }>;
  saveClipboardNativeImage: () => Promise<string | null>;

  createDocDatabase: (parentPath: string, name: string) => Promise<string>;
  readDocDatabase: (relativePath: string) => Promise<DatabaseFileData>;
  writeDocDatabase: (relativePath: string, data: DatabaseFileData) => Promise<void>;
}

declare global {
  interface Window {
    db: DbApi;
  }
}
