/* ===== 艾宾浩斯遗忘曲线算法引擎 ===== */

export const EBBINGHAUS_STAGES = [
  { stage: 0, label: '新录入', days: 1, color: '#FF7B7B', tip: '24小时内是黄金首次复习期' },
  { stage: 1, label: '第1次记忆', days: 1, color: '#FF9F43', tip: '复习第1遍，防止断崖式遗忘' },
  { stage: 2, label: '第2次记忆', days: 2, color: '#FFD166', tip: '隔2天唤醒，记忆曲线开始变平' },
  { stage: 3, label: '第3次记忆', days: 4, color: '#4DA8DA', tip: '隔4天巩固，知识点更扎实' },
  { stage: 4, label: '第4次记忆', days: 7, color: '#9482FF', tip: '隔7天强化，进入中期记忆' },
  { stage: 5, label: '第5次记忆', days: 15, color: '#3DC99B', tip: '隔15天回顾，快变成永久记忆啦' },
  { stage: 6, label: '已牢记', days: 30, color: '#27A37A', tip: '太棒了！王智立已经牢牢掌握' }
];

export function formatDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysStr(baseDateStr, days) {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return formatDate(dt);
}

export function getStageInfo(stage) {
  const idx = Math.max(0, Math.min(EBBINGHAUS_STAGES.length - 1, stage || 0));
  return EBBINGHAUS_STAGES[idx];
}

export function isDueToday(question, todayStr = formatDate()) {
  if (question.mastered) return false;
  return !question.nextReviewAt || question.nextReviewAt <= todayStr;
}

export function isDueOnDate(question, dateStr) {
  if (question.mastered) return false;
  return question.nextReviewAt === dateStr;
}

