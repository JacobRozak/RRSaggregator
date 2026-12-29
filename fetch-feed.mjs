import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { createGunzip } from 'node:zlib';

const CACHE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 10 * 1000;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;

const REASONS = {
  EAI_AGAIN: 'the site name was not found',
  ECONNREFUSED: 'the connection was refused',
  ECONNRESET: 'the connection was closed',
  ENOTFOUND: 'the site name was not found',
  ETIMEDOUT: 'the site took too long to answer',
};

const reservedV4 = new BlockList();
for (const range of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24',
  '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24',
  '224.0.0.0/4', '240.0.0.0/4',
]) {
  const [network, prefix] = range.split('/');
  reservedV4.addSubnet(network, Number(prefix));
}

// Only 2000::/3 is public IPv6. That also rules out ::1, fc00::/7, fe80::/10 and IPv4-mapped addresses.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const reservedV6 = new BlockList();
reservedV6.addSubnet('2001::', 23, 'ipv6');
reservedV6.addSubnet('2001:db8::', 32, 'ipv6');
reservedV6.addSubnet('2002::', 16, 'ipv6');
reservedV6.addSubnet('3fff::', 20, 'ipv6');

export function isPublicAddress(address) {
  if (isIP(address) === 4) return !reservedV4.check(address);
  return isIP(address) === 6 && globalV6.check(address, 'ipv6') && !reservedV6.check(address, 'ipv6');
}

export class BlockedAddressError extends Error {
  message = 'this address is not on the public internet';
}

/** DNS lookup for http.get: the socket connects to the very addresses checked here, so DNS can't change in between. */
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    const allowed = addresses.filter(({ address }) => isPublicAddress(address));
    if (!allowed.length) return callback(new BlockedAddressError());
    if (options.all) callback(null, allowed);
    else callback(null, allowed[0].address, allowed[0].family);
  });
}

function request(url, signal) {
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('only http and https addresses are supported');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // Node skips the lookup when the host is already an IP address.
  if (isIP(host) && !isPublicAddress(host)) throw new BlockedAddressError();

  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': 'RRSaggregator/1.0', 'Accept-Encoding': 'gzip' };
    const { get } = url.protocol === 'https:' ? https : http;
    get(url, { headers, signal, lookup: publicLookup }, resolve).on('error', reject);
  });
}

async function readBody(response) {
  const gunzip = response.headers['content-encoding'] === 'gzip' && createGunzip();
  if (gunzip) response.on('error', (error) => gunzip.destroy(error)).pipe(gunzip);
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of gunzip || response) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error('the feed is too large');
      chunks.push(chunk);
    }
  } finally {
    response.destroy();
  }
  return Buffer.concat(chunks);
}

function decode(bytes, contentType) {
  const xmlDeclaration = bytes.subarray(0, 200).toString('latin1');
  const charset =
    /charset="?([\w-]+)/i.exec(contentType)?.[1] ??
    /encoding=["']([\w-]+)/i.exec(xmlDeclaration)?.[1] ??
    'utf-8';
  return new TextDecoder(charset).decode(bytes);
}

async function download(url, signal) {
  let current = new URL(url);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await request(current, signal);
    const { statusCode, headers } = response;
    if (statusCode >= 300 && statusCode < 400 && headers.location) {
      response.destroy();
      current = new URL(headers.location, current);
      continue;
    }
    if (statusCode !== 200) {
      response.destroy();
      throw new Error(`the site answered HTTP ${statusCode}`);
    }
    return { finalUrl: current.href, xml: decode(await readBody(response), headers['content-type']) };
  }
  throw new Error('the address redirects too many times');
}

const cache = new Map();

export const cachedFinalUrl = (url) => cache.get(url)?.finalUrl;

/** Downloads a feed from a public address. Returns its text and the address it was finally served from. */
export async function fetchFeed(url) {
  for (const [key, { time }] of cache) if (Date.now() - time > CACHE_MS) cache.delete(key);
  if (cache.has(url)) return cache.get(url);

  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const feed = { ...(await download(url, signal)), time: Date.now() };
    cache.set(url, feed);
    return feed;
  } catch (error) {
    if (error instanceof BlockedAddressError) throw error;
    throw new Error(signal.aborted ? REASONS.ETIMEDOUT : (REASONS[error.code] ?? (error.message || error.code)));
  }
}
