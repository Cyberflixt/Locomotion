import { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, net, protocol, shell } from 'electron';
import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic } from 'sql.js';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ColumnDef, ColumnType, DatabaseFileData, EnumOption, ProjectInfo, RowRecord, DocEntry } from './types';
import { pathToFileURL } from 'url';

const DB_EXT = '.db.json';
const COMPOUND_EXTS = ['.db.json'];

const logFilePath = path.join(app.getPath('userData'), 'renderer-debug.log');

function splitEntryName(fileName: string, isFolder: boolean): { base: string; ext: string } {
  if (isFolder) return { base: fileName, ext: '' };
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
  if (idx <= 0) return { base: fileName, ext: '' };
  return {
    base: fileName.slice(0, idx),
    ext: fileName.slice(idx),
  };
}

function nextAvailableCopyPath(destDir: string, sourceName: string, isFolder: boolean): string {
  const { base, ext } = splitEntryName(sourceName, isFolder);
  const match = /^(.*?)(?: \((\d+)\))$/.exec(base);
  const rootBase = match ? match[1] : base;
  let n = match ? Number(match[2]) + 1 : 1;

  while (true) {
    const candidate = `${rootBase} (${n})${ext}`;
    const fullPath = path.join(destDir, candidate);
    if (!fs.existsSync(fullPath)) {
      return fullPath;
    }
    n += 1;
  }
}

function createDefaultDatabaseData(): DatabaseFileData {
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

function nextUniqueImagePath(imagesDir: string, ext: string): string {
  fs.mkdirSync(imagesDir, { recursive: true });
  let counter = 0;
  while (true) {
    counter += 1;
    const suffix = crypto.randomBytes(3).toString('hex');
    const filename = `img_${Date.now()}_${counter}_${suffix}${ext}`;
    const fullPath = path.join(imagesDir, filename);
    if (!fs.existsSync(fullPath)) {
      return fullPath;
    }
  }
}

// Helper to resolve either a docs-relative path or an external/absolute path
function resolveMediaTarget(rawPath: string): string {
  const cleaned = rawPath.trim();
  if (cleaned.startsWith('locomotion-media://')) {
    return decodeURIComponent(cleaned.replace('locomotion-media://', ''));
  }
  if (path.isAbsolute(cleaned)) {
    return cleaned;
  }
  return resolveInsideProject(cleaned);
}

interface StoredProject {
  id: string;
  name: string;
  rootPath: string;
  createdAt: string;
}

interface ProjectsRegistry {
  activeId: string | null;
  projects: StoredProject[];
}

const userDataPath = app.getPath('userData');
const registryPath = path.join(userDataPath, 'projects.json');
const schemaPath = path.join(__dirname, 'schema.sql');

let SQL: SqlJsStatic;
let db: SqlJsDatabase;
let activeProject: StoredProject;

function getProjectRoot(): string {
  const projRoot = path.resolve(activeProject.rootPath);
  fs.mkdirSync(projRoot, { recursive: true });
  return projRoot;
}

function resolveInsideProject(relativePath: string): string {
  const projRoot = getProjectRoot();
  const normalized = relativePath.replace(/^\/+/, '');
  const resolved = path.resolve(projRoot, normalized);
  if (resolved !== projRoot && !resolved.startsWith(projRoot + path.sep)) {
    throw new Error('Path escapes project docs directory');
  }
  return resolved;
}

function toPosixRel(docsRoot: string, fullPath: string): string {
  return path.relative(docsRoot, fullPath).split(path.sep).join('/');
}

function sanitizeEntryName(raw: string, isFile: boolean): string {
  let name = raw.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-');
  if (!name) name = isFile ? 'Untitled.md' : 'New Folder';
  if (isFile && !path.extname(name)) {
    name = `${name}.md`;
  }
  return name;
}

function nextAvailablePath(targetPath: string): string {
  if (!fs.existsSync(targetPath)) return targetPath;
  const dir = path.dirname(targetPath);
  const ext = path.extname(targetPath);
  const base = path.basename(targetPath, ext);
  let i = 1;
  while (true) {
    const candidate = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
    i += 1;
  }
}

function walkDocs(dir: string, docsRoot: string, out: DocEntry[]) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    // skip hidden folder starting with .
    if (entry.name.length > 0 && entry.name[0] === '.') continue;
    if (entry.name === "locomotion.sqlite") continue; // hide db

    const full = path.join(dir, entry.name);
    const stat = fs.statSync(full);
    const rel = toPosixRel(docsRoot, full);
    const parentRel = toPosixRel(docsRoot, dir);
    const isFolder = entry.isDirectory();
    const isDbFile = !isFolder && entry.name.toLowerCase().endsWith(DB_EXT);
      
    out.push({
      name: entry.name,
      relativePath: rel,
      parentPath: parentRel === '.' ? '' : parentRel,
      kind: isFolder ? 'folder' : isDbFile ? 'database' : 'file',
      extension: isFolder ? '' : isDbFile ? DB_EXT : path.extname(entry.name).toLowerCase(),
      createdAt: stat.birthtimeMs || stat.ctimeMs,
      modifiedAt: stat.mtimeMs,
    });

    if (isFolder) {
      walkDocs(full, docsRoot, out);
    }
  }
}

