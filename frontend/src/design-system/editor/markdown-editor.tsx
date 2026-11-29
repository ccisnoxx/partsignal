import { markdown } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { basicSetup, EditorView } from 'codemirror';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';

import { Button } from '@/design-system/primitives/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/design-system/primitives/tabs';
import { cn } from '@/shared/lib/utils';

const previewPlugins = [rehypeSanitize];
const blockedPreviewElements = ['img'] as const;

type MarkdownPreviewProps = {
  value: string;
  className?: string;
  ariaLabel?: string;
};

function MarkdownPreview({ ariaLabel = 'Markdown 预览', className, value }: MarkdownPreviewProps) {
  return (
    <article
      aria-label={ariaLabel}
      className={cn(
        'max-h-[38rem] min-h-72 min-w-0 overflow-auto p-6 text-[14px] leading-8 text-text-secondary',
        'focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50 focus-visible:outline-none',
        className,
      )}
      tabIndex={0}
    >
      <div className="max-w-[68ch]">
        <ReactMarkdown
          components={{
            a: ({ children, href, title }) => <a className="text-primary underline underline-offset-2" href={href} title={title}>{children}</a>,
            blockquote: ({ children }) => <blockquote className="my-4 border-l-2 border-info-border bg-surface-raised/60 py-1.5 pr-3 pl-4 text-text-secondary">{children}</blockquote>,
            code: ({ children }) => <code className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-xs text-text-primary">{children}</code>,
            h1: ({ children }) => <h1 className="mt-5 mb-3 text-xl font-semibold tracking-tight text-text-primary first:mt-0">{children}</h1>,
            h2: ({ children }) => <h2 className="mt-5 mb-2.5 text-[17px] font-semibold tracking-tight text-text-primary first:mt-0">{children}</h2>,
            h3: ({ children }) => <h3 className="mt-4 mb-2 text-sm font-semibold text-text-primary first:mt-0">{children}</h3>,
            li: ({ children }) => <li className="ml-5">{children}</li>,
            ol: ({ children }) => <ol className="my-3 list-decimal space-y-1.5">{children}</ol>,
            p: ({ children }) => <p className="my-3.5 first:mt-0 last:mb-0">{children}</p>,
            pre: ({ children }) => <pre className="my-4 overflow-x-auto rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised p-4 font-mono text-xs leading-6 text-text-primary">{children}</pre>,
            ul: ({ children }) => <ul className="my-3 list-disc space-y-1.5">{children}</ul>,
          }}
          disallowedElements={blockedPreviewElements}
          rehypePlugins={previewPlugins}
          skipHtml
        >
          {value}
        </ReactMarkdown>
      </div>
    </article>
  );
}

type CodeMirrorSurfaceProps = {
  ariaLabel: string;
  ariaDescribedBy?: string;
  ariaInvalid?: boolean;
  id?: string;
  onChange?: (value: string) => void;
  readOnly: boolean;
  value: string;
};

function CodeMirrorSurface({
  ariaDescribedBy,
  ariaInvalid,
  ariaLabel,
  id,
  onChange,
  readOnly,
  value,
}: CodeMirrorSurfaceProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const valueRef = useRef(value);
  const syncingRef = useRef(false);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    if (!hostRef.current) return;

    const view = new EditorView({
      doc: valueRef.current,
      extensions: [
        basicSetup,
        markdown(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          'aria-label': ariaLabel,
          ...(ariaDescribedBy ? { 'aria-describedby': ariaDescribedBy } : {}),
          ...(ariaInvalid ? { 'aria-invalid': 'true' } : {}),
          ...(id ? { id } : {}),
        }),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !syncingRef.current) {
            onChangeRef.current?.(update.state.doc.toString());
          }
        }),
        EditorView.theme({
          '&': {
            minHeight: '18rem',
            fontSize: '0.8125rem',
            backgroundColor: 'var(--surface-panel)',
            color: 'var(--text-primary)',
          },
          '.cm-content': {
            minHeight: '18rem',
            padding: '0.75rem 0',
            caretColor: 'var(--text-primary)',
          },
          '.cm-cursor, .cm-dropCursor': {
            borderLeftColor: 'var(--text-primary)',
          },
          '.cm-activeLine': {
            backgroundColor: 'color-mix(in srgb, var(--surface-raised) 65%, transparent)',
          },
          '.cm-activeLineGutter': {
            backgroundColor: 'var(--surface-raised)',
            color: 'var(--text-primary)',
          },
          '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
            backgroundColor: 'var(--surface-selected)',
          },
          '.cm-scroller': { maxHeight: '36rem', overflow: 'auto' },
          '.cm-gutters': {
            backgroundColor: 'var(--surface-raised)',
            color: 'var(--text-tertiary)',
            borderRight: '1px solid var(--border-subtle)',
          },
          '&.cm-focused': { outline: 'var(--focus-ring-width) solid var(--border-focus)', outlineOffset: '-3px' },
        }),
      ],
      parent: hostRef.current,
    });
    view.scrollDOM.tabIndex = 0;
    view.scrollDOM.setAttribute('aria-label', `${ariaLabel}滚动区域`);
    const focusEditor = (event: FocusEvent) => {
      if (event.target === view.scrollDOM) view.focus();
    };
    view.scrollDOM.addEventListener('focus', focusEditor);
    viewRef.current = view;
    return () => {
      view.scrollDOM.removeEventListener('focus', focusEditor);
      view.destroy();
      viewRef.current = null;
    };
  }, [ariaDescribedBy, ariaInvalid, ariaLabel, id, readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === value) return;
    syncingRef.current = true;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    syncingRef.current = false;
  }, [value]);

  return <div className="overflow-hidden rounded-b-lg bg-surface-panel [&_.cm-editor]:min-w-0" ref={hostRef} />;
}

