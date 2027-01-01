import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { createLivePreviewExtension } from './livePreviewExtension';
import { createPortal } from 'react-dom';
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
    body: string;
}

interface CaretRange {
    start: number;
    end: number;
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

    while (rest.length > 0 && rest[0] === '') rest.shift();
    return { title: firstLine, bannerSrc, bannerPosY, body: rest.join('\n') };
}

function serializeMarkdownDoc(doc: ParsedDoc): string {
    const header = doc.bannerSrc
        ? `${doc.title}\n![banner](${doc.bannerSrc})<!-- posY:${Math.round(doc.bannerPosY)} -->`
        : doc.title;
    return doc.body ? `${header}\n\n${doc.body}` : `${header}\n`;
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

        const isAbs = rawPath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(rawPath);
        if (isAbs || rawPath.startsWith('locomotion-media://')) return;

        try {
            const res = await window.db.readDocBinaryBase64(rawPath);
            setUrl(res.dataUrl);
        } catch {
            // Ignore
        }
    }, [rawPath, fallbackUsed]);

    return { url, onImageError };
}

type InlineRun =
    | { kind: 'text'; start: number; end: number; text: string }
    | {
        kind: 'styled';
        start: number;
        end: number;
        openMarker: string;
        closeMarker: string;
        content: string;
        bold?: boolean;
        italic?: boolean;
        underline?: boolean;
        bg?: string;
        color?: string;
    }
    | {
        kind: 'link';
        start: number;
        end: number;
        openMarker: string;
        closeMarker: string;
        label: string;
        target: string;
        isWiki: boolean;
    }
    | {
        kind: 'image';
        start: number;
        end: number;
        raw: string;
        alt: string;
        src: string;
    };

