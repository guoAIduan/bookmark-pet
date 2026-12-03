// 网页关键词抓取 + 英译中（主进程专用，零运行时依赖）
// 设计：net.fetch 走系统代理；严格超时；SSRF 防护；抓不到就返回空，由调用方降级分类
const { net } = require('electron');
const { decodeEntities } = require('./bookmark-html');

// 英文 -> 中文关键词词典。抓取到的英文词先查表译成中文，再交给分类器归类。
const EN_ZH = {
  // 开发
  github: '代码托管', git: '代码', code: '代码', coding: '编程', developer: '开发', developers: '开发',
  development: '开发', programming: '编程', software: '软件', engineer: '工程师', engineering: '工程',
  api: '接口', sdk: '开发工具包', framework: '框架', library: '库', database: '数据库', server: '服务器',
  cloud: '云服务', docker: '容器', kubernetes: '容器编排', linux: '系统', javascript: '前端',
  typescript: '前端', python: '编程', react: '前端', vue: '前端', node: '后端', backend: '后端',
  frontend: '前端', algorithm: '算法', debug: '调试', deploy: '部署', open_source: '开源',
  // AI
  ai: '人工智能', artificial_intelligence: '人工智能', machine_learning: '机器学习', deep_learning: '深度学习',
  llm: '大模型', model: '模型', models: '模型', chatgpt: '人工智能', gpt: '大模型', claude: '人工智能',
  deepseek: '人工智能', prompt: '提示词', agent: '智能体', diffusion: '图像生成',
  generative: '生成式', neural: '神经网络', inference: '推理', training: '训练',
  // 设计
  design: '设计', designer: '设计师', graphic: '平面设计', ui: '界面设计', ux: '用户体验',
  figma: '设计工具', illustration: '插画', icon: '图标', font: '字体', typography: '排版',
  color: '配色', palette: '配色', photo: '摄影', photography: '摄影', template: '模板', mockup: '样机',
  // 办公效率
  productivity: '效率', notes: '笔记', note: '笔记', docs: '文档', document: '文档', documents: '文档',
  collaboration: '协作', workspace: '工作区', task: '任务', tasks: '任务', project: '项目',
  meeting: '会议', calendar: '日历', notion: '笔记', pdf: '文档', spreadsheet: '表格',
  // 学习
  learn: '学习', learning: '学习', education: '教育', course: '课程', courses: '课程', tutorial: '教程',
  knowledge: '知识', wiki: '百科', encyclopedia: '百科', book: '图书', books: '图书',
  research: '研究', paper: '论文', papers: '论文', science: '科学', quiz: '考试',
  // 影音
  video: '视频', videos: '视频', movie: '电影', movies: '电影', music: '音乐', audio: '音频',
  podcast: '播客', streaming: '流媒体', animation: '动画', tv: '电视剧', live: '直播',
  // 游戏
  game: '游戏', games: '游戏', gaming: '游戏', steam: '游戏平台', esports: '电竞',
  walkthrough: '游戏攻略', mod: '游戏模组',
  // 社交
  social: '社交', community: '社区', forum: '论坛', blog: '博客', twitter: '社交',
  weibo: '社交', chat: '聊天', messenger: '聊天', friends: '好友', profile: '个人主页',
  // 新闻
  news: '新闻', headline: '头条', headlines: '新闻', magazine: '杂志', article: '文章',
  breaking: '快讯', world: '国际', politics: '时政', business_news: '财经',
  // 购物
  shop: '购物', shopping: '购物', store: '商城', market: '市场', product: '商品',
  price: '价格', deals: '优惠', discount: '折扣', order: '订单', cart: '购物车',
  fashion: '服饰', mall: '商场', buy: '购买',
  // 金融
  finance: '金融', financial: '金融', stock: '股票', stocks: '股票', fund: '基金',
  invest: '投资', investing: '投资', market_data: '行情', trading: '交易', bank: '银行',
  crypto: '加密货币', bitcoin: '比特币', economy: '经济',
  // 出行
  travel: '旅行', trip: '旅行', hotel: '酒店', flight: '机票', flights: '机票',
  map: '地图', maps: '地图', navigation: '导航', train: '火车票', booking: '预订',
  tourism: '旅游', guide: '指南', directions: '路线'
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'www', 'http', 'https', 'com', 'net', 'org',
  'home', 'page', 'index', 'html', 'login', 'sign', 'app', 'you', 'your', 'are', 'was', 'will',
  'more', 'about', 'news_', 'read', 'click', 'here', 'get', 'use', 'new', 'best', 'top', 'free'
]);

