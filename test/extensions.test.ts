import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EditorState } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import {
  StaticMarkdown,
  defaultUrlTransform,
  toggleTaskLine,
  type MarkdownToken,
  type StaticMarkdownProps,
} from '../src/static.ts';
import { liveMarkdown, imageSources } from '../src/live.ts';
import { cellSeparators, matchTokens } from '../src/inline.ts';

const item: MarkdownToken = {
  pattern: /\[\[([a-z0-9_:./-]+)(?:\|(\d+|icon))?\]\]/g,
  render: ([, id, n]) => h('b', null, id, n && ' ×' + n),
};
const mention: MarkdownToken = { pattern: /@(\w+)/, render: (m) => h('i', null, m[1]) };
const tokens = [item, mention];
const render = (value: string, options: Omit<StaticMarkdownProps, 'value'> = {}) =>
  renderToStaticMarkup(h(StaticMarkdown, { value, ...options }));

test('Токены с разделителем внутри заголовка и строк таблицы, форматирование и экранирование', () => {
  const source = '| [[tfc:test|icon]] | N |\n|---|---|\n| **[[tfc:test|4]]** | @one \\| @two |';
  const html = render(source, { tokens });
  assert.match(html, /<th><b>tfc:test ×icon<\/b><\/th><th>N<\/th>/);
  assert.match(html, /<td><strong><b>tfc:test ×4<\/b><\/strong><\/td><td><i>one<\/i> \| <i>two<\/i><\/td>/);
  const state = EditorState.create({
    doc: source,
    extensions: liveMarkdown({
      tokens: tokens.map(({ pattern }) => ({
        pattern,
        render: () => {
          throw Error();
        },
      })),
    }),
  });
  const tree = syntaxTree(state);
  assert.equal(tree.topNode.firstChild?.name, 'Table');
  assert.equal(tree.topNode.firstChild?.getChild('TableHeader')?.getChildren('TableCell').length, 2);
  assert.equal(state.doc.toString(), source);
  assert.deepEqual(cellSeparators('| [[id|4]] | x \\| y |', tokens), [0, 11, 20]);
});

test('Код, адреса, подписи картинок и экранированные совпадения остаются буквальными', () => {
  const value =
    '\\@skip `@code` [@name](https://site/@url) ![@alt](/pic) @ok\n\n> ~~~\n> а) [[id|4]]\n> ~~~\n\n    б) @sample';
  const html = render(value, { tokens, lists: true, images: true });
  assert.equal(html.match(/<i>/g)?.length, 1);
  assert.match(html, /<i>ok<\/i>/);
  assert.match(html, /<code>@code<\/code>/);
  assert.match(html, /href="https:\/\/site\/@url">@name/);
  assert.match(html, /alt="@alt"/);
  assert.ok(html.includes('а) [[id|4]]') && html.includes('б) @sample'));
  assert.doesNotMatch(html, /[\ue000-\uf8ff]/);
});

test('Порядок правил, смежные совпадения, пустой шаблон, неизменность RegExp', () => {
  item.pattern.lastIndex = 3;
  const rules = [...tokens, { pattern: /@one/g, render: () => null }, { pattern: /(?:)/g, render: () => null }];
  assert.equal(render('[[a]][[b]] @one @two', { tokens: rules }), '<p><b>a</b><b>b</b> <i>one</i> <i>two</i></p>');
  assert.equal(item.pattern.lastIndex, 3);
  assert.deepEqual(matchTokens('a\nb', [{ pattern: /a\nb/ }]), []);
});

test('HTML пропускается по умолчанию, при skipHtml=false показывается безопасным текстом', () => {
  assert.equal(render('Параметр <id>'), '<p>Параметр </p>');
  assert.equal(render('Параметр <id>', { skipHtml: false, inline: true }), 'Параметр &lt;id&gt;');
  assert.equal(render('<div>text</div>', { skipHtml: false }), '&lt;div&gt;text&lt;/div&gt;');
});