export function daysDiff(fromDateStr, toDateStr) {
  const a = new Date(fromDateStr + 'T00:00:00');
  const b = new Date(toDateStr + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}

/* 估算当前记忆保持率 (0-100%) */
export function estimateRetention(question) {
  if (question.mastered) return 96;
  const stage = question.stage || 0;
  const stability = [1.0, 1.8, 3.2, 6.0, 11.0, 22.0, 45.0][Math.min(stage, 6)];
  const lastEvent = question.reviewHistory?.length
    ? new Date(question.reviewHistory[question.reviewHistory.length - 1].date)
    : new Date(question.createdAt || Date.now());
  const elapsedDays = Math.max(0.05, (Date.now() - lastEvent.getTime()) / 86400000);
  const pct = Math.round(100 * Math.exp(-elapsedDays / stability));
  return Math.max(12, Math.min(99, pct));
}

/* 根据复习反馈推进或重置艾宾浩斯阶段 */
export function applyReviewResult(question, result) {
  const todayStr = formatDate();
  const nowIso = new Date().toISOString();
  const history = Array.isArray(question.reviewHistory) ? [...question.reviewHistory] : [];
  history.push({ date: nowIso, result });

  let newStage = question.stage || 0;
  let mastered = false;
  let nextDays = 1;

  if (result === 'remembered') {
    newStage = Math.min(6, newStage + 1);
    nextDays = getStageInfo(newStage).days;
    if (newStage >= 6) mastered = true;
  } else if (result === 'fuzzy') {
    // 模糊：保持当前阶段，明天再复习一次
    newStage = Math.max(1, newStage);
    nextDays = 1;
  } else {
    // 忘了：回到第1阶段，明天重新记忆
    newStage = 1;
    nextDays = 1;
  }

  return {
    ...question,
    stage: newStage,
    mastered,
    nextReviewAt: addDaysStr(todayStr, nextDays),
    reviewHistory: history,
    lastReviewedAt: nowIso
  };
}

/* 生成接下来 7 天的复习预报 */
export function getUpcomingForecast(questions, startDateStr = formatDate()) {
  const days = [];
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  for (let i = 0; i < 7; i++) {
    const dateStr = addDaysStr(startDateStr, i);
    const dt = new Date(dateStr + 'T00:00:00');
    const count = questions.filter((q) => {
      if (q.mastered) return false;
      if (i === 0) return !q.nextReviewAt || q.nextReviewAt <= dateStr;
      return q.nextReviewAt === dateStr;
    }).length;
    days.push({
      dateStr,
      shortLabel: i === 0 ? '今天' : i === 1 ? '明天' : `周${weekdays[dt.getDay()]}`,
      dayNum: dt.getDate(),
      count
    });
  }
  return days;
}

/* 根据当天的日历日程，智能避开忙碌时段，推荐艾宾浩斯复习时间 */
export function recommendStudySlot(eventsOnDay = [], defaultTime = '19:30') {
  const busyWindows = eventsOnDay
    .filter((e) => e.startTime && e.endTime)
    .map((e) => ({
      title: e.title,
      start: timeToMinutes(e.startTime),
      end: timeToMinutes(e.endTime),
      raw: `${e.startTime}-${e.endTime}`
    }));

  const candidates = [
    { time: '18:30', label: '晚饭前轻松时段', mins: 18 * 60 + 30 },
    { time: defaultTime, label: '黄金睡前巩固时段', mins: timeToMinutes(defaultTime) },
    { time: '20:30', label: '晚间复习时段', mins: 20 * 60 + 30 },
    { time: '07:30', label: '晨读记忆时段', mins: 7 * 60 + 30 }
  ];

  const free = candidates.find((c) => !busyWindows.some((b) => c.mins >= b.start - 15 && c.mins <= b.end + 15));
  const chosen = free || candidates[1];

  if (busyWindows.length > 0) {
    const first = busyWindows[0];
    return {
      time: chosen.time,
      message: `今天日历显示「${first.title}」(${first.raw})，已为你避开忙碌时间，推荐 ${chosen.time}（${chosen.label}）复习错题！`
    };
  }
  return {
    time: chosen.time,
    message: `今天日历很轻松～ 推荐在 ${chosen.time}（${chosen.label}）花 10 分钟复习，记忆效果提升 3 倍！`
  };
}

function timeToMinutes(hhmm = '19:30') {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/* 绘制可爱的卡通艾宾浩斯遗忘曲线 SVG */
export function renderCurveSVG() {
  return `
    <svg viewBox="0 0 360 186" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="艾宾浩斯遗忘曲线">
      <!-- 背景网格 -->
      <rect x="34" y="14" width="310" height="126" rx="10" fill="#FFFDF8" stroke="#EFE6D5" stroke-width="1.5"/>
      <line x1="34" y1="56" x2="344" y2="56" stroke="#EFE6D5" stroke-dasharray="4 4"/>
      <line x1="34" y1="98" x2="344" y2="98" stroke="#EFE6D5" stroke-dasharray="4 4"/>

      <!-- Y轴标签 -->
      <text x="6" y="24" font-size="10" font-weight="800" fill="#637083">100%</text>
      <text x="12" y="60" font-size="10" font-weight="800" fill="#637083">65%</text>
      <text x="12" y="102" font-size="10" font-weight="800" fill="#637083">35%</text>
      <text x="16" y="138" font-size="10" font-weight="800" fill="#637083">0%</text>

      <!-- X轴标签 -->
      <text x="34" y="157" font-size="10" font-weight="800" fill="#637083">刚学完</text>
      <text x="90" y="157" font-size="10" font-weight="800" fill="#637083">1天</text>
      <text x="148" y="157" font-size="10" font-weight="800" fill="#637083">2天</text>
      <text x="206" y="157" font-size="10" font-weight="800" fill="#637083">4天</text>
      <text x="262" y="157" font-size="10" font-weight="800" fill="#637083">7天</text>
      <text x="314" y="157" font-size="10" font-weight="800" fill="#637083">15天</text>

      <!-- 不复习曲线 (红色虚线) -->
      <path d="M 38 22 Q 70 86, 102 104 T 195 124 T 338 132" fill="none" stroke="#FF7B7B" stroke-width="3" stroke-dasharray="6 4" stroke-linecap="round"/>

      <!-- 艾宾浩斯复习曲线 (绿色实线) -->
      <path d="M 38 22 Q 66 64, 96 68 L 96 22 Q 126 50, 156 54 L 156 22 Q 186 42, 214 44 L 214 22 Q 246 36, 272 37 L 272 22 Q 306 30, 338 30" fill="none" stroke="#3DC99B" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>

      <!-- 复习提醒节点 -->
      <circle cx="96" cy="22" r="5" fill="#FFD166" stroke="#2C3545" stroke-width="2"/>
      <circle cx="156" cy="22" r="5" fill="#FFD166" stroke="#2C3545" stroke-width="2"/>
      <circle cx="214" cy="22" r="5" fill="#FFD166" stroke="#2C3545" stroke-width="2"/>
      <circle cx="272" cy="22" r="5" fill="#FFD166" stroke="#2C3545" stroke-width="2"/>

      <!-- 图例 -->
      <rect x="40" y="168" width="12" height="5" rx="2.5" fill="#3DC99B"/>
      <text x="56" y="174" font-size="10" font-weight="800" fill="#2C3545">按艾宾浩斯复习</text>
      <rect x="164" y="168" width="12" height="5" rx="2.5" fill="#FF7B7B"/>
      <text x="180" y="174" font-size="10" font-weight="800" fill="#2C3545">不复习快速遗忘</text>
      <circle cx="284" cy="171" r="4" fill="#FFD166" stroke="#2C3545" stroke-width="1.5"/>
      <text x="292" y="174" font-size="10" font-weight="800" fill="#2C3545">提醒点</text>
    </svg>
  `;
}
