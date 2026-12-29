import { matchTokens, cellSeparators, type TokenPattern } from './inline.ts';
import { defaultPhrases, imageUrl, missingImage, type ImageSettings, type Phrases } from './shared.ts';
export { defaultPhrases, type Phrases } from './shared.ts';
import { markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { Language, syntaxTree, syntaxTreeAvailable } from '@codemirror/language';
import { Prec, RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { Parser, type Input, type Tree, type TreeFragment, type SyntaxNode } from '@lezer/common';
import { markdownKeys } from './commands.ts';
import type { MarkdownParser } from '@lezer/markdown';
import { letterLists } from './letters.ts';
import { liveMarkdownTheme } from './theme.ts';

/**
 * «Живой» Markdown, как Live Preview в Obsidian: текст остаётся Markdown, оформление рисуется поверх,
 * служебные символы видны только там, где стоит курсор. Без фокуса весь текст показан оформлённым.
 */

// ------------------------------------------------------------------ настройки

/** Свой строчный токен: всё, что совпало с регуляркой, вне курсора заменяется значком */
export interface InlineToken extends TokenPattern {
  /** Значок вместо текста. Вызывается заново после `refreshLivePreview` */
  render: (match: RegExpExecArray, view: EditorView) => HTMLElement;
  /** Уборка виджета при смене текста, фокуса или закрытии редактора. */
  destroy?: (dom: HTMLElement) => void;
}

export interface ImageOptions extends ImageSettings {
  /**
   * Вставили или бросили файлы-картинки: загрузить и вставить текст в позицию `pos`.
   * Вернуть `false` — не перехватывать (сработает обычная вставка).
   */
  onFiles?: (files: File[], pos: number, view: EditorView) => boolean | void;
  /** Какие файлы считать картинками (по умолчанию `type` начинается с `image/`) */
  accept?: (file: File) => boolean;
  /** Набор адресов картинок в тексте изменился (и при открытии) — чтобы показать их как вложения или убрать */
  onChange?: (srcs: string[]) => void;
}

export interface TableOptions {
  /**
   * Отрисовать таблицу (исходник с `|`) в `dom`. Можно вернуть функцию уборки — её вызовут, когда виджет уйдёт.
   * По умолчанию — простая встроенная таблица с текстом ячеек.
   */
  render?: (source: string, dom: HTMLElement) => void | (() => void);
}

export interface LiveMarkdownOptions {
  /** Свои строчные токены: упоминания, предметы, теги */
  tokens?: readonly InlineToken[];
  /** Картинки `![…](…)`; `false` — показывать исходником */
  images?: ImageOptions | false;
  /** Таблицы вне курсора отрисованы; `false` — оставить текстом */
  tables?: TableOptions | false;
  phrases?: Partial<Phrases>;
  /** Язык Markdown (GFM) с буквенными списками. `false` — подключите свой `markdown()` сами (с `letterLists`) */
  language?: boolean;
  /** Сочетания живого Markdown и продолжение списков по Enter (по умолчанию включены) */
  keymap?: boolean;
  /** Встроенное оформление (CSS-переменные `--lmd-*`). `false` — только своё */
  theme?: boolean;
  /** Ctrl/Cmd+клик по ссылке. По умолчанию — новая вкладка */
  openLink?: (url: string) => void;
}

/** Перерисовать токены и картинки — например, когда догрузился справочник для значков */
export const refreshLivePreview = StateEffect.define<null>();

// ------------------------------------------------------------------ виджеты

/** Оформление не меняет исходник: при наведении курсора снова видна разметка. */
class TypographyWidget extends WidgetType {
  readonly text: string;
  readonly divider: boolean;
  constructor(text: string, divider = false) {
    super();
    this.text = text;
    this.divider = divider;
  }
  eq(other: TypographyWidget) {
    return this.text === other.text && this.divider === other.divider;
  }
  toDOM() {
    const dom = document.createElement('span');
    dom.textContent = this.text;
    if (this.divider) dom.className = 'lmd-labeled-rule';
    return dom;
  }
  ignoreEvent() {
    return false;
  }
}

class TokenWidget extends WidgetType {
  readonly text: string;
  readonly match: RegExpExecArray;
  readonly token: InlineToken;
  readonly generation: number;
  constructor(match: RegExpExecArray, token: InlineToken, generation: number) {
    super();
    this.text = match[0];
    this.match = match;
    this.token = token;
    this.generation = generation;
  }
  eq(other: TokenWidget) {
    return other.text === this.text && other.token === this.token && other.generation === this.generation;
  }
  toDOM(view: EditorView) {
    return this.token.render(this.match, view);
  }
  destroy(dom: HTMLElement) {
    this.token.destroy?.(dom);
  }
  ignoreEvent() {
    return false;
  }
}

class CheckboxWidget extends WidgetType {
  readonly checked: boolean;
  constructor(checked: boolean) {
    super();
    this.checked = checked;
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
  }
  toDOM() {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.checked;
    box.className = 'lmd-check';
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

/** Маркер пункта вне курсора: «• •» по уровню вложенности или номер «3.1.» */
class ListMarkWidget extends WidgetType {
  readonly text: string;
  constructor(text: string) {
    super();
    this.text = text;
  }
  eq(other: ListMarkWidget) {
    return other.text === this.text;
  }
  toDOM() {
    const mark = document.createElement('span');
    mark.className = 'lmd-bullet';
    mark.textContent = this.text;
    return mark;
  }
}

class ImageWidget extends WidgetType {
  readonly src: string;
  readonly alt: string;
  readonly opts: ImageOptions;
  readonly phrases: Phrases;
  readonly generation: number;
  constructor(src: string, alt: string, opts: ImageOptions, phrases: Phrases, generation: number) {
    super();
    this.src = src;
    this.alt = alt;
    this.opts = opts;
    this.phrases = phrases;
    this.generation = generation;
  }
  eq(other: ImageWidget) {
    return other.src === this.src && other.alt === this.alt && other.generation === this.generation;
  }
  toDOM() {
    const note = (text: string) => {
      const span = document.createElement('span');
      span.className = 'lmd-img-note';
      span.textContent = text;
      return span;
    };
    // Корень виджета не подменяем: CodeMirror принял бы новый узел за набранный текст и вписал подпись в документ
    const box = document.createElement('span');
    box.className = 'lmd-img-box';
    if (this.opts.pending?.(this.src)) {
      box.append(note(this.phrases.imageLoading));
      return box;
    }
    const img = document.createElement('img');
    img.className = 'lmd-img';
    img.alt = this.alt;
    let active = true;
    const missing = () => {
      if (active) box.replaceChildren(note(missingImage(this.phrases.imageNotFound, this.alt)));
    };
    img.addEventListener('error', missing, { once: true });
    cleanups.set(box, () => {
      active = false;
      img.removeEventListener('error', missing);
    });
    box.append(note(this.phrases.imageLoading));
    Promise.resolve()
      .then(() => (this.opts.resolve ? this.opts.resolve(this.src) : this.src))
      .then(imageUrl)
      .then((url) => {
        if (!active) return;
        if (!url) return missing();
        box.replaceChildren(img);
        img.src = url;
      }, missing);
    return box;
  }
  destroy(dom: HTMLElement) {
    cleanups.get(dom)?.();
    cleanups.delete(dom);
  }
  get estimatedHeight() {
    return 240;
  }
  ignoreEvent() {
    return false;
  }
}

// ------------------------------------------------------------------ списки

const isList = (n: SyntaxNode | null) =>
  n?.name === 'BulletList' || n?.name === 'OrderedList' || n?.name === 'LetterList';

/** Уровень пункта: сколько списков над ним (1 — верхний) */
function listDepth(item: SyntaxNode) {
  let depth = 0;
  for (let n: SyntaxNode | null = item.parent; n; n = n.parent) if (isList(n)) depth++;
  return depth;
}

/** Номер пункта: номер первого пункта списка + место среди соседей */
function itemNumber(state: EditorState, item: SyntaxNode) {
  const mark = item.parent?.firstChild?.getChild('ListMark');
  const start = mark ? parseInt(state.sliceDoc(mark.from, mark.to), 10) : 1;
  let index = 0;
  for (let n = item.prevSibling; n; n = n.prevSibling) if (n.name === 'ListItem') index++;
  return start + index;
}

/** Разделитель нумерованного списка, как набран в исходнике: «.» или «)» (иначе «.») */
function listDelim(state: EditorState, item: SyntaxNode) {
  const mark = item.parent?.firstChild?.getChild('ListMark');
  const m = mark ? /[.)]$/.exec(state.sliceDoc(mark.from, mark.to)) : null;
  return m ? m[0] : '.';
}

/** «3.1.2.» / «3.1.2)» — номера всех нумерованных пунктов-предков; разделитель — как в исходнике */
function outlineNumber(state: EditorState, item: SyntaxNode) {
  const parts: number[] = [];
  for (let n: SyntaxNode | null = item; n; n = n.parent)
    if (n.name === 'ListItem' && n.parent?.name === 'OrderedList') parts.unshift(itemNumber(state, n));
  return `${parts.join('.')}${listDelim(state, item)}`;
}

/** Текст маркера пункта вне курсора: «• •» по уровню вложенности, номер «3.1.» / «3.1)» или буква «б)» как набрана */
export function listMarker(state: EditorState, item: SyntaxNode) {
  const list = item.parent;
  if (list?.name === 'BulletList') return Array(listDepth(item)).fill('•').join(' ');
  if (list?.name === 'LetterList') {
    const mark = item.getChild('ListMark');
    return mark ? state.sliceDoc(mark.from, mark.to) : '';
  }
  return list?.name === 'OrderedList' ? outlineNumber(state, item) : '';
}

// ------------------------------------------------------------------ оформление по дереву

const hide = Decoration.replace({});
const mark = (cls: string) => Decoration.mark({ class: cls });
const line = (cls: string) => Decoration.line({ class: cls });

const INLINE: Record<string, string> = {
  Emphasis: 'lmd-em',
  StrongEmphasis: 'lmd-strong',
  Strikethrough: 'lmd-strike',
  InlineCode: 'lmd-code',
  Link: 'lmd-link',
};
const HIDDEN_MARKS = new Set(['EmphasisMark', 'StrikethroughMark', 'LinkMark', 'URL']);
/** Адрес внутри [текст](адрес) или ![](адрес) — служебная часть, прячется вне курсора */
const isLinkLike = (node: SyntaxNode | null) => node?.name === 'Link' || node?.name === 'Image';

const normLabel = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Подписи сносок `[подпись]: адрес` документа — они стоят только на верхнем уровне */
type Source = Pick<EditorState, 'sliceDoc'>;
function linkDefinitions(state: Source, root: SyntaxNode) {
  const labels = new Map<string, string>();
  for (let n = root.firstChild; n; n = n.nextSibling) {
    if (n.name !== 'LinkReference') continue;
    const label = n.getChild('LinkLabel');
    const url = n.getChild('URL');
    if (label && url) {
      const key = normLabel(state.sliceDoc(label.from + 1, label.to - 1));
      if (!labels.has(key)) labels.set(key, state.sliceDoc(url.from, url.to));
    }
  }
  return labels;
}

/**
 * Ссылка без адреса — `[текст]`, `[текст][]`, `[текст][метка]` или `![подпись]` — и без сноски с такой меткой.
 * Парсер считает её ссылкой, а при показе это обычный текст в скобках: скобки не прячем.
 */
export function isPlainBrackets(
  state: EditorState,
  node: SyntaxNode,
  definitions = linkDefinitions(state, syntaxTree(state).topNode),
) {
  if (!isLinkLike(node) || node.getChild('URL')) return false;
  return !definitions.has(referenceLabel(state, node));
}
function referenceLabel(state: Source, node: SyntaxNode) {
  const marks = node.getChildren('LinkMark');
  const label = node.getChild('LinkLabel');
  let text = label ? state.sliceDoc(label.from + 1, label.to - 1) : '';
  if (!normLabel(text) && marks.length >= 2) text = state.sliceDoc(marks[0].to, marks[1].from);
  return normLabel(text);
}

interface BuildContext {
  tokens: readonly InlineToken[];
  images: ImageOptions | false;
  phrases: Phrases;
  generation: number;
}

function build(view: EditorView, ctx: BuildContext): DecorationSet {
  const { state } = view;
  const sel = state.selection.ranges;
  // Без фокуса показываем всё оформлённым, как в просмотре
  const focused = view.hasFocus;
  /** Участок [from, to] задевает курсор/выделение — показываем исходник */
  const touched = (from: number, to: number) => focused && sel.some((r) => r.from <= to && r.to >= from);
  const activeLine = (pos: number) => {
    const l = state.doc.lineAt(pos);
    return touched(l.from, l.to);
  };

  // Декорации собираем списком и сортируем: дерево и регулярки идут вперемешку
  const out: { from: number; to: number; deco: Decoration }[] = [];
  const add = (from: number, to: number, deco: Decoration) => out.push({ from, to, deco });
  const addLine = (pos: number, deco: Decoration) => out.push({ from: pos, to: pos, deco });

  const labeledRanges: [number, number][] = [];
  const definitions = linkDefinitions(state, syntaxTree(state).topNode);

  for (const { from, to } of view.visibleRanges) {
    // Токены не часть грамматики Markdown (парсер может увидеть в них ссылку) — ищем регулярками
    const text = state.sliceDoc(from, to);
    const found = matchTokens(text, ctx.tokens)
      .map((hit) => ({ ...hit, from: hit.from + from, to: hit.to + from }))
      .filter((hit) => {
        for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(hit.from, 1); n; n = n.parent) {
          if (/Code|HTML|URL|LinkReference/.test(n.name) || (isLinkLike(n) && !isPlainBrackets(state, n, definitions)))
            return false;
        }
        return true;
      });

    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        if (found.some((t) => node.from >= t.from && node.to <= t.to)) return false;
        if (labeledRanges.some(([a, b]) => node.from >= a && node.to <= b)) return false;
        const name = node.name;
        const parent = node.node.parent;

        // Разделитель с подписью занимает отдельную строку обычного абзаца.
        if (name === 'Paragraph' && parent?.name === 'Document') {
          const paragraph = state.sliceDoc(node.from, node.to);
          for (const label of paragraph.matchAll(/^ {0,3}---[ \t]+(\S(?:[^\n]*?\S)?)[ \t]+---[ \t]*$/gm)) {
            const start = node.from + label.index;
            const end = start + label[0].length;
            if (!activeLine(start)) {
              labeledRanges.push([start, end]);
              add(start, end, Decoration.replace({ widget: new TypographyWidget(label[1], true) }));
            }
          }
        }

        const heading = /^ATXHeading(\d)$/.exec(name);
        if (heading) {
          addLine(state.doc.lineAt(node.from).from, line(`lmd-h lmd-h${heading[1]}`));
          return;
        }
        if (name === 'HeaderMark' && parent?.name.startsWith('ATXHeading')) {
          if (!activeLine(node.from)) {
            // Вместе с пробелом после #
            const end = Math.min(node.to + 1, state.doc.lineAt(node.from).to);
            add(node.from, end, hide);
          }
          return;
        }
        // [текст] без адреса — обычный текст: скобки видны, внутри работает остальное оформление
        if (isLinkLike(node.node) && isPlainBrackets(state, node.node, definitions)) return;
        if (name === 'LinkMark' && parent && isPlainBrackets(state, parent, definitions)) return;
        // \[ и подобные — обратная черта прячется вне курсора, остаётся сам знак
        if (name === 'Escape') {
          if (!touched(node.from, node.to)) add(node.from, node.from + 1, hide);
          return;
        }
        if (name === 'Image') {
          const address = linkAddress(state, node.node, definitions);
          if (ctx.images && address && !touched(node.from, node.to)) {
            const alt = state.sliceDoc(node.from + 2, node.node.getChildren('LinkMark')[1].from);
            const widget = new ImageWidget(address, alt, ctx.images, ctx.phrases, ctx.generation);
            add(node.from, node.to, Decoration.replace({ widget }));
          }
          return false;
        }
        if (INLINE[name]) {
          add(node.from, node.to, mark(INLINE[name]));
          return;
        }
        // Голая ссылка (https://…, www.…) и <https://…> — сам адрес и есть текст: не прячем, оформляем ссылкой
        if (name === 'URL' && !isLinkLike(parent)) {
          add(node.from, node.to, mark('lmd-link'));
          return;
        }
        if ((HIDDEN_MARKS.has(name) || (name === 'CodeMark' && parent?.name === 'InlineCode')) && parent) {
          if (!touched(parent.from, parent.to)) add(node.from, node.to, hide);
          return;
        }
        if (name === 'FencedCode' || name === 'CodeBlock') {
          for (let pos = node.from; pos <= node.to;) {
            const l = state.doc.lineAt(pos);
            addLine(l.from, line('lmd-codeblock'));
            pos = l.to + 1;
          }
          return false;
        }
        if (name === 'Blockquote') {
          for (let pos = node.from; pos <= node.to;) {
            const l = state.doc.lineAt(pos);
            addLine(l.from, line('lmd-quote'));
            pos = l.to + 1;
          }
          return;
        }
        if (name === 'QuoteMark') {
          if (!activeLine(node.from)) add(node.from, Math.min(node.to + 1, state.doc.lineAt(node.from).to), hide);
          return;
        }
        if (name === 'HorizontalRule') {
          if (!activeLine(node.from)) {
            addLine(state.doc.lineAt(node.from).from, line('lmd-hr'));
            add(node.from, node.to, hide);
          }
          return;
        }
        if (name === 'Table') {
          for (let pos = node.from; pos <= node.to;) {
            const l = state.doc.lineAt(pos);
            addLine(l.from, line('lmd-table'));
            pos = l.to + 1;
          }
          return;
        }
        if (name === 'ListMark' && parent && isList(parent.parent)) {
          if (activeLine(node.from)) return;
          // Пункт с чекбоксом: маркер списка прячем совсем, остаётся флажок
          if (parent.getChild('Task')) {
            add(node.from, Math.min(node.to + 1, state.doc.lineAt(node.from).to), hide);
            return;
          }
          add(node.from, node.to, Decoration.replace({ widget: new ListMarkWidget(listMarker(state, parent)) }));
          return;
        }
        if (name === 'TaskMarker') {
          if (!touched(node.from, node.to)) {
            const checked = /x/i.test(state.sliceDoc(node.from, node.to));
            add(node.from, node.to, Decoration.replace({ widget: new CheckboxWidget(checked) }));
            if (checked && parent) add(node.to, parent.to, mark('lmd-done'));
          }
          return;
        }
      },
    });

    // Только отдельное двойное тире в обычном тексте: URL, код и пользовательские токены сохраняем.
    for (const match of text.matchAll(/(?<![\S\\])--(?!\S)/g)) {
      const start = from + match.index;
      const end = start + 2;
      if (touched(start, end) || found.some((t) => start < t.to && end > t.from)) continue;
      let node: SyntaxNode | null = syntaxTree(state).resolveInner(start, 1);
      let plain = true;
      while (node) {
        if (/Code|Link|URL|Image|HTML|HorizontalRule|Table|Escape/.test(node.name)) {
          plain = false;
          break;
        }
        node = node.parent;
      }
      if (plain) add(start, end, Decoration.replace({ widget: new TypographyWidget('—') }));
    }

    for (const t of found) {
      if (touched(t.from, t.to)) add(t.from, t.to, mark(t.token.sourceClass ?? 'lmd-token-src'));
      else add(t.from, t.to, Decoration.replace({ widget: new TokenWidget(t.match, t.token, ctx.generation) }));
    }
  }

  out.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide);
  const builder = new RangeSetBuilder<Decoration>();
  let lastHideEnd = -1;
  for (const d of out) {
    // Пересекающиеся замены RangeSetBuilder не любит — внутренние пропускаем
    const isReplace = d.from !== d.to && (d.deco.spec.widget || d.deco === hide);
    if (isReplace && d.from < lastHideEnd) continue;
    builder.add(d.from, d.to, d.deco);
    if (isReplace) lastHideEnd = d.to;
  }
  return builder.finish();
}

