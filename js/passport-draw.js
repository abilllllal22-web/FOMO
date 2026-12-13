// «Паспорт проб»: рисует картинку 1080×1350 на <canvas> и отдаёт её через «Поделиться»
// (Web Share API) или скачиванием. Без имени и фото — только ник, пробы, ступени и совет.
// Файл грузится только по нажатию кнопки, чтобы не утяжелять первую загрузку.

import { t } from './i18n.js';
import { buildPassport, wrapText } from './logic/passport.js';

const W = 1080;
const H = 1350;
const COLORS = { ink: '#1F2328', sand: '#F6F1E7', copper: '#B5562C', copperText: '#A34A22', future: '#B9B2A6', muted: '#5A5F66' };
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

// Эмблема: солнце над 4 ступенями (та же геометрия, что в logo.svg).
function drawLogo(ctx, x, y, size) {
  const k = size / 64;
  ctx.fillStyle = COLORS.copper;
  ctx.beginPath();
  ctx.arc(x + 22 * k, y + 22 * k, 10 * k, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = COLORS.ink;
  ctx.beginPath();
  const points = [[6, 56], [6, 48], [20, 48], [20, 40], [34, 40], [34, 32], [48, 32], [48, 24], [58, 24], [58, 56]];
  points.forEach(([px, py], index) => {
    if (index === 0) ctx.moveTo(x + px * k, y + py * k);
    else ctx.lineTo(x + px * k, y + py * k);
  });
  ctx.closePath();
  ctx.fill();
}

// Орнамент «қошқар мүйіз» полосой.
function drawOrnament(ctx, y) {
  ctx.strokeStyle = COLORS.copper;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  for (let x = 0; x < W; x += 80) {
    ctx.beginPath();
    ctx.moveTo(x + 40, y + 30);
    ctx.lineTo(x + 40, y + 18);
    ctx.bezierCurveTo(x + 40, y + 6, x + 22, y + 6, x + 22, y + 16);
    ctx.bezierCurveTo(x + 22, y + 22, x + 30, y + 22, x + 30, y + 16);
    ctx.moveTo(x + 40, y + 18);
    ctx.bezierCurveTo(x + 40, y + 6, x + 58, y + 6, x + 58, y + 16);
    ctx.bezierCurveTo(x + 58, y + 22, x + 50, y + 22, x + 50, y + 16);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, y + 30);
  ctx.lineTo(W, y + 30);
  ctx.stroke();
}

// 4 кружка-ступени: пройденные залиты медью.
function drawSteps(ctx, x, y, done) {
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(x + i * 44, y, 14, 0, Math.PI * 2);
    if (i < done) {
      ctx.fillStyle = COLORS.copper;
      ctx.fill();
    } else {
      ctx.strokeStyle = COLORS.future;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
  }
}

// Рисует паспорт и возвращает canvas.
export function drawPassport(nick, submissions, lang) {
  const data = buildPassport(nick, submissions, (item) => item['org_name_' + lang] || item.org_name_ru);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = COLORS.sand;
  ctx.fillRect(0, 0, W, H);
  drawOrnament(ctx, 40);
  drawLogo(ctx, 80, 110, 120);

  ctx.fillStyle = COLORS.ink;
  ctx.font = '700 64px ' + FONT;
  ctx.fillText(t('passport.heading'), 230, 190);
  ctx.font = '400 36px ' + FONT;
  ctx.fillStyle = COLORS.muted;
  ctx.fillText('Bir Kun', 232, 240);

  ctx.fillStyle = COLORS.copperText;
  ctx.font = '700 52px ' + FONT;
  ctx.fillText(data.nick, 80, 340);

  let y = 440;
  for (const row of data.rows) {
    ctx.fillStyle = COLORS.ink;
    ctx.font = '600 38px ' + FONT;
    const title = wrapText(row.name, 34)[0];
    ctx.fillText(title, 80, y);
    ctx.font = '400 30px ' + FONT;
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(row.date + ' · ' + t('passport.steps', { n: row.stepsDone }), 80, y + 46);
    drawSteps(ctx, 860, y + 6, row.stepsDone);
    y += 120;
  }

  if (data.quote) {
    y = Math.max(y + 20, 1080);
    ctx.fillStyle = COLORS.copper;
    ctx.fillRect(80, y - 40, 8, 120);
    ctx.fillStyle = COLORS.ink;
    ctx.font = 'italic 400 34px ' + FONT;
    wrapText('«' + data.quote + '»', 48).slice(0, 3).forEach((line, index) => ctx.fillText(line, 112, y + index * 44));
  }

  ctx.fillStyle = COLORS.muted;
  ctx.font = '400 26px ' + FONT;
  ctx.fillText(t('passport.footer'), 80, H - 60);
  return canvas;
}

// Делится картинкой (на телефоне откроется меню: WhatsApp, галерея…) или скачивает её.
export async function sharePassport(nick, submissions, lang) {
  const canvas = drawPassport(nick, submissions, lang);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const file = new File([blob], 'bir-kun-passport.png', { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: t('passport.heading') });
      return;
    } catch (error) {
      if (error.name === 'AbortError') return; // пользователь закрыл меню — это не ошибка
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'bir-kun-passport.png';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
