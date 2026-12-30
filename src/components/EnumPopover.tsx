import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    DndContext,
    PointerSensor,
    closestCenter,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core';
import {
    SortableContext,
    arrayMove,
    useSortable,
    verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, MoreHorizontal, X } from 'lucide-react';
import type { EnumOption } from '../types';

const SWATCHES = [
    '#8f2c52',
    '#9c6e00',
    '#186bb5',
    '#2b6e44',
    '#6b46c1',
    '#c05621',
    '#4a5568',
    '#9b2c2c',
];

function computeEnumCoords(anchorRect: DOMRect) {
    const popoverWidth = 288;
    const estimatedHeight = 320;
    const left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - popoverWidth - 8));
    const spaceBelow = window.innerHeight - anchorRect.bottom;
    const top =
        spaceBelow < estimatedHeight
            ? Math.max(8, anchorRect.top - estimatedHeight - 4)
            : anchorRect.bottom + 4;
    return { left, top };
}

interface EnumPopoverProps {
    anchorRect: DOMRect;
    columnId: string;
    selectedId: string | null;
    options: EnumOption[];
    onClose: () => void;
    onSelect: (optionId: string | null) => void;
    onCreateOption: (label: string, color: string) => Promise<EnumOption>;
    onUpdateOption: (id: string, patch: { label?: string; color?: string }) => Promise<void>;
    onReorderOptions: (orderedIds: string[]) => Promise<void>;
}