// ------------------------------------------------------------------ таблицы — отрисованная таблица вне курсора

/** Встроенная таблица: текст ячеек как есть, без разметки внутри */
function renderPlainTable(source: string, dom: HTMLElement, tokens: readonly InlineToken[] = []) {
  const cells = (row: string) => {
    const text = row.trim();
    const separators = cellSeparators(text, tokens);
    if (separators[0] !== 0) separators.unshift(-1);
    if (separators.at(-1) !== text.length - 1) separators.push(text.length);
    return separators.slice(1).map((end, i) =>
      text
        .slice(separators[i] + 1, end)
        .trim()
        .replace(/\\\|/g, '|'),
    );
  };
  const rows = source.split('\n').filter((r) => r.trim());
  const table = document.createElement('table');
  table.className = 'lmd-table-view';
  rows.forEach((row, i) => {
    if (i === 1 && /^\s*\|?[\s:|-]+\|?\s*$/.test(row)) return;
    const tr = document.createElement('tr');
    for (const text of cells(row)) {
      const cell = document.createElement(i === 0 ? 'th' : 'td');
      cell.textContent = text;
      tr.append(cell);
    }
    (i === 0 ? (table.createTHead() as HTMLElement) : (table.tBodies[0] ?? table.createTBody())).append(tr);
  });
  dom.append(table);
}

