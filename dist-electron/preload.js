"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const api = {
    getSnapshot: () => electron_1.ipcRenderer.invoke('db:snapshot'),
    pickFolder: (title) => electron_1.ipcRenderer.invoke('projects:pickFolder', title),
    createProject: (payload) => electron_1.ipcRenderer.invoke('projects:create', payload),
    openProject: (folderPath) => electron_1.ipcRenderer.invoke('projects:open', folderPath),
    renameProject: (name) => electron_1.ipcRenderer.invoke('projects:rename', name),
    moveProject: (destParentFolder) => electron_1.ipcRenderer.invoke('projects:move', destParentFolder),
    deleteCurrentProject: () => electron_1.ipcRenderer.invoke('projects:deleteCurrent'),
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
    listDocs: () => electron_1.ipcRenderer.invoke('docs:list'),
    createDocFile: (parentPath, name) => electron_1.ipcRenderer.invoke('docs:createFile', { parentPath, name }),
    createDocFolder: (parentPath, name) => electron_1.ipcRenderer.invoke('docs:createFolder', { parentPath, name }),
    renameDocEntry: (relativePath, newName) => electron_1.ipcRenderer.invoke('docs:rename', { relativePath, newName }),
    deleteDocEntry: (relativePath) => electron_1.ipcRenderer.invoke('docs:delete', relativePath),
    moveDocEntry: (sourceRelativePath, destFolderPath) => electron_1.ipcRenderer.invoke('docs:move', { sourceRelativePath, destFolderPath }),
    copyDocEntry: (sourceRelativePath, destFolderPath) => electron_1.ipcRenderer.invoke('docs:copy', { sourceRelativePath, destFolderPath }),
    revealDocInExplorer: (relativePath) => electron_1.ipcRenderer.invoke('docs:reveal', relativePath),
    readDocText: (relativePath) => electron_1.ipcRenderer.invoke('docs:readText', relativePath),
    writeDocText: (relativePath, content) => electron_1.ipcRenderer.invoke('docs:writeText', { relativePath, content }),
    resolveDocMediaUrl: (relativeOrAbsPath) => electron_1.ipcRenderer.invoke('docs:resolveMediaUrl', relativeOrAbsPath),
    saveClipboardImage: (base64Data, mimeType) => electron_1.ipcRenderer.invoke('docs:saveClipboardImage', { base64Data, mimeType }),
    pickImageFile: () => electron_1.ipcRenderer.invoke('docs:pickImageFile'),
    readDocBinaryBase64: (relativePath) => electron_1.ipcRenderer.invoke('docs:readBinary', relativePath),
    saveClipboardNativeImage: () => electron_1.ipcRenderer.invoke('docs:saveClipboardNativeImage'),
    createDocDatabase: (parentPath, name) => electron_1.ipcRenderer.invoke('docs:createDatabase', { parentPath, name }),
    readDocDatabase: (relativePath) => electron_1.ipcRenderer.invoke('docs:readDatabase', relativePath),
    writeDocDatabase: (relativePath, data) => electron_1.ipcRenderer.invoke('docs:writeDatabase', { relativePath, data }),
};
electron_1.contextBridge.exposeInMainWorld('db', api);
function sendLog(level, args) {
    const formatted = args.map((arg) => {
        if (arg instanceof Error)
            return arg.stack || arg.message;
        if (typeof arg === 'object' && arg !== null) {
            try {
                return JSON.stringify(arg);
            }
            catch {
                return String(arg);
            }
        }
        return String(arg);
    });
    electron_1.ipcRenderer.send('renderer-log', level, formatted.join(' '));
}
electron_1.contextBridge.exposeInMainWorld('debugLog', {
    log: (...args) => sendLog('log', args),
    warn: (...args) => sendLog('warn', args),
    error: (...args) => sendLog('error', args),
});
