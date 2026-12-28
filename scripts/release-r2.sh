#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="${VERSION:-$(grep -E '^\s*version:' build/config.yml | head -n1 | sed -E 's/.*version:[[:space:]]*["\x27]?([^"\x27#[:space:]]+).*/\1/')}"
TAG_NAME="${TAG_NAME:-v${VERSION}}"
R2_PREFIX="${R2_PREFIX:-db}"
PREFIX="${R2_PREFIX#/}"
PREFIX="${PREFIX%/}"

if [ -z "${R2_BUCKET:-}" ] || [ -z "${R2_ENDPOINT:-}" ]; then
  echo "Error: R2_BUCKET and R2_ENDPOINT must be set." >&2
  exit 1
fi

DIST_DIR="$ROOT_DIR/dist-release"
rm -rf "$DIST_DIR"
mkdir -p "$DIST_DIR"

shopt -s nullglob
for f in bin/*.deb bin/*.rpm bin/*.AppImage bin/*.exe bin/*.msi bin/*.dmg builds/linux/* builds/windows/* builds/macos/*; do
  if [ -f "$f" ]; then
    cp -f "$f" "$DIST_DIR/"
  fi
done
shopt -u nullglob

if [ -z "$(ls -A "$DIST_DIR")" ]; then
  echo "Error: No release artifacts found in bin/ or builds/. Run 'make build:all' or platform build first." >&2
  exit 1
fi

(
  cd "$DIST_DIR"
  sha256sum * > checksums.txt
  cat checksums.txt
)

export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-auto}"
aws s3 sync "$DIST_DIR/" "s3://${R2_BUCKET}/${PREFIX}/${TAG_NAME}/" --endpoint-url "${R2_ENDPOINT}"
aws s3 sync "$DIST_DIR/" "s3://${R2_BUCKET}/${PREFIX}/latest/" --endpoint-url "${R2_ENDPOINT}" --delete

if [ -n "${API_BASE_URL:-}" ] && [ -n "${RELEASE_PUBLISH_SECRET:-}" ]; then
  export TAG_NAME VERSION R2_PREFIX="$PREFIX"
  python3 - <<'PY' > "$DIST_DIR/release_payload.json"
import json, os, pathlib

dist_dir = pathlib.Path("dist-release")
checksums = {}
cs_file = dist_dir / "checksums.txt"
if cs_file.exists():
    for line in cs_file.read_text().splitlines():
        parts = line.strip().split()
        if len(parts) >= 2:
            checksums[parts[-1].lstrip("./")] = parts[0]

prefix = os.environ.get("R2_PREFIX", "db").strip("/")
tag = os.environ["TAG_NAME"]
version = os.environ["VERSION"]
public_base = (os.environ.get("R2_PUBLIC_BASE_URL", "").strip() or "https://download.kodahq.cloud").rstrip("/")

downloads = []
for p in sorted(dist_dir.iterdir()):
    if not p.is_file() or p.name in ("checksums.txt", "release_payload.json"):
        continue
    name = p.name
    lower = name.lower()
    if lower.endswith(".deb"):
        platform, arch, pkg = "linux", "arm64" if "arm64" in lower else "x64", "deb"
    elif lower.endswith(".rpm"):
        platform, arch, pkg = "linux", "arm64" if "aarch64" in lower or "arm64" in lower else "x64", "rpm"
    elif lower.endswith(".appimage"):
        platform, arch, pkg = "linux", "arm64" if "arm64" in lower else "x64", "appimage"
    elif lower.endswith(".exe"):
        platform, arch, pkg = "windows", "arm64" if "arm64" in lower else "x64", "exe"
    elif lower.endswith(".msi"):
        platform, arch, pkg = "windows", "arm64" if "arm64" in lower else "x64", "msi"
    elif lower.endswith(".dmg"):
        platform, pkg = "macos", "dmg"
        arch = "arm64" if "arm64" in lower else ("x64" if any(x in lower for x in ("amd64", "x64", "x86_64")) else "universal")
    else:
        continue

    obj_key = f"{prefix}/{tag}/{name}" if prefix else f"{tag}/{name}"
    url = f"{public_base}/{obj_key}" if public_base else obj_key
    downloads.append({
        "platform": platform,
        "arch": arch,
        "package_type": pkg,
        "file_name": name,
        "download_url": url,
        "file_size_bytes": p.stat().st_size,
        "checksum_sha256": checksums.get(name, ""),
    })

payload = {
    "product": "db",
    "version": version,
    "title": f"Koda DB v{version}",
    "changelog": os.environ.get("RELEASE_CHANGELOG", "").strip() or f"Release v{version}",
    "is_latest": True,
    "downloads": downloads,
}
print(json.dumps(payload))
PY

  curl -fsS -X POST "${API_BASE_URL%/}/v1/platform/releases/publish" \
    -H "Content-Type: application/json" \
    -H "X-Release-Secret: ${RELEASE_PUBLISH_SECRET}" \
    --data-binary @"$DIST_DIR/release_payload.json"
  echo ""
  echo "==> Published Koda DB v${VERSION} to ${API_BASE_URL%/}/v1/platform/releases/publish"
else
  echo "Skipping API release publish: API_BASE_URL or RELEASE_PUBLISH_SECRET not set."
fi
