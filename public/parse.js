import { safeUrl } from './sanitize.js';

// Matching direct children by full name keeps <link> and <atom:link>, or <title> and <media:title>, apart.
const children = (node, name) => [...(node?.children ?? [])].filter((child) => child.nodeName === name);
const child = (node, name) => children(node, name)[0];
const text = (node, name) => child(node, name)?.textContent.trim() ?? '';

const escapeTags = (value) => value.replace(/</g, '&lt;');
const htmlToText = (html) => new DOMParser().parseFromString(html, 'text/html').body.textContent.trim();

/** Parses RSS 2.0 or Atom into the feed's own name and a list of articles. */
export function parseFeed(xml, feed) {
  const root = new DOMParser().parseFromString(xml.trim(), 'text/xml').documentElement;
  // Browsers report broken XML with this element, and Chrome keeps the part it could read next to it.
  const isBroken = root.closest('parsererror') || root.querySelector('parsererror');
  const channel = !isBroken && root.nodeName === 'rss' && child(root, 'channel');
  if (channel) return { name: rssText(channel, 'title'), articles: parseRss(channel, feed) };
  if (!isBroken && root.nodeName === 'feed') return { name: atomText(root, 'title'), articles: parseAtom(root, feed) };
  throw new Error('This address is not a valid RSS or Atom feed');
}

function parseRss(channel, feed) {
  const icon = feed.icon || text(child(channel, 'image'), 'url');
  return children(channel, 'item').map((item) => {
    const full = text(item, 'content:encoded');
    return article(feed, icon, {
      id: text(item, 'guid'),
      link: text(item, 'link') || text(item, 'guid'),
      title: rssText(item, 'title'),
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
      title: atomText(entry, 'title'),
      author: atomAuthors(entry) || atomAuthors(root),
      date: text(entry, 'published') || text(entry, 'updated'),
      html: full || atomHtml(child(entry, 'summary')),
      isFull: Boolean(full),
      tags: children(entry, 'category').map((node) => node.getAttribute('label') || node.getAttribute('term')),
    });
  });
}

// RSS titles are plain text, but many feeds escape their entities twice.
const rssText = (node, name) => htmlToText(escapeTags(text(node, name)));
const atomText = (node, name) => htmlToText(atomHtml(child(node, name)));
const atomAuthors = (node) => children(node, 'author').map((author) => text(author, 'name')).join(', ');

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
    icon: safeUrl(icon || '/favicon.ico', icon ? feed.url : link || feed.url),
    link,
    title: fields.title || 'Untitled',
    date: isNaN(date) ? null : date,
    tags: fields.tags.filter(Boolean),
  };
}
