import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const PORT = process.env.PORT ?? 3000;
const HOST = process.env.HOST ?? '127.0.0.1';
const CACHE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 10 * 1000;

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

const cache = new Map();

const readLocal = (path) => readFile(new URL(path, import.meta.url));

function decode(bytes, contentType) {
  const xmlDeclaration = bytes.subarray(0, 200).toString('latin1');
  const charset =
    /charset="?([\w-]+)/i.exec(contentType)?.[1] ??
    /encoding=["']([\w-]+)/i.exec(xmlDeclaration)?.[1] ??
    'utf-8';
  return new TextDecoder(charset).decode(bytes);
}

async function fetchFeed(url) {
  const cached = cache.get(url);
  if (cached && Date.now() - cached.time < CACHE_MS) return cached.xml;

  const response = await fetch(url, {
    headers: { 'User-Agent': 'RRSaggregator/1.0' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const bytes = Buffer.from(await response.arrayBuffer());
  const xml = decode(bytes, response.headers.get('content-type'));
  cache.set(url, { time: Date.now(), xml });
  return xml;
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
    const path = request.url.split('?')[0];
    if (Object.hasOwn(FILES, path)) {
      const [file, type] = FILES[path];
      return send(200, type, await readLocal(file));
    }

    // Clients pick a feed by its position in feeds.json, so they can never supply a URL.
    const index = /^\/feeds\/(\d+)$/.exec(path)?.[1];
    const feed = index && JSON.parse(await readLocal('feeds.json'))[index];
    if (!feed) return send(404, 'text/plain', 'Not found');

    try {
      // text/plain stops a hostile feed from being rendered as a page on this origin.
      send(200, 'text/plain', await fetchFeed(feed.url));
    } catch (error) {
      send(502, 'text/plain', error.cause?.code ?? error.message);
    }
  } catch (error) {
    console.error(error);
    send(500, 'text/plain', 'Server error');
  }
}).listen(PORT, HOST, () => console.log(`Reading feeds at http://${HOST}:${PORT}`));
