"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const api = {
    getSnapshot: () => electron_1.ipcRenderer.invoke('db:snapshot'),
    createColumn: (name, type, config) => electron_1.ipcRenderer.invoke('columns:create', { name, type, config: config ?? null }),
    updateColumn: (id, patch) => electron_1.ipcRenderer.invoke('columns:update', { id, patch }),
    reorderColumns: (orderedIds) => electron_1.ipcRenderer.invoke('columns:reorder', orderedIds),
    deleteColumn: (id) => electron_1.ipcRenderer.invoke('columns:delete', id),
    createRow: (parentId) => electron_1.ipcRenderer.invoke('rows:create', parentId),
    toggleRowOpen: (id, isOpen) => electron_1.ipcRenderer.invoke('rows:toggleOpen', { id, isOpen }),
    moveRow: (payload) => electron_1.ipcRenderer.invoke('rows:move', payload),
    deleteRows: (ids) => electron_1.ipcRenderer.invoke('rows:deleteMany', ids),
    setCell: (rowId, columnId, value) => electron_1.ipcRenderer.invoke('cell:set', { rowId, columnId, value }),
    createEnumOption: (columnId, label, color) => electron_1.ipcRenderer.invoke('enums:create', { columnId, label, color }),
    updateEnumOption: (id, patch) => electron_1.ipcRenderer.invoke('enums:update', { id, patch }),
    reorderEnumOptions: (columnId, orderedIds) => electron_1.ipcRenderer.invoke('enums:reorder', { columnId, orderedIds }),
};
electron_1.contextBridge.exposeInMainWorld('db', api);
