import { contextBridge, ipcRenderer } from 'electron';
import type { ColumnConfig, ColumnType, DbApi } from './types';

const api: DbApi = {
  getSnapshot: () => ipcRenderer.invoke('db:snapshot'),
  pickFolder: (title) => ipcRenderer.invoke('projects:pickFolder', title),
  createProject: (payload) => ipcRenderer.invoke('projects:create', payload),
  openProject: (folderPath) => ipcRenderer.invoke('projects:open', folderPath),
  renameProject: (name) => ipcRenderer.invoke('projects:rename', name),
  moveProject: (destParentFolder) => ipcRenderer.invoke('projects:move', destParentFolder),
  deleteCurrentProject: () => ipcRenderer.invoke('projects:deleteCurrent'),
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

  listDocs: () => ipcRenderer.invoke('docs:list'),
  createDocFile: (parentPath, name) => ipcRenderer.invoke('docs:createFile', { parentPath, name }),
  createDocFolder: (parentPath, name) =>
    ipcRenderer.invoke('docs:createFolder', { parentPath, name }),
  renameDocEntry: (relativePath, newName) =>
    ipcRenderer.invoke('docs:rename', { relativePath, newName }),
  deleteDocEntry: (relativePath) => ipcRenderer.invoke('docs:delete', relativePath),
  moveDocEntry: (sourceRelativePath, destFolderPath) =>
    ipcRenderer.invoke('docs:move', { sourceRelativePath, destFolderPath }),
  copyDocEntry: (sourceRelativePath, destFolderPath) =>
    ipcRenderer.invoke('docs:copy', { sourceRelativePath, destFolderPath }),
  revealDocInExplorer: (relativePath) => ipcRenderer.invoke('docs:reveal', relativePath),
  readDocText: (relativePath) => ipcRenderer.invoke('docs:readText', relativePath),
  writeDocText: (relativePath, content) =>
    ipcRenderer.invoke('docs:writeText', { relativePath, content }),

  resolveDocMediaUrl: (relativeOrAbsPath) =>
    ipcRenderer.invoke('docs:resolveMediaUrl', relativeOrAbsPath),
  saveClipboardImage: (base64Data, mimeType) =>
    ipcRenderer.invoke('docs:saveClipboardImage', { base64Data, mimeType }),
  pickImageFile: () => ipcRenderer.invoke('docs:pickImageFile'),
  readDocBinaryBase64: (relativePath) =>
    ipcRenderer.invoke('docs:readBinary', relativePath),
  saveClipboardNativeImage: () => ipcRenderer.invoke('docs:saveClipboardNativeImage'),

  createDocDatabase: (parentPath, name) =>
    ipcRenderer.invoke('docs:createDatabase', { parentPath, name }),
  readDocDatabase: (relativePath) => ipcRenderer.invoke('docs:readDatabase', relativePath),
  writeDocDatabase: (relativePath, data) =>
    ipcRenderer.invoke('docs:writeDatabase', { relativePath, data }),
};

contextBridge.exposeInMainWorld('db', api);

type LogLevel = 'log' | 'warn' | 'error';

function sendLog(level: LogLevel, args: unknown[]) {
    const formatted = args.map((arg) => {
        if (arg instanceof Error) return arg.stack || arg.message;
        if (typeof arg === 'object' && arg !== null) {
            try {
                return JSON.stringify(arg);
            } catch {
                return String(arg);
            }
        }
        return String(arg);
    });
    ipcRenderer.send('renderer-log', level, formatted.join(' '));
}

contextBridge.exposeInMainWorld('debugLog', {
    log: (...args: unknown[]) => sendLog('log', args),
    warn: (...args: unknown[]) => sendLog('warn', args),
    error: (...args: unknown[]) => sendLog('error', args),
});
