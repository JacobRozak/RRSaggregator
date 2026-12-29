import { createServer } from 'node:http';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { BlockedAddressError, cachedFinalUrl, fetchFeed } from './fetch-feed.mjs';

const PORT = process.env.PORT ?? 3000;
const HOST = process.env.HOST ?? '127.0.0.1';
const MAX_BODY_BYTES = 10 * 1024;
const MAX_NAME_LENGTH = 200;

const FEEDS = new URL('feeds.json', import.meta.url);
const FILES = {
  '/': ['public/index.html', 'text/html'],
  '/style.css': ['public/style.css', 'text/css'],
  '/app.js': ['public/app.js', 'text/javascript'],
  '/parse.js': ['public/parse.js', 'text/javascript'],
  '/sanitize.js': ['public/sanitize.js', 'text/javascript'],
  '/icon.svg': ['public/icon.svg', 'image/svg+xml'],
  '/feeds.json': ['feeds.json', 'application/json'],
};

// Second line of defence behind the sanitiser: feed content may load images, nothing else.
// The browser logs a console error for each inline style in feed HTML that this blocks; that is harmless.
const CSP = "default-src 'self'; img-src 'self' https: http:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const readFeeds = async () => JSON.parse(await readFile(FEEDS, 'utf8'));

/** Refuses other names pointed at this server (DNS rebinding). A site can't do that with an IP address. */
function checkHost({ headers }) {
  let hostname;
  try {
    hostname = new URL(`http://${headers.host}`).hostname;
  } catch {
    // Falls through to the refusal below.
  }
  const isAddress = isIP(hostname?.replace(/^\[|\]$/g, ''));
  if (!isAddress && hostname !== 'localhost' && hostname !== HOST) throw new HttpError(403, 'Unexpected Host header');
}

/** Refuses writes from other websites. Browsers always send Origin with a POST. */
function checkSameOrigin({ headers }) {
  let host;
  try {
    host = new URL(headers.origin).host;
  } catch {
    // Missing or opaque ("null") origin.
  }
  if (host !== headers.host) throw new HttpError(403, 'Cross-origin request refused');
  if (headers['content-type'] !== 'application/json') throw new HttpError(415, 'Expected JSON');
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_BODY_BYTES) throw new HttpError(413, 'Request too large');
  }
  try {
    return Object(JSON.parse(body));
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

function normalizeUrl(value) {
  const url = URL.canParse(value) && new URL(value);
  if (!url || !['http:', 'https:'].includes(url.protocol)) {
    throw new HttpError(400, 'Enter a full address starting with http:// or https://');
  }
  url.hash = '';
  return url.href;
}

function checkNotAdded(feeds, ...urls) {
  const known = feeds.flatMap(({ url }) => [url, URL.canParse(url) && new URL(url).href, cachedFinalUrl(url)]);
  if (urls.some((url) => known.includes(url))) throw new HttpError(409, 'This feed is already in your list');
}

function looksLikeFeed(xml) {
  const start = xml.slice(0, 20_000).replace(/<!--[\s\S]*?-->/g, '');
  return ['rss', 'feed'].includes(/<([a-z][\w:.-]*)/i.exec(start)?.[1]);
}

/** Downloads a feed that is not in the list yet, without saving it. */
async function checkFeed(input) {
  const url = normalizeUrl(input);
  checkNotAdded(await readFeeds(), url);
  const { xml, finalUrl } = await fetchFeed(url).catch((error) => {
    if (error instanceof BlockedAddressError) throw new HttpError(400, `Not allowed: ${error.message}`);
    throw new HttpError(502, `Could not reach this address: ${error.message}`);
  });
  if (!looksLikeFeed(xml)) throw new HttpError(422, 'This address is not an RSS or Atom feed');
  checkNotAdded(await readFeeds(), url, finalUrl);
  return { url, xml, finalUrl };
}

let lastWrite = Promise.resolve();

/** Rewrites feeds.json with what `change` returns. Writes run one at a time and replace the file in a single step. */
function updateFeeds(change) {
  const write = lastWrite.then(async () => {
    const feeds = change(await readFeeds());
    const temporary = new URL('feeds.json.tmp', FEEDS);
    await writeFile(temporary, `${JSON.stringify(feeds, null, 2)}\n`);
    await rename(temporary, FEEDS);
  });
  lastWrite = write.catch(() => {});
  return write;
}

async function handle(request) {
  checkHost(request);
  const path = request.url.split('?')[0];

  if (request.method === 'POST' || request.method === 'DELETE') {
    checkSameOrigin(request);
    const body = await readJson(request);
    if (request.method === 'DELETE' && path === '/feeds') {
      // Succeeds as well when the feed is already gone, for example because another tab deleted it.
      await updateFeeds((feeds) => feeds.filter(({ url }) => url !== body.url));
      return ['application/json', '{}'];
    }
    if (request.method === 'DELETE') throw new HttpError(404, 'Not found');
    // The page parses the checked XML with the browser's parser, then saves the feed under the name it found.
    if (path === '/feeds/check') return ['text/plain', (await checkFeed(body.url)).xml];
    if (path === '/feeds') {
      const { url, finalUrl } = await checkFeed(body.url);
      const name = String(body.name ?? '').trim().slice(0, MAX_NAME_LENGTH) || new URL(url).hostname;
      await updateFeeds((feeds) => {
        checkNotAdded(feeds, url, finalUrl);
        return [...feeds, { name, url }];
      });
      return ['application/json', JSON.stringify({ name, url })];
    }
  }

  if (request.method === 'GET') {
    if (Object.hasOwn(FILES, path)) {
      const [file, type] = FILES[path];
      return [type, await readFile(new URL(file, import.meta.url))];
    }
    const url = path === '/feed' && new URL(request.url, 'http://localhost').searchParams.get('url');
    const feed = url && (await readFeeds()).find((listed) => listed.url === url);
    if (feed) {
      const { xml } = await fetchFeed(feed.url).catch((error) => {
        throw new HttpError(502, error.message);
      });
      // text/plain stops a hostile feed from being rendered as a page on this origin.
      return ['text/plain', xml];
    }
  }

  throw new HttpError(404, 'Not found');
}

createServer(async (request, response) => {
  const send = (status, type, body) => {
    response.writeHead(status, {
      'Content-Type': `${type}; charset=utf-8`,
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache',
    });
    response.end(body);
  };
  try {
    send(200, ...(await handle(request)));
  } catch (error) {
    if (!(error instanceof HttpError)) console.error(error);
    send(error.status ?? 500, 'text/plain', error.status ? error.message : 'Server error');
  }
}).listen(PORT, HOST, () => console.log(`Reading feeds at http://${HOST}:${PORT}`));
