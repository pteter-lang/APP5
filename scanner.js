/* ===== 拍照扫描、图像增强与「数学/语文知识点」高精度匹配引擎 ===== */

let activeStream = null;

export async function startCamera(videoEl) {
  stopCamera();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('当前环境不支持直接预览摄像头，请点击「拍摄/选照片」直接调用手机相机！');
  }
  const constraints = {
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 1600 },
      height: { ideal: 1200 }
    },
    audio: false
  };
  try {
    activeStream = await navigator.mediaDevices.getUserMedia(constraints);
    videoEl.srcObject = activeStream;
    await videoEl.play();
    return activeStream;
  } catch (err) {
    const msg = String(err?.message || err?.name || '');
    if (msg.toLowerCase().includes('permission') || err?.name === 'NotAllowedError') {
      throw new Error('没有相机权限！请在手机设置 → 应用 → 王智立错题APP → 权限中开启「相机」，或直接点击「拍摄/选照片」。');
    }
    throw new Error('打开摄像头失败，请点击「拍摄/选照片」直接拍照！');
  }
}

/* 原生 Capacitor 拍照（支持直接框选裁剪单道错题） */
export function hasNativeCamera() {
  return Boolean(window.Capacitor?.isNativePlatform?.() && window.Capacitor?.Plugins?.Camera);
}

export async function takeNativePhoto() {
  const Camera = window.Capacitor.Plugins.Camera;
  try {
    const perms = await Camera.requestPermissions({ permissions: ['camera', 'photos'] });
    if (perms?.camera === 'denied') {
      throw new Error('相机权限被拒绝，请在手机设置中开启「相机」权限后再试～');
    }
  } catch {
    // 部分机型直接调用 getPhoto 时弹窗申请权限
  }
  const photo = await Camera.getPhoto({
    quality: 92,
    allowEditing: true,
    resultType: 'dataUrl',
    source: 'PROMPT',
    promptLabelHeader: '添加错题照片（拍完可裁剪单题）',
    promptLabelPhoto: '从相册选择',
    promptLabelPicture: '直接拍照',
    promptLabelCancel: '取消'
  });
  return photo?.dataUrl || null;
}

export function stopCamera() {
  if (activeStream) {
    activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
  }
}

export function captureFromVideo(videoEl) {
  const canvas = document.createElement('canvas');
  canvas.width = videoEl.videoWidth || 1280;
  canvas.height = videoEl.videoHeight || 960;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.92);
}

export function readImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/* 试卷/错题高清展示图增强（保留红笔批改痕迹与公式细节） */
export function enhanceScanImage(dataUrl, mode = 'enhance') {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxW = 1400;
      const scale = img.width > maxW ? maxW / img.width : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      if (mode === 'bw') {
        adaptiveThreshold(ctx, canvas.width, canvas.height);
      } else if (mode === 'enhance') {
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          d[i] = Math.min(255, Math.max(0, (d[i] - 128) * 1.24 + 142));
          d[i + 1] = Math.min(255, Math.max(0, (d[i + 1] - 128) * 1.24 + 142));
          d[i + 2] = Math.min(255, Math.max(0, (d[i + 2] - 128) * 1.24 + 142));
        }
        ctx.putImageData(imgData, 0, 0);
      }

      resolve(canvas.toDataURL('image/jpeg', 0.9));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/* 积分图自适应阈值二值化（去阴影、强化文字用于知识点识别） */
function adaptiveThreshold(ctx, width, height) {
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    gray[p] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  }
  const integral = new Uint32Array((width + 1) * (height + 1));
  const stride = width + 1;
  for (let y = 1; y <= height; y++) {
    let rowSum = 0;
    const rowOff = (y - 1) * width;
    for (let x = 1; x <= width; x++) {
      rowSum += gray[rowOff + x - 1];
      integral[y * stride + x] = integral[(y - 1) * stride + x] + rowSum;
    }
  }
  const radius = Math.max(10, Math.round(Math.min(width, height) / 28));
  const t = 0.87;
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const count = (x1 - x0) * (y1 - y0);
      const sum =
        integral[y1 * stride + x1] -
        integral[y0 * stride + x1] -
        integral[y1 * stride + x0] +
        integral[y0 * stride + x0];
      const v = gray[y * width + x] < (sum / count) * t ? 18 : 255;
      const idx = (y * width + x) * 4;
      d[idx] = d[idx + 1] = d[idx + 2] = v;
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

