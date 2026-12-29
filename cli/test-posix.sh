#!/bin/sh
# Dev-only fixture test; no real Docker, network, user home, or local service.
set -eu
case "$0" in /*) src=$0 ;; *) src=$PWD/$0 ;; esac
repo=$(CDPATH= cd -P "$(dirname "$src")/.." && pwd -P)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
root="$scratch/project with spaces"; HOME="$scratch/test home"; SHELL=/bin/zsh
export HOME SHELL
mkdir -p "$root/cli" "$scratch/mock tools" "$scratch/other cwd" "$HOME"
cp "$repo/install.sh" "$root/install.sh"; cp "$repo/cli/dotos" "$root/cli/dotos"; : > "$root/compose.yaml"
PATH="$scratch/mock tools:$PATH"; export PATH
cd "$scratch/other cwd"
sh "$root/install.sh"; sh "$root/install.sh"
[ "$(grep -Fc '# >>> dotos-local PATH >>>' "$HOME/.zprofile")" = 1 ]
. "$HOME/.zprofile"
[ "$(command -v dotos)" = "$HOME/.local/share/dotos/bin/dotos" ]
cat > "$scratch/mock tools/docker" <<'MOCK'
#!/bin/sh
set -eu
case "$*" in
  'compose version') exit 0 ;;
  'info') [ ! -f "$HOME/engine-off" ]; exit $? ;;
esac
project=$(cat "$HOME/.config/dotos/project-dir")
[ "$#" -ge 7 ] && [ "$1" = compose ] && [ "$2" = --project-name ] && [ "$3" = dotos-local ] && [ "$4" = --project-directory ] && [ "$5" = "$project" ] && [ "$6" = --file ] && [ "$7" = "$project/compose.yaml" ] || exit 42
shift 7
case "$*" in
  'ps --status running --quiet app') if [ -f "$HOME/running" ]; then echo abc; fi ;;
  'up --build --detach app') : > "$HOME/running" ;;
  'stop app') rm -f "$HOME/running" ;;
  *) exit 43 ;;
esac
MOCK
cat > "$scratch/mock tools/curl" <<'MOCK'
#!/bin/sh
set -eu
case "$*" in *http://127.0.0.1:4317/api/health) : ;; *) exit 1 ;; esac
if [ -f "$HOME/wrong-mode" ]; then echo '{"ok":true,"mode":"hosted"}'; else echo '{"ok":true,"mode":"local"}'; fi
MOCK
chmod +x "$scratch/mock tools/docker" "$scratch/mock tools/curl"
expect() { want=$1; shift; code=0; "$@" || code=$?; [ "$code" = "$want" ] || { echo "expected exit $want, got $code: $*" >&2; exit 1; }; }
expect 0 dotos --help; expect 2 dotos invalid; expect 3 dotos status
expect 0 dotos stop
expect 0 dotos start; expect 0 dotos status; expect 0 dotos start
: > "$HOME/wrong-mode"; expect 1 dotos status; rm "$HOME/wrong-mode"
expect 0 dotos stop; expect 0 dotos stop; expect 3 dotos status
: > "$HOME/engine-off"; expect 1 dotos start; rm "$HOME/engine-off"
mv "$root" "$scratch/moved project"; expect 1 dotos status
sh "$scratch/moved project/install.sh"; expect 0 dotos start; expect 0 dotos stop
printf '%s\n' 'PASS: installed POSIX launcher, spaced paths, unrelated cwd, statuses/repeat/health/move; Docker and HTTP mocked.'
