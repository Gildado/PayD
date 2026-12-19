#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
# pause_drill.sh — Practise the emergency pause on a set of PayD contracts.
#
# Pauses every listed contract, verifies `is_paused` on-chain, unpauses them
# again and verifies that too. Prints a Markdown results table.
#
# Usage:
#   ./scripts/pause_drill.sh --source-account drill-admin \
#       --contract bulk_payment=C... --contract revenue_split=C... --dry-run
#   ./scripts/pause_drill.sh --source-account drill-admin --contracts-file drill.env
#   ./scripts/pause_drill.sh --action status --source-account me --contracts-file drill.env
#
# Options:
#   --action <drill|pause|unpause|status>   Default: drill (pause, then unpause)
#   --contract <name=CONTRACT_ID>           Repeatable
#   --contracts-file <path>                 One name=CONTRACT_ID per line, # comments
#   --source-account <identity>             Stellar CLI identity of the contract admin
#   --network <name>                        testnet (default), futurenet, local, standalone
#   --report <path>                         Also write the results table to a file
#   --dry-run                               Print the commands; never touch the network
#   -h, --help                              Show this help
#
# Exit code:
#   0 — every contract reached the expected state
#   1 — at least one contract did not (the rest are still processed)
#   2 — bad arguments, or the pre-flight check failed; nothing was changed
#
# Environment:
#   PAUSE_DRILL_TX_ATTEMPTS     set_paused submissions before giving up (default 3)
#   PAUSE_DRILL_READ_ATTEMPTS   is_paused reads before giving up (default 5)
#   PAUSE_DRILL_READ_DELAY      seconds between those reads (default 2)
# ──────────────────────────────────────────────────────────────────────────────
set -uo pipefail

# Contracts exposing `set_paused(paused: bool)` and `is_paused() -> bool`.
PAUSABLE_CONTRACTS=(
    asset_path_payment
    bulk_payment
    cross_asset_payment
    milestone_escrow
    revenue_split
    vesting_escrow
)

ACTION="drill"
NETWORK="testnet"
SOURCE_ACCOUNT=""
REPORT_FILE=""
DRY_RUN=false
TX_ATTEMPTS="${PAUSE_DRILL_TX_ATTEMPTS:-3}"
READ_ATTEMPTS="${PAUSE_DRILL_READ_ATTEMPTS:-5}"
READ_DELAY="${PAUSE_DRILL_READ_DELAY:-2}"

NAMES=()
IDS=()
ROWS=()
FAILURES=0
# Indexes of contracts this run has tried to pause and not yet seen unpaused.
OUTSTANDING=()

usage() { awk 'NR > 2 && /^# ─/ { exit } NR > 2 { sub(/^# ?/, ""); print }' "$0"; }

die() {
    echo "error: $*" >&2
    exit 2
}

log() { echo "$*" >&2; }

is_pausable() {
    local candidate
    for candidate in "${PAUSABLE_CONTRACTS[@]}"; do
        [[ "$candidate" == "$1" ]] && return 0
    done
    return 1
}

add_contract() {
    local entry="$1" name id existing
    [[ "$entry" == *=* ]] || die "expected name=CONTRACT_ID, got '$entry'"
    name="${entry%%=*}"
    id="${entry#*=}"
    is_pausable "$name" ||
        die "'$name' has no set_paused entrypoint (pausable: ${PAUSABLE_CONTRACTS[*]})"
    [[ "$id" =~ ^C[A-Z2-7]{55}$ ]] || die "'$id' is not a valid contract ID for $name"
    for existing in ${IDS[@]+"${IDS[@]}"}; do
        [[ "$existing" != "$id" ]] || die "contract ID $id is listed twice"
    done
    NAMES+=("$name")
    IDS+=("$id")
}

