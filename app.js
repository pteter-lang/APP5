import { getAll, putItem, deleteItem, getMeta, setMeta, seedIfEmpty, uid } from './db.js';
import {
  EBBINGHAUS_STAGES,
  formatDate,
  addDaysStr,
  getStageInfo,
  isDueToday,
  estimateRetention,
  applyReviewResult,
  getUpcomingForecast,
  recommendStudySlot,
  renderCurveSVG
} from './ebbinghaus.js';
import {
  startCamera,
  stopCamera,
  captureFromVideo,
  readImageFile,
  enhanceScanImage,
  rotateImage90,
  KNOWLEDGE_POINTS,
  analyzeKnowledgeFromImage,
  hasNativeCamera,
  takeNativePhoto
} from './scanner.js';
import {
  parseICS,
  exportReviewsToICS,
  downloadTextFile,
  requestNotificationPermission,
  sendLocalNotification
} from './calendar.js';

/* ===== 全局应用状态 ===== */
const state = {
  questions: [],
  events: [],
  settings: {
    studentName: '王智立',
    reminderEnabled: true,
    reminderTime: '19:30',
    streakDays: 3,
    lastReviewDate: ''
  },
  activeTab: 'home',
  bookFilter: '全部',
  bookSearch: '',
  calYear: new Date().getFullYear(),
  calMonth: new Date().getMonth(),
  selectedDate: formatDate(),
  cameraOpen: false,
  rawScanData: null,
  currentScanData: null,
  activeDraftId: null,
  reviewQueue: [],
  reviewIndex: 0
};

const SUBJECT_META = {
  数学: { emoji: '📐', cls: 'tag-math' },
  语文: { emoji: '📖', cls: 'tag-chinese' }
};

/* ===== 工具函数 ===== */
function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function burstConfetti() {
  const colors = ['#FFD166', '#4DA8DA', '#3DC99B', '#FF7B7B', '#9482FF'];
  for (let i = 0; i < 24; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = `${15 + Math.random() * 70}vw`;
    piece.style.top = `${10 + Math.random() * 18}vh`;
    piece.style.background = colors[i % colors.length];
    piece.style.animationDelay = `${Math.random() * 0.25}s`;
    document.body.appendChild(piece);
    setTimeout(() => piece.remove(), 1600);
  }
}

/* ===== 数据加载与刷新 ===== */
async function loadData() {
  await seedIfEmpty();
  state.questions = (await getAll('questions')).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  state.events = await getAll('events');
  state.settings = { ...state.settings, ...(await getMeta('settings', {})) };
}

function renderAll() {
  const todayStr = formatDate();
  const dueList = state.questions.filter((q) => isDueToday(q, todayStr));
  const masteredCount = state.questions.filter((q) => q.mastered).length;
  const totalCount = state.questions.length;

  // 顶部与角标
  $('streakCount').textContent = `${state.settings.streakDays || 0}天`;
  const badge = $('navDueBadge');
  if (dueList.length > 0) {
    badge.textContent = dueList.length;
    badge.style.display = 'flex';
  } else {
    badge.style.display = 'none';
  }

  renderHome(dueList, totalCount, masteredCount);
  renderBook();
  renderCalendar();
  renderEbbinghaus();
}

/* ===== 1. 首页渲染 ===== */
function renderHome(dueList, totalCount, masteredCount) {
  const todayStr = formatDate();
  $('statDue').textContent = dueList.length;
  $('statTotal').textContent = totalCount;
  $('statMastered').textContent = masteredCount;

  if (totalCount === 0) {
    $('heroGreeting').textContent = `嗨，${state.settings.studentName}！`;
    $('heroSub').textContent = '还没有错题，快点击「拍照扫错题」录入吧';
  } else if (dueList.length > 0) {
    $('heroGreeting').textContent = `嗨，${state.settings.studentName}！加油呀 ✨`;
    $('heroSub').textContent = `今天有 ${dueList.length} 道错题到了最佳记忆点`;
  } else {
    $('heroGreeting').textContent = `太厉害啦，${state.settings.studentName}！🎉`;
    $('heroSub').textContent = '今天的错题复习全部完成啦，快去休息或拍新题吧';
  }

  const pct = totalCount ? Math.round((masteredCount / totalCount) * 100) : 0;
  $('masteryPctText').textContent = `${pct}% (${masteredCount}/${totalCount})`;
  $('masteryBar').style.width = `${pct}%`;

  const todayEvents = state.events.filter((e) => e.date === todayStr);
  const rec = recommendStudySlot(todayEvents, state.settings.reminderTime || '19:30');
  $('homeSmartTipText').textContent = rec.message;

  const container = $('homeDueList');
  if (!dueList.length) {
    container.innerHTML = `
      <div class="card empty-state">
        <span class="emoji">🥳</span>
        <p>今天没有待复习错题啦！点击下方“拍错题”记录新题目吧～</p>
      </div>`;
    return;
  }
  container.innerHTML = dueList.slice(0, 4).map((q) => renderQuestionCardHTML(q, true)).join('');
  bindQuestionCardClicks(container);
}

