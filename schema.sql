-- ============================================================================
--  ЕДИНОЕ ОКНО — Дашборд статистики
--  Схема базы данных Supabase (PostgreSQL)
-- ============================================================================
--  Выполните этот файл целиком в Supabase → SQL Editor.
--  Файл идемпотентен: его можно запускать повторно без ошибок.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Таблица ежедневной статистики
-- ----------------------------------------------------------------------------
create table if not exists public.daily_statistics (
    id                  bigint generated always as identity primary key,
    stat_date           date not null unique,
    municipal_services  integer not null default 0 check (municipal_services >= 0),
    emergency_services  integer not null default 0 check (emergency_services >= 0),
    archive_pages       integer not null default 0 check (archive_pages >= 0),
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

comment on table public.daily_statistics is
    'Ежедневные показатели работы Единого окна: муниципальные услуги, ЧС, оцифровка архива';
comment on column public.daily_statistics.stat_date is 'Дата, за которую зафиксирован показатель (уникальна)';
comment on column public.daily_statistics.municipal_services is 'Кол-во заявлений по муниципальным услугам за день';
comment on column public.daily_statistics.emergency_services is 'Кол-во заявлений по ЧС за день';
comment on column public.daily_statistics.archive_pages is 'Кол-во оцифрованных листов архива за день';

-- ----------------------------------------------------------------------------
-- 2. Индекс по дате (для быстрых выборок диапазонов и сортировок)
-- ----------------------------------------------------------------------------
create index if not exists idx_daily_statistics_stat_date
    on public.daily_statistics (stat_date desc);

-- ----------------------------------------------------------------------------
-- 3. Триггер автообновления updated_at
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

drop trigger if exists trg_daily_statistics_updated_at on public.daily_statistics;
create trigger trg_daily_statistics_updated_at
    before update on public.daily_statistics
    for each row
    execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security + публичный доступ на чтение
--    (Настройте политики под свои требования безопасности.
--     Ниже — базовый вариант: чтение всем, запись — только service_role /
--     авторизованным пользователям.)
-- ----------------------------------------------------------------------------
alter table public.daily_statistics enable row level security;

drop policy if exists "Публичное чтение статистики" on public.daily_statistics;
create policy "Публичное чтение статистики"
    on public.daily_statistics
    for select
    using (true);

drop policy if exists "Запись только для авторизованных" on public.daily_statistics;
create policy "Запись только для авторизованных"
    on public.daily_statistics
    for insert
    with check (auth.role() = 'authenticated' or auth.role() = 'service_role');

drop policy if exists "Обновление только для авторизованных" on public.daily_statistics;
create policy "Обновление только для авторизованных"
    on public.daily_statistics
    for update
    using (auth.role() = 'authenticated' or auth.role() = 'service_role');

-- Включите realtime-репликацию для этой таблицы (Supabase Dashboard →
-- Database → Replication), чтобы дашборд обновлялся автоматически.
-- Либо командой:
-- alter publication supabase_realtime add table public.daily_statistics;

-- ============================================================================
-- 5. Функции-помощники (RPC), которые вызывает фронтенд
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 5.1 Итоговая сумма по каждому показателю за всё время
-- ----------------------------------------------------------------------------
create or replace function public.get_totals()
returns table (
    total_municipal bigint,
    total_emergency bigint,
    total_archive   bigint,
    days_tracked    bigint,
    last_update     date
)
language sql
stable
as $$
    select
        coalesce(sum(municipal_services), 0)::bigint as total_municipal,
        coalesce(sum(emergency_services), 0)::bigint as total_emergency,
        coalesce(sum(archive_pages), 0)::bigint       as total_archive,
        count(*)::bigint                              as days_tracked,
        max(stat_date)                                 as last_update
    from public.daily_statistics;
$$;

-- ----------------------------------------------------------------------------
-- 5.2 Статистика за месяц, агрегированная по месяцам (для столбчатого графика)
-- ----------------------------------------------------------------------------
create or replace function public.get_monthly_stats(months_back integer default 12)
returns table (
    month_start        date,
    municipal_services  bigint,
    emergency_services  bigint,
    archive_pages       bigint
)
language sql
stable
as $$
    select
        date_trunc('month', stat_date)::date as month_start,
        sum(municipal_services)::bigint as municipal_services,
        sum(emergency_services)::bigint as emergency_services,
        sum(archive_pages)::bigint as archive_pages
    from public.daily_statistics
    where stat_date >= (date_trunc('month', current_date) - (months_back || ' months')::interval)
    group by month_start
    order by month_start asc;
$$;

-- ----------------------------------------------------------------------------
-- 5.3 Ежедневная динамика за последние N дней (для линейного графика)
-- ----------------------------------------------------------------------------
create or replace function public.get_daily_stats(days_back integer default 30)
returns table (
    stat_date          date,
    municipal_services integer,
    emergency_services integer,
    archive_pages      integer
)
language sql
stable
as $$
    select stat_date, municipal_services, emergency_services, archive_pages
    from public.daily_statistics
    where stat_date >= current_date - (days_back || ' days')::interval
    order by stat_date asc;
$$;

-- ============================================================================
-- 6. Примеры вставки / обновления данных
-- ============================================================================

-- 6.1 Вставить или обновить показатели за сегодня ("upsert")
-- insert into public.daily_statistics (stat_date, municipal_services, emergency_services, archive_pages)
-- values (current_date, 42, 3, 1500)
-- on conflict (stat_date)
-- do update set
--     municipal_services = excluded.municipal_services,
--     emergency_services = excluded.emergency_services,
--     archive_pages       = excluded.archive_pages;

-- 6.2 Точечно увеличить сегодняшний счётчик муниципальных услуг на 1
-- insert into public.daily_statistics (stat_date, municipal_services)
-- values (current_date, 1)
-- on conflict (stat_date)
-- do update set municipal_services = public.daily_statistics.municipal_services + 1;

-- 6.3 Получить общее количество (простой SELECT без RPC)
-- select
--     sum(municipal_services) as total_municipal,
--     sum(emergency_services) as total_emergency,
--     sum(archive_pages)      as total_archive
-- from public.daily_statistics;

-- 6.4 Получить статистику за конкретный месяц
-- select *
-- from public.daily_statistics
-- where date_trunc('month', stat_date) = date_trunc('month', date '2026-07-01')
-- order by stat_date;

-- ============================================================================
-- 7. (Опционально) тестовые данные — раскомментируйте для быстрой проверки UI
-- ============================================================================
-- insert into public.daily_statistics (stat_date, municipal_services, emergency_services, archive_pages)
-- select
--     d::date,
--     (20 + random() * 40)::int,
--     (random() * 5)::int,
--     (500 + random() * 2000)::int
-- from generate_series(current_date - interval '89 days', current_date, interval '1 day') as d
-- on conflict (stat_date) do nothing;
