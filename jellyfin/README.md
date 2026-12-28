# Jellyfin

The plugin keeps its original BttrPlay identifier so existing installations can upgrade. It targets Jellyfin Server 10.11.11 and .NET 9.

With a release ZIP, install Node.js and FFmpeg, extract the ZIP into the plugin directory below while Jellyfin is stopped, then follow step 3. The [catalog](../docs/release.md) becomes available after publication.

Set `PREVIEWS_URL` in Jellyfin’s service environment to a hosted API origin for shared previews. Leave it unset to use hosted discovery by default, or supply a [private host configuration](../docs/sources.md). Both modes match video frames locally and work without a separate local API server.

## Build from source

1. Install Node.js 22.16+, FFmpeg and the .NET 9 SDK. Set `DOTNET_ROOT` to the SDK installation root and `JELLYFIN_DIR` to the directory containing MediaBrowser.Controller.dll.
2. Run `bash jellyfin/build.sh` from the project root. Stop Jellyfin and copy the entire contents of `jellyfin/plugin/` into the server's `plugins/BttrPlay/` directory.
3. Restart Jellyfin. Run **Previews · Import missing previews** under Scheduled Tasks. Avoid running the native generator at the same time.

The task skips existing previews. It reads samples from local movies and episodes and saves JPEG sheets only after a visual match. Generated sheets remain in Jellyfin if you uninstall the plugin.

Set `BTTRPLAY_NODE` and `BTTRPLAY_FFMPEG` if the service cannot find those commands. Chromium is off unless `BTTRPLAY_BROWSER=1`. The plugin uses the same [source labels](../README.md#sources) as the API.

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