function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '::1') return true;
  if (/^127\./.test(h) || /^0\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  const m = h.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return false;
}

function metaContent(html, nameAttr, name) {
  const re = new RegExp('<meta\\b[^>]*' + nameAttr + '\\s*=\\s*["\']' + name + '["\'][^>]*>', 'gi');
  let match;
  while ((match = re.exec(html)) !== null) {
    const tag = match[0];
    const content = tag.match(/content\s*=\s*["']([^"']*)["']/i);
    if (content && content[1].trim()) return decodeEntities(content[1]).trim();
  }
  return '';
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}

// 英文词 -> 中文关键词；未命中的英文原词保留（分类器本身支持英文）
function translateKeywords(words) {
  const translated = [];
  const passthrough = [];
  for (const word of words) {
    const normalized = word.toLowerCase().replace(/\s+/g, '_');
    if (EN_ZH[normalized]) {
      if (!translated.includes(EN_ZH[normalized])) translated.push(EN_ZH[normalized]);
    } else {
      // 复合词尝试逐词翻译
      const parts = normalized.split('_').filter(Boolean);
      let hit = false;
      for (const part of parts) {
        if (EN_ZH[part] && !translated.includes(EN_ZH[part])) { translated.push(EN_ZH[part]); hit = true; }
      }
      if (!hit && normalized.length > 2 && !passthrough.includes(normalized)) passthrough.push(normalized);
    }
  }
  return { translated, passthrough };
}

function extractKeywords(text) {
  const cn = String(text || '').match(/[\u4e00-\u9fa5]{2,12}/g) || [];
  const en = String(text || '').toLowerCase().match(/[a-z][a-z0-9_+#.-]{2,24}/g) || [];
  const cleanEn = en.filter(w => !STOP_WORDS.has(w) && !/^\d/.test(w)).slice(0, 60);
  return { cn: cn.slice(0, 30), en: cleanEn };
}

async function fetchPageKeywords(url, options) {
  const opts = options || {};
  const timeout = opts.timeout || 5000;
  let parsed;
  try { parsed = new URL(url); } catch (e) { return { ok: false, reason: 'invalid URL' }; }
  if (!/^https?:$/.test(parsed.protocol)) return { ok: false, reason: 'unsupported protocol' };
  if (isPrivateHost(parsed.hostname)) return { ok: false, reason: 'private address blocked' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await net.fetch(parsed.href, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
      }
    });
    if (!response.ok) return { ok: false, reason: 'HTTP ' + response.status };
    const type = String(response.headers.get('content-type') || '');
    if (type && !/text\/html|application\/xhtml/i.test(type)) return { ok: false, reason: 'not html' };

    const body = await response.text();
    if (body.length > 900000) return { ok: false, reason: 'page too large' };

    const titleMatch = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? stripTags(titleMatch[1]).slice(0, 120) : '';
    const description = metaContent(body, 'name', 'description').slice(0, 300) ||
      metaContent(body, 'property', 'og:description').slice(0, 300);
    const metaKeywords = metaContent(body, 'name', 'keywords').slice(0, 300);
    const h1Match = body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    const h1 = h1Match ? stripTags(h1Match[1]).slice(0, 100) : '';

    const rawText = [title, h1, description, metaKeywords].filter(Boolean).join(' ').slice(0, 700);
    const extracted = extractKeywords(rawText);
    const zh = translateKeywords(extracted.en);
    const keywords = [];
    for (const k of extracted.cn.concat(zh.translated, zh.passthrough)) {
      if (k && keywords.indexOf(k) === -1) keywords.push(k);
    }

    return {
      ok: true,
      title,
      description,
      keywords: keywords.slice(0, 24),
      translated: zh.translated,
      passthrough: zh.passthrough,
      text: rawText
    };
  } catch (e) {
    return { ok: false, reason: String((e && e.name === 'AbortError') ? 'timeout' : ((e && e.message) || e)) };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { fetchPageKeywords, translateKeywords, extractKeywords, EN_ZH, isPrivateHost };
