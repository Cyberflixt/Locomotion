export type ColumnType = 'text' | 'number' | 'enum' | 'checkbox' | 'progress' | 'date';

export type ProgressDisplayMode = 'text' | 'bar' | 'bar-text';

export type DateShowMode = 'target' | 'remaining';

export type DateFormatMode = 'local' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY/MM/DD';

export interface ColumnConfig {
  sourceColumnId?: string;
  displayMode?: ProgressDisplayMode;
  startColor?: string;
  endColor?: string;
  dateShow?: DateShowMode;
  dateFormat?: DateFormatMode;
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

export interface DatabaseSnapshot {
  columns: ColumnDef[];
  enumOptions: EnumOption[];
  rows: RowRecord[];
}

export type DropIntent = 'above' | 'inside' | 'below';

export interface DbApi {
  getSnapshot: () => Promise<DatabaseSnapshot>;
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
}

declare global {
  interface Window {
    db: DbApi;
  }
}