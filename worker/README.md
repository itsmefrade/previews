# Timeline finder

This optional Worker caches public WebVTT indexes for Mercury and Venus. It accepts a TMDB ID and episode coordinates. Images, playback sessions, file matching, FFmpeg and Chromium stay on the provider host.

```sh
cd worker
npx wrangler deploy
```

Set `PREVIEWS_FINDER` to the deployed HTTPS origin and restart the provider. Leave it unset to make all requests directly. The Worker returns `source` and `vtt` for either route.

```text
GET /v1/Mercury/movie/969681
GET /v1/Venus/tv/1396/1/1
```

The [rate limit](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) is 300 lookups per minute per IP at each Cloudflare location. Counts are approximate. A 429 response includes `Retry-After: 60`. Image requests do not use this quota. The bound limit applies to the Worker only.

An index stays in the [local edge cache](https://developers.cloudflare.com/workers/runtime-apis/cache/) for up to one hour. A missing index stays for one minute. Concurrent misses share a fetch within one isolate. A finder timeout or outage falls back to a direct lookup. Measure from your region before enabling it permanently.
