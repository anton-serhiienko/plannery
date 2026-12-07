# Архитектура Plannery

Plannery — личное приложение с ежедневными повторяющимися задачами. Описание каждого дня берётся из плана.
Планы создаются и правятся **из обычных чатов Claude (или ChatGPT) через MCP**. Пользователь отмечает
выполнение в PWA на телефоне или десктопе.

## Принципы

- **Никаких вызовов LLM API.** «Думает» чат пользователя по его подписке. MCP-сервер только читает и
  пишет данные.
- **Всё на бесплатных тарифах:** Supabase Free, Cloudflare Workers Free, Vercel Hobby.
- **Postgres — единственный источник истины.** Правила дня (текущий шаг, отметка, замена плана) живут в
  SQL-функциях и выполняются атомарно. PWA и MCP вызывают одни и те же функции.
- **Безопасность на уровне базы.** Доступ проверяет RLS, а не клиентский код. Ни PWA, ни MCP-сервер не
  держат ключ, обходящий RLS.
- **TypeScript strict везде.** У каждой таблицы есть `user_id`, схема готова к нескольким пользователям.

## Компоненты

```mermaid
flowchart LR
  subgraph Clients
    Claude["Claude (web / desktop / mobile)<br/>custom connector"]
    GPT["ChatGPT Developer mode<br/>(не проверялось)"]
    Phone["PWA на телефоне / десктопе"]
  end

  subgraph Cloudflare["Cloudflare Workers"]
    MCP["apps/mcp<br/>MCP-сервер, Streamable HTTP<br/>/mcp + OAuth metadata"]
  end

  subgraph Vercel
    Web["apps/web<br/>Next.js 16 PWA<br/>Сегодня / Задачи / Админ / Согласие OAuth"]
  end

  subgraph Supabase
    Auth["Supabase Auth<br/>сессии + OAuth 2.1 server (DCR)"]
    API["PostgREST (Data API)"]
    DB[("Postgres<br/>таблицы + RLS + RPC")]
  end

  Claude -- "MCP + Bearer token" --> MCP
  GPT -. "MCP + Bearer token" .-> MCP
  Claude -- "OAuth: authorize / token" --> Auth
  Auth -- "redirect на страницу согласия" --> Web
  Phone --> Web
  Web -- "сессия пользователя (cookie)" --> API
  Web -- "вход, согласие" --> Auth
  MCP -- "токен пользователя + publishable key" --> API
  MCP -- "JWKS: проверка токена" --> Auth
  API --> DB
```

| Компонент | Где | Что делает |
|---|---|---|
| `supabase/` | Supabase (Postgres 17) | Схема, RLS, RPC-функции, seed для локальной разработки |
| `packages/db` | библиотека | Сгенерированные типы, чистая логика (даты, расписание, текущий шаг, серия), repo-функции, zod-схемы. Общая для `apps/mcp` и `apps/web` |
| `apps/mcp` | Cloudflare Worker `plannery-mcp` | MCP-сервер: 9 инструментов; защищён OAuth-токенами Supabase |
| `apps/web` | Vercel (Root Directory `apps/web`) | PWA: экраны пользователя, админка, страница согласия OAuth |

## Структура репозитория

```
plannery/
├─ supabase/
│  ├─ config.jsonc            # локальный стек (Supabase CLI 3): OAuth server, DCR, signup, ES256
│  ├─ migrations/             # единственный способ менять схему
│  ├─ seed.sql                # dev-админ + «Испанский» (только локально)
│  └─ signing_keys.json       # локальный ES256-ключ (gitignored)
├─ packages/db/
│  ├─ src/database.types.ts   # `pnpm db:types` (не править руками)
│  ├─ src/logic/              # чистые функции без I/O
│  ├─ src/repo/               # tasks, day, plans, progress, admin + общие типы
│  ├─ src/schemas.ts          # zod: расписание, шаги, операции над шагами
│  └─ test/{unit,integration} # integration: против локального Supabase
├─ apps/mcp/
│  ├─ src/index.ts            # вход Worker'а: env → createApp
│  ├─ src/app.ts              # маршрутизация, OAuth (401, metadata), выбор клиента БД
│  ├─ src/auth.ts             # проверка JWT по JWKS (jose)
│  ├─ src/server.ts           # McpServer + instructions
│  └─ src/tools/              # tasks.ts, day.ts, plans.ts, shared.ts
└─ apps/web/
   ├─ proxy.ts                # (бывший middleware) обновление сессии, редирект на /login
   ├─ app/(app)/              # Сегодня, Задачи, Задача, Админ (общий layout с нижней навигацией)
   ├─ app/{login,signup,pending,oauth/consent}/
   ├─ app/actions.ts          # все Server Actions
   ├─ app/manifest.ts, public/sw.js, public/icons/
   └─ lib/                    # auth (сессия + статус), supabase-клиенты, форматирование, ошибки
```

