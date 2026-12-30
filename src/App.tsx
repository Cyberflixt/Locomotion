import React, { useCallback, useEffect, useState } from 'react';
import type { DatabaseSnapshot } from './types';
import { SidebarNav, type AppTab } from './components/SidebarNav';
import { ProjectSettingsView } from './components/ProjectSettingsView';
import { TableView } from './components/TableView';
import { DocumentsView } from './components/DocumentsView';

export function App() {
    const [snapshot, setSnapshot] = useState<DatabaseSnapshot | null>(null);
    const [activeTab, setActiveTab] = useState<AppTab>('database');
    const [error, setError] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        try {
            const next = await window.db.getSnapshot();
            setSnapshot(next);
            setError(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load project');
        }
    }, []);

    useEffect(() => {
        refresh();
    }, [refresh]);

    return (
        <div className="flex h-screen w-screen overflow-hidden bg-[#191919] text-neutral-100">
            <SidebarNav activeTab={activeTab} onSelectTab={setActiveTab} />

            <main
                className={`min-w-0 flex-1 ${activeTab === 'docs'
                    ? 'overflow-hidden'
                    : 'overflow-y-auto px-6 py-5'
                    }`}
            >
                {error && (
                    <div className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                        {error}
                    </div>
                )}

                {!snapshot ? (
                    <div className="text-sm text-neutral-400">Loading project…</div>
                ) : activeTab === 'settings' ? (
                    <ProjectSettingsView
                        project={snapshot.project}
                        projects={snapshot.projects}
                        onSnapshotUpdated={(next) => setSnapshot(next)}
                    />
                ) : activeTab === 'docs' ? (
                    <DocumentsView project={snapshot.project} />
                ) : (
                    <div className="space-y-4">
                        <div className="flex items-baseline justify-between">
                            <div>
                                <h1 className="text-xl font-semibold text-white">{snapshot.project.name}</h1>
                                <p className="text-xs text-neutral-400">
                                    SQLite-backed nested rows, draggable columns, and custom enum options
                                </p>
                            </div>
                        </div>
                        <TableView
                            columns={snapshot.columns}
                            enumOptions={snapshot.enumOptions}
                            rows={snapshot.rows}
                            onRefresh={refresh}
                        />
                    </div>
                )}
            </main>
        </div>
    );
}

export default App;
