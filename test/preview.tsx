import { StrictMode, createContext, useContext, useState, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { PreviewEditor } from '../src/preview.tsx';
import { StaticMarkdown, type PreviewOptions, toggleTaskLine } from '../src/static.ts';
import type { LiveMarkdownHandle } from '../src/react.tsx';

const ref = createRef<LiveMarkdownHandle>();
const unit = createContext('нет контекста');
function Label({ text }: { text: string }) {
  return (
    <b>
      {text} {useContext(unit)}
    </b>
  );
}
const pixel = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
const preview: PreviewOptions = {
  lists: true,
  tokens: [
    { pattern: /\[\[([\w:]+)\|(\w+)\]\]/g, render: ([, id, n]) => <Label text={id + ' ×' + n} /> },
    { pattern: /@(\w+)/g, render: (m) => <i>{m[1]}</i> },
  ],
  images: {
    pending: (src) => src.startsWith('pending:'),
    resolve: async (src) => {
      if (src === 'file:missing') throw new Error('Нет файла');
      if (src === 'file:slow') await new Promise((r) => setTimeout(r, 150));
      return src.startsWith('file:') ? pixel + '#' + src : src;
    },
  },
  phrases: { imageLoading: 'Загрузка', imageNotFound: 'Не найдено' },
};
function Example() {
  const [value, setValue] = useState(
    '[[stone|2]] @one\n\n| [[id|4]] | N |\n|---|---|\n| [[a|1]] | @two |\n\n> а) [ ] Один\n> б) [x] Два\n\n![alt](file:ok)',
  );
  const [line, setLine] = useState(0);
  return (
    <unit.Provider value="шт.">
      <PreviewEditor ref={ref} preview={preview} value={value} onChange={setValue} />
      <section onDoubleClick={() => setLine(-1)}>
        <StaticMarkdown
          {...preview}
          value={value}
          onToggleTask={(n) => {
            setLine(n);
            setValue((v) => toggleTaskLine(v, n) ?? v);
          }}
        />
      </section>
      <output>{line}</output>
      <textarea aria-label="Исходник" value={value} onChange={(e) => setValue(e.target.value)} />
      <button onClick={() => setLine(ref.current!.view!.state.selection.main.head)}>Курсор</button>
    </unit.Provider>
  );
}
createRoot(document.body.appendChild(document.createElement('main'))).render(
  <StrictMode>
    <Example />
  </StrictMode>,
);
