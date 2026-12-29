import { parseFeed } from './parse.js';
import { sanitize } from './sanitize.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_STORED = 5000;

const articles = [];
let loading = true;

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

function createEntry(article, readIds, starredIds) {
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
  body.id = `article-${articles.indexOf(article)}`;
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

/** Adds articles to the list. Rows that already exist are moved, not rebuilt, so open articles stay open. */
function addArticles(added) {
  articles.push(...added);
  const readIds = loadIds('read');
  const starredIds = loadIds('starred');
  for (const article of added) article.entry = createEntry(article, readIds, starredIds);

  const groups = document.createDocumentFragment();
  let heading;
  let list;
  const newestFirst = articles.toSorted((a, b) => (b.date ?? 0) - (a.date ?? 0));
  for (const article of newestFirst) {
    if (dayHeading(article.date) !== heading?.textContent) {
      heading = document.createElement('h2');
      heading.textContent = dayHeading(article.date);
      list = document.createElement('ul');
      groups.append(heading, list);
    }
    list.append(article.entry);
  }
  byId('feed').replaceChildren(groups);
  if (!loading) byId('status').textContent = articles.length ? '' : 'No articles to show.';
}

function showError(message) {
  const item = document.createElement('li');
  item.textContent = message;
  byId('errors').append(item);
}

async function request(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) throw new Error(await response.text());
  return response;
}

async function loadFeed(feed, index) {
  try {
    const response = await request(`feeds/${index}`);
    return parseFeed(await response.text(), feed).articles;
  } catch (error) {
    showError(`Could not load ${feed.name}: ${error.message}`);
    return [];
  }
}

const post = (path, body, signal) =>
  request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

async function addFeed(url, signal) {
  const xml = await (await post('feeds/check', { url }, signal)).text();
  const { name } = parseFeed(xml, { url });
  // From here on the feed gets saved, so a late cancel no longer applies.
  signal.throwIfAborted();
  const feed = await (await post('feeds', { url, name })).json();
  const added = parseFeed(xml, feed).articles;
  addArticles(added);
  byId('added').textContent = `Added ${feed.name} (${added.length} ${added.length === 1 ? 'article' : 'articles'})`;
}

function setUpAddFeed() {
  const dialog = byId('add-dialog');
  const input = byId('feed-url');
  const submit = dialog.querySelector('[type=submit]');
  let attempt;

  const showProgress = (busy, error = '') => {
    submit.disabled = busy;
    submit.textContent = busy ? 'Adding…' : 'Add';
    byId('add-error').textContent = error;
    input.setAttribute('aria-invalid', Boolean(error));
  };

  byId('add-feed').addEventListener('click', () => {
    dialog.querySelector('form').reset();
    byId('added').textContent = '';
    showProgress(false);
    dialog.showModal();
  });
  dialog.querySelector('.cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => attempt?.abort());
  dialog.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    attempt = new AbortController();
    const { signal } = attempt;
    showProgress(true);
    try {
      await addFeed(input.value.trim(), signal);
      if (!signal.aborted) dialog.close();
    } catch (error) {
      if (signal.aborted) return;
      showProgress(false, error instanceof TypeError ? 'Could not reach the server' : error.message);
      input.focus();
    }
  });
}

async function start() {
  try {
    const feeds = await (await request('feeds.json')).json();
    const loaded = (await Promise.all(feeds.map(loadFeed))).flat();
    loading = false;
    addArticles(loaded);
  } catch (error) {
    byId('status').textContent = '';
    showError(`Could not load the feed list: ${error.message}`);
  }
}

setUpAddFeed();
start();
