# Plannery

Ежедневные повторяющиеся задачи, у которых описание дня берётся из плана.
Планы создаются и правятся из чатов Claude через MCP-сервер.

> README дополняется по мере этапов. Готово: этап 1 (база данных), этап 2 (MCP-сервер локально), этап 3 (деплой MCP + подключение к Claude), этап 4 (PWA-клиент).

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

## PWA-клиент локально (этап 4)
```bash
cp apps/web/.env.example apps/web/.env.local   # вставь PUBLISHABLE_KEY из `pnpm exec supabase status`
pnpm dev:web                                   # http://localhost:3000, вход: dev@plannery.local / plannery-dev-123
```
Service worker регистрируется только в production-сборке (`pnpm --filter @plannery/web build && … start`).
Иконки генерируются из SVG: `node apps/web/scripts/generate-icons.mjs`.

## Деплой (этап 3)

### База (Supabase, бесплатный тариф)
```bash
pnpm exec supabase login
pnpm exec supabase link --project-ref <project-ref>
pnpm exec supabase db push --remote          # миграции; seed в облако не попадает
```
Своего пользователя создай в дашборде: Authentication → Users → Add user (Auto Confirm).
Публичная регистрация выключена.

### MCP-сервер (Cloudflare Workers, бесплатный тариф)
`SUPABASE_URL` лежит в `apps/mcp/wrangler.jsonc` (не секрет). Секреты задаются один раз:
```bash
cd apps/mcp
pnpm exec wrangler login
pnpm exec wrangler secret put SUPABASE_SECRET_KEY   # Supabase → Project Settings → API Keys → secret (sb_secret_…)
pnpm exec wrangler secret put OWNER_USER_ID         # id твоего пользователя из auth.users
pnpm exec wrangler secret put MCP_PATH_SECRET       # openssl rand -hex 32
pnpm exec wrangler deploy
```
URL коннектора: `https://<worker>.<subdomain>.workers.dev/mcp/<MCP_PATH_SECRET>`.

**Ротация секрета** (если URL утёк): `wrangler secret put MCP_PATH_SECRET` с новым значением,
затем удалить коннектор в Claude и добавить заново с новым URL. Старый URL сразу начинает отвечать 404.

### Риски секрета в URL (MVP)
- URL — это пароль. Кто его знает, получает полный доступ к задачам и планам на чтение и запись.
- Он хранится в настройках коннектора Claude и может попасть в скриншоты, историю браузера, логи прокси.
  Логи вызовов Workers (invocation logs) с URL выключены в `wrangler.jsonc`.
- Worker работает с secret-ключом Supabase, который обходит RLS. Все запросы фильтруются по `OWNER_USER_ID`.
- Prompt injection: модель может сама вызвать инструмент. У `set_plan` и `update_plan_steps` стоит
  `destructiveHint`, не давай им «Allow always». Удаления задач через MCP нет.
- Безопаснее будет OAuth (этап 5).

### PWA (Vercel, Hobby)
1. vercel.com → **Add New → Project** → импортируй репозиторий из GitHub.
2. **Root Directory:** `apps/web` (Framework: Next.js определится сам).
3. **Environment Variables:**
   - `NEXT_PUBLIC_SUPABASE_URL` = `https://<project-ref>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = publishable-ключ (Supabase → Project Settings → API Keys)
   - `ENABLE_EXPERIMENTAL_COREPACK` = `1` (Vercel возьмёт pnpm из `packageManager`)
4. **Deploy.** Дальше каждый push в `main` деплоится автоматически.

Установка на телефон: открой сайт → iOS Safari: «Поделиться → На экран „Домой“»;
Android Chrome: меню → «Установить приложение».

## Подключение к Claude
1. claude.ai → **Customize → Connectors** → **+ Add** → **Add custom connector**.
2. Name: `Plannery`, URL: полный URL коннектора с секретом.
3. Sign-in method: **No sign-in** → **Add**.
4. В карточке коннектора, Tool permissions: чтение (`list_tasks`, `get_today`, `get_progress`)
   можно разрешить всегда, запись — оставить с подтверждением.
5. В чате: **+** внизу слева → **Connectors** → включить Plannery.

Коннектор, добавленный на claude.ai, работает и в Claude Desktop, и в мобильных приложениях.
На тарифе Free доступен один custom connector.

## Устройство
- `supabase/migrations` — схема, RLS, RPC-функции (`get_day`, `mark_done`, `set_plan`, `apply_step_ops`).
- `packages/db` — типы, чистая логика (даты, расписание, текущий шаг, серия), repo-функции для MCP и веба.
- `apps/web` — Next.js 16 PWA: «Сегодня», задачи, план, история. Server Actions + RLS (сессия пользователя).
- `apps/mcp` — Cloudflare Worker: `createMcpHandler` (stateless, Streamable HTTP) + MCP SDK v2, секрет в пути.

### Правила дня
- «Сегодня» — дата в часовом поясе пользователя (`profiles.timezone`, по умолчанию `Europe/Kyiv`).
- Описание дня — первый шаг плана со статусом `pending`; без плана — название задачи.
- Пропущенный день не сдвигает план: шаг сдвигает только `mark_done`.
- Запись дня создаётся лениво; пока день не выполнен, описание обновляется при правке плана,
  после `mark_done` замораживается.
- Отметка задним числом не тратит шаг, если более поздний день уже выполнен.