function renderQuestionCardHTML(q, highlightDue = false) {
  const sm = SUBJECT_META[q.subject] || SUBJECT_META['数学'];
  const stageInfo = getStageInfo(q.stage);
  const retention = estimateRetention(q);
  const due = isDueToday(q);

  const thumb = q.imageData
    ? `<img src="${q.imageData}" alt="错题图片" class="q-thumb" />`
    : `<div class="q-thumb">${sm.emoji}</div>`;

  return `
    <div class="q-item" data-qid="${q.id}">
      ${thumb}
      <div class="q-body">
        <div class="q-title">${escapeHtml(q.title || '未命名错题')}</div>
        <div class="q-sub">记忆度约 <strong>${retention}%</strong> · 下次复习：${q.mastered ? '已牢记' : escapeHtml(q.nextReviewAt || '今天')}</div>
        <div class="q-meta">
          <span class="tag ${sm.cls}">${sm.emoji} ${escapeHtml(q.subject)}</span>
          ${q.mastered
            ? `<span class="tag tag-mastered">🌟 已牢记</span>`
            : `<span class="tag tag-stage">${stageInfo.label}</span>`}
          ${(due || highlightDue) && !q.mastered ? `<span class="tag tag-due">待复习</span>` : ''}
          ${q.isSample ? `<span class="tag" style="background:#F3F4F6;color:#6B7280;">示例</span>` : ''}
        </div>
      </div>
    </div>
  `;
}

function bindQuestionCardClicks(root) {
  root.querySelectorAll('.q-item').forEach((el) => {
    el.addEventListener('click', () => openDetailModal(el.dataset.qid));
  });
}

/* ===== 2. 错题本渲染 ===== */
function renderBook() {
  const qText = state.bookSearch.trim().toLowerCase();
  const list = state.questions.filter((q) => {
    if (state.bookFilter === '已牢记') {
      if (!q.mastered) return false;
    } else if (state.bookFilter !== '全部' && q.subject !== state.bookFilter) {
      return false;
    }
    if (qText) {
      const hay = `${q.title || ''} ${q.ocrText || ''} ${q.answer || ''} ${q.note || ''} ${q.subject || ''}`.toLowerCase();
      return hay.includes(qText);
    }
    return true;
  });

  const container = $('bookList');
  if (!list.length) {
    container.innerHTML = `
      <div class="card empty-state">
        <span class="emoji">📭</span>
        <p>还没有符合条件的错题，去拍一道错题试试吧！</p>
      </div>`;
    return;
  }
  container.innerHTML = list.map((q) => renderQuestionCardHTML(q)).join('');
  bindQuestionCardClicks(container);
}

/* ===== 3. 日历渲染 ===== */
function renderCalendar() {
  const y = state.calYear;
  const m = state.calMonth;
  $('calMonthTitle').textContent = `${y}年 ${m + 1}月`;

  const firstDay = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const todayStr = formatDate();

  let html = '';
  for (let i = 0; i < firstDay; i++) {
    html += `<div class="cal-day empty"></div>`;
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const hasReview = state.questions.some((q) => !q.mastered && q.nextReviewAt === dateStr);
    const hasEvent = state.events.some((e) => e.date === dateStr);
    const classes = ['cal-day'];
    if (dateStr === todayStr) classes.push('today');
    if (dateStr === state.selectedDate) classes.push('selected');

    html += `
      <button class="${classes.join(' ')}" data-date="${dateStr}">
        <span>${d}</span>
        <div class="cal-dots">
          ${hasReview ? '<i class="cal-dot review"></i>' : ''}
          ${hasEvent ? '<i class="cal-dot event"></i>' : ''}
          ${!hasReview && !hasEvent && dateStr >= todayStr ? '<i class="cal-dot done"></i>' : ''}
        </div>
      </button>
    `;
  }

  const grid = $('calGrid');
  grid.innerHTML = html;
  grid.querySelectorAll('.cal-day[data-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedDate = btn.dataset.date;
      renderCalendar();
    });
  });

  renderSelectedDayPanel();
  $('reminderTimeInput').value = state.settings.reminderTime || '19:30';
}

