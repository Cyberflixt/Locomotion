import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Highlight, themes } from 'prism-react-renderer';
import {
    Bold,
    ClipboardPaste,
    Copy,
    Heading1,
    Heading2,
    Heading3,
    Highlighter,
    ImagePlus,
    Italic,
    Link2,
    MoveVertical,
    Palette,
    Trash2,
    Underline,
} from 'lucide-react';
import type { DocEntry } from '../types';

interface MarkdownEditorPaneProps {
    entry: DocEntry;
    allEntries: DocEntry[];
    onOpenEntry: (relativePath: string) => void;
    onEntriesChanged: () => Promise<void>;
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif']);
const HIGHLIGHT_COLORS = ['#fef08a', '#bbf7d0', '#bae6fd', '#fbcfe8', '#fed7aa'];
const TEXT_COLORS = ['#f8fafc', '#f87171', '#fbbf24', '#34d399', '#60a5fa', '#c084fc'];

interface ParsedDoc {
    title: string;
    bannerSrc: string | null;
    bannerPosY: number;
    lines: string[];
}

const LANG_ALIASES: Record<string, string> = {
    c: 'c',
    'c#': 'csharp',
    cs: 'csharp',
    csharp: 'csharp',
    'c++': 'cpp',
    cpp: 'cpp',
    js: 'javascript',
    javascript: 'javascript',
    ts: 'typescript',
    typescript: 'typescript',
    tsx: 'tsx',
    jsx: 'jsx',
    py: 'python',
    python: 'python',
    rust: 'rust',
    rs: 'rust',
    go: 'go',
    java: 'java',
    json: 'json',
    html: 'markup',
    xml: 'markup',
    css: 'css',
    sql: 'sql',
    sh: 'bash',
    shell: 'bash',
    bash: 'bash',
    yaml: 'yaml',
    yml: 'yaml',
    md: 'markdown',
    markdown: 'markdown',
};

function normalizeFenceLang(raw: string): string {
    const cleaned = raw.trim().toLowerCase();
    if (!cleaned) return 'text';
    return LANG_ALIASES[cleaned] ?? cleaned;
}

const BANNER_RE = /^!\[banner\]\((.+)\)(?:\s*<!--\s*posY:(\d{1,3})\s*-->)?$/i;

function parseMarkdownDoc(raw: string, fallbackTitle: string): ParsedDoc {
    const all = raw.split(/\r?\n/);
    const firstLine = (all[0] ?? '').replace(/^#\s*/, '').trim() || fallbackTitle;
    const secondMatch = all[1] ? BANNER_RE.exec(all[1].trim()) : null;

    let rest: string[];
    let bannerSrc: string | null = null;
    let bannerPosY = 50;

    if (secondMatch) {
        bannerSrc = secondMatch[1].trim();
        bannerPosY = secondMatch[2] ? Math.max(0, Math.min(100, Number(secondMatch[2]))) : 50;
        rest = all.slice(2);
    } else {
        rest = all.slice(1);
    }

    // Drop leading blank separator line(s) after header
    while (rest.length > 0 && rest[0] === '') rest.shift();
    if (rest.length === 0) rest = [''];

    return { title: firstLine, bannerSrc, bannerPosY, lines: rest };
}

function serializeMarkdownDoc(doc: ParsedDoc): string {
    const header = doc.bannerSrc
        ? `${doc.title}\n![banner](${doc.bannerSrc})<!-- posY:${Math.round(doc.bannerPosY)} -->`
        : doc.title;
    const body = doc.lines.join('\n');
    return body ? `${header}\n\n${body}` : `${header}\n`;
}

function useResolvedMediaUrl(rawPath: string | null) {
    const [url, setUrl] = useState<string | null>(null);
    const [fallbackUsed, setFallbackUsed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        setFallbackUsed(false);

        if (!rawPath) {
            setUrl(null);
            return;
        }

        window.db
            .resolveDocMediaUrl(rawPath)
            .then((resolved) => {
                if (!cancelled) setUrl(resolved);
            })
            .catch(() => {
                if (!cancelled) setUrl(null);
            });

        return () => {
            cancelled = true;
        };
    }, [rawPath]);

    const onImageError = useCallback(async () => {
        if (!rawPath || fallbackUsed) return;
        setFallbackUsed(true);

        // Only docs-relative paths work with readDocBinaryBase64
        const isAbs = rawPath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(rawPath);
        if (isAbs || rawPath.startsWith('locomotion-media://')) return;

        try {
            const res = await window.db.readDocBinaryBase64(rawPath);
            setUrl(res.dataUrl);
        } catch {
            // Keep broken/empty state if unreadable
        }
    }, [rawPath, fallbackUsed]);

    return { url, onImageError };
}

function renderInlineMarkdown(
    text: string,
    onOpenLink: (target: string) => void
): React.ReactNode[] {
    //const tokenRegex = /(\[[^\]]+\]\([^)]+\)|\[\[[^\]]+\]\]|<mark\b[^>]*>[\s\S]*?<\/mark>|<span\b[^>]*>[\s\S]*?<\/span>|<u>[\s\S]*?<\/u>|\*\*\*\*[^*]+\*\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*)/g;
    const tokenRegex =
        /(\[[^\]]+\]\([^)]+\)|\[\[[^\]]+\]\]|<mark\b[^>]*>[\s\S]*?<\/mark>|<span\b[^>]*>[\s\S]*?<\/span>|<u>[\s\S]*?<\/u>|\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*)/g;
    const parts = text.split(tokenRegex).filter(Boolean);

    return parts.map((part, idx) => {
        const mdLink = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
        if (mdLink) {
            const label = mdLink[1].trim();
            const target = mdLink[2].trim();
            return (
                <button
                    key={idx}
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        onOpenLink(target);
                    }}
                    className="mx-0.5 inline rounded bg-sky-500/15 px-1 text-sky-300 underline decoration-sky-400/60 hover:bg-sky-500/25"
                >
                    {label}
                </button>
            );
        }

        const wiki = /^\[\[([^\]]+)\]\]$/.exec(part);
        if (wiki) {
            const target = wiki[1].trim();
            return (
                <button
                    key={idx}
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        onOpenLink(target);
                    }}
                    className="mx-0.5 inline rounded bg-sky-500/15 px-1 text-sky-300 underline decoration-sky-400/60 hover:bg-sky-500/25"
                >
                    {target}
                </button>
            );
        }

        const mark =
            /^<mark\b[^>]*style="background-color:\s*([^";]+)[^"]*"[^>]*>([\s\S]*?)<\/mark>$/i.exec(
                part
            );
        if (mark) {
            return (
                <mark
                    key={idx}
                    style={{ backgroundColor: mark[1] }}
                    className="rounded px-0.5 text-neutral-950"
                >
                    {mark[2]}
                </mark>
            );
        }

        const spanColor =
            /^<span\b[^>]*style="color:\s*([^";]+)[^"]*"[^>]*>([\s\S]*?)<\/span>$/i.exec(part);
        if (spanColor) {
            return (
                <span key={idx} style={{ color: spanColor[1] }}>
                    {spanColor[2]}
                </span>
            );
        }

        const underline = /^<u>([\s\S]*?)<\/u>$/i.exec(part);
        if (underline) {
            return (
                <span key={idx} className="underline">
                    {underline[1]}
                </span>
            );
        }

        if (part.startsWith('***') && part.endsWith('***') && part.length > 6) {
            return (
                <strong key={idx} className="font-bold text-white">
                    <em className="italic">{part.slice(3, -3)}</em>
                </strong>
            );
        }
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
            return (
                <strong key={idx} className="font-bold text-white">
                    {part.slice(2, -2)}
                </strong>
            );
        }
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
            return (
                <em key={idx} className="italic text-neutral-100">
                    {part.slice(1, -1)}
                </em>
            );
        }

        return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
}

