import { safeUrl } from './sanitize.js';

// Matching direct children by full name keeps <link> and <atom:link>, or <title> and <media:title>, apart.
const children = (node, name) => [...(node?.children ?? [])].filter((child) => child.nodeName === name);
const child = (node, name) => children(node, name)[0];
const text = (node, name) => child(node, name)?.textContent.trim() ?? '';

const escapeTags = (value) => value.replace(/</g, '&lt;');
const htmlToText = (html) => new DOMParser().parseFromString(html, 'text/html').body.textContent.trim();

/** Parses RSS 2.0 or Atom into a list of articles. */
export function parseFeed(xml, feed) {
  const root = new DOMParser().parseFromString(xml.trim(), 'text/xml').documentElement;
  if (root.nodeName === 'rss') return parseRss(child(root, 'channel'), feed);
  if (root.nodeName === 'feed') return parseAtom(root, feed);
  throw new Error('not a valid RSS or Atom feed');
}

function parseRss(channel, feed) {
  const icon = feed.icon || text(child(channel, 'image'), 'url');
  return children(channel, 'item').map((item) => {
    const full = text(item, 'content:encoded');
    return article(feed, icon, {
      id: text(item, 'guid'),
      link: text(item, 'link') || text(item, 'guid'),
      title: htmlToText(escapeTags(text(item, 'title'))),
      author: text(item, 'dc:creator') || text(item, 'author'),
      date: text(item, 'pubDate') || text(item, 'dc:date'),
      html: full || text(item, 'description'),
      isFull: Boolean(full),
      tags: children(item, 'category').map((category) => category.textContent.trim()),
    });
  });
}

function parseAtom(root, feed) {
  const icon = feed.icon || text(root, 'icon');
  return children(root, 'entry').map((entry) => {
    const link = children(entry, 'link').find((node) => (node.getAttribute('rel') ?? 'alternate') === 'alternate');
    const full = atomHtml(child(entry, 'content'));
    return article(feed, icon, {
      id: text(entry, 'id'),
      link: link?.getAttribute('href'),
      title: htmlToText(atomHtml(child(entry, 'title'))),
      author: children(entry, 'author').map((author) => text(author, 'name')).join(', '),
      date: text(entry, 'published') || text(entry, 'updated'),
      html: full || atomHtml(child(entry, 'summary')),
      isFull: Boolean(full),
      tags: children(entry, 'category').map((node) => node.getAttribute('label') || node.getAttribute('term')),
    });
  });
}

/** Atom text can be plain text (the default), escaped HTML or inline XHTML. */
function atomHtml(node) {
  if (!node) return '';
  const type = node.getAttribute('type') ?? 'text';
  if (type === 'xhtml') return node.innerHTML.trim();
  const value = node.textContent.trim();
  return type.includes('html') ? value : value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

function article(feed, icon, fields) {
  const link = safeUrl(fields.link, feed.url);
  const date = new Date(fields.date);
  return {
    ...fields,
    id: `${feed.url} ${fields.id || link || fields.title}`,
    feedName: feed.name,
    icon: safeUrl(icon, feed.url),
    link,
    title: fields.title || 'Untitled',
    date: isNaN(date) ? null : date,
    tags: fields.tags.filter(Boolean),
  };
}