function renderSelectedDayPanel() {
  const dateStr = state.selectedDate;
  const isToday = dateStr === formatDate();
  $('selectedDayTitle').textContent = `📌 ${dateStr}${isToday ? '（今天）' : ''} 安排`;

  const dayEvents = state.events.filter((e) => e.date === dateStr);
  const dayReviews = state.questions.filter((q) => !q.mastered && q.nextReviewAt === dateStr);

  const rec = recommendStudySlot(dayEvents, state.settings.reminderTime || '19:30');
  $('calSmartTipText').textContent = dayReviews.length
    ? `当日有 ${dayReviews.length} 道错题到期。${rec.message}`
    : rec.message;

  const evBox = $('selectedDayEvents');
  if (dayEvents.length) {
    evBox.innerHTML = `<div class="section-head" style="margin-top:4px;"><h3 style="font-size:14px;">🗓️ 读取的日历日程</h3></div>` +
      dayEvents.map((ev) => `
        <div class="event-item">
          <span class="event-time">${escapeHtml(ev.startTime || '全天')}${ev.endTime ? '-' + escapeHtml(ev.endTime) : ''}</span>
          <div style="flex:1;min-width:0;">
            <div style="font-size:13.5px;font-weight:800;">${escapeHtml(ev.title)}</div>
            <div style="font-size:11.5px;color:var(--ink-soft);font-weight:700;">来源：${escapeHtml(ev.source || '日历')} ${ev.description ? '· ' + escapeHtml(ev.description) : ''}</div>
          </div>
          <button class="icon-btn" style="width:30px;height:30px;font-size:13px;" data-del-ev="${ev.id}" title="删除日程">🗑️</button>
        </div>
      `).join('');
    evBox.querySelectorAll('[data-del-ev]').forEach((b) => {
      b.addEventListener('click', async () => {
        await deleteItem('events', b.dataset.delEv);
        state.events = state.events.filter((x) => x.id !== b.dataset.delEv);
        renderAll();
        showToast('已删除该日程');
      });
    });
  } else {
    evBox.innerHTML = '';
  }

  const rvBox = $('selectedDayReviews');
  if (dayReviews.length) {
    rvBox.innerHTML = `<div class="section-head"><h3 style="font-size:14px;">🧠 艾宾浩斯待复习 (${dayReviews.length})</h3></div>` +
      dayReviews.map((q) => renderQuestionCardHTML(q, true)).join('');
    bindQuestionCardClicks(rvBox);
  } else {
    rvBox.innerHTML = `<div class="card empty-state" style="padding:18px;"><p>这一天没有到期的错题任务～</p></div>`;
  }
}

/* ===== 4. 艾宾浩斯曲线页 ===== */
function renderEbbinghaus() {
  $('curveSvgContainer').innerHTML = renderCurveSVG();

  const forecast = getUpcomingForecast(state.questions);
  $('forecastStrip').innerHTML = forecast.map((f, idx) => `
    <div style="text-align:center;padding:8px 2px;border-radius:12px;border:2px solid var(--border);background:${idx === 0 && f.count > 0 ? 'var(--coral-light)' : f.count > 0 ? 'var(--sun-light)' : '#FAF6EE'};">
      <div style="font-size:10px;font-weight:800;color:var(--ink-soft);">${f.shortLabel}</div>
      <div style="font-size:16px;font-weight:900;margin:2px 0;">${f.count}</div>
      <div style="font-size:9px;font-weight:700;color:var(--ink-soft);">道题</div>
    </div>
  `).join('');

  $('stageGrid').innerHTML = EBBINGHAUS_STAGES.slice(1).map((s) => {
    const count = state.questions.filter((q) => (s.stage === 6 ? q.mastered : (!q.mastered && (q.stage || 1) === s.stage))).length;
    return `
      <div class="stage-pill" style="border-top:5px solid ${s.color};">
        <div class="s-name">${s.label}</div>
        <div class="s-count">${count}</div>
        <div style="font-size:10px;color:var(--ink-soft);font-weight:700;">+${s.days}天</div>
      </div>
    `;
  }).join('');
}

/* ===== 5. 拍照扫描 & 自动保存 ===== */
function setScanStatus(msg, show = true) {
  const el = $('scanStatus');
  el.textContent = msg;
  el.classList.toggle('show', show);
}

function renderKnowledgeChips(subject, activeName = '') {
  const wrap = $('knowledgeQuickChips');
  if (!wrap) return;
  const list = KNOWLEDGE_POINTS[subject] || KNOWLEDGE_POINTS['数学'];
  wrap.innerHTML = list.map((kp) => `
    <button type="button" class="chip ${kp.name === activeName ? 'active' : ''}" data-kp="${escapeHtml(kp.name)}">${escapeHtml(kp.name)}</button>
  `).join('');
  wrap.querySelectorAll('[data-kp]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      $('qTitleInput').value = btn.dataset.kp;
      renderKnowledgeChips($('qSubjectInput').value, btn.dataset.kp);
      await autoSaveActiveDraft();
    });
  });
}