## Модель данных

```mermaid
erDiagram
  auth_users ||--|| profiles : "1:1 (триггер)"
  auth_users ||--o{ tasks : owns
  tasks ||--o| plans : "0..1"
  plans ||--o{ plan_steps : "упорядочены по position"
  tasks ||--o{ day_entries : "одна на дату"
  plan_steps ||--o{ day_entries : "nullable, ON DELETE SET NULL"
  auth_oauth_clients ||--o| oauth_client_approvals : "решение админа"

  profiles { uuid user_id PK; text timezone; approval_status status; bool is_admin }
  tasks { uuid id PK; uuid user_id; text title; int duration_min; smallint_arr schedule_days; bool is_active }
  plans { uuid id PK; uuid task_id UK; text goal; date starts_on }
  plan_steps { uuid id PK; uuid plan_id; int position; text description; step_status status; timestamptz done_at }
  day_entries { uuid id PK; uuid task_id; date date; uuid plan_step_id; text description_snapshot; bool done; text note }
  oauth_client_approvals { uuid client_id PK; approval_status status; uuid decided_by }
```

- **`schedule_days`** — ISO-дни недели (1 = Пн … 7 = Вс). Пресеты `daily` и `weekdays` существуют только
  на уровне ввода (MCP, UI).
- **Составные внешние ключи** `(parent_id, user_id) → parent(id, user_id)` не дают строке сослаться на
  чужие данные, даже если RLS где-то ошибётся.
- **Уникальность** `(plan_id, position)` сделана `DEFERRABLE`, чтобы перестановка шагов проходила через
  временные дубли.
- **`profiles.status`** принимает значения `pending`, `approved` или `blocked`. Админ ровно один:
  частичный уникальный индекс по `is_admin`.

## Логика дня

Реализована в `supabase/migrations/*functions*.sql` и `*plan_starts_on*.sql`. Это RPC-функции
`get_day`, `mark_done`, `set_plan`, `apply_step_ops`.

1. **«Сегодня»** — дата в часовом поясе `profiles.timezone`, по умолчанию `Europe/Kyiv`.
2. **Текущий шаг** — первый шаг со статусом `pending` по `position`. Шаги `skipped` и `done` пропускаются.
   Если плана нет или он закончился, описанием дня становится название задачи.
3. **Пропущенный день не сдвигает план.** Шаг сдвигает только `mark_done`, поэтому шаги — это
   последовательные «сессии», а не календарные дни.
4. **Ленивые записи.** `get_day(date)` для дат не позже сегодня создаёт строки `day_entries` для активных
   задач, запланированных на этот день. Задача должна существовать к этой дате, план — уже начаться.
   Будущие даты показываются только как превью и в базу не пишутся.
5. **Снапшот описания.** Пока день не выполнен, его описание обновляется при правке плана. После
   `mark_done` оно замораживается, поэтому история не меняется.
6. **`mark_done`:**
   - отмечает день и переводит текущий шаг в `done`;
   - повторный вызов меняет только заметку;
   - `done: false` снимает отметку и возвращает шаг в `pending`;
   - **отметка задним числом** не тратит шаг, если более поздний день уже выполнен;
   - будущие даты и даты до `plans.starts_on` отклоняются.
7. **`plans.starts_on`.** До этой даты задачи нет в дне. MCP-инструмент `get_today` перечисляет такие
   задачи в поле `upcoming`.
