/** Правила одинаковы для редактора и просмотра. Исходная регулярка не меняется. */
export interface TokenPattern {
  pattern: RegExp;
  sourceClass?: string;
}

export interface TokenMatch<T> {
  from: number;
  to: number;
  token: T;
  match: RegExpExecArray;
}

export function escaped(text: string, index: number) {
  let n = 0;
  while (text[--index] === '\\') n++;
  return n % 2 !== 0;
}

/** Первым выигрывает самое левое совпадение, при равенстве — порядок правил. */
export function matchTokens<T extends TokenPattern>(text: string, tokens: readonly T[]) {
  const hits: TokenMatch<T>[] = [];
  for (const token of tokens) {
    const { source, flags } = token.pattern;
    for (const match of text.matchAll(new RegExp(source, flags.includes('g') ? flags : flags + 'g'))) {
      if (!match[0] || /[\r\n]/.test(match[0]) || escaped(text, match.index)) continue;
      hits.push({ from: match.index, to: match.index + match[0].length, token, match });
    }
  }
  let end = 0;
  return hits
    .sort((a, b) => a.from - b.from)
    .filter((hit) => {
      if (hit.from < end) return false;
      end = hit.to;
      return true;
    });
}

/** Позиции разделителей в строке таблицы. Внутренние | токенов не делят ячейки. */
export function cellSeparators(text: string, tokens: readonly TokenPattern[]) {
  const hits = matchTokens(text, tokens);
  const result: number[] = [];
  let i = 0;
  for (let pos = 0; pos < text.length; pos++) {
    if (text[pos] !== '|' || escaped(text, pos)) continue;
    while (i < hits.length && hits[i].to <= pos) i++;
    if (!hits[i] || hits[i].from > pos) result.push(pos);
  }
  return result;
}