async function processScannedImage(rawDataUrl, filterMode = 'enhance') {
  state.rawScanData = rawDataUrl;
  $('scanPlaceholder').style.display = 'none';
  $('cameraVideo').style.display = 'none';
  $('btnShutter').style.display = 'none';
  $('scanFrame').classList.add('active');
  $('scanLaser').classList.add('active');

  setScanStatus('✨ 正在生成高清错题截图…');
  const enhanced = await enhanceScanImage(rawDataUrl, filterMode);
  state.currentScanData = enhanced;

  const imgEl = $('scanPreviewImg');
  imgEl.src = enhanced;
  imgEl.style.display = 'block';
  $('scanTools').style.display = 'flex';

  setScanStatus('🏷️ 正在识别科目与知识点…');
  const kpResult = await analyzeKnowledgeFromImage(
    rawDataUrl,
    (progressMsg) => setScanStatus(progressMsg)
  );

  $('scanLaser').classList.remove('active');
  $('scanFrame').classList.remove('active');

  const subject = kpResult.subject === '语文' ? '语文' : '数学';
  const knowledge = kpResult.knowledge || `${subject}综合错题`;

  $('qSubjectInput').value = subject;
  $('qTitleInput').value = knowledge;
  $('qNoteInput').value = '';
  renderKnowledgeChips(subject, knowledge);

  // 拍照后立即把高清截图 + 知识点自动保存到本地 IndexedDB
  const newQ = {
    id: uid('q'),
    title: knowledge,
    subject,
    ocrText: '',
    answer: '',
    note: '',
    imageData: enhanced,
    createdAt: new Date().toISOString(),
    stage: 1,
    nextReviewAt: addDaysStr(formatDate(), 1),
    reviewHistory: [{ date: new Date().toISOString(), result: 'new' }],
    mastered: false,
    isSample: false
  };

  await putItem('questions', newQ);
  state.activeDraftId = newQ.id;
  state.questions.unshift(newQ);
  renderAll();

  $('draftStatus').textContent = '已自动保存 ✓';
  const confText = kpResult.confidence === 'high' ? '精准匹配' : kpResult.confidence === 'medium' ? '智能猜测' : '待确认';
  setScanStatus(
    kpResult.mode === 'ocr'
      ? `🎉 截图已保存！${confText}：【${subject}】${knowledge}（也可点下方标签一键切换）`
      : `🎉 高清截图已自动保存！可在下方点选知识点标签`
  );
  showToast(`📸 已保存：【${subject}】${knowledge}`);
}

let draftSaveTimer = null;
async function autoSaveActiveDraft() {
  if (!state.activeDraftId) return;
  const target = state.questions.find((q) => q.id === state.activeDraftId);
  if (!target) return;

  target.title = $('qTitleInput').value.trim() || `${$('qSubjectInput').value}错题`;
  target.subject = $('qSubjectInput').value;
  target.note = $('qNoteInput').value;
  if (state.currentScanData) target.imageData = state.currentScanData;

  $('draftStatus').textContent = '保存中…';
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(async () => {
    await putItem('questions', target);
    $('draftStatus').textContent = '已自动保存 ✓';
    renderAll();
  }, 260);
}

