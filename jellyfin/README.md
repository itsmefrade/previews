# Jellyfin

For Jellyfin Server 10.11.11, install through the catalog. The plugin is a single .NET assembly that runs the FFmpeg binary configured by Jellyfin. No external runtime installation is needed on a standard server. If the server lacks a working encoder, check Jellyfin’s playback settings.

1. Open **Dashboard → Plugins → Repositories** and add **Previews** with `https://previews.frade.workers.dev/manifest.json`.
2. Under **Catalog**, install **Previews**, then restart Jellyfin.
3. Under **Scheduled Tasks**, run **Previews · Import missing previews**. Avoid running the built-in generator simultaneously.

The importer checks the selected movie or episode against its timeline before writing tiles. Items with Trickplay are skipped. Images are retained when the plugin is removed. Discovery sends title identifiers to the hosted API. Image requests go directly to the selected sources. Local video files stay on the server. To use your own compatible API origin, set `PREVIEWS_URL` for the Jellyfin service.

## Upscaling

After the timeline is matched, pictures up to 320 pixels wide are doubled before they are saved. A 160×90 source becomes 320×180 Trickplay. The [model](../models/NOTICE) runs inside the plugin on about half of the CPU cores and needs no GPU.

A movie with 1,000 pictures took 38 seconds on an Apple M4 Pro, including the match. Older processors can need several minutes. Each item has 20 minutes. If the pictures cannot be finished in that time or an error occurs, the original pictures are imported and the log says so.

Set the environment variable `PREVIEWS_UPSCALE=0` for the Jellyfin service and restart it to import the original pictures. Existing Trickplay is not upscaled. To replace it, delete the item's Trickplay and run the task again.

## Manual installation

Stop Jellyfin and extract [Previews-Jellyfin.zip](https://github.com/itsmefrade/previews/releases/latest/download/Previews-Jellyfin.zip) into `plugins/Previews/` under the data directory. Restart the server. For a manual upgrade from 1.0, remove the previous plugin folder first to avoid loading two assemblies with the same plugin ID. Preserve any local stream policy separately.

## Build from source

Development requires .NET SDK 9, Python 3 and the Jellyfin Server assemblies. Set `DOTNET_ROOT` to the SDK installation and `JELLYFIN_DIR` to the folder containing MediaBrowser.Controller.dll. Run `bash jellyfin/build.sh` and copy `jellyfin/plugin/Previews.dll` into the manual installation folder.

`bash jellyfin/check.sh` compares the upscaler with saved ONNX Runtime results and runs an import with a generated video. It needs Node.js and FFmpeg. `scripts/upscaler-reference.py` creates the saved results.

## Local stream adapters

By default the importer skips `.strm` pointers. An administrator can opt in to verified Matroska streams served by a trusted loopback adapter. Create `local-streams.json` next to the DLL, restrict it to the Jellyfin service account and restart Jellyfin.

```json
{
  "origin": "http://127.0.0.1:12345",
  "files": {
    "/absolute/path/to/movie.strm": "lowercase SHA-256 of the exact file bytes"
  }
}
```

Use `shasum -a 256 /absolute/path/to/movie.strm` to obtain the hash. Only HTTP URLs on the configured loopback origin under `/play/` are accepted. The sampler requests byte ranges and rejects redirects. The plugin adds saved Trickplay resolutions to the media source manifest only for enrolled files. If the pointer changes, verify the replacement and refresh the stored images before re-enrolling it. Keep the policy outside release archives.
