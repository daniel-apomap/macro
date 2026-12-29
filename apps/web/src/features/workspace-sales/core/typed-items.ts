import type { Catalog, Selection } from './pricing';

export type TypedItem = {
  itemId: string;
  quantity: number;
  isOptional: boolean;
};

const plain = (text: string) =>
  text
    .toLocaleLowerCase()
    .replaceAll('ß', 'ss')
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const separators = /,|;|\+|&|\bund\b|\band\b/i;
const optionalWord = /\b(?:optional|option|opt)\b/;

/** How well a word fits a name: 0 not at all, 3 for a whole word. */
function wordFit(word: string, name: string): number {
  const words = name.split(' ');
  if (words.includes(word)) return 3;
  // Endings of the plural, in German and English.
  const stem = word.replace(/(?:en|er|e|n|s)$/, '');
  if (stem.length >= 3 && words.some((entry) => entry.startsWith(stem)))
    return 2;
  return word.length >= 3 && name.includes(word) ? 1 : 0;
}

/**
 * Reads what someone typed, such as "2 readers, cover optional". A part that
 * fits nothing, or two items equally well, is left out rather than guessed.
 */
export function readTypedItems(text: string, catalog: Catalog): TypedItem[] {
  const found: TypedItem[] = [];
  for (const part of text.split(separators)) {
    const words = plain(part);
    const isOptional = optionalWord.test(words);
    // Only a number in front counts units; others belong to a name.
    const [, count, rest = ''] =
      /^(?:(\d{1,4})(?: ?x)? )?(.*)$/.exec(
        words.replace(optionalWord, ' ').replace(/ +/g, ' ').trim()
      ) ?? [];
    const name = rest.split(' ').filter(Boolean);
    if (name.length === 0) continue;

    const ranked = catalog.items
      .filter((item) => item.active)
      .map((item) => {
        const fits = name.map((word) => wordFit(word, plain(item.name)));
        const isMatch = fits.every((fit) => fit > 0);
        return {
          item,
          score: isMatch ? fits.reduce((sum, fit) => sum + fit, 0) : 0,
          // Among equal fits, the name that says nothing more is meant.
          extraWords: plain(item.name).split(' ').length - name.length,
        };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.extraWords - b.extraWords);
    const [best, next] = ranked;
    if (
      !best ||
      (next?.score === best.score && next.extraWords === best.extraWords)
    )
      continue;

    found.push({
      itemId: best.item.id,
      quantity: Math.min(
        best.item.maxQuantity ?? 9999,
        Math.max(1, Number(count ?? 1))
      ),
      isOptional,
    });
  }
  return found;
}

/** Adds items, or more of those already chosen. */
export function withItems(
  selection: Selection,
  items: TypedItem[],
  catalog: Catalog
): Selection {
  const chosen = selection.items.map((entry) => ({ ...entry }));
  for (const { itemId, quantity, isOptional } of items) {
    const existing = chosen.find((entry) => entry.itemId === itemId);
    const most =
      catalog.items.find((entry) => entry.id === itemId)?.maxQuantity ?? 9999;
    if (existing) {
      existing.quantity = Math.min(most, existing.quantity + quantity);
      if (isOptional) existing.optional = true;
    } else {
      chosen.push({
        itemId,
        quantity: Math.min(most, quantity),
        optional: isOptional,
        extraQuantities: {},
      });
    }
  }
  return { ...selection, items: chosen };
}
