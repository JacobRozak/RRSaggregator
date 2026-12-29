import { parseFeed } from './parse.js';
import { sanitize } from './sanitize.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_STORED = 5000;

const byId = (id) => document.getElementById(id);
const longDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' });
const longDateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short' });
const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });

// "read" and "starred" are each stored as a JSON array of article ids.
function loadIds(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key)));
  } catch {
    return new Set();
  }
}

function saveId(key, id, on) {
  const ids = loadIds(key);
  ids.delete(id);
  if (on) ids.add(id);
  try {
    localStorage.setItem(key, JSON.stringify([...ids].slice(-MAX_STORED)));
  } catch {
    // Storage can be full or disabled; the page still works for this visit.
  }
}

function dayHeading(date) {
  if (!date) return 'Undated';
  const day = date.toDateString();
  const now = Date.now();
  let name = weekday.format(date);
  if (day === new Date(now).toDateString()) name = 'Today';
  if (day === new Date(now - DAY_MS).toDateString()) name = 'Yesterday';
  return `${name} — ${longDate.format(date)}`;
}

function setIcon(image, url) {
  image.onerror = () => {
    image.onerror = null;
    image.src = 'icon.svg';
  };
  image.referrerPolicy = 'no-referrer';
  image.src = url || 'icon.svg';
}

function setLink(anchor, url) {
  if (url) anchor.href = url;
}

function fillArticle(element, article) {
  const find = (selector) => element.querySelector(selector);
  find('h4 a').textContent = article.title;
  setLink(find('h4 a'), article.link);
  setIcon(find('.meta img'), article.icon);
  find('.feed-name').textContent = article.feedName;
  find('.author').textContent = article.author;
  find('time').textContent = article.date ? longDateTime.format(article.date) : '';
  find('.content').append(sanitize(article.html, article.link));
  find('.more').hidden = article.isFull || !article.link;
  setLink(find('.more a'), article.link);
  find('.tags').append(
    ...article.tags.map((tag) => {
      const item = document.createElement('li');
      item.textContent = `#${tag}`;
      return item;
    }),
  );
}

function createEntry(article, index, readIds, starredIds) {
  const entry = byId('entry').content.cloneNode(true).firstElementChild;
  const find = (selector) => entry.querySelector(selector);
  const readToggle = find('.read-toggle');
  const starToggle = find('.star-toggle');
  const toggle = find('.toggle');
  const body = find('article');

  const showRead = (read) => {
    entry.classList.toggle('unread', !read);
    readToggle.title = read ? 'Mark as unread' : 'Mark as read';
    readToggle.setAttribute('aria-label', readToggle.title);
  };
  const showStarred = (starred) => {
    entry.classList.toggle('starred', starred);
    starToggle.title = starred ? 'Remove from favourites' : 'Add to favourites';
    starToggle.setAttribute('aria-label', starToggle.title);
  };
  const setRead = (read) => {
    showRead(read);
    saveId('read', article.id, read);
  };
  const setStarred = (starred) => {
    showStarred(starred);
    saveId('starred', article.id, starred);
  };

  showRead(readIds.has(article.id));
  showStarred(starredIds.has(article.id));
  setIcon(find('.feed img'), article.icon);
  find('.feed-name').textContent = article.feedName;
  toggle.textContent = toggle.title = article.title;
  if (article.date) {
    find('time').dateTime = article.date.toISOString();
    find('time .long').textContent = longDateTime.format(article.date);
    find('time .short').textContent = shortDate.format(article.date);
  }
  setLink(find('.external'), article.link);
  body.id = `article-${index}`;
  toggle.setAttribute('aria-controls', body.id);

  readToggle.addEventListener('click', () => setRead(entry.classList.contains('unread')));
  starToggle.addEventListener('click', () => setStarred(!entry.classList.contains('starred')));
  toggle.addEventListener('click', () => {
    const open = body.hidden;
    if (open && !body.dataset.filled) {
      fillArticle(body, article);
      body.dataset.filled = 'true';
    }
    body.hidden = !open;
    entry.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', open);
    if (open) setRead(true);
    else entry.scrollIntoView({ block: 'nearest' });
  });
  return entry;
}

function render(articles) {
  const readIds = loadIds('read');
  const starredIds = loadIds('starred');
  let heading;
  let list;
  articles.forEach((article, index) => {
    if (dayHeading(article.date) !== heading?.textContent) {
      heading = document.createElement('h2');
      heading.textContent = dayHeading(article.date);
      list = document.createElement('ul');
      byId('feed').append(heading, list);
    }
    list.append(createEntry(article, index, readIds, starredIds));
  });
}

function showError(message) {
  const item = document.createElement('li');
  item.textContent = message;
  byId('errors').append(item);
}

async function get(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(await response.text());
  return response;
}

async function loadFeed(feed, index) {
  try {
    const response = await get(`feeds/${index}`);
    return parseFeed(await response.text(), feed);
  } catch (error) {
    showError(`Could not load ${feed.name}: ${error.message}`);
    return [];
  }
}

async function start() {
  try {
    const feeds = await (await get('feeds.json')).json();
    const articles = (await Promise.all(feeds.map(loadFeed))).flat();
    articles.sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
    render(articles);
    byId('status').textContent = articles.length ? '' : 'No articles to show.';
  } catch (error) {
    byId('status').textContent = '';
    showError(`Could not load the feed list: ${error.message}`);
  }
}

start();
