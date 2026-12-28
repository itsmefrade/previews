# Releases

Run `npm test`, then `python3 scripts/release.py v1.0.0` with the [Jellyfin build prerequisites](../jellyfin/README.md). Check `dist/checksums.txt` from inside `dist/`. The local command creates no tag and uploads nothing.

GitHub Actions manual runs build packages and test the container without publishing. After repository creation, pushing a stable `vMAJOR.MINOR.PATCH` tag to `itsmefrade/previews` publishes both ZIPs, the Jellyfin catalog, SHA-256 checksums and the Linux amd64/arm64 image at `ghcr.io/itsmefrade/previews` (tag and latest). Publish increasing versions. Enable Actions package writes and set the container package visibility to public for anonymous pulls.

After the first release, add this repository URL in Jellyfin's plugin settings.

```text
https://github.com/itsmefrade/previews/releases/latest/download/manifest.json
```

The catalog points to the tagged download. Its MD5 field is for Jellyfin compatibility. Verify downloaded assets against the separate SHA-256 file. Cloudflare deployment is independent.
