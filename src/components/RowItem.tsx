import React, { useState } from 'react';
import { ChevronDown, ChevronRight, GripVertical, Plus } from 'lucide-react';
import type { ColumnConfig, ColumnDef, DropIntent, EnumOption, RowRecord } from '../types';
import { EnumPopover } from './EnumPopover';
import { DEFAULT_PROGRESS_END, DEFAULT_PROGRESS_START, parseColumnConfig } from './ColumnHeader';

interface RowItemProps {
    row: RowRecord;
    depth: number;
    hasChildren: boolean;
    columns: ColumnDef[];
    enumOptions: EnumOption[];
    isSelected: boolean;
    dropTarget: { rowId: string; intent: DropIntent } | null;
    progressMap?: Record<string, { checked: number; total: number } | null>;
    onToggleSelect: (rowId: string) => void;
    onToggleOpen: (rowId: string, nextOpen: boolean) => void;
    onCreateSubitem: (parentId: string) => void;
    onSetCell: (rowId: string, columnId: string, value: string | null) => void;
    onRowDragStart: (e: React.DragEvent, rowId: string) => void;
    onRowDragOver: (e: React.DragEvent, targetRowId: string) => void;
    onRowDrop: (e: React.DragEvent, targetRowId: string) => void;
    onCreateEnumOption: (columnId: string, label: string, color: string) => Promise<EnumOption>;
    onUpdateEnumOption: (id: string, patch: { label?: string; color?: string }) => Promise<void>;
    onReorderEnumOptions: (columnId: string, orderedIds: string[]) => Promise<void>;
}