const DiscordCodeBlock: React.FC<{
    lang: string;
    code: string;
    onEdit: () => void;
}> = ({ lang, code, onEdit }) => {
    const [copied, setCopied] = useState(false);
    const language = normalizeFenceLang(lang);

    const handleCopy = async (e: React.MouseEvent) => {
        e.stopPropagation();
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
        } catch {
            // Ignore clipboard errors in restricted contexts
        }
    };

    return (
        <div
            onClick={onEdit}
            title="Click to edit code block"
            className="group relative my-3 cursor-text overflow-hidden rounded-lg border border-white/10 bg-[#111215] shadow-sm"
        >
            <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#17181c] px-3 py-1 text-[11px] text-neutral-400">
                <span className="font-mono lowercase tracking-wide text-neutral-300">
                    {lang.trim() || 'code'}
                </span>
                <button
                    type="button"
                    onClick={handleCopy}
                    className="rounded px-1.5 py-0.5 text-[11px] text-neutral-300 opacity-80 transition hover:bg-white/10 hover:text-white group-hover:opacity-100"
                >
                    {copied ? 'Copied' : 'Copy'}
                </button>
            </div>

            <Highlight code={code} language={language} theme={themes.vsDark}>
                {({ className, style, tokens, getLineProps, getTokenProps }) => (
                    <pre
                        className={`${className} overflow-x-auto px-3.5 py-2.5 font-mono text-[13px] leading-relaxed`}
                        style={{ ...style, backgroundColor: 'transparent', margin: 0 }}
                    >
                        {tokens.map((line, i) => (
                            <div key={i} {...getLineProps({ line })}>
                                {line.length === 0 ? (
                                    <span>&nbsp;</span>
                                ) : (
                                    line.map((token, key) => (
                                        <span key={key} {...getTokenProps({ token })} />
                                    ))
                                )}
                            </div>
                        ))}
                    </pre>
                )}
            </Highlight>
        </div>
    );
};

