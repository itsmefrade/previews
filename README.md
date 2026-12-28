# ![Previews](docs/previews.svg)

[Quick start](#quick-start) · [AIOStreams](#aiostreams) · [Jellyfin](#jellyfin) · [API](#api) · [Türkçe](docs/provider.tr.md)

Seek previews for **native Jellyfin Trickplay** and **AIOStreams** playback. Look up a movie or episode by **TMDB or IMDb ID** and sync its timeline to the playing file.

## Quick start

### Jellyfin

Add **Previews** under **Dashboard → Plugins → Repositories** using the URL below. Install **Previews** in the catalog, restart Jellyfin and run **Previews · Import missing previews** under Scheduled Tasks.

```text
https://previews.frade.workers.dev/manifest.json
```

The plugin uses Jellyfin’s FFmpeg. No Node.js or separate server is required. [Plugin guide](jellyfin/README.md) · [Manual packages](https://github.com/itsmefrade/previews/releases/latest)

### Provider options

| Mode | Setup | Sync |
| --- | --- | --- |
| [Free hosted API](https://previews.frade.workers.dev) | [TMDB timeline discovery](free/README.md) | Original timeline. Jellyfin can verify locally. |
| Self-hosted | Run the service below | Optional AIOStreams file matching |

[Hosting guide](docs/hosting.md) · [Cloudflare kurulumu](docs/cloudflare.tr.md) · [Release packages](docs/release.md)

The hosted API returns preview locations. Your client contacts the image hosts directly. For optional proxying of HTTP media requests, set `PREVIEWS_IMAGE_PROXY` in the self-hosted service’s private `.env` with Node 22.21+ or 24.5+. Browser fallbacks use their own network settings.

Only a source installation of the standalone API needs Node.js 22.16+, FFmpeg and ffprobe. Docker includes them. Start the API from the project root.

```sh
npm start
```

In another terminal, save the frame at **02:05** from S02E09.

```sh
curl -fsS http://127.0.0.1:48361/tv/259909/2/9/frame/125000.jpg -o preview.jpg
```

<details>
<summary>Run with Docker Compose</summary>

Copy [`.env.example`](.env.example) to `.env`. Set `PROVIDER_KEY` to a random secret of at least 32 characters.

```sh
docker compose up --build
```

Send `Authorization: Bearer <PROVIDER_KEY>` with each API request. The default container uses HTTP sources only.

</details>

## Performance

**0.16–0.18 ms median per cached frame** on localhost. Node 22.16, 100 requests at varying timestamps per title, including body transfer. Source: Mercury.

| Title | Cold lookup | Frame p95 | Full sprite p50 |
| --- | ---: | ---: | ---: |
| TV Show | 1,492 ms | 0.28 ms | 0.65 ms |
| Movie | 1,681 ms | 0.27 ms | 1.60 ms |

Run `node scripts/bench.mjs` to reproduce with TMDB 259909 S02E09 and 969681. Cold timings include upstream downloads and rendering. Internet latency and file verification are separate. For instant seeking, load the sprite once and crop it using the timeline.

## AIOStreams

File matching runs on your private instance. For Docker Compose, create a private `.env` in an empty directory. Set `AIO_URL` to your reachable HTTPS server origin, `AIO_TOKEN` to a session token and `PROVIDER_KEY` to a unique secret generated with `openssl rand -hex 32`. Never commit this file.

```sh
curl -fsSL https://raw.githubusercontent.com/itsmefrade/previews/v1.1.1/compose.release.yaml | docker compose -p previews -f - up -d
```

Start playback and request `http://127.0.0.1:48361/now` with the header `Authorization: Bearer <PROVIDER_KEY>`. The service binds to loopback. Your player must support preview timelines. [Review the Compose file](compose.release.yaml).

### Running from source

1. Copy [`.env.example`](.env.example) to `.env`. Set `AIO_URL` to your server origin, then set `AIO_UUID` and `AIO_PASSWORD` or use `AIO_TOKEN`.
2. Restart Previews and start playback in AIOStreams.
3. Request the verified timeline for the active file.

```sh
curl http://127.0.0.1:48361/now
```

If several devices are playing, set `AIO_DEVICE_ID`. This works without Jellyfin.

<details>
<summary>Prepare previews automatically with Stremio and AIOStreams</summary>

Set `AIO_MANIFEST_URL` to the exact AIOStreams install URL used by Stremio. Generate a separate `ADDON_KEY` with `openssl rand -hex 32`. Restart Previews and add this URL as a subtitle source, replacing the host and key.

```text
https://your-host.example/addon/YOUR_ADDON_KEY/manifest.json
```

Keep both manifest URLs private. The configured host must be reachable from the player or server.

When the player sends the filename and size, Previews looks up the matching stream and prepares the timeline in the background. It returns an empty subtitle list.

</details>

> [!IMPORTANT]
> The manifest prepares images. Your player still needs to read the API to display them on its seek bar.

## How sync works

Previews reads short sections of the selected video and compares frames from both halves. It applies a constant shift when at least four matches agree.

If a scene appears at **01:00** in the previews and **01:05** in your file, the response reports `offsetMs: 5000`. The timestamps already include those five seconds.

| Query | Behavior |
| --- | --- |
| `?sync=auto` | Default. Try the active file and report `syncVerified`. |
| `?sync=required` | Return an error if the timing cannot be verified. |
| `?sync=off` | Use the original timeline without reading the video. |

A single shift cannot correct scenes added or removed midway through a different cut.

## API

```http
GET /movie/{id}
GET /tv/{id}/{season}/{episode}
```

Use the URLs in the response. Keep their `v` parameter so every asset belongs to the same timeline.

| Field | Output |
| --- | --- |
| `thumbnail` | One JPEG at `{positionMs}` |
| `sprite` | All frames in a single JPEG |
| `vtt` · `timeline` | WebVTT or JSON with timestamps and crop coordinates |
| `trickplay` · `tile` | Jellyfin metadata and 10×10 JPEG sheets, starting at index 0 |

<details>
<summary>Example response · selected fields</summary>

```json
{
  "source": "Mercury",
  "width": 160,
  "height": 90,
  "intervalMs": 10000,
  "count": 302,
  "offsetMs": 0,
  "syncVerified": false
}
```

</details>

## Sources

The public client discovers Mercury, Venus, Earth and Mars through the hosted API. Jupiter requires catalogue settings. Saturn, Uranus, Neptune and Pluto require a configured browser and source hosts. Availability and frame spacing vary by title.

Planet names are stable identifiers. Source URLs are visible in API responses and network traffic. The repository and release packages omit the operator’s host list. See [source configuration](docs/sources.md) for independent deployments.

The optional [Cloudflare finder](worker/README.md) caches public indexes for up to one hour. Its default limit is 300 lookups per minute per IP per location. Image requests are separate.
