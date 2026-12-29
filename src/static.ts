import { createElement, type ReactElement } from 'react';
import ReactMarkdown, { type Components, type UrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** Просмотр того же Markdown, что получает LiveMarkdown. Работает без браузера и CodeMirror. */
export interface StaticMarkdownProps {
  value: string;
  /** Разрешить загрузку изображений из Markdown. По умолчанию выключено. */
  images?: boolean;
  /** Свои элементы, например ссылки и прокручиваемая обёртка таблицы. */
  components?: Components;
  /** Заменяет стандартную проверку адресов react-markdown. */
  urlTransform?: UrlTransform;
}

const table: Components['table'] = ({ children }) => createElement('table', { className: 'lmd-table-view' }, children);

export function StaticMarkdown({ value, images = false, components, urlTransform }: StaticMarkdownProps): ReactElement {
  return createElement(ReactMarkdown, {
    children: value,
    remarkPlugins: [remarkGfm],
    skipHtml: true,
    disallowedElements: images ? undefined : ['img'],
    components: { table, ...components },
    urlTransform,
  });
}

export default StaticMarkdown;
