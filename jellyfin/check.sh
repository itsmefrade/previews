#!/bin/bash
# Test the plugin's engine and import pipeline without a Jellyfin server. Run build.sh first.
set -eu
cd "$(dirname "$0")"
D="${DOTNET_ROOT:?Set DOTNET_ROOT to the .NET 9 SDK directory}"
export DOTNET_CLI_HOME="$PWD/.build" DOTNET_NOLOGO=1 DOTNET_CLI_TELEMETRY_OPTOUT=1
runtime="$("$D/dotnet" --list-runtimes | awk '$1=="Microsoft.NETCore.App" && $2 ~ /^9[.]/ {print $2}' | tail -1)"
refs=()
for dll in "$D/shared/Microsoft.NETCore.App/$runtime"/{Microsoft,System,netstandard,mscorlib}*.dll;do case "${dll##*/}" in *Native*);;*)refs+=("-r:$dll");;esac;done
"$D/dotnet" "$D/sdk/$("$D/dotnet" --version)/Roslyn/bincore/csc.dll" -nologo -deterministic -optimize+ -unsafe -target:exe -nullable:enable \
  -out:.build/Check.dll "${refs[@]}" check/Check.cs NativeEngine.cs Loopback.cs Upscaler.cs -resource:.build/upscaler.bin,upscaler.bin
echo '{"runtimeOptions":{"tfm":"net9.0","framework":{"name":"Microsoft.NETCore.App","version":"9.0.0"}}}' > .build/Check.runtimeconfig.json
"$D/dotnet" .build/Check.dll reference "${@:-../test/fixtures/upscaler.bin}"
[ "$#" -gt 0 ] || node check/import.mjs "$D/dotnet" .build/Check.dll
