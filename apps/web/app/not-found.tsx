import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center px-6 text-center">
      <h1 className="text-xl font-semibold">Не найдено</h1>
      <Link href="/" className="mt-4 text-accent">
        На главную
      </Link>
    </main>
  );
}
