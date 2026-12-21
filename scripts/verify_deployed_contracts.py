#!/usr/bin/env python3
"""Verify configured deployed contracts using their read-only public getters."""

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from stellar_environment import load_config, load_environment


CONTRACTS_WITH_ADMIN = {
    "asset_path_payment",
    "bulk_payment",
    "cross_asset_payment",
    "milestone_escrow",
    "orgusd",
    "revenue_split",
    "vesting_escrow",
}
PAUSABLE_CONTRACTS = {
    "asset_path_payment",
    "bulk_payment",
    "cross_asset_payment",
    "milestone_escrow",
    "revenue_split",
    "vesting_escrow",
}
CONTRACT_ID_PATTERN = re.compile(r"^C[A-Z2-7]{55}$")
SOURCE_ALIAS_PATTERN = re.compile(r"^[A-Za-z0-9_-]+$")
SOURCE_SECRET_PATTERN = re.compile(r"^S[A-Z2-7]{55}$")


def normalize_output(output: str) -> str:
    value = output.strip()
    if len(value) >= 2 and value[0] == '"' and value[-1] == '"':
        return value[1:-1]
    return value


def invoke_getter(
    contract_id: str,
    function: str,
    environment: Dict[str, Any],
    source_account: str,
) -> Tuple[bool, str]:
    command = [
        "stellar",
        "contract",
        "invoke",
        "--rpc-url",
        environment["network"]["rpc-url"],
        "--network-passphrase",
        environment["network"]["network-passphrase"],
        "--source-account",
        source_account,
        "--contract-id",
        contract_id,
        "--send",
        "no",
        "--",
        function,
    ]
    try:
        result = subprocess.run(command, capture_output=True, text=True, check=False)
    except OSError as error:
        return False, "could not run stellar CLI: {}".format(error)

    if result.returncode != 0:
        detail = result.stderr.strip() or result.stdout.strip() or "stellar CLI returned an error"
        detail = detail.replace(environment["network"]["rpc-url"], "<configured RPC URL>")
        return False, detail
    value = normalize_output(result.stdout)
    if not value:
        return False, "getter returned no value"
    return True, value


def record_check(
    rows: List[Tuple[str, str, str, str]],
    contract: str,
    contract_id: str,
    function: str,
    environment: Dict[str, Any],
    source_account: str,
    expected: Optional[str] = None,
    boolean: bool = False,
) -> None:
    success, value = invoke_getter(contract_id, function, environment, source_account)
    if not success:
        rows.append((contract, function, "FAIL", value))
        return

    if boolean:
        normalized = value.lower()
        if normalized not in ("true", "false"):
            rows.append((contract, function, "FAIL", "expected true/false, got {}".format(value)))
            return
        value = normalized

    if expected is not None and value != expected:
        rows.append(
            (contract, function, "FAIL", "expected {}, got {}".format(expected, value))
        )
        return
    rows.append((contract, function, "PASS", value))


def default_source_account(environment: Dict[str, Any]) -> Optional[str]:
    for account in environment.get("accounts", []):
        if isinstance(account, dict) and account.get("default") is True:
            name = account.get("name")
            return name if isinstance(name, str) else None
    return None


def verify_environment(
    environment: Dict[str, Any], source_account: str
) -> List[Tuple[str, str, str, str]]:
    rows: List[Tuple[str, str, str, str]] = []
    configured_contracts = environment["contracts"]
    contracts_with_ids = [
        (name, value)
        for name, value in configured_contracts.items()
        if isinstance(value, dict) and "id" in value
    ]

    if not contracts_with_ids:
        raise ValueError("no contract IDs are configured for this environment")

    for name, config in sorted(contracts_with_ids):
        contract_id = config["id"]
        if not isinstance(contract_id, str) or not CONTRACT_ID_PATTERN.fullmatch(contract_id):
            rows.append((name, "contract_id", "FAIL", "invalid contract ID: {}".format(contract_id)))
            continue

        record_check(
            rows,
            name,
            contract_id,
            "name",
            environment,
            source_account,
            expected=name,
        )

        version = config.get("version")
        record_check(
            rows,
            name,
            contract_id,
            "version",
            environment,
            source_account,
            expected=str(version) if version is not None else None,
        )

        if name in CONTRACTS_WITH_ADMIN:
            admin = config.get("admin")
            record_check(
                rows,
                name,
                contract_id,
                "get_admin",
                environment,
                source_account,
                expected=admin if isinstance(admin, str) else None,
            )

        if name in PAUSABLE_CONTRACTS:
            paused = config.get("paused")
            expected_paused = str(paused).lower() if isinstance(paused, bool) else None
            record_check(
                rows,
                name,
                contract_id,
                "is_paused",
                environment,
                source_account,
                expected=expected_paused,
                boolean=True,
            )

    return rows


def print_results(rows: List[Tuple[str, str, str, str]]) -> None:
    print("| Contract | Check | Result | Details |")
    print("|---|---|---|---|")
    for contract, check, result, detail in rows:
        safe_detail = detail.replace("|", "\\|").replace("\n", " ")
        print("| {} | {} | {} | {} |".format(contract, check, result, safe_detail))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--environment",
        default="staging",
        help="environment table in environments.toml (default: staging)",
    )
    parser.add_argument(
        "--config",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "environments.toml",
        help="path to environments.toml",
    )
    parser.add_argument(
        "--source-account",
        default=os.environ.get("STELLAR_ACCOUNT"),
        help="Stellar CLI identity or public account address (defaults to the environment's default account)",
    )
    args = parser.parse_args()

    try:
        config = load_config(args.config)
        environment = load_environment(config, args.environment)
        source_account = args.source_account or default_source_account(environment)
        if not source_account:
            raise ValueError("provide --source-account or configure a default environment account")
        if SOURCE_SECRET_PATTERN.fullmatch(source_account) or not (
            SOURCE_ALIAS_PATTERN.fullmatch(source_account)
            or re.fullmatch(r"[GM][A-Z2-7]{55}", source_account)
        ):
            raise ValueError("source account must be an identity name or public address, not a secret")

        rows = verify_environment(environment, source_account)
    except (OSError, RuntimeError, ValueError) as error:
        print("error: {}".format(error), file=sys.stderr)
        return 2

    print_results(rows)
    return 1 if any(row[2] == "FAIL" for row in rows) else 0


if __name__ == "__main__":
    sys.exit(main())