export const MarkdownEditorPane: React.FC<MarkdownEditorPaneProps> = ({
    entry,
    allEntries,
    onOpenEntry,
    onEntriesChanged,
}) => {
    const isImageFile = entry.kind === 'file' && IMAGE_EXTS.has(entry.extension);

    const [doc, setDoc] = useState<ParsedDoc>({
        title: entry.name.replace(/\.md$/i, ''),
        bannerSrc: null,
        bannerPosY: 50,
        lines: [''],
    });
    const [activeLineIndex, setActiveLineIndex] = useState<number | null>(null);
    const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
    const [bannerUrl, setBannerUrl] = useState<string | null>(null);
    const [repositioningBanner, setRepositioningBanner] = useState(false);
    const [saving, setSaving] = useState(false);

    const [menu, setMenu] = useState<{
        x: number;
        y: number;
        kind: 'banner' | 'line';
        lineIndex: number;
        hasSelection: boolean;
        selStart: number;
        selEnd: number;
    } | null>(null);
    const [linkPickerTarget, setLinkPickerTarget] = useState<{
        lineIndex: number;
        selStart: number;
        selEnd: number;
    } | null>(null);
    const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);

    const menuRef = useRef<HTMLDivElement>(null);
    const activeInputRef = useRef<HTMLInputElement>(null);
    const bannerDragRef = useRef<{ startY: number; startPosY: number } | null>(null);
    const saveTimerRef = useRef<number | null>(null);
    const docRef = useRef(doc);
    docRef.current = doc;

    const docFiles = useMemo(
        () => allEntries.filter((e) => e.kind === 'file' && e.extension === '.md'),
        [allEntries]
    );

    // Clean up pending autosave timer on unmount or file switch
    useEffect(() => {
        return () => {
            if (saveTimerRef.current !== null) {
                window.clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
            }
        };
    }, [entry.relativePath]);

    // Load file content
    useEffect(() => {
        let cancelled = false;
        setMenu(null);
        setActiveLineIndex(null);
        setRepositioningBanner(false);

        if (isImageFile) {
            window.db.readDocBinaryBase64(entry.relativePath).then((res) => {
                if (!cancelled) setImageDataUrl(res.dataUrl);
            });
            return () => {
                cancelled = true;
            };
        }

        setImageDataUrl(null);
        window.db.readDocText(entry.relativePath).then((raw) => {
            if (cancelled) return;
            setDoc(parseMarkdownDoc(raw, entry.name.replace(/\.md$/i, '')));
        });

        return () => {
            cancelled = true;
        };
    }, [entry.relativePath, entry.name, isImageFile]);

    // Focus the raw input whenever activeLineIndex changes
    useEffect(() => {
        if (activeLineIndex !== null) {
            activeInputRef.current?.focus();
        }
    }, [activeLineIndex]);

    // Resolve banner media URL
    useEffect(() => {
        let cancelled = false;
        if (!doc.bannerSrc) {
            setBannerUrl(null);
            return;
        }
        window.db.resolveDocMediaUrl(doc.bannerSrc).then((url) => {
            if (!cancelled) setBannerUrl(url);
        });
        return () => {
            cancelled = true;
        };
    }, [doc.bannerSrc]);

    const persistNow = useCallback(
        async (nextDoc: ParsedDoc) => {
            if (isImageFile) return;
            setSaving(true);
            try {
                await window.db.writeDocText(entry.relativePath, serializeMarkdownDoc(nextDoc));
            } finally {
                setSaving(false);
            }
        },
        [entry.relativePath, isImageFile]
    );

    const scheduleSave = useCallback(
        (nextDoc: ParsedDoc) => {
            setDoc(nextDoc);
            if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
            saveTimerRef.current = window.setTimeout(() => {
                saveTimerRef.current = null;
                persistNow(nextDoc);
            }, 250);
        },
        [persistNow]
    );

    // Vertical banner repositioning
    useEffect(() => {
        if (!repositioningBanner) return;
        const onMove = (e: MouseEvent) => {
            if (!bannerDragRef.current) return;
            const delta = (e.clientY - bannerDragRef.current.startY) * 0.4;
            const nextPos = Math.max(0, Math.min(100, bannerDragRef.current.startPosY - delta));
            setDoc((prev) => ({ ...prev, bannerPosY: nextPos }));
        };
        const onUp = () => {
            bannerDragRef.current = null;
            setRepositioningBanner(false);
            persistNow(docRef.current);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
    }, [repositioningBanner, persistNow]);

    // Close menus on outside click / Esc (ignoring clicks inside menuRef)
    useEffect(() => {
        if (!menu && !linkPickerTarget) return;
        const onDown = (e: MouseEvent) => {
            if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
            setMenu(null);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setMenu(null);
                setLinkPickerTarget(null);
            }
        };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [menu, linkPickerTarget]);

    useLayoutEffect(() => {
        if (!menu || !menuRef.current) {
            setMenuPos(null);
            return;
        }
        const rect = menuRef.current.getBoundingClientRect();
        const pad = 8;
        const left = Math.max(pad, Math.min(menu.x, window.innerWidth - rect.width - pad));
        const top = Math.max(pad, Math.min(menu.y, window.innerHeight - rect.height - pad));
        setMenuPos({ left, top });
    }, [menu]);

    const updateLine = (index: number, value: string) => {
        const nextLines = [...doc.lines];
        nextLines[index] = value;
        scheduleSave({ ...doc, lines: nextLines });
    };

    const wrapSelectionInLine = (
        lineIndex: number,
        start: number,
        end: number,
        prefix: string,
        suffix = prefix,
        placeholder = 'text'
    ) => {
        const line = doc.lines[lineIndex] ?? '';
        const selected = line.slice(start, end) || placeholder;
        const nextLine = line.slice(0, start) + prefix + selected + suffix + line.slice(end);
        updateLine(lineIndex, nextLine);
        requestAnimationFrame(() => {
            const inp = activeInputRef.current;
            if (!inp) return;
            inp.focus();
            inp.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
        });
    };

    const setHeadingOnLine = (lineIndex: number, level: 1 | 2 | 3) => {
        const stripped = (doc.lines[lineIndex] ?? '').replace(/^#{1,6}\s*/, '');
        updateLine(lineIndex, `${'#'.repeat(level)} ${stripped}`);
    };

    const insertImageLine = (imagePath: string, atIndex?: number) => {
        const snippet = `![image](${imagePath})`;
        const targetIdx = atIndex ?? activeLineIndex ?? doc.lines.length;
        const nextLines = [...doc.lines];
        if (nextLines[targetIdx] === '') {
            nextLines[targetIdx] = snippet;
        } else {
            nextLines.splice(targetIdx + 1, 0, snippet);
        }
        scheduleSave({ ...doc, lines: nextLines });
    };

    const handleClipboardOrDroppedImage = async (
        e: React.ClipboardEvent | React.DragEvent,
        lineIndex?: number
    ) => {
        const dt = 'clipboardData' in e ? e.clipboardData : e.dataTransfer;
        if (!dt) return;

        // 1. Files with a real path on disk (in or out of project -> reuse path)
        if (dt.files && dt.files.length > 0) {
            const file = dt.files[0] as File & { path?: string };
            const ext = file.name.includes('.')
                ? file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
                : '';
            if (file.path && (file.type.startsWith('image/') || IMAGE_EXTS.has(ext))) {
                e.preventDefault();
                insertImageLine(file.path, lineIndex);
                return;
            }
        }

        // 2. Binary clipboard image (e.g. screenshot / copied pixels -> .images/)
        if ('items' in dt) {
            for (const item of Array.from(dt.items)) {
                if (item.kind === 'file' && item.type.startsWith('image/')) {
                    e.preventDefault();
                    const blob = item.getAsFile();
                    if (!blob) return;
                    const buffer = await blob.arrayBuffer();
                    const bytes = new Uint8Array(buffer);
                    let binary = '';
                    const chunkSize = 0x8000;
                    for (let i = 0; i < bytes.length; i += chunkSize) {
                        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
                    }
                    const savedRel = await window.db.saveClipboardImage(btoa(binary), blob.type);
                    insertImageLine(savedRel, lineIndex);
                    await onEntriesChanged();
                    return;
                }
            }
        }

        // 3. Native Electron clipboard image fallback (for paste events)
        if ('clipboardData' in e) {
            const nativeRel = await window.db.saveClipboardNativeImage();
            if (nativeRel) {
                e.preventDefault();
                insertImageLine(nativeRel, lineIndex);
                await onEntriesChanged();
            }
        }
    };

    const handleChooseBannerImage = async () => {
        const picked = await window.db.pickImageFile();
        if (!picked) return;
        scheduleSave({ ...doc, bannerSrc: picked, bannerPosY: 50 });
    };

    const handleOpenLinkTarget = (target: string) => {
        const cleaned = decodeURIComponent(target.trim()).replace(/^\.\//, '');
        const normalized = cleaned.endsWith('.md') ? cleaned : `${cleaned}.md`;
        const exact = docFiles.find(
            (f) =>
                f.relativePath === cleaned ||
                f.relativePath === normalized ||
                f.name === normalized
        );
        if (exact) onOpenEntry(exact.relativePath);
    };

    if (isImageFile) {
        return (
            <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center bg-[#191919] p-8">
                <div className="mb-3 font-mono text-xs text-neutral-400">{entry.relativePath}</div>
                {imageDataUrl ? (
                    <img
                        src={imageDataUrl}
                        alt={entry.name}
                        className="max-h-full max-w-full rounded-lg border border-white/10 object-contain shadow-xl"
                    />
                ) : (
                    <div className="text-xs text-neutral-500">Loading image…</div>
                )}
            </div>
        );
    }

    return (
        <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => handleClipboardOrDroppedImage(e)}
            onClick={() => setActiveLineIndex(null)}
            className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-[#191919]"
        >
            {/* Top minimal bar */}
            <div className="sticky top-0 z-20 flex items-center justify-between border-b border-white/10 bg-[#191919]/90 px-6 py-2 backdrop-blur">
                <div className="truncate font-mono text-xs text-neutral-400">{entry.relativePath}</div>
                <div className="flex items-center gap-2">
                    <span className="text-[11px] text-neutral-500">{saving ? 'Saving…' : 'Saved'}</span>
                    {!doc.bannerSrc && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                handleChooseBannerImage();
                            }}
                            className="flex items-center gap-1 rounded border border-white/10 px-2 py-1 text-xs text-neutral-300 hover:bg-white/10"
                        >
                            <ImagePlus className="h-3.5 w-3.5" />
                            Add banner
                        </button>
                    )}
                </div>
            </div>

            {/* Banner + Title */}
            {/* Banner + Title */}
            <div className="w-full pt-0" onClick={(e) => e.stopPropagation()}>
                {doc.bannerSrc && bannerUrl ? (
                    <div
                        onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setMenu({
                                x: e.clientX,
                                y: e.clientY,
                                kind: 'banner',
                                lineIndex: 0,
                                hasSelection: false,
                                selStart: 0,
                                selEnd: 0,
                            });
                        }}
                        onMouseDown={(e) => {
                            if (!repositioningBanner) return;
                            bannerDragRef.current = { startY: e.clientY, startPosY: doc.bannerPosY };
                        }}
                        className={`relative mb-6 h-56 w-full ${repositioningBanner ? 'cursor-ns-resize ring-2 ring-sky-400' : ''
                            }`}
                    >
                        {/* Full-width edge-to-edge image frame */}
                        <div className="relative h-full w-full overflow-hidden border-b border-white/10 bg-[#141414]">
                            <img
                                src={bannerUrl}
                                alt="banner"
                                draggable={false}
                                style={{ objectPosition: `50% ${doc.bannerPosY}%` }}
                                className="h-full w-full select-none object-cover"
                            />
                            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/65 to-transparent" />
                        </div>

                        {/* Title pill aligned with the max-w-4xl px-6 body column */}
                        <div className="pointer-events-none absolute inset-x-0 -bottom-5 z-10">
                            <div className="mx-auto w-full max-w-4xl px-6">
                                <div className="pointer-events-auto relative ml-10 inline-flex items-center rounded-lg border border-white/15 bg-[#252a32]/95 px-3 py-1.5 shadow-lg backdrop-blur-sm focus-within:border-sky-400">
                                    <span
                                        aria-hidden="true"
                                        className="invisible whitespace-pre text-2xl font-semibold leading-tight"
                                    >
                                        {doc.title || 'Untitled'}
                                    </span>
                                    <input
                                        value={doc.title}
                                        onChange={(e) => scheduleSave({ ...doc, title: e.target.value })}
                                        placeholder="Untitled"
                                        aria-label="Document title"
                                        className="absolute inset-0 w-full bg-transparent px-3 py-1.5 text-2xl font-semibold leading-tight text-white outline-none"
                                    />
                                </div>
                            </div>
                        </div>

                        {repositioningBanner && (
                            <div className="pointer-events-none absolute right-4 top-3 z-10 rounded bg-black/75 px-2 py-1 text-[11px] text-sky-200">
                                Drag vertically to reposition
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="mx-auto w-full max-w-4xl px-6 pt-5">
                        <input
                            value={doc.title}
                            onChange={(e) => scheduleSave({ ...doc, title: e.target.value })}
                            placeholder="Untitled"
                            className="w-full bg-transparent text-3xl font-bold text-white outline-none"
                        />
                    </div>
                )}
            </div>

            {/* Seamless live-preview lines */}
            <div
                className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-1 px-6 py-5"
                onClick={(e) => {
                    e.stopPropagation();
                    if (e.target === e.currentTarget) {
                        setActiveLineIndex(doc.lines.length - 1);
                    }
                }}
            >
                {(() => {
                    type RenderSegment =
                        | { kind: 'line'; lineIndex: number; text: string }
                        | {
                            kind: 'code-fence';
                            startLine: number;
                            endLine: number;
                            lang: string;
                            code: string;
                        };

                    const segments: RenderSegment[] = [];
                    for (let i = 0; i < doc.lines.length; i++) {
                        const trimmed = doc.lines[i].trimStart();
                        if (trimmed.startsWith('```')) {
                            const lang = trimmed.slice(3).trim();
                            let closeIdx = -1;
                            for (let j = i + 1; j < doc.lines.length; j++) {
                                if (doc.lines[j].trimStart().startsWith('```')) {
                                    closeIdx = j;
                                    break;
                                }
                            }
                            if (closeIdx !== -1) {
                                segments.push({
                                    kind: 'code-fence',
                                    startLine: i,
                                    endLine: closeIdx,
                                    lang,
                                    code: doc.lines.slice(i + 1, closeIdx).join('\n'),
                                });
                                i = closeIdx;
                                continue;
                            }
                        }
                        segments.push({ kind: 'line', lineIndex: i, text: doc.lines[i] });
                    }

                    const renderRawLine = (line: string, i: number) => (
                        <input
                            key={i}
                            ref={activeLineIndex === i ? activeInputRef : undefined}
                            value={line}
                            onChange={(e) => updateLine(i, e.target.value)}
                            onPaste={(e) => handleClipboardOrDroppedImage(e, i)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const pos = e.currentTarget.selectionStart ?? line.length;
                                    const before = line.slice(0, pos);
                                    const after = line.slice(pos);
                                    const nextLines = [...doc.lines];
                                    nextLines.splice(i, 1, before, after);
                                    scheduleSave({ ...doc, lines: nextLines });
                                    setActiveLineIndex(i + 1);
                                } else if (e.key === 'Backspace' && line === '' && doc.lines.length > 1) {
                                    e.preventDefault();
                                    const nextLines = doc.lines.filter((_, idx) => idx !== i);
                                    scheduleSave({ ...doc, lines: nextLines });
                                    setActiveLineIndex(Math.max(0, i - 1));
                                } else if (e.key === 'ArrowUp' && i > 0) {
                                    e.preventDefault();
                                    setActiveLineIndex(i - 1);
                                } else if (e.key === 'ArrowDown' && i < doc.lines.length - 1) {
                                    e.preventDefault();
                                    setActiveLineIndex(i + 1);
                                }
                            }}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                const start = e.currentTarget.selectionStart ?? 0;
                                const end = e.currentTarget.selectionEnd ?? 0;
                                setMenu({
                                    x: e.clientX,
                                    y: e.clientY,
                                    kind: 'line',
                                    lineIndex: i,
                                    hasSelection: end > start,
                                    selStart: start,
                                    selEnd: end,
                                });
                            }}
                            placeholder="…"
                            className="w-full rounded bg-white/[0.04] px-1.5 py-0.5 font-mono text-sm leading-relaxed text-neutral-100 outline-none ring-1 ring-white/10"
                        />
                    );

                    return segments.map((seg) => {
                        if (seg.kind === 'code-fence') {
                            const isEditingFence =
                                activeLineIndex !== null &&
                                activeLineIndex >= seg.startLine &&
                                activeLineIndex <= seg.endLine;

                            if (!isEditingFence) {
                                return (
                                    <DiscordCodeBlock
                                        key={`fence-${seg.startLine}`}
                                        lang={seg.lang}
                                        code={seg.code}
                                        onEdit={() => setActiveLineIndex(seg.startLine + 1)}
                                    />
                                );
                            }

                            return (
                                <div
                                    key={`fence-edit-${seg.startLine}`}
                                    onClick={(e) => e.stopPropagation()}
                                    className="my-2 flex flex-col gap-1 rounded-lg border border-sky-500/30 bg-[#121316] p-2"
                                >
                                    {Array.from({ length: seg.endLine - seg.startLine + 1 }, (_, offset) => {
                                        const lineIdx = seg.startLine + offset;
                                        return renderRawLine(doc.lines[lineIdx] ?? '', lineIdx);
                                    })}
                                </div>
                            );
                        }

                        const i = seg.lineIndex;
                        const line = seg.text;

                        if (activeLineIndex === i) {
                            return renderRawLine(line, i);
                        }

                        const h3 = /^###\s+(.*)$/.exec(line);
                        const h2 = /^##\s+(.*)$/.exec(line);
                        const h1 = /^#\s+(.*)$/.exec(line);
                        const img = /^!\[[^\]]*\]\((.+)\)$/.exec(line.trim());

                        return (
                            <div
                                key={i}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveLineIndex(i);
                                }}
                                onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setActiveLineIndex(i);
                                    setMenu({
                                        x: e.clientX,
                                        y: e.clientY,
                                        kind: 'line',
                                        lineIndex: i,
                                        hasSelection: false,
                                        selStart: 0,
                                        selEnd: 0,
                                    });
                                }}
                                className="min-h-[1.6rem] cursor-text rounded px-1.5 py-0.5 hover:bg-white/[0.02]"
                            >
                                {img ? (
                                    <InlineMarkdownImage rawPath={img[1]} />
                                ) : h1 ? (
                                    <h1 className="text-2xl font-bold text-white">
                                        {renderInlineMarkdown(h1[1], handleOpenLinkTarget)}
                                    </h1>
                                ) : h2 ? (
                                    <h2 className="text-xl font-semibold text-white">
                                        {renderInlineMarkdown(h2[1], handleOpenLinkTarget)}
                                    </h2>
                                ) : h3 ? (
                                    <h3 className="text-lg font-semibold text-white">
                                        {renderInlineMarkdown(h3[1], handleOpenLinkTarget)}
                                    </h3>
                                ) : line === '' ? (
                                    <span className="text-sm text-transparent">.</span>
                                ) : (
                                    <p className="text-sm leading-relaxed text-neutral-200">
                                        {renderInlineMarkdown(line, handleOpenLinkTarget)}
                                    </p>
                                )}
                            </div>
                        );
                    });
                })()}
            </div>

            {/* Context menu */}
            {menu &&
                createPortal(
                    <div
                        ref={menuRef}
                        onMouseDown={(e) => e.stopPropagation()}
                        /*style={{
                            left: Math.max(8, Math.min(menu.x, window.innerWidth - 240)),
                            top: Math.max(8, Math.min(menu.y, window.innerHeight - 360)),
                        }}*/
                        style={{
                            left: menuPos?.left ?? menu.x,
                            top: menuPos?.top ?? menu.y,
                            visibility: menuPos ? 'visible' : 'hidden',
                        }}
                        className="fixed z-[240] w-56 rounded-lg border border-white/15 bg-[#25282e] p-1 text-xs text-neutral-100 shadow-2xl"
                    >
                        {menu.kind === 'banner' ? (
                            <>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        setMenu(null);
                                        await handleChooseBannerImage();
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <ImagePlus className="h-3.5 w-3.5" />
                                    Change banner image
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMenu(null);
                                        setRepositioningBanner(true);
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <MoveVertical className="h-3.5 w-3.5" />
                                    Move vertically
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMenu(null);
                                        scheduleSave({ ...doc, bannerSrc: null });
                                    }}
                                    className="mt-1 flex w-full items-center gap-2 rounded border-t border-white/10 px-2.5 pt-2 py-1.5 text-rose-400 hover:bg-rose-500/10"
                                >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    Remove banner
                                </button>
                            </>
                        ) : menu.hasSelection ? (
                            <>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const text = (doc.lines[menu.lineIndex] ?? '').slice(menu.selStart, menu.selEnd);
                                        navigator.clipboard?.writeText(text);
                                        setMenu(null);
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <Copy className="h-3.5 w-3.5" />
                                    Copy
                                </button>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const text = (await navigator.clipboard?.readText()) ?? '';
                                        const line = doc.lines[menu.lineIndex] ?? '';
                                        updateLine(
                                            menu.lineIndex,
                                            line.slice(0, menu.selStart) + text + line.slice(menu.selEnd)
                                        );
                                        setMenu(null);
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <ClipboardPaste className="h-3.5 w-3.5" />
                                    Paste
                                </button>
                                <div className="my-1 border-t border-white/10" />
                                <button
                                    type="button"
                                    onClick={() => {
                                        wrapSelectionInLine(menu.lineIndex, menu.selStart, menu.selEnd, '**');
                                        setMenu(null);
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <Bold className="h-3.5 w-3.5" />
                                    Bold
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        wrapSelectionInLine(menu.lineIndex, menu.selStart, menu.selEnd, '*');
                                        setMenu(null);
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <Italic className="h-3.5 w-3.5" />
                                    Italic
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        wrapSelectionInLine(menu.lineIndex, menu.selStart, menu.selEnd, '<u>', '</u>');
                                        setMenu(null);
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <Underline className="h-3.5 w-3.5" />
                                    Underline
                                </button>

                                <div className="flex items-center gap-1 px-2.5 py-1 text-[10px] text-neutral-400">
                                    <Highlighter className="h-3 w-3" /> Highlight
                                </div>
                                <div className="flex gap-1.5 px-2.5 pb-1.5">
                                    {HIGHLIGHT_COLORS.map((c) => (
                                        <button
                                            key={c}
                                            type="button"
                                            onClick={() => {
                                                wrapSelectionInLine(
                                                    menu.lineIndex,
                                                    menu.selStart,
                                                    menu.selEnd,
                                                    `<mark style="background-color: ${c}">`,
                                                    '</mark>'
                                                );
                                                setMenu(null);
                                            }}
                                            style={{ backgroundColor: c }}
                                            className="h-4 w-4 rounded-full ring-1 ring-white/30"
                                        />
                                    ))}
                                </div>

                                <div className="flex items-center gap-1 px-2.5 py-1 text-[10px] text-neutral-400">
                                    <Palette className="h-3 w-3" /> Text color
                                </div>
                                <div className="flex gap-1.5 px-2.5 pb-1.5">
                                    {TEXT_COLORS.map((c) => (
                                        <button
                                            key={c}
                                            type="button"
                                            onClick={() => {
                                                wrapSelectionInLine(
                                                    menu.lineIndex,
                                                    menu.selStart,
                                                    menu.selEnd,
                                                    `<span style="color: ${c}">`,
                                                    '</span>'
                                                );
                                                setMenu(null);
                                            }}
                                            style={{ backgroundColor: c }}
                                            className="h-4 w-4 rounded-full ring-1 ring-white/30"
                                        />
                                    ))}
                                </div>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setLinkPickerTarget({
                                            lineIndex: menu.lineIndex,
                                            selStart: menu.selStart,
                                            selEnd: menu.selEnd,
                                        });
                                        setMenu(null);
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <Link2 className="h-3.5 w-3.5" />
                                    Link to file
                                </button>

                                <div className="my-1 border-t border-white/10" />
                                <div className="grid grid-cols-3 gap-1 px-1">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setHeadingOnLine(menu.lineIndex, 1);
                                            setMenu(null);
                                        }}
                                        className="flex items-center justify-center gap-1 rounded py-1 hover:bg-white/10"
                                    >
                                        <Heading1 className="h-3.5 w-3.5" /> H1
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setHeadingOnLine(menu.lineIndex, 2);
                                            setMenu(null);
                                        }}
                                        className="flex items-center justify-center gap-1 rounded py-1 hover:bg-white/10"
                                    >
                                        <Heading2 className="h-3.5 w-3.5" /> H2
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setHeadingOnLine(menu.lineIndex, 3);
                                            setMenu(null);
                                        }}
                                        className="flex items-center justify-center gap-1 rounded py-1 hover:bg-white/10"
                                    >
                                        <Heading3 className="h-3.5 w-3.5" /> H3
                                    </button>
                                </div>
                            </>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const idx = menu.lineIndex;
                                        setMenu(null);
                                        const picked = await window.db.pickImageFile();
                                        if (picked) insertImageLine(picked, idx);
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <ImagePlus className="h-3.5 w-3.5" />
                                    Add image
                                </button>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const idx = menu.lineIndex;
                                        setMenu(null);
                                        const text = (await navigator.clipboard?.readText()) ?? '';
                                        if (text) {
                                            const line = doc.lines[idx] ?? '';
                                            updateLine(idx, line + text);
                                        }
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <ClipboardPaste className="h-3.5 w-3.5" />
                                    Paste
                                </button>
                            </>
                        )}
                    </div>,
                    document.body
                )}

            {/* Link to file modal */}
            {linkPickerTarget &&
                createPortal(
                    <div
                        onMouseDown={() => setLinkPickerTarget(null)}
                        className="fixed inset-0 z-[260] flex items-center justify-center bg-black/65 p-4"
                    >
                        <div
                            onMouseDown={(e) => e.stopPropagation()}
                            className="w-full max-w-sm rounded-xl border border-white/15 bg-[#25282e] p-3 shadow-2xl"
                        >
                            <div className="mb-2 text-xs font-medium text-white">Link to document</div>
                            <div className="max-h-60 space-y-1 overflow-y-auto">
                                {docFiles.map((f) => (
                                    <button
                                        key={f.relativePath}
                                        type="button"
                                        onClick={() => {
                                            const { lineIndex, selStart, selEnd } = linkPickerTarget;
                                            const line = doc.lines[lineIndex] ?? '';
                                            const selected = line.slice(selStart, selEnd).trim();
                                            const label = selected || f.name.replace(/\.md$/i, '');
                                            const replacement = `[${label}](${f.relativePath})`;
                                            updateLine(
                                                lineIndex,
                                                line.slice(0, selStart) + replacement + line.slice(selEnd)
                                            );
                                            setLinkPickerTarget(null);
                                        }}
                                        className="block w-full truncate rounded px-2.5 py-1.5 text-left font-mono text-xs text-neutral-200 hover:bg-white/10"
                                    >
                                        {f.relativePath}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>,
                    document.body
                )}
        </div>
    );
};

const InlineMarkdownImage: React.FC<{ rawPath: string }> = ({ rawPath }) => {
    const { url, onImageError } = useResolvedMediaUrl(rawPath);

    if (!url) return null;
    return (
        <img
            src={url}
            alt={rawPath}
            onError={onImageError}
            className="max-h-96 rounded-lg border border-white/10 object-contain"
        />
    );
};
