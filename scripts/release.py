"""Build release assets locally. No GitHub credentials or network required."""
from pathlib import Path
import datetime, hashlib, json, os, re, subprocess, sys, zipfile

root = Path(__file__).resolve().parents[1]
os.chdir(root)
tag = sys.argv[1]
if not re.fullmatch(r"v(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}", tag) or max(map(int,tag[1:].split("."))) > 65534:
    sys.exit("Expected vMAJOR.MINOR.PATCH")
version = tag[1:] + ".0"
subprocess.run(["bash","jellyfin/build.sh",version],check=True)
dist = root / "dist"
dist.mkdir(exist_ok=True)
def archive(name, base, paths):
    dest = dist / ("Previews-"+name+".zip")
    with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for p in sorted(paths):
            if p.is_symlink() or not p.is_file():
                raise ValueError(p)
            b = p.read_bytes()
            if p.name == "package.json":
                b = (json.dumps(dict(json.loads(b), version=tag[1:]))+"\n").encode()
            z.writestr(zipfile.ZipInfo(str(p.relative_to(base))), b, zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(dest) as z:
        assert z.testzip() is None
    return dest
plugin = Path("jellyfin/plugin")
jf = archive("Jellyfin", plugin, [plugin/name for name in ["Previews.dll","UPSCALER-LICENSE","UPSCALER-NOTICE"]])
paths = [Path(p) for p in ["browser/package.json","browser/package-lock.json","scripts/edge-check.mjs","free/index.mjs","free/keys.mjs","free/quota.mjs","free/public/demo.js","free/public/steel.webp","free/public/skyline.webp","free/wrangler.toml","free/README.md","free/public/index.html","free/public/_headers","README.md","Dockerfile",".dockerignore",".env.example","compose.yaml","compose.release.yaml","package.json","package-lock.json",".npmrc","models/2x-live-action-span-fp16.onnx","models/LICENSE","models/NOTICE","server.mjs","scripts/bench.mjs","jellyfin/README.md","jellyfin/prepare.mjs","jellyfin/local.mjs"]]
for folder in ["lib","test","docs","edge","worker","browser"]:
    paths.extend(p for p in Path(folder).iterdir() if p.suffix in {".cjs",".mjs",".md",".toml",".svg"})
provider = archive("Provider",Path("."), paths)
manifest = dist/"manifest.json"
entry = dict(version=version, targetAbi="10.11.11.0",changelog="See GitHub release "+tag,
    sourceUrl=f"https://github.com/itsmefrade/previews/releases/download/{tag}/{jf.name}",
    timestamp=datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    checksum=hashlib.md5(jf.read_bytes()).hexdigest())
manifest.write_text(json.dumps([dict(guid="4a07bf59-78b8-4ee0-be44-3fb2908db9b8",name="Previews",owner="itsmefrade",
    category="Metadata",overview="Import missing Trickplay images.",description="Checks local video frames before import. Uses Jellyfin’s configured FFmpeg.",versions=[entry])],indent=2)+"\n")
(dist/"checksums.txt").write_text("".join(f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n" for p in [jf,provider,manifest]))