function SortableOptionRow({
    option,
    isSelected,
    onSelect,
    onChangeColor,
}: {
    option: EnumOption;
    isSelected: boolean;
    onSelect: () => void;
    onChangeColor: (color: string) => void;
}) {
    const [menuOpen, setMenuOpen] = useState(false);
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
        id: option.id,
    });

    const style: React.CSSProperties = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.65 : 1,
    };

    return (
        <div ref={setNodeRef} style={style} className="relative">
            <div
                className={`group flex items-center justify-between rounded-md px-1.5 py-1 text-sm ${isSelected ? 'bg-white/10' : 'hover:bg-white/5'
                    }`}
            >
                <div className="flex min-w-0 items-center gap-1.5">
                    <button
                        type="button"
                        {...attributes}
                        {...listeners}
                        className="cursor-grab text-neutral-500 hover:text-neutral-200 active:cursor-grabbing"
                        title="Drag to reorder"
                    >
                        <GripVertical className="h-3.5 w-3.5" />
                    </button>
                    <button
                        type="button"
                        onClick={onSelect}
                        className="truncate rounded px-2 py-0.5 text-xs font-medium text-white"
                        style={{ backgroundColor: option.color }}
                    >
                        {option.label}
                    </button>
                </div>

                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        setMenuOpen((v) => !v);
                    }}
                    className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white"
                    title="Option settings"
                >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
            </div>

            {menuOpen && (
                <div className="mb-1.5 mt-1 flex items-center gap-1.5 rounded-md border border-white/10 bg-[#23262b] px-2 py-1.5">
                    {SWATCHES.map((color) => (
                        <button
                            key={color}
                            type="button"
                            onClick={() => {
                                onChangeColor(color);
                                setMenuOpen(false);
                            }}
                            className={`h-4 w-4 rounded-full border ${option.color === color ? 'scale-110 border-white' : 'border-transparent'
                                }`}
                            style={{ backgroundColor: color }}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}

export const EnumPopover: React.FC<EnumPopoverProps> = ({
    anchorRect,
    selectedId,
    options,
    onClose,
    onSelect,
    onCreateOption,
    onUpdateOption,
    onReorderOptions,
}) => {
    const [query, setQuery] = useState('');
    const [ordered, setOrdered] = useState<EnumOption[]>(options);
    const [coords, setCoords] = useState<{ left: number; top: number }>(() =>
        computeEnumCoords(anchorRect)
    );
    const rootRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        setOrdered(options);
    }, [options]);

    useLayoutEffect(() => {
        setCoords(computeEnumCoords(anchorRect));
    }, [anchorRect]);

    useEffect(() => {
        inputRef.current?.focus();
        const onDocMouseDown = (e: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
                onClose();
            }
        };
        document.addEventListener('mousedown', onDocMouseDown);
        return () => document.removeEventListener('mousedown', onDocMouseDown);
    }, [onClose]);

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 4 } })
    );

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return ordered;
        return ordered.filter((o) => o.label.toLowerCase().includes(q));
    }, [ordered, query]);

    const exactMatch = useMemo(
        () => ordered.some((o) => o.label.toLowerCase() === query.trim().toLowerCase()),
        [ordered, query]
    );

    const handleDragEnd = async (event: DragEndEvent) => {
        const { active, over } = event;
        if (!over || active.id === over.id) return;
        const oldIndex = ordered.findIndex((o) => o.id === active.id);
        const newIndex = ordered.findIndex((o) => o.id === over.id);
        if (oldIndex === -1 || newIndex === -1) return;
        const next = arrayMove(ordered, oldIndex, newIndex);
        setOrdered(next);
        await onReorderOptions(next.map((o) => o.id));
    };

    const handleKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Escape') {
            onClose();
            return;
        }
        if (e.key === 'Enter') {
            const trimmed = query.trim();
            if (!trimmed) return;
            if (exactMatch) {
                const match = ordered.find((o) => o.label.toLowerCase() === trimmed.toLowerCase());
                if (match) {
                    onSelect(match.id);
                    onClose();
                }
                return;
            }
            const color = SWATCHES[ordered.length % SWATCHES.length];
            const created = await onCreateOption(trimmed, color);
            onSelect(created.id);
            onClose();
        }
    };

    return createPortal(
        <div
            ref={rootRef}
            style={{ left: coords.left, top: coords.top }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-[100] w-72 rounded-xl border border-white/15 bg-[#25282e] p-2.5 shadow-2xl"
        >
            <div className="flex items-center gap-1.5 rounded-lg border border-sky-400/80 bg-[#1b1d21] px-2.5 py-1.5">
                <input
                    ref={inputRef}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Search or create option..."
                    className="w-full bg-transparent text-sm text-neutral-100 outline-none placeholder:text-neutral-500"
                />
                {selectedId && (
                    <button
                        type="button"
                        onClick={() => {
                            onSelect(null);
                            onClose();
                        }}
                        className="text-neutral-400 hover:text-white"
                        title="Clear selection"
                    >
                        <X className="h-3.5 w-3.5" />
                    </button>
                )}
            </div>

            <div className="mb-1.5 mt-2.5 px-1 text-xs font-medium text-neutral-400">
                Select an option or create one
            </div>

            {query.trim() && !exactMatch && (
                <button
                    type="button"
                    onClick={async () => {
                        const color = SWATCHES[ordered.length % SWATCHES.length];
                        const created = await onCreateOption(query.trim(), color);
                        onSelect(created.id);
                        onClose();
                    }}
                    className="mb-1.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-neutral-200 hover:bg-white/10"
                >
                    <span>Create</span>
                    <span
                        className="rounded px-2 py-0.5 font-medium text-white"
                        style={{ backgroundColor: SWATCHES[ordered.length % SWATCHES.length] }}
                    >
                        {query.trim()}
                    </span>
                </button>
            )}

            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={filtered.map((o) => o.id)} strategy={verticalListSortingStrategy}>
                    <div className="max-h-56 space-y-1 overflow-y-auto pr-0.5">
                        {filtered.map((opt) => (
                            <SortableOptionRow
                                key={opt.id}
                                option={opt}
                                isSelected={opt.id === selectedId}
                                onSelect={() => {
                                    onSelect(opt.id);
                                    onClose();
                                }}
                                onChangeColor={(color) => onUpdateOption(opt.id, { color })}
                            />
                        ))}
                    </div>
                </SortableContext>
            </DndContext>
        </div>,
        document.body
    );
};