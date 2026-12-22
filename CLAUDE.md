# CLAUDE.md — как работать с Plannery

Сначала прочитай [ARCHITECTURE.md](ARCHITECTURE.md): там устройство, модель данных, логика дня и безопасность.
Здесь собрано, как с этим работать: команды, правила, тесты и грабли.

## Пользователь и общение

- Пользователь — фронтенд-ориентированный full-stack разработчик (React, TypeScript, Next.js, Node.js).
  Пиши по-русски, коротко; объясняй только новое для него (Supabase, MCP, Cloudflare, OAuth).
- Работаем поэтапно: перед большой работой покажи план и дождись «ок»; после этапа покажи, что
  сделано и как проверить.
- UI приложения на русском.

## Жёсткие ограничения

1. **Никаких вызовов LLM API** (Anthropic, OpenAI и т. п.) ни в сервере, ни в клиенте.
2. **Только бесплатные тарифы** (Supabase Free, Cloudflare Workers Free, Vercel Hobby). Если что-то
   требует оплаты, предупреди и предложи альтернативу.
3. **TypeScript strict везде** (`tsconfig.base.json`: `noUncheckedIndexedAccess`,
   `exactOptionalPropertyTypes`). Не ослабляй.
4. **У каждой таблицы `user_id`**, доступ через RLS.

## Стек и версии (проверяй документацию, не память)

| Что | Версия | Особенности |
|---|---|---|
| pnpm | 12 (`packageManager`) | Скрипты зависимостей разрешаются в `allowBuilds` (`pnpm-workspace.yaml`); свежие релизы на карантине (`minimumReleaseAgeExclude`) |
| TypeScript | 7 (нативный `tsc`) | Нет JS API компилятора; Next.js 16 сам вызывает `tsc` CLI |
| Next.js | 16.5 | `proxy.ts` вместо `middleware.ts`; `params`/`searchParams` — Promise. **Перед кодом читай `apps/web/node_modules/next/dist/docs/`** (см. `next/AGENTS.md`) |
| Supabase CLI | 3.x | `config.jsonc` (не toml); облачные команды требуют `--remote` |
| MCP SDK | `@modelcontextprotocol/server` 2.x (v2!) | `@modelcontextprotocol/sdk` — это v1; не путать. `registerTool(name, {inputSchema: z.object(...)}, cb)` |
| Cloudflare `agents` | 0.35 | `createMcpHandler` из `agents/mcp/server` (stateless). `McpAgent` устарел |
| zod | 4 | `z.uuid()`, `z.iso.date()`, `z.url()` |
| Tailwind | 4 | Тема в `app/globals.css` (`@theme`), без `tailwind.config` |
| Vitest | 5 | `projects`, `globalSetup` + `provide/inject` |

## Команды

```bash
pnpm install
pnpm db:start                 # локальный Supabase в Docker (Docker Desktop должен быть запущен)
pnpm db:reset                 # пересоздать локальную БД: миграции + seed
pnpm db:types                 # перегенерировать packages/db/src/database.types.ts
pnpm typecheck                # все пакеты
pnpm test                     # все тесты (нужен запущенный локальный Supabase)
pnpm --filter @plannery/db test:unit   # только unit, без БД
pnpm dev:web                  # http://localhost:3000  (apps/web/.env.local)
pnpm dev:mcp                  # http://localhost:8787  (apps/mcp/.dev.vars)
pnpm inspector                # MCP Inspector (OAuth Quick Flow против локального стека)
pnpm --filter @plannery/web build      # прод-сборка (включает tsc)
pnpm exec supabase db lint             # проверка схемы
pnpm db:backup                         # дамп облачной БД в backups/ (через supabase link)
```

Локальный вход: `dev@plannery.local` / `plannery-dev-123` (seed, это админ).
Локальные файлы, которых нет в git (создать по `*.example`):
- `apps/web/.env.local`;
- `apps/mcp/.dev.vars`;
- `supabase/signing_keys.json`: `echo '[]' > supabase/signing_keys.json && pnpm exec supabase gen signing-key --algorithm ES256 --append`.

