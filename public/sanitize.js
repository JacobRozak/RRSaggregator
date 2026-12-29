const ALLOWED = new Set(
  ('a abbr aside b blockquote br caption cite code dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 ' +
    'hr i img ins kbd li mark ol p picture pre q s samp small span strong sub summary sup table tbody td tfoot th ' +
    'thead tr u ul var').split(' '),
);
const DROPPED = new Set(
  'button embed input link math meta object script select style svg template textarea title'.split(' '),
);
const EMBEDS = new Set(['audio', 'iframe', 'video']);
const TEXT_ATTRIBUTES = ['alt', 'title'];
const NUMBER_ATTRIBUTES = ['width', 'height', 'colspan', 'rowspan', 'start'];

/** Returns an absolute http(s) URL, or '' for anything else (javascript:, data:, malformed…). */
export function safeUrl(value, base) {
  try {
    const url = new URL(value, base || undefined);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

/**
 * Turns untrusted HTML into a fragment of freshly created, allowlisted elements.
 * Unknown elements are replaced by their children; DOMParser documents never run scripts or load images.
 */
export function sanitize(html, base) {
  const fragment = document.createDocumentFragment();
  copyChildren(new DOMParser().parseFromString(html, 'text/html').body, fragment, base);
  return fragment;
}

function copyChildren(source, target, base) {
  for (const node of source.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) target.append(node.data);
    if (node.nodeType === Node.ELEMENT_NODE) copyElement(node, target, base);
  }
}

function copyElement(node, target, base) {
  const tag = node.localName;
  // Decorative links, such as the # or link symbol many blogs put after each heading.
  if (DROPPED.has(tag) || (tag === 'a' && node.getAttribute('aria-hidden') === 'true')) return;
  if (EMBEDS.has(tag)) return target.append(embedLink(node, base));

  const href = tag === 'a' && safeUrl(node.getAttribute('href'), base);
  const src = tag === 'img' && safeUrl(node.getAttribute('src'), base);
  if (!ALLOWED.has(tag) || href === '') return copyChildren(node, target, base);
  if (src === '') return;

  const element = document.createElement(tag);
  for (const name of TEXT_ATTRIBUTES) {
    if (node.hasAttribute(name)) element.setAttribute(name, node.getAttribute(name));
  }
  for (const name of NUMBER_ATTRIBUTES) {
    if (/^\d+$/.test(node.getAttribute(name))) element.setAttribute(name, node.getAttribute(name));
  }
  if (href) setLink(element, href);
  if (src) Object.assign(element, { loading: 'lazy', referrerPolicy: 'no-referrer', src });

  copyChildren(node, element, base);
  target.append(element);
}

/** Embedded players are not allowed inline, so link to them rather than losing them silently. */
function embedLink(node, base) {
  const src = node.getAttribute('src') ?? node.querySelector('source')?.getAttribute('src');
  const url = src ? safeUrl(src, base) : '';
  if (!url) return '';

  const paragraph = document.createElement('p');
  const link = document.createElement('a');
  // YouTube's /embed/ pages refuse to play outside an iframe.
  setLink(link, url.replace(/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, 'https://youtu.be/'));
  link.textContent = `Open embedded content (${new URL(link.href).hostname})`;
  paragraph.append(link);
  return paragraph;
}

function setLink(element, href) {
  Object.assign(element, { href, target: '_blank', rel: 'noopener noreferrer' });
}
