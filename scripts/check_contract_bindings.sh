#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
WASM_DIR="$PROJECT_ROOT/target/wasm32-unknown-unknown/release"
OUTPUT_DIR="$PROJECT_ROOT/contracts/bindings"
CONTRACTS=(
    bulk_payment
    cross_asset_payment
    milestone_escrow
    orgusd
    revenue_split
    vesting_escrow
    asset_path_payment
    smart_wallet
)

MODE="${1:---check}"
if [[ "$MODE" != "--check" && "$MODE" != "--write" ]]; then
    echo "Usage: $0 [--check|--write]" >&2
    exit 2
fi
if ! command -v stellar >/dev/null 2>&1; then
    echo "The Stellar CLI is required to generate contract bindings." >&2
    exit 1
fi

TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

for contract in "${CONTRACTS[@]}"; do
    wasm="$WASM_DIR/$contract.wasm"
    if [[ ! -f "$wasm" ]]; then
        echo "Missing built WASM: $wasm" >&2
        exit 1
    fi

    if [[ "$MODE" == "--write" ]]; then
        destination="$OUTPUT_DIR/$contract"
    else
        destination="$TEMP_DIR/$contract"
    fi
    stellar contract bindings typescript \
        --wasm "$wasm" \
        --output-dir "$destination" \
        --overwrite
done

if [[ "$MODE" == "--write" ]]; then
    echo "Generated TypeScript bindings in contracts/bindings/."
    exit 0
fi

for contract in "${CONTRACTS[@]}"; do
    committed="$OUTPUT_DIR/$contract"
    if [[ ! -d "$committed" ]]; then
        echo "Missing committed bindings for $contract; run $0 --write." >&2
        exit 1
    fi
    if ! diff -ru "$committed" "$TEMP_DIR/$contract"; then
        echo "Bindings for $contract are stale; run $0 --write and commit the result." >&2
        exit 1
    fi
done

echo "Generated TypeScript bindings match the built WASM specs."