8. **Серия** (`packages/db/src/logic/streak.ts`) — подряд идущие запланированные дни с отметкой.
   Незапланированные дни серию не рвут, невыполненный сегодняшний день тоже.
9. **`set_plan` и `apply_step_ops`.** Изменения атомарны. Ответ содержит, что именно было заменено
   или удалено: это требование к деструктивным операциям.

## Доступ и безопасность

### Роли

| Кто | Как попадает в базу | Что видит |
|---|---|---|
| Пользователь в PWA | сессия Supabase Auth (cookie) + publishable key | свои данные, если `status = approved` |
| OAuth-приложение (Claude) | OAuth access token (JWT с `client_id`) + publishable key | данные владельца токена, если и пользователь, и приложение одобрены |
| Админ | своя сессия в PWA (не через OAuth-токен) | + админ-функции `admin_*` |
| `service_role` | secret key | всё (RLS обходится). **В проде не используется**: только тесты и локальный seed |

### Шлагбаум в RLS

Все политики на `tasks`, `plans`, `plan_steps` и `day_entries` выглядят так:

```sql
user_id = (select auth.uid()) and (select private.request_allowed())
```

`private.request_allowed()` возвращает true, только если профиль пользователя `approved` **и** токен
без `client_id` (обычная сессия) **или** приложение из `client_id` одобрено админом. RPC-функции
написаны как `security invoker`, поэтому работают под тем же RLS. Дополнительно они проверяют
`request_allowed()` в `private.resolve_uid()`: так пользователь получает понятную ошибку `42501`
вместо пустого ответа.

Важные следствия:
- **Блокировка приложения в админке срабатывает сразу**, даже для уже выданных токенов (они живут
  1 час и обновляются по refresh).
- **Страница согласия — не граница безопасности.** Supabase пропускает её для приложений, которые
  пользователь уже разрешал. Граница — RLS.
- **Админ-функции** (`admin_list_users`, `admin_set_user_status`, `admin_list_oauth_clients`,
  `admin_set_oauth_client_status`) — `security definer` с проверкой `private.is_admin()`. Она ложна для
  OAuth-токенов. Сменить свой статус или назначить второго админа нельзя.
- **Пользователь может менять в `profiles` только `timezone`** (column-level grant).

### Регистрация

Регистрация открыта (`/signup`), подтверждение email выключено. Встроенная почта Supabase шлёт
письма только участникам организации, а доступ всё равно открывает админ. Новый аккаунт видит только
`/pending` до одобрения в «Админ».

## Потоки аутентификации

### PWA

1. `proxy.ts` на каждом запросе вызывает `supabase.auth.getClaims()`: обновляет cookie и отправляет
   незалогиненных на `/login?next=...`.
2. `lib/auth.ts` даёт два уровня проверки. `requireSignedIn()` пропускает любой статус.
   `requireSession()` требует `approved`, иначе редирект на `/pending`. `requireAdmin()` требует админа.
3. Все изменения делаются через Server Actions (`app/actions.ts`) с клиентом из сессии
   пользователя, поэтому RLS работает.

### MCP (OAuth 2.1, Supabase Auth как authorization server)

```mermaid
sequenceDiagram
  participant C as Claude
  participant W as Worker /mcp
  participant A as Supabase Auth
  participant P as PWA /oauth/consent
  participant D as Postgres (RLS)

  C->>W: POST /mcp (без токена)
  W-->>C: 401 WWW-Authenticate: resource_metadata=".../.well-known/oauth-protected-resource/mcp"
  C->>W: GET metadata
  W-->>C: authorization_servers: [https://<ref>.supabase.co/auth/v1]
  C->>A: AS metadata, POST /oauth/clients/register (DCR)
  C->>A: GET /oauth/authorize (PKCE)
  A-->>P: redirect ?authorization_id=...
  P->>P: вход (если нужно), показ имени приложения и домена возврата
  P->>D: oauth_client_status / admin_set_oauth_client_status (админ одобряет новое приложение)
  P->>A: approveAuthorization → redirect_url с code
  C->>A: POST /oauth/token (code + verifier) → access_token (ES256 JWT, client_id) + refresh_token
  C->>W: POST /mcp Authorization: Bearer ...
  W->>A: JWKS (кешируется в isolate)
  W->>D: RPC/REST с токеном пользователя + publishable key
  D-->>W: данные (RLS: user approved, app approved)
  W-->>C: результат инструмента
```

