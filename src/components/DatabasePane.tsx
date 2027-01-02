import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
    ColumnConfig,
    ColumnDef,
    ColumnType,
    DatabaseFileData,
    DbApi,
    DocEntry,
    EnumOption,
    RowRecord,
} from '../types';
import { TableView } from './TableView';
import { parseColumnConfig } from './ColumnHeader';

interface DatabasePaneProps {
    entry: DocEntry;
}

export function isCellChecked(val: unknown): boolean {
    return val === true || val === 1 || val === 'true' || val === '1';
}

export function computeCheckboxTreeState(
    rows: RowRecord[],
    columnId: string
): {
    hasChildrenByRowId: Map<string, boolean>;
    effectiveCheckedByRowId: Map<string, boolean>;
} {
    const childrenByParent = new Map<string | null, RowRecord[]>();
    for (const row of rows) {
        const key = row.parent_id ?? null;
        const list = childrenByParent.get(key) ?? [];
        list.push(row);
        childrenByParent.set(key, list);
    }

    const hasChildrenByRowId = new Map<string, boolean>();
    const effectiveCheckedByRowId = new Map<string, boolean>();
    const visiting = new Set<string>();

    const resolveRow = (row: RowRecord): boolean => {
        if (effectiveCheckedByRowId.has(row.id)) {
            return effectiveCheckedByRowId.get(row.id)!;
        }
        if (visiting.has(row.id)) {
            // Cycle guard
            return isCellChecked(row.cells?.[columnId]);
        }

        visiting.add(row.id);
        const kids = childrenByParent.get(row.id) ?? [];
        const hasKids = kids.length > 0;
        hasChildrenByRowId.set(row.id, hasKids);

        const checked = hasKids
            ? kids.every((kid) => resolveRow(kid))
            : isCellChecked(row.cells?.[columnId]);

        visiting.delete(row.id);
        effectiveCheckedByRowId.set(row.id, checked);
        return checked;
    };

    for (const row of rows) {
        resolveRow(row);
    }

    return { hasChildrenByRowId, effectiveCheckedByRowId };
}

