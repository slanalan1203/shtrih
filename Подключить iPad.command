#!/bin/zsh
set -euo pipefail
cd -- "${0:A:h}"
umask 077
runtime="$PWD/.runtime/node-v24.24.0-darwin-$(uname -m)/bin"
if [[ -x "$runtime/node" ]]; then
  export PATH="$runtime:$PATH"
fi
if ! command -v node >/dev/null || [[ ! -x node_modules/.bin/tsx ]]; then
  echo "Сначала выполните «Запустить.command» в этой же папке."
  exit 1
fi
echo "Будет открыт временный доступ из домашней сети по HTTPS. Используйте только свою доверенную сеть."
exec node --import tsx scripts/ipad/start.ts
