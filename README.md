<p align="center">
  <a href="https://labs.irisflix.org/previews"><img src="docs/previews.svg" width="960" alt="Previews · Try the live demo"></a>
</p>

<p align="center">
  <a href="https://github.com/itsmefrade/previews/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/itsmefrade/previews?color=267ab8"></a>
  <a href="https://github.com/itsmefrade/previews/actions/workflows/release.yml"><img alt="Release CI" src="https://img.shields.io/github/actions/workflow/status/itsmefrade/previews/release.yml?label=CI&amp;logo=github"></a>
  <a href="#jellyfin"><img alt="Jellyfin 10.11.11" src="https://img.shields.io/badge/Jellyfin-10.11.11-8055cd?logo=jellyfin&amp;logoColor=white"></a>
  <a href="#aiostreams"><img alt="AIOStreams · Docker" src="https://img.shields.io/badge/AIOStreams-Docker-1879bc?logo=docker&amp;logoColor=white"></a>
  <a href="https://labs.irisflix.org/previews"><img alt="Live demo" src="https://img.shields.io/badge/demo-live-e0b284"></a>
</p>

[Quick start](#quick-start) · [AIOStreams](#aiostreams) · [Jellyfin](#jellyfin) · [API](#api) · [Türkçe](docs/provider.tr.md)

Seek previews for **native Jellyfin Trickplay** and **AIOStreams** playback. Look up a movie or episode by **TMDB or IMDb ID** and sync its timeline to the playing file.

## Quick start

### Jellyfin

Add **Previews** under **Dashboard → Plugins → Repositories** using the URL below. Install **Previews** in the catalog, restart Jellyfin and run **Previews · Import missing previews** under Scheduled Tasks.

```text
https://previews.frade.workers.dev/manifest.json
```

The plugin uses Jellyfin’s FFmpeg. No Node.js or separate server is required. [Plugin guide](jellyfin/README.md)

### Provider options

| Mode | Setup | Sync |
| --- | --- | --- |
| [Free hosted API](https://labs.irisflix.org/previews#api) | [TMDB timeline discovery](free/README.md) | Original timeline. Jellyfin can verify locally. |
| Self-hosted | Run the service below | Optional AIOStreams file matching |

[Hosting guide](docs/hosting.md) · [Cloudflare kurulumu](docs/cloudflare.tr.md) · [Release packages](docs/release.md)

The hosted API returns preview locations. Your client contacts the image hosts directly. For optional proxying of HTTP media requests, set `PREVIEWS_IMAGE_PROXY` in the self-hosted service’s private `.env` with Node 22.21+ or 24.5+. Browser fallbacks use their own network settings.

Only a source installation of the standalone API needs Node.js 22.16+, FFmpeg and ffprobe. npm packages are optional. Docker includes them. Start the API from the project root.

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

| Playback test | First verified timeline | Repeat request | Offset |
| --- | ---: | ---: | ---: |
| Breaking Bad S01E01 | 5.6 s | 417 ms | +5 s |
| Whiplash | 9.1 s | 427 ms | +5 s |
| The Shawshank Redemption (8.53 GB) | 7.4 s | 589 ms | +4 s |

One local run per file against a separate AIOStreams instance. Times include session lookup and exclude player startup. Source: Mercury. Network speed and file availability affect results.

### Docker Compose

Install Docker Compose on the machine that will run Previews. The image includes Node.js and FFmpeg.

Hosted discovery registers automatically on the first lookup. The Compose volume keeps the installation key across container updates. The local provider still needs its own `PROVIDER_KEY`.

**1. Create a private `.env` file** in an empty folder. Use your AIOStreams server origin without `/jellyfin`. Replace every placeholder and generate a separate provider key with `openssl rand -hex 32`.

```dotenv
AIO_URL=https://your-aiostreams.example
AIO_UUID=your-configuration-uuid
AIO_PASSWORD='your-configuration-password'
PROVIDER_KEY=your-random-provider-key
```

Previews signs in again if the session expires. You can use `AIO_TOKEN` alone instead of the UUID and password, but you’ll need to replace expired tokens yourself. The encrypted value in a Stremio manifest cannot be used as a password. Keep the file out of Git.

**2. Start or update Previews** from that folder. [Review the Compose file](compose.release.yaml).

```sh
curl -fsSL https://raw.githubusercontent.com/itsmefrade/previews/v1.4.0/compose.release.yaml | docker compose -p previews -f - up -d
```

**3. Start playback** through the AIOStreams Jellyfin API. On the same machine, set the shell variable `PROVIDER_KEY` to the value from your private file and request the timeline.

```sh
curl -H "Authorization: Bearer ${PROVIDER_KEY}" http://127.0.0.1:48361/now
```

Look for `syncVerified: true`. The returned `offsetMs` is already applied to the timeline. The player must support preview timelines. Set `AIO_DEVICE_ID` if more than one device is playing.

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

Previews reads short sections of the selected video in parallel and compares frames from both halves. For 10-second previews, it checks half-second intervals near the middle of each cue first. It applies a constant shift when at least four matches agree.

If a scene appears at **01:00** in the previews and **01:05** in your file, the response reports `offsetMs: 5000`. The timestamps already include those five seconds.

| Query | Behavior |
| --- | --- |
| `?sync=auto` | Default. Try the active file and report `syncVerified`. |
| `?sync=required` | Return an error if the timing cannot be verified. |
| `?sync=off` | Use the original timeline without reading the video. |

A single shift cannot correct scenes added or removed midway through a different cut.

## Upscaling

Source pictures are often 160×90. Previews doubles them to 320×180 on the CPU with [2xLiveActionV1_SPAN](models/NOTICE) by jcj83429, licensed under [Apache 2.0](models/LICENSE).

| Where | What is upscaled | Requirement |
| --- | --- | --- |
| Jellyfin plugin | Every imported Trickplay picture up to 320 pixels wide | None. The model is part of the plugin. |
| API | Single JPEGs from `frame/{positionMs}.jpg` | `onnxruntime-node`. Docker includes it. From source, run `npm ci`. |

Sprites, tiles and WebVTT keep their original size, as do the `width` and `height` fields. The API upscales a frame when it is requested. `X-Preview-Upscaled` is `1` for an upscaled frame and `0` for the original, which is sent if the result takes longer than 1.5 seconds or several others are waiting. Request the frame again to get the larger one. The first request for a frame took about 80 ms on an Apple M4 Pro. Repeats come from memory.

Set `PREVIEWS_UPSCALE=0` for the API or the Jellyfin service to turn it off. It is always off with `PREVIEWS_MODE=public`.

## API

```http
GET /movie/{id}
GET /tv/{id}/{season}/{episode}
```

Use the URLs in the response. Keep their `v` parameter so every asset belongs to the same timeline.

| Field | Output |
| --- | --- |
| `thumbnail` | One JPEG at `{positionMs}`, [upscaled](#upscaling) when possible |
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

## Other projects

[FraxEngine](https://github.com/itsmefrade/fraxengine) — A browser media engine for Dolby Vision, HDR and lossless object audio in Chrome.
