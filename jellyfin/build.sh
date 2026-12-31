#!/bin/bash
set -eu
cd "$(dirname "$0")"
J="${JELLYFIN_DIR:-/Applications/Jellyfin.app/Contents/MacOS}"
D="${DOTNET_ROOT:?Set DOTNET_ROOT to the .NET 9 SDK directory}"
export DOTNET_CLI_HOME="$PWD/.build" DOTNET_NOLOGO=1 DOTNET_CLI_TELEMETRY_OPTOUT=1
refs=()
for dll in "$J"/*.dll;do case "${dll##*/}" in System.*|Microsoft.*|MediaBrowser.*|Jellyfin.*|netstandard.dll|mscorlib.dll)refs+=("-r:$dll");;esac;done
mkdir -p plugin
mkdir -p .build
version="${1:-0.1.0.0}"
[[ "$version" =~ ^[0-9]+(\.[0-9]+){3}$ ]] || exit 2
python3 ../scripts/upscaler-weights.py ../models/2x-live-action-span-fp16.onnx .build/upscaler.bin
cp ../models/LICENSE plugin/UPSCALER-LICENSE
cp ../models/NOTICE plugin/UPSCALER-NOTICE
sed "s/0[.]1[.]0[.]0/$version/" Plugin.cs > .build/Plugin.cs
"$D/dotnet" "$D/sdk/$("$D/dotnet" --version)/Roslyn/bincore/csc.dll" -nologo -deterministic -optimize+ -unsafe -target:library -nullable:enable -out:plugin/Previews.dll "${refs[@]}" .build/Plugin.cs NativeEngine.cs Loopback.cs Upscaler.cs -resource:.build/upscaler.bin,upscaler.bin