class TableWidget extends WidgetType {
  readonly text: string;
  readonly opts: TableOptions;
  readonly hint: string;
  constructor(text: string, opts: TableOptions, hint: string) {
    super();
    this.text = text;
    this.opts = opts;
    this.hint = hint;
  }
  eq(other: TableWidget) {
    return other.text === this.text;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement('div');
    dom.className = 'lmd-table-widget';
    dom.title = this.hint;
    const cleanup = this.opts.render?.(this.text, dom);
    if (cleanup) cleanups.set(dom, cleanup);
    // Клик — курсор в ту же строку исходника: таблица раскрывается в текст с |
    dom.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('a,button,input,select,textarea')) return;
      e.preventDefault();
      const rows = [...dom.querySelectorAll('tr')];
      const row = rows.indexOf((e.target as HTMLElement).closest('tr')!);
      // Строка-разделитель | --- | есть в исходнике, но не в таблице
      const lineOffset = row <= 0 ? 0 : row + 1;
      const first = view.state.doc.lineAt(view.posAtDOM(dom));
      const target = view.state.doc.line(Math.min(first.number + lineOffset, view.state.doc.lines));
      view.dispatch({ selection: { anchor: Math.min(target.from + 2, target.to) } });
      view.focus();
    });
    return dom;
  }
  destroy(dom: HTMLElement) {
    cleanups.get(dom)?.();
    cleanups.delete(dom);
  }
  get estimatedHeight() {
    return 32 * this.text.split('\n').length;
  }
  ignoreEvent() {
    return true;
  }
}

