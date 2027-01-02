import React, { useMemo, useState } from 'react';
import {
    DndContext,
    PointerSensor,
    closestCenter,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, horizontalListSortingStrategy } from '@dnd-kit/sortable';
import { Plus, Trash2 } from 'lucide-react';
import type { ColumnDef, ColumnType, DropIntent, EnumOption, RowRecord, DbApi } from '../types';
import { ColumnHeader, parseColumnConfig } from './ColumnHeader';
import { RowItem } from './RowItem';

interface TableViewProps {
    columns: ColumnDef[];
    enumOptions: EnumOption[];
    rows: RowRecord[];
    onRefresh: () => Promise<void> | void;
    db?: DbApi;
}

interface FlatRow {
    row: RowRecord;
    depth: number;
    hasChildren: boolean;
}

function isCellChecked(val: unknown): boolean {
    return val === true || val === 1 || val === 'true' || val === '1';
}

export const TableView: React.FC<TableViewProps> = ({
    columns,
    enumOptions,
    rows,
    onRefresh,
    db,
}) => {
    const api = db ?? window.db;
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [draggedRowId, setDraggedRowId] = useState<string | null>(null);
    const [dropTarget, setDropTarget] = useState<{ rowId: string; intent: DropIntent } | null>(null);

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
    );

    const childrenMap = useMemo(() => {
        const map = new Map<string | null, RowRecord[]>();
        for (const r of rows) {
            const list = map.get(r.parent_id) ?? [];
            list.push(r);
            map.set(r.parent_id, list);
        }
        for (const list of map.values()) {
            list.sort((a, b) => a.position - b.position);
        }
        return map;
    }, [rows]);

    const checkboxColumns = useMemo(
        () => columns.filter((c) => c.type === 'checkbox'),
        [columns]
    );

    const progressColumns = useMemo(
        () => columns.filter((c) => c.type === 'progress'),
        [columns]
    );

    const flatRows = useMemo(() => {
        const out: FlatRow[] = [];
        const walk = (parentId: string | null, depth: number) => {
            const list = childrenMap.get(parentId) ?? [];
            for (const row of list) {
                const kids = childrenMap.get(row.id) ?? [];
                out.push({ row, depth, hasChildren: kids.length > 0 });
                if (row.is_open === 1 && kids.length > 0) {
                    walk(row.id, depth + 1);
                }
            }
        };
        walk(null, 0);
        return out;
    }, [childrenMap]);

    const checkboxTreeByCol = useMemo(() => {
        const result: Record<
            string,
            {
                lockedRowIds: Set<string>;
                effectiveCheckedByRowId: Map<string, boolean>;
            }
        > = {};

        for (const col of checkboxColumns) {
            const cfg = parseColumnConfig(col.config);
            if (!cfg.leafOnlyCheckbox) continue;

            const lockedRowIds = new Set<string>();
            const effectiveCheckedByRowId = new Map<string, boolean>();
            const visiting = new Set<string>();

            const resolveRow = (row: RowRecord): boolean => {
                if (effectiveCheckedByRowId.has(row.id)) {
                    return effectiveCheckedByRowId.get(row.id)!;
                }
                const kids = childrenMap.get(row.id) ?? [];
                if (kids.length === 0) {
                    const checked = isCellChecked(row.cells?.[col.id]);
                    effectiveCheckedByRowId.set(row.id, checked);
                    return checked;
                }

                lockedRowIds.add(row.id);
                if (visiting.has(row.id)) {
                    const fallback = isCellChecked(row.cells?.[col.id]);
                    effectiveCheckedByRowId.set(row.id, fallback);
                    return fallback;
                }

                visiting.add(row.id);
                const allChecked = kids.every((kid) => resolveRow(kid));
                visiting.delete(row.id);
                effectiveCheckedByRowId.set(row.id, allChecked);
                return allChecked;
            };

            for (const row of rows) {
                resolveRow(row);
            }

            result[col.id] = { lockedRowIds, effectiveCheckedByRowId };
        }

        return result;
    }, [checkboxColumns, childrenMap, rows]);

    const progressByRow = useMemo(() => {
        const result: Record<string, Record<string, { checked: number; total: number } | null>> = {};
        if (progressColumns.length === 0) return result;

        const getDescendants = (rowId: string, visited = new Set<string>()): RowRecord[] => {
            const direct = childrenMap.get(rowId) ?? [];
            const all: RowRecord[] = [];
            for (const child of direct) {
                if (visited.has(child.id)) continue;
                visited.add(child.id);
                all.push(child);
                all.push(...getDescendants(child.id, visited));
            }
            return all;
        };

        for (const row of rows) {
            const descendants = getDescendants(row.id);
            const directChildren = childrenMap.get(row.id) ?? [];
            const perCol: Record<string, { checked: number; total: number } | null> = {};

            for (const pCol of progressColumns) {
                const cfg = parseColumnConfig(pCol.config);
                const sourceId = cfg.sourceColumnId ?? checkboxColumns[0]?.id;
                const scopeRows = cfg.progressScope === 'children' ? directChildren : descendants;
                if (!sourceId || scopeRows.length === 0) {
                    perCol[pCol.id] = null;
                    continue;
                }
                const treeState = checkboxTreeByCol[sourceId];
                const checked = scopeRows.filter((d) =>
                    treeState
                        ? (treeState.effectiveCheckedByRowId.get(d.id) ?? false)
                        : isCellChecked(d.cells[sourceId])
                ).length;
                perCol[pCol.id] = { checked, total: scopeRows.length };
            }
            result[row.id] = perCol;
        }

        return result;
    }, [rows, childrenMap, progressColumns, checkboxColumns, checkboxTreeByCol]);

    const lockedCheckboxColsByRow = useMemo(() => {
        const map: Record<string, Set<string>> = {};
        for (const [colId, state] of Object.entries(checkboxTreeByCol)) {
            for (const rowId of state.lockedRowIds) {
                if (!map[rowId]) map[rowId] = new Set();
                map[rowId].add(colId);
            }
        }
        return map;
    }, [checkboxTreeByCol]);

    const getEffectiveRow = (row: RowRecord): RowRecord => {
        let cells: Record<string, string | null> | null = null;

        for (const [colId, state] of Object.entries(checkboxTreeByCol)) {
            if (!state.lockedRowIds.has(row.id)) continue;
            const computedVal = state.effectiveCheckedByRowId.get(row.id) ? '1' : null;
            if ((row.cells[colId] ?? null) !== computedVal) {
                if (!cells) cells = { ...row.cells };
                if (computedVal === null) {
                    delete cells[colId];
                } else {
                    cells[colId] = computedVal;
                }
            }
        }

        if (!cells) return row;

        const cleaned: Record<string, string> = {};
        for (const [k, v] of Object.entries(cells)) {
            if (typeof v === 'string') cleaned[k] = v;
        }

        return { ...row, cells: cleaned };
    };

    const handleColumnDragEnd = async (event: DragEndEvent) => {
        const { active, over } = event;
        if (!over || active.id === over.id) return;
        const oldIndex = columns.findIndex((c) => c.id === active.id);
        const newIndex = columns.findIndex((c) => c.id === over.id);
        if (oldIndex === -1 || newIndex === -1) return;
        const next = arrayMove(columns, oldIndex, newIndex);
        await api.reorderColumns(next.map((c) => c.id));
        await onRefresh();
    };

    const handleRowDragOver = (e: React.DragEvent, targetRowId: string) => {
        e.preventDefault();
        if (!draggedRowId || draggedRowId === targetRowId) return;
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const ratio = (e.clientY - rect.top) / rect.height;
        const intent: DropIntent = ratio < 0.25 ? 'above' : ratio > 0.75 ? 'below' : 'inside';
        setDropTarget({ rowId: targetRowId, intent });
    };

    const handleRowDrop = async (e: React.DragEvent, targetRowId: string) => {
        e.preventDefault();
        const sourceId = draggedRowId ?? e.dataTransfer.getData('text/plain');
        const currentIntent = dropTarget?.rowId === targetRowId ? dropTarget.intent : 'below';
        setDraggedRowId(null);
        setDropTarget(null);

        if (!sourceId || sourceId === targetRowId) return;
        const targetRow = rows.find((r) => r.id === targetRowId);
        if (!targetRow) return;

        if (currentIntent === 'inside') {
            await api.moveRow({ rowId: sourceId, newParentId: targetRow.id, newPosition: 0 });
        } else {
            const nextPos = currentIntent === 'above' ? targetRow.position : targetRow.position + 1;
            await api.moveRow({
                rowId: sourceId,
                newParentId: targetRow.parent_id,
                newPosition: nextPos,
            });
        }
        await onRefresh();
    };

    const toggleSelect = (rowId: string) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(rowId)) next.delete(rowId);
            else next.add(rowId);
            return next;
        });
    };

    const deleteSelected = async () => {
        if (selectedIds.size === 0) return;
        await api.deleteRows(Array.from(selectedIds));
        setSelectedIds(new Set());
        await onRefresh();
    };

    return (
        <div className="relative flex flex-col">
            <div className="overflow-x-auto overflow-y-visible rounded-lg border border-white/10 bg-[#191919]">
                <table className="w-full border-collapse text-left">
                    <thead>
                        <DndContext
                            sensors={sensors}
                            collisionDetection={closestCenter}
                            onDragEnd={handleColumnDragEnd}
                        >
                            <SortableContext
                                items={columns.map((c) => c.id)}
                                strategy={horizontalListSortingStrategy}
                            >
                                <tr>
                                    {columns.map((col) => (
                                        <ColumnHeader
                                            key={col.id}
                                            column={col}
                                            checkboxColumns={checkboxColumns}
                                            canDelete={columns.length > 1}
                                            onUpdate={async (patch) => {
                                                await api.updateColumn(col.id, patch);
                                                await onRefresh();
                                            }}
                                            onDelete={async () => {
                                                await api.deleteColumn(col.id);
                                                await onRefresh();
                                            }}
                                        />
                                    ))}
                                    <th className="w-10 border-b border-white/10 bg-[#1f1f1f] px-2 py-2">
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                const type: ColumnType = 'text';
                                                await api.createColumn(`Column ${columns.length + 1}`, type);
                                                await onRefresh();
                                            }}
                                            className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white"
                                            title="Add column"
                                        >
                                            <Plus className="h-4 w-4" />
                                        </button>
                                    </th>
                                </tr>
                            </SortableContext>
                        </DndContext>
                    </thead>
                    <tbody>
                        {flatRows.map(({ row, depth, hasChildren }) => {
                            const lockedCols = lockedCheckboxColsByRow[row.id];
                            return (
                                <RowItem
                                    key={row.id}
                                    row={getEffectiveRow(row)}
                                    depth={depth}
                                    hasChildren={hasChildren}
                                    columns={columns}
                                    enumOptions={enumOptions}
                                    progressMap={progressByRow[row.id]}
                                    isSelected={selectedIds.has(row.id)}
                                    dropTarget={dropTarget}
                                    onToggleSelect={toggleSelect}
                                    onToggleOpen={async (id, nextOpen) => {
                                        await api.toggleRowOpen(id, nextOpen);
                                        await onRefresh();
                                    }}
                                    onCreateSubitem={async (parentId) => {
                                        await api.createRow(parentId);
                                        await onRefresh();
                                    }}
                                    onSetCell={async (rowId, columnId, value) => {
                                        if (lockedCols?.has(columnId)) return;
                                        await api.setCell(rowId, columnId, value);
                                        await onRefresh();
                                    }}
                                    onRowDragStart={(e, rowId) => {
                                        setDraggedRowId(rowId);
                                        e.dataTransfer.setData('text/plain', rowId);
                                    }}
                                    onRowDragOver={handleRowDragOver}
                                    onRowDrop={handleRowDrop}
                                    onCreateEnumOption={async (columnId, label, color) => {
                                        const created = await api.createEnumOption(columnId, label, color);
                                        await onRefresh();
                                        return created;
                                    }}
                                    onUpdateEnumOption={async (id, patch) => {
                                        await api.updateEnumOption(id, patch);
                                        await onRefresh();
                                    }}
                                    onReorderEnumOptions={async (columnId, orderedIds) => {
                                        await api.reorderEnumOptions(columnId, orderedIds);
                                        await onRefresh();
                                    }}
                                />
                            );
                        })}
                    </tbody>
                </table>
            </div>

            <button
                type="button"
                onClick={async () => {
                    await api.createRow(null);
                    await onRefresh();
                }}
                className="mt-2 flex w-fit items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-neutral-400 hover:bg-white/5 hover:text-neutral-200"
            >
                <Plus className="h-4 w-4" />
                <span>New row</span>
            </button>

            {selectedIds.size > 0 && (
                <div className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-white/15 bg-[#25282e] px-4 py-2.5 text-sm text-white shadow-2xl">
                    <span>{selectedIds.size} selected</span>
                    <button
                        type="button"
                        onClick={deleteSelected}
                        className="flex items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1 text-xs font-medium hover:bg-rose-500"
                    >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                    </button>
                    <button
                        type="button"
                        onClick={() => setSelectedIds(new Set())}
                        className="text-xs text-neutral-300 hover:text-white"
                    >
                        Clear
                    </button>
                </div>
            )}
        </div>
    );
};