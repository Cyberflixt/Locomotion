import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Calendar, CheckSquare, Hash, ListFilter, Percent, Trash2, Type } from 'lucide-react';
import type {
    ColumnConfig,
    ColumnDef,
    ColumnType,
    DateFormatMode,
    DateShowMode,
    ProgressDisplayMode,
    ProgressScopeMode,
} from '../types';

export const DEFAULT_PROGRESS_START = '#ef4444';
export const DEFAULT_PROGRESS_END = '#3b82f6';
export const DEFAULT_DATE_SHOW: DateShowMode = 'target';
export const DEFAULT_DATE_FORMAT: DateFormatMode = 'local';

const TYPE_META: Array<{ type: ColumnType; label: string; icon: React.ReactNode }> = [
    { type: 'text', label: 'Text', icon: <Type className="h-3.5 w-3.5" /> },
    { type: 'number', label: 'Number', icon: <Hash className="h-3.5 w-3.5" /> },
    { type: 'enum', label: 'Enum', icon: <ListFilter className="h-3.5 w-3.5" /> },
    { type: 'checkbox', label: 'Checkbox', icon: <CheckSquare className="h-3.5 w-3.5" /> },
    { type: 'progress', label: 'Progress', icon: <Percent className="h-3.5 w-3.5" /> },
    { type: 'date', label: 'Date', icon: <Calendar className="h-3.5 w-3.5" /> },
];

export function parseColumnConfig(raw?: string | null): ColumnConfig {
    if (!raw) return {};
    try {
        return JSON.parse(raw) as ColumnConfig;
    } catch {
        return {};
    }
}

function computeColumnMenuPos(rect: DOMRect) {
    const menuWidth = 240;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8));
    return { left, top: rect.bottom + 6 };
}

interface ColumnHeaderProps {
    column: ColumnDef;
    checkboxColumns: ColumnDef[];
    canDelete: boolean;
    onUpdate: (patch: {
        name?: string;
        type?: ColumnType;
        config?: ColumnConfig | null;
    }) => Promise<void>;
    onDelete: () => Promise<void>;
}

