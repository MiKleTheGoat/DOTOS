#!/bin/sh
# macOS or POSIX shell. Install launcher only; never starts a container.
set -eu
umask 077
: "${HOME:?No home directory}"
case "$0" in /*) script=$0 ;; *) script=$PWD/$0 ;; esac
root=$(CDPATH= cd -P "$(dirname "$script")" && pwd -P)
case "$root" in *'
'*) printf '%s\n' 'A newline in the project path is not supported.' >&2; exit 1 ;; esac
[ -f "$root/compose.yaml" ] && [ -f "$root/cli/dotos" ] || { printf '%s\n' 'Extract the complete DOT OS archive first.' >&2; exit 1; }
bin="$HOME/.local/share/dotos/bin"
config="$HOME/.config/dotos"
mkdir -p "$bin" "$config"
cp "$root/cli/dotos" "$bin/dotos"
chmod 700 "$bin/dotos"
printf '%s\n' "$root" > "$config/project-dir"
case "${SHELL:-}" in
  */zsh) profile="${ZDOTDIR:-$HOME}/.zprofile" ;;
  */bash) profile="$HOME/.bash_profile"; for existing in .bash_profile .bash_login .profile; do
    if [ -f "$HOME/$existing" ]; then profile="$HOME/$existing"; break; fi
  done ;;
  */sh|*/dash) profile="$HOME/.profile" ;;
  *) profile='' ;;
esac
if [ -n "$profile" ]; then
  if ! grep -Fqx '# >>> dotos-local PATH >>>' "$profile" 2>/dev/null; then
    printf '\n%s\n%s\n%s\n' '# >>> dotos-local PATH >>>' 'export PATH="$HOME/.local/share/dotos/bin:$PATH"' '# <<< dotos-local PATH <<<' >> "$profile"
  fi
  printf 'PATH configured in %s; open a new login terminal.\n' "$profile"
else
  printf '%s\n' 'Add $HOME/.local/share/dotos/bin to PATH in your shell.'
fi
printf 'Installed: %s\nNow: "%s" start\n' "$bin/dotos" "$bin/dotos"