load_contracts_file() {
    local line
    [[ -r "$1" ]] || die "cannot read contracts file '$1'"
    while IFS= read -r line || [[ -n "$line" ]]; do
        line="${line%%#*}"
        line="${line//[[:space:]]/}"
        [[ -z "$line" ]] || add_contract "$line"
    done <"$1"
}

# invoke <contract-id> <send: yes|no> <function> [args...]
invoke() {
    local id="$1" send="$2"
    shift 2
    local cmd=(stellar contract invoke --network "$NETWORK" --source-account "$SOURCE_ACCOUNT"
        --id "$id" --send "$send" -- "$@")
    if $DRY_RUN; then
        echo "[dry-run] ${cmd[*]}" >&2
        return 0
    fi
    "${cmd[@]}"
}

read_paused() { invoke "$1" no is_paused 2>/dev/null | tr -d '[:space:]'; }

# Like read_paused, but retries until the contract returns a readable flag.
read_paused_retrying() {
    local attempt state=""
    for ((attempt = 1; attempt <= READ_ATTEMPTS; attempt++)); do
        state="$(read_paused "$1")"
        [[ "$state" == true || "$state" == false ]] && break
        ((attempt < READ_ATTEMPTS)) && sleep "$READ_DELAY"
    done
    echo "$state"
}

# An RPC node can lag a ledger behind the one that accepted the transaction.
wait_for_state() {
    local id="$1" expected="$2" attempt
    for ((attempt = 1; attempt <= READ_ATTEMPTS; attempt++)); do
        [[ "$(read_paused "$id")" == "$expected" ]] && return 0
        ((attempt < READ_ATTEMPTS)) && sleep "$READ_DELAY"
    done
    return 1
}

# set_state <index> <true|false>
set_state() {
    local index="$1" paused="$2"
    local name="${NAMES[$1]}" id="${IDS[$1]}"
    local step="pause" started result attempt
    [[ "$paused" == true ]] || step="unpause"
    started=$SECONDS

    log "→ $step $name ($id)"
    if $DRY_RUN; then
        invoke "$id" yes set_paused --paused "$paused"
        invoke "$id" no is_paused
        ROWS+=("| \`$name\` | \`$id\` | $step | dry-run | - |")
        return 0
    fi

    # The CLI can report a timeout for a transaction that still lands, so the
    # on-chain flag decides. set_paused is idempotent, which makes retries safe.
    result="FAIL"
    for ((attempt = 1; attempt <= TX_ATTEMPTS; attempt++)); do
        invoke "$id" yes set_paused --paused "$paused" >/dev/null ||
            log "  attempt $attempt/$TX_ATTEMPTS: transaction not confirmed, checking is_paused"
        if wait_for_state "$id" "$paused"; then
            result="PASS"
            ((attempt == 1)) || result="PASS (attempt $attempt)"
            break
        fi
    done
    ROWS+=("| \`$name\` | \`$id\` | $step | $result | $((SECONDS - started)) |")
    [[ "$result" == PASS* ]] && return 0
    log "  FAIL: is_paused is not $paused after $TX_ATTEMPTS attempts"
    FAILURES=$((FAILURES + 1))
    return 1
}

# Every contract must be readable and unpaused before a drill starts, so a drill
# can never lift a pause that somebody put in place for a real incident.
preflight() {
    local index state
    for index in "${!IDS[@]}"; do
        if $DRY_RUN; then
            invoke "${IDS[$index]}" no is_paused
            continue
        fi
        state="$(read_paused_retrying "${IDS[$index]}")"
        case "$state" in
            false) ;;
            true) die "${NAMES[$index]} is already paused; refusing to drill over a live pause" ;;
            *) die "cannot read is_paused from ${NAMES[$index]} (${IDS[$index]}) on $NETWORK" ;;
        esac
    done
}

report() {
    local row
    echo "| Contract | Contract ID | Step | Result | Seconds |"
    echo "|---|---|---|---|---|"
    for row in ${ROWS[@]+"${ROWS[@]}"}; do echo "$row"; done
}

