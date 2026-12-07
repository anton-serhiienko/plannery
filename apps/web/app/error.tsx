'use client';

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center px-6 text-center">
      <h1 className="text-xl font-semibold">Что-то пошло не так</h1>
      <p className="mt-2 text-sm text-muted">Проверь соединение и попробуй ещё раз.</p>
      <button type="button" onClick={reset} className="mt-6 h-11 rounded-xl bg-accent px-5 font-semibold text-accent-fg">
        Повторить
      </button>
    </main>
  );
}
