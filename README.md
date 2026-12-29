# cm-live-markdown

Живой Markdown для [CodeMirror 6](https://codemirror.net) — как Live Preview в Obsidian. Текст остаётся обычным Markdown, оформление рисуется поверх, а служебные символы видны только там, где стоит курсор. Без фокуса весь текст показан оформлённым, как в просмотре.

- Заголовки, **жирный**, _курсив_, `код`, ~~зачёркнутое~~, ссылки (Ctrl/Cmd+клик — открыть), цитаты, блоки кода, горизонтальная линия.
- Списки: маркеры «•», «• •» по уровню вложенности и нумерация «3.1.» — с тем разделителем, что набран в исходнике («1)» остаётся «1)», вложенный «1.1)»); буквенные `a)` / `б)` (расширение `letterLists`, в CommonMark их нет); чекбоксы `- [ ]` кликаются.
- Таблицы вне курсора отрисованы, клик по ячейке раскрывает исходник на нужной строке.
- Картинки `![подпись](адрес)` — свой преобразователь адреса, вставка и перетаскивание файлов.
- Свои строчные токены: упоминания, теги, ссылки на сущности — регулярка и функция отрисовки значка.
- Сочетания: Tab / Shift+Tab (вложенность пунктов, ячейки таблиц), Backspace за маркером снимает его целиком, Enter продолжает список, Ctrl/Cmd+B / I / E / K, Ctrl/Cmd+Shift+X, Ctrl/Cmd+Enter — чекбокс.
- Оформление — CSS-переменные, без привязки к дизайну сайта.

Для ввода есть расширения CodeMirror без React и обёртка `cm-live-markdown/react`. Для чтения документа в React используйте `cm-live-markdown/static`. Этот модуль работает без CodeMirror и DOM.

## Установка

```bash
npm i cm-live-markdown @codemirror/state @codemirror/view @codemirror/language @codemirror/lang-markdown @codemirror/commands @lezer/common @lezer/markdown
```

Пакет только ESM. С версии 0.2 зависимости разных точек входа помечены как необязательные peer-зависимости. При обновлении редактора установите пакеты CodeMirror и Lezer из команды выше явно. Для `cm-live-markdown/react` добавьте React ≥ 18.

## Статический просмотр

Для приложения, которое только показывает Markdown, достаточно следующего набора.

```bash
npm i cm-live-markdown react@">=18" react-markdown@10 remark-gfm@4
```

```tsx
import { StaticMarkdown } from 'cm-live-markdown/static';

function Preview({ text }: { text: string }) {
  return <StaticMarkdown value={text} />;
}
```

Передавайте исходный текст из `LiveMarkdown` в `value`. Просмотр использует `react-markdown` и `remark-gfm` для таблиц, зачёркивания, списков задач и автоматических ссылок. В таблицах работают ссылки и код. Для оформления служит класс `lmd-table-view`. Стили задаёт приложение.

По умолчанию просмотр пропускает HTML и не запрашивает картинки. При `skipHtml={false}` теги и заполнители вроде `<id>` остаются видимым текстом. `inline` убирает обёртку абзаца в коротких подписях.

## Одни правила для редактора и просмотра

Установите зависимости редактора и просмотра из разделов выше, а также `react-dom` той же версии, что и React. Компонент `PreviewEditor` использует React-порталы, поэтому значки и таблицы видят контекст приложения. Обычный `LiveMarkdown` из `/react` не требует библиотек статического просмотра.

