/**
 * charts.js
 * ---------------------------------------------------------------------------
 * Минималистичная библиотека графиков на нативном Canvas API — без внешних
 * зависимостей. Поддерживает:
 *   - drawLineChart()  — сглаженная линия с градиентной заливкой (динамика по дням)
 *   - drawBarChart()    — столбчатая диаграмма со скруглёнными краями (по месяцам)
 * Оба метода retina-aware (учитывают devicePixelRatio) и анимируют появление.
 * ---------------------------------------------------------------------------
 */

const Charts = (() => {

  /** Подгоняет canvas под реальные пиксели экрана (чёткость на Retina) */
  function fitCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const cssWidth = rect.width || canvas.parentElement.clientWidth;
    const cssHeight = canvas.height ? parseInt(canvas.getAttribute('height'), 10) : 220;

    canvas.width = Math.max(1, Math.round(cssWidth * dpr));
    canvas.height = Math.max(1, Math.round(cssHeight * dpr));
    canvas.style.width = cssWidth + 'px';
    canvas.style.height = cssHeight + 'px';

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width: cssWidth, height: cssHeight };
  }

  function easeOutQuint(t) {
    return 1 - Math.pow(1 - t, 5);
  }

  /**
   * Линейный график с градиентной заливкой под кривой.
   * @param {HTMLCanvasElement} canvas
   * @param {number[]} values
   * @param {string[]} labels
   * @param {string} color - hex accent color
   */
  function drawLineChart(canvas, values, labels, color) {
    const { ctx, width, height } = fitCanvas(canvas);
    const padding = { top: 18, right: 12, bottom: 26, left: 12 };
    const plotW = width - padding.left - padding.right;
    const plotH = height - padding.top - padding.bottom;

    if (!values || values.length === 0) {
      renderEmpty(ctx, width, height);
      return;
    }

    const maxVal = Math.max(...values, 1);
    const minVal = Math.min(...values, 0);
    const range = (maxVal - minVal) || 1;

    const points = values.map((v, i) => ({
      x: padding.left + (values.length === 1 ? plotW / 2 : (i / (values.length - 1)) * plotW),
      y: padding.top + plotH - ((v - minVal) / range) * plotH,
      v,
    }));

    let start = null;
    const duration = 900;

    function frame(ts) {
      if (start === null) start = ts;
      const progress = Math.min(1, (ts - start) / duration);
      const eased = easeOutQuint(progress);

      ctx.clearRect(0, 0, width, height);

      // Grid lines (horizontal, subtle)
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      const gridLines = 4;
      for (let g = 0; g <= gridLines; g++) {
        const y = padding.top + (plotH / gridLines) * g;
        ctx.beginPath();
        ctx.moveTo(padding.left, y);
        ctx.lineTo(width - padding.right, y);
        ctx.stroke();
      }

      // Animated slice of points
      const visibleCount = Math.max(2, Math.floor(points.length * eased));
      const visiblePoints = points.slice(0, visibleCount);

      if (visiblePoints.length >= 2) {
        // Gradient fill under the curve
        const gradient = ctx.createLinearGradient(0, padding.top, 0, padding.top + plotH);
        gradient.addColorStop(0, hexToRgba(color, 0.35));
        gradient.addColorStop(1, hexToRgba(color, 0));

        ctx.beginPath();
        ctx.moveTo(visiblePoints[0].x, visiblePoints[0].y);
        drawSmoothPath(ctx, visiblePoints);
        ctx.lineTo(visiblePoints[visiblePoints.length - 1].x, padding.top + plotH);
        ctx.lineTo(visiblePoints[0].x, padding.top + plotH);
        ctx.closePath();
        ctx.fillStyle = gradient;
        ctx.fill();

        // The line itself
        ctx.beginPath();
        ctx.moveTo(visiblePoints[0].x, visiblePoints[0].y);
        drawSmoothPath(ctx, visiblePoints);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        // End dot
        const last = visiblePoints[visiblePoints.length - 1];
        ctx.beginPath();
        ctx.arc(last.x, last.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(last.x, last.y, 7, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(color, 0.4);
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // X-axis labels (first, middle, last)
      if (labels && labels.length) {
        ctx.fillStyle = 'rgba(166,178,204,0.85)';
        ctx.font = '11px Inter, sans-serif';
        ctx.textBaseline = 'top';
        const idxs = labels.length > 1 ? [0, Math.floor((labels.length - 1) / 2), labels.length - 1] : [0];
        idxs.forEach((i) => {
          const p = points[i];
          if (!p) return;
          ctx.textAlign = i === 0 ? 'left' : (i === labels.length - 1 ? 'right' : 'center');
          ctx.fillText(labels[i], p.x, height - padding.bottom + 8);
        });
      }

      if (progress < 1) {
        requestAnimationFrame(frame);
      }
    }
    requestAnimationFrame(frame);
  }

  /** Catmull-Rom style smoothing through canvas quadratic curves */
  function drawSmoothPath(ctx, pts) {
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const midX = (p0.x + p1.x) / 2;
      const midY = (p0.y + p1.y) / 2;
      ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
      if (i === pts.length - 1) {
        ctx.lineTo(p1.x, p1.y);
      }
    }
  }

  /**
   * Столбчатая диаграмма
   * @param {HTMLCanvasElement} canvas
   * @param {number[]} values
   * @param {string[]} labels
   * @param {string} color
   */
  function drawBarChart(canvas, values, labels, color) {
    const { ctx, width, height } = fitCanvas(canvas);
    const padding = { top: 18, right: 10, bottom: 26, left: 10 };
    const plotW = width - padding.left - padding.right;
    const plotH = height - padding.top - padding.bottom;

    if (!values || values.length === 0) {
      renderEmpty(ctx, width, height);
      return;
    }

    const maxVal = Math.max(...values, 1);
    const gap = 10;
    const barW = Math.max(6, (plotW - gap * (values.length - 1)) / values.length);

    let start = null;
    const duration = 800;

    function frame(ts) {
      if (start === null) start = ts;
      const progress = Math.min(1, (ts - start) / duration);
      const eased = easeOutQuint(progress);

      ctx.clearRect(0, 0, width, height);

      // Grid
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (let g = 0; g <= 4; g++) {
        const y = padding.top + (plotH / 4) * g;
        ctx.beginPath();
        ctx.moveTo(padding.left, y);
        ctx.lineTo(width - padding.right, y);
        ctx.stroke();
      }

      values.forEach((v, i) => {
        const x = padding.left + i * (barW + gap);
        const targetH = (v / maxVal) * plotH;
        const barH = targetH * eased;
        const y = padding.top + plotH - barH;

        const gradient = ctx.createLinearGradient(0, y, 0, padding.top + plotH);
        gradient.addColorStop(0, color);
        gradient.addColorStop(1, hexToRgba(color, 0.35));

        const radius = Math.min(7, barW / 2);
        ctx.fillStyle = gradient;
        roundRectTop(ctx, x, y, barW, barH, radius);
        ctx.fill();
      });

      if (labels && labels.length) {
        ctx.fillStyle = 'rgba(166,178,204,0.85)';
        ctx.font = '11px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        // Show every label if few bars, otherwise thin them out
        const step = Math.ceil(labels.length / 6);
        labels.forEach((lab, i) => {
          if (i % step !== 0 && i !== labels.length - 1) return;
          const x = padding.left + i * (barW + gap) + barW / 2;
          ctx.fillText(lab, x, height - padding.bottom + 8);
        });
      }

      if (progress < 1) {
        requestAnimationFrame(frame);
      }
    }
    requestAnimationFrame(frame);
  }

  function roundRectTop(ctx, x, y, w, h, r) {
    if (h <= 0) return;
    r = Math.min(r, w / 2, h);
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
  }

  function renderEmpty(ctx, width, height) {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(166,178,204,0.6)';
    ctx.font = '13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Нет данных для отображения', width / 2, height / 2);
  }

  function hexToRgba(hex, alpha) {
    const h = hex.replace('#', '');
    const bigint = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    const r = (bigint >> 16) & 255;
    const g = (bigint >> 8) & 255;
    const b = bigint & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  return { drawLineChart, drawBarChart };
})();
