import { describe, expect, it } from 'vitest';
import { linkify } from '../lib/linkify';

const links = (text: string): string[] => linkify(text).flatMap((p) => (p.type === 'link' ? [p.value] : []));

describe('linkify', () => {
  it('returns plain text untouched', () => {
    expect(linkify('Артикли + 10 слов')).toEqual([{ type: 'text', value: 'Артикли + 10 слов' }]);
    expect(linkify('')).toEqual([]);
  });

  it('splits text around links and loses nothing', () => {
    const text = 'Видео: https://youtu.be/abc?t=10, потом http://example.com/a.';
    expect(links(text)).toEqual(['https://youtu.be/abc?t=10', 'http://example.com/a']);
    expect(linkify(text).map((p) => p.value).join('')).toBe(text);
  });

  it('handles brackets around and inside a URL', () => {
    expect(links('(см. https://example.com/x)')).toEqual(['https://example.com/x']);
    expect(links('https://ru.wikipedia.org/wiki/Ser_(verb)')).toEqual(['https://ru.wikipedia.org/wiki/Ser_(verb)']);
  });

  it('never links other schemes', () => {
    expect(links('javascript:alert(1) data:text/html,x ftp://example.com https://')).toEqual([]);
  });
});
