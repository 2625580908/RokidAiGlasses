function plainText(value, fallback) {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback;
  const text = String(value).slice(0, 4096).replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return text || fallback;
}
// Conservative character widths avoid relying on native text measurement or flex shrinking.
function units(character) {
  if (/[MW@%]/.test(character)) return 1;
  if (/[ilI .,;:'!|]/.test(character)) return .4;
  return character.charCodeAt(0) < 128 ? .75 : 1.1;
}
function wrap(text, size, width) {
  const lines = [];
  let line = '', used = 0;
  Array.from(text).forEach(character => {
    const advance = units(character) * size;
    if (line && used + advance > width) {
      lines.push(line.trim()); line = ''; used = 0;
    }
    if (!line && character === ' ') return;
    line += character; used += advance;
  });
  if (line.trim()) lines.push(line.trim());
  return lines;
}
function visible(lines, limit) {
  const result = lines.slice(0, limit);
  if (lines.length > limit) result[limit - 1] = Array.from(result[limit - 1]).slice(0, -1).join('') + '…';
  return result;
}
export function formatNavigationBanner(title, subtitle, options = {}) {
  title = plainText(title, '等待导航');
  subtitle = plainText(subtitle, '等待定位或路线更新');
  const width = options.width || 232, shortSize = options.shortSize || 19, longSize = options.longSize || 16;
  const subtitleSize = options.subtitleSize || 10, titleLimit = options.titleLimit || 3;
  const short = wrap(title, shortSize, width).length === 1;
  const fontSize = short ? shortSize : longSize, lineHeight = fontSize + (short ? 6 : 5);
  const subtitleHeight = subtitleSize + 4;
  const allTitle = wrap(title, fontSize, width), allSubtitle = wrap(subtitle, subtitleSize, width);
  const titleLines = visible(allTitle, titleLimit), subtitleLines = visible(allSubtitle, 2);
  const overflow = allTitle.length > titleLimit || allSubtitle.length > 2;
  const fullLines = wrap(title, 14, 418).concat([''], wrap(subtitle, 14, 418));
  const pages = [];
  for (let i = 0; i < fullLines.length; i += 10) {
    pages.push(fullLines.slice(i, i + 10).map((text, id) => ({ id, text })));
  }
  return {
    navigationTitle: title, navigationSubtitle: subtitle,
    navigationTitleLine1: titleLines[0], navigationTitleLine2: titleLines[1] || '',
    navigationTitleLine3: titleLines[2] || '',
    navigationSubtitleLine1: subtitleLines[0], navigationSubtitleLine2: subtitleLines[1] || '',
    navigationTitleSize: fontSize, navigationTitleLineHeight: lineHeight,
    navigationSubtitleSize: subtitleSize, navigationSubtitleHeight: subtitleHeight,
    navigationBannerHeight: Math.max(54, titleLines.length * lineHeight + subtitleLines.length * subtitleHeight + 16 + (overflow ? 10 : 0)),
    navigationOverflow: overflow, pages,
  };
}