function toProjectInfo(p: StoredProject): ProjectInfo {
  return {
    ...p,
    dbPath: path.join(p.rootPath, 'locomotion.sqlite'),
  };
}

function sanitizeFolderName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-');
  return cleaned || 'untitled-project';
}

function loadRegistry(): ProjectsRegistry {
  try {
    if (fs.existsSync(registryPath)) {
      const parsed = JSON.parse(fs.readFileSync(registryPath, 'utf-8')) as ProjectsRegistry;
      if (Array.isArray(parsed.projects)) {
        return {
          activeId: parsed.activeId ?? null,
          projects: parsed.projects,
        };
      }
    }
  } catch {
    // Fall through to default registry
  }
  return { activeId: null, projects: [] };
}

function saveRegistry(registry: ProjectsRegistry) {
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2));
}

function saveDb() {
  if (!activeProject || !db) return;
  const info = toProjectInfo(activeProject);
  fs.mkdirSync(info.rootPath, { recursive: true });
  const data = db.export();
  fs.writeFileSync(info.dbPath, Buffer.from(data));
}

function queryAll<T>(sql: string, params: Array<string | number | null> = []): T[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as T);
  }
  stmt.free();
  return rows;
}

function queryGet<T>(sql: string, params: Array<string | number | null> = []): T | undefined {
  return queryAll<T>(sql, params)[0];
}

function runSql(sql: string, params: Array<string | number | null> = []) {
  db.run(sql, params);
}

function ensureColumnsConfigColumn() {
  const cols = queryAll<{ name: string }>('PRAGMA table_info(columns)');
  if (!cols.some((c) => c.name === 'config')) {
    runSql('ALTER TABLE columns ADD COLUMN config TEXT');
    saveDb();
  }
}