function makeId(prefix: string) {
    return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeDbData(raw: Partial<DatabaseFileData> | null | undefined): DatabaseFileData {
    return {
        columns: Array.isArray(raw?.columns) ? raw.columns : [],
        enumOptions: Array.isArray(raw?.enumOptions) ? raw.enumOptions : [],
        rows: Array.isArray(raw?.rows) ? raw.rows : [],
    };
}

export const DatabasePane: React.FC<DatabasePaneProps> = ({ entry }) => {
    const [data, setData] = useState<DatabaseFileData | null>(null);
    const [error, setError] = useState<string | null>(null);
    const dataRef = useRef<DatabaseFileData | null>(null);
    dataRef.current = data;

    const load = useCallback(async () => {
        try {
            setError(null);
            const loaded = await window.db.readDocDatabase(entry.relativePath);
            setData(normalizeDbData(loaded));
        } catch (err) {
            setData(null);
            setError(err instanceof Error ? err.message : 'Failed to load database');
        }
    }, [entry.relativePath]);

    useEffect(() => {
        setData(null);
        load();
    }, [load]);

    const commit = useCallback(
        async (updater: (prev: DatabaseFileData) => DatabaseFileData) => {
            const current = dataRef.current;
            if (!current) return;
            const next = updater(current);
            setData(next);
            dataRef.current = next;
            try {
                await window.db.writeDocDatabase(entry.relativePath, next);
                setError(null);
            } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to save database');
            }
        },
        [entry.relativePath]
    );

    const scopedDb = useMemo<DbApi>(
        () => ({
            ...window.db,
            createColumn: async (name: string, type: ColumnType, config?: ColumnConfig | null) => {
                const col: ColumnDef = {
                    id: makeId('col'),
                    name,
                    type,
                    position: dataRef.current?.columns.length ?? 0,
                    width: 190,
                    config: config ? JSON.stringify(config) : null,
                };
                await commit((prev) => ({ ...prev, columns: [...prev.columns, col] }));
                return col;
            },
            updateColumn: async (id, patch) => {
                await commit((prev) => ({
                    ...prev,
                    columns: prev.columns.map((c) =>
                        c.id !== id
                            ? c
                            : {
                                ...c,
                                name: patch.name ?? c.name,
                                type: patch.type ?? c.type,
                                width: patch.width ?? c.width,
                                config:
                                    patch.config === undefined
                                        ? c.config
                                        : patch.config === null
                                            ? null
                                            : JSON.stringify(patch.config),
                            }
                    ),
                }));
            },
            reorderColumns: async (orderedIds) => {
                await commit((prev) => {
                    const map = new Map(prev.columns.map((c) => [c.id, c]));
                    const next = orderedIds
                        .map((id, idx) => {
                            const col = map.get(id);
                            return col ? { ...col, position: idx } : null;
                        })
                        .filter((c): c is ColumnDef => c !== null);
                    return { ...prev, columns: next };
                });
            },
            deleteColumn: async (id) => {
                await commit((prev) => ({
                    ...prev,
                    columns: prev.columns.filter((c) => c.id !== id),
                    enumOptions: prev.enumOptions.filter((o) => o.column_id !== id),
                    rows: prev.rows.map((r) => {
                        const cells = { ...r.cells };
                        delete cells[id];
                        return { ...r, cells };
                    }),
                }));
            },
            createRow: async (parentId) => {
                const row: RowRecord = {
                    id: makeId('row'),
                    parent_id: parentId,
                    position:
                        dataRef.current?.rows.filter((r) => r.parent_id === parentId).length ?? 0,
                    is_open: 1,
                    cells: {},
                };
                await commit((prev) => ({
                    ...prev,
                    rows: [
                        ...prev.rows.map((r) => (r.id === parentId ? { ...r, is_open: 1 } : r)),
                        row,
                    ],
                }));
                return row;
            },
            toggleRowOpen: async (id, isOpen) => {
                await commit((prev) => ({
                    ...prev,
                    rows: prev.rows.map((r) => (r.id === id ? { ...r, is_open: isOpen ? 1 : 0 } : r)),
                }));
            },
            moveRow: async ({ rowId, newParentId, newPosition }) => {
                await commit((prev) => {
                    const moving = prev.rows.find((r) => r.id === rowId);
                    if (!moving) return prev;
                    const remaining = prev.rows.filter((r) => r.id !== rowId);
                    const siblings = remaining
                        .filter((r) => r.parent_id === newParentId)
                        .sort((a, b) => a.position - b.position);
                    const updatedMoving: RowRecord = { ...moving, parent_id: newParentId };
                    siblings.splice(Math.max(0, Math.min(newPosition, siblings.length)), 0, updatedMoving);
                    siblings.forEach((s, i) => {
                        s.position = i;
                    });
                    const others = remaining.filter((r) => r.parent_id !== newParentId);
                    return {
                        ...prev,
                        rows: [
                            ...others.map((r) => (r.id === newParentId ? { ...r, is_open: 1 } : r)),
                            ...siblings,
                        ],
                    };
                });
            },
            deleteRows: async (ids) => {
                const idSet = new Set(ids);
                await commit((prev) => ({
                    ...prev,
                    rows: prev.rows.filter(
                        (r) => !idSet.has(r.id) && !(r.parent_id && idSet.has(r.parent_id))
                    ),
                }));
            },
            setCell: async (rowId, columnId, value) => {
                const current = dataRef.current;
                if (current) {
                    const col = current.columns.find((c) => c.id === columnId);
                    const isLeafOnlyCheckbox =
                        col?.type === 'checkbox' &&
                        Boolean(parseColumnConfig(col.config).leafOnlyCheckbox);
                    const hasChildren = current.rows.some((r) => r.parent_id === rowId);
                    if (isLeafOnlyCheckbox && hasChildren) {
                        return;
                    }
                }
                await commit((prev) => ({
                    ...prev,
                    rows: prev.rows.map((r) => {
                        if (r.id !== rowId) return r;
                        const cells = { ...r.cells };
                        if (value === null || value === '') delete cells[columnId];
                        else cells[columnId] = value;
                        return { ...r, cells };
                    }),
                }));
            },
            createEnumOption: async (columnId, label, color) => {
                const opt: EnumOption = {
                    id: makeId('opt'),
                    column_id: columnId,
                    label: label.trim(),
                    color,
                    position:
                        dataRef.current?.enumOptions.filter((o) => o.column_id === columnId).length ??
                        0,
                };
                await commit((prev) => ({ ...prev, enumOptions: [...prev.enumOptions, opt] }));
                return opt;
            },
            updateEnumOption: async (id, patch) => {
                await commit((prev) => ({
                    ...prev,
                    enumOptions: prev.enumOptions.map((o) =>
                        o.id === id
                            ? { ...o, label: patch.label ?? o.label, color: patch.color ?? o.color }
                            : o
                    ),
                }));
            },
            reorderEnumOptions: async (columnId, orderedIds) => {
                await commit((prev) => {
                    const colOpts = prev.enumOptions.filter((o) => o.column_id === columnId);
                    const otherOpts = prev.enumOptions.filter((o) => o.column_id !== columnId);
                    const map = new Map(colOpts.map((o) => [o.id, o]));
                    const reordered = orderedIds
                        .map((id, i) => {
                            const opt = map.get(id);
                            return opt ? { ...opt, position: i } : null;
                        })
                        .filter((o): o is EnumOption => o !== null);
                    return { ...prev, enumOptions: [...otherOpts, ...reordered] };
                });
            },
        }),
        [commit]
    );

    if (error) {
        return (
            <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-2 bg-[#191919] p-6 text-center">
                <div className="text-sm font-medium text-rose-300">Could not open database</div>
                <div className="max-w-md font-mono text-xs text-rose-200/80">{error}</div>
            </div>
        );
    }

    if (!data) {
        return (
            <div className="flex h-full flex-1 items-center justify-center bg-[#191919] text-xs text-neutral-500">
                Loading database…
            </div>
        );
    }

    return (
        <div className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-[#191919] px-6 py-5">
            <div className="mb-4 flex items-baseline justify-between">
                <div>
                    <h1 className="text-lg font-semibold text-white">
                        {entry.name.replace(/\.db\.json$/i, '')}
                    </h1>
                    <p className="font-mono text-xs text-neutral-500">{entry.relativePath}</p>
                </div>
            </div>

            <TableView
                columns={data.columns}
                enumOptions={data.enumOptions}
                rows={data.rows}
                onRefresh={load}
                db={scopedDb}
            />
        </div>
    );
};