Push локально (необязательно): `pnpm --filter @plannery/mcp vapid` → `VAPID_PRIVATE_KEY` в `.dev.vars`
(+ `PUSH_HOOK_SECRET`), `NEXT_PUBLIC_VAPID_PUBLIC_KEY` в `apps/web/.env.local`. Затем в локальный Vault:
`select vault.create_secret('http://host.docker.internal:8787/internal/push', 'push_hook_url')` и
`select vault.create_secret('<тот же секрет>', 'push_hook_secret')`. `pnpm db:reset` их стирает.

## Как вносить изменения

### Схема БД
1. **Новая** миграция в `supabase/migrations/<timestamp>_<name>.sql`. Применённые миграции не редактируй.
2. Функции с изменённой сигнатурой или возвращаемым типом: `drop function` + `create`. Затем заново
   `revoke`/`grant` (`execute` только `authenticated`, `service_role`; у `anon` и `public` отобрать).
3. Все функции: `set search_path = ''`, полные имена `public.`/`private.`. Публичные RPC —
   `security invoker` и пользователь через `private.resolve_uid(p_user_id)`. Новые политики
   на таблицы пользователя — с `(select private.request_allowed())`.
4. `pnpm db:reset`, затем `pnpm db:types`, обнови типы в `packages/db/src/repo/types.ts` и тесты.
5. `seed.sql` вызывает функции по именованным аргументам (`p_user_id => ...`), иначе ломается при
   смене сигнатуры.

### Логика
- **Правила дня** (текущий шаг, отметка, снапшоты, `starts_on`) живут **только в SQL**. TS-логика в
  `packages/db/src/logic` — чистые функции для отображения (даты, серия, прогресс). Не дублируй
  правила в TS.
- **Repo-функции** (`packages/db/src/repo`) всегда принимают `userId` и фильтруют по нему. Это нужно
  для service-клиента в тестах; для пользовательских клиентов это повтор RLS.

### MCP-инструменты
- **Описания инструментов и `SERVER_INSTRUCTIONS`** — продуктовая поверхность: по ним модель решает,
  что вызывать. Меняй осознанно.
- **Деструктивные инструменты** (`destructiveHint: true`) обязаны возвращать то, что заменили или удалили.
- **Тест на список инструментов** (`apps/mcp/test/tools.test.ts`) нужно обновлять при добавлении
  или удалении инструмента.
- **После деплоя** Claude может держать старый список инструментов: новый чат или переподключение
  коннектора.

### Веб
- **Изменения** — через Server Actions в `app/actions.ts`, с `requireSession()` / `requireAdmin()`
  и `revalidatePath`. Исключение одно: `app/api/done/route.ts` для кнопки в push (его вызывает `sw.js`);
  новые route handlers с записью обязаны проверять `isSameOrigin()`.
- **Тексты шагов и заметок** выводи через `<LinkText>`: ссылки `http(s)` становятся кликабельными.
- **Ошибки** — через `toUserMessage()` (`lib/errors.ts`), пользователю показываем текст по-русски.
- **Secret-ключ Supabase в вебе запрещён.**

## Тесты

- **Интеграционные тесты** ходят в локальный Supabase. URL и ключи `global-setup.ts` берёт из
  `supabase status` (или из env `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`).
- **Хелперы** в `@plannery/db/testing` (`packages/db/test/integration/helpers.ts`):
  - `createUser(service, {status})` — по умолчанию `approved`;
  - `userClient(user)` — publishable key + сессия, RLS работает;
  - `createBackdatedTask(service, userId, {createdDaysAgo})` — нужен для тестов прошлых дат;
  - `today()`, `daysAgo(n)` — даты в `Europe/Kyiv`;
  - `oauthToken(user)` — полный OAuth-поток (DCR → authorize → consent → token);
  - `deleteRegisteredClients(service)` — вызывать в `afterAll`, иначе копятся OAuth-клиенты.