test('Смешанные списки, свой разделитель, буквы, вложенность и цитаты', () => {
  const html = render(
    '3) число\n   1. внутри\nа) буква\nб) буква\n4) число\n\n> A) a\n> B) b\n\n- первый\n  - второй',
    { lists: true },
  );
  assert.deepEqual(
    [...html.matchAll(/data-mark="(.+?)"/g)].map((m) => m[1]),
    ['3)', '3.1.', 'а)', 'б)', '4)', 'A)', 'B)', '•', '• •'],
  );
  assert.equal(html.match(/data-letters/g)?.length, 2);
  assert.match(html, /<ol start="4">/);
  assert.equal(render('Текст\nб) дальше', { lists: true }), '<p>Текст\nб) дальше</p>');
  assert.match(render('Текст\nа) первый', { lists: true }), /data-letters/);
  assert.equal(render('а) текст'), '<p>а) текст</p>');
});

test('Переключается только исходная строка, включая цитату, вложенность и CRLF', () => {
  const text = 'Заголовок\r\n\r\n> а) [ ] Один\r\n> б) [X] Два\r\n\r\n  3) [ ] Три';
  for (const [line, marker] of [
    [3, 'а) [x]'],
    [4, 'б) [ ]'],
    [6, '3) [x]'],
  ] as const) {
    const next = toggleTaskLine(text, line)!;
    assert.ok(next.includes(marker));
    assert.equal([...next].filter((c, i) => c !== text[i]).length, 1);
  }
  for (const n of [0, 1, 7, 1.1, NaN]) assert.equal(toggleTaskLine(text, n), null);
  assert.match(render(text, { lists: true }), /type="checkbox" disabled/);
  assert.doesNotMatch(
    renderToStaticMarkup(h(StaticMarkdown, { value: text, lists: true, onToggleTask: () => {} })),
    /disabled/,
  );
});

test('Ссылки приложения и пользовательская таблица, без обхода проверки остальных адресов', () => {
  const html = render('| [гайд](guide:one) | [x](javascript:test) |\n|---|---|\n| @one | ok |', {
    tokens,
    urlTransform: (url) => (url.startsWith('guide:') ? url : defaultUrlTransform(url)),
    components: { table: ({ children }) => h('table', null, children) },
  });
  assert.match(html, /href="guide:one"/);
  assert.doesNotMatch(html, /javascript:|lmd-table-view/);
  assert.match(html, /<td><i>one<\/i>/);
});

test('Настройки картинок не разрешают те же схемы для ссылок и не требуют DOM для SSR', () => {
  const sample = '![x](uploading:1) [ссылка](file:123)';
  assert.doesNotMatch(render(sample), /<img|uploading:|file:/);
  assert.match(render('![тест](https://img.test/x)', { images: true }), /<img .*src="https:\/\/img.test\/x"/);
  const html = render(sample, {
    images: {
      pending: (src) => src.startsWith('uploading:'),
      resolve: () => {
        throw Error();
      },
    },
    phrases: { imageLoading: 'Загрузка' },
  });
  assert.match(html, /Загрузка/);
  assert.doesNotMatch(html, /<img|uploading:|file:/);
  assert.doesNotMatch(render('![alt](javascript:test)', { images: true }), /<img/);
});

test('Список изображений исключает код, учитывает заголовки, скобки и адрес по метке', () => {
  assert.deepEqual(
    imageSources('![вид](a(b).png "title") ![b][photo] `![](ignore)`\n\n[photo]: file:23\n\n~~~\n![](ignore)\n~~~'),
    ['a(b).png', 'file:23'],
  );
});

test('Типографика включается явно, не меняет код, ссылки и токены', () => {
  const source = '--- Раздел ---\n\nэто -- пример \x60--\x60 [--](https://site.test) @one';
  const html = render(source, { typography: true, tokens });
  assert.match(html, /class="lmd-labeled-rule">Раздел/);
  assert.match(html, /это — пример <code>--<\/code> <a href="https:\/\/site.test">--<\/a> <i>one<\/i>/);
  assert.match(render(source), /это -- пример/);
});
