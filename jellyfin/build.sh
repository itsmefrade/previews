#!/bin/bash
set -eu
cd "$(dirname "$0")"
J="${JELLYFIN_DIR:-/Applications/Jellyfin.app/Contents/MacOS}"
D="${DOTNET_ROOT:?Set DOTNET_ROOT to the .NET 9 SDK directory}"
export DOTNET_CLI_HOME="$PWD/.build" DOTNET_NOLOGO=1 DOTNET_CLI_TELEMETRY_OPTOUT=1
refs=()
for dll in "$J"/*.dll;do case "$dll" in *System.*|*Microsoft.Extensions.DependencyInjection*|*Microsoft.Extensions.Logging*|*MediaBrowser.*|*Jellyfin.*|*netstandard.dll|*mscorlib.dll)refs+=("-r:$dll");;esac;done
mkdir -p plugin
mkdir -p .build
version="${1:-0.1.0.0}"
[[ "$version" =~ ^[0-9]+(\.[0-9]+){3}$ ]] || exit 2
sed "s/0[.]1[.]0[.]0/$version/" Plugin.cs > .build/Plugin.cs
"$D/dotnet" "$D/sdk/$("$D/dotnet" --version)/Roslyn/bincore/csc.dll" -nologo -deterministic -target:library -nullable:enable -out:plugin/BttrPlay.dll "${refs[@]}" .build/Plugin.cs
mkdir -p plugin/engine plugin/lib
cp prepare.mjs local.mjs plugin/engine/
cp ../lib/{sync.cjs,clean.mjs,providers.mjs,tilesource.mjs,tiles-headless.mjs,timeline.mjs,ids.mjs,hosted.mjs} plugin/lib/
