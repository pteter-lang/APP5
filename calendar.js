/* ===== 读取日历 (.ics 导入)、导出复习提醒 (.ics) 与通知 ===== */
import { uid } from './db.js';
import { formatDate } from './ebbinghaus.js';

/* 解析标准 .ics 日历文件（兼容苹果日历 / Google 日历 / Outlook / 华为/小米日历） */
export function parseICS(icsText, sourceName = '导入日历') {
  const events = [];
  // 展开折叠行
  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const blocks = unfolded.split(/BEGIN:VEVENT/i).slice(1);

  for (const block of blocks) {
    const endIdx = block.search(/END:VEVENT/i);
    const body = endIdx >= 0 ? block.slice(0, endIdx) : block;

    const summary = matchICSField(body, 'SUMMARY');
    const dtStartRaw = matchICSField(body, 'DTSTART');
    const dtEndRaw = matchICSField(body, 'DTEND');
    const desc = matchICSField(body, 'DESCRIPTION').replace(/\\n/g, '\n').replace(/\\,/g, ',');

    const start = parseICSDate(dtStartRaw);
    if (!start || !summary) continue;
    const end = parseICSDate(dtEndRaw);

    events.push({
      id: uid('ev'),
      title: summary.replace(/\\,/g, ','),
      date: start.date,
      startTime: start.time,
      endTime: end ? end.time : '',
      source: sourceName,
      description: desc
    });
  }
  return events;
}

function matchICSField(body, field) {
  const re = new RegExp(`^${field}(?:;[^:]*)?:(.*)$`, 'mi');
  const m = body.match(re);
  return m ? m[1].trim() : '';
}

function parseICSDate(val) {
  if (!val) return null;
  // 支持 YYYYMMDD 和 YYYYMMDDTHHMMSS(Z)
  const m = val.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return null;
  const [, y, mo, d, hh, mm] = m;
  return {
    date: `${y}-${mo}-${d}`,
    time: hh && mm ? `${hh}:${mm}` : ''
  };
}

/* 将王智立的所有待复习错题导出为标准 .ics 日历文件（含提前15分钟提醒） */
export function exportReviewsToICS(questions, studentName = '王智立', reminderTime = '19:30') {
  const [hh, mm] = reminderTime.split(':').map((n) => String(n || '00').padStart(2, '0'));
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//WangZhiliCuotiAPP//CN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${studentName}艾宾浩斯复习计划`
  ];

  const grouped = {};
  questions.filter((q) => !q.mastered && q.nextReviewAt).forEach((q) => {
    if (!grouped[q.nextReviewAt]) grouped[q.nextReviewAt] = [];
    grouped[q.nextReviewAt].push(q);
  });

  Object.entries(grouped).forEach(([dateStr, list]) => {
    const compactDate = dateStr.replace(/-/g, '');
    const titles = list.map((q) => `· [${q.subject}] ${q.title}`).join('\\n');
    const endHour = String(Math.min(23, Number(hh) + 1)).padStart(2, '0');
    lines.push(
      'BEGIN:VEVENT',
      `UID:wangzhili-${compactDate}@cuoti.app`,
      `DTSTAMP:${formatDate().replace(/-/g, '')}T000000Z`,
      `DTSTART:${compactDate}T${hh}${mm}00`,
      `DTEND:${compactDate}T${endHour}${mm}00`,
      `SUMMARY:🦉 ${studentName}艾宾浩斯复习 (${list.length}道错题)`,
      `DESCRIPTION:今日需要记忆的错题：\\n${titles}`,
      'BEGIN:VALARM',
      'TRIGGER:-PT15M',
      'ACTION:DISPLAY',
      `DESCRIPTION:快打开王智立错题APP复习 ${list.length} 道错题啦！`,
      'END:VALARM',
      'END:VEVENT'
    );
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function downloadTextFile(filename, content, mime = 'text/calendar;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* 浏览器系统通知权限与发送 */
export async function requestNotificationPermission() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  return Notification.requestPermission();
}

export function sendLocalNotification(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  try {
    new Notification(title, {
      body,
      icon: './icon.png',
      badge: './icon.png'
    });
    return true;
  } catch {
    return false;
  }
}
