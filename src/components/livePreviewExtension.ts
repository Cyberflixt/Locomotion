import {
    EditorState,
    RangeSetBuilder,
    StateField,
    type Extension,
} from '@codemirror/state';
import {
    Decoration,
    type DecorationSet,
    EditorView,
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

class ImageWidget extends WidgetType {
    constructor(
        readonly src: string,
        readonly alt: string,
        readonly resolveMediaUrl: (rawPath: string) => Promise<string | null>,
        readonly inline = false
    ) {
        super();
    }

    eq(other: ImageWidget) {
        return (
            this.src === other.src &&
            this.alt === other.alt &&
            this.inline === other.inline
        );
    }

    toDOM() {
        const wrap = document.createElement(this.inline ? 'span' : 'div');
        wrap.className = this.inline ? 'cm-lp-image-inline-wrap' : 'cm-lp-image-wrap';
        const img = document.createElement('img');
        img.alt = this.alt || this.src;
        img.className = this.inline ? 'cm-lp-image-inline' : 'cm-lp-image';
        wrap.appendChild(img);

        this.resolveMediaUrl(this.src).then((url) => {
            if (url) img.src = url;
        });

        return wrap;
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


class CodeBlockWidget extends WidgetType {
    private root: Root | null = null;

    constructor(readonly lang: string, readonly code: string, readonly from: number) {
        super();
    }

    eq(other: CodeBlockWidget) {
        return this.lang === other.lang && this.code === other.code && this.from === other.from;
    }

    toDOM(view: EditorView) {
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
                line.to,
                Decoration.replace({
                    widget: new ImageWidget(imgMatch[2].trim(), imgMatch[1], callbacks.resolveMediaUrl),
                    block: true,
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
                                    true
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
        '.cm-lp-h1': { fontSize: '1.65rem', fontWeight: '700', color: '#fff', lineHeight: '1.35' },
        '.cm-lp-h2': { fontSize: '1.35rem', fontWeight: '600', color: '#fff', lineHeight: '1.4' },
        '.cm-lp-h3': { fontSize: '1.15rem', fontWeight: '600', color: '#fff', lineHeight: '1.45' },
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
        '.cm-lp-image-wrap': {
            margin: '0.5rem 0',
        },
        '.cm-lp-image': {
            maxHeight: '24rem',
            maxWidth: '100%',
            borderRadius: '0.5rem',
            border: '1px solid rgba(255,255,255,0.1)',
            objectFit: 'contain',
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
        '.cm-lp-codeblock': {
            margin: '0.6rem 0',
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
            if (tr.docChanged || tr.selection) {
                return buildBlockDecorations(tr.state, callbacks);
            }
            return decos;
        },
        provide: (f) => EditorView.decorations.from(f),
    });

    const inlinePlugin = ViewPlugin.fromClass(
        class {
            decorations: DecorationSet;
            constructor(view: EditorView) {
                this.decorations = buildInlineDecorations(view, callbacks); // Expected 1 arguments, but got 2.
            }
            update(update: ViewUpdate) {
                if (update.docChanged || update.selectionSet || update.viewportChanged) {
                    this.decorations = buildInlineDecorations(update.view, callbacks); // Expected 1 arguments, but got 2.
                }
            }
        },
        { decorations: (v) => v.decorations }
    );

    const linkClickHandler = EditorView.domEventHandlers({
        mousedown(event) {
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
            return false;
        },
    });

    return [blockField, inlinePlugin, livePreviewTheme, linkClickHandler];
}
