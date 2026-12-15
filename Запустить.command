#!/bin/zsh
# Запуск «Штриха» на macOS. Ничего не устанавливает в системные каталоги.
set -euo pipefail
cd -- "${0:A:h}"
umask 077
export NEXT_TELEMETRY_DISABLED=1
export npm_config_fund=false
export npm_config_cache="$PWD/.runtime/npm-cache"
export PRISMA_HIDE_UPDATE_MESSAGE=1

case "$(uname -m)" in
  arm64) platform=darwin-arm64
    checksum=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
  x86_64) platform=darwin-x64
    checksum=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  *) echo "Для этой платформы запустите проект через npm по README.md."; exit 1 ;;
esac
runtime="node-v24.24.0-$platform"
if [[ -x "$PWD/.runtime/$runtime/bin/node" ]]; then
  export PATH="$PWD/.runtime/$runtime/bin:$PATH"
elif ! command -v node >/dev/null || ! command -v npm >/dev/null || [[ "$(node -p "process.versions.node.split('.')[0]")" != 24 ]]; then
  echo "Загружаю Node.js 24.24.0 в каталог .runtime проекта…"
  mkdir -p .runtime
  archive=".runtime/$runtime.tar.gz"
  curl --fail --show-error --location --retry 2 --proto '=https' --proto-redir '=https' \
    "https://nodejs.org/dist/v24.24.0/$runtime.tar.gz" --output "$archive"
  echo "$checksum  $archive" | shasum -a 256 -c -
  tar -xzf "$archive" -C .runtime
  export PATH="$PWD/.runtime/$runtime/bin:$PATH"
fi

if [[ ! -x node_modules/.bin/next || ! -x node_modules/.bin/tsx ]]; then
  echo "Устанавливаю зависимости проекта по package-lock.json…"
  npm ci --no-audit
fi
if node --import dotenv/config --input-type=module -e '
  const url = "http://127.0.0.1:"+(process.env.PORT || 3000);
  try{
    const response = await fetch(url+"/api/health",{redirect:"error",signal:AbortSignal.timeout(1800)});
    const data=await response.json();
    if(data.service!=="shtrih" || !data.ok)process.exit(1);
    console.log("Штрих уже запущен. Откройте "+url);
  }catch{process.exit(1)}
'; then
  exit 0
fi
if [[ ! -f .next/BUILD_ID || ! -f generated/prisma/client.ts ]]; then
  echo "Собираю приложение…"
  npm run build
fi
echo "Оставьте это окно открытым во время занятия. Для остановки нажмите Ctrl+C."
exec node --import tsx server/main.ts

