# Мониторинг сайтов Kost

Локальный форк UptimeFlare на базе 8035521268a54222959eaf720c82f530e755b6bb. Лицензия Apache-2.0. Проверки выполняет Worker Cron. D1 хранит состояние и очередь. Pages обслуживает закрытую панель и API.

## Сборка и проверка

Из корня checkout, Node 24.22.3 и npm 10.9.2. Для сборки нужны оба дерева зависимостей. Секреты предоставляет среда выполнения.

```sh
npm ci --ignore-scripts
npm ci --prefix worker --ignore-scripts
npm run build
npm test
./node_modules/.bin/tsc --noEmit
./worker/node_modules/.bin/tsc --noEmit -p worker
```

Панель собирается в `build/pages`. Клиент использует компоненты React/Mantine из UptimeFlare. Сервер Pages проверяет Basic Auth для каждого пути. Имя пользователя — `monitor`. Тесты собирают отдельные артефакты в `build/test` и подменяют цели и Telegram.

## Конфигурация пилота

Укажите согласованные конечные HTTPS URL в sites.json. У каждого сайта должен быть стабильный уникальный id. Cron отправляет GET каждую минуту. По умолчанию успешны ответы 2xx. Редиректы учитываются как отдельные ответы. Для проверки ключевого слова укажите responseKeyword. Таймер охватывает и чтение тела. Источник запроса — Cloudflare, регион выбирает платформа.

Порог для DOWN — две минуты с первой ошибки. При пропущенном тике DOWN попадёт в очередь при следующем наблюдении ошибки. UP создаётся только для инцидента с зарегистрированным DOWN. Монитор сохраняет переход и запись очереди одной транзакцией D1. После отказа Telegram событие остаётся первым в очереди. Повтор учитывает retry_after. Если процесс потеряет ответ после принятия сообщения Telegram, возможен повтор. Telegram sendMessage не предоставляет ключ идемпотентности.

## Развёртывание

1. Взять из закрытой формы временный токен одного аккаунта, ID аккаунта, токен выделенного бота, chat ID и пароль. Файл формы находится вне checkout. Сборку выполнить до загрузки доступов.
2. Выполнить `node --env-file=../.env.deploy.local deploy/preflight.mjs`. Он сверяет имена Workers, Pages и D1 и вызывает getMe/getChat. Сопоставить полученные имена с выбором Kost. При коллизии выбрать новые имена во всех конфигурациях. Глобальное имя pages.dev окончательно подтверждает создание проекта.
3. Создать новую D1 и новый Pages Direct Upload project. Записать UUID базы в обе конфигурации Wrangler. Применить init.sql к новой базе. Установить для Pages режим Fail closed. Задать PANEL_PASSWORD как Pages secret, проверить production и preview. До появления секрета панель отвечает 401.
4. Загрузить build/pages через локальный Wrangler из worker/node_modules. Проверить главную, incidents, API и ресурсы на основном, deployment и branch URL для трёх вариантов авторизации. Повторить поиск фиктивных маркеров в выданных клиентских ресурсах.
5. Первое развёртывание Worker выполнить без активного расписания. Передать TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID через stdin в Worker secrets. Проверить список привязок. Токен Cloudflare использовать только для команд развёртывания. Оставить workers_dev и preview_urls выключенными.
6. После сверки чата включить расписание сначала для управляемой тестовой цели. Дождаться реальных DOWN и UP. Только затем включить выбранные сайты. Отозвать временный токен после проверок.

При обновлении получить upstream в отдельную ветку. Просмотреть diff от проверенной базы, включая workflows, lockfile, секреты и пути HTTP. Повторить сборку, аудит обоих lockfile и тесты. Изменения переносить в рабочую ветку после проверки. Автоматическая синхронизация и GitHub Actions выключены.

## Документация платформы

- [Лимиты Workers](https://developers.cloudflare.com/workers/platform/limits/)
- [Стоимость D1](https://developers.cloudflare.com/d1/platform/pricing/)
- [Стоимость Pages Functions](https://developers.cloudflare.com/pages/functions/pricing/)
- [Маршруты и Fail closed](https://developers.cloudflare.com/pages/functions/routing/)
- [Группы прав API-токена](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)
