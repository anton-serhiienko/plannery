'use client';

export function DeleteTaskButton({ action, title }: { action: () => Promise<void>; title: string }) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm(`Удалить задачу «${title}» вместе с планом и историей? Это необратимо.`)) e.preventDefault();
      }}
    >
      <button type="submit" className="text-sm text-danger hover:underline">
        Удалить задачу
      </button>
    </form>
  );
}
