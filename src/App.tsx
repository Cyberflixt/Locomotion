import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { DatabaseSnapshot } from './types';
import { ProjectSettingsView } from './components/ProjectSettingsView';
import { DocumentsView } from './components/DocumentsView';

export function App() {
    const [snapshot, setSnapshot] = useState<DatabaseSnapshot | null>(null);
    const [activeTab, setActiveTab] = useState<'docs' | 'settings'>('docs');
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
                    <div className="space-y-4">
                        <button
                            type="button"
                            onClick={() => setActiveTab('docs')}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#151515] px-3 py-1.5 text-xs text-neutral-300 hover:bg-white/10 hover:text-white"
                        >
                            <ArrowLeft className="h-3.5 w-3.5" />
                            Back to documents
                        </button>
                        <ProjectSettingsView
                            project={snapshot.project}
                            projects={snapshot.projects}
                            onSnapshotUpdated={(next) => setSnapshot(next)}
                        />
                    </div>
                ) : (
                    <DocumentsView
                        project={snapshot.project}
                        onOpenSettings={() => setActiveTab('settings')}
                    />
                )}
            </main>
        </div>
    );
}

export default App;