- **Админ в тестах** — seed-пользователь `00000000-0000-4000-8000-000000000001`. Тесты зависят от seed:
  после правок seed запускай `pnpm db:reset`.
- **Каждый тест создаёт своего пользователя** и удаляет его (каскадом удаляются все данные).
  Файлы гоняются последовательно (`fileParallelism: false`).
- **Новая логика дня → интеграционный тест.** Новый инструмент → тест через in-memory клиент
  (`tools.test.ts`). Изменения HTTP/OAuth Worker'а → `app.test.ts`.
- **UI** проверяй в браузере (Playwright MCP, viewport 390×844), а не только тестами.

## Деплой

Порядок важен: **база → Worker → веб**, каждый шаг обратно совместим с предыдущими версиями.
```bash
pnpm exec supabase db push --remote --dry-run       # посмотреть, что уйдёт
pnpm exec supabase db push --remote --yes           # применить миграции в облако (seed не уходит)
pnpm --filter @plannery/mcp run deploy                  # Worker
git push origin main                                # Vercel деплоит веб автоматически
```
- **Supabase project ref:** `puiobwxhdgkvxxxfrmai`. GitHub-интеграция Supabase **не** применяет
  миграции: делай это сам.
- **Worker:** `https://plannery-mcp.plannery-mcp.workers.dev`. Секреты только для push:
  `VAPID_PRIVATE_KEY` и `PUSH_HOOK_SECRET` (`wrangler secret put`). Не добавляй secret-ключ Supabase
  обратно без явной просьбы.
