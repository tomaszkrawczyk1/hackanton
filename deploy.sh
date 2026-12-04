#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
host=srv@srv
url=https://dashboard.zxcvbnms.dev
build_dir=$(mktemp -d)
upload=
cleanup() {
    rm -rf -- "$build_dir"
    if [[ -n "$upload" ]]; then
        ssh "$host" "rm -f -- '$upload'" || true
    fi
}
trap cleanup EXIT

(cd web && npm run build)
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o "$build_dir/domownik" .

upload=$(ssh "$host" 'mktemp "$HOME/domownik/.domownik.XXXXXXXX"')
scp "$build_dir/domownik" "$host:$upload"
ssh "$host" bash -se -- "$upload" <<'REMOTE'
chmod 0755 "$1"
mv -f -- "$1" "$HOME/domownik/domownik"
systemctl --user restart domownik.service
curl -fsS --noproxy '*' --retry 10 --retry-connrefused --retry-delay 1 \
    --max-time 5 http://127.0.0.1:8797/ -o /dev/null
systemctl --user is-active --quiet domownik.service
REMOTE
upload=

curl -fsS --max-time 15 "$url/" -o "$build_dir/index.html"
if ! grep -Fq '<title>Domownik</title>' "$build_dir/index.html"; then
    echo "Nieoczekiwana strona pod $url/" >&2
    exit 1
fi
status=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$url/api/state")
if [[ "$status" != 401 ]]; then
    echo "Oczekiwano HTTP 401 z $url/api/state, otrzymano $status" >&2
    exit 1
fi
printf 'Domownik działa pod %s/ (API bez sesji: HTTP %s)\n' "$url" "$status"