- **Проверка токена** (`apps/mcp/src/auth.ts`): подпись по JWKS, `iss = <SUPABASE_URL>/auth/v1`,
  `aud = authenticated`, алгоритмы ES256 или RS256. Токен **обязан** иметь `client_id`: обычные
  сессии PWA к MCP не допускаются.
- **Требование к Supabase:** проект подписывает JWT асимметричным ключом (ECC P-256). OAuth Server включён,
  DCR разрешена, Authorization Path `/oauth/consent`, Site URL = адрес PWA.

## MCP-сервер

- **SDK и обработчик:** `@modelcontextprotocol/server` v2 и `createMcpHandler` из `agents/mcp/server`.
  Он stateless: на каждый запрос создаётся новый `McpServer` (глобальный экземпляр ломается на втором
  запросе). Обработчик проверяет Host и Origin и обслуживает и новую (2026-07-28), и старую (2025)
  версии протокола.
- **Данные пользователя:** фабрика получает `authInfo` (токен + `extra.userId`) и создаёт клиента
  `createUserTokenClient(url, publishableKey, token)`.
- **Секретов в Worker'е нет.** `SUPABASE_URL` и `SUPABASE_PUBLISHABLE_KEY` лежат в `wrangler.jsonc`.
  Переходный режим `/mcp/<secret>` (`MCP_PATH_SECRET` + `SUPABASE_SECRET_KEY` + `OWNER_USER_ID`) в коде
  остался, но в проде выключен.
- **Логи вызовов** (`invocation_logs`) выключены. Это наследие режима с секретом в URL, оставлено
  ради экономии.

| Инструмент | Тип | Назначение |
|---|---|---|
| `list_tasks` | read | Задачи с целью, прогрессом, текущим шагом; `include_steps` — все шаги с id |
| `get_today` | read | Задачи на дату с описанием дня; `upcoming` — планы, стартующие позже |
| `get_progress` | read | Шаги X из N, серия, дата старта, последние дни с заметками |
| `create_task` | write | Новая задача (название, минуты, расписание) |
| `update_task` | write | Изменение или деактивация; возвращает before/after. Удаления через MCP нет |
| `set_plan` | **destructive** | Создать или **заменить** план (+ `starts_on`); возвращает заменённое |
| `update_plan_steps` | **destructive** | insert / update / delete / move шагов атомарно; возвращает удалённое |
| `update_plan` | write | Цель и дата старта без изменения шагов |
| `mark_done` | write | Отметить или снять день, заметка |

- **Задачу можно указать по UUID или точному названию** (без учёта регистра).
- **Ошибки базы** возвращаются как `isError` с текстом вида `not_found: ...`, чтобы модель могла
  исправиться.
- **Описания инструментов и `SERVER_INSTRUCTIONS`** (`src/server.ts`) — главный «интерфейс» для модели.
  Например, в описании `set_plan` прямо сказано: шаги последовательны, дни недели в текст не писать,
  для отложенного старта использовать `starts_on`.

## PWA

- **Стек:** Next.js 16 (App Router, Turbopack, `proxy.ts`), React 19, Tailwind v4, тёмная тема,
  интерфейс в первую очередь под телефон.
- **Маршруты:**
  - `/` — «Сегодня» с выбором дня `?date=`;
  - `/tasks` — список и создание задач;
  - `/tasks/[id]` — план, шаги, история, настройки;
  - `/admin` — одобрение пользователей и приложений;
  - `/login`, `/signup`, `/pending`, `/oauth/consent`.
- **Отметка дня** переключается оптимистично (`useOptimistic`). Заметка сохраняется при потере
  фокуса прямым `update` в `day_entries` (по RLS), чтобы её можно было очистить.