type MarkdownEditorMode = 'edit' | 'split' | 'preview';

type MarkdownEditorConflict = {
  message: string;
  onReload: () => void;
};

type MarkdownEditorBaseProps = {
  value: string;
  ariaLabel: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  conflict?: MarkdownEditorConflict;
  defaultMode?: MarkdownEditorMode;
  id?: string;
  className?: string;
};

type MarkdownEditorProps = MarkdownEditorBaseProps & (
  | {
      onChange: (value: string) => void;
      readOnly?: false;
      dirty?: boolean;
      revision?: number;
    }
  | {
      onChange?: never;
      readOnly: true;
      dirty?: false;
      revision?: number;
    }
);

function MarkdownEditor({
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  ariaLabel,
  className,
  conflict,
  defaultMode = 'edit',
  dirty = false,
  id,
  onChange,
  readOnly = false,
  revision,
  value,
}: MarkdownEditorProps) {
  const [mode, setMode] = useState<MarkdownEditorMode>(defaultMode);
  const previewValue = useDeferredValue(value);
  const characters = [...value].length;
  const lines = value.split('\n').length;

  return (
    <section aria-label={ariaLabel} className={cn('min-w-0 overflow-hidden rounded-[var(--radius-panel)] border border-border-default bg-surface-panel', className)}>
      {conflict && (
        <div className="flex flex-col gap-3 border-b border-danger-border bg-danger-surface p-3.5 sm:flex-row sm:items-center sm:justify-between" role="alert">
          <div>
            <p className="font-medium text-danger">检测到 revision 冲突</p>
            <p className="mt-1 text-xs text-text-secondary">{conflict.message}</p>
          </div>
          <Button onClick={conflict.onReload} size="sm" type="button" variant="outline">重新加载最新版本</Button>
        </div>
      )}
      <Tabs
        onValueChange={(value) => {
          if (value === 'edit' || value === 'split' || value === 'preview') setMode(value);
        }}
        value={mode}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-surface-raised px-4 py-1.5">
          <TabsList aria-label="编辑模式" className="w-auto border-b-0" variant="line">
            <TabsTrigger className="py-2 text-xs text-text-secondary" value="edit">编辑</TabsTrigger>
            <TabsTrigger className="py-2 text-xs text-text-secondary" value="split">分屏</TabsTrigger>
            <TabsTrigger className="py-2 text-xs text-text-secondary" value="preview">预览</TabsTrigger>
          </TabsList>
          <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
            {readOnly && <span className="rounded-[5px] border border-border-subtle bg-neutral-surface px-2 py-0.5 text-[11px] text-text-secondary">只读快照</span>}
            {!readOnly && dirty && <span className="rounded-[5px] bg-warning-surface px-2 py-0.5 text-[11px] font-medium text-warning">未保存</span>}
            {!readOnly && !dirty && <span className="text-[11px] text-success">已同步</span>}
            {revision !== undefined && <span>Revision {revision}</span>}
            <span className="tabular-nums">{characters} 字符 · {lines} 行</span>
          </div>
        </div>
        <TabsContent className="mt-0" value="edit">
          <CodeMirrorSurface
            ariaDescribedBy={ariaDescribedBy}
            ariaInvalid={ariaInvalid}
            ariaLabel={ariaLabel}
            id={id}
            onChange={onChange}
            readOnly={readOnly}
            value={value}
          />
        </TabsContent>
        <TabsContent className="mt-0" value="preview">
          <MarkdownPreview value={previewValue} />
        </TabsContent>
        <TabsContent className="mt-0" value="split">
          <div className="grid min-w-0 divide-y divide-border-subtle lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            <CodeMirrorSurface
              ariaDescribedBy={ariaDescribedBy}
              ariaInvalid={ariaInvalid}
              ariaLabel={`${ariaLabel}分屏编辑`}
              onChange={onChange}
              readOnly={readOnly}
              value={value}
            />
            <MarkdownPreview ariaLabel={`${ariaLabel}分屏预览`} value={previewValue} />
          </div>
        </TabsContent>
      </Tabs>
    </section>
  );
}

export { MarkdownEditor, MarkdownPreview };
export type { MarkdownEditorConflict, MarkdownEditorMode, MarkdownEditorProps, MarkdownPreviewProps };