- **Push в облаке:** секреты Vault `push_hook_url` (`https://…workers.dev/internal/push`) и
  `push_hook_secret` задаются один раз вручную (`select vault.create_secret(...)` через
  `supabase db query --remote`), не миграцией. Публичный VAPID-ключ — env Vercel
  `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (нужен новый деплой веба). Секреты не выводи в чат: передавай через
  переменные shell или файл в scratchpad.
- **Действия в проде** (`db push --remote`, деплой, запись данных) подтверждай у пользователя, если он
  не попросил явно. Читать прод можно: `pnpm exec supabase db query --remote --read-only "..."`.

## CI и бэкапы
- **`.github/workflows/ci.yml`:** typecheck, unit, `supabase start` (с временным ES256-ключом),
  `db lint`, интеграционные тесты db и MCP, сборка web. Новый тест должен проходить и в CI (Linux, без
  `supabase/.temp`). Перед push прогоняй `pnpm typecheck && pnpm test` локально.
- **`.github/workflows/backup.yml`** (расписание **выключено**, пока пользователь не задаст секреты; работает только
  ручной запуск): ежедневный зашифрованный дамп (`scripts/db-backup.mjs` + gpg) в
  артефакт и пинг Supabase против паузы. Секреты `SUPABASE_DB_URL` и `BACKUP_PASSPHRASE` задаёт
  пользователь. **Репозиторий публичный:** незашифрованные дампы, токены и пароли не должны попадать
  ни в артефакты, ни в логи.
- **Новые таблицы** с секретами или временными токенами добавляй в исключения `-x` в `scripts/db-backup.mjs`.
- **Версии actions** указаны мажорными тегами (`@v7`); при обновлении проверяй changelog.

## Git

- Работа в ветке (`feature/...`), затем fast-forward merge в `main` и push. Пользователь разрешил
  мержить готовые ветки. Влитые ветки удаляем.
- Conventional Commits (`feat(db): ...`, `fix(web): ...`). Автор коммитов уже настроен в локальном
  git-конфиге репозитория.
- **Не коммитить:** `.env*` (кроме `.example`), `apps/mcp/.dev.vars`, `supabase/signing_keys.json`,
  `*.local`, `.playwright-mcp/`, `backups/`.
- **Репозиторий публичный.** Всё, что коммитится, видят все.

## Безопасность (инварианты)

- **Граница безопасности — RLS** (`private.request_allowed()`), а не страница согласия и не код
  приложения.
- **MCP принимает только OAuth-токены с `client_id`** и ходит в базу с токеном пользователя и
  publishable-ключом.
- **Админ один, через API не назначается.** Пользователь меняет в `profiles` только `timezone`.
- **Новые пользователи и OAuth-приложения** — `pending` до одобрения админом.
- **Не логируй токены.** Не выводи секреты в чат: используй pipe или файлы в scratchpad, затем удаляй.

## Грабли, на которые уже наступали

- **Supabase CLI:**
  - `projects api-keys` без `--reveal` отдаёт **замаскированный** secret-ключ;
  - `supabase link` пишет версии облачных сервисов в `supabase/.temp/*-version`. Если локальный
    `start` не находит образ (было `rest-version` = `v17.1`), удали этот файл;
  - `supabase stop` делает бэкап, и `start` поднимает старое состояние: после новых миграций делай
    `pnpm db:reset`;
  - `signing_keys.json` — массив JWK. При заданном `signing_keys_path` команда `gen signing-key` пишет прямо в файл
    (не в stdout: редирект `> file` его ломает) и падает, если файла нет. Поэтому сначала `[]`, потом `--append`
    (на этом дважды падал CI);
  - локальные метаданные OAuth-сервера: `/auth/v1/.well-known/oauth-authorization-server`.
- **Git Bash на Windows:** в heredoc и `node -e` теряются обратные слэши (`\d` в regex). Для таких
  правок используй Edit/Write или файл-скрипт.
- **Тесты Worker'а в Node:** у `Request` нет заголовка `Host`, а `agents` его требует. В тестах есть
  обёртка `withHost()`.
- **`get_day`** возвращает выполненные записи даже для деактивированных задач: так задумано, история
  дня не пропадает.
- **`pnpm --filter X deploy`** в pnpm 12 — встроенная команда pnpm (`ERR_PNPM_INVALID_DEPLOY_TARGET`),
  а не скрипт пакета. Для Worker'а: `pnpm --filter @plannery/mcp run deploy`.
- **Deploy Worker'а** раскатывается не мгновенно: первые секунды может отвечать старый isolate.
- **zod 4** сворачивает `string | null` в `type: ["string","null"]`. MCP Inspector предупреждает о
  переносимости. Для Claude и ChatGPT это не проблема.
- **Vercel официально поддерживает pnpm ≤ 10.** Работает через `ENABLE_EXPERIMENTAL_COREPACK=1` и
  `packageManager`. Lockfile v9.

- **`pnpm add`/`remove`** однажды оставил `node_modules` без `tslib` (lockfile при этом верный): тесты
  падали с `Cannot find module 'tslib'`. Лечится `pnpm install --force`.
- **Типы Workers для WebCrypto:** у ECDH поле называется `$public` (ошибка генератора), а рантайм
  читает `public`. См. `ecdh()` в `apps/mcp/src/webpush.ts`; `generateKey`/`exportKey` возвращают
  объединения, нужны приведения.
- **Тесты уведомлений при настроенном локальном Vault:** cron в это время шлёт настоящие напоминания и
  может «забрать» сообщение у теста вечернего окна (17:00–20:00 UTC). Если мешает — удали секреты из
  `vault.secrets`.
- **Пояса-синонимы:** браузер может вернуть `Europe/Kiev`, а в базе `Europe/Kyiv`. Сравнивай через
  `Intl.DateTimeFormat(...).resolvedOptions().timeZone`.

## Идеи на будущее (не сделано)

- **Отключать push при «Выйти»** (сейчас подписка остаётся за аккаунтом до входа другого
  пользователя и открытия «Настроек»).
- **Вход через Google** (отложен: проверить вход в установленном PWA на iOS).
- **Свой SMTP** (Resend) для подтверждения email и CAPTCHA на регистрацию.