const INLINE_TOKEN_RE =
    /(!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|\[\[[^\]]+\]\]|<mark\b[^>]*style="background-color:\s*([^";]+)[^"]*"[^>]*>([\s\S]*?)<\/mark>|<span\b[^>]*style="color:\s*([^";]+)[^"]*"[^>]*>([\s\S]*?)<\/span>|<u>([\s\S]*?)<\/u>|\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/gi;

function parseInlineRuns(text: string): InlineRun[] {
    const runs: InlineRun[] = [];
    let lastIndex = 0;
    INLINE_TOKEN_RE.lastIndex = 0;

    let match: RegExpExecArray | null;
    while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
        const start = match.index;
        const raw = match[0];
        const end = start + raw.length;

        if (start > lastIndex) {
            runs.push({
                kind: 'text',
                start: lastIndex,
                end: start,
                text: text.slice(lastIndex, start),
            });
        }

        const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(raw);
        if (imgMatch) {
            runs.push({
                kind: 'image',
                start,
                end,
                raw,
                alt: imgMatch[1],
                src: imgMatch[2].trim(),
            });
        } else {
            const mdLink = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(raw);
            const wikiLink = /^\[\[([^\]]+)\]\]$/.exec(raw);
            const markMatch =
                /^<mark\b[^>]*style="background-color:\s*([^";]+)[^"]*"[^>]*>([\s\S]*?)<\/mark>$/i.exec(raw);
            const spanMatch =
                /^<span\b[^>]*style="color:\s*([^";]+)[^"]*"[^>]*>([\s\S]*?)<\/span>$/i.exec(raw);
            const uMatch = /^<u>([\s\S]*?)<\/u>$/i.exec(raw);

            if (mdLink) {
                runs.push({
                    kind: 'link',
                    start,
                    end,
                    openMarker: '[',
                    closeMarker: `](${mdLink[2]})`,
                    label: mdLink[1],
                    target: mdLink[2].trim(),
                    isWiki: false,
                });
            } else if (wikiLink) {
                runs.push({
                    kind: 'link',
                    start,
                    end,
                    openMarker: '[[',
                    closeMarker: ']]',
                    label: wikiLink[1],
                    target: wikiLink[1].trim(),
                    isWiki: true,
                });
            } else if (markMatch) {
                const openEnd = raw.indexOf('>') + 1;
                const closeStart = raw.length - '</mark>'.length;
                runs.push({
                    kind: 'styled',
                    start,
                    end,
                    openMarker: raw.slice(0, openEnd),
                    closeMarker: raw.slice(closeStart),
                    content: markMatch[2],
                    bg: markMatch[1],
                });
            } else if (spanMatch) {
                const openEnd = raw.indexOf('>') + 1;
                const closeStart = raw.length - '</span>'.length;
                runs.push({
                    kind: 'styled',
                    start,
                    end,
                    openMarker: raw.slice(0, openEnd),
                    closeMarker: raw.slice(closeStart),
                    content: spanMatch[2],
                    color: spanMatch[1],
                });
            } else if (uMatch) {
                runs.push({
                    kind: 'styled',
                    start,
                    end,
                    openMarker: '<u>',
                    closeMarker: '</u>',
                    content: uMatch[1],
                    underline: true,
                });
            } else if (raw.startsWith('***') && raw.endsWith('***') && raw.length > 6) {
                runs.push({
                    kind: 'styled',
                    start,
                    end,
                    openMarker: '***',
                    closeMarker: '***',
                    content: raw.slice(3, -3),
                    bold: true,
                    italic: true,
                });
            } else if (raw.startsWith('**') && raw.endsWith('**') && raw.length > 4) {
                runs.push({
                    kind: 'styled',
                    start,
                    end,
                    openMarker: '**',
                    closeMarker: '**',
                    content: raw.slice(2, -2),
                    bold: true,
                });
            } else if (raw.startsWith('*') && raw.endsWith('*') && raw.length > 2) {
                runs.push({
                    kind: 'styled',
                    start,
                    end,
                    openMarker: '*',
                    closeMarker: '*',
                    content: raw.slice(1, -1),
                    italic: true,
                });
            } else {
                runs.push({ kind: 'text', start, end, text: raw });
            }
        }

        lastIndex = end;
    }

    if (lastIndex < text.length) {
        runs.push({ kind: 'text', start: lastIndex, end: text.length, text: text.slice(lastIndex) });
    }

    return runs;
}

function isCaretInRange(caret: CaretRange | null, start: number, end: number): boolean {
    if (!caret) return false;
    // Touching or inside the token reveals its Markdown markers like Obsidian Live Preview
    return caret.end >= start && caret.start <= end;
}

const MarkerSpan: React.FC<{ visible: boolean; text: string }> = ({ visible, text }) => (
    <span className={visible ? 'text-neutral-500' : 'hidden'}>{text}</span>
);

const InlineMarkdownImage: React.FC<{ rawPath: string; alt: string }> = ({ rawPath, alt }) => {
    const { url, onImageError } = useResolvedMediaUrl(rawPath);
    if (!url) return null;
    return (
        <img
            src={url}
            alt={alt || rawPath}
            onError={onImageError}
            className="my-2 max-h-96 rounded-lg border border-white/10 object-contain"
        />
    );
};

interface BlockSegment {
    kind: 'paragraph' | 'fence';
    start: number;
    end: number;
    text: string;
    lang?: string;
    code?: string;
    fenceStartOffset?: number;
    fenceEndOffset?: number;
}

