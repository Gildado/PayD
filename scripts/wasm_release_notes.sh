#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
# wasm_release_notes.sh — Print a Markdown table with the size and SHA-256 of
# every .wasm file in a directory. Used by .github/workflows/contract-release.yml
# for release notes, and can be run locally against downloaded release assets.
#
# Usage:
#   ./scripts/wasm_release_notes.sh <wasm-dir> [sums-file]
#
# When <sums-file> is given, a `sha256sum --check` compatible file is written too.
# ──────────────────────────────────────────────────────────────────────────────
set -euo pipefail

if (($# < 1 || $# > 2)); then
    echo "usage: $0 <wasm-dir> [sums-file]" >&2
    exit 2
fi

shopt -s nullglob
WASM_FILES=("$1"/*.wasm)
if ((${#WASM_FILES[@]} == 0)); then
    echo "error: no .wasm files found in '$1'" >&2
    exit 1
fi

SUMS=""
echo "## WASM artifacts"
echo
echo "| Artifact | Size (bytes) | SHA-256 |"
echo "|---|---:|---|"
for file in "${WASM_FILES[@]}"; do
    name="$(basename "$file")"
    if [[ ! -s "$file" ]]; then
        echo "error: $name is empty" >&2
        exit 1
    fi
    size="$(wc -c <"$file" | tr -d '[:space:]')"
    hash="$(sha256sum <"$file" | cut -d ' ' -f 1)"
    echo "| \`$name\` | $size | \`$hash\` |"
    SUMS+="$hash  $name"$'\n'
done

if (($# == 2)); then
    printf '%s' "$SUMS" >"$2"
fi
