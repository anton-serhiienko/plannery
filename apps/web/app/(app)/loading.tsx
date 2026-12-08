export default function Loading() {
  return (
    <div role="status" aria-busy="true" className="space-y-3 pt-20">
      <span className="sr-only">Загрузка…</span>
      {[0, 1, 2].map((i) => (
        <div key={i} aria-hidden="true" className="h-24 rounded-2xl bg-surface motion-safe:animate-pulse" />
      ))}
    </div>
  );
}
