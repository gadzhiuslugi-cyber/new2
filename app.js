/**
 * app.js
 * ---------------------------------------------------------------------------
 * Основная логика дашборда:
 *   1. Инициализация клиента Supabase
 *   2. Конфигурация трёх разделов (муниципальные услуги / ЧС / архив)
 *   3. Загрузка показателей (общие суммы, по дням, по месяцам)
 *   4. Рендер главной страницы и экрана раздела
 *   5. Анимация счётчиков
 *   6. Подписка на Realtime + резервный polling
 *
 * Модуль написан без сторонних UI-фреймворков — чистый ES2017+.
 * ---------------------------------------------------------------------------
 */

(() => {
  'use strict';

  const CFG = window.APP_CONFIG;
  const TABLE = CFG.TABLE_NAME;

  /* ---------------------------------------------------------------------
     1. Supabase client
  --------------------------------------------------------------------- */
  let supabase = null;
  try {
    supabase = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  } catch (err) {
    console.error('Не удалось инициализировать Supabase-клиент:', err);
  }

  /* ---------------------------------------------------------------------
     2. Описание разделов дашборда
     Каждый раздел знает свою колонку в daily_statistics, цвет, иконку и текст.
  --------------------------------------------------------------------- */
  const ICONS = {
    municipal: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M4 21V10l8-6 8 6v11M9 21v-5h6v5M9 12h.01M15 12h.01M9 8h.01M15 8h.01"/></svg>`,
    emergency: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/></svg>`,
    archive: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h18M5 7v13h14V7M3 7l2-4h14l2 4M10 12h4"/></svg>`,
  };

  const SECTIONS = {
    municipal: {
      key: 'municipal',
      column: 'municipal_services',
      accent: '#6d7cff',
      title: 'Заявления по муниципальным услугам, принятые Единым окном',
      subtitle: 'Учёт обращений граждан по муниципальным услугам',
      unitWord: 'заявлений',
      target: CFG.TARGETS.municipal,
    },
    emergency: {
      key: 'emergency',
      column: 'emergency_services',
      accent: '#ff8a4c',
      title: 'Заявления по ЧС, принятые Единым окном',
      subtitle: 'Учёт обращений, связанных с чрезвычайными ситуациями',
      unitWord: 'заявлений',
      target: CFG.TARGETS.emergency,
    },
    archive: {
      key: 'archive',
      column: 'archive_pages',
      accent: '#2fe2b0',
      title: 'Оцифрованные листы архива',
      subtitle: 'Прогресс оцифровки архивных документов',
      unitWord: 'листов',
      target: CFG.TARGETS.archive,
    },
  };

  /* ---------------------------------------------------------------------
     3. DOM references
  --------------------------------------------------------------------- */
  const viewHome = document.getElementById('view-home');
  const viewDetail = document.getElementById('view-detail');
  const backBtn = document.getElementById('back-btn');
  const toastEl = document.getElementById('toast');
  const liveIndicatorText = document.getElementById('live-indicator-text');

  let currentSection = null;
  let realtimeChannel = null;
  let pollTimer = null;

  /* ---------------------------------------------------------------------
     4. Утилиты
  --------------------------------------------------------------------- */

  /** Показать всплывающее уведомление внизу экрана */
  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove('show'), 3200);
  }

  /** Форматирование числа с разделителями разрядов (пробел), по-русски */
  function formatNumber(n) {
    return new Intl.NumberFormat('ru-RU').format(Math.round(n || 0));
  }

  /** Анимированный счётчик от текущего значения до целевого */
  function animateCounter(el, toValue, duration = 1100) {
    const fromValue = Number(el.dataset.rawValue || 0);
    const startTime = performance.now();

    function tick(now) {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 4); // easeOutQuart
      const current = fromValue + (toValue - fromValue) * eased;
      el.textContent = formatNumber(current);
      if (progress < 1) {
        requestAnimationFrame(tick);
      } else {
        el.textContent = formatNumber(toValue);
        el.dataset.rawValue = toValue;
      }
    }
    requestAnimationFrame(tick);
  }

  /** Форматирование даты в человекочитаемый вид */
  function formatDateTime(date) {
    if (!date) return '—';
    const d = new Date(date);
    return new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric', month: 'long', year: 'numeric',
    }).format(d);
  }

  function formatShortDate(dateStr) {
    const d = new Date(dateStr);
    return new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit' }).format(d);
  }

  function formatMonthLabel(dateStr) {
    const d = new Date(dateStr);
    return new Intl.DateTimeFormat('ru-RU', { month: 'short' }).format(d).replace('.', '');
  }

  /* ---------------------------------------------------------------------
     5. Загрузка данных из Supabase
     Каждая функция сначала пытается использовать RPC-функцию (см. sql/schema.sql),
     а при её отсутствии — делает эквивалентный прямой запрос к таблице.
  --------------------------------------------------------------------- */

  /** Итоговые суммы по всем показателям + дата последнего обновления */
  async function fetchTotals() {
    const { data, error } = await supabase.rpc('get_totals');
    if (!error && data && data[0]) {
      return {
        municipal: Number(data[0].total_municipal) || 0,
        emergency: Number(data[0].total_emergency) || 0,
        archive: Number(data[0].total_archive) || 0,
        lastUpdate: data[0].last_update,
      };
    }

    // Резервный вариант: без RPC-функции (агрегируем на клиенте)
    const { data: rows, error: err2 } = await supabase
      .from(TABLE)
      .select('municipal_services, emergency_services, archive_pages, stat_date')
      .order('stat_date', { ascending: false });

    if (err2 || !rows) {
      console.error(err2);
      return { municipal: 0, emergency: 0, archive: 0, lastUpdate: null };
    }

    return rows.reduce((acc, r) => {
      acc.municipal += r.municipal_services || 0;
      acc.emergency += r.emergency_services || 0;
      acc.archive += r.archive_pages || 0;
      if (!acc.lastUpdate || r.stat_date > acc.lastUpdate) acc.lastUpdate = r.stat_date;
      return acc;
    }, { municipal: 0, emergency: 0, archive: 0, lastUpdate: null });
  }

  /** Ежедневная динамика за последние N дней */
  async function fetchDaily(daysBack) {
    const { data, error } = await supabase.rpc('get_daily_stats', { days_back: daysBack });
    if (!error && data) return data;

    const since = new Date();
    since.setDate(since.getDate() - daysBack);
    const { data: rows, error: err2 } = await supabase
      .from(TABLE)
      .select('stat_date, municipal_services, emergency_services, archive_pages')
      .gte('stat_date', since.toISOString().slice(0, 10))
      .order('stat_date', { ascending: true });

    if (err2) {
      console.error(err2);
      return [];
    }
    return rows || [];
  }

  /** Статистика, агрегированная по месяцам */
  async function fetchMonthly(monthsBack) {
    const { data, error } = await supabase.rpc('get_monthly_stats', { months_back: monthsBack });
    if (!error && data) return data;

    // Резервный вариант: тянем всё за период и группируем на клиенте
    const since = new Date();
    since.setMonth(since.getMonth() - monthsBack);
    const { data: rows, error: err2 } = await supabase
      .from(TABLE)
      .select('stat_date, municipal_services, emergency_services, archive_pages')
      .gte('stat_date', since.toISOString().slice(0, 10))
      .order('stat_date', { ascending: true });

    if (err2 || !rows) {
      console.error(err2);
      return [];
    }

    const buckets = new Map();
    rows.forEach((r) => {
      const monthKey = r.stat_date.slice(0, 7); // YYYY-MM
      if (!buckets.has(monthKey)) {
        buckets.set(monthKey, {
          month_start: `${monthKey}-01`,
          municipal_services: 0,
          emergency_services: 0,
          archive_pages: 0,
        });
      }
      const b = buckets.get(monthKey);
      b.municipal_services += r.municipal_services || 0;
      b.emergency_services += r.emergency_services || 0;
      b.archive_pages += r.archive_pages || 0;
    });
    return Array.from(buckets.values());
  }

  /* ---------------------------------------------------------------------
     6. Рендер главной страницы
  --------------------------------------------------------------------- */
  async function renderHome() {
    try {
      const totals = await fetchTotals();
      updateHomeMetric('home-metric-municipal', totals.municipal);
      updateHomeMetric('home-metric-emergency', totals.emergency);
      updateHomeMetric('home-metric-archive', totals.archive);
    } catch (err) {
      console.error(err);
      showToast('Не удалось загрузить данные из Supabase. Проверьте config.js.');
    }
  }

  function updateHomeMetric(elId, value) {
    const el = document.getElementById(elId);
    if (!el.dataset.rawValue) el.dataset.rawValue = 0;
    animateCounter(el, value);
  }

  /* ---------------------------------------------------------------------
     7. Рендер экрана раздела
  --------------------------------------------------------------------- */
  async function openSection(key) {
    const section = SECTIONS[key];
    if (!section) return;
    currentSection = key;

    // Переключение видов
    viewHome.hidden = true;
    viewDetail.hidden = false;
    viewDetail.style.setProperty('--section-accent', section.accent);
    window.location.hash = key;

    // Заголовок и иконка
    document.getElementById('detail-title').textContent = section.title;
    document.getElementById('detail-subtitle').textContent = section.subtitle;
    const iconEl = document.getElementById('detail-icon');
    iconEl.innerHTML = ICONS[key];
    iconEl.style.color = section.accent;
    iconEl.style.background = hexToSoftRgba(section.accent, 0.18);

    // Сброс счётчиков для плавной анимации от 0
    ['stat-total', 'stat-average', 'stat-growth'].forEach((id) => {
      document.getElementById(id).dataset.rawValue = 0;
    });

    await refreshSectionData(key);
  }

  /** Перезагружает и перерисовывает данные текущего открытого раздела */
  async function refreshSectionData(key) {
    const section = SECTIONS[key];
    try {
      const [totals, daily, monthly] = await Promise.all([
        fetchTotals(),
        fetchDaily(CFG.DAILY_CHART_RANGE_DAYS),
        fetchMonthly(CFG.MONTHLY_CHART_RANGE_MONTHS),
      ]);

      const total = totals[key];
      const daysTracked = daily.length || 1;
      const average = total / Math.max(daysTracked, 1);

      // Прирост к предыдущему дню
      let growth = 0;
      let growthPct = null;
      if (daily.length >= 2) {
        const todayVal = daily[daily.length - 1][section.column] || 0;
        const yesterdayVal = daily[daily.length - 2][section.column] || 0;
        growth = todayVal - yesterdayVal;
        growthPct = yesterdayVal !== 0 ? (growth / yesterdayVal) * 100 : (todayVal > 0 ? 100 : 0);
      }

      // Обновление даты
      document.getElementById('detail-last-update').textContent = formatDateTime(totals.lastUpdate);

      // Обновление KPI-карточек
      animateCounter(document.getElementById('stat-total'), total, 1200);
      animateCounter(document.getElementById('stat-average'), average, 1000);
      animateCounter(document.getElementById('stat-growth'), Math.abs(growth), 900);

      const trendEl = document.getElementById('stat-growth-trend');
      trendEl.classList.remove('up', 'down', 'flat');
      if (growth > 0) {
        trendEl.classList.add('up');
        trendEl.textContent = `▲ рост на ${growthPct !== null ? growthPct.toFixed(1) + '%' : formatNumber(growth)}`;
      } else if (growth < 0) {
        trendEl.classList.add('down');
        trendEl.textContent = `▼ снижение на ${growthPct !== null ? Math.abs(growthPct).toFixed(1) + '%' : formatNumber(Math.abs(growth))}`;
      } else {
        trendEl.classList.add('flat');
        trendEl.textContent = 'без изменений';
      }

      // Прогресс выполнения плана
      const target = section.target || 1;
      const progressPct = Math.min(100, Math.round((total / target) * 100));
      document.getElementById('stat-progress-value').textContent = formatNumber(total);
      document.getElementById('stat-progress-target').textContent = formatNumber(target);
      updateProgressRing(progressPct);

      // Графики
      const dailyValues = daily.map((r) => r[section.column] || 0);
      const dailyLabels = daily.map((r) => formatShortDate(r.stat_date));
      Charts.drawLineChart(document.getElementById('chart-daily'), dailyValues, dailyLabels, section.accent);

      const monthlyValues = monthly.map((r) => r[section.column] || 0);
      const monthlyLabels = monthly.map((r) => formatMonthLabel(r.month_start));
      Charts.drawBarChart(document.getElementById('chart-monthly'), monthlyValues, monthlyLabels, section.accent);

      document.getElementById('daily-chart-range').textContent = `последние ${CFG.DAILY_CHART_RANGE_DAYS} дней`;
      document.getElementById('monthly-chart-range').textContent = `${CFG.MONTHLY_CHART_RANGE_MONTHS} месяцев`;

    } catch (err) {
      console.error(err);
      showToast('Ошибка загрузки данных раздела. Проверьте подключение к Supabase.');
    }
  }

  function updateProgressRing(pct) {
    const circle = document.getElementById('progress-ring-fill');
    const radius = 19;
    const circumference = 2 * Math.PI * radius;
    circle.style.strokeDasharray = `${circumference}`;
    // Небольшая задержка кадра, чтобы CSS-переход сработал корректно
    requestAnimationFrame(() => {
      circle.style.strokeDashoffset = `${circumference - (pct / 100) * circumference}`;
    });
    document.getElementById('progress-ring-label').textContent = `${pct}%`;
  }

  function hexToSoftRgba(hex, alpha) {
    const h = hex.replace('#', '');
    const bigint = parseInt(h, 16);
    const r = (bigint >> 16) & 255;
    const g = (bigint >> 8) & 255;
    const b = bigint & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function goHome() {
    currentSection = null;
    viewDetail.hidden = true;
    viewHome.hidden = false;
    history.replaceState(null, '', window.location.pathname);
    renderHome();
  }

  /* ---------------------------------------------------------------------
     8. Навигация
  --------------------------------------------------------------------- */
  document.querySelectorAll('.section-card').forEach((card) => {
    card.addEventListener('click', () => openSection(card.dataset.section));
  });

  backBtn.addEventListener('click', goHome);

  window.addEventListener('hashchange', () => {
    const key = window.location.hash.replace('#', '');
    if (SECTIONS[key]) {
      openSection(key);
    } else {
      goHome();
    }
  });

  /* ---------------------------------------------------------------------
     9. Realtime-подписка + резервный polling
  --------------------------------------------------------------------- */
  function setupRealtime() {
    try {
      realtimeChannel = supabase
        .channel('daily_statistics_changes')
        .on('postgres_changes', { event: '*', schema: 'public', table: TABLE }, () => {
          liveIndicatorText.textContent = 'Обновлено только что';
          if (currentSection) {
            refreshSectionData(currentSection);
          } else {
            renderHome();
          }
          setTimeout(() => { liveIndicatorText.textContent = 'Синхронизировано с Supabase'; }, 2500);
        })
        .subscribe((status) => {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            console.warn('Realtime недоступен, включаю резервный опрос каждые', CFG.POLL_INTERVAL_MS, 'мс');
            startPolling();
          }
        });
    } catch (err) {
      console.warn('Realtime не поддерживается, включаю резервный опрос.', err);
      startPolling();
    }
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(() => {
      if (currentSection) {
        refreshSectionData(currentSection);
      } else {
        renderHome();
      }
    }, CFG.POLL_INTERVAL_MS);
  }

  /* ---------------------------------------------------------------------
     10. Инициализация приложения
  --------------------------------------------------------------------- */
  function init() {
    if (!supabase) {
      showToast('Supabase не настроен. Заполните js/config.js.');
      return;
    }

    const initialKey = window.location.hash.replace('#', '');
    if (SECTIONS[initialKey]) {
      openSection(initialKey);
    } else {
      renderHome();
    }

    setupRealtime();

    // Перерисовка графиков текущего раздела при изменении размеров окна
    let resizeTimeout;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        if (currentSection) refreshSectionData(currentSection);
      }, 200);
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
