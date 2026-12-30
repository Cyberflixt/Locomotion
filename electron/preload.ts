import { contextBridge, ipcRenderer } from 'electron';
import type { ColumnConfig, ColumnType, DbApi } from './types';

const api: DbApi = {
  getSnapshot: () => ipcRenderer.invoke('db:snapshot'),
  createColumn: (name: string, type: ColumnType, config?: ColumnConfig | null) =>
    ipcRenderer.invoke('columns:create', { name, type, config: config ?? null }),
  updateColumn: (id, patch) => ipcRenderer.invoke('columns:update', { id, patch }),
  reorderColumns: (orderedIds) => ipcRenderer.invoke('columns:reorder', orderedIds),
  deleteColumn: (id) => ipcRenderer.invoke('columns:delete', id),
  createRow: (parentId) => ipcRenderer.invoke('rows:create', parentId),
  toggleRowOpen: (id, isOpen) => ipcRenderer.invoke('rows:toggleOpen', { id, isOpen }),
  moveRow: (payload) => ipcRenderer.invoke('rows:move', payload),
  deleteRows: (ids) => ipcRenderer.invoke('rows:deleteMany', ids),
  setCell: (rowId, columnId, value) => ipcRenderer.invoke('cell:set', { rowId, columnId, value }),
  createEnumOption: (columnId, label, color) =>
    ipcRenderer.invoke('enums:create', { columnId, label, color }),
  updateEnumOption: (id, patch) => ipcRenderer.invoke('enums:update', { id, patch }),
  reorderEnumOptions: (columnId, orderedIds) =>
    ipcRenderer.invoke('enums:reorder', { columnId, orderedIds }),
};

contextBridge.exposeInMainWorld('db', api);
