import { useCallback, useEffect, useState } from 'react';
import { TableView } from './components/TableView';
import type { DatabaseSnapshot } from './types';

export function App() {
    const [data, setData] = useState<DatabaseSnapshot>({
        columns: [],
        enumOptions: [],
        rows: [],
    });

    const refresh = useCallback(async () => {
        const snapshot = await window.db.getSnapshot();
        setData(snapshot);
    }, []);

    useEffect(() => {
        refresh();
    }, [refresh]);

    return (
        <div className="min-h-screen bg-[#161616] p-6 text-neutral-100">
            <div className="mx-auto max-w-6xl">
                <div className="mb-4 flex items-center justify-between">
                    <div>
                        <h1 className="text-xl font-semibold tracking-tight">Local Database</h1>
                        <p className="text-xs text-neutral-400">
                            SQLite-backed nested rows, draggable columns, and custom enum options
                        </p>
                    </div>
                </div>
                <TableView
                    columns={data.columns}
                    enumOptions={data.enumOptions}
                    rows={data.rows}
                    onRefresh={refresh}
                />
            </div>
        </div>
    );
}

export default App;
