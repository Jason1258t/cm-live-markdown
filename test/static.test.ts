import { syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { liveMarkdownLanguage } from '../src/live.ts';
import { StaticMarkdown, type StaticMarkdownProps } from '../src/static.ts';

function render(value: string, options: Omit<StaticMarkdownProps, 'value'> = {}) {
  return renderToStaticMarkup(createElement(StaticMarkdown, { value, ...options }));
}

test('таблица из редактора и просмотр документа дают одинаковые ячейки', () => {
  const table = '| Шаг | Код | Причина |\n|---:|---|---|\n| 1 | `wait` | **нет** \\| [спроса](https://example.org) |';
  const value = 'Ответ\n\n' + table + '\n\n```\n' + table + '\n```';
  const state = EditorState.create({ doc: value, extensions: liveMarkdownLanguage });
  const tables: string[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name === 'Table') tables.push(state.sliceDoc(node.from, node.to));
    },
  });
  assert.deepEqual(tables, [table]);
  const html = render(value);
  assert.deepEqual(html.match(/<table\b[^>]*>[\s\S]*?<\/table>/g), [render(tables[0])]);
  assert.match(html, /<th style="text-align:right">Шаг<\/th>/);
  assert.match(html, /<td><code>wait<\/code><\/td>/);
  assert.match(html, /<strong>нет<\/strong> \| <a href="https:\/\/example.org">спроса<\/a>/);
  assert.ok(html.includes('<pre><code>' + table));
});

test('без DOM, HTML и внешних изображений, с настройками приложения', () => {
  const html = render('<img src="x">\n\n![трекер](https://example.org/x) [код](javascript:alert)\n\n- [x] ~~готово~~');
  assert.doesNotMatch(html, /<img|<link|javascript:|example.org/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /<del>готово<\/del>/);
  const links = render('[внешняя](https://example.org) [своя](/doc)', {
    urlTransform: (href) => (href.startsWith('/') ? href : undefined),
    components: { a: ({ href, children }) => createElement('span', { 'data-url': href }, children) },
  });
  assert.equal(links, '<p><span>внешняя</span> <span data-url="/doc">своя</span></p>');
});
