#!/usr/bin/env python3
"""Build a contract WASM twice in clean targets and compare it with chain."""

import argparse
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional

from stellar_environment import load_config, load_environment


CONTRACT_NAMES = (
    "asset_path_payment",
    "bulk_payment",
    "cross_asset_payment",
    "milestone_escrow",
    "orgusd",
    "revenue_split",
    "smart_wallet",
    "vesting_escrow",
)
CONTRACT_ID_PATTERN = re.compile(r"^C[A-Z2-7]{55}$")
PROJECT_ROOT = Path(__file__).resolve().parents[1]


def run_command(
    command: List[str],
    env: Dict[str, str],
    label: str,
    redact: Optional[str] = None,
) -> str:
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            env=env,
            cwd=PROJECT_ROOT,
            check=False,
        )
    except OSError as error:
        raise RuntimeError("could not run {}: {}".format(label, error)) from error

    if result.returncode != 0:
        detail = result.stderr.strip() or result.stdout.strip() or "command failed"
        if redact:
            detail = detail.replace(redact, "<configured RPC URL>")
        raise RuntimeError("{} failed: {}".format(label, detail))
    return result.stdout.strip()


def local_hash(wasm_path: Path) -> str:
    digest = hashlib.sha256()
    with wasm_path.open("rb") as wasm_file:
        for chunk in iter(lambda: wasm_file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def on_chain_hash(
    contract_id: str,
    network: Dict[str, Any],
    environment: Dict[str, str],
) -> str:
    output = run_command(
        [
            "stellar",
            "contract",
            "info",
            "hash",
            "--contract-id",
            contract_id,
            "--rpc-url",
            network["rpc-url"],
            "--network-passphrase",
            network["network-passphrase"],
        ],
        environment,
        "reading the on-chain WASM hash",
        redact=network["rpc-url"],
    )
    hashes = re.findall(r"\b[0-9a-fA-F]{64}\b", output)
    if not hashes:
        raise RuntimeError("stellar CLI returned no SHA-256 hash: {}".format(output))
    return hashes[-1].lower()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--contract", required=True, choices=CONTRACT_NAMES)
    parser.add_argument("--environment", default="staging")
    parser.add_argument(
        "--config",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "environments.toml",
    )
    args = parser.parse_args()

    try:
        config = load_config(args.config)
        selected_environment = load_environment(config, args.environment)
        contract = selected_environment["contracts"].get(args.contract)
        if not isinstance(contract, dict) or not isinstance(contract.get("id"), str):
            raise ValueError(
                "no contract ID configured for {} in {}".format(args.contract, args.environment)
            )
        contract_id = contract["id"]
        if not CONTRACT_ID_PATTERN.fullmatch(contract_id):
            raise ValueError("invalid contract ID configured for {}".format(args.contract))
        if not shutil.which("cargo"):
            raise ValueError("cargo is required to build the contract")
        if not shutil.which("stellar"):
            raise ValueError("stellar CLI is required to read the on-chain hash")

        build_environment = os.environ.copy()
        build_environment["LC_ALL"] = "C"
        build_environment["TZ"] = "UTC"
        hashes = []
        with tempfile.TemporaryDirectory(prefix="payd-reproducible-wasm-") as temp_dir:
            for index in (1, 2):
                target_dir = Path(temp_dir) / "build-{}".format(index)
                run_command(
                    [
                        "cargo",
                        "build",
                        "--locked",
                        "--release",
                        "--target",
                        "wasm32-unknown-unknown",
                        "--package",
                        args.contract,
                        "--target-dir",
                        str(target_dir),
                    ],
                    build_environment,
                    "clean WASM build {}".format(index),
                )
                wasm_path = (
                    target_dir
                    / "wasm32-unknown-unknown"
                    / "release"
                    / "{}.wasm".format(args.contract)
                )
                if not wasm_path.is_file():
                    raise RuntimeError("build did not produce {}".format(wasm_path))
                hashes.append(local_hash(wasm_path))

            deployed_hash = on_chain_hash(
                contract_id,
                selected_environment["network"],
                build_environment,
            )

        print("Build 1 SHA-256: {}".format(hashes[0]))
        print("Build 2 SHA-256: {}".format(hashes[1]))
        print("On-chain SHA-256: {}".format(deployed_hash))
        if hashes[0] != hashes[1]:
            print("FAIL: clean builds are not reproducible", file=sys.stderr)
            return 1
        if hashes[0] != deployed_hash:
            print("FAIL: local build does not match the deployed WASM", file=sys.stderr)
            return 1
        print("PASS: both clean builds match the on-chain WASM")
        return 0
    except (OSError, RuntimeError, ValueError) as error:
        print("error: {}".format(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
