import {
    EditorState,
    Prec,
    RangeSetBuilder,
    StateField,
    type Extension,
    Transaction,
} from '@codemirror/state';
import {
    Decoration,
    type DecorationSet,
    EditorView,
    keymap,
    ViewPlugin,
    type ViewUpdate,
    WidgetType,
} from '@codemirror/view';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Highlight, themes } from 'prism-react-renderer';



interface LivePreviewCallbacks {
    onOpenLink: (target: string) => void;
    resolveMediaUrl: (rawPath: string) => Promise<string | null>;
}

function selectionTouches(state: EditorState, from: number, to: number): boolean {
    for (const r of state.selection.ranges) {
        if (r.to >= from && r.from <= to) return true;
    }
    return false;
}

type ImageRenderMode = 'inline' | 'block-replace' | 'block-preview';

class ImageWidget extends WidgetType {
    private view: EditorView | null = null;
    private resizeObserver: ResizeObserver | null = null;

    constructor(
        readonly src: string,
        readonly alt: string,
        readonly resolveMediaUrl: (rawPath: string) => Promise<string | null>,
        readonly mode: ImageRenderMode = 'inline'
    ) {
        super();
    }

    eq(other: ImageWidget) {
        return (
            this.src === other.src &&
            this.alt === other.alt &&
            this.mode === other.mode
        );
    }

    get estimatedHeight(): number {
        return -1;
    }

    toDOM(view?: EditorView) {
        if (view) this.view = view;

        const isInline = this.mode === 'inline';
        const wrap = document.createElement(isInline ? 'span' : 'div');
        wrap.className = isInline ? 'cm-lp-image-inline-wrap' : 'cm-lp-image-wrap';

        const img = document.createElement('img');
        img.alt = this.alt || this.src;
        img.className = isInline ? 'cm-lp-image-inline' : 'cm-lp-image';

        let measureId = 0;
        const scheduleMeasure = () => {
            const id = ++measureId;
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    if (id !== measureId || !img.isConnected || !this.view?.dom.isConnected) return;
                    this.view.requestMeasure();
                });
            });
        };

        if (!isInline && typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => {
                scheduleMeasure();
            });
            this.resizeObserver.observe(wrap);
        }

        img.addEventListener('load', scheduleMeasure);
        wrap.appendChild(img);

        this.resolveMediaUrl(this.src).then((url) => {
            if (!url || !img.isConnected) return;
            img.src = url;
            if (typeof img.decode === 'function') {
                img.decode().then(scheduleMeasure, scheduleMeasure);
            } else if (img.complete) {
                scheduleMeasure();
            }
        });

        return wrap;
    }

    destroy() {
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.view = null;
    }

    ignoreEvent() {
        return false;
    }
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

function collectBlockRanges(state: EditorState): Array<{ from: number; to: number }> {
    const ranges: Array<{ from: number; to: number }> = [];
    const doc = state.doc;
    let i = 1;

    while (i <= doc.lines) {
        const line = doc.line(i);
        const trimmed = line.text.trimStart();

        if (trimmed.startsWith('```')) {
            for (let j = i + 1; j <= doc.lines; j++) {
                if (doc.line(j).text.trimStart().startsWith('```')) {
                    ranges.push({ from: line.from, to: doc.line(j).to });
                    i = j + 1;
                    break;
                }
            }
            if (ranges.length && ranges[ranges.length - 1].from === line.from) continue;
        }

        i += 1;
    }

    return ranges;
}

function collectImageRanges(state: EditorState): Array<{ from: number; to: number }> {
    const ranges: Array<{ from: number; to: number }> = [];
    const doc = state.doc;

    for (let i = 1; i <= doc.lines; i++) {
        const line = doc.line(i);
        if (/^!\[([^\]]*)\]\(([^)]+)\)$/.test(line.text.trim())) {
            ranges.push({ from: line.from, to: line.to });
        }
    }

    return ranges;
}

function selectionBlockStateChanged(
    oldState: EditorState,
    newState: EditorState
): boolean {
    const ranges = [
        ...collectBlockRanges(newState),
        ...collectImageRanges(newState),
    ];
    for (const r of ranges) {
        if (
            selectionTouches(oldState, r.from, r.to) !==
            selectionTouches(newState, r.from, r.to)
        ) {
            return true;
        }
    }
    return false;
}

function collectCodeBlockRanges(state: EditorState): Array<{ from: number; to: number }> {
    return collectBlockRanges(state);
}