export const RowItem: React.FC<RowItemProps> = ({
    row,
    depth,
    hasChildren,
    columns,
    enumOptions,
    isSelected,
    dropTarget,
    progressMap,
    onToggleSelect,
    onToggleOpen,
    onCreateSubitem,
    onSetCell,
    onRowDragStart,
    onRowDragOver,
    onRowDrop,
    onCreateEnumOption,
    onUpdateEnumOption,
    onReorderEnumOptions,
}) => {
    const [editingCell, setEditingCell] = useState<{ colId: string; draft: string } | null>(null);
    const [openEnum, setOpenEnum] = useState<{ colId: string; rect: DOMRect } | null>(null);

    const isTarget = dropTarget?.rowId === row.id;
    const intent = isTarget ? dropTarget.intent : null;

    const rowBorderClass =
        intent === 'above'
            ? 'border-t-2 border-t-sky-400'
            : intent === 'below'
                ? 'border-b-2 border-b-sky-400'
                : intent === 'inside'
                    ? 'ring-1 ring-inset ring-sky-400 bg-sky-500/10'
                    : '';

    return (
        <tr
            onDragOver={(e) => onRowDragOver(e, row.id)}
            onDrop={(e) => onRowDrop(e, row.id)}
            className={`group border-b border-white/10 transition-colors hover:bg-white/[0.03] ${rowBorderClass}`}
        >
            {columns.map((col, colIndex) => {
                const rawValue = row.cells[col.id] ?? null;
                const isEditing = editingCell?.colId === col.id;
                const isEnumOpen = openEnum?.colId === col.id;
                const colEnums = enumOptions.filter((o) => o.column_id === col.id);

                return (
                    <td
                        key={col.id}
                        style={{ width: col.width, minWidth: col.width }}
                        onClick={(e) => {
                            if (col.type === 'checkbox') {
                                onSetCell(row.id, col.id, rawValue === '1' ? '0' : '1');
                            } else if (col.type === 'enum') {
                                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                setOpenEnum((prev) => (prev?.colId === col.id ? null : { colId: col.id, rect }));
                            } else {
                                setEditingCell({ colId: col.id, draft: rawValue ?? '' });
                            }
                        }}
                        className="relative cursor-pointer border-r border-white/10 px-3 py-2 align-middle text-sm text-neutral-100"
                    >
                        <div
                            className="flex items-center gap-1.5"
                            style={colIndex === 0 ? { paddingLeft: depth * 22 } : undefined}
                        >
                            {colIndex === 0 && (
                                <div
                                    onClick={(e) => e.stopPropagation()}
                                    className={`mr-1 flex items-center gap-0.5 transition-opacity group-hover:opacity-100 ${isSelected ? 'opacity-100' : 'opacity-0'
                                        }`}
                                >
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.currentTarget.blur();
                                            onCreateSubitem(row.id);
                                        }}
                                        className="rounded p-0.5 text-neutral-400 hover:bg-white/10 hover:text-white"
                                        title="Add sub-item"
                                    >
                                        <Plus className="h-3.5 w-3.5" />
                                    </button>
                                    <span
                                        draggable
                                        onDragStart={(e) => onRowDragStart(e, row.id)}
                                        className="cursor-grab rounded p-0.5 text-neutral-400 hover:bg-white/10 hover:text-white active:cursor-grabbing"
                                        title="Drag to reorder or nest"
                                    >
                                        <GripVertical className="h-3.5 w-3.5" />
                                    </span>
                                    <input
                                        type="checkbox"
                                        checked={isSelected}
                                        onChange={() => onToggleSelect(row.id)}
                                        className="accent-sky-500"
                                        title="Select row"
                                    />
                                </div>
                            )}

                            {colIndex === 0 && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onToggleOpen(row.id, row.is_open !== 1);
                                    }}
                                    className={`rounded p-0.5 text-neutral-400 hover:text-white ${hasChildren ? 'visible' : 'invisible'
                                        }`}
                                >
                                    {row.is_open === 1 ? (
                                        <ChevronDown className="h-3.5 w-3.5" />
                                    ) : (
                                        <ChevronRight className="h-3.5 w-3.5" />
                                    )}
                                </button>
                            )}

                            {col.type === 'checkbox' ? (
                                <input
                                    type="checkbox"
                                    checked={rawValue === '1'}
                                    onChange={() => { }}
                                    className="pointer-events-none h-4 w-4 accent-sky-500"
                                />
                            ) : col.type === 'enum' ? (
                                (() => {
                                    const chosen = colEnums.find((o) => o.id === rawValue);
                                    if (!chosen) return <span className="text-neutral-500">Empty</span>;
                                    return (
                                        <span
                                            className="inline-block rounded px-2 py-0.5 text-xs font-medium text-white"
                                            style={{ backgroundColor: chosen.color }}
                                        >
                                            {chosen.label}
                                        </span>
                                    );
                                })()
                            ) : col.type === 'progress' ? (
                                (() => {
                                    const stats = progressMap?.[col.id] ?? null;
                                    if (!stats || stats.total === 0) {
                                        return <span className="text-xs text-neutral-500">—</span>;
                                    }
                                    const pct = Math.round((stats.checked / stats.total) * 100);
                                    //const mode = parseColumnConfig(col.config).displayMode ?? 'bar-text';
                                    const cfg = parseColumnConfig(col.config);
                                    const mode = cfg.displayMode ?? 'bar-text';
                                    const startColor = cfg.startColor ?? DEFAULT_PROGRESS_START;
                                    const endColor = cfg.endColor ?? DEFAULT_PROGRESS_END;

                                    if (mode === 'text') {
                                        return (
                                            <span className="text-xs tabular-nums text-neutral-200">
                                                {pct}%{' '}
                                                <span className="text-neutral-500">
                                                    ({stats.checked}/{stats.total})
                                                </span>
                                            </span>
                                        );
                                    }

                                    return (
                                        <div className="relative h-5 w-full overflow-hidden rounded bg-[var(--progress-track-color)]">
                                            <div
                                                className="progress-bar-fill h-full"
                                                style={
                                                    {
                                                        '--progress': pct,
                                                        '--progress-start-color': startColor,
                                                        '--progress-end-color': endColor,
                                                    } as React.CSSProperties
                                                }
                                            />
                                            {mode === 'bar-text' && (
                                                <span className="absolute inset-0 flex items-center justify-center text-[11px] font-medium tabular-nums text-white drop-shadow">
                                                    {pct}%
                                                </span>
                                            )}
                                        </div>
                                    );
                                })()
                            ) : isEditing ? (
                                <input
                                    autoFocus
                                    type={col.type === 'number' ? 'number' : 'text'}
                                    value={editingCell.draft}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => setEditingCell({ colId: col.id, draft: e.target.value })}
                                    onBlur={() => {
                                        onSetCell(row.id, col.id, editingCell.draft.trim() || null);
                                        setEditingCell(null);
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            onSetCell(row.id, col.id, editingCell.draft.trim() || null);
                                            setEditingCell(null);
                                        } else if (e.key === 'Escape') {
                                            setEditingCell(null);
                                        }
                                    }}
                                    className="w-full rounded bg-white/10 px-1.5 py-0.5 text-sm text-white outline-none ring-1 ring-sky-400"
                                />
                            ) : (
                                <span className={rawValue ? 'truncate' : 'text-neutral-500'}>
                                    {rawValue ?? (colIndex === 0 ? 'Untitled' : '')}
                                </span>
                            )}
                        </div>

                        {isEnumOpen && openEnum && (
                            <EnumPopover
                                anchorRect={openEnum.rect}
                                columnId={col.id}
                                selectedId={rawValue}
                                options={colEnums}
                                onClose={() => setOpenEnum(null)}
                                onSelect={(optId) => onSetCell(row.id, col.id, optId)}
                                onCreateOption={(label, color) => onCreateEnumOption(col.id, label, color)}
                                onUpdateOption={onUpdateEnumOption}
                                onReorderOptions={(orderedIds) => onReorderEnumOptions(col.id, orderedIds)}
                            />
                        )}
                    </td>
                );
            })}
        </tr>
    );
};