export const ColumnHeader: React.FC<ColumnHeaderProps> = ({
    column,
    checkboxColumns,
    canDelete,
    onUpdate,
    onDelete,
}) => {
    const [menuOpen, setMenuOpen] = useState(false);
    const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
    const [draftName, setDraftName] = useState(column.name);
    const menuRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLDivElement>(null);

    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
        id: column.id,
    });

    useEffect(() => {
        setDraftName(column.name);
    }, [column.name]);

    useLayoutEffect(() => {
        if (!menuOpen) {
            setMenuPos(null);
            return;
        }

        const updatePos = () => {
            const rect = triggerRef.current?.getBoundingClientRect();
            if (!rect) return;
            setMenuPos(computeColumnMenuPos(rect));
        };

        updatePos();

        const onDocDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (
                menuRef.current &&
                !menuRef.current.contains(target) &&
                triggerRef.current &&
                !triggerRef.current.contains(target)
            ) {
                setMenuOpen(false);
            }
        };

        window.addEventListener('resize', updatePos);
        window.addEventListener('scroll', updatePos, true);
        document.addEventListener('mousedown', onDocDown);
        return () => {
            window.removeEventListener('resize', updatePos);
            window.removeEventListener('scroll', updatePos, true);
            document.removeEventListener('mousedown', onDocDown);
        };
    }, [menuOpen]);

    const style: React.CSSProperties = {
        width: column.width,
        minWidth: column.width,
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.7 : 1,
    };

    const activeMeta = TYPE_META.find((t) => t.type === column.type) ?? TYPE_META[0];
    const parsedConfig = useMemo(() => parseColumnConfig(column.config), [column.config]);
    const activeSourceId = parsedConfig.sourceColumnId ?? checkboxColumns[0]?.id ?? '';
    const activeDisplayMode: ProgressDisplayMode = parsedConfig.displayMode ?? 'bar-text';
    const activeStartColor = parsedConfig.startColor ?? DEFAULT_PROGRESS_START;
    const activeEndColor = parsedConfig.endColor ?? DEFAULT_PROGRESS_END;
    const activeDateShow: DateShowMode = parsedConfig.dateShow ?? DEFAULT_DATE_SHOW;
    const activeDateFormat: DateFormatMode = parsedConfig.dateFormat ?? DEFAULT_DATE_FORMAT;
    const leafOnlyCheckbox = Boolean(parsedConfig.leafOnlyCheckbox);
    const activeProgressScope: ProgressScopeMode = parsedConfig.progressScope ?? 'descendants';

    const commitName = async () => {
        const trimmed = draftName.trim();
        if (trimmed && trimmed !== column.name) {
            await onUpdate({ name: trimmed });
        } else {
            setDraftName(column.name);
        }
    };

    return (
        <th
            ref={setNodeRef}
            style={style}
            className="relative select-none border-b border-r border-white/10 bg-[#1f1f1f] px-3 py-2 text-left text-xs font-medium text-neutral-300"
        >
            <div
                ref={triggerRef}
                {...attributes}
                {...listeners}
                onClick={() => {
                    const rect = triggerRef.current?.getBoundingClientRect();
                    if (rect) setMenuPos(computeColumnMenuPos(rect));
                    setMenuOpen((v) => !v);
                }}
                className="flex cursor-grab items-center gap-2 rounded py-0.5 hover:text-white active:cursor-grabbing"
            >
                <span className="text-neutral-400">{activeMeta.icon}</span>
                <span className="truncate">{column.name}</span>
            </div>

            {menuOpen &&
                menuPos &&
                createPortal(
                    <div
                        ref={menuRef}
                        style={{ left: menuPos.left, top: menuPos.top }}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                        className="fixed z-[100] w-60 rounded-lg border border-white/15 bg-[#25282e] p-2.5 shadow-2xl"
                    >
                        <div className="mb-2.5">
                            <div className="mb-1 text-[11px] text-neutral-400">Rename column</div>
                            <input
                                value={draftName}
                                onChange={(e) => setDraftName(e.target.value)}
                                onBlur={commitName}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        commitName();
                                        setMenuOpen(false);
                                    }
                                }}
                                className="w-full rounded border border-white/15 bg-[#191b1f] px-2 py-1 text-xs text-white outline-none focus:border-sky-400"
                            />
                        </div>

                        <div className="mb-1 text-[11px] text-neutral-400">Column type</div>
                        <div className="space-y-0.5">
                            {TYPE_META.map((item) => (
                                <button
                                    key={item.type}
                                    type="button"
                                    onClick={async () => {
                                        const nextConfig: ColumnConfig | null =
                                            item.type === 'checkbox'
                                                ? { leafOnlyCheckbox: false }
                                                : item.type === 'progress'
                                                    ? {
                                                        sourceColumnId: activeSourceId || undefined,
                                                        progressScope: activeProgressScope,
                                                        displayMode: activeDisplayMode,
                                                        startColor: activeStartColor,
                                                        endColor: activeEndColor,
                                                    }
                                                    : item.type === 'date'
                                                        ? {
                                                            dateShow: activeDateShow,
                                                            dateFormat: activeDateFormat,
                                                        }
                                                        : null;
                                        await onUpdate({ type: item.type, config: nextConfig });
                                        if (item.type !== 'progress' && item.type !== 'checkbox') {
                                            setMenuOpen(false);
                                        }
                                    }}
                                    className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs ${column.type === item.type
                                        ? 'bg-sky-500/20 text-sky-300'
                                        : 'text-neutral-200 hover:bg-white/10'
                                        }`}
                                >
                                    {item.icon}
                                    <span>{item.label}</span>
                                </button>
                            ))}
                        </div>

                        {column.type === 'date' && (
                            <div className="mt-2.5 space-y-2 border-t border-white/10 pt-2.5">
                                <div>
                                    <div className="mb-1 text-[11px] text-neutral-400">Show</div>
                                    <div className="grid grid-cols-2 gap-1">
                                        {(
                                            [
                                                ['target', 'Target date'],
                                                ['remaining', 'Remaining time'],
                                            ] as Array<[DateShowMode, string]>
                                        ).map(([mode, label]) => (
                                            <button
                                                key={mode}
                                                type="button"
                                                onClick={() =>
                                                    onUpdate({
                                                        config: {
                                                            ...parsedConfig,
                                                            dateShow: mode,
                                                            dateFormat: activeDateFormat,
                                                        },
                                                    })
                                                }
                                                className={`rounded px-1.5 py-1 text-[11px] ${activeDateShow === mode
                                                    ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-400/50'
                                                    : 'bg-[#191b1f] text-neutral-300 hover:bg-white/10'
                                                    }`}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div>
                                    <div className="mb-1 text-[11px] text-neutral-400">Date format</div>
                                    <select
                                        value={activeDateFormat}
                                        onChange={(e) =>
                                            onUpdate({
                                                config: {
                                                    ...parsedConfig,
                                                    dateShow: activeDateShow,
                                                    dateFormat: e.target.value as DateFormatMode,
                                                },
                                            })
                                        }
                                        className="w-full rounded border border-white/15 bg-[#191b1f] px-2 py-1 text-xs text-neutral-100 outline-none focus:border-sky-400"
                                    >
                                        <option value="local">Local</option>
                                        <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                                        <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                                        <option value="YYYY/MM/DD">YYYY/MM/DD</option>
                                    </select>
                                </div>
                            </div>
                        )}

                        {column.type === 'checkbox' && (
                            <div className="mt-2.5 space-y-2 border-t border-white/10 pt-2.5">
                                <label className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 text-xs text-neutral-200 hover:bg-white/5">
                                    <input
                                        type="checkbox"
                                        checked={leafOnlyCheckbox}
                                        onChange={(e) =>
                                            onUpdate({
                                                config: {
                                                    ...parsedConfig,
                                                    leafOnlyCheckbox: e.target.checked,
                                                },
                                            })
                                        }
                                        className="mt-0.5 h-3.5 w-3.5 rounded border-white/20 bg-[#191b1f] accent-sky-500"
                                    />
                                    <span>
                                        <span className="block font-medium">Leaf-only editing</span>
                                        <span className="block text-[11px] text-neutral-400">
                                            Parent rows auto-check when all children are checked
                                        </span>
                                    </span>
                                </label>
                            </div>
                        )}

                        {column.type === 'progress' && (
                            <div className="mt-2.5 space-y-2 border-t border-white/10 pt-2.5">
                                <div>
                                    <div className="mb-1 text-[11px] text-neutral-400">Checkbox column</div>
                                    <select
                                        value={activeSourceId}
                                        onChange={(e) =>
                                            onUpdate({
                                                config: {
                                                    ...parsedConfig,
                                                    sourceColumnId: e.target.value || undefined,
                                                    displayMode: activeDisplayMode,
                                                },
                                            })
                                        }
                                        className="w-full rounded border border-white/15 bg-[#191b1f] px-2 py-1 text-xs text-neutral-100 outline-none focus:border-sky-400"
                                    >
                                        {checkboxColumns.length === 0 && (
                                            <option value="">No checkbox columns</option>
                                        )}
                                        {checkboxColumns.map((c) => (
                                            <option key={c.id} value={c.id}>
                                                {c.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div>
                                    <div className="mb-1 text-[11px] text-neutral-400">Roll-up scope</div>
                                    <div className="grid grid-cols-2 gap-1">
                                        {(
                                            [
                                                ['children', 'Children'],
                                                ['descendants', 'Descendant'],
                                            ] as Array<[ProgressScopeMode, string]>
                                        ).map(([scope, label]) => (
                                            <button
                                                key={scope}
                                                type="button"
                                                onClick={() =>
                                                    onUpdate({
                                                        config: {
                                                            ...parsedConfig,
                                                            sourceColumnId: activeSourceId || undefined,
                                                            progressScope: scope,
                                                            displayMode: activeDisplayMode,
                                                        },
                                                    })
                                                }
                                                className={`rounded px-1.5 py-1 text-[11px] ${activeProgressScope === scope
                                                    ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-400/50'
                                                    : 'bg-[#191b1f] text-neutral-300 hover:bg-white/10'
                                                    }`}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div>
                                    <div className="mb-1 text-[11px] text-neutral-400">Display style</div>
                                    <div className="grid grid-cols-3 gap-1">
                                        {(
                                            [
                                                ['text', 'Text'],
                                                ['bar', 'Bar'],
                                                ['bar-text', 'Both'],
                                            ] as Array<[ProgressDisplayMode, string]>
                                        ).map(([mode, label]) => (
                                            <button
                                                key={mode}
                                                type="button"
                                                onClick={() =>
                                                    onUpdate({
                                                        config: {
                                                            ...parsedConfig,
                                                            sourceColumnId: activeSourceId || undefined,
                                                            displayMode: mode,
                                                        },
                                                    })
                                                }
                                                className={`rounded px-1.5 py-1 text-[11px] ${activeDisplayMode === mode
                                                    ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-400/50'
                                                    : 'bg-[#191b1f] text-neutral-300 hover:bg-white/10'
                                                    }`}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div>
                                    <div className="mb-1 text-[11px] text-neutral-400">Bar colors</div>
                                    <div className="grid grid-cols-2 gap-2">
                                        <label className="flex items-center justify-between gap-2 rounded border border-white/15 bg-[#191b1f] px-2 py-1 text-[11px] text-neutral-200">
                                            <span>0%</span>
                                            <input
                                                type="color"
                                                value={activeStartColor}
                                                onChange={(e) =>
                                                    onUpdate({
                                                        config: {
                                                            ...parsedConfig,
                                                            sourceColumnId: activeSourceId || undefined,
                                                            displayMode: activeDisplayMode,
                                                            startColor: e.target.value,
                                                            endColor: activeEndColor,
                                                        },
                                                    })
                                                }
                                                className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                                            />
                                        </label>

                                        <label className="flex items-center justify-between gap-2 rounded border border-white/15 bg-[#191b1f] px-2 py-1 text-[11px] text-neutral-200">
                                            <span>100%</span>
                                            <input
                                                type="color"
                                                value={activeEndColor}
                                                onChange={(e) =>
                                                    onUpdate({
                                                        config: {
                                                            ...parsedConfig,
                                                            sourceColumnId: activeSourceId || undefined,
                                                            displayMode: activeDisplayMode,
                                                            startColor: activeStartColor,
                                                            endColor: e.target.value,
                                                        },
                                                    })
                                                }
                                                className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                                            />
                                        </label>
                                    </div>
                                </div>
                            </div>
                        )}

                        {canDelete && (
                            <button
                                type="button"
                                onClick={async () => {
                                    setMenuOpen(false);
                                    await onDelete();
                                }}
                                className="mt-2.5 flex w-full items-center gap-2 rounded border-t border-white/10 px-2 pt-2 py-1 text-xs text-rose-400 hover:bg-rose-500/10"
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Delete column</span>
                            </button>
                        )}
                    </div>,
                    document.body
                )}
        </th>
    );
};
