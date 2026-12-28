# Source configuration

The Node client and Jellyfin plugin use hosted discovery by default. Numeric IDs and episode numbers are sent to the discovery API. The client checks the returned URLs against its supported path patterns and pinned host digests. Image requests go to the selected hosts. Labels do not anonymize network traffic.

For an independent setup, supply a private JSON object in the service environment. Each value must be a bare HTTPS hostname for a compatible endpoint you are authorized to use. No schemes, ports, paths or credentials.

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
