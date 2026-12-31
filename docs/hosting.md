# Hosting

## Free public API

The public API serves anonymous title lookups and images. The operator runs one Node.js / FFmpeg origin behind a Cloudflare Worker. Viewers need no account or backend. Hosting and traffic can incur costs. The free discovery service is separate from a full media origin.

1. Copy `.env.example` to `.env`. Set `PREVIEWS_MODE=public` and generate a unique `PROVIDER_KEY` with `openssl rand -hex 32`. Leave all AIO fields, `ADDON_KEY` and `PREVIEWS_URL` empty. Upscaling is off in this mode.
2. Run `docker compose up -d --build`. Route a dedicated HTTPS origin to `127.0.0.1:48361` using a tunnel or reverse proxy. Keep the bearer check enabled. Disable proxy caching on this hostname.
3. With Wrangler authenticated, run these commands in `edge/`. Enter the origin URL without a trailing slash and the matching bearer key when prompted. Use a different hostname for the Worker.

```sh
npx wrangler@4 deploy
npx wrangler@4 secret put ORIGIN_URL
npx wrangler@4 secret put ORIGIN_KEY
```

Attach a Cloudflare custom domain for caching and use it as the API base. Run `node scripts/edge-check.mjs https://previews.example.com` from the root with your actual domain. Request `/movie/969681` twice. Expect `X-Sync-Status: basic` and, once cached in the same location, `X-Previews-Edge: HIT`. Verify `/now` returns 404. Keep one origin instance per cache until version storage is shared.

The Worker admits 300 lookups and 1,800 versioned asset requests per IP per minute per location. It caches metadata for 60 seconds and versioned sprites, tiles, JSON and WebVTT for up to 24 hours. Versioned frames share a 24-hour cache entry per timeline interval when matching metadata is available at that location. Other frame requests bypass caching. Use the sprite and crop locally when scrubbing. On 410, refresh metadata after its short TTL. Avoid logging media identifiers where possible.

## Private instance

Keep `PREVIEWS_MODE=private` for personal AIOStreams sessions. Leave `PREVIEWS_URL` blank to contact sources directly. Optionally set it to the public Worker origin to retrieve the sprite and perform sync locally. The shared endpoint receives the title ID and episode coordinates. Credentials, filenames and file contents stay on the private instance. Never expose the private instance through the shared Worker.

Single frames are [upscaled](../README.md#upscaling) on up to four CPU cores, one at a time. Set `PREVIEWS_UPSCALE=0` on a small host.

## Optional Browser Run

Deploy the separate Worker from `browser/` with `npm ci`, `npx wrangler deploy` and `npx wrangler secret put BROWSER_KEY`. Set a new random key. Configure the Node origin with `PREVIEWS_BROWSER_URL` and the same key in `PREVIEWS_BROWSER_KEY`. Restart it. This replaces local Chromium fallback and runs only when HTTP sources fail. One browser handles up to four pages in pairs. Browser usage is metered separately. [Limits](https://developers.cloudflare.com/browser-run/limits/)
