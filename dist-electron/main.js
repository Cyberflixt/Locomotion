"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const sql_js_1 = __importDefault(require("sql.js"));
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const userDataPath = electron_1.app.getPath('userData');
const dbPath = path_1.default.join(userDataPath, 'Locomotion.sqlite');
const schemaPath = path_1.default.join(__dirname, 'schema.sql');
let db;
function saveDb() {
    const data = db.export();
    fs_1.default.mkdirSync(userDataPath, { recursive: true });
    fs_1.default.writeFileSync(dbPath, Buffer.from(data));
}
function queryAll(sql, params = []) {
    const stmt = db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
        rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
}
function queryGet(sql, params = []) {
    return queryAll(sql, params)[0];
}
function runSql(sql, params = []) {
    db.run(sql, params);
}
function seedDefaultsIfEmpty() {
    const countRow = queryGet('SELECT COUNT(*) AS c FROM columns');
    if ((countRow?.c ?? 0) > 0)
        return;
    const nameCol = 'col_name';
    const doneCol = 'col_done';
    const prioCol = 'col_priority';
    runSql('INSERT INTO columns (id, name, type, position, width) VALUES (?, ?, ?, ?, ?)', [
        nameCol,
        'Name',
        'text',
        0,
        340,
    ]);
    runSql('INSERT INTO columns (id, name, type, position, width) VALUES (?, ?, ?, ?, ?)', [
        doneCol,
        'Done',
        'checkbox',
        1,
        110,
    ]);
    runSql('INSERT INTO columns (id, name, type, position, width) VALUES (?, ?, ?, ?, ?)', [
        prioCol,
        'Priority',
        'enum',
        2,
        170,
    ]);
    const opts = [
        ['opt_high', 'High', '#8f2c52', 0],
        ['opt_med', 'Medium', '#9c6e00', 1],
        ['opt_low', 'Low', '#186bb5', 2],
    ];
    for (const [id, label, color, pos] of opts) {
        runSql('INSERT INTO enum_options (id, column_id, label, color, position) VALUES (?, ?, ?, ?, ?)', [id, prioCol, label, color, pos]);
    }
    const r1 = 'row_1';
    const r2 = 'row_2';
    const r3 = 'row_3';
    runSql('INSERT INTO rows (id, parent_id, position, is_open) VALUES (?, NULL, 0, 1)', [r1]);
    runSql('INSERT INTO rows (id, parent_id, position, is_open) VALUES (?, NULL, 1, 1)', [r2]);
    runSql('INSERT INTO rows (id, parent_id, position, is_open) VALUES (?, NULL, 2, 1)', [r3]);
    runSql('INSERT INTO cells (row_id, column_id, value) VALUES (?, ?, ?)', [
        r1,
        nameCol,
        'Player character',
    ]);
    runSql('INSERT INTO cells (row_id, column_id, value) VALUES (?, ?, ?)', [r1, prioCol, 'opt_high']);
    runSql('INSERT INTO cells (row_id, column_id, value) VALUES (?, ?, ?)', [r2, nameCol, 'Movement']);
    runSql('INSERT INTO cells (row_id, column_id, value) VALUES (?, ?, ?)', [r2, doneCol, '1']);
    runSql('INSERT INTO cells (row_id, column_id, value) VALUES (?, ?, ?)', [r3, nameCol, 'Animation']);
    runSql('INSERT INTO cells (row_id, column_id, value) VALUES (?, ?, ?)', [r3, prioCol, 'opt_med']);
    saveDb();
}
function getSnapshot() {
    const columns = queryAll('SELECT * FROM columns ORDER BY position ASC');
    const enumOptions = queryAll('SELECT * FROM enum_options ORDER BY position ASC');
    const rawRows = queryAll('SELECT id, parent_id, position, is_open FROM rows ORDER BY position ASC, created_at ASC');
    const cellRows = queryAll('SELECT row_id, column_id, value FROM cells');
    const cellMap = new Map();
    for (const c of cellRows) {
        const entry = cellMap.get(c.row_id) ?? {};
        entry[c.column_id] = c.value;
        cellMap.set(c.row_id, entry);
    }
    const rows = rawRows.map((r) => ({
        ...r,
        cells: cellMap.get(r.id) ?? {},
    }));
    return { columns, enumOptions, rows };
}
function normalizePositions(parentId) {
    const siblings = parentId === null
        ? queryAll('SELECT id FROM rows WHERE parent_id IS NULL ORDER BY position ASC')
        : queryAll('SELECT id FROM rows WHERE parent_id = ? ORDER BY position ASC', [
            parentId,
        ]);
    siblings.forEach((row, idx) => {
        runSql('UPDATE rows SET position = ? WHERE id = ?', [idx, row.id]);
    });
}
function isDescendant(candidateParentId, rowId) {
    let current = candidateParentId;
    const visited = new Set();
    while (current) {
        if (current === rowId || visited.has(current))
            return true;
        visited.add(current);
        const parent = queryGet('SELECT parent_id FROM rows WHERE id = ?', [current]);
        current = parent?.parent_id ?? null;
    }
    return false;
}
function registerIpc() {
    electron_1.ipcMain.handle('db:snapshot', () => getSnapshot());
    electron_1.ipcMain.handle('columns:create', (_, { name, type, config }) => {
        const id = `col_${crypto_1.default.randomUUID().slice(0, 8)}`;
        const maxRow = queryGet('SELECT COALESCE(MAX(position), -1) AS p FROM columns');
        const pos = (maxRow?.p ?? -1) + 1;
        const serialized = config ? JSON.stringify(config) : null;
        runSql('INSERT INTO columns (id, name, type, position, width, config) VALUES (?, ?, ?, ?, 190, ?)', [id, name, type, pos, serialized]);
        saveDb();
        return queryGet('SELECT * FROM columns WHERE id = ?', [id]);
    });
    electron_1.ipcMain.handle('columns:update', (_, { id, patch, }) => {
        const current = queryGet('SELECT * FROM columns WHERE id = ?', [id]);
        if (!current)
            return;
        const nextConfig = patch.config === undefined
            ? (current.config ?? null)
            : patch.config === null
                ? null
                : JSON.stringify(patch.config);
        runSql('UPDATE columns SET name = ?, type = ?, width = ?, config = ? WHERE id = ?', [
            patch.name ?? current.name,
            patch.type ?? current.type,
            patch.width ?? current.width,
            nextConfig,
            id,
        ]);
        saveDb();
    });
    electron_1.ipcMain.handle('columns:reorder', (_, orderedIds) => {
        orderedIds.forEach((id, idx) => {
            runSql('UPDATE columns SET position = ? WHERE id = ?', [idx, id]);
        });
        saveDb();
    });
    electron_1.ipcMain.handle('columns:delete', (_, id) => {
        runSql('DELETE FROM columns WHERE id = ?', [id]);
        saveDb();
    });
    electron_1.ipcMain.handle('rows:create', (_, parentId) => {
        const id = `row_${crypto_1.default.randomUUID().slice(0, 8)}`;
        if (parentId) {
            runSql('UPDATE rows SET is_open = 1 WHERE id = ?', [parentId]);
        }
        const row = parentId === null
            ? queryGet('SELECT COALESCE(MAX(position), -1) AS p FROM rows WHERE parent_id IS NULL')
            : queryGet('SELECT COALESCE(MAX(position), -1) AS p FROM rows WHERE parent_id = ?', [parentId]);
        const pos = (row?.p ?? -1) + 1;
        runSql('INSERT INTO rows (id, parent_id, position, is_open) VALUES (?, ?, ?, 1)', [
            id,
            parentId,
            pos,
        ]);
        saveDb();
        return { id, parent_id: parentId, position: pos, is_open: 1, cells: {} };
    });
    electron_1.ipcMain.handle('rows:toggleOpen', (_, { id, isOpen }) => {
        runSql('UPDATE rows SET is_open = ? WHERE id = ?', [isOpen ? 1 : 0, id]);
        saveDb();
    });
    electron_1.ipcMain.handle('rows:move', (_, { rowId, newParentId, newPosition, }) => {
        if (rowId === newParentId || isDescendant(newParentId, rowId))
            return false;
        const existing = queryGet('SELECT parent_id FROM rows WHERE id = ?', [rowId]);
        if (!existing)
            return false;
        const oldParentId = existing.parent_id;
        const destSiblings = newParentId === null
            ? queryAll('SELECT id FROM rows WHERE parent_id IS NULL AND id != ? ORDER BY position ASC', [rowId])
            : queryAll('SELECT id FROM rows WHERE parent_id = ? AND id != ? ORDER BY position ASC', [newParentId, rowId]);
        const clampedPos = Math.max(0, Math.min(newPosition, destSiblings.length));
        destSiblings.splice(clampedPos, 0, { id: rowId });
        runSql('UPDATE rows SET parent_id = ? WHERE id = ?', [newParentId, rowId]);
        destSiblings.forEach((s, idx) => {
            runSql('UPDATE rows SET position = ? WHERE id = ?', [idx, s.id]);
        });
        if (oldParentId !== newParentId) {
            normalizePositions(oldParentId);
            if (newParentId) {
                runSql('UPDATE rows SET is_open = 1 WHERE id = ?', [newParentId]);
            }
        }
        saveDb();
        return true;
    });
    electron_1.ipcMain.handle('rows:deleteMany', (_, ids) => {
        for (const id of ids) {
            runSql('DELETE FROM rows WHERE id = ?', [id]);
        }
        saveDb();
    });
    electron_1.ipcMain.handle('cell:set', (_, { rowId, columnId, value }) => {
        if (value === null || value === '') {
            runSql('DELETE FROM cells WHERE row_id = ? AND column_id = ?', [rowId, columnId]);
        }
        else {
            runSql(`INSERT INTO cells (row_id, column_id, value)
           VALUES (?, ?, ?)
           ON CONFLICT(row_id, column_id) DO UPDATE SET value = excluded.value`, [rowId, columnId, value]);
        }
        saveDb();
    });
    electron_1.ipcMain.handle('enums:create', (_, { columnId, label, color }) => {
        const trimmed = label.trim();
        const existing = queryGet('SELECT * FROM enum_options WHERE column_id = ? AND LOWER(label) = LOWER(?)', [columnId, trimmed]);
        if (existing)
            return existing;
        const id = `opt_${crypto_1.default.randomUUID().slice(0, 8)}`;
        const maxRow = queryGet('SELECT COALESCE(MAX(position), -1) AS p FROM enum_options WHERE column_id = ?', [columnId]);
        const pos = (maxRow?.p ?? -1) + 1;
        runSql('INSERT INTO enum_options (id, column_id, label, color, position) VALUES (?, ?, ?, ?, ?)', [id, columnId, trimmed, color, pos]);
        saveDb();
        return queryGet('SELECT * FROM enum_options WHERE id = ?', [id]);
    });
    electron_1.ipcMain.handle('enums:update', (_, { id, patch }) => {
        const current = queryGet('SELECT * FROM enum_options WHERE id = ?', [id]);
        if (!current)
            return;
        runSql('UPDATE enum_options SET label = ?, color = ? WHERE id = ?', [
            patch.label ?? current.label,
            patch.color ?? current.color,
            id,
        ]);
        saveDb();
    });
    electron_1.ipcMain.handle('enums:reorder', (_, { columnId, orderedIds }) => {
        orderedIds.forEach((id, idx) => {
            runSql('UPDATE enum_options SET position = ? WHERE id = ? AND column_id = ?', [
                idx,
                id,
                columnId,
            ]);
        });
        saveDb();
    });
}
function createWindow() {
    const win = new electron_1.BrowserWindow({
        width: 1180,
        height: 760,
        backgroundColor: '#191919',
        webPreferences: {
            preload: path_1.default.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
        },
    });
    if (process.env.VITE_DEV_SERVER_URL) {
        win.loadURL(process.env.VITE_DEV_SERVER_URL);
    }
    else {
        win.loadFile(path_1.default.join(__dirname, '../dist/index.html'));
    }
    /*
    if (process.env.VITE_DEV_SERVER_URL || !app.isPackaged) {
      win.loadURL('http://localhost:5173');
    } else {
      win.loadFile(path.join(__dirname, '../dist/index.html'));
    }
    */
}
function ensureColumnsConfigColumn() {
    const cols = queryAll('PRAGMA table_info(columns)');
    if (!cols.some((c) => c.name === 'config')) {
        runSql('ALTER TABLE columns ADD COLUMN config TEXT');
        saveDb();
    }
}
async function initDatabase() {
    const SQL = await (0, sql_js_1.default)({
        locateFile: (file) => path_1.default.join(path_1.default.dirname(require.resolve('sql.js')), file),
    });
    if (fs_1.default.existsSync(dbPath)) {
        db = new SQL.Database(fs_1.default.readFileSync(dbPath));
    }
    else {
        db = new SQL.Database();
    }
    runSql('PRAGMA foreign_keys = ON;');
    db.exec(fs_1.default.readFileSync(schemaPath, 'utf-8'));
    ensureColumnsConfigColumn();
    seedDefaultsIfEmpty();
}
electron_1.app.whenReady().then(async () => {
    await initDatabase();
    registerIpc();
    createWindow();
    electron_1.app.on('activate', () => {
        if (electron_1.BrowserWindow.getAllWindows().length === 0)
            createWindow();
    });
});
electron_1.app.on('window-all-closed', () => {
    if (process.platform !== 'darwin')
        electron_1.app.quit();
});