const cleanups = new WeakMap<HTMLElement, () => void>();

/** Фокус редактора — в состоянии, чтобы без фокуса таблицы были отрисованы, даже если курсор в них */
const setFocus = StateEffect.define<boolean>();

function buildTables(state: EditorState, focused: boolean, opts: TableOptions, hint: string): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name !== 'Table')
        return (
          node.name === 'Document' ||
          node.name.endsWith('List') ||
          node.name === 'ListItem' ||
          node.name === 'Blockquote'
        );
      const from = state.doc.lineAt(node.from).from;
      const to = state.doc.lineAt(node.to).to;
      const inside = state.selection.ranges.some((r) => r.from <= to && r.to >= from);
      // Таблица внутри списка/цитаты — оставляем текстом: префиксы строк не часть таблицы
      if (from !== node.from) return false;
      if (!(focused && inside))
        builder.add(
          from,
          to,
          Decoration.replace({ widget: new TableWidget(state.sliceDoc(from, to), opts, hint), block: true }),
        );
      return false;
    },
  });
  return builder.finish();
}

function tablesField(opts: TableOptions, hint: string) {
  return StateField.define<{ focused: boolean; decos: DecorationSet }>({
    create: (state) => ({ focused: false, decos: buildTables(state, false, opts, hint) }),
    update(value, tr) {
      let focused = value.focused;
      for (const e of tr.effects) if (e.is(setFocus)) focused = e.value;
      if (
        focused === value.focused &&
        !tr.docChanged &&
        !tr.selection &&
        syntaxTree(tr.startState) === syntaxTree(tr.state)
      )
        return value;
      return { focused, decos: buildTables(tr.state, focused, opts, hint) };
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.decos),
  });
}

