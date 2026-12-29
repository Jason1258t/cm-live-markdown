import type { Root, Nodes, List, Parents, Text } from 'mdast';
import type { Root as Html, Element } from 'hast';
import type { Plugin } from 'unified';
import { matchTokens, type TokenPattern, type TokenMatch } from './inline.ts';

function walk(node: Nodes, visit: (node: Nodes) => void) {
  visit(node);
  if ('children' in node) for (const child of node.children) walk(child, visit);
}

const letter = /^((?:[ \t]*>)*[ \t]*)([a-zа-яё])\)(?=[ \t]|$)/gim;
const protectedTypes = new Set([
  'inlineCode',
  'code',
  'html',
  'link',
  'linkReference',
  'image',
  'imageReference',
  'definition',
  'footnoteReference',
]);

/** Маска той же ширины защищает разметку токена, в том числе | до разбора таблицы GFM. */
export function markdownSyntax<T extends TokenPattern>(source: string, tokens: readonly T[], lists: boolean) {
  const matches: TokenMatch<T>[] = [];
  const plugin: Plugin<[], Root> = function () {
    return (tree) => {
      matches.length = 0;
      const hits = matchTokens(source, tokens);
      const letters = lists ? [...source.matchAll(letter)] : [];
      if (!hits.length && !letters.length) return;
      // «2)» в отличие от «1)» не прерывает абзац. Оставляем только те
      // подстановки, которые парсер распознал как маркеры, включая вложенные.
      let parsed = tree;
      let input = source;
      if (letters.length) {
        const chars = source.split('');
        const marks = new Map<number, string>();
        for (const m of letters) {
          const pos = m.index + m[1].length;
          marks.set(pos, m[2]);
          chars[pos] = /^[aа]$/i.test(m[2]) ? '1' : '2';
        }
        input = chars.join('');
        parsed = this.parse(input) as Root;
        const accepted = new Set<number>();
        walk(parsed, (node) => {
          if (node.type === 'listItem') accepted.add(node.position!.start.offset!);
        });
        let restore = false;
        for (const [pos, original] of marks) {
          if (accepted.has(pos)) continue;
          chars[pos] = original;
          restore = true;
        }
        if (restore) {
          input = chars.join('');
          parsed = this.parse(input) as Root;
        }
      }
      if (hits.length) {
        const protectedRanges: [number, number][] = [];
        walk(parsed, (node) => {
          if (protectedTypes.has(node.type) && node.position)
            protectedRanges.push([node.position.start.offset!, node.position.end.offset!]);
        });
        let range = 0;
        for (const hit of hits) {
          while (range < protectedRanges.length && protectedRanges[range][1] <= hit.from) range++;
          if (range === protectedRanges.length || protectedRanges[range][0] >= hit.to) matches.push(hit);
        }
      }
      if (matches.length) {
        const used = new Set(source.match(/[\ue000-\uf8ff]/g));
        let code = 0xe000;
        while (used.has(String.fromCharCode(code))) code++;
        const mask = String.fromCharCode(code);
        const chars = input.split('');
        for (const hit of matches) chars.fill(mask, hit.from, hit.to);
        parsed = this.parse(chars.join('')) as Root;
        replaceTokens(parsed, matches, mask);
      }
      if (letters.length) splitLists(parsed, source);
      return parsed;
    };
  };
  return { plugin, matches };
}

/** Соседние «3)», «а)» и «4)» у CommonMark образуют один список. Разделяем их без вставки строк. */
function splitLists(parent: Parents, source: string) {
  for (const node of parent.children) if ('children' in node) splitLists(node, source);
  for (let i = parent.children.length - 1; i >= 0; i--) {
    const node = parent.children[i];
    if (node.type !== 'list' || !node.ordered) continue;
    const groups: List[] = [];
    let previous: boolean | undefined;
    for (const item of node.children) {
      const start = item.position!.start;
      const pos = start.offset!;
      const letters = /[a-zа-яё]/i.test(source[pos]);
      if (letters !== previous) {
        const number = letters ? 1 : parseInt(source.slice(pos), 10);
        groups.push({
          ...node,
          start: number,
          position: { start, end: item.position!.end },
          children: [],
          data: letters ? { hProperties: { 'data-letters': '' } } : node.data,
        });
        previous = letters;
      }
      const group = groups.at(-1)!;
      group.children.push(item);
      group.position!.end = item.position!.end;
    }
    parent.children.splice(i, 1, ...groups);
  }
}