function splitBodyIntoBlocks(body: string): BlockSegment[] {
    const lines = body.split('\n');
    const segments: BlockSegment[] = [];
    let offset = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const lineStart = offset;
        const lineEnd = lineStart + line.length;
        const trimmed = line.trimStart();

        if (trimmed.startsWith('```')) {
            const lang = trimmed.slice(3).trim();
            let closeLine = -1;
            let scanOffset = lineEnd + 1;
            for (let j = i + 1; j < lines.length; j++) {
                const jLine = lines[j];
                const jEnd = scanOffset + jLine.length;
                if (jLine.trimStart().startsWith('```')) {
                    closeLine = j;
                    const codeStart = lineEnd + 1;
                    const codeEnd = scanOffset - 1;
                    segments.push({
                        kind: 'fence',
                        start: lineStart,
                        end: jEnd,
                        text: body.slice(lineStart, jEnd),
                        lang,
                        code: codeEnd > codeStart ? body.slice(codeStart, codeEnd) : '',
                        fenceStartOffset: lineStart,
                        fenceEndOffset: jEnd,
                    });
                    offset = jEnd + 1;
                    i = closeLine;
                    break;
                }
                scanOffset = jEnd + 1;
            }
            if (closeLine !== -1) continue;
        }

        segments.push({
            kind: 'paragraph',
            start: lineStart,
            end: lineEnd,
            text: line,
        });
        offset = lineEnd + 1;
    }

    return segments;
}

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
        body: '',
    });
    const [caret, setCaret] = useState<CaretRange | null>(null);
    const [editingFenceRange, setEditingFenceRange] = useState<[number, number] | null>(null);
    const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
    const [bannerUrl, setBannerUrl] = useState<string | null>(null);
    const [repositioningBanner, setRepositioningBanner] = useState(false);
    const [saving, setSaving] = useState(false);

    const [menu, setMenu] = useState<{
        x: number;
        y: number;
        kind: 'banner' | 'body';
        selStart: number;
        selEnd: number;
    } | null>(null);
    const [linkPickerTarget, setLinkPickerTarget] = useState<{
        selStart: number;
        selEnd: number;
    } | null>(null);
    const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);

    const cmHostRef = useRef<HTMLDivElement>(null);
    const cmViewRef = useRef<EditorView | null>(null);
    const activeEntryPathRef = useRef(entry.relativePath);
    activeEntryPathRef.current = entry.relativePath;

    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const bannerDragRef = useRef<{ startY: number; startPosY: number } | null>(null);
    const bannerReqRef = useRef(0);
    const saveTimerRef = useRef<number | null>(null);
    const docRef = useRef(doc);
    docRef.current = doc;
    const loadedPathRef = useRef<string | null>(null);
    const dirtyRef = useRef(false);
    const isSyncingDocRef = useRef(false);

    const persistPath = useCallback(async (targetPath: string, nextDoc: ParsedDoc) => {
        setSaving(true);
        try {
            await window.db.writeDocText(targetPath, serializeMarkdownDoc(nextDoc));
        } finally {
            setSaving(false);
        }
    }, []);

    const docFiles = useMemo(
        () => allEntries.filter((e) => e.kind === 'file' && e.extension === '.md'),
        [allEntries]
    );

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
            docRef.current = nextDoc;
            dirtyRef.current = true;
            const targetPath = activeEntryPathRef.current;

            if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
            saveTimerRef.current = window.setTimeout(() => {
                saveTimerRef.current = null;
                if (!dirtyRef.current) return;
                dirtyRef.current = false;
                void persistPath(targetPath, docRef.current);
            }, 250);
        },
        [persistPath]
    );

    useEffect(() => {
        const pathToFlush = entry.relativePath;
        return () => {
            if (saveTimerRef.current !== null) {
                window.clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
            }
            if (!isImageFile && dirtyRef.current && loadedPathRef.current === pathToFlush) {
                dirtyRef.current = false;
                void window.db.writeDocText(pathToFlush, serializeMarkdownDoc(docRef.current));
            }
        };
    }, [entry.relativePath, isImageFile]);

    // Mount CodeMirror 6 once per file load
    useEffect(() => {
        if (isImageFile || !cmHostRef.current) return;

        const view = new EditorView({
            state: EditorState.create({
                doc: docRef.current.body,
                extensions: [
                    history(),
                    keymap.of([...defaultKeymap, ...historyKeymap]),
                    EditorView.lineWrapping,
                    createLivePreviewExtension({
                        onOpenLink: handleOpenLinkTarget,
                        resolveMediaUrl: (rawPath) => window.db.resolveDocMediaUrl(rawPath),
                    }),
                    EditorView.updateListener.of((update) => {
                        if (update.docChanged && !isSyncingDocRef.current && loadedPathRef.current === activeEntryPathRef.current) {
                            const nextBody = update.state.doc.toString();
                            scheduleSave({ ...docRef.current, body: nextBody });
                        }
                    }),
                ],
            }),
            parent: cmHostRef.current,
        });

        cmViewRef.current = view;
        return () => {
            view.destroy();
            cmViewRef.current = null;
        };
    }, [entry.relativePath, isImageFile]);

    useEffect(() => {
        return () => {
            if (saveTimerRef.current !== null) {
                window.clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
            }
        };
    }, [entry.relativePath]);

    useEffect(() => {
        let cancelled = false;
        const targetPath = entry.relativePath;

        loadedPathRef.current = null;
        dirtyRef.current = false;
        setMenu(null);
        setCaret(null);
        setEditingFenceRange(null);
        setRepositioningBanner(false);
        setBannerUrl(null);
        setImageDataUrl(null);

        if (isImageFile) {
            window.db.readDocBinaryBase64(targetPath).then((res) => {
                if (!cancelled) setImageDataUrl(res.dataUrl);
            });
            return () => {
                cancelled = true;
            };
        }

        window.db.readDocText(targetPath).then((raw) => {
            if (cancelled || activeEntryPathRef.current !== targetPath) return;
            const parsed = parseMarkdownDoc(raw, entry.name.replace(/\.md$/i, ''));
            docRef.current = parsed;
            loadedPathRef.current = targetPath;
            dirtyRef.current = false;
            setDoc(parsed);

            const view = cmViewRef.current;
            if (view && view.state.doc.toString() !== parsed.body) {
                isSyncingDocRef.current = true;
                try {
                    view.dispatch({
                        changes: { from: 0, to: view.state.doc.length, insert: parsed.body },
                    });
                } finally {
                    isSyncingDocRef.current = false;
                }
            }
        });

        return () => {
            cancelled = true;
        };
    }, [entry.relativePath, entry.name, isImageFile]);

    useEffect(() => {
        let cancelled = false;
        const reqId = ++bannerReqRef.current;

        if (!doc.bannerSrc) {
            setBannerUrl(null);
            return;
        }

        window.db
            .resolveDocMediaUrl(doc.bannerSrc)
            .then((url) => {
                if (cancelled || bannerReqRef.current !== reqId) return;
                setBannerUrl(url || null);
            })
            .catch(() => {
                if (cancelled || bannerReqRef.current !== reqId) return;
                setBannerUrl(null);
            });

        return () => {
            cancelled = true;
        };
    }, [entry.relativePath, doc.bannerSrc]);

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

    const syncCaretFromTextarea = useCallback(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        const start = ta.selectionStart ?? 0;
        const end = ta.selectionEnd ?? start;
        setCaret({ start, end });
        if (editingFenceRange) {
            const [fStart, fEnd] = editingFenceRange;
            if (end < fStart || start > fEnd) {
                setEditingFenceRange(null);
            }
        }
    }, [editingFenceRange]);

    const replaceBodyRange = (
        start: number,
        end: number,
        replacement: string,
        focusOffset?: number
    ) => {
        const view = cmViewRef.current;
        if (!view) return;
        const anchor = focusOffset ?? start + replacement.length;
        view.dispatch({
            changes: { from: start, to: end, insert: replacement },
            selection: { anchor },
            scrollIntoView: true,
        });
        view.focus();
    };

    const wrapSelection = (
        start: number,
        end: number,
        prefix: string,
        suffix = prefix,
        placeholder = 'text'
    ) => {
        const selected = doc.body.slice(start, end) || placeholder;
        const wrapped = `${prefix}${selected}${suffix}`;
        replaceBodyRange(
            start,
            end,
            wrapped,
            start + prefix.length + selected.length
        );
    };

    const setHeadingAtCaret = (pos: number, level: 1 | 2 | 3) => {
        const lineStart = doc.body.lastIndexOf('\n', pos - 1) + 1;
        const lineEndIdx = doc.body.indexOf('\n', pos);
        const lineEnd = lineEndIdx === -1 ? doc.body.length : lineEndIdx;
        const currentLine = doc.body.slice(lineStart, lineEnd);
        const stripped = currentLine.replace(/^#{1,6}\s*/, '');
        const prefix = `${'#'.repeat(level)} `;
        replaceBodyRange(lineStart, lineEnd, `${prefix}${stripped}`);
    };

    const insertImageAt = (imagePath: string, atPos?: number) => {
        const snippet = `![image](${imagePath})`;
        const pos = atPos ?? caret?.start ?? doc.body.length;
        const needsLeadingNl = pos > 0 && doc.body[pos - 1] !== '\n';
        const insertion = `${needsLeadingNl ? '\n' : ''}${snippet}\n`;
        replaceBodyRange(pos, pos, insertion);
    };

    const handleClipboardOrDroppedImage = async (
        e: React.ClipboardEvent | React.DragEvent,
        pos?: number
    ) => {
        const dt = 'clipboardData' in e ? e.clipboardData : e.dataTransfer;
        if (!dt) return;

        if (dt.files && dt.files.length > 0) {
            const file = dt.files[0] as File & { path?: string };
            const ext = file.name.includes('.')
                ? file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
                : '';
            if (file.path && (file.type.startsWith('image/') || IMAGE_EXTS.has(ext))) {
                e.preventDefault();
                insertImageAt(file.path, pos);
                return;
            }
        }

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
                    insertImageAt(savedRel, pos);
                    await onEntriesChanged();
                    return;
                }
            }
        }

        if ('clipboardData' in e) {
            const nativeRel = await window.db.saveClipboardNativeImage();
            if (nativeRel) {
                e.preventDefault();
                insertImageAt(nativeRel, pos);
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

    const segments = useMemo(() => splitBodyIntoBlocks(doc.body), [doc.body]);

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

    const activeSelStart = caret?.start ?? doc.body.length;
    const activeSelEnd = caret?.end ?? activeSelStart;

    return (
        <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => handleClipboardOrDroppedImage(e)}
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
                            onClick={handleChooseBannerImage}
                            className="flex items-center gap-1 rounded border border-white/10 px-2 py-1 text-xs text-neutral-300 hover:bg-white/10"
                        >
                            <ImagePlus className="h-3.5 w-3.5" />
                            Add banner
                        </button>
                    )}
                </div>
            </div>

            {/* Banner + Title */}
            <div className="w-full pt-0">
                {doc.bannerSrc ? (
                    <div
                        onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setMenu({
                                x: e.clientX,
                                y: e.clientY,
                                kind: 'banner',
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
                        <div className="relative h-full w-full overflow-hidden border-b border-white/10 bg-[#141414]">
                            {bannerUrl && (
                                <img
                                    src={bannerUrl}
                                    alt="banner"
                                    draggable={false}
                                    onError={async (e) => {
                                        const img = e.currentTarget;
                                        if (img.dataset.fallbackTried || !doc.bannerSrc) return;
                                        img.dataset.fallbackTried = '1';
                                        const isAbs = doc.bannerSrc.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(doc.bannerSrc);
                                        if (isAbs || doc.bannerSrc.startsWith('locomotion-media://')) return;
                                        try {
                                            const res = await window.db.readDocBinaryBase64(doc.bannerSrc);
                                            if (res?.dataUrl) setBannerUrl(res.dataUrl);
                                        } catch {
                                            // Ignore
                                        }
                                    }}
                                    style={{ objectPosition: `50% ${doc.bannerPosY}%` }}
                                    className="h-full w-full select-none object-cover"
                                />
                            )}
                            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/65 to-transparent" />
                        </div>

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

            {/* Seamless Obsidian-style Live Preview + Caret-Synced Body */}
            <div
                className="mx-auto w-full max-w-4xl flex-1 px-6 py-5"
                onPaste={(e) => {
                    const view = cmViewRef.current;
                    const pos = view?.state.selection.main.from ?? docRef.current.body.length;
                    handleClipboardOrDroppedImage(e, pos);
                }}
                onContextMenu={(e) => {
                    const view = cmViewRef.current;
                    if (!view) return;
                    e.preventDefault();
                    const { from, to } = view.state.selection.main;
                    setMenu({
                        x: e.clientX,
                        y: e.clientY,
                        kind: 'body',
                        selStart: from,
                        selEnd: to,
                    });
                }}
            >
                <div ref={cmHostRef} className="min-h-[24rem]" />
            </div>

            {/* Context menu */}
            {menu &&
                createPortal(
                    <div
                        ref={menuRef}
                        onMouseDown={(e) => e.stopPropagation()}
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
                        ) : (
                            <>
                                {menu.selEnd > menu.selStart && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const text = doc.body.slice(menu.selStart, menu.selEnd);
                                            navigator.clipboard?.writeText(text);
                                            setMenu(null);
                                        }}
                                        className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                    >
                                        <Copy className="h-3.5 w-3.5" />
                                        Copy
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const text = (await navigator.clipboard?.readText()) ?? '';
                                        replaceBodyRange(menu.selStart, menu.selEnd, text);
                                        setMenu(null);
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <ClipboardPaste className="h-3.5 w-3.5" />
                                    Paste
                                </button>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const pos = menu.selStart;
                                        setMenu(null);
                                        const picked = await window.db.pickImageFile();
                                        if (picked) insertImageAt(picked, pos);
                                    }}
                                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 hover:bg-white/10"
                                >
                                    <ImagePlus className="h-3.5 w-3.5" />
                                    Add image
                                </button>
                                <div className="my-1 border-t border-white/10" />
                                <button
                                    type="button"
                                    onClick={() => {
                                        wrapSelection(menu.selStart, menu.selEnd, '**');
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
                                        wrapSelection(menu.selStart, menu.selEnd, '*');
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
                                        wrapSelection(menu.selStart, menu.selEnd, '<u>', '</u>');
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
                                                wrapSelection(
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
                                                wrapSelection(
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
                                            setHeadingAtCaret(menu.selStart, 1);
                                            setMenu(null);
                                        }}
                                        className="flex items-center justify-center gap-1 rounded py-1 hover:bg-white/10"
                                    >
                                        <Heading1 className="h-3.5 w-3.5" /> H1
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setHeadingAtCaret(menu.selStart, 2);
                                            setMenu(null);
                                        }}
                                        className="flex items-center justify-center gap-1 rounded py-1 hover:bg-white/10"
                                    >
                                        <Heading2 className="h-3.5 w-3.5" /> H2
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setHeadingAtCaret(menu.selStart, 3);
                                            setMenu(null);
                                        }}
                                        className="flex items-center justify-center gap-1 rounded py-1 hover:bg-white/10"
                                    >
                                        <Heading3 className="h-3.5 w-3.5" /> H3
                                    </button>
                                </div>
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
                                            const { selStart, selEnd } = linkPickerTarget;
                                            const selected = doc.body.slice(selStart, selEnd).trim();
                                            const label = selected || f.name.replace(/\.md$/i, '');
                                            replaceBodyRange(
                                                selStart,
                                                selEnd,
                                                `[${label}](${f.relativePath})`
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