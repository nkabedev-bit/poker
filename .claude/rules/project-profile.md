# Профиль проекта (черновик, ждёт подтверждения)

## Назначение
Majestic, клуб спортивного покера. Таймер турниров и экран в зале, админка, приложение игрока
(Telegram mini-app и PWA): турниры, рейтинг, профиль, боевой пропуск. Боты для клиентов и админов.

## Стек
- Next.js 16 (App Router), React 19, TypeScript, Tailwind 4
- Supabase: Postgres, Auth, Storage, Realtime; миграции в `supabase/migrations`
- grammy (боты), googleapis (таблицы клуба), pnpm

## Структура
- `app/client`: приложение игрока; общие компоненты в `app/client/_components`
- `app/api/client-tma`: его API, авторизация через `requireClientTmaAuth`
- `app/admin`, `app/tma`: админка и mini-app для стола
- `lib`: доменная логика по папкам (`seasons`, `players`, `results`, `events`, ...)
- `tests`: vitest; `tests/e2e`: playwright; `.playwright-mcp`: моки API для ручных прогонов
- `deploy`, `docs/switch-runbook.md`: сервер и переезд
- `scratch`: разовые скрипты, в git не идёт

## Ветки и выкладка
- Основная ветка `main`; коммиты в стиле `feat(screen): ...`, `fix(...)`, `chore: ...`
- Пуш в `main` запускает `.github/workflows/deploy.yml`: образ собирается в Actions и уходит
  на сервер клуба, если переменная репозитория `DEPLOY_ENABLED` равна `true`

## Что не трогать
- Уже применённые миграции: только новые файлы
- `.env*` и секреты
- Данные на боевой базе правятся только разовыми скриптами в `scratch/` (check, apply с бэкапом, rollback)
- Замороженные таблицы закрытых сезонов (`season_standings`): их пересчитывает только админ

## Тесты и проверки
- `pnpm test`, `pnpm lint`, `npx tsc --noEmit`
- `tsc` падает на `scratch/restore-vip-0406.ts`: это старый разовый скрипт, к сборке не относится
- vitest видит только `tests/**` и не показывает `console.log`
- Комментарии в коде на английском, тексты интерфейса на русском
