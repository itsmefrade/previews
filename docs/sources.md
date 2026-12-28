# Source configuration

The Node client and Jellyfin plugin use hosted discovery by default. Numeric IDs and episode numbers are sent to the discovery API. The client checks the returned URLs against its supported path patterns and pinned host digests. Image requests go to the selected hosts. Labels do not anonymize network traffic.

Since 1.3.0, the Jellyfin plugin and AIOStreams provider obtain a discovery key automatically on first use. No account or manual API key is needed. The plugin stores it in `Previews/discovery.key` under Jellyfin’s data directory. Node uses `PREVIEWS_STATE_DIR` or `~/.previews`. Compose mounts a persistent volume. Keep these files private. Deleting them requires a new registration, which is rate limited.

Each key lasts a year. Clients renew on the next lookup near expiry. An HTTP 401 does not trigger automatic re-registration. Installation keys only authorize hosted discovery. They are separate from the key that protects the local provider.

For an independent Node setup, supply a private JSON object in the service environment. Each value must be a bare HTTPS hostname for a compatible endpoint you are authorized to use. No schemes, ports, paths or credentials.

```sh
PREVIEWS_HOSTS='{"Mercury":"images.example.org"}'
```

This setting replaces discovery. Unspecified keys are disabled. For a standalone Worker, configure the corresponding host slots in a private build of `lib/providers.mjs` before deployment. The checked-in .invalid values are reserved for tests.

| Adapter | Host keys |
| --- | --- |
| Mercury | Mercury |
| Venus | Venus, Earth |
| Earth | Earth and optional EarthPage |
| Mars | Mars, MarsImages |
| Jupiter | Jupiter, JupiterEmbed, JupiterMedia, Mercury |
| Saturn | Saturn, SaturnImages, NeptuneImages |
| Uranus | Uranus, UranusImages |
| Neptune | Neptune, NeptuneImages |
| Pluto | Pluto, UranusImages |

The browser adapters are optional. Enable them only for trusted origins. Do not publish private configurations or include them in container layers.
