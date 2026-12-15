#!/bin/sh
set -eu
cd "$(dirname "$0")"
work=${1:-"$(mktemp -d)"}
mkdir -p "$work"
work=$(cd "$work" && pwd -P)
src=Shtrih.swiftpm
swiftc -frontend -parse "$src/Package.swift"
swiftc -frontend -parse "$src/Site.swift" "$src/InkCore.swift" "$src/InkSurface.swift" \
    "$src/ClassroomBrowser.swift" "$src/ShtrihApp.swift"
swiftc -module-cache-path "$work" "$src/Site.swift" Check.swift -o "$work/check"
"$work/check"
if [ "$(uname -s)" = Darwin ]; then
    swiftc -swift-version 5 -parse-as-library -module-cache-path "$work" \
        "$src/Site.swift" "$src/InkCore.swift" InkCheck.swift -o "$work/ink-check"
    "$work/ink-check" "$work/strokes.json"
    swiftc -swift-version 5 -module-cache-path "$work" -typecheck \
        "$src/Site.swift" "$src/InkCore.swift" "$src/ClassroomBrowser.swift"
    echo 'OK · Проверка типов общего кода PencilKit и WebKit под macOS'
    if sdk=$(xcrun --sdk iphoneos --show-sdk-path 2>/dev/null); then
        xcrun --sdk iphoneos swiftc -swift-version 5 -module-cache-path "$work" \
            -target arm64-apple-ios17.5 -sdk "$sdk" -typecheck \
            "$src/Site.swift" "$src/InkCore.swift" "$src/InkSurface.swift" \
            "$src/ClassroomBrowser.swift" "$src/ShtrihApp.swift"
        echo 'OK · PencilKit, UIKit и SwiftUI с iOS SDK'
    else
        echo 'iOS SDK недоступен. Сборка приложения и проверка на iPad остаются отдельным шагом.'
    fi
fi