// ------------------------------------------------------------------ картинки: вставка файлов и список адресов

const normalizeAddress = (url: string) => url.replace(/^<(.*)>$/, '$1').replace(/\\([()\\])/g, '$1');

function linkAddress(state: Source, node: SyntaxNode, definitions: Map<string, string>) {
  const url = node.getChild('URL');
  const address = url ? state.sliceDoc(url.from, url.to) : definitions.get(referenceLabel(state, node));
  return address && normalizeAddress(address);
}

/** Разбор дерева исключает код и экранированные примеры, учитывает ссылки по метке. */
export function imageSources(text: string) {
  if (!text.includes('![')) return [];
  const tree = liveMarkdownLanguage.parser.parse(text);
  const state: Source = { sliceDoc: (a, b) => text.slice(a, b) };
  return collectImages(state, tree);
}

function collectImages(state: Source, tree: Tree) {
  const definitions = linkDefinitions(state, tree.topNode);
  const sources: string[] = [];
  tree.iterate({
    enter({ node }) {
      if (node.name !== 'Image') return;
      const address = linkAddress(state, node, definitions);
      if (address) sources.push(address);
    },
  });
  return sources;
}

function imageExtensions(opts: ImageOptions): Extension[] {
  const accept = opts.accept ?? ((f: File) => f.type.startsWith('image/'));
  const take = (files: FileList | undefined | null, pos: number, view: EditorView, e: Event) => {
    const images = [...(files ?? [])].filter(accept);
    if (!images.length || !opts.onFiles) return false;
    if (opts.onFiles(images, pos, view) === false) return false;
    e.preventDefault();
    return true;
  };
  const out: Extension[] = [
    EditorView.domEventHandlers({
      paste: (e, view) => take(e.clipboardData?.files, view.state.selection.main.head, view, e),
      drop: (e, view) =>
        take(
          e.dataTransfer?.files,
          view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head,
          view,
          e,
        ),
    }),
  ];
  if (opts.onChange) {
    const onChange = opts.onChange;
    const sources = (state: EditorState) =>
      syntaxTreeAvailable(state) && syntaxTree(state).topNode.name === 'Document'
        ? collectImages(state, syntaxTree(state))
        : imageSources(state.doc.toString());
    out.push(
      ViewPlugin.define((view) => {
        let last = sources(view.state);
        let active = true;
        // После создания вида — колбэк может менять состояние приложения
        queueMicrotask(() => {
          if (active) onChange(last);
        });
        return {
          update(u: ViewUpdate) {
            if (!u.docChanged) return;
            const next = sources(u.state);
            if (next.join('\n') === last.join('\n')) return;
            active = false;
            last = next;
            onChange(next);
          },
          destroy() {
            active = false;
          },
        };
      }),
    );
  }
  return out;
}

