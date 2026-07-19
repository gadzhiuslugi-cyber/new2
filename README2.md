# Единое окно — Дашборд статистики

Премиум-дашборд (glassmorphism, тёмная тема, анимации) для отображения трёх
показателей работы «Единого окна»:

1. Заявления по муниципальным услугам
2. Заявления по ЧС
3. Оцифрованные листы архива

Чистый HTML/CSS/JS без фреймворков, интеграция с Supabase, готов к
размещению на GitHub Pages.

## Структура проекта

```
├── index.html          # разметка: главная страница + экран раздела
├── css/
│   └── styles.css       # дизайн-система (glassmorphism, аврора-фон, графики)
├── js/
│   ├── config.js        # ⚠️ сюда вписываете SUPABASE_URL и ANON KEY
│   ├── charts.js         # лёгкая canvas-библиотека графиков (линия + бары)
│   └── app.js             # логика: загрузка данных, роутинг, realtime
└── sql/
    └── schema.sql         # таблица, индекс, RLS, RPC-функции, примеры запросов
```

## Быстрый старт

### 1. Настройте Supabase

1. Создайте проект на [supabase.com](https://supabase.com).
2. Откройте **SQL Editor** и выполните целиком файл [`sql/schema.sql`](sql/schema.sql).
   Он создаст таблицу `daily_statistics`, индекс, триггер `updated_at`,
   политики RLS и три RPC-функции (`get_totals`, `get_daily_stats`, `get_monthly_stats`).
3. (Рекомендуется) Включите Realtime для таблицы:
   **Database → Replication → daily_statistics** → включить.
4. При желании раскомментируйте блок с тестовыми данными в конце `schema.sql`,
   чтобы сразу увидеть заполненный дашборд.

### 2. Впишите реквизиты в `js/config.js`

```js
window.APP_CONFIG = {
  SUPABASE_URL: 'https://xxxxxxxxxxxx.supabase.co',
  SUPABASE_ANON_KEY: 'ваш-anon-ключ',
  // ...
};
```

`ANON KEY` — публичный ключ, его безопасно хранить в клиентском коде: реальный
контроль доступа обеспечивается политиками RLS в базе данных.

### 3. Откройте index.html

Файл статический — просто откройте его в браузере, либо разместите папку на
GitHub Pages (Settings → Pages → Deploy from branch → `/root`).

## Как обновлять данные

```sql
-- Вставить/обновить показатели за сегодня одним запросом
insert into public.daily_statistics (stat_date, municipal_services, emergency_services, archive_pages)
values (current_date, 42, 3, 1500)
on conflict (stat_date)
do update set
    municipal_services = excluded.municipal_services,
    emergency_services = excluded.emergency_services,
    archive_pages       = excluded.archive_pages;
```

Как только строка изменится, все открытые дашборды обновятся автоматически
(через Supabase Realtime), без перезагрузки страницы.

## Расширение

- **Новый раздел**: добавьте колонку в `daily_statistics`, объект в `SECTIONS`
  (`js/app.js`) и карточку в `index.html` — остальной код (графики, счётчики,
  прогресс) отработает автоматически.
- **Другие плановые показатели**: измените `TARGETS` в `js/config.js`.
- **Частота опроса без Realtime**: `POLL_INTERVAL_MS` в `js/config.js`.
