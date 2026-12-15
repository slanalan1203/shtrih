export const pdfPageLimit = 20;

export function parsePdfPages(value: string, count: number, single = false) {
  const invalid = (error: string) => ({ pages: [] as number[], error });
  const list = value.trim();
  if (!list) return invalid('');
  if (single && !/^\d+$/.test(list)) return invalid('Укажите один номер страницы.');
  const pages = new Set<number>();
  const limit = single ? 1 : pdfPageLimit;
  for (const token of list.split(/[,;]/)) {
    const range = /^(\d+)(?:\s*[-–—−]\s*(\d+))?$/.exec(token.trim());
    if (!range) return invalid('Укажите номера через запятую, например 1, 3–5.');
    const from = Number(range[1]);
    const to = Number(range[2] ?? range[1]);
    if (
      !Number.isSafeInteger(from) ||
      !Number.isSafeInteger(to) ||
      from < 1 ||
      to > count ||
      from > count ||
      to < 1
    )
      return invalid('В этом PDF доступны страницы от 1 до ' + count + '.');
    if (from > to) return invalid('Начните диапазон с меньшего номера.');
    // Stop at the first page over the limit, even with a very long range.
    for (let n = from; n <= to; n++) {
      pages.add(n);
      if (pages.size > limit) return invalid('За один раз можно добавить до ' + limit + ' страниц.');
    }
  }
  return { pages: [...pages].sort((a, b) => a - b), error: '' };
}

export function pdfPageList(pages: number[]) {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const list: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (sorted[i + 1] === sorted[i] + 1) i++;
    list.push(start === sorted[i] ? String(start) : start + '–' + sorted[i]);
  }
  return list.join(', ');
}
