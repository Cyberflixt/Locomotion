import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    ArrowUpDown,
    ChevronDown,
    ChevronRight,
    ChevronsDownUp,
    ClipboardPaste,
    Copy,
    FilePlus2,
    FileText,
    Folder,
    FolderPlus,
    FolderUp,
    Image as ImageIcon,
    LocateFixed,
    Pencil,
    Table2,
    Trash2,
    Settings,
    X,
} from 'lucide-react';
import type { DocEntry, DocSortMode, ProjectInfo } from '../types';
import { MarkdownEditorPane } from './MarkdownEditorPane';
import { DatabasePane } from './DatabasePane';

interface DocumentsViewProps {
    project: ProjectInfo;
    onOpenSettings: () => void;
}

interface TreeNode {
    entry: DocEntry;
    children: TreeNode[];
}

type PromptState =
    | { mode: 'create-file'; parentPath: string; value: string }
    | { mode: 'create-folder'; parentPath: string; value: string }
    | { mode: 'create-database'; parentPath: string; value: string }
    | null;

interface ContextMenuState {
    x: number;
    y: number;
    entry: DocEntry | null; // null = root background click
}

const SORT_LABELS: Array<{ id: DocSortMode; label: string }> = [
    { id: 'name-asc', label: 'File name (A to Z)' },
    { id: 'name-desc', label: 'File name (Z to A)' },
    { id: 'modified-desc', label: 'Modified time (new to old)' },
    { id: 'modified-asc', label: 'Modified time (old to new)' },
    { id: 'created-desc', label: 'Created time (new to old)' },
    { id: 'created-asc', label: 'Created time (old to new)' },
];

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif']);

function compareEntries(a: DocEntry, b: DocEntry, mode: DocSortMode): number {
    // Folders always stay grouped above files like Obsidian
    if (a.kind !== b.kind) {
        return a.kind === 'folder' ? -1 : 1;
    }
    switch (mode) {
        case 'name-desc':
            return b.name.localeCompare(a.name, undefined, { sensitivity: 'base' });
        case 'modified-asc':
            return a.modifiedAt - b.modifiedAt || a.name.localeCompare(b.name);
        case 'modified-desc':
            return b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name);
        case 'created-asc':
            return a.createdAt - b.createdAt || a.name.localeCompare(b.name);
        case 'created-desc':
            return b.createdAt - a.createdAt || a.name.localeCompare(b.name);
        case 'name-asc':
        default:
            return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    }
}

