import { app, BrowserWindow, ipcMain } from 'electron';
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ColumnDef, ColumnType, EnumOption, RowRecord } from './types';

const userDataPath = app.getPath('userData');
const dbPath = path.join(userDataPath, 'locomotion.sqlite');
const schemaPath = path.join(__dirname, 'schema.sql');

let db: SqlJsDatabase;

function saveDb() {
  const data = db.export();
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.writeFileSync(dbPath, Buffer.from(data));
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

function getSnapshot() {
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

  return { columns, enumOptions, rows };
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

function registerIpc() {
  ipcMain.handle('db:snapshot', () => getSnapshot());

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
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    backgroundColor: '#191919',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'));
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
  const cols = queryAll<{ name: string }>('PRAGMA table_info(columns)');
  if (!cols.some((c) => c.name === 'config')) {
    runSql('ALTER TABLE columns ADD COLUMN config TEXT');
    saveDb();
  }
}

async function initDatabase() {
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(path.dirname(require.resolve('sql.js')), file),
  });

  if (fs.existsSync(dbPath)) {
    db = new SQL.Database(fs.readFileSync(dbPath));
  } else {
    db = new SQL.Database();
  }

  runSql('PRAGMA foreign_keys = ON;');
  db.exec(fs.readFileSync(schemaPath, 'utf-8'));
  ensureColumnsConfigColumn();
  seedDefaultsIfEmpty();
}

app.whenReady().then(async () => {
  await initDatabase();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