class CodeBlockWidget extends WidgetType {
    private root: Root | null = null;
    private view: EditorView | null = null;
    private resizeObserver: ResizeObserver | null = null;

    constructor(readonly lang: string, readonly code: string, readonly from: number) {
        super();
    }

    eq(other: CodeBlockWidget) {
        return this.lang === other.lang && this.code === other.code && this.from === other.from;
    }

    toDOM(view: EditorView) {
        this.view = view;
        const container = document.createElement('div');
        container.className = 'cm-lp-codeblock';

        const header = document.createElement('div');
        header.className = 'cm-lp-codeblock-header';

        const langSpan = document.createElement('span');
        langSpan.textContent = this.lang || 'code';
        header.appendChild(langSpan);

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'cm-lp-codeblock-copy';
        copyBtn.textContent = 'Copy';
        copyBtn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            navigator.clipboard?.writeText(this.code);
            copyBtn.textContent = 'Copied';
            window.setTimeout(() => {
                copyBtn.textContent = 'Copy';
            }, 1400);
        });
        header.appendChild(copyBtn);

        const bodyMount = document.createElement('div');
        container.appendChild(header);
        container.appendChild(bodyMount);

        let measureId = 0;
        const scheduleMeasure = () => {
            const id = ++measureId;
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    if (id !== measureId || !container.isConnected || !this.view?.dom.isConnected) return;
                    this.view.requestMeasure();
                });
            });
        };

        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => {
                scheduleMeasure();
            });
            this.resizeObserver.observe(container);
        }

        const language = normalizeFenceLang(this.lang);
        this.root = createRoot(bodyMount);
        this.root.render(
            React.createElement(Highlight, {
                code: this.code,
                language,
                theme: themes.vsDark,
                children: ({ className, style, tokens, getLineProps, getTokenProps }) =>
                    React.createElement(
                        'pre',
                        {
                            className: `${className} cm-lp-codeblock-pre`,
                            style: { ...style, backgroundColor: 'transparent', margin: 0 },
                        },
                        tokens.map((line, i) =>
                            React.createElement(
                                'div',
                                { key: i, ...getLineProps({ line }) },
                                line.length === 0
                                    ? React.createElement('span', null, '\u00a0')
                                    : line.map((token, key) =>
                                          React.createElement('span', {
                                              key,
                                              ...getTokenProps({ token }),
                                          })
                                      )
                            )
                        )
                    ),
            })
        );
        requestAnimationFrame(() => {
            if (container.isConnected && this.view?.dom.isConnected) {
                this.view.requestMeasure();
            }
        });
        scheduleMeasure();

        container.addEventListener('mousedown', (e) => {
            if (e.target === copyBtn) return;
            e.preventDefault();
            const targetPos = Math.min(this.from + 4, view.state.doc.length);
            view.dispatch({
                selection: { anchor: targetPos },
                scrollIntoView: true,
            });
            view.focus();
        });

        return container;
    }

    destroy() {
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.view = null;
        const root = this.root;
        this.root = null;
        if (root) {
            queueMicrotask(() => root.unmount());
        }
    }

    ignoreEvent(e: Event) {
        return e.type === 'mousedown';
    }
}

function buildBlockDecorations(
    state: EditorState,
    callbacks: LivePreviewCallbacks
): DecorationSet {
    const builder = new RangeSetBuilder<Decoration>();
    const doc = state.doc;
    let i = 1;

    while (i <= doc.lines) {
        const line = doc.line(i);
        const trimmed = line.text.trimStart();

        // Fenced code block: ```lang ... ```
        if (trimmed.startsWith('```')) {
            const lang = trimmed.slice(3).trim();
            let closeLineNo = -1;
            for (let j = i + 1; j <= doc.lines; j++) {
                if (doc.line(j).text.trimStart().startsWith('```')) {
                    closeLineNo = j;
                    break;
                }
            }
            if (closeLineNo !== -1) {
                const closeLine = doc.line(closeLineNo);
                const from = line.from;
                const to = closeLine.to;

                if (!selectionTouches(state, from, to)) {
                    const code =
                        closeLineNo > i + 1
                            ? doc.sliceString(line.to + 1, closeLine.from - 1)
                            : '';
                    builder.add(
                        from,
                        to,
                        Decoration.replace({
                            widget: new CodeBlockWidget(lang, code, from),
                            block: true,
                        })
                    );
                }
                i = closeLineNo + 1;
                continue;
            }
        }
        
        // Standalone image line: ![alt](src)
        const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line.text.trim());
        if (imgMatch && !selectionTouches(state, line.from, line.to)) {
            builder.add(
                line.from,
                line.from,
                Decoration.line({ class: 'cm-lp-image-source-collapsed' })
            );
            builder.add(
                line.to,
                line.to,
                Decoration.widget({
                    widget: new ImageWidget(
                        imgMatch[2].trim(),
                        imgMatch[1],
                        callbacks.resolveMediaUrl,
                        'block-preview'
                    ),
                    block: true,
                    side: 1,
                })
            );
        }

        i += 1;
    }

    return builder.finish();
}

