import { forwardRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LiveMarkdown, type LiveMarkdownHandle, type LiveMarkdownProps } from './react.tsx';
import { StaticMarkdown, type PreviewOptions } from './static.ts';
import type { LiveMarkdownOptions } from './live.ts';

export interface PreviewEditorProps extends Omit<LiveMarkdownProps, 'options'> {
  preview: PreviewOptions;
  options?: Omit<LiveMarkdownOptions, 'tokens' | 'tables' | 'images' | 'phrases'>;
  acceptImage?: (file: File) => boolean;
}

/** Порталы сохраняют провайдеры приложения и обновляют виджеты без отдельного корня React на каждый токен. */
export const PreviewEditor = forwardRef<LiveMarkdownHandle, PreviewEditorProps>(function PreviewEditor(
  { preview, options, acceptImage, ...props },
  ref,
) {
  type Widget = { dom: HTMLElement; id: number; render: (settings: PreviewOptions) => ReactNode };
  const [widgets, setWidgets] = useState<Widget[]>([]);
  // Как у LiveMarkdown, правила распознавания читаются один раз. Содержимое порталов обновляется с props.
  const [live] = useState<LiveMarkdownOptions>(() => {
    const active = new Map<HTMLElement, Widget>();
    let scheduled = false,
      id = 0;
    function update() {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        setWidgets([...active.values()]);
      });
    }
    function remove(dom: HTMLElement) {
      active.delete(dom);
      update();
    }
    function mount(dom: HTMLElement, render: Widget['render']) {
      active.set(dom, { id: id++, dom, render });
      update();
    }
    return {
      ...options,
      phrases: preview.phrases,
      images: preview.images
        ? { ...(typeof preview.images === 'object' ? preview.images : {}), accept: acceptImage }
        : false,
      tokens: preview.tokens?.map(({ pattern, sourceClass }, i) => ({
        pattern,
        sourceClass,
        render(match) {
          const dom = document.createElement('span');
          mount(dom, (settings) => settings.tokens?.[i]?.render(match));
          return dom;
        },
        destroy: remove,
      })),
      tables: {
        render(value, dom) {
          mount(dom, (settings) => <StaticMarkdown {...settings} value={value} />);
          return () => remove(dom);
        },
      },
    };
  });
  return (
    <>
      <LiveMarkdown ref={ref} {...props} options={live} />
      {widgets.map(({ dom, render, id }) => createPortal(render(preview), dom, String(id)))}
    </>
  );
});
