# Previews · Cloudflare Free

Configure your [source hosts](../docs/sources.md) in a private build before deploying a separate Worker. The public client already uses the hosted service.

The landing page shows a static illustration and lazy-loads a local Tears of Steel image sheet (Blender Foundation, CC BY 3.0) for the seek demo. It requests no video. The API returns public timeline locations for numeric TMDB IDs.

```http
GET /movie/278
GET /tv/1396/1/1
GET /health
```

A response with `delivery: "client"` lists source candidates. The client loads the public WebVTT and image sheets. In discovery version 3, Mercury, Venus and Earth have a candidate `vttUrl`. Mars supplies a `metadataUrl` for a title-checked JSON lookup. Jupiter supplies a `detailsUrl` to start the catalogue match. These last two require the Node client to resolve the timeline. A listed source may be unavailable. The Worker never receives the client's proxy credentials.

The self-hosted Node client uses a separate connection per HTTP source request when `PREVIEWS_IMAGE_PROXY` is configured. The proxy provider selects the exit address. HTTP 403 and 429 end the lookup for that source. Browser-based sources have separate network settings.

 The Worker does not render images or verify timing. The API caches discovery responses for up to 24 hours per location and allows up to 60 requests per minute per IP at each edge location. A shared Durable Object limits uncached lookups per IP to five in a rolling minute and 100 in a rolling hour. Cache hits skip those two windows. On HTTP 429, wait for the Retry-After interval. Only a keyed digest and recent request timestamps are stored for per-IP accounting. The global budgets cover lookup requests, not static files or health checks.

`edgeTrim.mode: "auto"` recommends trimming thin, repeated horizontal borders. The Node provider and Jellyfin importer inspect up to 32 frames and crop before tiling. They leave dark sequences and wider letterboxing alone. Original source images are unchanged.

Supply two Worker secrets. Use a random `IP_KEY` and a `DAILY_BUDGET` JSON object with positive integer fields `all` and `cold` for the daily lookup ceiling and its uncached subset. The daily counters use UTC and reserve small batches. A restart can reduce the remaining allowance. Use `wrangler secret put` for each secret. Without configuration the API fails closed.

Deploy from this folder with `npx wrangler@4 deploy`. The parent folder must include `lib/providers.mjs`.