const INLINE_RE =
    /(!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|\[\[[^\]]+\]\]|<mark\b[^>]*style="background-color:\s*([^";]+)[^"]*"[^>]*>([\s\S]*?)<\/mark>|<span\b[^>]*style="color:\s*([^";]+)[^"]*"[^>]*>([\s\S]*?)<\/span>|<u>([\s\S]*?)<\/u>|\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/gi;

function buildInlineDecorations(
    view: EditorView,
    callbacks: LivePreviewCallbacks
): DecorationSet {
    const { state } = view;
    const decos: Array<{ from: number; to: number; value: Decoration }> = [];
    const hide = Decoration.replace({});

    for (const { from, to } of view.visibleRanges) {
        let pos = from;
        while (pos <= to) {
            const line = state.doc.lineAt(pos);
            const text = line.text;

            // Standalone image lines are handled as block widgets in buildBlockDecorations
            if (/^!\[([^\]]*)\]\(([^)]+)\)$/.test(text.trim())) {
                if (line.to >= to) break;
                pos = line.to + 1;
                continue;
            }

            // Headings (#, ##, ###)
            const hMatch = /^(#{1,3})(\s+)/.exec(text);
            if (hMatch) {
                const level = hMatch[1].length;
                decos.push({
                    from: line.from,
                    to: line.from,
                    value: Decoration.line({ class: `cm-lp-h${level}` }),
                });
                const prefixEnd = line.from + hMatch[0].length;
                if (!selectionTouches(state, line.from, prefixEnd)) {
                    decos.push({ from: line.from, to: prefixEnd, value: hide });
                }
            }

            // Inline tokens
            INLINE_RE.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = INLINE_RE.exec(text)) !== null) {
                const raw = m[0];
                const tFrom = line.from + m.index;
                const tTo = tFrom + raw.length;
                const reveal = selectionTouches(state, tFrom, tTo);

                const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(raw);
                if (imgMatch) {
                    if (!reveal) {
                        decos.push({
                            from: tFrom,
                            to: tTo,
                            value: Decoration.replace({
                                widget: new ImageWidget(
                                    imgMatch[2].trim(),
                                    imgMatch[1],
                                    callbacks.resolveMediaUrl,
                                    'inline'
                                ),
                            }),
                        });
                    }
                    continue;
                }

                const mdLink = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(raw);
                const wikiLink = /^\[\[([^\]]+)\]\]$/.exec(raw);
                const markMatch =
                    /^<mark\b[^>]*style="background-color:\s*([^";]+)[^"]*"[^>]*>([\s\S]*?)<\/mark>$/i.exec(raw);
                const spanMatch =
                    /^<span\b[^>]*style="color:\s*([^";]+)[^"]*"[^>]*>([\s\S]*?)<\/span>$/i.exec(raw);
                const uMatch = /^<u>([\s\S]*?)<\/u>$/i.exec(raw);

                if (mdLink) {
                    const labelFrom = tFrom + 1;
                    const labelTo = labelFrom + mdLink[1].length;
                    if (!reveal) {
                        decos.push({ from: tFrom, to: labelFrom, value: hide });
                        decos.push({ from: labelTo, to: tTo, value: hide });
                    }
                    decos.push({
                        from: labelFrom,
                        to: labelTo,
                        value: Decoration.mark({
                            class: 'cm-lp-link',
                            attributes: { 'data-link-target': mdLink[2].trim() },
                        }),
                    });
                } else if (wikiLink) {
                    const labelFrom = tFrom + 2;
                    const labelTo = tTo - 2;
                    if (!reveal) {
                        decos.push({ from: tFrom, to: labelFrom, value: hide });
                        decos.push({ from: labelTo, to: tTo, value: hide });
                    }
                    decos.push({
                        from: labelFrom,
                        to: labelTo,
                        value: Decoration.mark({
                            class: 'cm-lp-link',
                            attributes: { 'data-link-target': wikiLink[1].trim() },
                        }),
                    });
                } else if (markMatch) {
                    const openEnd = tFrom + raw.indexOf('>') + 1;
                    const closeStart = tTo - '</mark>'.length;
                    if (!reveal) {
                        decos.push({ from: tFrom, to: openEnd, value: hide });
                        decos.push({ from: closeStart, to: tTo, value: hide });
                    }
                    decos.push({
                        from: openEnd,
                        to: closeStart,
                        value: Decoration.mark({
                            class: 'cm-lp-highlight',
                            attributes: { style: `background-color: ${markMatch[1]}` },
                        }),
                    });
                } else if (spanMatch) {
                    const openEnd = tFrom + raw.indexOf('>') + 1;
                    const closeStart = tTo - '</span>'.length;
                    if (!reveal) {
                        decos.push({ from: tFrom, to: openEnd, value: hide });
                        decos.push({ from: closeStart, to: tTo, value: hide });
                    }
                    decos.push({
                        from: openEnd,
                        to: closeStart,
                        value: Decoration.mark({
                            attributes: { style: `color: ${spanMatch[1]}` },
                        }),
                    });
                } else if (uMatch) {
                    const innerFrom = tFrom + 3;
                    const innerTo = tTo - 4;
                    if (!reveal) {
                        decos.push({ from: tFrom, to: innerFrom, value: hide });
                        decos.push({ from: innerTo, to: tTo, value: hide });
                    }
                    decos.push({
                        from: innerFrom,
                        to: innerTo,
                        value: Decoration.mark({ class: 'cm-lp-underline' }),
                    });
                } else if (raw.startsWith('***') && raw.endsWith('***') && raw.length > 6) {
                    const innerFrom = tFrom + 3;
                    const innerTo = tTo - 3;
                    if (!reveal) {
                        decos.push({ from: tFrom, to: innerFrom, value: hide });
                        decos.push({ from: innerTo, to: tTo, value: hide });
                    }
                    decos.push({
                        from: innerFrom,
                        to: innerTo,
                        value: Decoration.mark({ class: 'cm-lp-bold cm-lp-italic' }),
                    });
                } else if (raw.startsWith('**') && raw.endsWith('**') && raw.length > 4) {
                    const innerFrom = tFrom + 2;
                    const innerTo = tTo - 2;
                    if (!reveal) {
                        decos.push({ from: tFrom, to: innerFrom, value: hide });
                        decos.push({ from: innerTo, to: tTo, value: hide });
                    }
                    decos.push({
                        from: innerFrom,
                        to: innerTo,
                        value: Decoration.mark({ class: 'cm-lp-bold' }),
                    });
                } else if (raw.startsWith('*') && raw.endsWith('*') && raw.length > 2) {
                    const innerFrom = tFrom + 1;
                    const innerTo = tTo - 1;
                    if (!reveal) {
                        decos.push({ from: tFrom, to: innerFrom, value: hide });
                        decos.push({ from: innerTo, to: tTo, value: hide });
                    }
                    decos.push({
                        from: innerFrom,
                        to: innerTo,
                        value: Decoration.mark({ class: 'cm-lp-italic' }),
                    });
                }
            }

            if (line.to >= to) break;
            pos = line.to + 1;
        }
    }

    decos.sort((a, b) => a.from - b.from || a.to - b.to);
    return Decoration.set(
        decos.map((d) => d.value.range(d.from, d.to)),
        false
    );
}

