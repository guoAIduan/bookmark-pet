// 本地智能分类器：离线、零依赖、可学习（用户手动改分类后记住域名规则）
const { hostOf, baseDomain } = require('./url-util');

// 说明：域名归属以“最贴切的单一分类”为准，避免多分类同分导致随机归类。

const CATEGORIES = [
  {
    id: 'dev', name: '开发技术', color: '#5B8DEF',
    domains: ['github.com', 'gitlab.com', 'gitee.com', 'stackoverflow.com', 'stackexchange.com', 'developer.mozilla.org', 'npmjs.com', 'pypi.org', 'docker.com', 'kubernetes.io', 'segmentfault.com', 'csdn.net', 'juejin.cn', 'leetcode.com', 'leetcode.cn', 'codesandbox.io', 'vercel.app', 'cloudflare.com', 'v2ex.com', 'sourcegraph.com', 'w3school.com.cn', 'runoob.com', 'python.org', 'nodejs.org', 'vuejs.org', 'reactjs.org', 'angular.io', 'tailwindcss.com', 'mysql.com', 'postgresql.org', 'redis.io', 'mongodb.com', 'nginx.org', 'linux.org', 'ubuntu.com', 'typescriptlang.org', 'go.dev', 'rust-lang.org', 'jsdelivr.net', 'unpkg.com'],
    keywords: ['github', '代码', '编程', '开发', '前端', '后端', '算法', '程序员', 'git', 'api', 'sdk', '调试', '部署', '服务器', '数据库', '框架', 'javascript', 'python', 'react', 'vue', 'node', 'linux', 'docker', 'k8s', 'css', 'html', 'java', 'rust', 'sql', '正则', '开源', '项目']
  },
  {
    id: 'ai', name: 'AI 工具', color: '#9B6BE8',
    domains: ['openai.com', 'chatgpt.com', 'claude.ai', 'anthropic.com', 'gemini.google.com', 'deepseek.com', 'deepseek.cn', 'kimi.com', 'moonshot.cn', 'poe.com', 'midjourney.com', 'runwayml.com', 'suno.com', 'ollama.com', 'lmstudio.ai', 'replicate.com', 'cohere.com', 'perplexity.ai', 'cursor.com', 'trae.ai', 'zhipuai.cn', 'bigmodel.cn', 'tongyi.aliyun.com', 'wenxin.baidu.com', 'comfyui.org', 'stable-diffusion.ai', 'aigc.cn', 'huggingface.co'],
    keywords: ['ai', '人工智能', '大模型', 'chatgpt', 'gpt', 'claude', 'deepseek', 'kimi', '豆包', '通义', '文心', '智谱', 'stable diffusion', 'comfyui', 'midjourney', '提示词', 'prompt', 'agent', 'llm', '生成式']
  },
  {
    id: 'design', name: '设计创意', color: '#E76F9C',
    domains: ['figma.com', 'dribbble.com', 'behance.net', 'canva.com', 'pinterest.com', 'unsplash.com', 'pexels.com', 'iconfont.cn', 'zcool.com.cn', 'huaban.com', 'miro.com', 'adobe.com', 'sketch.com', 'framer.com', 'awwwards.com', 'designspiration.com', 'coolors.co', 'fontawesome.com'],
    keywords: ['设计', 'figma', 'ui', 'ux', '交互', '视觉', '配色', '字体', '图标', '插画', '摄影', '海报', '原型', 'sketch', '素材', '模板']
  },
  {
    id: 'work', name: '效率办公', color: '#39A98B',
    domains: ['notion.so', 'feishu.cn', 'docs.qq.com', 'dingtalk.com', 'todoist.com', 'trello.com', 'asana.com', 'obsidian.md', 'wps.cn', 'yuque.com', 'processon.com', 'excalidraw.com', 'microsoft.com', 'office.com', 'slack.com', 'zoom.us', 'tencent.com', 'worktile.com', 'terger.com'],
    keywords: ['办公', '文档', '笔记', '协作', '待办', '任务', '项目', '会议', 'notion', '飞书', '语雀', '石墨', '腾讯文档', 'wps', '日历', '思维导图', '白板', 'obsidian']
  },
  {
    id: 'learn', name: '学习知识', color: '#4E9BD8',
    domains: ['zhihu.com', 'coursera.org', 'edx.org', 'khanacademy.org', 'icourse163.org', 'weread.qq.com', 'sspai.com', 'wikipedia.org', 'baike.baidu.com', 'geektime.org', 'igetget.com', 'ted.com', 'academia.edu', 'researchgate.net', 'arxiv.org', 'jstor.org', 'cnki.net', 'lecturenote.cn'],
    keywords: ['学习', '课程', '教程', '知识', '读书', '电子书', '知乎', '百科', '论文', '单词', '英语', '考试', '考研', '公开课', 'Wiki', '豆瓣读书']
  },
  {
    id: 'video', name: '影音娱乐', color: '#F08C5A',
    domains: ['youtube.com', 'bilibili.com', 'netflix.com', 'iqiyi.com', 'youku.com', 'mgtv.com', 'music.163.com', 'spotify.com', 'music.apple.com', 'douyin.com', 'tiktok.com', 'kuaishou.com', 'xiaohongshu.com', 'acfun.cn', 'vimeo.com', 'hulu.com', 'disneyplus.com', 'podcasts.apple.com', 'ximalaya.com'],
    keywords: ['视频', '电影', '电视剧', '动漫', '番剧', '音乐', '歌单', '直播', '短视频', 'b站', 'bilibili', 'youtube', '播客', '有声书', '抖音', '小红书']
  },
  {
    id: 'game', name: '游戏', color: '#C7744A',
    domains: ['steamcommunity.com', 'store.steampowered.com', 'epicgames.com', 'nintendo.com', 'playstation.com', 'xbox.com', 'minecraft.net', 'roblox.com', 'taptap.cn', '4399.com', 'gamersky.com', '3dmgame.com', 'ali213.net', 'discord.com', 'battlenet.com', 'riotgames.com', 'miHoYo.com', 'hoyoverse.com'],
    keywords: ['游戏', 'steam', '攻略', '电竞', '主机', 'switch', 'ps5', 'xbox', '手游', '原神', '王者', '下载', 'mod']
  },
  {
    id: 'social', name: '社交社区', color: '#7C86D8',
    domains: ['weibo.com', 'x.com', 'twitter.com', 'facebook.com', 'instagram.com', 'linkedin.com', 'reddit.com', 'tieba.baidu.com', 'qq.com', 'weixin.qq.com', 'telegram.org', 'mastodon.social', 'douban.com', 'quora.com', 'threads.net'],
    keywords: ['社交', '微博', '朋友圈', '贴吧', '论坛', '社区', '动态', '关注', '私信', 'twitter', 'reddit', 'linkedin']
  },
  {
    id: 'news', name: '新闻资讯', color: '#DB6B5E',
    domains: ['news.qq.com', 'sina.com.cn', 'thepaper.cn', 'ifanr.com', '36kr.com', 'huxiu.com', 'infoq.cn', 'techcrunch.com', 'bbc.com', 'cnn.com', 'reuters.com', 'caixin.com', 'jiemian.com', 'ithome.com', 'cnbeta.com', 'solidot.org', 'yicai.com', 'zaobao.com.sg'],
    keywords: ['新闻', '资讯', '早报', '快讯', '财经', '科技媒体', '报道', '热点', '头条', '36氪', '虎嗅', '极客公园']
  },
  {
    id: 'shop', name: '购物生活', color: '#E8A33D',
    domains: ['taobao.com', 'tmall.com', 'jd.com', 'pinduoduo.com', 'amazon.com', 'amazon.cn', 'ebay.com', 'suning.com', '1688.com', 'alibaba.com', 'meituan.com', 'ele.me', 'xiaomi.com', 'apple.com', 'dianping.com', 'yeshenghuo.cn', 'douyin.com'],
    keywords: ['购物', '淘宝', '京东', '拼多多', '天猫', '亚马逊', '商城', '外卖', '美食', '团购', '优惠', '商品', '订单', '生活']
  },
  {
    id: 'finance', name: '金融理财', color: '#4FA88C',
    domains: ['eastmoney.com', 'xueqiu.com', '10jqka.com.cn', 'cnstock.com', 'jrj.com.cn', 'alipay.com', 'antgroup.com', 'coinbase.com', 'binance.com', 'investing.com', 'tradingview.com', 'stockstar.com', 'hkex.com.hk', 'sse.com.cn', 'szse.cn', 'fund.eastmoney.com'],
    keywords: ['股票', '基金', '理财', '投资', '行情', '财经', '证券', 'K线', '自选股', '雪球', '东方财富', '加密货币', '比特币', '收益']
  },
  {
    id: 'travel', name: '出行地图', color: '#5AA7B8',
    domains: ['map.baidu.com', 'amap.com', 'maps.google.com', '12306.cn', 'ctrip.com', 'qunar.com', 'fliggy.com', 'airbnb.com', 'booking.com', 'trip.com', 'mafengwo.cn', 'qyer.com', 'gaode.com', 'tianxia.com'],
    keywords: ['地图', '导航', '路线', '火车票', '机票', '酒店', '旅行', '旅游', '攻略', '出行', '打车', '12306', '携程', '飞猪']
  }
];

