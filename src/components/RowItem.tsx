import React, { useState } from 'react';
import { ChevronDown, ChevronRight, GripVertical, Plus } from 'lucide-react';
import type {
    ColumnDef,
    DropIntent,
    EnumOption,
    RowRecord,
    DateFormatMode,
    DateShowMode,
} from '../types';
import { EnumPopover } from './EnumPopover';
import {
    DEFAULT_PROGRESS_END,
    DEFAULT_PROGRESS_START,
    parseColumnConfig,
    DEFAULT_DATE_FORMAT,
    DEFAULT_DATE_SHOW,
} from './ColumnHeader';

function parseIsoDateLocal(iso: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const d = new Date(year, month - 1, day);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
        return null;
    }
    return d;
}

function formatDateValue(iso: string, format: DateFormatMode): string {
    const d = parseIsoDateLocal(iso);
    if (!d) return iso;
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = String(d.getFullYear());

    switch (format) {
        case 'DD/MM/YYYY':
            return `${dd}/${mm}/${yyyy}`;
        case 'MM/DD/YYYY':
            return `${mm}/${dd}/${yyyy}`;
        case 'YYYY/MM/DD':
            return `${yyyy}/${mm}/${dd}`;
        case 'local':
        default:
            return d.toLocaleDateString();
    }
}

function formatRemainingDeadline(iso: string): { label: string; toneClass: string } | null {
    const target = parseIsoDateLocal(iso);
    if (!target) return null;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const msPerDay = 86_400_000;
    const diffDays = Math.round((target.getTime() - today.getTime()) / msPerDay);

    if (diffDays === 0) {
        return { label: 'Due today', toneClass: 'text-amber-300' };
    }
    if (diffDays > 0) {
        const label =
            diffDays >= 30
                ? `${Math.floor(diffDays / 30)}mo left`
                : diffDays >= 7
                    ? `${Math.floor(diffDays / 7)}w ${diffDays % 7}d left`
                    : `${diffDays}d left`;
        return { label, toneClass: 'text-sky-300' };
    }

    const overdueDays = Math.abs(diffDays);
    const label =
        overdueDays >= 30
            ? `${Math.floor(overdueDays / 30)}mo overdue`
            : overdueDays >= 7
                ? `${Math.floor(overdueDays / 7)}w ${overdueDays % 7}d overdue`
                : `${overdueDays}d overdue`;
    return { label, toneClass: 'text-rose-400' };
}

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
                            } else if (col.type === 'progress') {
                                return;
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
                                    className="pointer-events-none accent-sky-500"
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
                            ) : col.type === 'date' ? (
                                isEditing ? (
                                    <div
                                        className="flex w-full items-center gap-1"
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        <input
                                            autoFocus
                                            type="date"
                                            value={editingCell.draft}
                                            onChange={(e) =>
                                                setEditingCell({ colId: col.id, draft: e.target.value })
                                            }
                                            onBlur={() => {
                                                onSetCell(row.id, col.id, editingCell.draft || null);
                                                setEditingCell(null);
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    onSetCell(row.id, col.id, editingCell.draft || null);
                                                    setEditingCell(null);
                                                } else if (e.key === 'Escape') {
                                                    setEditingCell(null);
                                                }
                                            }}
                                            className="w-full rounded bg-white/10 px-1.5 py-0.5 text-xs text-white outline-none ring-1 ring-sky-400"
                                        />
                                        {editingCell.draft && (
                                            <button
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => {
                                                    onSetCell(row.id, col.id, null);
                                                    setEditingCell(null);
                                                }}
                                                className="rounded px-1 py-0.5 text-[11px] text-neutral-400 hover:bg-white/10 hover:text-white"
                                                title="Clear date"
                                            >
                                                ×
                                            </button>
                                        )}
                                    </div>
                                ) : !rawValue ? (
                                    <span className="text-xs text-neutral-500">No date</span>
                                ) : (
                                    (() => {
                                        const cfg = parseColumnConfig(col.config);
                                        const showMode: DateShowMode = cfg.dateShow ?? DEFAULT_DATE_SHOW;
                                        const dateFormat: DateFormatMode =
                                            cfg.dateFormat ?? DEFAULT_DATE_FORMAT;

                                        if (showMode === 'remaining') {
                                            const rem = formatRemainingDeadline(rawValue);
                                            if (!rem) {
                                                return (
                                                    <span className="text-xs text-neutral-300">
                                                        {rawValue}
                                                    </span>
                                                );
                                            }
                                            return (
                                                <span
                                                    className={`text-xs font-medium tabular-nums ${rem.toneClass}`}
                                                    title={formatDateValue(rawValue, dateFormat)}
                                                >
                                                    {rem.label}
                                                </span>
                                            );
                                        }

                                        return (
                                            <span className="text-xs tabular-nums text-neutral-200">
                                                {formatDateValue(rawValue, dateFormat)}
                                            </span>
                                        );
                                    })()
                                )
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