// ------------------------------------------------------------------ сборка

/**
 * Язык Markdown (GFM) с буквенными списками «a) / б)». Свой `markdown()` — добавьте в него `letterLists`.
 * Не через markdown(): тот тянет подсветку HTML/CSS/JS (~100 КБ), а нужна только разметка.
 */
export const liveMarkdownLanguage = new Language(
  markdownLanguage.data,
  (markdownLanguage.parser as MarkdownParser).configure(letterLists),
  [],
  'markdown',
);

// У GFM таблица распознаётся по числу ячеек заголовка. Скрываем внутренние
// разделители только на входе парсера. Длина, позиции и сам документ не меняются.
function tokenLanguage(tokens: readonly InlineToken[]) {
  if (!tokens.length) return liveMarkdownLanguage;
  const mask = (text: string) => {
    if (!text.includes('|')) return text;
    const chars = text.split('');
    for (const hit of matchTokens(text, tokens))
      for (let i = hit.from; i < hit.to; i++) if (chars[i] === '|') chars[i] = '¦';
    return chars.join('');
  };
  class TokenParser extends Parser {
    createParse(input: Input, fragments: readonly TreeFragment[], ranges: readonly { from: number; to: number }[]) {
      return liveMarkdownLanguage.parser.createParse(
        {
          length: input.length,
          lineChunks: input.lineChunks,
          chunk: (from) => mask(input.chunk(from)),
          read: (from, to) => mask(input.read(from, to)),
        },
        fragments,
        ranges,
      );
    }
  }
  return new Language(markdownLanguage.data, new TokenParser(), [], 'markdown');
}