- **PWA:**
  - `app/manifest.ts`;
  - иконки, отрендеренные из SVG (`scripts/generate-icons.mjs`), включая maskable и apple-touch-icon;
  - `public/sw.js` без офлайн-кэша: данные всегда свежие из Supabase;
  - SW регистрируется только в production.

## Интеграции и окружения

| Сервис | Что настроено | Как обновляется |
|---|---|---|
| Supabase (`puiobwxhdgkvxxxfrmai`, eu-west-1, Free) | Миграции; Auth: ES256, OAuth Server + DCR, signup on, confirm email off, Site URL = PWA | `pnpm exec supabase db push --remote` **вручную**. GitHub-интеграция подключена, но не деплоит |
| Cloudflare Workers (`plannery-mcp`, Free) | `https://plannery-mcp.plannery-mcp.workers.dev/mcp` | `pnpm --filter @plannery/mcp deploy` вручную |
| Vercel (Hobby) | Root `apps/web`; env `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `ENABLE_EXPERIMENTAL_COREPACK=1` | автоматически при push в `main` |
| GitHub (`anton-serhiienko/plannery`, публичный) | ветка `main`; Actions: `ci.yml` (проверки), `backup.yml` (зашифрованный дамп + пинг против паузы; расписание пока выключено) | секреты `SUPABASE_DB_URL`, `BACKUP_PASSPHRASE` |
| Claude | custom connector, OAuth (DCR), приложение «Claude» одобрено | переподключение в Customize → Connectors |

**Порядок выката изменений схемы:** миграция в облако (`db push --remote`), затем Worker
(`wrangler deploy`), затем push в `main` (Vercel). Новые колонки и функции должны быть обратно
совместимы с уже работающими версиями Worker'а и веба.

Ограничения бесплатных тарифов, о которых стоит помнить:
- Supabase ставит проект на паузу после 7 дней без активности. Ежедневный `backup.yml` будет обращаться к проекту, когда его расписание включат. Если проект всё же уснул: Dashboard → Resume.
- На Free нет автоматических бэкапов: `pnpm db:backup` локально; `backup.yml` (зашифрованный артефакт, 30 дней) — после настройки секретов.
- GitHub отключает расписание в публичном репозитории после 60 дней без коммитов.
- Workers Free: 100k запросов в сутки.

## Тестирование

| Уровень | Где | Что покрыто |
|---|---|---|
| Unit | `packages/db/test/unit`, `apps/web/test` | даты и часовые пояса, расписание, текущий шаг, прогресс, серия, форматирование, разбор форм |
| Integration (SQL) | `packages/db/test/integration` | описание дня, пропуски, снапшоты, `mark_done` (в т. ч. задним числом и снятие), `starts_on`, операции над шагами, RLS между пользователями, одобрения, **полный OAuth-поток** (DCR → authorize → consent → token) |
| MCP | `apps/mcp/test` | все инструменты через in-memory клиент; HTTP-слой Worker'а: 401, metadata, поддельные токены, токены без `client_id`, OAuth-токен до и после одобрения, переходный режим |
| Ручная проверка | браузер (Playwright) | UI экранов, PWA-манифест и SW, OAuth-согласие |

## Ключевые решения

| Решение | Почему | Цена |
|---|---|---|
| Логика переходов в SQL (RPC) | Атомарность; одна реализация для PWA и MCP | Тесты интеграционные, нужен локальный Supabase |
| Supabase OAuth Server вместо своего | Нет своего OAuth-кода, токены — обычные JWT, RLS работает как есть | Функция в бете; нет CIMD, только DCR |
| Одобрение приложений в RLS по `client_id` | Не обходится повторным согласием, блокировка мгновенная | Каждый запрос делает 1–2 lookup'а (кешируются в рамках statement) |
| Без offline-режима | Простота; данные должны быть свежими | Без сети приложение не работает |
| `schedule_days` массивом | Одна колонка для всех вариантов расписания | Пресеты вычисляются при чтении |
| Шаги последовательны, а не календарны | Пропуск дня не ломает план | Даты в тексте шагов противопоказаны: это сказано модели в описании |
