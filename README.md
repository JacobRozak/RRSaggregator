# RRSaggregator

A minimal RSS and Atom reader: every article from your feeds in one list, newest first. Click a title to read the
article in place, click again to close it. Plain JavaScript, HTML and CSS with no dependencies and no build step.

## Run

Needs [Node.js](https://nodejs.org) 18 or newer.

```sh
node server.mjs
```

Then open <http://127.0.0.1:3000>. Set `PORT` to change the port. Set `HOST=0.0.0.0` to reach it from other devices
on your network, such as a phone.

## Change the feeds

Edit `feeds.json` and reload the page:

```json
[
  { "name": "Linuxiac", "url": "https://linuxiac.com/feed/" },
  { "name": "Example", "url": "https://example.com/atom.xml", "icon": "https://example.com/favicon.ico" }
]
```

`icon` is optional; without it the feed's own icon is used, or a generic one.

The page shows the full article when the feed includes it. Some feeds, such as Linuxiac, only publish a summary, so
those articles end with a link to the original.

## How it works

- `server.mjs` serves the page and downloads the feeds, because browsers block most cross-origin feeds. It only
  fetches URLs listed in `feeds.json` and keeps each one for 5 minutes.
- `public/parse.js` reads RSS 2.0 and Atom.
- `public/sanitize.js` rebuilds feed HTML from an allowlist of elements and attributes. Embedded players become links.
- `public/app.js` draws the list. Read and favourite marks are kept in the browser's `localStorage`.
