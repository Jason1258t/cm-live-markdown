import { StrictMode, useState, useRef, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { PreviewEditor } from '../src/preview.tsx';
import { StaticMarkdown, toggleTaskLine, type PreviewOptions } from '../src/static.ts';

/** Один набор правил для редактора, таблиц и просмотра. */
const preview: PreviewOptions = {
  lists: true,
  typography: true,
  images: { resolve: (src) => src, pending: (src) => src.startsWith('uploading:') },
  tokens: [
    { pattern: /#[\p{L}\d_-]+/gu, render: (m) => <span className="tag">{m[0].slice(1)}</span> },
    {
      pattern: /\[\[([\w:/.-]+)(?:\|(\d+|icon))?\]\]/g,
      render: ([, id, qty]) => (
        <span className="tag" title={id}>
          ◆{qty === 'icon' ? '' : id}
          {qty && qty !== 'icon' ? ' ×' + qty : ''}
        </span>
      ),
    },
  ],
  phrases: {
    imageLoading: 'Загрузка картинки…',
    imageNotFound: 'Картинка не найдена',
    tableHint: 'Нажмите, чтобы править таблицу',
  },
};

const START = `# Живой Markdown

Текст остаётся **Markdown**, а *оформление* рисуется поверх. Разметка видна только под курсором: \`код\`, ~~зачёркнутое~~, [ссылка](https://codemirror.net) (Ctrl+клик — открыть).

## Списки

- пункт
  - вложенный
    - ещё глубже
1. первый
   1. нумерация 1.1
   2. и 1.2
2. второй

- [ ] дело
- [x] сделано #готово

> Цитата

а) [ ] Подготовить [[mineral:copper|4]]
б) [x] Записать результат

| Что | Сколько |
| --- | --- |
| Свои токены | #тег и [[mineral:copper|4]] |
| **Таблица** | код \`wait\` и [ссылка](https://codemirror.net) |

---

![пример](https://picsum.photos/seed/lmd/480/200)
`;

function App() {
  const [text, setText] = useState(START);
  const [media, setMedia] = useState<string[]>([]);
  const urls = useRef(new Set<string>());
  useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url);
    },
    [],
  );
  return (
    <>
      <div className="editor">
        <PreviewEditor
          value={text}
          onChange={setText}
          lang="ru"
          placeholder="Пишите…"
          preview={preview}
          onImages={(files, pos) => {
            const insert = files
              .map((f) => {
                const url = URL.createObjectURL(f);
                urls.current.add(url);
                return '![' + f.name.replace(/[[\]\r\n]/g, '') + '](' + url + ')';
              })
              .join('\n');
            setText((t) => t.slice(0, pos) + insert + t.slice(pos));
          }}
          onMediaChange={setMedia}
        />
      </div>
      <div className="row">Картинок в тексте: {media.length}</div>
      <details>
        <summary>Статический просмотр</summary>
        <StaticMarkdown
          {...preview}
          value={text}
          onToggleTask={(line) => setText((t) => toggleTaskLine(t, line) ?? t)}
        />
      </details>
      <pre>{text}</pre>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
