import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CheckSquare, Hash, ListFilter, Trash2, Type } from 'lucide-react';
import type { ColumnDef, ColumnType } from '../types';

const TYPE_META: Array<{ type: ColumnType; label: string; icon: React.ReactNode }> = [
    { type: 'text', label: 'Text', icon: <Type className="h-3.5 w-3.5" /> },
    { type: 'number', label: 'Number', icon: <Hash className="h-3.5 w-3.5" /> },
    { type: 'enum', label: 'Enum', icon: <ListFilter className="h-3.5 w-3.5" /> },
    { type: 'checkbox', label: 'Checkbox', icon: <CheckSquare className="h-3.5 w-3.5" /> },
];

function computeColumnMenuPos(rect: DOMRect) {
    const menuWidth = 224;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8));
    return { left, top: rect.bottom + 6 };
}

interface ColumnHeaderProps {
    column: ColumnDef;
    canDelete: boolean;
    onUpdate: (patch: { name?: string; type?: ColumnType }) => Promise<void>;
    onDelete: () => Promise<void>;
}

export const ColumnHeader: React.FC<ColumnHeaderProps> = ({
    column,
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
            className="relative border-b border-r border-white/10 bg-[#1f1f1f] px-3 py-2 text-left text-xs font-medium text-neutral-300 select-none"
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
                        className="fixed z-[100] w-56 rounded-lg border border-white/15 bg-[#25282e] p-2 shadow-2xl"
                    >
                        <div className="mb-2">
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
                                        await onUpdate({ type: item.type });
                                        setMenuOpen(false);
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

                        {canDelete && (
                            <button
                                type="button"
                                onClick={async () => {
                                    setMenuOpen(false);
                                    await onDelete();
                                }}
                                className="mt-2 flex w-full items-center gap-2 rounded border-t border-white/10 px-2 pt-2 py-1 text-xs text-rose-400 hover:bg-rose-500/10"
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