/* ===== 6. 详情弹窗 & 艾宾浩斯闯关复习 ===== */
function openDetailModal(qid) {
  const q = state.questions.find((x) => x.id === qid);
  if (!q) return;
  const sm = SUBJECT_META[q.subject] || SUBJECT_META['数学'];
  const stageInfo = getStageInfo(q.stage);
  const retention = estimateRetention(q);

  $('detailModalTitle').textContent = `${sm.emoji} ${q.subject}错题`;
  $('detailModalBody').innerHTML = `
    ${q.imageData ? `<img src="${q.imageData}" alt="错题照片" class="modal-img" />` : ''}
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
      <span class="tag ${sm.cls}">${sm.emoji} ${escapeHtml(q.subject)}</span>
      <span class="tag tag-stage">${stageInfo.label}</span>
      <span class="tag" style="background:var(--sun-light);">记忆保持约 ${retention}%</span>
      <span class="tag" style="background:var(--sky-light);">下次复习：${q.mastered ? '已牢记' : escapeHtml(q.nextReviewAt)}</span>
    </div>
    <h4 style="font-size:16px;font-weight:900;margin-bottom:6px;">${escapeHtml(q.title)}</h4>
    ${q.ocrText ? `<div class="card" style="padding:10px;margin-bottom:8px;box-shadow:none;"><strong style="font-size:12px;color:var(--ink-soft);">题目内容</strong><p style="font-size:13.5px;white-space:pre-wrap;margin-top:3px;">${escapeHtml(q.ocrText)}</p></div>` : ''}
    ${q.answer ? `<div class="review-answer-box"><strong style="font-size:12px;color:var(--mint-dark);">正确答案 / 解析</strong><p style="font-size:13.5px;white-space:pre-wrap;margin-top:3px;">${escapeHtml(q.answer)}</p></div>` : ''}
    ${q.note ? `<div class="smart-tip" style="margin-bottom:12px;"><span>💡</span><span>${escapeHtml(q.note)}</span></div>` : ''}
    <div class="action-row" style="margin-bottom:8px;">
      <button class="btn btn-mint" id="btnDetailReview">🧠 立即复习此题</button>
      <button class="btn btn-coral" id="btnDetailDelete">🗑️ 删除错题</button>
    </div>
  `;

  $('btnDetailReview').onclick = () => {
    closeModal('detailModal');
    startReviewSession([q]);
  };
  $('btnDetailDelete').onclick = async () => {
    await deleteItem('questions', q.id);
    state.questions = state.questions.filter((x) => x.id !== q.id);
    closeModal('detailModal');
    renderAll();
    showToast('已删除该错题');
  };

  openModal('detailModal');
}

function startReviewSession(customList = null) {
  const todayStr = formatDate();
  const list = customList || state.questions.filter((q) => isDueToday(q, todayStr));
  if (!list.length) {
    showToast('🎉 今天没有待复习的错题啦！');
    return;
  }
  state.reviewQueue = [...list];
  state.reviewIndex = 0;
  renderReviewCard();
  openModal('reviewModal');
}

function renderReviewCard() {
  const q = state.reviewQueue[state.reviewIndex];
  if (!q) {
    closeModal('reviewModal');
    burstConfetti();
    showToast('🏆 太棒啦！王智立完成了本轮复习！');
    return;
  }

  const sm = SUBJECT_META[q.subject] || SUBJECT_META['数学'];
  const stageInfo = getStageInfo(q.stage);
  $('reviewModalTitle').textContent = `🧠 复习 ${state.reviewIndex + 1} / ${state.reviewQueue.length}`;

  $('reviewModalBody').innerHTML = `
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
      <span class="tag ${sm.cls}">${sm.emoji} ${escapeHtml(q.subject)}</span>
      <span class="tag tag-stage">${stageInfo.label}</span>
    </div>
    <h4 style="font-size:15.5px;font-weight:700;margin-bottom:8px;">知识点：${escapeHtml(q.title)}</h4>
    ${q.imageData
      ? `<img src="${q.imageData}" alt="错题截图" class="modal-img" style="max-height:52vh;width:100%;object-fit:contain;background:#fff;border:1px solid var(--line);" />`
      : `<div class="empty-state" style="padding:18px;"><p>这道错题还没有截图</p></div>`}
    <p style="font-size:12px;color:var(--ink-soft);text-align:center;margin:-6px 0 10px;">看着上面的原题截图先做一遍再确认哦～</p>

    <div id="answerRevealWrap">
      <button class="btn btn-sun btn-block" id="btnRevealAnswer">👀 我做完啦，来打分记忆情况</button>
    </div>

    <div id="answerContent" style="display:none;">
      ${(q.answer || q.note) ? `
      <div class="review-answer-box">
        ${q.answer ? `<strong style="font-size:12px;color:var(--mint-dark);">答案 / 解析</strong><p style="font-size:13.5px;font-weight:600;margin-top:4px;white-space:pre-wrap;">${escapeHtml(q.answer)}</p>` : ''}
        ${q.note ? `<p style="font-size:12.5px;color:var(--ink-soft);margin-top:${q.answer ? '6px' : '0'};">易错提示：${escapeHtml(q.note)}</p>` : ''}
      </div>` : ''}
      <p style="text-align:center;font-size:12.5px;font-weight:700;color:var(--ink-soft);">王智立记住这个知识点了吗？</p>
      <div class="review-btn-grid">
        <button class="btn btn-coral btn-sm" data-rv="forgot">😵 忘了</button>
        <button class="btn btn-sun btn-sm" data-rv="fuzzy">🤔 模糊</button>
        <button class="btn btn-mint btn-sm" data-rv="remembered">😄 记住了</button>
      </div>
    </div>
  `;

  $('btnRevealAnswer').onclick = () => {
    $('answerRevealWrap').style.display = 'none';
    $('answerContent').style.display = 'block';
  };

  $('reviewModalBody').querySelectorAll('[data-rv]').forEach((btn) => {
    btn.onclick = async () => {
      const updated = applyReviewResult(q, btn.dataset.rv);
      await putItem('questions', updated);
      const idx = state.questions.findIndex((x) => x.id === updated.id);
      if (idx >= 0) state.questions[idx] = updated;

      // 更新连续打卡
      const todayStr = formatDate();
      if (state.settings.lastReviewDate !== todayStr) {
        state.settings.streakDays = (state.settings.streakDays || 0) + 1;
        state.settings.lastReviewDate = todayStr;
        await setMeta('settings', state.settings);
      }

      if (btn.dataset.rv === 'remembered') {
        showToast(`✨ 太棒了！下次复习：${updated.mastered ? '已牢记 🎉' : updated.nextReviewAt}`);
      } else {
        showToast('没关系，明天艾宾浩斯再提醒你复习一遍～');
      }

      state.reviewIndex += 1;
      renderAll();
      renderReviewCard();
    };
  });
}