function seedDefaultsIfEmpty() {
  const countRow = queryGet<{ c: number }>('SELECT COUNT(*) AS c FROM columns');
  if ((countRow?.c ?? 0) > 0) return;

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

  const opts: Array<[string, string, string, number]> = [
    ['opt_high', 'High', '#8f2c52', 0],
    ['opt_med', 'Medium', '#9c6e00', 1],
    ['opt_low', 'Low', '#186bb5', 2],
  ];
  for (const [id, label, color, pos] of opts) {
    runSql(
      'INSERT INTO enum_options (id, column_id, label, color, position) VALUES (?, ?, ?, ?, ?)',
      [id, prioCol, label, color, pos]
    );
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

function openDatabaseForProject(project: StoredProject) {
  activeProject = project;
  const info = toProjectInfo(project);
  fs.mkdirSync(info.rootPath, { recursive: true });

  if (fs.existsSync(info.dbPath)) {
    db = new SQL.Database(fs.readFileSync(info.dbPath));
  } else {
    db = new SQL.Database();
  }

  runSql('PRAGMA foreign_keys = ON;');
  db.exec(fs.readFileSync(schemaPath, 'utf-8'));
  ensureColumnsConfigColumn();
  seedDefaultsIfEmpty();
}

function ensureDefaultProject() {
  const registry = loadRegistry();
  const legacyDb = path.join(userDataPath, 'locomotion.sqlite');

  if (registry.projects.length === 0) {
    const defaultRoot = path.join(userDataPath, 'projects', 'default');
    const created: StoredProject = {
      id: `proj_${crypto.randomUUID().slice(0, 8)}`,
      name: 'Locomotion',
      rootPath: defaultRoot,
      createdAt: new Date().toISOString(),
    };
    fs.mkdirSync(defaultRoot, { recursive: true });
    fs.mkdirSync(path.join(defaultRoot, 'docs'), { recursive: true });

    const targetDb = path.join(defaultRoot, 'locomotion.sqlite');
    if (fs.existsSync(legacyDb) && !fs.existsSync(targetDb)) {
      fs.copyFileSync(legacyDb, targetDb);
    }

    registry.projects = [created];
    registry.activeId = created.id;
    saveRegistry(registry);
    openDatabaseForProject(created);
    return;
  }

  const found =
    registry.projects.find((p) => p.id === registry.activeId) ?? registry.projects[0];
  registry.activeId = found.id;
  saveRegistry(registry);
  openDatabaseForProject(found);
}

function getSnapshot() {
  const registry = loadRegistry();
  const columns = queryAll<ColumnDef>('SELECT * FROM columns ORDER BY position ASC');
  const enumOptions = queryAll<EnumOption>('SELECT * FROM enum_options ORDER BY position ASC');
  const rawRows = queryAll<{
    id: string;
    parent_id: string | null;
    position: number;
    is_open: number;
  }>('SELECT id, parent_id, position, is_open FROM rows ORDER BY position ASC, created_at ASC');
  const cellRows = queryAll<{
    row_id: string;
    column_id: string;
    value: string | null;
  }>('SELECT row_id, column_id, value FROM cells');

  const cellMap = new Map<string, Record<string, string | null>>();
  for (const c of cellRows) {
    const entry = cellMap.get(c.row_id) ?? {};
    entry[c.column_id] = c.value;
    cellMap.set(c.row_id, entry);
  }

  const rows: RowRecord[] = rawRows.map((r) => ({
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

function normalizePositions(parentId: string | null) {
  const siblings =
    parentId === null
      ? queryAll<{ id: string }>('SELECT id FROM rows WHERE parent_id IS NULL ORDER BY position ASC')
      : queryAll<{ id: string }>('SELECT id FROM rows WHERE parent_id = ? ORDER BY position ASC', [
          parentId,
        ]);

  siblings.forEach((row, idx) => {
    runSql('UPDATE rows SET position = ? WHERE id = ?', [idx, row.id]);
  });
}

function isDescendant(candidateParentId: string | null, rowId: string): boolean {
  let current = candidateParentId;
  const visited = new Set<string>();
  while (current) {
    if (current === rowId || visited.has(current)) return true;
    visited.add(current);
    const parent = queryGet<{ parent_id: string | null }>(
      'SELECT parent_id FROM rows WHERE id = ?',
      [current]
    );
    current = parent?.parent_id ?? null;
  }
  return false;
}

function moveFolderSafe(src: string, dest: string) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
  } catch {
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

function registerIpc() {
  ipcMain.handle('db:snapshot', () => getSnapshot());

  ipcMain.handle('projects:pickFolder', async (_, title?: string) => {
    const win = BrowserWindow.getFocusedWindow();
    const opts: Electron.OpenDialogOptions = {
      title: title ?? 'Select folder',
      properties: ['openDirectory', 'createDirectory'],
    };
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(
    'projects:create',
    (_, { name, parentFolder }: { name: string; parentFolder: string }) => {
      const trimmedName = name.trim() || 'Untitled Project';
      const rootPath = path.join(parentFolder, sanitizeFolderName(trimmedName));
      const project: StoredProject = {
        id: `proj_${crypto.randomUUID().slice(0, 8)}`,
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
    }
  );

  ipcMain.handle('projects:open', (_, folderPath: string) => {
    const resolved = path.resolve(folderPath);
    const registry = loadRegistry();
    let existing = registry.projects.find((p) => path.resolve(p.rootPath) === resolved);

    if (!existing) {
      existing = {
        id: `proj_${crypto.randomUUID().slice(0, 8)}`,
        name: path.basename(resolved) || 'Project',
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

  ipcMain.handle('projects:rename', (_, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return getSnapshot();
    const registry = loadRegistry();
    const target = registry.projects.find((p) => p.id === activeProject.id);
    if (target) {
      target.name = trimmed;
      activeProject = target;
      saveRegistry(registry);
    }
    return getSnapshot();
  });

  ipcMain.handle('projects:move', (_, destParentFolder: string) => {
    const oldRoot = path.resolve(activeProject.rootPath);
    const newRoot = path.join(
      path.resolve(destParentFolder),
      sanitizeFolderName(activeProject.name)
    );
    if (oldRoot === newRoot) return getSnapshot();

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

  ipcMain.handle('projects:deleteCurrent', () => {
    const deletingId = activeProject.id;
    const deletingRoot = activeProject.rootPath;

    saveDb();
    if (fs.existsSync(deletingRoot)) {
      fs.rmSync(deletingRoot, { recursive: true, force: true });
    }

    const registry = loadRegistry();
    registry.projects = registry.projects.filter((p) => p.id !== deletingId);

    if (registry.projects.length === 0) {
      const fallbackRoot = path.join(userDataPath, 'projects', 'default');
      const fallback: StoredProject = {
        id: `proj_${crypto.randomUUID().slice(0, 8)}`,
        name: 'Locomotion',
        rootPath: fallbackRoot,
        createdAt: new Date().toISOString(),
      };
      registry.projects = [fallback];
      registry.activeId = fallback.id;
      saveRegistry(registry);
      openDatabaseForProject(fallback);
    } else {
      registry.activeId = registry.projects[0].id;
      saveRegistry(registry);
      openDatabaseForProject(registry.projects[0]);
    }

    return getSnapshot();
  });

  ipcMain.handle(
    'columns:create',
    (_, { name, type, config }: { name: string; type: ColumnType; config?: unknown }) => {
      const id = `col_${crypto.randomUUID().slice(0, 8)}`;
      const maxRow = queryGet<{ p: number }>('SELECT COALESCE(MAX(position), -1) AS p FROM columns');
      const pos = (maxRow?.p ?? -1) + 1;
      const serialized = config ? JSON.stringify(config) : null;
      runSql(
        'INSERT INTO columns (id, name, type, position, width, config) VALUES (?, ?, ?, ?, 190, ?)',
        [id, name, type, pos, serialized]
      );
      saveDb();
      return queryGet<ColumnDef>('SELECT * FROM columns WHERE id = ?', [id])!;
    }
  );

  ipcMain.handle(
    'columns:update',
    (
      _,
      {
        id,
        patch,
      }: {
        id: string;
        patch: { name?: string; type?: ColumnType; width?: number; config?: unknown };
      }
    ) => {
      const current = queryGet<ColumnDef>('SELECT * FROM columns WHERE id = ?', [id]);
      if (!current) return;
      const nextConfig =
        patch.config === undefined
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
    }
  );

  ipcMain.handle('columns:reorder', (_, orderedIds: string[]) => {
    orderedIds.forEach((id, idx) => {
      runSql('UPDATE columns SET position = ? WHERE id = ?', [idx, id]);
    });
    saveDb();
  });

  ipcMain.handle('columns:delete', (_, id: string) => {
    runSql('DELETE FROM columns WHERE id = ?', [id]);
    saveDb();
  });

  ipcMain.handle('rows:create', (_, parentId: string | null) => {
    const id = `row_${crypto.randomUUID().slice(0, 8)}`;
    if (parentId) {
      runSql('UPDATE rows SET is_open = 1 WHERE id = ?', [parentId]);
    }
    const row =
      parentId === null
        ? queryGet<{ p: number }>(
            'SELECT COALESCE(MAX(position), -1) AS p FROM rows WHERE parent_id IS NULL'
          )
        : queryGet<{ p: number }>(
            'SELECT COALESCE(MAX(position), -1) AS p FROM rows WHERE parent_id = ?',
            [parentId]
          );
    const pos = (row?.p ?? -1) + 1;
    runSql('INSERT INTO rows (id, parent_id, position, is_open) VALUES (?, ?, ?, 1)', [
      id,
      parentId,
      pos,
    ]);
    saveDb();
    return { id, parent_id: parentId, position: pos, is_open: 1, cells: {} } as RowRecord;
  });

  ipcMain.handle('rows:toggleOpen', (_, { id, isOpen }: { id: string; isOpen: boolean }) => {
    runSql('UPDATE rows SET is_open = ? WHERE id = ?', [isOpen ? 1 : 0, id]);
    saveDb();
  });

  ipcMain.handle(
    'rows:move',
    (
      _,
      {
        rowId,
        newParentId,
        newPosition,
      }: { rowId: string; newParentId: string | null; newPosition: number }
    ) => {
      if (rowId === newParentId || isDescendant(newParentId, rowId)) return false;

      const existing = queryGet<{ parent_id: string | null }>(
        'SELECT parent_id FROM rows WHERE id = ?',
        [rowId]
      );
      if (!existing) return false;

      const oldParentId = existing.parent_id;
      const destSiblings =
        newParentId === null
          ? queryAll<{ id: string }>(
              'SELECT id FROM rows WHERE parent_id IS NULL AND id != ? ORDER BY position ASC',
              [rowId]
            )
          : queryAll<{ id: string }>(
              'SELECT id FROM rows WHERE parent_id = ? AND id != ? ORDER BY position ASC',
              [newParentId, rowId]
            );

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
    }
  );

  ipcMain.handle('rows:deleteMany', (_, ids: string[]) => {
    for (const id of ids) {
      runSql('DELETE FROM rows WHERE id = ?', [id]);
    }
    saveDb();
  });

  ipcMain.handle(
    'cell:set',
    (_, { rowId, columnId, value }: { rowId: string; columnId: string; value: string | null }) => {
      if (value === null || value === '') {
        runSql('DELETE FROM cells WHERE row_id = ? AND column_id = ?', [rowId, columnId]);
      } else {
        runSql(
          `INSERT INTO cells (row_id, column_id, value)
           VALUES (?, ?, ?)
           ON CONFLICT(row_id, column_id) DO UPDATE SET value = excluded.value`,
          [rowId, columnId, value]
        );
      }
      saveDb();
    }
  );

  ipcMain.handle(
    'enums:create',
    (_, { columnId, label, color }: { columnId: string; label: string; color: string }) => {
      const trimmed = label.trim();
      const existing = queryGet<EnumOption>(
        'SELECT * FROM enum_options WHERE column_id = ? AND LOWER(label) = LOWER(?)',
        [columnId, trimmed]
      );
      if (existing) return existing;

      const id = `opt_${crypto.randomUUID().slice(0, 8)}`;
      const maxRow = queryGet<{ p: number }>(
        'SELECT COALESCE(MAX(position), -1) AS p FROM enum_options WHERE column_id = ?',
        [columnId]
      );
      const pos = (maxRow?.p ?? -1) + 1;
      runSql(
        'INSERT INTO enum_options (id, column_id, label, color, position) VALUES (?, ?, ?, ?, ?)',
        [id, columnId, trimmed, color, pos]
      );
      saveDb();
      return queryGet<EnumOption>('SELECT * FROM enum_options WHERE id = ?', [id])!;
    }
  );

  ipcMain.handle(
    'enums:update',
    (_, { id, patch }: { id: string; patch: { label?: string; color?: string } }) => {
      const current = queryGet<EnumOption>('SELECT * FROM enum_options WHERE id = ?', [id]);
      if (!current) return;
      runSql('UPDATE enum_options SET label = ?, color = ? WHERE id = ?', [
        patch.label ?? current.label,
        patch.color ?? current.color,
        id,
      ]);
      saveDb();
    }
  );

  ipcMain.handle(
    'enums:reorder',
    (_, { columnId, orderedIds }: { columnId: string; orderedIds: string[] }) => {
      orderedIds.forEach((id, idx) => {
        runSql('UPDATE enum_options SET position = ? WHERE id = ? AND column_id = ?', [
          idx,
          id,
          columnId,
        ]);
      });
      saveDb();
    }
  );

  ipcMain.handle('docs:list', () => {
    const docsRoot = getProjectRoot();
    const out: DocEntry[] = [];
    walkDocs(docsRoot, docsRoot, out);
    return out;
  });

  ipcMain.handle(
    'docs:createFile',
    (_, { parentPath, name }: { parentPath: string; name: string }) => {
      const docsRoot = getProjectRoot();
      const parentDir = resolveInsideProject(parentPath || '');
      fs.mkdirSync(parentDir, { recursive: true });
      const safeName = sanitizeEntryName(name, true);
      const target = nextAvailablePath(path.join(parentDir, safeName));
      const title = path.basename(target, path.extname(target));
      fs.writeFileSync(target, `# ${title}\n\n`, 'utf-8');
      return toPosixRel(docsRoot, target);
    }
  );

  ipcMain.handle(
    'docs:createFolder',
    (_, { parentPath, name }: { parentPath: string; name: string }) => {
      const docsRoot = getProjectRoot();
      const parentDir = resolveInsideProject(parentPath || '');
      fs.mkdirSync(parentDir, { recursive: true });
      const safeName = sanitizeEntryName(name, false);
      const target = nextAvailablePath(path.join(parentDir, safeName));
      fs.mkdirSync(target, { recursive: true });
      return toPosixRel(docsRoot, target);
    }
  );

  ipcMain.handle(
    'docs:rename',
    (_, { relativePath, newName }: { relativePath: string; newName: string }) => {
      const docsRoot = getProjectRoot();
      const src = resolveInsideProject(relativePath);
      const isFile = fs.statSync(src).isFile();
      const safeName = sanitizeEntryName(newName, isFile);
      const dest = path.join(path.dirname(src), safeName);
      if (src !== dest) {
        if (fs.existsSync(dest)) {
          throw new Error('A file or folder with that name already exists.');
        }
        fs.renameSync(src, dest);
      }
      return toPosixRel(docsRoot, dest);
    }
  );

  ipcMain.handle('docs:delete', (_, relativePath: string) => {
    const target = resolveInsideProject(relativePath);
    fs.rmSync(target, { recursive: true, force: true });
  });

  ipcMain.handle(
    'docs:move',
    (
      _,
      { sourceRelativePath, destFolderPath }: { sourceRelativePath: string; destFolderPath: string }
    ) => {
      const docsRoot = getProjectRoot();
      const src = resolveInsideProject(sourceRelativePath);
      const destDir = resolveInsideProject(destFolderPath || '');
      fs.mkdirSync(destDir, { recursive: true });

      const dest = nextAvailablePath(path.join(destDir, path.basename(src)));
      if (dest === src || dest.startsWith(src + path.sep)) {
        return toPosixRel(docsRoot, src);
      }
      fs.renameSync(src, dest);
      return toPosixRel(docsRoot, dest);
    }
  );

  ipcMain.handle(
    'docs:copy',
    (
      _,
      { sourceRelativePath, destFolderPath }: { sourceRelativePath: string; destFolderPath: string }
    ) => {
      const docsRoot = getProjectRoot();
      const src = resolveInsideProject(sourceRelativePath);
      const destDir = resolveInsideProject(destFolderPath || '');
      fs.mkdirSync(destDir, { recursive: true });

      if (!fs.existsSync(src)) return; // Copy source does not exist
      
      const isFolder = fs.statSync(src).isDirectory();
      const dest = nextAvailableCopyPath(destDir, path.basename(src), isFolder);
      fs.cpSync(src, dest, { recursive: true });
      return toPosixRel(docsRoot, dest);
    }
  );

  ipcMain.handle('docs:reveal', async (_, relativePath: string) => {
    const target = relativePath ? resolveInsideProject(relativePath) : getProjectRoot();
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      await shell.openPath(target);
    } else {
      shell.showItemInFolder(target);
    }
  });

  ipcMain.handle('docs:readText', (_, relativePath: string) => {
    const target = resolveInsideProject(relativePath);
    return fs.readFileSync(target, 'utf-8');
  });

  ipcMain.handle(
    'docs:writeText',
    (_, { relativePath, content }: { relativePath: string; content: string }) => {
      const target = resolveInsideProject(relativePath);
      fs.writeFileSync(target, content, 'utf-8');
    }
  );

  ipcMain.handle('docs:resolveMediaUrl', (_, rawPath: string) => {
    let cleaned = rawPath.trim();
    if (cleaned.startsWith('file://')) {
      cleaned = decodeURIComponent(cleaned.replace(/^file:\/\//, ''));
    }
    const fullPath = resolveMediaTarget(cleaned);
    return `locomotion-media://${encodeURIComponent(fullPath)}`;
  });
  
  ipcMain.handle('docs:pickImageFile', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const opts: Electron.OpenDialogOptions = {
      title: 'Select image',
      properties: ['openFile'],
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif'] },
      ],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    const chosen = res.filePaths[0];
    const docsRoot = getProjectRoot();
    const rel = path.relative(docsRoot, chosen);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.split(path.sep).join('/');
    }
    return chosen;
  });

  ipcMain.handle(
    'docs:saveClipboardImage',
    (_, { base64Data, mimeType }: { base64Data: string; mimeType: string }) => {
      const docsRoot = getProjectRoot();
      const imagesDir = path.join(docsRoot, '.images');

      const extMap: Record<string, string> = {
        'image/png': '.png',
        'image/jpeg': '.jpg',
        'image/webp': '.webp',
        'image/gif': '.gif',
        'image/svg+xml': '.svg',
        'image/avif': '.avif',
      };
      const ext = extMap[mimeType] ?? '.png';
      const fullPath = nextUniqueImagePath(imagesDir, ext);
      fs.writeFileSync(fullPath, Buffer.from(base64Data, 'base64'));
      return `.images/${path.basename(fullPath)}`;
    }
  );

  // Fallback when Chromium clipboard has an image without a File item
  ipcMain.handle('docs:saveClipboardNativeImage', () => {
    const img = clipboard.readImage();
    if (img.isEmpty()) return null;
    const docsRoot = getProjectRoot();
    const imagesDir = path.join(docsRoot, '.images');
    const fullPath = nextUniqueImagePath(imagesDir, '.png');
    fs.writeFileSync(fullPath, img.toPNG());
    return `.images/${path.basename(fullPath)}`;
  });

  ipcMain.handle('docs:readBinary', (_, relativePath: string) => {
    const fullPath = resolveInsideProject(relativePath);
    const ext = path.extname(fullPath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.avif': 'image/avif',
    };
    const mime = mimeMap[ext] ?? 'application/octet-stream';
    const b64 = fs.readFileSync(fullPath).toString('base64');
    return { mime, dataUrl: `data:${mime};base64,${b64}` };
  });

  ipcMain.handle(
    'docs:createDatabase',
    (_, { parentPath, name }: { parentPath: string; name: string }) => {
      const docsRoot = getProjectRoot();
      const parentDir = resolveInsideProject(parentPath || '');
      fs.mkdirSync(parentDir, { recursive: true });

      const base = name.trim().replace(/\.db\.json$/i, '') || 'Untitled Database';
      const safeName = sanitizeEntryName(`${base}${DB_EXT}`, false);
      const target = nextAvailablePath(path.join(parentDir, safeName));
      fs.writeFileSync(target, JSON.stringify(createDefaultDatabaseData(), null, 2), 'utf-8');
      return toPosixRel(docsRoot, target);
    }
  );

  ipcMain.handle('docs:readDatabase', (_, relativePath: string): DatabaseFileData => {
    const target = resolveInsideProject(relativePath);
    if (!fs.existsSync(target)) {
      return createDefaultDatabaseData();
    }
    const parsed = JSON.parse(fs.readFileSync(target, 'utf-8')) as Partial<DatabaseFileData>;
    return {
      columns: Array.isArray(parsed.columns) ? parsed.columns : [],
      enumOptions: Array.isArray(parsed.enumOptions) ? parsed.enumOptions : [],
      rows: Array.isArray(parsed.rows) ? parsed.rows : [],
    };
  });

  ipcMain.handle(
    'docs:writeDatabase',
    (_, { relativePath, data }: { relativePath: string; data: DatabaseFileData }) => {
      const target = resolveInsideProject(relativePath);
      fs.writeFileSync(target, JSON.stringify(data, null, 2), 'utf-8');
    }
  );

  // Debug
  ipcMain.on('renderer-log', (_event, level: 'log' | 'warn' | 'error', message: string) => {
    const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}\n`;
    if (level === 'error') {
        process.stderr.write(line);
    } else {
        process.stdout.write(line);
    }
    fs.appendFile(logFilePath, line, () => {});
  });
}

function createWindow() {
  Menu.setApplicationMenu(null);

  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    autoHideMenuBar: true,
    backgroundColor: '#191919',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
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
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

async function initDatabase() {
  SQL = await initSqlJs({
    locateFile: (file) => path.join(path.dirname(require.resolve('sql.js')), file),
  });
  ensureDefaultProject();
}

app.whenReady().then(async () => {
  await initDatabase();
  registerIpc();
  createWindow();

  protocol.handle('locomotion-media', (request) => {
    const raw = request.url.replace(/^locomotion-media:\/\//, '');
    const filePath = decodeURIComponent(raw);
    const resolved = path.resolve(filePath);
    return net.fetch(pathToFileURL(resolved).toString());
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
