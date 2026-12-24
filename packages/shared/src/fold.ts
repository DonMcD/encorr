const LETTERS: Record<string, string> = {
  ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i',
};

/** Normalises text so that spelling variants of the same name compare equal. */
export function fold(text: string): string {
  const base = text
    .normalize('NFKD')
    // Only Latin-style accents: stripping every mark would damage Japanese and Korean.
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[øßæœłđðþı]/g, (c) => LETTERS[c]!);
  const words = base
    .replace(/(?<=\p{L})\$|\$(?=\p{L})/gu, 's')
    .replace(/(?<=\p{L})!(?=\p{L})/gu, 'i')
    .replace(/['’‘`´]/g, '')
    .replace(/(?<=(?:^|[^\p{L}\p{N}])\p{L})\.(?=\p{L}(?:\.|$|\s))/gu, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
  // Names made only of symbols, such as "!!!", are kept as they are.
  return words || base.trim().replace(/\s+/g, ' ');
}
