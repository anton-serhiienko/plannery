# Plannery

[![CI](https://github.com/anton-serhiienko/plannery/actions/workflows/ci.yml/badge.svg)](https://github.com/anton-serhiienko/plannery/actions/workflows/ci.yml)

Ежедневные повторяющиеся задачи, у которых описание дня берётся из плана.
Планы создаются и правятся из чатов Claude через MCP-сервер.

- Как устроено: [ARCHITECTURE.md](ARCHITECTURE.md)
- Как работать с репозиторием (и инструкции для Claude Code): [CLAUDE.md](CLAUDE.md)

> README дополняется по мере этапов. Готово: этап 1 (база данных), этап 2 (MCP-сервер локально), этап 3 (деплой MCP + подключение к Claude), этап 4 (PWA-клиент), этап 5 (OAuth, админ и одобрения).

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
cp apps/mcp/.dev.vars.example apps/mcp/.dev.vars   # вставь PUBLISHABLE_KEY из `pnpm exec supabase status`
pnpm dev:mcp                                       # wrangler dev на http://localhost:8787
pnpm dev:web                                       # страница входа и согласия на http://localhost:3000
pnpm inspector                                     # MCP Inspector в браузере
```
В Inspector: Transport **Streamable HTTP**, URL `http://localhost:8787/mcp`, затем **Open Auth Settings →
Quick OAuth Flow**: вход `dev@plannery.local` / `plannery-dev-123` и «Одобрить и разрешить».
Локальный Supabase подписывает токены ES256-ключом из `supabase/signing_keys.json`
(создать: `echo '[]' > supabase/signing_keys.json && pnpm exec supabase gen signing-key --algorithm ES256 --append`;
CLI пишет ключ прямо в файл из `signing_keys_path`, но без существующего файла падает).

Инструменты: `list_tasks`, `create_task`, `update_task`, `get_today`, `set_plan`, `update_plan`,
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
`SUPABASE_URL` и `SUPABASE_PUBLISHABLE_KEY` лежат в `apps/mcp/wrangler.jsonc` (оба публичные).
```bash
cd apps/mcp
pnpm exec wrangler login
pnpm exec wrangler deploy
```
URL коннектора: `https://<worker>.<subdomain>.workers.dev/mcp`. Без токена сервер отвечает 401 и
указывает клиенту, где войти (`/.well-known/oauth-protected-resource/mcp` → Supabase Auth).

**Переходный режим (старый секретный URL).** Пока заданы секреты `MCP_PATH_SECRET`,
`SUPABASE_SECRET_KEY` и `OWNER_USER_ID`, продолжает работать `/mcp/<secret>`. Чтобы выключить:
```bash
pnpm exec wrangler secret delete MCP_PATH_SECRET
pnpm exec wrangler secret delete SUPABASE_SECRET_KEY
pnpm exec wrangler secret delete OWNER_USER_ID
```

### Авторизация MCP: OAuth 2.1 через Supabase Auth
Как это работает:
1. Claude обращается к `/mcp`, получает 401 и адрес метаданных.
2. Claude регистрируется как приложение (динамическая регистрация, DCR) и отправляет тебя на вход.
3. Ты входишь в Plannery и видишь страницу согласия `/oauth/consent`: название приложения и домен возврата.
4. После «Разрешить» Claude получает токен (ES256 JWT, 1 час + refresh). Worker проверяет его по JWKS
   и ходит в базу **от твоего имени с publishable-ключом**, поэтому работает RLS. Secret-ключ серверу не нужен.

**Одобрение админом.** Админ — один пользователь (`profiles.is_admin`), через API его не назначить.
- Новые пользователи могут зарегистрироваться (`/signup`), но до одобрения видят только «ожидает одобрения».
- Новые приложения (DCR) не получают данных, пока админ их не одобрит. Проверка стоит в RLS по клейму
  `client_id` токена, поэтому работает даже для уже выданных токенов: блокировка в админке срабатывает сразу.
- Админ одобряет пользователей и приложения на экране «Админ». Новое приложение можно одобрить прямо
  на странице согласия («Одобрить и разрешить»).

Настройки Supabase (дашборд):
- **Authentication → JWT Keys:** асимметричный ключ (ECC P-256) должен быть текущим.
- **Authentication → OAuth Server:** включить, Authorization Path `/oauth/consent`, разрешить dynamic client registration.
- **Authentication → URL Configuration:** Site URL = адрес PWA на Vercel.
- **Authentication → Sign In / Providers → Email:** регистрация включена. Подтверждение email выключено:
  встроенная почта Supabase отправляет письма только участникам организации, а доступ всё равно
  открывает только админ. Для подтверждения email подключи свой SMTP (например, Resend, бесплатный тариф).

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

## CI
`.github/workflows/ci.yml` запускается на каждый push в `main` и на pull request:
typecheck, unit-тесты, локальный Supabase в Docker, линтер схемы, интеграционные тесты (db + MCP,
включая OAuth-поток) и сборка PWA. Репозиторий публичный, поэтому минуты Actions бесплатны.

## Бэкапы
На Supabase Free нет автоматических бэкапов, поэтому их делаем сами.

**Вручную (локально):**
```bash
pnpm db:backup        # → backups/<дата>/{roles,schema,data}.sql (папка в .gitignore)
```
Работает через привязанный проект (`supabase link`), пароль БД не нужен.

**Автоматически (GitHub Actions, `.github/workflows/backup.yml`):** каждый день в 03:17 UTC
(и вручную: Actions → Database backup → Run workflow).

> **Сейчас расписание выключено**, пока не заданы секреты ниже. Чтобы включить: задать секреты, проверить
> ручным запуском, затем раскомментировать `schedule` в `backup.yml`. Пока оно выключено, проект не
> «пингуется» и может уснуть после 7 дней без использования приложения.
 Дамп шифруется (`gpg`, AES-256) и сохраняется
артефактом на 30 дней. Шифрование обязательно: репозиторий публичный, а артефакты публичных
репозиториев может скачать любой залогиненный пользователь GitHub. Заодно workflow обращается к
Supabase, поэтому бесплатный проект не уснёт от неактивности.

Секреты репозитория (Settings → Secrets and variables → Actions → New repository secret):
- `SUPABASE_DB_URL`: Supabase → **Connect** → **Session pooler**, строка вида
  `postgresql://postgres.<ref>:<пароль>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`.
  Пароль БД: Project Settings → Database (можно сбросить). Спецсимволы в пароле — URL-encoded.
- `BACKUP_PASSPHRASE`: длинная случайная фраза (`openssl rand -base64 32`). **Сохрани её в менеджере
  паролей:** без неё бэкап не расшифровать.

В дамп **не** попадают сессии, refresh-токены, одноразовые токены и журнал входов: они не нужны для
восстановления. После восстановления все входят заново.

GitHub отключает расписание в публичных репозиториях после 60 дней без коммитов (присылает письмо);
включить обратно: Actions → Database backup → Enable workflow.

**Восстановление** в новый проект Supabase:
```bash
gpg --decrypt plannery-backup-YYYY-MM-DD.tar.gz.gpg | tar -xzf -     # спросит BACKUP_PASSPHRASE
pnpm exec supabase link --project-ref <новый-ref>
pnpm exec supabase db push --remote --yes                            # схема из миграций
psql --single-transaction --variable ON_ERROR_STOP=1 \
  --command 'SET session_replication_role = replica' \
  --file data.sql --dbname "<SUPABASE_DB_URL нового проекта>"          # данные
```
`schema.sql` и `roles.sql` — справочные копии; схему восстанавливают миграции, чтобы сохранилась история
`db push`. Затем настрой Auth (раздел выше), обнови `SUPABASE_URL` и ключи в Worker'е и Vercel и
переподключи коннектор в Claude: новые ключи подписи делают старые токены недействительными.

## Подключение к Claude
1. claude.ai → **Customize → Connectors** → **+ Add** → **Add custom connector**.
2. Name: `Plannery`, URL: `https://<worker>.<subdomain>.workers.dev/mcp` (без секрета).
3. Sign-in method: **OAuth** (Claude определит сам) → **Add** → **Connect**.
4. Откроется вход в Plannery и страница согласия. Проверь, что домен возврата `claude.ai`, и нажми
   «Одобрить и разрешить» (первый раз) или «Разрешить».
4. В карточке коннектора, Tool permissions: чтение (`list_tasks`, `get_today`, `get_progress`)
   можно разрешить всегда, запись — оставить с подтверждением.
5. В чате: **+** внизу слева → **Connectors** → включить Plannery.

Коннектор, добавленный на claude.ai, работает и в Claude Desktop, и в мобильных приложениях.
На тарифе Free доступен один custom connector.

## Подключение к ChatGPT (Developer mode)
Не проверялось: у автора только Claude. По документации OpenAI:
1. ChatGPT → Settings → Apps → Advanced settings → включить **Developer mode**.
2. Создать приложение (connector) с URL `https://<worker>.<subdomain>.workers.dev/mcp`, авторизация **OAuth**.
3. ChatGPT зарегистрируется через DCR; админ одобряет его на странице согласия или в «Админ».

Доступность по тарифам в документации противоречива: страница для разработчиков упоминает Plus и Pro,
справочный центр — только Business и Enterprise/Edu. Проверь в настройках своего аккаунта.
Инструменты без `readOnlyHint` ChatGPT считает изменяющими и спрашивает подтверждение.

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