const OTHER = { id: 'other', name: '其他', color: '#9098A8', domains: [], keywords: [] };
const ALL = CATEGORIES.concat(OTHER);

function includesKeyword(text, keyword) {
  if (!text || !keyword) return false;
  const kw = keyword.toLowerCase();
  const t = text.toLowerCase();
  if (/^[a-z0-9 .+#-]{1,3}$/.test(kw) && !/[\u4e00-\u9fa5]/.test(kw)) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^a-z0-9])' + escaped + '([^a-z0-9]|$)', 'i').test(t);
  }
  return t.indexOf(kw) !== -1;
}

function cappedScore(hits, per, cap) {
  return Math.min(cap, hits * per);
}

function countHits(text, keywords) {
  let n = 0;
  for (const kw of keywords) if (includesKeyword(text, kw)) n++;
  return n;
}

function classify(item, rules) {
  const url = String((item && item.url) || '');
  // 网页关键词（含英文译成中文后的词）与页面摘要一并参与标题侧匹配
  const titleParts = [String((item && item.title) || '')];
  if (item && Array.isArray(item.keywords) && item.keywords.length) {
    titleParts.push(item.keywords.join(' '));
  }
  if (item && item.pageText) titleParts.push(String(item.pageText).slice(0, 400));
  const title = titleParts.join(' ');
  const pageKeywords = (item && Array.isArray(item.keywords)) ? item.keywords.join(' ') : '';
  const folder = String((item && item.folderPath) || '');
  const host = hostOf(url);
  const base = baseDomain(host);
  const ruleMap = rules || {};

  const scores = {};
  const reasons = {};
  for (const cat of CATEGORIES) {
    let score = 0;
    let reason = '';

    // 1) 用户学习规则（最高优先级）
    if (ruleMap[host] && cat.id === ruleMap[host]) {
      score += 130; reason = '按你之前的归类';
    } else if (ruleMap[base] && cat.id === ruleMap[base]) {
      score += 120; reason = '按你之前的归类';
    }

    // 2) 域名后缀匹配
    for (const d of cat.domains) {
      if (host === d) { score += 95; reason = '识别到站点域名'; break; }
      if (host.endsWith('.' + d)) { score += 82; reason = '识别到站点域名'; break; }
    }

    // 3) 网页抓取关键词（英译中后）是强信号
    const keywordHits = countHits(pageKeywords, cat.keywords);
    if (keywordHits) score += cappedScore(keywordHits, 22, 60);

    // 4) 浏览器导入的文件夹路径提示
    const folderHits = countHits(folder, cat.keywords);
    if (folderHits) score += cappedScore(folderHits, 14, 42);

    // 4) 标题关键词
    const titleHits = countHits(title, cat.keywords);
    if (titleHits) score += cappedScore(titleHits, 10, 30);

    // 5) URL 路径关键词（弱信号）
    let pathText = '';
    try { pathText = new URL(url).pathname.replace(/[-_/\.]/g, ' '); } catch (e) { /* ignore */ }
    const pathHits = countHits(pathText, cat.keywords);
    if (pathHits) score += cappedScore(pathHits, 5, 15);

    if (score > 0) { scores[cat.id] = score; reasons[cat.id] = reason || '关键词匹配'; }
  }

  let best = OTHER.id;
  let bestScore = 0;
  for (const id of Object.keys(scores)) {
    if (scores[id] > bestScore) { best = id; bestScore = scores[id]; }
  }

  if (bestScore < 24) {
    return { id: OTHER.id, name: OTHER.name, color: OTHER.color, score: bestScore, reason: '未识别站点，暂放其他', confidence: '低' };
  }
  const cat = ALL.find(c => c.id === best);
  return {
    id: cat.id,
    name: cat.name,
    color: cat.color,
    score: bestScore,
    reason: reasons[best] || '关键词匹配',
    confidence: bestScore >= 95 ? '高' : (bestScore >= 50 ? '中' : '低')
  };
}

function buildTags(item, category) {
  const tags = [];
  if (category && category.name) tags.push(category.name);
  const host = hostOf(item.url);
  const base = baseDomain(host);
  if (host && tags.indexOf(host) === -1) tags.push(host);
  if (base && base !== host && tags.indexOf(base) === -1) tags.push(base);
  const folder = String((item && item.folderPath) || '');
  for (const part of folder.split('/').map(s => s.trim()).filter(Boolean).slice(0, 2)) {
    if (part.length <= 12 && tags.indexOf(part) === -1) tags.push(part);
  }
  return tags.slice(0, 6);
}

function publicCategories() {
  return ALL.map(c => ({ id: c.id, name: c.name, color: c.color }));
}

module.exports = { CATEGORIES: ALL, publicCategories, classify, buildTags, includesKeyword };