export const DocumentsView: React.FC<DocumentsViewProps> = ({ project, onOpenSettings }) => {
    const [entries, setEntries] = useState<DocEntry[]>([]);
    const [sortMode, setSortMode] = useState<DocSortMode>('name-asc');
    const [sortMenuOpen, setSortMenuOpen] = useState(false);
    const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
    const [selectedPath, setSelectedPath] = useState<string | null>(null);
    const [activeDocPath, setActiveDocPath] = useState<string | null>(null);
    const [clipboardPath, setClipboardPath] = useState<string | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [prompt, setPrompt] = useState<PromptState>(null);
    const [draggedPath, setDraggedPath] = useState<string | null>(null);
    const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [sidebarWidth, setSidebarWidth] = useState(256);

    const [renamingPath, setRenamingPath] = useState<string | null>(null);
    const [renameValue, setRenameValue] = useState('');
    const renameInputRef = useRef<HTMLInputElement>(null);
    const renameCancelledRef = useRef(false);

    const [focusedPath, setFocusedPath] = useState<string | null>(null);
    const treeContainerRef = useRef<HTMLDivElement>(null);

    const sortBtnRef = useRef<HTMLButtonElement>(null);
    const sortMenuRef = useRef<HTMLDivElement>(null);
    const contextMenuRef = useRef<HTMLDivElement>(null);
    const resizingRef = useRef(false);

    const caretByPathRef = useRef<Map<string, number>>(new Map<string, number>());
    const [reopenToken, setReopenToken] = useState(0);

    const refreshEntries = useCallback(async () => {
        try {
            const list = await window.db.listDocs();
            setEntries(list);
            setError(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to list documents');
        }
    }, []);

    const startInlineRename = useCallback((entry: DocEntry) => {
        renameCancelledRef.current = false;
        setContextMenu(null);
        setSelectedPath(entry.relativePath);
        setRenamingPath(entry.relativePath);
        setRenameValue(entry.name);
    }, []);

    const commitInlineRename = useCallback(
        async (entry: DocEntry) => {
            if (renameCancelledRef.current) {
                renameCancelledRef.current = false;
                setRenamingPath(null);
                return;
            }
            const trimmed = renameValue.trim();
            setRenamingPath(null);
            if (!trimmed || trimmed === entry.name) return;

            try {
                const renamed = await window.db.renameDocEntry(entry.relativePath, trimmed);
                if (selectedPath === entry.relativePath) {
                    setSelectedPath(renamed);
                }
                if (activeDocPath === entry.relativePath) {
                    setActiveDocPath(renamed);
                }
                if (clipboardPath === entry.relativePath) {
                    setClipboardPath(renamed);
                }
                await refreshEntries();
            } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to rename');
            }
        },
        [renameValue, selectedPath, clipboardPath, refreshEntries]
    );

    useEffect(() => {
        setSelectedPath(null);
        setActiveDocPath(null);
        setFocusedPath(null);
        setClipboardPath(null);
        setExpandedFolders(new Set());
        refreshEntries();
    }, [project.id, refreshEntries]);

    useEffect(() => {
        const onMouseMove = (e: MouseEvent) => {
            if (!resizingRef.current) return;
            const nextWidth = Math.max(180, Math.min(e.clientX, 520));
            setSidebarWidth(nextWidth);
        };

        const onMouseUp = () => {
            if (!resizingRef.current) return;
            resizingRef.current = false;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
        return () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };
    }, []);

    useEffect(() => {
        if (!sortMenuOpen && !contextMenu) return;
        const onDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (
                sortMenuOpen &&
                sortMenuRef.current &&
                !sortMenuRef.current.contains(target) &&
                sortBtnRef.current &&
                !sortBtnRef.current.contains(target)
            ) {
                setSortMenuOpen(false);
            }
            if (contextMenu && contextMenuRef.current && !contextMenuRef.current.contains(target)) {
                setContextMenu(null);
            }
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setSortMenuOpen(false);
                setContextMenu(null);
                setPrompt(null);
            }
        };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [sortMenuOpen, contextMenu]);

    useEffect(() => {
        if (!renamingPath) return;
        const id = requestAnimationFrame(() => {
            const input = renameInputRef.current;
            if (!input) return;
            input.focus();
            const lower = input.value.toLowerCase();
            const compound = ['.db.json'].find((ext) => lower.endsWith(ext));
            const dotIdx = compound ? input.value.length - compound.length : input.value.lastIndexOf('.');
            input.setSelectionRange(0, dotIdx > 0 ? dotIdx : input.value.length);
        });
        return () => cancelAnimationFrame(id);
    }, [renamingPath]);

    const activeDocEntry = useMemo(
        () =>
            entries.find(
                (e) => e.relativePath === activeDocPath && e.kind !== 'folder'
            ) ?? null,
        [entries, activeDocPath]
    );

    const tree = useMemo<TreeNode[]>(() => {
        const byParent = new Map<string, DocEntry[]>();
        for (const entry of entries) {
            const list = byParent.get(entry.parentPath) ?? [];
            list.push(entry);
            byParent.set(entry.parentPath, list);
        }
        for (const list of byParent.values()) {
            list.sort((a, b) => compareEntries(a, b, sortMode));
        }

        const build = (parentPath: string): TreeNode[] =>
            (byParent.get(parentPath) ?? []).map((entry) => ({
                entry,
                children: entry.kind === 'folder' ? build(entry.relativePath) : [],
            }));

        return build('');
    }, [entries, sortMode]);

    const selectedEntry = useMemo(
        () => entries.find((e) => e.relativePath === selectedPath) ?? null,
        [entries, selectedPath]
    );

    const visibleEntries = useMemo<DocEntry[]>(() => {
        const out: DocEntry[] = [];
        const walk = (nodes: TreeNode[]) => {
            for (const node of nodes) {
                out.push(node.entry);
                if (node.entry.kind === 'folder' && expandedFolders.has(node.entry.relativePath)) {
                    walk(node.children);
                }
            }
        };
        walk(tree);
        return out;
    }, [tree, expandedFolders]);

    const focusedEntry = useMemo(
        () => visibleEntries.find((e) => e.relativePath === focusedPath) ?? null,
        [visibleEntries, focusedPath]
    );

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (prompt || contextMenu || sortMenuOpen || renamingPath) return;

            if (
                e.ctrlKey &&
                e.shiftKey &&
                !e.altKey &&
                !e.metaKey &&
                e.key.toLowerCase() === 'e'
            ) {
                e.preventDefault();
                setContextMenu(null);
                setSortMenuOpen(false);
                treeContainerRef.current?.focus();
                if (!focusedPath && visibleEntries.length > 0) {
                    setFocusedPath(selectedPath ?? visibleEntries[0].relativePath);
                }
                return;
            }

            const active = document.activeElement;
            const isTyping =
                active instanceof HTMLInputElement ||
                active instanceof HTMLTextAreaElement ||
                (active instanceof HTMLElement && active.isContentEditable);

            if (isTyping) return;

            if (e.key === 'F2') {
                const target = focusedEntry ?? selectedEntry;
                if (!target) return;
                e.preventDefault();
                startInlineRename(target);
                return;
            }

            if (visibleEntries.length === 0) return;

            const currentIdx = focusedPath
                ? visibleEntries.findIndex((entry) => entry.relativePath === focusedPath)
                : -1;

            if (e.key === 'ArrowDown') {
                e.preventDefault();
                const nextIdx = currentIdx < 0 ? 0 : Math.min(visibleEntries.length - 1, currentIdx + 1);
                const nextPath = visibleEntries[nextIdx].relativePath;
                setFocusedPath(nextPath);
                treeContainerRef.current
                    ?.querySelector<HTMLElement>(`[data-tree-path="${CSS.escape(nextPath)}"]`)
                    ?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                const prevIdx = currentIdx < 0 ? visibleEntries.length - 1 : Math.max(0, currentIdx - 1);
                const prevPath = visibleEntries[prevIdx].relativePath;
                setFocusedPath(prevPath);
                treeContainerRef.current
                    ?.querySelector<HTMLElement>(`[data-tree-path="${CSS.escape(prevPath)}"]`)
                    ?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'ArrowRight' && focusedEntry?.kind === 'folder') {
                e.preventDefault();
                if (!expandedFolders.has(focusedEntry.relativePath)) {
                    toggleFolder(focusedEntry.relativePath);
                } else if (currentIdx + 1 < visibleEntries.length) {
                    const child = visibleEntries[currentIdx + 1];
                    if (child.parentPath === focusedEntry.relativePath) {
                        setFocusedPath(child.relativePath);
                    }
                }
            } else if (e.key === 'ArrowLeft' && focusedEntry) {
                e.preventDefault();
                if (focusedEntry.kind === 'folder' && expandedFolders.has(focusedEntry.relativePath)) {
                    toggleFolder(focusedEntry.relativePath);
                } else if (focusedEntry.parentPath) {
                    setFocusedPath(focusedEntry.parentPath);
                }
            } else if (e.key === 'Enter' && focusedEntry) {
                e.preventDefault();
                setSelectedPath(focusedEntry.relativePath);
                if (focusedEntry.kind === 'folder') {
                    toggleFolder(focusedEntry.relativePath);
                } else if (focusedEntry.relativePath === activeDocPath) {
                    setReopenToken((n) => n + 1);
                } else {
                    setActiveDocPath(focusedEntry.relativePath);
                }
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [
        visibleEntries,
        focusedPath,
        focusedEntry,
        selectedEntry,
        expandedFolders,
        prompt,
        contextMenu,
        sortMenuOpen,
        renamingPath,
        startInlineRename,
    ]);

    const getActiveFolderForCreation = (): string => {
        if (!selectedEntry) return '';
        return selectedEntry.kind === 'folder' ? selectedEntry.relativePath : selectedEntry.parentPath;
    };

    const toggleFolder = (folderPath: string) => {
        setExpandedFolders((prev) => {
            const next = new Set(prev);
            if (next.has(folderPath)) next.delete(folderPath);
            else next.add(folderPath);
            return next;
        });
    };

    const revealCurrent = () => {
        if (!selectedPath) return;
        const parts = selectedPath.split('/');
        parts.pop();
        setExpandedFolders((prev) => {
            const next = new Set(prev);
            let acc = '';
            for (const part of parts) {
                acc = acc ? `${acc}/${part}` : part;
                next.add(acc);
            }
            return next;
        });
    };

    const collapseAll = () => {
        setExpandedFolders(new Set());
    };

    const handlePromptSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!prompt) return;
        const trimmed = prompt.value.trim();
        if (!trimmed) return;

        try {
            if (prompt.mode === 'create-file') {
                const created = await window.db.createDocFile(prompt.parentPath, trimmed);
                if (prompt.parentPath) {
                    setExpandedFolders((prev) => new Set(prev).add(prompt.parentPath));
                }
                setSelectedPath(created);
            } else if (prompt.mode === 'create-folder') {
                const created = await window.db.createDocFolder(prompt.parentPath, trimmed);
                if (prompt.parentPath) {
                    setExpandedFolders((prev) => new Set(prev).add(prompt.parentPath));
                }
                setExpandedFolders((prev) => new Set(prev).add(created));
            } else if (prompt.mode === 'create-database') {
                const created = await window.db.createDocDatabase(prompt.parentPath, trimmed);
                if (prompt.parentPath) {
                    setExpandedFolders((prev) => new Set(prev).add(prompt.parentPath));
                }
                setSelectedPath(created);
            }
            setPrompt(null);
            await refreshEntries();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Operation failed');
        }
    };

    const handleDelete = async (entry: DocEntry) => {
        const confirmed = window.confirm(`Delete "${entry.name}"?`);
        if (!confirmed) return;
        try {
            await window.db.deleteDocEntry(entry.relativePath);
            if (selectedPath === entry.relativePath || selectedPath?.startsWith(`${entry.relativePath}/`)) {
                setSelectedPath(null);
                setFocusedPath(null);
            }
            if (clipboardPath === entry.relativePath) {
                setClipboardPath(null);
            }
            if (
                activeDocPath === entry.relativePath ||
                activeDocPath?.startsWith(`${entry.relativePath}/`)
            ) {
                setActiveDocPath(null);
            }
            await refreshEntries();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to delete');
        }
    };

    const handlePasteInto = async (destFolderPath: string) => {
        if (!clipboardPath) return;
        try {
            const copied = await window.db.copyDocEntry(clipboardPath, destFolderPath);
            if (destFolderPath) {
                setExpandedFolders((prev) => new Set(prev).add(destFolderPath));
            }
            setSelectedPath(copied);
            await refreshEntries();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to paste');
        }
    };

    const handleDropIntoFolder = async (destFolderPath: string) => {
        setDragOverFolder(null);
        if (!draggedPath) return;
        const source = draggedPath;
        setDraggedPath(null);

        const currentParent = source.includes('/') ? source.slice(0, source.lastIndexOf('/')) : '';
        if (currentParent === destFolderPath || source === destFolderPath) return;

        try {
            const moved = await window.db.moveDocEntry(source, destFolderPath);
            if (destFolderPath) {
                setExpandedFolders((prev) => new Set(prev).add(destFolderPath));
            }
            if (selectedPath === source) {
                setSelectedPath(moved);
            }
            await refreshEntries();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to move item');
        }
    };

    const renderNode = (node: TreeNode, depth: number) => {
        const { entry, children } = node;
        const isFolder = entry.kind === 'folder';
        const isDatabase = entry.kind === 'database';
        const isOpen = isFolder && expandedFolders.has(entry.relativePath);
        const isSelected = selectedPath === entry.relativePath;
        const isFocused = focusedPath === entry.relativePath;
        const isDropTarget = isFolder && dragOverFolder === entry.relativePath;
        const isImage = !isFolder && IMAGE_EXTS.has(entry.extension);

        return (
            <div key={entry.relativePath}>
                <div
                    data-tree-path={entry.relativePath}
                    draggable
                    onDragStart={(e) => {
                        e.stopPropagation();
                        setDraggedPath(entry.relativePath);
                        e.dataTransfer.setData('text/plain', entry.relativePath);
                    }}
                    onDragEnd={() => {
                        setDraggedPath(null);
                        setDragOverFolder(null);
                    }}
                    onDragOver={(e) => {
                        if (!isFolder) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setDragOverFolder(entry.relativePath);
                    }}
                    onDragLeave={(e) => {
                        if (!isFolder) return;
                        e.stopPropagation();
                        if (dragOverFolder === entry.relativePath) setDragOverFolder(null);
                    }}
                    onDrop={(e) => {
                        if (!isFolder) return;
                        e.preventDefault();
                        e.stopPropagation();
                        handleDropIntoFolder(entry.relativePath);
                    }}
                    onMouseEnter={() => setFocusedPath(entry.relativePath)}
                    onClick={(e) => {
                        e.stopPropagation();
                        setFocusedPath(entry.relativePath);
                        setSelectedPath(entry.relativePath);
                        if (isFolder) {
                            toggleFolder(entry.relativePath);
                        } else {
                            setActiveDocPath(entry.relativePath);
                        }
                    }}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setFocusedPath(entry.relativePath);
                        setSelectedPath(entry.relativePath);
                        setContextMenu({ x: e.clientX, y: e.clientY, entry });
                    }}
                    style={{ paddingLeft: `${8 + depth * 14}px` }}
                    className={`group flex cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2 text-[13px] transition-colors ${isDropTarget
                        ? 'bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-400'
                        : isSelected
                            ? 'bg-white/10 text-white'
                            : isFocused
                                ? 'bg-white/[0.07] text-white'
                                : 'text-neutral-300 hover:bg-white/[0.06] hover:text-white'
                        }`}
                >
                    {isFolder ? (
                        <>
                            {isOpen ? (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
                            ) : (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
                            )}
                            <Folder className="h-3.5 w-3.5 shrink-0 text-sky-300/80" />
                        </>
                    ) : isDatabase ? (
                        <Table2 className="ml-4 h-3.5 w-3.5 shrink-0 text-amber-300/80" />
                    ) : isImage ? (
                        <ImageIcon className="ml-4 h-3.5 w-3.5 shrink-0 text-emerald-300/80" />
                    ) : (
                        <FileText className="ml-4 h-3.5 w-3.5 shrink-0 text-neutral-400" />
                    )}

                    {renamingPath === entry.relativePath ? (
                        <input
                            ref={renameInputRef}
                            value={renameValue}
                            onClick={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onBlur={() => commitInlineRename(entry)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    commitInlineRename(entry);
                                } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    renameCancelledRef.current = true;
                                    setRenamingPath(null);
                                }
                            }}
                            className="min-w-0 flex-1 rounded border border-sky-400 bg-[#111] px-1.5 py-0.5 text-[13px] text-white outline-none"
                        />
                    ) : (
                        <span className="truncate">{entry.name}</span>
                    )}
                </div>

                {isFolder && isOpen && children.length > 0 && (
                    <div>{children.map((child) => renderNode(child, depth + 1))}</div>
                )}
            </div>
        );
    };

    const sortRect = sortBtnRef.current?.getBoundingClientRect();

    return (
        <div className="flex h-full min-h-0 w-full overflow-hidden bg-[#191919]">
            {/* Obsidian-style file explorer sidebar */}
            <div
                style={{ width: sidebarWidth }}
                className="flex shrink-0 flex-col bg-[#151515]"
            >
                <div className="flex items-center justify-between border-b border-white/10 px-2 py-2">
                    <div className="flex items-center gap-0.5">
                        <button
                            type="button"
                            onClick={() =>
                                setPrompt({
                                    mode: 'create-file',
                                    parentPath: getActiveFolderForCreation(),
                                    value: '',
                                })
                            }
                            title="New note"
                            className="rounded p-1.5 text-neutral-400 hover:bg-white/10 hover:text-white"
                        >
                            <FilePlus2 className="h-4 w-4" />
                        </button>

                        <button
                            type="button"
                            onClick={() =>
                                setPrompt({
                                    mode: 'create-folder',
                                    parentPath: getActiveFolderForCreation(),
                                    value: '',
                                })
                            }
                            title="New folder"
                            className="rounded p-1.5 text-neutral-400 hover:bg-white/10 hover:text-white"
                        >
                            <FolderPlus className="h-4 w-4" />
                        </button>

                        <button
                            ref={sortBtnRef}
                            type="button"
                            onClick={() => setSortMenuOpen((v) => !v)}
                            title="Change sort order"
                            className={`rounded p-1.5 hover:bg-white/10 hover:text-white ${sortMenuOpen ? 'bg-white/10 text-white' : 'text-neutral-400'
                                }`}
                        >
                            <ArrowUpDown className="h-4 w-4" />
                        </button>

                        <button
                            type="button"
                            onClick={revealCurrent}
                            disabled={!selectedPath}
                            title="Reveal current file in tree"
                            className="rounded p-1.5 text-neutral-400 hover:bg-white/10 hover:text-white disabled:opacity-35"
                        >
                            <LocateFixed className="h-4 w-4" />
                        </button>

                        <button
                            type="button"
                            onClick={collapseAll}
                            title="Collapse all folders"
                            className="rounded p-1.5 text-neutral-400 hover:bg-white/10 hover:text-white"
                        >
                            <ChevronsDownUp className="h-4 w-4" />
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={() => window.db.revealDocInExplorer('')}
                        title="Open docs folder in explorer"
                        className="rounded p-1.5 text-neutral-400 hover:bg-white/10 hover:text-white"
                    >
                        <FolderUp className="h-4 w-4" />
                    </button>
                </div>

                {error && (
                    <div className="border-b border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
                        {error}
                    </div>
                )}

                <div
                    ref={treeContainerRef}
                    tabIndex={0}
                    onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverFolder('');
                    }}
                    onDrop={(e) => {
                        e.preventDefault();
                        handleDropIntoFolder('');
                    }}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        setContextMenu({ x: e.clientX, y: e.clientY, entry: null });
                    }}
                    className={`flex-1 space-y-0.5 overflow-y-auto p-1.5 outline-none ${dragOverFolder === '' && draggedPath ? 'ring-1 ring-inset ring-sky-400/50' : ''
                        }`}
                >
                    {tree.length === 0 ? (
                        <div className="px-2 py-6 text-center text-xs text-neutral-500">
                            No files yet. Use the toolbar or right-click to create one.
                        </div>
                    ) : (
                        tree.map((node) => renderNode(node, 0))
                    )}
                </div>

                <div className="flex items-center justify-between border-t border-white/10 bg-[#141414] px-3 py-2">
                    <span className="truncate text-xs font-medium text-neutral-300" title={project.name}>
                        {project.name}
                    </span>
                    <button
                        type="button"
                        onClick={onOpenSettings}
                        title="Project settings"
                        aria-label="Project settings"
                        className="rounded p-1.5 text-neutral-400 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <Settings className="h-4 w-4" />
                    </button>
                </div>
            </div>

            {/* Draggable horizontal split */}
            <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize file explorer"
                onMouseDown={(e) => {
                    e.preventDefault();
                    resizingRef.current = true;
                    document.body.style.cursor = 'col-resize';
                    document.body.style.userSelect = 'none';
                }}
                className="group relative w-1 shrink-0 cursor-col-resize bg-white/10 transition-colors hover:bg-sky-400/70 active:bg-sky-400"
            >
                <div className="absolute inset-y-0 -left-1 -right-1" />
            </div>

            {/* Main editor / viewer */}
            {activeDocEntry && activeDocEntry.kind === 'database' ? (
                <DatabasePane entry={activeDocEntry} />
            ) : activeDocEntry && activeDocEntry.kind === 'file' ? (
                <MarkdownEditorPane
                    entry={activeDocEntry}
                    allEntries={entries}
                    reopenToken={reopenToken}
                    savedCaretRef={caretByPathRef}
                    onOpenEntry={(rel) => {
                        setSelectedPath(rel);
                        setActiveDocPath(rel);
                    }}
                    onEntriesChanged={refreshEntries}
                />
            ) : (
                <div className="flex min-w-0 flex-1 flex-col items-center justify-center p-8 text-center">
                    <div className="max-w-md space-y-1.5">
                        <div className="text-sm font-medium text-neutral-200">Documents</div>
                        <p className="text-xs text-neutral-500">
                            Select a note or file from the tree. Storage:{' '}
                            <span className="font-mono text-neutral-400">{project.rootPath}</span>
                        </p>
                    </div>
                </div>
            )}

            {/* Sort popover */}
            {sortMenuOpen &&
                sortRect &&
                createPortal(
                    <div
                        ref={sortMenuRef}
                        style={{
                            left: Math.max(8, Math.min(sortRect.left, window.innerWidth - 232)),
                            top: sortRect.bottom + 4,
                        }}
                        className="fixed z-[160] w-56 rounded-lg border border-white/15 bg-[#25282e] p-1 shadow-2xl"
                    >
                        {SORT_LABELS.map((item) => (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                    setSortMode(item.id);
                                    setSortMenuOpen(false);
                                }}
                                className={`flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-xs ${sortMode === item.id
                                    ? 'bg-sky-500/20 text-sky-300'
                                    : 'text-neutral-200 hover:bg-white/10'
                                    }`}
                            >
                                {item.label}
                            </button>
                        ))}
                    </div>,
                    document.body
                )}

            {/* Right-click context menu */}
            {contextMenu &&
                createPortal(
                    <div
                        ref={contextMenuRef}
                        style={{
                            left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 208)),
                            top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 280)),
                        }}
                        className="fixed z-[170] w-52 rounded-lg border border-white/15 bg-[#25282e] p-1 text-xs shadow-2xl"
                    >
                        {(!contextMenu.entry || contextMenu.entry.kind === 'folder') && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const parentPath = contextMenu.entry?.relativePath ?? '';
                                        setContextMenu(null);
                                        setPrompt({ mode: 'create-file', parentPath, value: '' });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-neutral-200 hover:bg-white/10"
                                >
                                    <FilePlus2 className="h-3.5 w-3.5" />
                                    Create new document
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const parentPath = contextMenu.entry?.relativePath ?? '';
                                        setContextMenu(null);
                                        setPrompt({ mode: 'create-folder', parentPath, value: '' });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-neutral-200 hover:bg-white/10"
                                >
                                    <FolderPlus className="h-3.5 w-3.5" />
                                    Create new folder
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const parentPath = contextMenu.entry?.relativePath ?? '';
                                        setContextMenu(null);
                                        setPrompt({ mode: 'create-database', parentPath, value: '' });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-neutral-200 hover:bg-white/10"
                                >
                                    <Table2 className="h-3.5 w-3.5 text-amber-300/80" />
                                    Create new database
                                </button>
                            </>
                        )}

                        {contextMenu.entry && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => startInlineRename(contextMenu.entry!)}
                                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-neutral-200 hover:bg-white/10"
                                >
                                    <Pencil className="h-3.5 w-3.5" />
                                    Rename
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setClipboardPath(contextMenu.entry!.relativePath);
                                        setContextMenu(null);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-neutral-200 hover:bg-white/10"
                                >
                                    <Copy className="h-3.5 w-3.5" />
                                    Copy
                                </button>
                            </>
                        )}

                        {(!contextMenu.entry || contextMenu.entry.kind === 'folder') && (
                            <button
                                type="button"
                                disabled={!clipboardPath}
                                onClick={async () => {
                                    const dest = contextMenu.entry?.relativePath ?? '';
                                    setContextMenu(null);
                                    await handlePasteInto(dest);
                                }}
                                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-neutral-200 hover:bg-white/10 disabled:opacity-35"
                            >
                                <ClipboardPaste className="h-3.5 w-3.5" />
                                Paste into
                            </button>
                        )}

                        <button
                            type="button"
                            onClick={async () => {
                                const rel = contextMenu.entry?.relativePath ?? '';
                                setContextMenu(null);
                                await window.db.revealDocInExplorer(rel);
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-neutral-200 hover:bg-white/10"
                        >
                            <FolderUp className="h-3.5 w-3.5" />
                            Open in explorer
                        </button>

                        {contextMenu.entry && (
                            <button
                                type="button"
                                onClick={async () => {
                                    const target = contextMenu.entry!;
                                    setContextMenu(null);
                                    await handleDelete(target);
                                }}
                                className="mt-1 flex w-full items-center gap-2 rounded-md border-t border-white/10 px-2.5 pt-2 py-1.5 text-rose-400 hover:bg-rose-500/10"
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                            </button>
                        )}
                    </div>,
                    document.body
                )}

            {/* Create / Rename modal */}
            {prompt &&
                createPortal(
                    <div
                        onMouseDown={() => setPrompt(null)}
                        className="fixed inset-0 z-[220] flex items-center justify-center bg-black/65 p-4"
                    >
                        <form
                            onSubmit={handlePromptSubmit}
                            onMouseDown={(e) => e.stopPropagation()}
                            className="w-full max-w-sm space-y-3 rounded-xl border border-white/15 bg-[#25282e] p-4 shadow-2xl"
                        >
                            <div className="flex items-center justify-between">
                                <div className="text-sm font-medium text-white">
                                    {prompt.mode === 'create-file'
                                        ? 'New document'
                                        : prompt.mode === 'create-folder'
                                            ? 'New folder'
                                            : prompt.mode === 'create-database'
                                                ? 'New database'
                                                : 'Rename'}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setPrompt(null)}
                                    className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>

                            <input
                                autoFocus
                                value={prompt.value}
                                onChange={(e) => setPrompt({ ...prompt, value: e.target.value })}
                                placeholder={
                                    prompt.mode === 'create-file'
                                        ? 'notes.md'
                                        : prompt.mode === 'create-folder'
                                            ? 'Folder'
                                            : prompt.mode === 'create-database'
                                                ? 'Roadmap'
                                                : 'New name'
                                }
                                className="w-full rounded-lg border border-white/15 bg-[#151515] px-3 py-1.5 text-sm text-white outline-none focus:border-sky-400"
                            />

                            <div className="flex justify-end gap-2">
                                <button
                                    type="button"
                                    onClick={() => setPrompt(null)}
                                    className="rounded-lg border border-white/15 px-3 py-1 text-xs text-neutral-300 hover:bg-white/10"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="rounded-lg bg-sky-600 px-3.5 py-1 text-xs font-medium text-white hover:bg-sky-500"
                                >
                                    Confirm
                                </button>
                            </div>
                        </form>
                    </div>,
                    document.body
                )}
        </div>
    );
};