const livePreviewTheme = EditorView.theme(
    {
        '&': {
            backgroundColor: 'transparent',
            color: '#e5e5e5',
            fontFamily: 'inherit',
            fontSize: '0.9375rem',
        },
        '.cm-scroller': {
            fontFamily: 'inherit',
            lineHeight: '1.65',
            overflow: 'visible',
        },
        '.cm-content': {
            padding: '0.5rem 0',
            caretColor: '#38bdf8',
        },
        '.cm-focused': {
            outline: 'none',
        },
        '.cm-line': {
            padding: '1px 0',
        },
        '.cm-selectionBackground': {
            backgroundColor: 'rgba(56, 189, 248, 0.25) !important',
        },
        '.cm-lp-h1': { fontSize: '1.65rem', fontWeight: '700', color: '#fff', lineHeight: '2.25rem' },
        '.cm-lp-h2': { fontSize: '1.35rem', fontWeight: '600', color: '#fff', lineHeight: '1.9rem' },
        '.cm-lp-h3': { fontSize: '1.15rem', fontWeight: '600', color: '#fff', lineHeight: '1.65rem' },
        '.cm-lp-bold': { fontWeight: '700', color: '#fff' },
        '.cm-lp-italic': { fontStyle: 'italic' },
        '.cm-lp-underline': { textDecoration: 'underline' },
        '.cm-lp-highlight': { borderRadius: '3px', padding: '0 2px', color: '#0a0a0a' },
        '.cm-lp-link': {
            color: '#7dd3fc',
            backgroundColor: 'rgba(14, 165, 233, 0.15)',
            borderRadius: '3px',
            padding: '0 3px',
            textDecoration: 'underline',
            textDecorationColor: 'rgba(56, 189, 248, 0.6)',
            cursor: 'pointer',
        },
       '.cm-lp-image-inline-wrap': {
            display: 'inline-block',
            verticalAlign: 'middle',
            margin: '0 0.25rem',
        },
        '.cm-lp-image-inline': {
            maxHeight: '6rem',
            maxWidth: '14rem',
            borderRadius: '0.375rem',
            border: '1px solid rgba(255,255,255,0.1)',
            objectFit: 'contain',
            verticalAlign: 'middle',
        },
        '.cm-lp-image-source-collapsed': {
            fontSize: '0',
            lineHeight: '0',
            height: '0',
            padding: '0 !important',
            margin: '0 !important',
            overflow: 'hidden',
        },
        '.cm-lp-image-wrap': {
            display: 'block',
            margin: '0',
            overflow: 'hidden',
        },
        '.cm-lp-image': {
            display: 'block',
            width: 'auto',
            height: 'auto',
            maxWidth: '100%',
            maxHeight: '24rem',
            borderRadius: '0.5rem',
            border: '1px solid rgba(255,255,255,0.1)',
            objectFit: 'contain',
        },
        '.cm-lp-codeblock': {
            margin: '0', // was '0.6rem 0'
            borderRadius: '0.5rem',
            border: '1px solid rgba(255,255,255,0.1)',
            backgroundColor: '#111215',
            overflow: 'hidden',
            minWidth: '0',
        },
        '.cm-lp-codeblock-header': {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0.25rem 0.75rem',
            backgroundColor: '#17181c',
            borderBottom: '1px solid rgba(255,255,255,0.07)',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '0.7rem',
            color: '#d4d4d4',
        },
        '.cm-lp-codeblock-copy': {
            background: 'transparent',
            border: 'none',
            color: '#a3a3a3',
            cursor: 'pointer',
            fontSize: '0.7rem',
            padding: '2px 6px',
            borderRadius: '4px',
        },
        '.cm-lp-codeblock-copy:hover': {
            backgroundColor: 'rgba(255,255,255,0.1)',
            color: '#fff',
        },
       '.cm-lp-codeblock-pre': {
            margin: '0',
            padding: '0.65rem 0.9rem',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '0.8125rem',
            lineHeight: '1.55',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            wordBreak: 'break-word',
            color: '#e5e5e5',
        },
    },
    { dark: true }
);

