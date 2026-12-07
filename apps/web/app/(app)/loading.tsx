export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Загрузка" className="space-y-3 pt-20">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-24 animate-pulse rounded-2xl bg-surface" />
      ))}
    </div>
  );
}