```tsx
import { useState } from 'react';
import { PreviewEditor } from 'cm-live-markdown/preview';
import { StaticMarkdown, toggleTaskLine, type PreviewOptions } from 'cm-live-markdown/static';

const preview: PreviewOptions = {
  lists: true,
  typography: true,
  tokens: [
    { pattern: /@(\w+)/g, render: ([, user]) => <strong>@{user}</strong> },
    {
      pattern: /\[\[([\w:./-]+)(?:\|(\d+|icon))?\]\]/g,
      render: ([, id, n]) => <span title={id}>{n === 'icon' ? '◆' : id + (n ? ' ×' + n : '')}</span>,
    },
  ],
};

function Note() {
  const [text, setText] = useState('а) [ ] @ivan подготовит [[metal:copper|4]]');
  return (
    <>
      <PreviewEditor preview={preview} value={text} onChange={setText} />
      <StaticMarkdown {...preview} value={text} onToggleTask={(line) => setText((s) => toggleTaskLine(s, line) ?? s)} />
    </>
  );
}
```

- `tokens` задаёт однострочные совпадения. Первым идёт самое левое, при одинаковом начале побеждает первое правило. Пустые совпадения и экранированные маркеры пропускаются. Код, ссылки и изображения сохраняют своё содержимое. В таблицах `|` внутри токена входит в значение, в том числе в заголовке и при переходе по Tab. Для доступа к хукам верните из `render` компонент, например `<Mention id={m[1]} />`.
- `lists` включает буквы, исходные разделители, вложенные номера и маркеры. Для оформления доступны `.lmd-bullet`, `li[data-mark]` и `ol[data-letters]`. Без обработчика чекбоксы доступны только для чтения. `onToggleTask` получает номер строки с единицы. `toggleTaskLine` возвращает новый текст или `null`.
- `typography` включает длинное тире и подпись разделителя в просмотре. Оформление `.lmd-labeled-rule` задаёт приложение.
- `images: true` включает картинки из доверенного документа. Для вложений укажите `images: { pending, resolve }`, как в примере [ниже](#картинки). Пока `pending(src)` возвращает истину, запрос не начинается. Для остальных адресов `resolve` может вернуть строку или Promise. Обработчик отвечает за доступ к источнику и освобождение созданных им blob-адресов. Конечный адрес может быть относительным, HTTP(S), blob или base64-картинкой PNG, GIF, JPEG, WebP, AVIF. Состояния загрузки и ошибки используют `phrases`, классы `.lmd-img-note` и `.lmd-img`. В `PreviewEditor` для приёма файлов задайте `onImages`, при необходимости `acceptImage`.
- `components` заменяет элементы просмотра, включая `a`, `pre`, `img` и `table`. Свой `img` берёт на себя обработку изображений. Свой `urlTransform` отвечает за проверку всех адресов до рендера, в том числе схем вложений. Для обычных адресов вызывайте `defaultUrlTransform` из `/static`. Для изменения дерева доступны синхронные `remarkPlugins` и `rehypePlugins` после встроенных правил.
- В редакторе используйте стабильные шаблоны, порядок правил и настройки изображений. Они читаются при создании. Меняйте `key` редактора при замене грамматики. Контекст и отображение токенов обновляются без пересоздания редактора. Правила React для обычных элементов документа применяются к просмотру и к таблицам редактора. Вне таблиц за редактирование отвечает CodeMirror, для Ctrl/Cmd+клика служит `options.openLink`.

## Без React

```ts
import { EditorView, keymap } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { liveMarkdown } from 'cm-live-markdown';

new EditorView({
  parent: document.querySelector('#editor')!,
  state: EditorState.create({
    doc: '# Привет\n\n- [ ] дело',
    extensions: [history(), keymap.of([...defaultKeymap, ...historyKeymap]), EditorView.lineWrapping, liveMarkdown()],
  }),
});
```

`liveMarkdown()` подключает язык Markdown (GFM), отрисовку, таблицы, сочетания и тему. Историю правок, базовые сочетания и перенос строк добавьте сами — как в примере.

## React

```tsx
import { useState } from 'react';
import { LiveMarkdown } from 'cm-live-markdown/react';

function Note() {
  const [text, setText] = useState('');
  return <LiveMarkdown value={text} onChange={setText} placeholder="Пишите…" lang="ru" />;
}
```

| свойство                                                     | что                                                              |
| ------------------------------------------------------------ | ---------------------------------------------------------------- |
| `value`, `onChange`                                          | текст; правки снаружи применяются кусочком, курсор не сбивается  |
| `onSelect(range)`                                            | выделение `[from, to]`                                           |
| `onBlur`                                                     | редактор потерял фокус                                           |
| `placeholder`, `autoFocus`, `maxLength`, `lang`, `className` | как у поля ввода                                                 |
| `onImages(files, pos)`                                       | вставили или бросили картинки; нет обработчика — обычная вставка |
| `onMediaChange(srcs)`                                        | набор адресов картинок в тексте изменился (и при открытии)       |
| `options`                                                    | настройки `liveMarkdown()` (ниже); читаются при создании         |
| `extensions`                                                 | ещё расширения CodeMirror                                        |

`ref` даёт `focus()`, `select(from, to?)` и `view` — сам `EditorView`.

Обёртка — `<div class="lmd">`, редактор внутри занимает всю её высоту. Чтобы поле прокручивалось, задайте высоту: `.lmd { height: 100%; }` в контейнере с высотой.

## Настройки

```ts
liveMarkdown({
  tokens: [mention], // свои строчные токены
  images: { resolve, pending, onFiles, accept, onChange }, // или false — картинки исходником
  tables: { render }, // или false — таблицы текстом
  phrases: {
    imageLoading: 'Загрузка картинки…',
    imageNotFound: 'Картинка не найдена',
    tableHint: 'Нажмите, чтобы править таблицу',
  },
  language: true, // false — подключите свой markdown({ extensions: letterLists })
  keymap: true, // false — без сочетаний
  theme: true, // false — только ваш CSS
  openLink: (url) => window.open(url, '_blank', 'noreferrer'),
});
```

### Свои токены

Всё, что совпало с регуляркой, вне курсора заменяется значком; под курсором видно исходник (класс `lmd-token-src`). Внутри кода токены не трогаются.

```ts
import { liveMarkdown, refreshLivePreview, type InlineToken } from 'cm-live-markdown';

const users = new Map<string, string>();

const mention: InlineToken = {
  pattern: /@\[([a-z0-9]+)\]/g,
  render: (m) => {
    const chip = document.createElement('span');
    chip.className = 'mention';
    chip.textContent = users.get(m[1]) ?? m[1];
    return chip;
  },
};

// Справочник догрузился — перерисовать значки
loadUsers().then((list) => {
  list.forEach((u) => users.set(u.id, u.name));
  view.dispatch({ effects: refreshLivePreview.of(null) });
});
```

### Картинки

```ts
liveMarkdown({
  images: {
    // file:<id> → адрес для <img>; может вернуть Promise. Ошибка — подпись «не найдена»
    resolve: (src) => (src.startsWith('file:') ? store.objectUrl(src.slice(5)) : src),
    // Пока файл грузится, в тексте стоит ![…](uploading:…) — показать подпись
    pending: (src) => src.startsWith('uploading:'),
    // Вставили или бросили файлы
    onFiles: (files, pos, view) => {
      upload(files).then((ids) =>
        view.dispatch({ changes: { from: pos, insert: ids.map((id) => `![](file:${id})`).join('\n') } }),
      );
    },
    // Список адресов картинок в тексте — например, чтобы удалить файлы, которых больше нет
    onChange: (srcs) => attachments.sync(srcs),
  },
});
```

### Таблицы

По умолчанию таблица рисуется простой встроенной `<table class="lmd-table-view">` с текстом ячеек. Чтобы ячейки были оформлены так же, как в вашем просмотре, отдайте свой рендерер; он может вернуть функцию уборки:

```tsx
import { createRoot } from 'react-dom/client';
import { StaticMarkdown } from 'cm-live-markdown/static';

liveMarkdown({
  tables: {
    render(source, dom) {
      const root = createRoot(dom);
      root.render(<StaticMarkdown value={source} />);
      return () => queueMicrotask(() => root.unmount()); // не посреди отрисовки React
    },
  },
});
```

Таблица внутри списка или цитаты остаётся текстом.

## Оформление

Встроенная тема настраивается CSS-переменными на редакторе или любом предке:

| переменная                                           | что                                      | по умолчанию                              |
| ---------------------------------------------------- | ---------------------------------------- | ----------------------------------------- |
| `--lmd-bg`, `--lmd-text`                             | фон и текст                              | прозрачный, наследуется                   |
| `--lmd-muted`                                        | маркеры списков, цитаты, исходник токена | серый                                     |
| `--lmd-faint`                                        | зачёркнутое, выполненное, подсказка      | светло-серый                              |
| `--lmd-font`, `--lmd-font-size`, `--lmd-line-height` | шрифт текста                             | наследуется, 1.6                          |
| `--lmd-mono`                                         | шрифт кода и таблиц-исходников           | системный моноширинный                    |
| `--lmd-padding`                                      | поля                                     | `14px 16px`                               |
| `--lmd-code-bg`                                      | фон кода                                 | полупрозрачный серый                      |
| `--lmd-link`                                         | ссылки                                   | синий                                     |
| `--lmd-accent`                                       | цвет флажков                             | системный                                 |
| `--lmd-quote-border`, `--lmd-rule`                   | черта цитаты, линии и рамки таблиц       | полупрозрачный серый                      |
| `--lmd-selection`                                    | выделение                                | своё для светлой и тёмной темы CodeMirror |

```css
.lmd {
  --lmd-text: var(--text);
  --lmd-link: var(--brand);
  --lmd-font-size: 14px;
}
```

Классы для своего CSS: `lmd-h1`…`lmd-h6`, `lmd-strong`, `lmd-em`, `lmd-strike`, `lmd-code`, `lmd-link`, `lmd-codeblock`, `lmd-quote`, `lmd-hr`, `lmd-table`, `lmd-bullet`, `lmd-check`, `lmd-done`, `lmd-img-box`, `lmd-img`, `lmd-img-note`, `lmd-table-widget`, `lmd-token-src`.

## Команды отдельно

Команды — обычные `StateCommand` CodeMirror, их можно повесить на свои клавиши или кнопки:

```ts
import { keymap } from '@codemirror/view';
import { liveMarkdown, wrap, toggleTask, shiftLists } from 'cm-live-markdown';

const extensions = [
  liveMarkdown({ keymap: false }),
  keymap.of([
    { key: 'Mod-b', run: wrap('**') },
    { key: 'Alt-x', run: toggleTask },
    { key: 'Tab', run: shiftLists(1), shift: shiftLists(-1) },
  ]),
];
```

`wrap(mark)`, `insertLink`, `toggleTask`, `shiftLists(dir)`, `tableCell(dir)`, `deleteListMarker`, весь набор — `liveMarkdownKeymap`. Также есть `cm-live-markdown/commands` — только команды, без отрисовки.

## Разработка

```bash
npm i
npm test          # команды, синтаксис, статический просмотр и SSR
npx playwright install chromium --only-shell
npm run test:browser # интерактивный просмотр, таблицы и изображения
npm run demo      # демо-страница (Vite)
npm run build     # dist + типы
```

## Лицензия

MIT

### Разделители и тире

Отдельная строка `--- Подпись ---` показывает линию с подписью посередине.
Отдельное `--` между пробелами (или на границе строки) отображается как длинное тире `—`.
В коде, ссылках, таблицах и пользовательских токенах тире остаётся исходным.
Разметка раскрывается под курсором; сохранённый текст не меняется.

### Скобки и экранирование

`[текст]` без адреса и без сноски `[текст]: адрес` — обычный текст: скобки видны, ссылкой не оформляется (как в
CommonMark-просмотре). То же для `![подпись]` без адреса. Экранированный знак (`\[`, `\*`, `\#`…) вне курсора
показывается без обратной черты; под курсором — как написан.