export function createLivePreviewExtension(callbacks: LivePreviewCallbacks): Extension {
    const blockField = StateField.define<DecorationSet>({
        create(state) {
            return buildBlockDecorations(state, callbacks);
        },
        update(decos, tr) {
            if (tr.docChanged || (tr.selection && selectionBlockStateChanged(tr.startState, tr.state))) {
                return buildBlockDecorations(tr.state, callbacks);
            }
            return decos.map(tr.changes);
        },
        provide: (f) => EditorView.decorations.from(f),
    });

    const debugMove = EditorView.updateListener.of((update) => {
        if (!update.selectionSet || update.docChanged) return;
        const prev = update.startState.selection.main.head;
        const next = update.state.selection.main.head;
        if (prev === 219 || Math.abs(next - prev) > 80) {
            const events = update.transactions.map((tr) => tr.annotation(Transaction.userEvent));
            const prevCoords = update.view.coordsAtPos(prev);
            const nextCoords = update.view.coordsAtPos(next);
            //(window as unknown as { debugLog?: { log: (...a: unknown[]) => void } })
            //    .debugLog?.log('BIG_JUMP', { prev, next, events, prevCoords, nextCoords });
        }
    });

    let lastStableScrollTop: number | null = null;
    const getScrollerScrollTop = (scroller: HTMLElement | null): number | null => {
        if (!scroller) return null;
        if (scroller.scrollTop > 0) return scroller.scrollTop;
        const attr = scroller.dataset.lastScrollTop;
        if (attr !== undefined) {
            const parsed = Number(attr);
            if (Number.isFinite(parsed) && parsed > 0) return parsed;
        }
        return lastStableScrollTop ?? scroller.scrollTop;
    };

    const scrollTracker = EditorView.updateListener.of((update) => {
        if (guardingSelection) return;
        const scroller = update.view.dom.closest('.overflow-y-auto') as HTMLElement | null;
        if (!scroller) return;

        const currentTop = scroller.scrollTop;
        if (!update.selectionSet || update.docChanged) {
            if (currentTop > 0 || lastStableScrollTop === null) {
                lastStableScrollTop = currentTop;
                scroller.dataset.lastScrollTop = String(currentTop);
            }
            return;
        }

        const prevHead = Math.min(update.startState.selection.main.head, update.state.doc.length);
        const nextHead = update.state.selection.main.head;
        const prevLineNo = update.state.doc.lineAt(prevHead).number;
        const nextLineNo = update.state.doc.lineAt(nextHead).number;
        if (Math.abs(prevLineNo - nextLineNo) <= 1 && (currentTop > 0 || lastStableScrollTop === null)) {
            lastStableScrollTop = currentTop;
            scroller.dataset.lastScrollTop = String(currentTop);
        }
    });

    let guardingSelection = false;

    const selectionGuard = EditorView.updateListener.of((update) => {
        if (guardingSelection || update.docChanged || !update.selectionSet) return;

        const isPointerMove = update.transactions.some((tr) =>
            tr.isUserEvent('select.pointer')
        );
        if (isPointerMove) return;

        const isKeyboardOrMove = update.transactions.some((tr) => {
            const ev = tr.annotation(Transaction.userEvent);
            return (
                ev === 'select.byKeyboard' ||
                ev === 'select.move' ||
                ev === 'select'
            );
        });
        if (!isKeyboardOrMove) return;

        const { state, startState, view } = update;
        const main = state.selection.main;
        const prevMain = startState.selection.main;
        if (!main.empty || !prevMain.empty) return;

        const head = main.head;
        const prevHead = Math.min(prevMain.head, state.doc.length);
        const line = state.doc.lineAt(head);
        const prevLine = state.doc.lineAt(prevHead);

        const imageRanges = collectImageRanges(state);
        const codeBlockRanges = collectCodeBlockRanges(state);
        const blockRanges = [...imageRanges, ...codeBlockRanges];

        // Do not hijack when the user is already on/touching an image or code block to edit it.
        if (blockRanges.some((r) => selectionTouches(state, r.from, r.to))) {
            return;
        }

        let target: number | null = null;
        let isBigJumpRescue = false;

        // 1. Rescue upward moveVertically teleports that skip past an image or code block
        if (prevLine.number - line.number > 1) {
            const spanFrom = Math.min(prevLine.from, line.from);
            const spanTo = Math.max(prevLine.to, line.to);
            const crossedBlock = blockRanges.some(
                (r) => r.to >= spanFrom && r.from <= spanTo
            );

            if (crossedBlock) {
                isBigJumpRescue = true;
                let rescueLineNo = Math.max(1, prevLine.number - 1);
                while (rescueLineNo > 1) {
                    const candidate = state.doc.line(rescueLineNo);
                    const isCollapsedLine = blockRanges.some(
                        (r) => candidate.from >= r.from && candidate.to <= r.to
                    );
                    if (!isCollapsedLine) break;
                    rescueLineNo -= 1;
                }
                const rescueLine = state.doc.line(rescueLineNo);
                const prevColOffset = Math.max(0, prevHead - prevLine.from);
                target = rescueLine.from + Math.min(prevColOffset, rescueLine.length);
            }
        }

        // 2. Clamp if a move lands inside a collapsed block range
        if (target === null) {
            const dir: -1 | 1 = head < prevHead ? -1 : 1;
            const ranges = collectBlockRanges(state);
            const hit = ranges.find((r) => head >= r.from && head <= r.to);
            if (hit) {
                target =
                    dir < 0
                        ? Math.max(0, hit.from - 1)
                        : Math.min(state.doc.length, hit.to);
            }
        }

        if (target === null || target === head) return;

        // Capture the outer overflow-y-auto scroller position before CM6's jump settles
        const scroller = view.dom.closest('.overflow-y-auto') as HTMLElement | null;
        const savedScrollTop = isBigJumpRescue ? getScrollerScrollTop(scroller) : null;

        guardingSelection = true;
        const nextAnchor = target;
        queueMicrotask(() => {
            try {
                if (!view.dom.isConnected) return;
                view.dispatch({
                    selection: { anchor: nextAnchor },
                    scrollIntoView: false,
                });
                if (scroller && savedScrollTop !== null && isBigJumpRescue) {
                    scroller.scrollTop = savedScrollTop;
                    requestAnimationFrame(() => {
                        if (scroller.isConnected) scroller.scrollTop = savedScrollTop;
                        requestAnimationFrame(() => {
                            if (scroller.isConnected) scroller.scrollTop = savedScrollTop;
                        });
                    });
                }
            } finally {
                guardingSelection = false;
            }
        });
    });

    const inlinePlugin = ViewPlugin.fromClass(
        class {
            decorations: DecorationSet;
            constructor(view: EditorView) {
                this.decorations = buildInlineDecorations(view, callbacks);
            }
            update(update: ViewUpdate) {
                if (update.docChanged || update.selectionSet || update.viewportChanged) {
                    this.decorations = buildInlineDecorations(update.view, callbacks);
                }
            }
        },
        { decorations: (v) => v.decorations }
    );

    const linkClickHandler = EditorView.domEventHandlers({
        mousedown(event, view) {
            const target = event.target as HTMLElement | null;
            const linkEl = target?.closest?.('[data-link-target]') as HTMLElement | null;
            if (linkEl && (event.metaKey || event.ctrlKey || event.button === 0)) {
                const dest = linkEl.getAttribute('data-link-target');
                if (dest && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    callbacks.onOpenLink(dest);
                    return true;
                }
            }

            if (event.button === 0) {
                view.requestMeasure();
                const hitPos = view.posAtCoords({ x: event.clientX, y: event.clientY });
                const hitCoords = hitPos !== null ? view.coordsAtPos(hitPos) : null;
                /*(window as unknown as { debugLog?: { log: (...a: unknown[]) => void } })
                    .debugLog?.log('CLICK_HIT', {
                        clientY: event.clientY,
                        hitPos,
                        hitTop: hitCoords?.top ?? null,
                        deltaY: hitCoords ? event.clientY - hitCoords.top : null,
                    });*/
            }
            return false;
        },
    });

    const resolveDownEntryAnchor = (
        state: EditorState,
        head: number,
        line: ReturnType<EditorState['doc']['lineAt']>,
        targetBlock: { from: number; to: number },
        codeBlockRanges: Array<{ from: number; to: number }>
    ): number => {
        const isCodeBlock = codeBlockRanges.some(
            (r) => r.from === targetBlock.from && r.to === targetBlock.to
        );
        if (!isCodeBlock) return targetBlock.from;

        const firstLine = state.doc.lineAt(targetBlock.from);
        const colOffset = Math.max(0, head - line.from);
        return firstLine.from + Math.min(colOffset, firstLine.length);
    };

    const enterBlockOnArrowKey = Prec.high(
        keymap.of([
            {
                key: 'ArrowDown',
                run(view) {
                    const { state } = view;
                    const main = state.selection.main;
                    if (!main.empty) return false;

                    const head = main.head;
                    const line = state.doc.lineAt(head);
                    if (line.number >= state.doc.lines) return false;

                    const imageRanges = collectImageRanges(state);
                    const codeBlockRanges = collectCodeBlockRanges(state);
                    const targets = [...imageRanges, ...codeBlockRanges];

                    // Already inside a block: let CM6 step through every (wrapped) line normally.
                    const currentBlock = targets.find((r) => head >= r.from && head <= r.to);
                    if (currentBlock) {
                        const nextLine = state.doc.line(line.number + 1);
                        const isClosingFence = line.to === currentBlock.to;
                        const nextBlock = targets.find(
                            (r) =>
                                r.from !== currentBlock.from &&
                                nextLine.from >= r.from &&
                                nextLine.from <= r.to
                        );
                        // Adjacent code blocks: step cleanly into the next block's opening fence.
                        if (isClosingFence && nextBlock) {
                            const anchor = resolveDownEntryAnchor(
                                state,
                                head,
                                line,
                                nextBlock,
                                codeBlockRanges
                            );
                            const scroller = view.dom.closest('.overflow-y-auto') as HTMLElement | null;
                            const beforeTop = scroller?.scrollTop ?? null;
                            guardingSelection = true;
                            try {
                                view.dispatch({
                                    selection: { anchor },
                                    scrollIntoView: false,
                                    userEvent: 'select.byKeyboard',
                                });
                                view.focus();
                                if (scroller && beforeTop !== null) scroller.scrollTop = beforeTop;
                            } finally {
                                queueMicrotask(() => {
                                    guardingSelection = false;
                                });
                            }
                            return true;
                        }
                        return false;
                    }

                    const nextLine = state.doc.line(line.number + 1);
                    const targetBlock = targets.find(
                        (r) =>
                            !selectionTouches(state, r.from, r.to) &&
                            nextLine.from >= r.from &&
                            nextLine.from <= r.to
                    );
                    if (!targetBlock) return false;

                    const curCoords = view.coordsAtPos(head);
                    const lineEndCoords = view.coordsAtPos(line.to);
                    if (
                        curCoords &&
                        lineEndCoords &&
                        Math.abs(curCoords.top - lineEndCoords.top) > 24
                    ) {
                        return false;
                    }

                    const anchor = resolveDownEntryAnchor(
                        state,
                        head,
                        line,
                        targetBlock,
                        codeBlockRanges
                    );
                    const scroller = view.dom.closest('.overflow-y-auto') as HTMLElement | null;
                    const beforeTop = scroller?.scrollTop ?? null;

                    guardingSelection = true;
                    try {
                        view.dispatch({
                            selection: { anchor },
                            scrollIntoView: false,
                            userEvent: 'select.byKeyboard',
                        });
                        view.focus();
                        if (scroller && beforeTop !== null) {
                            scroller.scrollTop = beforeTop;
                        }
                    } finally {
                        queueMicrotask(() => {
                            guardingSelection = false;
                        });
                    }
                    return true;
                },
            },
            {
                key: 'ArrowUp',
                run(view) {
                    const { state } = view;
                    const main = state.selection.main;
                    if (!main.empty) return false;

                    const head = main.head;
                    const line = state.doc.lineAt(head);
                    if (line.number <= 1) return false;

                    const targets = [
                        ...collectImageRanges(state),
                        ...collectCodeBlockRanges(state),
                    ];

                    const currentBlock = targets.find((r) => head >= r.from && head <= r.to);
                    if (currentBlock) {
                        const isOpeningFence = line.from === currentBlock.from;
                        const prevLine = state.doc.line(line.number - 1);
                        const prevBlock = targets.find(
                            (r) =>
                                r.to !== currentBlock.to &&
                                ((prevLine.to >= r.from && prevLine.to <= r.to) ||
                                    (prevLine.from >= r.from && prevLine.from <= r.to))
                        );

                        // Adjacent blocks: step cleanly to the end of the previous block instead of skipping it.
                        if (isOpeningFence && prevBlock) {
                            const scroller = view.dom.closest('.overflow-y-auto') as HTMLElement | null;
                            const beforeTop = scroller?.scrollTop ?? null;
                            guardingSelection = true;
                            try {
                                view.dispatch({
                                    selection: { anchor: prevBlock.to },
                                    scrollIntoView: false,
                                    userEvent: 'select.byKeyboard',
                                });
                                view.focus();
                                if (scroller && beforeTop !== null) scroller.scrollTop = beforeTop;
                            } finally {
                                queueMicrotask(() => {
                                    guardingSelection = false;
                                });
                            }
                            return true;
                        }
                        return false;
                    }

                    const prevLine = state.doc.line(line.number - 1);
                    const targetBlock = targets.find(
                        (r) =>
                            !selectionTouches(state, r.from, r.to) &&
                            ((prevLine.to >= r.from && prevLine.to <= r.to) ||
                                (prevLine.from >= r.from && prevLine.from <= r.to))
                    );
                    if (!targetBlock) return false;

                    const curCoords = view.coordsAtPos(head);
                    const lineStartCoords = view.coordsAtPos(line.from);
                    if (
                        curCoords &&
                        lineStartCoords &&
                        Math.abs(curCoords.top - lineStartCoords.top) > 24
                    ) {
                        return false;
                    }

                    const scroller = view.dom.closest('.overflow-y-auto') as HTMLElement | null;
                    const beforeTop = scroller?.scrollTop ?? null;

                    guardingSelection = true;
                    try {
                        view.dispatch({
                            selection: { anchor: targetBlock.to },
                            scrollIntoView: false,
                            userEvent: 'select.byKeyboard',
                        });
                        view.focus();
                        if (scroller && beforeTop !== null) {
                            scroller.scrollTop = beforeTop;
                        }
                    } finally {
                        queueMicrotask(() => {
                            guardingSelection = false;
                        });
                    }
                    return true;
                },
            },
        ])
    );

    return [
        blockField,
        inlinePlugin,
        livePreviewTheme,
        linkClickHandler,
        selectionGuard,
        debugMove,
        scrollTracker,
        enterBlockOnArrowKey,
    ];
}