function prepareImageForOCR(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const targetW = Math.min(1800, Math.max(1000, img.width));
      const scale = targetW / img.width;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      adaptiveThreshold(ctx, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function rotateImage90(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.height;
      canvas.height = img.width;
      const ctx = canvas.getContext('2d');
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      resolve(canvas.toDataURL('image/jpeg', 0.92));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/* ===== 小学1-6年级 数学 & 语文全知识点词库（高精度加权匹配） ===== */
export const KNOWLEDGE_POINTS = {
  数学: [
    // 数与代数 · 基础计算
    { name: '20以内加减法', keys: ['凑十', '破十', '进位加', '退位减', '十几减'] },
    { name: '表内乘除法', keys: ['口诀', '乘法口诀', '九九', '平均分', '除法'] },
    { name: '多位数加减与竖式', keys: ['竖式', '退位', '进位', '验算', '差是', '和是', '估算'] },
    { name: '多位数乘除法', keys: ['因数', '被除数', '除数', '余数', '商是', '试商', '两位数乘', '三位数乘'] },
    { name: '混合运算与运算律', keys: ['脱式', '递等式', '简便计算', '交换律', '结合律', '分配律', '小括号', '中括号', '先乘除'] },
    { name: '大数的认识与近似数', keys: ['亿', '万位', '数级', '计数单位', '四舍五入', '省略万', '改写成', '近似数', '读作', '写作'] },
    // 小数、分数、百分数
    { name: '小数的意义与性质', keys: ['小数点', '十分位', '百分位', '千分位', '小数大小', '循环小数'] },
    { name: '小数加减乘除', keys: ['小数加', '小数减', '小数乘', '小数除', '保留两位', '保留一位', '小数'] },
    { name: '分数的意义与性质', keys: ['真分数', '假分数', '带分数', '分数单位', '最简分数', '分数基本性质', '几分之几'] },
    { name: '分数加减与通分', keys: ['通分', '约分', '公倍数', '公分母', '异分母', '同分母', '分子', '分母', '分数'] },
    { name: '分数乘除法', keys: ['倒数', '分率', '单位1', '单位“1”', '对应分率', '分数乘', '分数除'] },
    { name: '百分数与折扣税率', keys: ['百分数', '%', '百分比', '打折', '折扣', '成数', '税率', '利率', '利息', '本金', '出勤率', '合格率', '增长率'] },
    // 因数倍数、比和比例、方程
    { name: '因数与倍数', keys: ['因数', '倍数', '质数', '素数', '合数', '奇数', '偶数', '整除', '最大公因数', '最小公倍数', '互质'] },
    { name: '简易方程', keys: ['方程', '解方程', '未知数', '等式', '设', 'x=', 'X=', '方程组'] },
    { name: '比和比例', keys: ['化简比', '比值', '前项', '后项', '正比例', '反比例', '比例尺', '按比例分配', '图上距离', '实际距离', '外项', '内项'] },
    { name: '负数的认识', keys: ['负数', '正数', '零下', '℃', '海拔', '低于'] },
    // 图形与几何
    { name: '角的度量与分类', keys: ['直角', '锐角', '钝角', '平角', '周角', '量角器', '度数', '∠', '角的'] },
    { name: '平行与垂直', keys: ['平行', '垂直', '垂线', '垂足', '距离', '高', '底'] },
    { name: '三角形与多边形', keys: ['三角形', '等腰', '等边', '内角和', '平行四边形', '梯形', '多边形', '四边形', '底和高'] },
    { name: '周长与面积计算', keys: ['周长', '面积', '长方形', '正方形', '阴影部分', '组合图形', '平方米', '平方厘米', '公顷', '平方千米'] },
    { name: '圆的周长与面积', keys: ['圆', '半径', '直径', '圆心', '圆周率', 'π', '3.14', '扇形', '圆环', '弧长'] },
    { name: '长方体与正方体', keys: ['长方体', '正方体', '棱长', '表面积', '体积', '容积', '升', '毫升', '立方', '展开图'] },
    { name: '圆柱与圆锥', keys: ['圆柱', '圆锥', '侧面积', '底面积', '高', 'π', '3.14', '体积'] },
    { name: '图形运动与位置', keys: ['平移', '旋转', '轴对称', '对称轴', '数对', '方向', '东偏', '北偏', '东南', '西北', '放大', '缩小'] },
    // 量与计量、统计概率
    { name: '时间与单位换算', keys: ['小时', '分钟', '秒', '时刻', '经过', '24时', '闰年', '平年', '吨', '千克', '克', '千米', '分米', '毫米', '换算'] },
    { name: '人民币与购物问题', keys: ['元', '角', '分', '单价', '总价', '数量', '找零', '便宜', '贵', '一共花'] },
    { name: '统计图与平均数', keys: ['平均数', '统计表', '条形图', '折线图', '扇形统计图', '众数', '中位数', '总分'] },
    { name: '可能性与概率', keys: ['可能', '一定', '不可能', '摸球', '公平', '概率'] },
    // 经典应用题与数学广角
    { name: '行程问题', keys: ['速度', '相遇', '追及', '路程', '每小时', 'km', '千米', '相距', '往返', '顺水', '逆水', '过桥'] },
    { name: '工程与效率问题', keys: ['效率', '合作', '工程', '几天完成', '甲队', '乙队', '修路', '蓄水'] },
    { name: '和差倍与盈亏问题', keys: ['和差', '和倍', '差倍', '盈亏', '年龄', '几倍', '多出', '不够', '原来有'] },
    { name: '植树与鸡兔同笼', keys: ['植树', '间隔', '两头', '锯木头', '敲钟', '鸡兔同笼', '头有', '脚有', '腿有', '假设法'] },
    { name: '找规律与鸽巢问题', keys: ['找规律', '规律', '第n个', '数图形', '排列', '组合', '握手', '搭配', '鸽巢', '抽屉原理', '至少有'] }
  ],
  语文: [
    // 拼音与汉字
    { name: '声母韵母与拼读', keys: ['声母', '韵母', '整体认读', '音序', '音节', '声调', '轻声', '儿化'] },
    { name: '看拼音写词语', keys: ['看拼音', '写词语', '读拼音', '拼音', '拼写', '注音', '读音'] },
    { name: '多音字辨析', keys: ['多音字', '读音相同', '读音不同', '选择正确读音', '加点字读音'] },
    { name: '形近字与同音字', keys: ['形近字', '同音字', '辨字', '组词', '错别字', '改正错字', '区别'] },
    { name: '汉字结构与查字典', keys: ['偏旁', '部首', '音序查字', '部首查字', '笔画', '笔顺', '间架结构', '左右结构', '半包围', '共几画'] },
    // 词语积累与运用
    { name: '近义词与反义词', keys: ['近义词', '反义词', '意思相近', '意思相反'] },
    { name: '成语与四字词语', keys: ['成语', '四字词语', '补全词语', '把词语补充完整', '词语解释', 'AABB', 'ABAC', 'ABCC', 'AABC'] },
    { name: '量词与词语搭配', keys: ['量词', '填入恰当', '词语搭配', '一（', '修饰'] },
    { name: '选词填空与词义', keys: ['选词填空', '解释加点字', '理解词语', '加点字的意思', '恰当的词语', '感彩', '褒义', '贬义'] },
    { name: '关联词运用', keys: ['关联词', '因为', '所以', '虽然', '但是', '如果', '就', '只有', '才', '无论', '都', '既', '又', '不仅', '而且'] },
    // 句子专项
    { name: '修改病句', keys: ['病句', '修改病句', '修改符号', '语病', '搭配不当', '成分残缺', '重复啰嗦', '前后矛盾', '语序颠倒'] },
    { name: '句式转换', keys: ['把字句', '被字句', '转述句', '直述句', '反问句', '陈述句', '双重否定', '缩句', '扩句', '改写句子'] },
    { name: '造句与仿写', keys: ['造句', '仿写', '照样子', '写句子', '用加点词'] },
    { name: '修辞手法', keys: ['比喻', '拟人', '排比', '夸张', '反问', '设问', '对偶', '修辞', '把什么比作', '生动形象'] },
    { name: '标点符号', keys: ['标点', '引号', '冒号', '省略号', '破折号', '顿号', '分号', '逗号', '句号', '感叹号', '问号', '书名号'] },
    { name: '句子排序与衔接', keys: ['排序', '排列顺序', '重新排列', '衔接', '句子顺序'] },
    // 古诗文与日积月累
    { name: '古诗默写与赏析', keys: ['古诗', '默写', '诗句', '诗人', '朝代', '这首诗', '表达了', '唐', '宋', '李白', '杜甫', '苏轼'] },
    { name: '文言文阅读', keys: ['文言文', '古文', '译成', '翻译', '古今异义', '通假', '之', '乎', '者', '也', '曰'] },
    { name: '日积月累与名言谚语', keys: ['日积月累', '名言', '谚语', '歇后语', '格言', '俗语', '对联', '警句'] },
    // 课文、阅读与写作
    { name: '课文内容与背诵', keys: ['课文', '背诵', '按原文', '主人公', '告诉我们', '道理', '填空', '作者是', '选自'] },
    { name: '说明方法与描写方法', keys: ['举例子', '列数字', '作比较', '打比方', '分类别', '外貌', '语言', '动作', '心理', '神态', '环境描写'] },
    { name: '现代文阅读理解', keys: ['阅读', '短文', '段落', '中心思想', '主旨', '自然段', '划出', '概括', '为什么', '体会', '作用', '过渡段'] },
    { name: '口语交际与综合实践', keys: ['口语交际', '劝说', '辩论', '倡议书', '通知', '留言条', '请假条', '演讲', '综合性学习'] },
    { name: '作文与看图写话', keys: ['作文', '习作', '写话', '看图写话', '题目自拟', '不少于', '字左右', '开头', '结尾', '日记', '读后感'] }
  ]
};

/* 加权匹配科目与最可能的知识点（返回 top3 候选，支持一键切换） */
export function classifyKnowledge(text = '') {
  const clean = String(text || '').replace(/\s+/g, '');
  if (!clean) {
    return {
      subject: '数学',
      knowledge: '综合计算题',
      confidence: 'low',
      candidates: KNOWLEDGE_POINTS['数学'].slice(0, 4).map((x) => x.name)
    };
  }

  let best = { subject: '数学', name: '', score: 0 };
  const scores = { 数学: [], 语文: [] };

  for (const subject of ['数学', '语文']) {
    for (const kp of KNOWLEDGE_POINTS[subject]) {
      let score = 0;
      for (const kw of kp.keys) {
        if (clean.includes(kw)) {
          score += kw.length >= 3 ? 4 : kw.length === 2 ? 2.5 : 1.2;
        }
      }
      // 数学符号加分
      if (subject === '数学') {
        const mathSymCount = (clean.match(/[0-9]+[\+\-\×\÷\*\/=＝]|[÷×∠△○□]/g) || []).length;
        if (mathSymCount > 0 && /运算|方程|分数|小数|面积/.test(kp.name)) {
          score += Math.min(3, mathSymCount * 0.8);
        }
      }
      scores[subject].push({ subject, name: kp.name, score });
      if (score > best.score) best = { subject, name: kp.name, score };
    }
  }

  const mathTotal = scores['数学'].reduce((s, x) => s + x.score, 0);
  const cnTotal = scores['语文'].reduce((s, x) => s + x.score, 0);
  const mathCharBoost = (clean.match(/[0-9=＋－×÷]/g) || []).length >= 5 ? 3 : 0;

  let subject = best.score > 0 ? best.subject : (mathTotal + mathCharBoost >= cnTotal ? '数学' : '语文');
  const sorted = scores[subject].sort((a, b) => b.score - a.score);
  const top = sorted[0];

  const fallbackName = subject === '数学' ? '数学综合错题' : '语文综合错题';
  return {
    subject,
    knowledge: top && top.score > 0 ? top.name : fallbackName,
    confidence: top && top.score >= 4 ? 'high' : top && top.score >= 1.5 ? 'medium' : 'low',
    candidates: sorted.slice(0, 5).map((x) => x.name)
  };
}

export function detectSubject(text = '') {
  return classifyKnowledge(text).subject;
}

/* 后台快速识别文字 → 只用来精准判定「科目 + 知识点」，无需完美逐字展示 */
export async function analyzeKnowledgeFromImage(dataUrl, onProgress) {
  if (window.Tesseract && typeof window.Tesseract.recognize === 'function') {
    try {
      if (onProgress) onProgress('✨ 正在增强画面并分析知识点…');
      const bwForOcr = await prepareImageForOCR(dataUrl);
      const res = await window.Tesseract.recognize(bwForOcr, 'chi_sim', {
        tessedit_pageseg_mode: '6',
        logger: (m) => {
          if (!onProgress) return;
          if (m.status === 'loading language traineddata') {
            onProgress(`首次加载中文分析包… ${Math.round((m.progress || 0) * 100)}%`);
          } else if (m.status === 'recognizing text') {
            onProgress(`正在精准判断知识点… ${Math.round((m.progress || 0) * 100)}%`);
          }
        }
      });
      const text = (res?.data?.text || '').trim();
      const result = classifyKnowledge(text);
      return { ...result, rawText: text, mode: text ? 'ocr' : 'empty' };
    } catch (err) {
      console.warn('Knowledge OCR fallback:', err);
      return { ...classifyKnowledge(''), rawText: '', mode: 'offline' };
    }
  }
  return { ...classifyKnowledge(''), rawText: '', mode: 'offline' };
}
