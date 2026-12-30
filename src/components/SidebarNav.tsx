import React from 'react';
import { FileText, Settings, Table2 } from 'lucide-react';

export type AppTab = 'settings' | 'docs' | 'database';

interface SidebarNavProps {
    activeTab: AppTab;
    onSelectTab: (tab: AppTab) => void;
}

const ITEMS: Array<{ id: AppTab; label: string; icon: React.ReactNode }> = [
    { id: 'settings', label: 'Project settings', icon: <Settings className="h-4 w-4" /> },
    { id: 'docs', label: 'Documents', icon: <FileText className="h-4 w-4" /> },
    { id: 'database', label: 'Database', icon: <Table2 className="h-4 w-4" /> },
];

export const SidebarNav: React.FC<SidebarNavProps> = ({ activeTab, onSelectTab }) => {
    return (
        <aside className="flex w-12 shrink-0 flex-col items-center gap-1.5 border-r border-white/10 bg-[#141414] py-3">
            {ITEMS.map((item) => {
                const active = activeTab === item.id;
                return (
                    <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectTab(item.id)}
                        title={item.label}
                        aria-label={item.label}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${active
                                ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/50'
                                : 'text-neutral-400 hover:bg-white/10 hover:text-neutral-100'
                            }`}
                    >
                        {item.icon}
                    </button>
                );
            })}
        </aside>
    );
};
