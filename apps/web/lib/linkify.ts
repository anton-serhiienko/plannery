export type TextPart = { type: 'text'; value: string } | { type: 'link'; value: string; href: string };

const URL_RE = /https?:\/\/[^\s<>"«»]+/gi;

/** Drops punctuation that ends the sentence, not the URL; keeps a ")" that closes a "(" inside it. */
function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.at(-1) ?? '';
    const unbalanced = last === ')' && url.split(')').length > url.split('(').length;
    if (!unbalanced && !/[.,;:!?'\]}…]/.test(last)) return url;
    url = url.slice(0, -1);
  }
}

/** Splits text into plain parts and http(s) links. */
export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let pos = 0;
  for (const match of text.matchAll(URL_RE)) {
    const value = trimUrl(match[0]);
    if (!URL.canParse(value)) continue;
    if (match.index > pos) parts.push({ type: 'text', value: text.slice(pos, match.index) });
    parts.push({ type: 'link', value, href: new URL(value).href });
    pos = match.index + value.length;
  }
  if (pos < text.length) parts.push({ type: 'text', value: text.slice(pos) });
  return parts;
}
