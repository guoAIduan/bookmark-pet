// 纯函数 URL 工具，主进程与测试共用
function normalizeUrl(input) {
  let u = String(input == null ? '' : input).trim();
  if (!u) return '';
  if (/^javascript:/i.test(u)) return '';
  if (!/^https?:\/\//i.test(u)) {
    if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(u)) {
      u = 'https://' + u;
    } else {
      return '';
    }
  }
  try {
    const parsed = new URL(u);
    if (!parsed.hostname) return '';
    return parsed.href;
  } catch (e) {
    return '';
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch (e) {
    return '';
  }
}

function baseDomain(urlOrHost) {
  let host = String(urlOrHost || '').toLowerCase().trim();
  if (/^https?:\/\//i.test(host)) {
    try { host = new URL(host).hostname; } catch (e) { return ''; }
  }
  host = host.replace(/^www\./, '');
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  const last2 = parts.slice(-2).join('.');
  // com.cn / co.uk 之类的二级公共后缀要取三段
  if (/^(?:com|net|org|edu|gov|co|ac)\.(?:cn|uk|jp|kr|au|in|br|de|fr|tw|hk)$/.test(last2)) {
    return parts.slice(-3).join('.');
  }
  return last2;
}

function dedupeKey(url) {
  try {
    const u = new URL(url);
    return hostOf(url) + u.pathname.replace(/\/+$/, '') + u.search;
  } catch (e) {
    return String(url || '');
  }
}

function titleFromUrl(url) {
  const h = hostOf(url);
  if (!h) return '未命名网站';
  const first = h.split('.')[0];
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : h;
}

function colorFromUrl(url) {
  const h = hostOf(url);
  let sum = 0;
  for (let i = 0; i < h.length; i++) sum = (sum * 31 + h.charCodeAt(i)) >>> 0;
  const palette = ['#6C7BF5', '#F08C5A', '#39A98B', '#D46BA8', '#4E9BD8', '#B784E8', '#C79A3B', '#5BA5A5'];
  return palette[sum % palette.length];
}

function isHttpUrl(text) {
  return /^https?:\/\/\S+$/i.test(String(text || '').trim());
}

module.exports = {
  normalizeUrl, hostOf, baseDomain, dedupeKey, titleFromUrl, colorFromUrl, isHttpUrl
};