function openModal(id) {
  $(id).classList.add('open');
}

function closeModal(id) {
  $(id).classList.remove('open');
}

/* ===== 7. 页面切换与事件绑定 ===== */
function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-view').forEach((v) => v.classList.remove('active'));
  $(`view-${tabName}`).classList.add('active');

  document.querySelectorAll('.nav-item').forEach((n) => {
    n.classList.toggle('active', n.dataset.tab === tabName);
  });

  if (tabName !== 'scan' && state.cameraOpen) {
    stopCamera();
    state.cameraOpen = false;
    $('btnToggleCamera').textContent = '🎥 打开摄像头';
    $('btnShutter').style.display = 'none';
    $('cameraVideo').style.display = 'none';
    $('scanFrame').classList.remove('active');
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function bindEvents() {
  // 底部导航与快捷跳转
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll('[data-jump]').forEach((el) => {
    el.addEventListener('click', () => switchTab(el.dataset.jump));
  });

  // 关闭弹窗
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) bd.classList.remove('open');
    });
  });

  // 3D 小猫头鹰互动动画
  const mascot = $('mascot3D');
  const cheers = [
    '王智立真棒！继续加油呀 ✨',
    '数学语文每天复习 10 分钟，记得更牢！',
    '拍张错题我来帮你记住它～',
    '耶！小猫头鹰陪你一起学 📚',
    '记得按艾宾浩斯时间点打卡哦 💡'
  ];
  let cheerIdx = 0;
  if (mascot) {
    mascot.addEventListener('click', () => {
      mascot.classList.remove('jump');
      void mascot.offsetWidth;
      mascot.classList.add('jump');
      $('mascotTip').textContent = cheers[cheerIdx % cheers.length];
      cheerIdx += 1;
    });
  }

  // 开始复习
  $('btnStartReviewHome').addEventListener('click', () => startReviewSession());
  $('btnStartReviewCurve').addEventListener('click', () => startReviewSession());

  // 错题本搜索与筛选
  $('bookSearch').addEventListener('input', (e) => {
    state.bookSearch = e.target.value;
    renderBook();
  });
  $('subjectChips').querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      $('subjectChips').querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.bookFilter = chip.dataset.filter;
      renderBook();
    });
  });

  // 摄像头拍照（Android APK 内优先使用原生相机，避免 WebView permission denied）
  $('btnToggleCamera').addEventListener('click', async () => {
    if (hasNativeCamera()) {
      try {
        const dataUrl = await takeNativePhoto();
        if (dataUrl) await processScannedImage(dataUrl, 'enhance');
      } catch (err) {
        const msg = String(err?.message || err || '');
        if (!msg.toLowerCase().includes('cancel')) {
          showToast(msg || '无法打开相机，请检查相机权限');
        }
      }
      return;
    }
    if (state.cameraOpen) {
      stopCamera();
      state.cameraOpen = false;
      $('cameraVideo').style.display = 'none';
      $('btnShutter').style.display = 'none';
      $('scanFrame').classList.remove('active');
      $('btnToggleCamera').textContent = '🎥 打开摄像头';
      if (!state.currentScanData) $('scanPlaceholder').style.display = 'block';
      return;
    }
    try {
      await startCamera($('cameraVideo'));
      state.cameraOpen = true;
      $('scanPlaceholder').style.display = 'none';
      $('scanPreviewImg').style.display = 'none';
      $('cameraVideo').style.display = 'block';
      $('btnShutter').style.display = 'inline-flex';
      $('scanFrame').classList.add('active');
      $('btnToggleCamera').textContent = '⏹ 关闭摄像头';
      setScanStatus('对准错题后，点击绿色“咔嚓”按钮！');
    } catch (err) {
      showToast(err.message || '无法打开摄像头，请改用拍摄/选照片');
      setScanStatus(err.message || '无法打开摄像头，请改用「拍摄/选照片」');
    }
  });

  $('btnShutter').addEventListener('click', async () => {
    const shot = captureFromVideo($('cameraVideo'));
    stopCamera();
    state.cameraOpen = false;
    $('btnToggleCamera').textContent = '🎥 打开摄像头';
    await processScannedImage(shot, 'enhance');
  });

  $('btnPickPhoto').addEventListener('click', async () => {
    if (hasNativeCamera()) {
      try {
        const dataUrl = await takeNativePhoto();
        if (dataUrl) await processScannedImage(dataUrl, 'enhance');
      } catch (err) {
        const msg = String(err?.message || err || '');
        if (!msg.toLowerCase().includes('cancel')) {
          showToast(msg || '无法读取照片，请检查权限');
        }
      }
      return;
    }
    $('photoInput').click();
  });
  $('photoInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await readImageFile(file);
    await processScannedImage(dataUrl, 'enhance');
    e.target.value = '';
  });

  // 扫描滤镜与旋转
  $('btnFilterEnhance').addEventListener('click', async () => {
    if (!state.rawScanData) return;
    state.currentScanData = await enhanceScanImage(state.rawScanData, 'enhance');
    $('scanPreviewImg').src = state.currentScanData;
    await autoSaveActiveDraft();
    showToast('已应用：扫描增强 ✨');
  });
  $('btnFilterBW').addEventListener('click', async () => {
    if (!state.rawScanData) return;
    state.currentScanData = await enhanceScanImage(state.rawScanData, 'bw');
    $('scanPreviewImg').src = state.currentScanData;
    await autoSaveActiveDraft();
    showToast('已应用：黑白试卷模式 📄');
  });
  $('btnFilterOrig').addEventListener('click', async () => {
    if (!state.rawScanData) return;
    state.currentScanData = await enhanceScanImage(state.rawScanData, 'original');
    $('scanPreviewImg').src = state.currentScanData;
    await autoSaveActiveDraft();
    showToast('已恢复原图 🎨');
  });
  $('btnRotate90').addEventListener('click', async () => {
    if (!state.rawScanData) return;
    state.rawScanData = await rotateImage90(state.rawScanData);
    state.currentScanData = await enhanceScanImage(state.rawScanData, 'enhance');
    $('scanPreviewImg').src = state.currentScanData;
    await autoSaveActiveDraft();
    showToast('已旋转 90° 🔄');
  });
  $('btnRescanOCR').addEventListener('click', async () => {
    if (!state.rawScanData && !state.currentScanData) return;
    $('scanLaser').classList.add('active');
    setScanStatus('🏷️ 正在重新分析知识点…');
    const res = await analyzeKnowledgeFromImage(
      state.rawScanData || state.currentScanData,
      (m) => setScanStatus(m)
    );
    $('scanLaser').classList.remove('active');
    const subject = res.subject === '语文' ? '语文' : '数学';
    $('qSubjectInput').value = subject;
    $('qTitleInput').value = res.knowledge;
    renderKnowledgeChips(subject, res.knowledge);
    await autoSaveActiveDraft();
    setScanStatus(`✨ 已识别为：【${subject}】${res.knowledge}`);
  });

  // 初始知识点快捷标签 & 切换科目时同步更新
  renderKnowledgeChips($('qSubjectInput').value);
  $('qSubjectInput').addEventListener('change', () => {
    renderKnowledgeChips($('qSubjectInput').value, $('qTitleInput').value);
  });

  // 表单实时自动保存
  ['qTitleInput', 'qSubjectInput', 'qNoteInput'].forEach((id) => {
    $(id).addEventListener('input', autoSaveActiveDraft);
    $(id).addEventListener('change', autoSaveActiveDraft);
  });

  // 手动保存确认
  $('btnManualSaveNew').addEventListener('click', async () => {
    if (state.activeDraftId) {
      await autoSaveActiveDraft();
      state.activeDraftId = null;
      state.rawScanData = null;
      state.currentScanData = null;
      $('scanPreviewImg').style.display = 'none';
      $('scanTools').style.display = 'none';
      $('scanPlaceholder').style.display = 'block';
      $('qTitleInput').value = '';
      $('qNoteInput').value = '';
      renderKnowledgeChips($('qSubjectInput').value);
      $('draftStatus').textContent = '已保存并准备下一题';
      setScanStatus('', false);
      burstConfetti();
      showToast('🎉 已保存！艾宾浩斯将在明天提醒你复习');
      return;
    }
    const title = $('qTitleInput').value.trim();
    if (!title && !state.currentScanData) {
      showToast('请先拍一张错题照片哦～');
      return;
    }
    const newQ = {
      id: uid('q'),
      title: title || `${$('qSubjectInput').value}错题`,
      subject: $('qSubjectInput').value,
      ocrText: '',
      answer: '',
      note: $('qNoteInput').value.trim(),
      imageData: state.currentScanData || '',
      createdAt: new Date().toISOString(),
      stage: 1,
      nextReviewAt: addDaysStr(formatDate(), 1),
      reviewHistory: [{ date: new Date().toISOString(), result: 'new' }],
      mastered: false,
      isSample: false
    };
    await putItem('questions', newQ);
    state.questions.unshift(newQ);
    $('qTitleInput').value = '';
    $('qNoteInput').value = '';
    renderAll();
    burstConfetti();
    showToast('🎉 已保存！艾宾浩斯将在明天提醒你复习');
  });

  // 日历切换
  $('calPrevMonth').addEventListener('click', () => {
    state.calMonth -= 1;
    if (state.calMonth < 0) { state.calMonth = 11; state.calYear -= 1; }
    renderCalendar();
  });
  $('calNextMonth').addEventListener('click', () => {
    state.calMonth += 1;
    if (state.calMonth > 11) { state.calMonth = 0; state.calYear += 1; }
    renderCalendar();
  });

  // 读取导入 .ics 日历
  $('btnImportICS').addEventListener('click', () => $('icsInput').click());
  $('icsInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseICS(text, file.name.replace(/\.ics$/i, ''));
    if (!parsed.length) {
      showToast('没有在日历文件中找到日程事件');
      return;
    }
    for (const ev of parsed) {
      await putItem('events', ev);
      state.events.push(ev);
    }
    renderAll();
    showToast(`📥 成功读取 ${parsed.length} 条日历日程！`);
    e.target.value = '';
  });

  // 导出艾宾浩斯复习计划到手机/电脑日历
  $('btnExportICS').addEventListener('click', () => {
    const ics = exportReviewsToICS(state.questions, state.settings.studentName, state.settings.reminderTime || '19:30');
    downloadTextFile('王智立艾宾浩斯复习计划.ics', ics);
    showToast('📤 已导出 .ics 日历文件，双击即可导入手机/电脑日历！');
  });

  // 添加日程
  $('btnAddEvent').addEventListener('click', () => {
    $('evDateInput').value = state.selectedDate;
    openModal('eventModal');
  });
  $('btnConfirmAddEvent').addEventListener('click', async () => {
    const title = $('evTitleInput').value.trim();
    if (!title) {
      showToast('请填写日程名称');
      return;
    }
    const ev = {
      id: uid('ev'),
      title,
      date: $('evDateInput').value || state.selectedDate,
      startTime: $('evStartInput').value,
      endTime: $('evEndInput').value,
      source: '手动添加',
      description: $('evDescInput').value.trim()
    };
    await putItem('events', ev);
    state.events.push(ev);
    state.selectedDate = ev.date;
    $('evTitleInput').value = '';
    $('evDescInput').value = '';
    closeModal('eventModal');
    renderAll();
    showToast('✅ 日程已添加，智能排期已更新！');
  });

  // 提醒通知设置
  const handleNotify = async () => {
    const perm = await requestNotificationPermission();
    const dueCount = state.questions.filter((q) => isDueToday(q)).length;
    if (perm === 'granted') {
      sendLocalNotification(
        '🦉 王智立错题APP提醒',
        dueCount > 0 ? `今天有 ${dueCount} 道错题到了艾宾浩斯复习时间啦！` : '今天错题已全部掌握，继续保持哦！'
      );
      showToast('🔔 提醒通知已开启！');
    } else if (perm === 'unsupported') {
      showToast('当前环境不支持弹窗通知，可使用“导出提醒到日历”');
    } else {
      showToast('请在浏览器设置中允许通知权限');
    }
  };
  $('btnNotifyBell').addEventListener('click', handleNotify);
  $('btnSaveReminder').addEventListener('click', async () => {
    state.settings.reminderTime = $('reminderTimeInput').value || '19:30';
    await setMeta('settings', state.settings);
    renderAll();
    await handleNotify();
  });
}

/* ===== 启动应用 ===== */
async function init() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  await loadData();
  bindEvents();
  renderAll();
}

init();