/** Создаём узлы только в обычном тексте. Значение токена не становится ссылкой или HTML. */
function replaceTokens(parent: Parents, hits: TokenMatch<TokenPattern>[], mask: string) {
  for (let i = parent.children.length - 1; i >= 0; i--) {
    const node = parent.children[i];
    if ('children' in node) replaceTokens(node, hits, mask);
    if (node.type !== 'text' || !node.value.includes(mask) || !node.position) continue;
    const parts: Text[] = [];
    let cursor = 0;
    let low = 0,
      high = hits.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (hits[mid].from < node.position.start.offset!) low = mid + 1;
      else high = mid;
    }
    for (let id = low; id < hits.length; id++) {
      const hit = hits[id];
      if (hit.to > node.position.end.offset!) break;
      const at = node.value.indexOf(mask.repeat(hit.to - hit.from), cursor);
      if (at < 0) continue;
      if (at > cursor) parts.push({ type: 'text', value: node.value.slice(cursor, at) });
      parts.push({ type: 'text', value: hit.match[0], data: { hName: 'lmd-token', hProperties: { index: id } } });
      cursor = at + hit.to - hit.from;
    }
    if (cursor < node.value.length) parts.push({ type: 'text', value: node.value.slice(cursor) });
    parent.children.splice(i, 1, ...parts);
  }
}

export function listMarkup(source: string, lists: boolean, interactive: boolean): Plugin<[], Html> {
  const visit = (node: Html | Element, numbers: number[], depth: number, line?: number) => {
    const list = node.type === 'element' && (node.tagName === 'ol' || node.tagName === 'ul');
    let number = list ? Number(node.properties.start ?? 1) : 1;
    for (const child of node.children) {
      if (child.type !== 'element') continue;
      if (interactive && child.tagName === 'input' && line) child.properties['data-line'] = line;
      if (!list || child.tagName !== 'li') {
        visit(child, numbers, depth, line);
        continue;
      }
      const start = child.position?.start;
      const ordered = node.tagName === 'ol' && node.properties['data-letters'] === undefined;
      const path = ordered ? [...numbers, number++] : numbers;
      visit(child, path, depth + 1, start?.line);
      if (!lists || !start) continue;
      const mark = /^(?:\d+[.)]|[a-zа-яё]\))/i.exec(source.slice(start.offset!))?.[0];
      const text = ordered
        ? path.join('.') + (mark?.at(-1) ?? '.')
        : (mark ??
          Array(depth + 1)
            .fill('•')
            .join(' '));
      child.properties.style = 'list-style:none';
      child.properties['data-mark'] = text;
      if (String(child.properties.className).includes('task-list-item')) continue;
      const marker: Element = {
        type: 'element',
        tagName: 'span',
        properties: { className: ['lmd-bullet'], 'aria-hidden': true },
        children: [{ type: 'text', value: text + ' ' }],
      };
      const first = child.children.find((c) => c.type === 'element' || (c.type === 'text' && c.value.trim()));
      const container = first?.type === 'element' && first.tagName === 'p' ? first : child;
      container.children.unshift(marker);
    }
  };
  return () => (tree) => visit(tree, [], 0);
}

/** Типографика применяется к обычному тексту, сохраняя буквальные примеры и содержимое токенов. */
export const typography: Plugin<[], Root> = () => (tree) => {
  function visit(parent: Parents) {
    if (protectedTypes.has(parent.type) || parent.type === 'table') return;
    for (const child of parent.children) {
      if ('children' in child) visit(child);
      if (child.type !== 'text' || child.data?.hName) continue;
      const label =
        parent.type === 'paragraph' && parent.children.length === 1 && /^---[ \t]+(.+?)[ \t]+---$/.exec(child.value);
      if (label) {
        child.value = label[1];
        child.data = { hName: 'span', hProperties: { className: ['lmd-labeled-rule'] } };
      } else child.value = child.value.replace(/(?<!\S)--(?!\S)/g, '—');
    }
  }
  visit(tree);
};
