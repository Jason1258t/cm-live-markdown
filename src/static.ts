import {
  createContext,
  createElement as h,
  Fragment,
  useContext,
  useEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type Options, type UrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TokenMatch, TokenPattern } from './inline.ts';
import { listMarkup, markdownSyntax, typography } from './markup.ts';
import { defaultPhrases, imageUrl, missingImage, type ImageSettings, type Phrases } from './shared.ts';

export { toggleTaskLine, type ImageSettings, type Phrases } from './shared.ts';
export { defaultUrlTransform };

export interface MarkdownToken extends TokenPattern {
  render: (match: RegExpExecArray) => ReactNode;
}

export interface PreviewOptions {
  /** По умолчанию картинки выключены. Адреса вложений разрешает приложение. */
  images?: boolean | ImageSettings;
  phrases?: Partial<Phrases>;
  tokens?: readonly MarkdownToken[];
  components?: Components;
  /** Заменяет стандартную проверку адресов react-markdown. */
  urlTransform?: UrlTransform;
  /** true — пропускать HTML, false — печатать как текст. */
  skipHtml?: boolean;
  /** Буквенные списки и составные маркеры редактора. */
  lists?: boolean;
  /** Отдельное двойное тире и разделители с подписью. */
  typography?: boolean;
  remarkPlugins?: Options['remarkPlugins'];
  rehypePlugins?: Options['rehypePlugins'];
}

export interface StaticMarkdownProps extends PreviewOptions {
  value: string;
  inline?: boolean;
  /** Номер строки исходного документа, начиная с 1. */
  onToggleTask?: (line: number) => void;
}

const table: Components['table'] = ({ children }) => h('table', { className: 'lmd-table-view' }, children);
const inlineParagraph: Components['p'] = ({ children }) => h(Fragment, null, children);
const Context = createContext<{ settings: StaticMarkdownProps; matches: TokenMatch<MarkdownToken>[] }>({
  settings: { value: '' },
  matches: [],
});

function Token({ index }: { index: number }) {
  const hit = useContext(Context).matches[index];
  return hit?.token.render(hit.match);
}

const Task: Components['input'] = ({ node, checked, type, ...rest }) => {
  const { onToggleTask } = useContext(Context).settings;
  const line = Number(node?.properties['data-line']);
  if (type !== 'checkbox' || !line || !onToggleTask) return h('input', { ...rest, type, checked });
  return h('input', {
    type,
    checked: !!checked,
    onChange: () => onToggleTask(line),
    onDoubleClick: (e) => e.stopPropagation(),
  });
};

function Picture({ src, alt, title, settings }: { src: string; alt: string; title?: string; settings: ImageSettings }) {
  const { phrases } = useContext(Context).settings;
  const { resolve, pending } = settings;
  const waiting = !!src && !!pending?.(src);
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => {
    if (!resolve || waiting || !src) return;
    let active = true;
    setResult(null);
    Promise.resolve()
      .then(() => resolve(src))
      .then(imageUrl)
      .then(
        (url) => {
          if (active) setResult(url);
        },
        () => {
          if (active) setResult('');
        },
      );
    return () => {
      active = false;
    };
  }, [src, resolve, waiting]);
  const url = resolve && src ? result : (result ?? imageUrl(src));
  const note = (message: string) => h('span', { className: 'lmd-img-note' }, message);
  if (waiting || url === null) return note(phrases?.imageLoading ?? defaultPhrases.imageLoading);
  if (!url) return note(missingImage(phrases?.imageNotFound ?? defaultPhrases.imageNotFound, alt));
  return h('img', { src: url, alt, title, className: 'lmd-img', loading: 'lazy', onError: () => setResult('') });
}

const Image: Components['img'] = ({ src, alt, title }) => {
  const { images } = useContext(Context).settings;
  const url = typeof src === 'string' ? src : '';
  return h(Picture, { key: url, src: url, alt: alt ?? '', title, settings: typeof images === 'object' ? images : {} });
};

/** Статический просмотр GFM без DOM и CodeMirror. */
export function StaticMarkdown(settings: StaticMarkdownProps): ReactElement {
  const {
    value,
    images = false,
    lists = false,
    tokens = [],
    skipHtml = true,
    components,
    inline,
    onToggleTask,
    urlTransform,
    remarkPlugins,
    rehypePlugins,
  } = settings;
  const { plugin, matches } = markdownSyntax(value, tokens, lists);
  const elements = {
    table,
    ...(inline ? { p: inlineParagraph } : {}),
    ...(images ? { img: Image } : {}),
    ...(onToggleTask ? { input: Task } : {}),
    ...components,
    'lmd-token': Token,
  };
  return h(
    Context.Provider,
    { value: { settings, matches } },
    h(ReactMarkdown, {
      children: value,
      remarkPlugins: [
        remarkGfm,
        ...(tokens.length || lists ? [plugin] : []),
        ...(settings.typography ? [typography] : []),
        ...(remarkPlugins ?? []),
      ],
      rehypePlugins: [
        ...(lists || onToggleTask ? [listMarkup(value, lists, !!onToggleTask)] : []),
        ...(rehypePlugins ?? []),
      ],
      skipHtml,
      disallowedElements: images ? undefined : ['img'],
      components: elements,
      urlTransform:
        urlTransform ??
        ((url, key, node) => {
          // Только наш обработчик получает оригинал адреса вложения. Ссылки по-прежнему проверяет react-markdown.
          if (key === 'src' && node.tagName === 'img' && !components?.img && images) {
            if (typeof images === 'object' && (images.resolve || images.pending)) return url;
            return imageUrl(url);
          }
          return defaultUrlTransform(url);
        }),
    }),
  );
}

export default StaticMarkdown;