warn_outstanding() {
    local index
    ((${#OUTSTANDING[@]} > 0)) || return 0
    log ""
    log "WARNING: these contracts may still be PAUSED. Unpause them with --action unpause:"
    for index in "${OUTSTANDING[@]}"; do log "  --contract ${NAMES[$index]}=${IDS[$index]}"; done
}

while (($# > 0)); do
    case "$1" in
        --action | --contract | --contracts-file | --source-account | --network | --report)
            (($# >= 2)) || die "$1 needs a value"
            ;;
    esac
    case "$1" in
        --action) ACTION="$2"; shift 2 ;;
        --contract) add_contract "$2"; shift 2 ;;
        --contracts-file) load_contracts_file "$2"; shift 2 ;;
        --source-account) SOURCE_ACCOUNT="$2"; shift 2 ;;
        --network) NETWORK="$2"; shift 2 ;;
        --report) REPORT_FILE="$2"; shift 2 ;;
        --dry-run) DRY_RUN=true; shift ;;
        -h | --help) usage; exit 0 ;;
        *) die "unknown option '$1' (see --help)" ;;
    esac
done

case "$ACTION" in
    drill | pause | unpause | status) ;;
    *) die "unknown action '$ACTION'" ;;
esac
case "$NETWORK" in
    testnet | futurenet | local | standalone) ;;
    *) die "network '$NETWORK' is not a test network; for a real incident follow contracts/MAINNET_DEPLOYMENT_RUNBOOK.md" ;;
esac
((${#IDS[@]} > 0)) || die "no contracts given; use --contract or --contracts-file"
[[ -n "$SOURCE_ACCOUNT" ]] || die "--source-account is required"
# Commands are echoed and end up in drill records, so never accept raw secrets.
[[ "$SOURCE_ACCOUNT" =~ ^[A-Za-z0-9_-]+$ && ! "$SOURCE_ACCOUNT" =~ ^S[A-Z2-7]{55}$ ]] ||
    die "--source-account must be a Stellar CLI identity name, not a secret key or seed phrase"
$DRY_RUN || command -v stellar >/dev/null || die "the stellar CLI is not installed"

trap warn_outstanding EXIT
trap 'exit 130' INT TERM

log "Pause drill: action=$ACTION network=$NETWORK contracts=${#IDS[@]} dry-run=$DRY_RUN"

case "$ACTION" in
    status)
        for index in "${!IDS[@]}"; do
            if $DRY_RUN; then
                invoke "${IDS[$index]}" no is_paused
                state="dry-run"
            else
                state="$(read_paused_retrying "${IDS[$index]}")"
                if [[ "$state" != true && "$state" != false ]]; then
                    state="FAIL (unreadable)"
                    FAILURES=$((FAILURES + 1))
                else
                    state="paused=$state"
                fi
            fi
            ROWS+=("| \`${NAMES[$index]}\` | \`${IDS[$index]}\` | status | $state | - |")
        done
        ;;
    pause)
        for index in "${!IDS[@]}"; do set_state "$index" true || true; done
        ;;
    unpause)
        for index in "${!IDS[@]}"; do set_state "$index" false || true; done
        ;;
    drill)
        preflight
        for index in "${!IDS[@]}"; do
            $DRY_RUN || OUTSTANDING+=("$index")
            set_state "$index" true || true
        done
        # Unpause everything we touched, including contracts whose pause looked
        # like it failed: the transaction may have landed after we gave up.
        STILL_PAUSED=()
        for index in "${!IDS[@]}"; do
            set_state "$index" false || STILL_PAUSED+=("$index")
        done
        OUTSTANDING=(${STILL_PAUSED[@]+"${STILL_PAUSED[@]}"})
        ;;
esac

report
if [[ -n "$REPORT_FILE" ]]; then
    report >"$REPORT_FILE" || { log "could not write $REPORT_FILE"; exit 1; }
fi
((FAILURES == 0)) || exit 1
