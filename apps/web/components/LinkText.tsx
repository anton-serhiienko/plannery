import { linkify } from '@/lib/linkify';

/** Text whose http(s) URLs are tappable. */
export function LinkText({ text }: { text: string }) {
  return linkify(text).map((part, i) =>
    part.type === 'link' ? (
      <a
        key={i}
        href={part.href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-accent underline underline-offset-2 wrap-anywhere"
      >
        {part.value}
      </a>
    ) : (
      part.value
    ),
  );
}
