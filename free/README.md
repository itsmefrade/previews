# Previews · Cloudflare Free

Configure your [source hosts](../docs/sources.md) in a private build before deploying a separate Worker. The public client already uses the hosted service.

The landing page shows a static illustration and lazy-loads a local Tears of Steel image sheet (Blender Foundation, CC BY 3.0) for the seek demo. It requests no video. The API returns public timeline locations for numeric TMDB IDs.

```http
GET /v1/movie/278
GET /v1/tv/1396/1/1
GET /health
```

A response with `delivery: "client"` lists source candidates. The client loads the public WebVTT and image sheets. In discovery version 3, Mercury, Venus and Earth have a candidate `vttUrl`. Mars supplies a `metadataUrl` for a title-checked JSON lookup. Jupiter supplies a `detailsUrl` to start the catalogue match. These last two require the Node client to resolve the timeline. A listed source may be unavailable. The Worker never receives the client's proxy credentials.

The self-hosted Node client uses a separate connection per HTTP source request when `PREVIEWS_IMAGE_PROXY` is configured. The proxy provider selects the exit address. HTTP 403 and 429 end the lookup for that source. Browser-based sources have separate network settings.

Use `Authorization: Bearer YOUR_KEY` for movie and episode requests. Generate a public API key at [Previews](https://labs.irisflix.org/previews#start). Health and the plugin catalog remain public.

Jellyfin and the AIOStreams provider register automatically with an empty POST to `/install/jellyfin` or `/install/aiostreams`. Their keys work only on `/discovery/movie/…` and `/discovery/tv/…`. Registration is rate limited and does not attest the client’s identity. See [storage and renewal](../docs/sources.md).

The Worker checks signatures, expiry, per-IP and per-key limits and the KV revocation list before returning cached data. Revocation may take a minute or longer to propagate. Edge responses can remain fresh for a year. Browser responses are private for one day. Only cache misses use the Durable Object for lookup quotas. Follow Retry-After on 429.

`edgeTrim.mode: "auto"` recommends trimming thin, repeated horizontal borders. The Node provider and Jellyfin importer inspect up to 32 frames and crop before tiling. They leave dark sequences and wider letterboxing alone. Original source images are unchanged.

Create a KV namespace and set its ID on the REVOKED binding. Set independent random IP_KEY and KEY_SIGNING_SECRET values with `wrangler secret put`. Set DAILY_BUDGET to JSON with positive integer all and cold fields for daily miss reservations. Configure TURNSTILE_SECRET and your expected Turnstile hostnames in keys.mjs before enabling manual issuance on your own domain.

Deploy from this folder with `npx wrangler@4 deploy`. The parent folder must include `lib/providers.mjs`.