/** Живой Markdown для CodeMirror 6 — одно расширение со всеми частями */
export function liveMarkdown(options: LiveMarkdownOptions = {}): Extension {
  const phrases: Phrases = { ...defaultPhrases, ...options.phrases };
  const tokens = options.tokens ?? [];
  const images = options.images === false ? false : (options.images ?? {});
  const openLink =
    options.openLink ??
    ((url: string) => {
      if (!/[\u0000-\u0020]/.test(url) && (/^(https?:|mailto:)/i.test(url) || !/^[^/?#]*:/.test(url)))
        window.open(url, '_blank', 'noreferrer');
    });

  const preview = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      generation = 0;
      constructor(view: EditorView) {
        this.decorations = build(view, { tokens, images, phrases, generation: this.generation });
      }
      update(u: ViewUpdate) {
        const refresh = u.transactions.some((t) => t.effects.some((e) => e.is(refreshLivePreview)));
        if (refresh) this.generation++;
        if (
          u.docChanged ||
          u.selectionSet ||
          u.focusChanged ||
          u.viewportChanged ||
          refresh ||
          syntaxTree(u.startState) !== syntaxTree(u.state)
        )
          this.decorations = build(u.view, { tokens, images, phrases, generation: this.generation });
      }
    },
    {
      decorations: (v) => v.decorations,
      eventHandlers: {
        mousedown(e, view) {
          const target = e.target as HTMLElement;
          if (target instanceof HTMLInputElement && target.classList.contains('lmd-check')) {
            const pos = view.posAtDOM(target);
            const text = view.state.sliceDoc(pos, pos + 3);
            if (/^\[[ xX]\]$/.test(text)) {
              view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: text[1] === ' ' ? 'x' : ' ' } });
              e.preventDefault();
              return true;
            }
          }
          // Ctrl/Cmd+клик по ссылке — открыть
          if (e.metaKey || e.ctrlKey) {
            const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
            if (pos === null) return false;
            for (let n: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, 1); n; n = n.parent) {
              let href: string | undefined;
              if (n.name === 'Link')
                href = linkAddress(view.state, n, linkDefinitions(view.state, syntaxTree(view.state).topNode));
              else if (n.name === 'URL' && !isLinkLike(n.parent))
                href = normalizeAddress(view.state.sliceDoc(n.from, n.to));
              if (!href) continue;
              openLink(/^www\./i.test(href) ? 'https://' + href : href);
              e.preventDefault();
              return true;
            }
          }
          return false;
        },
      },
    },
  );

  const ext: Extension[] = [];
  if (options.language !== false) ext.push(tokenLanguage(tokens));
  if (options.keymap !== false)
    // Свои команды раньше стандартных: Tab/Shift+Tab — вложенность списков и ячейки таблиц, Backspace за маркером,
    // Ctrl+B/I/E/K, Ctrl+Enter — чекбокс; затем Enter продолжает список
    ext.push(Prec.high(keymap.of(markdownKeys(tokens))), Prec.high(keymap.of(markdownKeymap)));
  ext.push(preview);
  if (options.tables !== false) {
    ext.push(
      tablesField(
        options.tables?.render ? options.tables : { render: (src, dom) => renderPlainTable(src, dom, tokens) },
        phrases.tableHint,
      ),
      EditorView.focusChangeEffect.of((_, focusing) => setFocus.of(focusing)),
    );
  }
  if (images) ext.push(imageExtensions(images));
  if (options.theme !== false) ext.push(liveMarkdownTheme);
  return ext;
}
