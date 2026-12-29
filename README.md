# RRSaggregator

A minimal RSS and Atom reader: every article from your feeds in one list, newest first. Click a title to read the
article in place, click again to close it. Plain JavaScript, HTML and CSS with no dependencies and no build step.

## Run

Needs [Node.js](https://nodejs.org) 20 or newer.

```sh
node server.mjs
```

Then open <http://127.0.0.1:3000>. Set `PORT` to change the port. Set `HOST=0.0.0.0` to reach it from other devices
on your network, such as a phone; anyone on that network can then add feeds too.

## Add and delete feeds

Click **Add feed** and paste the feed's address. Any public http or https address that returns an RSS or Atom feed
works; it doesn't have to end in `.xml`. The feed is saved to `feeds.json` under its own name.

Click **Feeds** to see every feed and delete the ones you don't want. Read and favourite marks are kept, so they come
back if you add the feed again.

To rename or reorder feeds, edit `feeds.json` and reload the page:

```json
[
  { "name": "Linuxiac", "url": "https://linuxiac.com/feed/" },
  { "name": "Example", "url": "https://example.com/atom.xml", "icon": "https://example.com/favicon.ico" }
]
```

`icon` is optional; without it the feed's own icon is used, or the site's `favicon.ico`.

The page shows the full article when the feed includes it. Some feeds, such as Linuxiac, only publish a summary, so
those articles end with a link to the original.

## How it works

- `server.mjs` serves the page, downloads the feeds (browsers block most cross-origin feeds) and adds or deletes
  them in `feeds.json`. It refuses requests from other websites.
- `fetch-feed.mjs` downloads a feed and keeps it for 5 minutes. It only connects to public internet addresses, also
  after redirects, so feeds on your own machine or local network don't work. Downloads stop after 10 seconds or 10 MB.
- `public/parse.js` reads RSS 2.0 and Atom.
- `public/sanitize.js` rebuilds feed HTML from an allowlist of elements and attributes. Embedded players become links.
- `public/app.js` draws the list. Read and favourite marks are kept in the browser's `localStorage`.
