# Plannery

Ежедневные повторяющиеся задачи, у которых описание дня берётся из плана.
Планы создаются и правятся из чатов Claude через MCP-сервер.

> README дополняется по мере этапов. Готово: этап 1 (база данных), этап 2 (MCP-сервер локально).

## Требования
- Node.js ≥ 22, pnpm (через corepack)
- Docker Desktop (для локального Supabase)

## Локальный запуск (этап 1)
```bash
pnpm install
pnpm db:start      # поднимает Postgres/Auth/Studio в Docker, применяет миграции и seed
pnpm test          # unit + интеграционные тесты packages/db (нужна запущенная БД)
```
- Studio: http://127.0.0.1:54323
- Тестовый пользователь из seed: `dev@plannery.local` / `plannery-dev-123`

Полезное:
```bash
pnpm db:reset      # пересоздать БД с нуля: миграции + seed
pnpm db:types      # перегенерировать packages/db/src/database.types.ts после изменения схемы
pnpm exec supabase db lint
```

## MCP-сервер локально (этап 2)
```bash
cp apps/mcp/.dev.vars.example apps/mcp/.dev.vars   # вставь SECRET_KEY из `pnpm exec supabase status`
pnpm dev:mcp                                       # wrangler dev на http://127.0.0.1:8787
pnpm inspector                                     # MCP Inspector в браузере
```
В Inspector: Transport **Streamable HTTP**, URL `http://127.0.0.1:8787/mcp/<MCP_PATH_SECRET>`.
Любой другой путь отвечает 404.

Инструменты: `list_tasks`, `create_task`, `update_task`, `get_today`, `set_plan`,
`update_plan_steps`, `mark_done`, `get_progress`. Задачу можно указать по id или точному названию.

## Устройство
- `supabase/migrations` — схема, RLS, RPC-функции (`get_day`, `mark_done`, `set_plan`, `apply_step_ops`).
- `packages/db` — типы, чистая логика (даты, расписание, текущий шаг, серия), repo-функции для MCP и веба.
- `apps/mcp` — Cloudflare Worker: `createMcpHandler` (stateless, Streamable HTTP) + MCP SDK v2, секрет в пути.

### Правила дня
- «Сегодня» — дата в часовом поясе пользователя (`profiles.timezone`, по умолчанию `Europe/Kyiv`).
- Описание дня — первый шаг плана со статусом `pending`; без плана — название задачи.
- Пропущенный день не сдвигает план: шаг сдвигает только `mark_done`.
- Запись дня создаётся лениво; пока день не выполнен, описание обновляется при правке плана,
  после `mark_done` замораживается.
- Отметка задним числом не тратит шаг, если более поздний день уже выполнен.
