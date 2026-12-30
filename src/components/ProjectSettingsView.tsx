import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FolderOpen, FolderPlus, MoveRight, Trash2, X } from 'lucide-react';
import type { DatabaseSnapshot, ProjectInfo } from '../types';

interface ProjectSettingsViewProps {
    project: ProjectInfo;
    projects: ProjectInfo[];
    onSnapshotUpdated: (next: DatabaseSnapshot) => void;
}

export const ProjectSettingsView: React.FC<ProjectSettingsViewProps> = ({
    project,
    projects,
    onSnapshotUpdated,
}) => {
    const [projectName, setProjectName] = useState(project.name);
    const [createOpen, setCreateOpen] = useState(false);
    const [newName, setNewName] = useState('');
    const [newParentFolder, setNewParentFolder] = useState('');
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        setProjectName(project.name);
    }, [project.id, project.name]);

    useEffect(() => {
        if (!createOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setCreateOpen(false);
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [createOpen]);

    const commitRename = async () => {
        const trimmed = projectName.trim();
        if (!trimmed || trimmed === project.name) return;
        setBusy(true);
        try {
            const next = await window.db.renameProject(trimmed);
            onSnapshotUpdated(next);
            setStatusMessage('Project name updated.');
        } finally {
            setBusy(false);
        }
    };

    const handleOpenExisting = async () => {
        const folder = await window.db.pickFolder('Open existing project folder');
        if (!folder) return;
        setBusy(true);
        try {
            const next = await window.db.openProject(folder);
            onSnapshotUpdated(next);
            setStatusMessage(`Opened ${next.project.name}.`);
        } finally {
            setBusy(false);
        }
    };

    const handlePickNewParent = async () => {
        const folder = await window.db.pickFolder('Choose parent folder for new project');
        if (folder) setNewParentFolder(folder);
    };

    const handleCreateProject = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newName.trim() || !newParentFolder.trim()) return;
        setBusy(true);
        try {
            const next = await window.db.createProject({
                name: newName.trim(),
                parentFolder: newParentFolder.trim(),
            });
            onSnapshotUpdated(next);
            setNewName('');
            setCreateOpen(false);
            setStatusMessage(`Created project "${next.project.name}".`);
        } finally {
            setBusy(false);
        }
    };

    const handleMoveProject = async () => {
        const destParent = await window.db.pickFolder('Choose destination parent folder');
        if (!destParent) return;
        setBusy(true);
        try {
            const next = await window.db.moveProject(destParent);
            onSnapshotUpdated(next);
            setStatusMessage(`Moved project to ${next.project.rootPath}.`);
        } finally {
            setBusy(false);
        }
    };

    const handleDeleteProject = async () => {
        const confirmed = window.confirm(
            `Delete "${project.name}" and its entire folder (${project.rootPath}), including locomotion.sqlite and all documents?`
        );
        if (!confirmed) return;
        setBusy(true);
        try {
            const next = await window.db.deleteCurrentProject();
            onSnapshotUpdated(next);
            setStatusMessage(`Deleted project. Active project: ${next.project.name}.`);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="mx-auto max-w-2xl space-y-6 py-2">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="text-xl font-semibold text-white">Project Settings</h1>
                    <p className="mt-1 text-xs text-neutral-400">
                        Each project owns a root folder containing{' '}
                        <code className="text-neutral-200">locomotion.sqlite</code> and{' '}
                        <code className="text-neutral-200">docs/</code>.
                    </p>
                </div>

                <button
                    type="button"
                    disabled={busy}
                    onClick={() => setCreateOpen(true)}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                >
                    <FolderPlus className="h-3.5 w-3.5" />
                    New project
                </button>
            </div>

            {statusMessage && (
                <div className="rounded-lg border border-sky-400/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                    {statusMessage}
                </div>
            )}

            <section className="space-y-3 rounded-xl border border-white/10 bg-[#1f1f1f] p-4">
                <div className="text-xs font-medium uppercase tracking-wider text-neutral-400">
                    Current Project
                </div>

                <div>
                    <label className="mb-1 block text-xs text-neutral-300">Project name</label>
                    <div className="flex gap-2">
                        <input
                            value={projectName}
                            onChange={(e) => setProjectName(e.target.value)}
                            onBlur={commitRename}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename();
                            }}
                            className="flex-1 rounded-lg border border-white/15 bg-[#151515] px-3 py-1.5 text-sm text-white outline-none focus:border-sky-400"
                        />
                    </div>
                </div>

                <div className="space-y-1 text-xs text-neutral-400">
                    <div>
                        Root folder: <span className="font-mono text-neutral-200">{project.rootPath}</span>
                    </div>
                    <div>
                        Database: <span className="font-mono text-neutral-200">{project.dbPath}</span>
                    </div>
                    <div>
                        Documents: <span className="font-mono text-neutral-200">{project.docsPath}</span>
                    </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-2">
                    <button
                        type="button"
                        disabled={busy}
                        onClick={handleOpenExisting}
                        className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#25282e] px-3 py-1.5 text-xs font-medium text-neutral-100 hover:bg-white/10 disabled:opacity-50"
                    >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Open existing project
                    </button>

                    <button
                        type="button"
                        disabled={busy}
                        onClick={handleMoveProject}
                        className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#25282e] px-3 py-1.5 text-xs font-medium text-neutral-100 hover:bg-white/10 disabled:opacity-50"
                    >
                        <MoveRight className="h-3.5 w-3.5" />
                        Move project folder
                    </button>

                    <button
                        type="button"
                        disabled={busy}
                        onClick={handleDeleteProject}
                        className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete project
                    </button>
                </div>
            </section>

            {projects.length > 1 && (
                <section className="space-y-2 rounded-xl border border-white/10 bg-[#1f1f1f] p-4">
                    <div className="text-xs font-medium uppercase tracking-wider text-neutral-400">
                        Recent Projects
                    </div>
                    <div className="divide-y divide-white/10">
                        {projects.map((p) => (
                            <div key={p.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                                <div className="min-w-0">
                                    <div className="font-medium text-neutral-100">{p.name}</div>
                                    <div className="truncate font-mono text-[11px] text-neutral-400">{p.rootPath}</div>
                                </div>
                                {p.id === project.id ? (
                                    <span className="rounded bg-sky-500/20 px-2 py-0.5 text-[11px] text-sky-300">
                                        Active
                                    </span>
                                ) : (
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={async () => {
                                            setBusy(true);
                                            try {
                                                const next = await window.db.openProject(p.rootPath);
                                                onSnapshotUpdated(next);
                                            } finally {
                                                setBusy(false);
                                            }
                                        }}
                                        className="rounded border border-white/15 bg-[#25282e] px-2.5 py-1 text-neutral-200 hover:bg-white/10"
                                    >
                                        Switch
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                </section>
            )}

            {createOpen &&
                createPortal(
                    <div
                        onMouseDown={() => setCreateOpen(false)}
                        className="fixed inset-0 z-[200] flex items-center justify-center bg-black/65 p-4 backdrop-blur-[1px]"
                    >
                        <form
                            onSubmit={handleCreateProject}
                            onMouseDown={(e) => e.stopPropagation()}
                            className="w-full max-w-md space-y-4 rounded-xl border border-white/15 bg-[#25282e] p-5 shadow-2xl"
                        >
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                                    <FolderPlus className="h-4 w-4 text-sky-400" />
                                    Create New Project
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setCreateOpen(false)}
                                    className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white"
                                    aria-label="Close modal"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>

                            <div className="space-y-3">
                                <div>
                                    <label className="mb-1 block text-xs text-neutral-300">Project name</label>
                                    <input
                                        autoFocus
                                        value={newName}
                                        onChange={(e) => setNewName(e.target.value)}
                                        placeholder="My Game GDD"
                                        className="w-full rounded-lg border border-white/15 bg-[#151515] px-3 py-1.5 text-sm text-white outline-none focus:border-sky-400"
                                    />
                                </div>

                                <div>
                                    <label className="mb-1 block text-xs text-neutral-300">Root parent folder</label>
                                    <div className="flex gap-1.5">
                                        <input
                                            value={newParentFolder}
                                            onChange={(e) => setNewParentFolder(e.target.value)}
                                            placeholder="/home/cyber/projects"
                                            className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#151515] px-3 py-1.5 text-xs text-white outline-none focus:border-sky-400"
                                        />
                                        <button
                                            type="button"
                                            onClick={handlePickNewParent}
                                            className="shrink-0 rounded-lg border border-white/15 bg-[#1f1f1f] px-3 py-1.5 text-xs text-neutral-200 hover:bg-white/10"
                                        >
                                            Browse
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <div className="flex justify-end gap-2 pt-1">
                                <button
                                    type="button"
                                    onClick={() => setCreateOpen(false)}
                                    className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-neutral-300 hover:bg-white/10"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={busy || !newName.trim() || !newParentFolder.trim()}
                                    className="rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                                >
                                    Create & switch
                                </button>
                            </div>
                        </form>
                    </div>,
                    document.body
                )}
        </div>
    );
};
