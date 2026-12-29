import { parseFeed } from './parse.js';
import { safeUrl, sanitize } from './sanitize.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_STORED = 5000;

let feeds = [];
let articles = [];
let entryCount = 0;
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
  find('.feed-name').textContent = article.feed.name;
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
  find('.feed-name').textContent = article.feed.name;
  toggle.textContent = toggle.title = article.title;
  if (article.date) {
    find('time').dateTime = article.date.toISOString();
    find('time .long').textContent = longDateTime.format(article.date);
    find('time .short').textContent = shortDate.format(article.date);
  }
  setLink(find('.external'), article.link);
  body.id = `article-${entryCount++}`;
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

function addArticles(added) {
  const readIds = loadIds('read');
  const starredIds = loadIds('starred');
  for (const article of added) article.entry = createEntry(article, readIds, starredIds);
  articles.push(...added);
  showArticles();
}

/** Lays out the list. Rows that already exist are moved, not rebuilt, so open articles stay open. */
function showArticles() {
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
  if (loading) return;
  const emptyText = feeds.length ? 'No articles to show.' : 'You have no feeds yet. Choose “Add feed” to add one.';
  byId('status').textContent = articles.length ? '' : emptyText;
}

function showError(message) {
  const item = document.createElement('li');
  item.textContent = message;
  byId('errors').append(item);
  return item;
}

async function request(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) throw new Error(await response.text());
  return response;
}

async function loadFeed(feed) {
  try {
    const response = await request(`feed?url=${encodeURIComponent(feed.url)}`);
    return parseFeed(await response.text(), feed).articles;
  } catch (error) {
    if (feeds.includes(feed)) feed.error = showError(`Could not load ${feed.name}: ${error.message}`);
    return [];
  }
}

const send = (method, path, body, signal) =>
  request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

/** Takes a feed off the page. Its read and favourite marks stay stored, so adding it again restores them. */
function forgetFeed(url) {
  for (const feed of feeds) if (feed.url === url) feed.error?.remove();
  feeds = feeds.filter((feed) => feed.url !== url);
  articles = articles.filter(({ feed }) => feed.url !== url);
  showArticles();
}

const describeError = (error) => (error instanceof TypeError ? 'Could not reach the server' : error.message);

async function addFeed(url, signal) {
  const xml = await (await send('POST', 'feeds/check', { url }, signal)).text();
  const { name } = parseFeed(xml, { url });
  // From here on the feed gets saved, so a late cancel no longer applies.
  signal.throwIfAborted();
  const feed = await (await send('POST', 'feeds', { url, name })).json();
  // Another tab may have deleted a feed that this one still shows.
  forgetFeed(feed.url);
  feeds.push(feed);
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
      showProgress(false, describeError(error));
      input.focus();
    }
  });
}

function createFeedRow(feed, onDeleted) {
  const row = byId('feed-row').content.cloneNode(true).firstElementChild;
  const find = (selector) => row.querySelector(selector);
  const [remove, keep, confirm] = ['.delete', '.keep', '.confirm'].map(find);

  const article = articles.find((candidate) => candidate.feed === feed);
  setIcon(find('img'), article?.icon ?? safeUrl(feed.icon || '/favicon.ico', feed.url));
  find('.name').textContent = feed.name;
  find('.url').textContent = find('.url').title = feed.url;
  find('.question').textContent = `Delete ${feed.name}?`;
  for (const button of [remove, confirm]) button.setAttribute('aria-label', `Delete ${feed.name}`);
  keep.setAttribute('aria-label', `Cancel, keep ${feed.name}`);

  const askToConfirm = (asking) => {
    for (const element of [remove, find('.name'), find('.url')]) element.hidden = asking;
    for (const element of [keep, confirm, find('.question')]) element.hidden = !asking;
    find('.error').textContent = '';
    (asking ? keep : remove).focus();
  };

  remove.addEventListener('click', () => askToConfirm(true));
  keep.addEventListener('click', () => askToConfirm(false));
  confirm.addEventListener('click', async () => {
    find('.error').textContent = '';
    keep.disabled = confirm.disabled = true;
    try {
      await send('DELETE', 'feeds', { url: feed.url });
      forgetFeed(feed.url);
      onDeleted(feed, row);
    } catch (error) {
      keep.disabled = confirm.disabled = false;
      find('.error').textContent = `Could not delete this feed: ${describeError(error)}`;
      confirm.focus();
    }
  });
  return row;
}

function setUpFeedList() {
  const dialog = byId('feeds-dialog');
  const list = byId('feed-list');
  const status = byId('feed-list-status');
  const close = dialog.querySelector('.close');
  const emptyText = 'No feeds yet. Close this list and choose “Add feed” to add one.';

  const onDeleted = (feed, row) => {
    const neighbour = row.nextElementSibling ?? row.previousElementSibling;
    row.remove();
    status.textContent = `Deleted ${feed.name}. ${feeds.length ? '' : emptyText}`;
    (neighbour?.querySelector('button:not([hidden])') ?? close).focus();
  };

  byId('manage-feeds').addEventListener('click', () => {
    byId('added').textContent = '';
    status.textContent = feeds.length ? '' : emptyText;
    list.replaceChildren(...feeds.map((feed) => createFeedRow(feed, onDeleted)));
    dialog.showModal();
  });
  close.addEventListener('click', () => dialog.close());
}

async function start() {
  try {
    feeds = await (await request('feeds.json')).json();
    const loaded = (await Promise.all(feeds.map(loadFeed))).flat();
    loading = false;
    // Leaves out feeds that were deleted while they were loading.
    addArticles(loaded.filter(({ feed }) => feeds.includes(feed)));
  } catch (error) {
    byId('status').textContent = '';
    showError(`Could not load the feed list: ${error.message}`);
  }
}

setUpAddFeed();
setUpFeedList();
start();
