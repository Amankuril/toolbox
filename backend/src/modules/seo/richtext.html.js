/**
 * Server-side twin of the storefront's RichText (frontend ui/RichText.jsx): "## "/"### " headings,
 * "- " lists, **bold**, [links](url) and blank-line paragraphs, rendered to escaped HTML for crawlers.
 * Only site-relative and http(s) links are kept; anything else is shown as plain text.
 */
const escapeHtml = (s) =>
  String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]);

export const safeHref = (url) => (/^(\/(?!\/)|https?:\/\/)/i.test(String(url ?? '').trim()) ? String(url).trim() : null);

function inline(text) {
  return String(text)
    .split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g)
    .map((part) => {
      const bold = part.match(/^\*\*([^*]+)\*\*$/);
      if (bold) return `<strong>${escapeHtml(bold[1])}</strong>`;
      const link = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      if (link) {
        const href = safeHref(link[2]);
        return href ? `<a href="${escapeHtml(href)}">${escapeHtml(link[1])}</a>` : escapeHtml(link[1]);
      }
      return escapeHtml(part);
    })
    .join('');
}

export function richTextHtml(text) {
  const out = [];
  let list = null;
  let para = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<ul>${list.map((i) => `<li>${inline(i)}</li>`).join('')}</ul>`);
    list = null;
  };
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim();
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (!line) {
      flushPara();
      flushList();
    } else if (heading) {
      flushPara();
      flushList();
      const tag = heading[1].length <= 2 ? 'h2' : 'h3';
      out.push(`<${tag}>${inline(heading[2])}</${tag}>`);
    } else if (/^[-*•]\s+/.test(line)) {
      flushPara();
      list ??= [];
      list.push(line.replace(/^[-*•]\s+/, ''));
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return out.join('');
}

/** A blog article's blocks as semantic HTML. */
export function blocksHtml(blocks, { absolute = (u) => u } = {}) {
  return (blocks ?? [])
    .map((b) => {
      if (b.type === 'text') return richTextHtml(b.text);
      if (b.type === 'quote') return `<blockquote><p>${inline(b.text)}</p>${b.cite ? `<cite>${escapeHtml(b.cite)}</cite>` : ''}</blockquote>`;
      if (b.type === 'image' && b.image?.url) {
        return `<figure><img src="${escapeHtml(absolute(b.image.url))}" alt="${escapeHtml(b.image.alt ?? '')}" loading="lazy">${b.caption ? `<figcaption>${escapeHtml(b.caption)}</figcaption>` : ''}</figure>`;
      }
      if (b.type === 'video' && b.video) {
        const href = b.video.source === 'upload' ? absolute(b.video.url) : b.video.url;
        return `<figure><a href="${escapeHtml(href)}">${escapeHtml(b.caption || b.video.title || 'Watch the video')}</a></figure>`;
      }
      return '';
    })
    .join('');
}
