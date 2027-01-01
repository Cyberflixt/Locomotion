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
const url_1 = require("url");
const DB_EXT = '.db.json';
const COMPOUND_EXTS = ['.db.json'];
const logFilePath = path_1.default.join(electron_1.app.getPath('userData'), 'renderer-debug.log');
function splitEntryName(fileName, isFolder) {
    if (isFolder)
        return { base: fileName, ext: '' };
    const lower = fileName.toLowerCase();
    for (const compound of COMPOUND_EXTS) {
        if (lower.endsWith(compound)) {
            return {
                base: fileName.slice(0, fileName.length - compound.length),
                ext: fileName.slice(fileName.length - compound.length),
            };
        }
    }
    const idx = fileName.lastIndexOf('.');
    if (idx <= 0)
        return { base: fileName, ext: '' };
    return {
        base: fileName.slice(0, idx),
        ext: fileName.slice(idx),
    };
}
function nextAvailableCopyPath(destDir, sourceName, isFolder) {
    const { base, ext } = splitEntryName(sourceName, isFolder);
    const match = /^(.*?)(?: \((\d+)\))$/.exec(base);
    const rootBase = match ? match[1] : base;
    let n = match ? Number(match[2]) + 1 : 1;
    while (true) {
        const candidate = `${rootBase} (${n})${ext}`;
        const fullPath = path_1.default.join(destDir, candidate);
        if (!fs_1.default.existsSync(fullPath)) {
            return fullPath;
        }
        n += 1;
    }
}
function createDefaultDatabaseData() {
    const nameCol = 'col_name';
    const doneCol = 'col_done';
    const prioCol = 'col_priority';
    return {
        columns: [
            { id: nameCol, name: 'Name', type: 'text', position: 0, width: 340, config: null },
            { id: doneCol, name: 'Done', type: 'checkbox', position: 1, width: 110, config: null },
            { id: prioCol, name: 'Priority', type: 'enum', position: 2, width: 170, config: null },
        ],
        enumOptions: [
            { id: 'opt_high', column_id: prioCol, label: 'High', color: '#8f2c52', position: 0 },
            { id: 'opt_med', column_id: prioCol, label: 'Medium', color: '#9c6e00', position: 1 },
            { id: 'opt_low', column_id: prioCol, label: 'Low', color: '#186bb5', position: 2 },
        ],
        rows: [
            {
                id: 'row_1',
                parent_id: null,
                position: 0,
                is_open: 1,
                cells: { [nameCol]: 'First item', [prioCol]: 'opt_med' },
            },
        ],
    };
}
function nextUniqueImagePath(imagesDir, ext) {
    fs_1.default.mkdirSync(imagesDir, { recursive: true });
    let counter = 0;
    while (true) {
        counter += 1;
        const suffix = crypto_1.default.randomBytes(3).toString('hex');
        const filename = `img_${Date.now()}_${counter}_${suffix}${ext}`;
        const fullPath = path_1.default.join(imagesDir, filename);
        if (!fs_1.default.existsSync(fullPath)) {
            return fullPath;
        }
    }
}
// Helper to resolve either a docs-relative path or an external/absolute path
function resolveMediaTarget(rawPath) {
    const cleaned = rawPath.trim();
    if (cleaned.startsWith('locomotion-media://')) {
        return decodeURIComponent(cleaned.replace('locomotion-media://', ''));
    }
    if (path_1.default.isAbsolute(cleaned)) {
        return cleaned;
    }
    return resolveInsideProject(cleaned);
}
const userDataPath = electron_1.app.getPath('userData');
const registryPath = path_1.default.join(userDataPath, 'projects.json');
const schemaPath = path_1.default.join(__dirname, 'schema.sql');
let SQL;
let db;
let activeProject;
function getProjectRoot() {
    const projRoot = path_1.default.resolve(activeProject.rootPath);
    fs_1.default.mkdirSync(projRoot, { recursive: true });
    return projRoot;
}
function resolveInsideProject(relativePath) {
    const projRoot = getProjectRoot();
    const normalized = relativePath.replace(/^\/+/, '');
    const resolved = path_1.default.resolve(projRoot, normalized);
    if (resolved !== projRoot && !resolved.startsWith(projRoot + path_1.default.sep)) {
        throw new Error('Path escapes project docs directory');
    }
    return resolved;
}
function toPosixRel(docsRoot, fullPath) {
    return path_1.default.relative(docsRoot, fullPath).split(path_1.default.sep).join('/');
}
function sanitizeEntryName(raw, isFile) {
    let name = raw.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-');
    if (!name)
        name = isFile ? 'Untitled.md' : 'New Folder';
    if (isFile && !path_1.default.extname(name)) {
        name = `${name}.md`;
    }
    return name;
}
function nextAvailablePath(targetPath) {
    if (!fs_1.default.existsSync(targetPath))
        return targetPath;
    const dir = path_1.default.dirname(targetPath);
    const ext = path_1.default.extname(targetPath);
    const base = path_1.default.basename(targetPath, ext);
    let i = 1;
    while (true) {
        const candidate = path_1.default.join(dir, `${base} (${i})${ext}`);
        if (!fs_1.default.existsSync(candidate))
            return candidate;
        i += 1;
    }
}
function walkDocs(dir, docsRoot, out) {
    const entries = fs_1.default.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        // skip hidden folder starting with .
        if (entry.name.length > 0 && entry.name[0] === '.')
            continue;
        if (entry.name === "locomotion.sqlite")
            continue; // hide db
        const full = path_1.default.join(dir, entry.name);
        const stat = fs_1.default.statSync(full);
        const rel = toPosixRel(docsRoot, full);
        const parentRel = toPosixRel(docsRoot, dir);
        const isFolder = entry.isDirectory();
        const isDbFile = !isFolder && entry.name.toLowerCase().endsWith(DB_EXT);
        out.push({
            name: entry.name,
            relativePath: rel,
            parentPath: parentRel === '.' ? '' : parentRel,
            kind: isFolder ? 'folder' : isDbFile ? 'database' : 'file',
            extension: isFolder ? '' : isDbFile ? DB_EXT : path_1.default.extname(entry.name).toLowerCase(),
            createdAt: stat.birthtimeMs || stat.ctimeMs,
            modifiedAt: stat.mtimeMs,
        });
        if (isFolder) {
            walkDocs(full, docsRoot, out);
        }
    }
}
function toProjectInfo(p) {
    return {
        ...p,
        dbPath: path_1.default.join(p.rootPath, 'locomotion.sqlite'),
    };
}
function sanitizeFolderName(name) {
    const cleaned = name
        .trim()
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
        .replace(/\s+/g, '-');
    return cleaned || 'untitled-project';
}
function loadRegistry() {
    try {
        if (fs_1.default.existsSync(registryPath)) {
            const parsed = JSON.parse(fs_1.default.readFileSync(registryPath, 'utf-8'));
            if (Array.isArray(parsed.projects)) {
                return {
                    activeId: parsed.activeId ?? null,
                    projects: parsed.projects,
                };
            }
        }
    }
    catch {
        // Fall through to default registry
    }
    return { activeId: null, projects: [] };
}
function saveRegistry(registry) {
    fs_1.default.mkdirSync(userDataPath, { recursive: true });
    fs_1.default.writeFileSync(registryPath, JSON.stringify(registry, null, 2));
}
function saveDb() {
    if (!activeProject || !db)
        return;
    const info = toProjectInfo(activeProject);
    fs_1.default.mkdirSync(info.rootPath, { recursive: true });
    const data = db.export();
    fs_1.default.writeFileSync(info.dbPath, Buffer.from(data));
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
function ensureColumnsConfigColumn() {
    const cols = queryAll('PRAGMA table_info(columns)');
    if (!cols.some((c) => c.name === 'config')) {
        runSql('ALTER TABLE columns ADD COLUMN config TEXT');
        saveDb();
    }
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
function openDatabaseForProject(project) {
    activeProject = project;
    const info = toProjectInfo(project);
    fs_1.default.mkdirSync(info.rootPath, { recursive: true });
    if (fs_1.default.existsSync(info.dbPath)) {
        db = new SQL.Database(fs_1.default.readFileSync(info.dbPath));
    }
    else {
        db = new SQL.Database();
    }
    runSql('PRAGMA foreign_keys = ON;');
    db.exec(fs_1.default.readFileSync(schemaPath, 'utf-8'));
    ensureColumnsConfigColumn();
    seedDefaultsIfEmpty();
}
function ensureDefaultProject() {
    const registry = loadRegistry();
    const legacyDb = path_1.default.join(userDataPath, 'locomotion.sqlite');
    if (registry.projects.length === 0) {
        const defaultRoot = path_1.default.join(userDataPath, 'projects', 'default');
        const created = {
            id: `proj_${crypto_1.default.randomUUID().slice(0, 8)}`,
            name: 'Locomotion',
            rootPath: defaultRoot,
            createdAt: new Date().toISOString(),
        };
        fs_1.default.mkdirSync(defaultRoot, { recursive: true });
        fs_1.default.mkdirSync(path_1.default.join(defaultRoot, 'docs'), { recursive: true });
        const targetDb = path_1.default.join(defaultRoot, 'locomotion.sqlite');
        if (fs_1.default.existsSync(legacyDb) && !fs_1.default.existsSync(targetDb)) {
            fs_1.default.copyFileSync(legacyDb, targetDb);
        }
        registry.projects = [created];
        registry.activeId = created.id;
        saveRegistry(registry);
        openDatabaseForProject(created);
        return;
    }
    const found = registry.projects.find((p) => p.id === registry.activeId) ?? registry.projects[0];
    registry.activeId = found.id;
    saveRegistry(registry);
    openDatabaseForProject(found);
}
function getSnapshot() {
    const registry = loadRegistry();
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
    return {
        project: toProjectInfo(activeProject),
        projects: registry.projects.map(toProjectInfo),
        columns,
        enumOptions,
        rows,
    };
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
function moveFolderSafe(src, dest) {
    fs_1.default.mkdirSync(path_1.default.dirname(dest), { recursive: true });
    try {
        fs_1.default.renameSync(src, dest);
    }
    catch {
        fs_1.default.cpSync(src, dest, { recursive: true });
        fs_1.default.rmSync(src, { recursive: true, force: true });
    }
}
function registerIpc() {
    electron_1.ipcMain.handle('db:snapshot', () => getSnapshot());
    electron_1.ipcMain.handle('projects:pickFolder', async (_, title) => {
        const win = electron_1.BrowserWindow.getFocusedWindow();
        const opts = {
            title: title ?? 'Select folder',
            properties: ['openDirectory', 'createDirectory'],
        };
        const result = win ? await electron_1.dialog.showOpenDialog(win, opts) : await electron_1.dialog.showOpenDialog(opts);
        if (result.canceled || result.filePaths.length === 0)
            return null;
        return result.filePaths[0];
    });
    electron_1.ipcMain.handle('projects:create', (_, { name, parentFolder }) => {
        const trimmedName = name.trim() || 'Untitled Project';
        const rootPath = path_1.default.join(parentFolder, sanitizeFolderName(trimmedName));
        const project = {
            id: `proj_${crypto_1.default.randomUUID().slice(0, 8)}`,
            name: trimmedName,
            rootPath,
            createdAt: new Date().toISOString(),
        };
        const registry = loadRegistry();
        registry.projects.push(project);
        registry.activeId = project.id;
        saveRegistry(registry);
        openDatabaseForProject(project);
        return getSnapshot();
    });
    electron_1.ipcMain.handle('projects:open', (_, folderPath) => {
        const resolved = path_1.default.resolve(folderPath);
        const registry = loadRegistry();
        let existing = registry.projects.find((p) => path_1.default.resolve(p.rootPath) === resolved);
        if (!existing) {
            existing = {
                id: `proj_${crypto_1.default.randomUUID().slice(0, 8)}`,
                name: path_1.default.basename(resolved) || 'Project',
                rootPath: resolved,
                createdAt: new Date().toISOString(),
            };
            registry.projects.push(existing);
        }
        registry.activeId = existing.id;
        saveRegistry(registry);
        openDatabaseForProject(existing);
        return getSnapshot();
    });
    electron_1.ipcMain.handle('projects:rename', (_, name) => {
        const trimmed = name.trim();
        if (!trimmed)
            return getSnapshot();
        const registry = loadRegistry();
        const target = registry.projects.find((p) => p.id === activeProject.id);
        if (target) {
            target.name = trimmed;
            activeProject = target;
            saveRegistry(registry);
        }
        return getSnapshot();
    });
    electron_1.ipcMain.handle('projects:move', (_, destParentFolder) => {
        const oldRoot = path_1.default.resolve(activeProject.rootPath);
        const newRoot = path_1.default.join(path_1.default.resolve(destParentFolder), sanitizeFolderName(activeProject.name));
        if (oldRoot === newRoot)
            return getSnapshot();
        saveDb();
        moveFolderSafe(oldRoot, newRoot);
        const registry = loadRegistry();
        const target = registry.projects.find((p) => p.id === activeProject.id);
        if (target) {
            target.rootPath = newRoot;
            activeProject = target;
            saveRegistry(registry);
        }
        openDatabaseForProject(activeProject);
        return getSnapshot();
    });
    electron_1.ipcMain.handle('projects:deleteCurrent', () => {
        const deletingId = activeProject.id;
        const deletingRoot = activeProject.rootPath;
        saveDb();
        if (fs_1.default.existsSync(deletingRoot)) {
            fs_1.default.rmSync(deletingRoot, { recursive: true, force: true });
        }
        const registry = loadRegistry();
        registry.projects = registry.projects.filter((p) => p.id !== deletingId);
        if (registry.projects.length === 0) {
            const fallbackRoot = path_1.default.join(userDataPath, 'projects', 'default');
            const fallback = {
                id: `proj_${crypto_1.default.randomUUID().slice(0, 8)}`,
                name: 'Locomotion',
                rootPath: fallbackRoot,
                createdAt: new Date().toISOString(),
            };
            registry.projects = [fallback];
            registry.activeId = fallback.id;
            saveRegistry(registry);
            openDatabaseForProject(fallback);
        }
        else {
            registry.activeId = registry.projects[0].id;
            saveRegistry(registry);
            openDatabaseForProject(registry.projects[0]);
        }
        return getSnapshot();
    });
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
    electron_1.ipcMain.handle('docs:list', () => {
        const docsRoot = getProjectRoot();
        const out = [];
        walkDocs(docsRoot, docsRoot, out);
        return out;
    });
    electron_1.ipcMain.handle('docs:createFile', (_, { parentPath, name }) => {
        const docsRoot = getProjectRoot();
        const parentDir = resolveInsideProject(parentPath || '');
        fs_1.default.mkdirSync(parentDir, { recursive: true });
        const safeName = sanitizeEntryName(name, true);
        const target = nextAvailablePath(path_1.default.join(parentDir, safeName));
        const title = path_1.default.basename(target, path_1.default.extname(target));
        fs_1.default.writeFileSync(target, `# ${title}\n\n`, 'utf-8');
        return toPosixRel(docsRoot, target);
    });
    electron_1.ipcMain.handle('docs:createFolder', (_, { parentPath, name }) => {
        const docsRoot = getProjectRoot();
        const parentDir = resolveInsideProject(parentPath || '');
        fs_1.default.mkdirSync(parentDir, { recursive: true });
        const safeName = sanitizeEntryName(name, false);
        const target = nextAvailablePath(path_1.default.join(parentDir, safeName));
        fs_1.default.mkdirSync(target, { recursive: true });
        return toPosixRel(docsRoot, target);
    });
    electron_1.ipcMain.handle('docs:rename', (_, { relativePath, newName }) => {
        const docsRoot = getProjectRoot();
        const src = resolveInsideProject(relativePath);
        const isFile = fs_1.default.statSync(src).isFile();
        const safeName = sanitizeEntryName(newName, isFile);
        const dest = path_1.default.join(path_1.default.dirname(src), safeName);
        if (src !== dest) {
            if (fs_1.default.existsSync(dest)) {
                throw new Error('A file or folder with that name already exists.');
            }
            fs_1.default.renameSync(src, dest);
        }
        return toPosixRel(docsRoot, dest);
    });
    electron_1.ipcMain.handle('docs:delete', (_, relativePath) => {
        const target = resolveInsideProject(relativePath);
        fs_1.default.rmSync(target, { recursive: true, force: true });
    });
    electron_1.ipcMain.handle('docs:move', (_, { sourceRelativePath, destFolderPath }) => {
        const docsRoot = getProjectRoot();
        const src = resolveInsideProject(sourceRelativePath);
        const destDir = resolveInsideProject(destFolderPath || '');
        fs_1.default.mkdirSync(destDir, { recursive: true });
        const dest = nextAvailablePath(path_1.default.join(destDir, path_1.default.basename(src)));
        if (dest === src || dest.startsWith(src + path_1.default.sep)) {
            return toPosixRel(docsRoot, src);
        }
        fs_1.default.renameSync(src, dest);
        return toPosixRel(docsRoot, dest);
    });
    electron_1.ipcMain.handle('docs:copy', (_, { sourceRelativePath, destFolderPath }) => {
        const docsRoot = getProjectRoot();
        const src = resolveInsideProject(sourceRelativePath);
        const destDir = resolveInsideProject(destFolderPath || '');
        fs_1.default.mkdirSync(destDir, { recursive: true });
        if (!fs_1.default.existsSync(src))
            return; // Copy source does not exist
        const isFolder = fs_1.default.statSync(src).isDirectory();
        const dest = nextAvailableCopyPath(destDir, path_1.default.basename(src), isFolder);
        fs_1.default.cpSync(src, dest, { recursive: true });
        return toPosixRel(docsRoot, dest);
    });
    electron_1.ipcMain.handle('docs:reveal', async (_, relativePath) => {
        const target = relativePath ? resolveInsideProject(relativePath) : getProjectRoot();
        if (fs_1.default.existsSync(target) && fs_1.default.statSync(target).isDirectory()) {
            await electron_1.shell.openPath(target);
        }
        else {
            electron_1.shell.showItemInFolder(target);
        }
    });
    electron_1.ipcMain.handle('docs:readText', (_, relativePath) => {
        const target = resolveInsideProject(relativePath);
        return fs_1.default.readFileSync(target, 'utf-8');
    });
    electron_1.ipcMain.handle('docs:writeText', (_, { relativePath, content }) => {
        const target = resolveInsideProject(relativePath);
        fs_1.default.writeFileSync(target, content, 'utf-8');
    });
    electron_1.ipcMain.handle('docs:resolveMediaUrl', (_, rawPath) => {
        let cleaned = rawPath.trim();
        if (cleaned.startsWith('file://')) {
            cleaned = decodeURIComponent(cleaned.replace(/^file:\/\//, ''));
        }
        const fullPath = resolveMediaTarget(cleaned);
        return `locomotion-media://${encodeURIComponent(fullPath)}`;
    });
    electron_1.ipcMain.handle('docs:pickImageFile', async () => {
        const win = electron_1.BrowserWindow.getFocusedWindow();
        const opts = {
            title: 'Select image',
            properties: ['openFile'],
            filters: [
                { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif'] },
            ],
        };
        const res = win ? await electron_1.dialog.showOpenDialog(win, opts) : await electron_1.dialog.showOpenDialog(opts);
        if (res.canceled || res.filePaths.length === 0)
            return null;
        const chosen = res.filePaths[0];
        const docsRoot = getProjectRoot();
        const rel = path_1.default.relative(docsRoot, chosen);
        if (!rel.startsWith('..') && !path_1.default.isAbsolute(rel)) {
            return rel.split(path_1.default.sep).join('/');
        }
        return chosen;
    });
    electron_1.ipcMain.handle('docs:saveClipboardImage', (_, { base64Data, mimeType }) => {
        const docsRoot = getProjectRoot();
        const imagesDir = path_1.default.join(docsRoot, '.images');
        const extMap = {
            'image/png': '.png',
            'image/jpeg': '.jpg',
            'image/webp': '.webp',
            'image/gif': '.gif',
            'image/svg+xml': '.svg',
            'image/avif': '.avif',
        };
        const ext = extMap[mimeType] ?? '.png';
        const fullPath = nextUniqueImagePath(imagesDir, ext);
        fs_1.default.writeFileSync(fullPath, Buffer.from(base64Data, 'base64'));
        return `.images/${path_1.default.basename(fullPath)}`;
    });
    // Fallback when Chromium clipboard has an image without a File item
    electron_1.ipcMain.handle('docs:saveClipboardNativeImage', () => {
        const img = electron_1.clipboard.readImage();
        if (img.isEmpty())
            return null;
        const docsRoot = getProjectRoot();
        const imagesDir = path_1.default.join(docsRoot, '.images');
        const fullPath = nextUniqueImagePath(imagesDir, '.png');
        fs_1.default.writeFileSync(fullPath, img.toPNG());
        return `.images/${path_1.default.basename(fullPath)}`;
    });
    electron_1.ipcMain.handle('docs:readBinary', (_, relativePath) => {
        const fullPath = resolveInsideProject(relativePath);
        const ext = path_1.default.extname(fullPath).toLowerCase();
        const mimeMap = {
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.webp': 'image/webp',
            '.gif': 'image/gif',
            '.svg': 'image/svg+xml',
            '.avif': 'image/avif',
        };
        const mime = mimeMap[ext] ?? 'application/octet-stream';
        const b64 = fs_1.default.readFileSync(fullPath).toString('base64');
        return { mime, dataUrl: `data:${mime};base64,${b64}` };
    });
    electron_1.ipcMain.handle('docs:createDatabase', (_, { parentPath, name }) => {
        const docsRoot = getProjectRoot();
        const parentDir = resolveInsideProject(parentPath || '');
        fs_1.default.mkdirSync(parentDir, { recursive: true });
        const base = name.trim().replace(/\.db\.json$/i, '') || 'Untitled Database';
        const safeName = sanitizeEntryName(`${base}${DB_EXT}`, false);
        const target = nextAvailablePath(path_1.default.join(parentDir, safeName));
        fs_1.default.writeFileSync(target, JSON.stringify(createDefaultDatabaseData(), null, 2), 'utf-8');
        return toPosixRel(docsRoot, target);
    });
    electron_1.ipcMain.handle('docs:readDatabase', (_, relativePath) => {
        const target = resolveInsideProject(relativePath);
        if (!fs_1.default.existsSync(target)) {
            return createDefaultDatabaseData();
        }
        const parsed = JSON.parse(fs_1.default.readFileSync(target, 'utf-8'));
        return {
            columns: Array.isArray(parsed.columns) ? parsed.columns : [],
            enumOptions: Array.isArray(parsed.enumOptions) ? parsed.enumOptions : [],
            rows: Array.isArray(parsed.rows) ? parsed.rows : [],
        };
    });
    electron_1.ipcMain.handle('docs:writeDatabase', (_, { relativePath, data }) => {
        const target = resolveInsideProject(relativePath);
        fs_1.default.writeFileSync(target, JSON.stringify(data, null, 2), 'utf-8');
    });
    // Debug
    electron_1.ipcMain.on('renderer-log', (_event, level, message) => {
        const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}\n`;
        if (level === 'error') {
            process.stderr.write(line);
        }
        else {
            process.stdout.write(line);
        }
        fs_1.default.appendFile(logFilePath, line, () => { });
    });
}
function createWindow() {
    electron_1.Menu.setApplicationMenu(null);
    const win = new electron_1.BrowserWindow({
        width: 1180,
        height: 760,
        autoHideMenuBar: true,
        backgroundColor: '#191919',
        webPreferences: {
            preload: path_1.default.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
        },
    });
    // Debug
    win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
        const out = `[webContents:${level}] ${message} (${sourceId}:${line})\n`;
        process.stdout.write(out);
    });
    if (process.env.VITE_DEV_SERVER_URL) {
        win.loadURL(process.env.VITE_DEV_SERVER_URL);
    }
    else {
        win.loadFile(path_1.default.join(__dirname, '../dist/index.html'));
    }
}
async function initDatabase() {
    SQL = await (0, sql_js_1.default)({
        locateFile: (file) => path_1.default.join(path_1.default.dirname(require.resolve('sql.js')), file),
    });
    ensureDefaultProject();
}
electron_1.app.whenReady().then(async () => {
    await initDatabase();
    registerIpc();
    createWindow();
    electron_1.protocol.handle('locomotion-media', (request) => {
        const raw = request.url.replace(/^locomotion-media:\/\//, '');
        const filePath = decodeURIComponent(raw);
        const resolved = path_1.default.resolve(filePath);
        return electron_1.net.fetch((0, url_1.pathToFileURL)(resolved).toString());
    });
    electron_1.app.on('activate', () => {
        if (electron_1.BrowserWindow.getAllWindows().length === 0)
            createWindow();
    });
});
electron_1.app.on('window-all-closed', () => {
    if (process.platform !== 'darwin')
        electron_1.app.quit();
});
