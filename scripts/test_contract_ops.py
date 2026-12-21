import hashlib
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

import verify_deployed_contracts
import verify_reproducible_wasm
from stellar_environment import load_config, load_environment


class DeployedContractVerificationTests(unittest.TestCase):
    def setUp(self):
        self.contract_id = "C" + "A" * 55
        self.admin = "G" + "B" * 55
        self.environment = {
            "network": {
                "rpc-url": "https://rpc.invalid",
                "network-passphrase": "test passphrase",
            },
            "contracts": {
                "revenue_split": {
                    "id": self.contract_id,
                    "version": "1.0.0",
                    "admin": self.admin,
                    "paused": False,
                }
            },
        }

    def test_checks_expected_getters_using_read_only_calls(self):
        responses = {
            "name": "revenue_split",
            "version": "1.0.0",
            "get_admin": self.admin,
            "is_paused": "false",
        }
        calls = []

        def fake_run(command, **kwargs):
            calls.append(command)
            self.assertEqual(command[command.index("--send") + 1], "no")
            return SimpleNamespace(
                returncode=0,
                stdout=responses[command[-1]],
                stderr="",
            )

        with patch.object(verify_deployed_contracts.subprocess, "run", side_effect=fake_run):
            rows = verify_deployed_contracts.verify_environment(
                self.environment, "test-account"
            )

        self.assertEqual([row[2] for row in rows], ["PASS"] * 4)
        self.assertEqual(len(calls), 4)

    def test_reports_mismatched_deployed_version(self):
        responses = {
            "name": "revenue_split",
            "version": "0.9.0",
            "get_admin": self.admin,
            "is_paused": "false",
        }

        with patch.object(
            verify_deployed_contracts.subprocess,
            "run",
            side_effect=lambda command, **kwargs: SimpleNamespace(
                returncode=0,
                stdout=responses[command[-1]],
                stderr="",
            ),
        ):
            rows = verify_deployed_contracts.verify_environment(
                self.environment, "test-account"
            )

        self.assertEqual(rows[1][1:3], ("version", "FAIL"))

    def test_rejects_invalid_contract_ids_without_rpc_calls(self):
        self.environment["contracts"]["revenue_split"]["id"] = "placeholder"

        with patch.object(
            verify_deployed_contracts.subprocess,
            "run",
            side_effect=AssertionError("invalid IDs must not trigger RPC calls"),
        ):
            rows = verify_deployed_contracts.verify_environment(
                self.environment, "test-account"
            )

        self.assertEqual(rows[0][1:3], ("contract_id", "FAIL"))


class ReproducibleWasmTests(unittest.TestCase):
    def test_loads_staging_contracts_from_environments_toml(self):
        root = Path(__file__).resolve().parents[1]
        config = load_config(root / "environments.toml")
        staging = load_environment(config, "staging")
        self.assertIn("vesting_escrow", staging["contracts"])
        self.assertEqual(staging["network"]["network-passphrase"], "Test SDF Network ; September 2015")

    def test_hashes_local_and_on_chain_wasm(self):
        contents = b"contract wasm fixture"
        expected = hashlib.sha256(contents).hexdigest()
        with tempfile.TemporaryDirectory() as temp_dir:
            wasm_path = Path(temp_dir) / "fixture.wasm"
            wasm_path.write_bytes(contents)
            self.assertEqual(verify_reproducible_wasm.local_hash(wasm_path), expected)

        with patch.object(
            verify_reproducible_wasm,
            "run_command",
            return_value="SHA-256: {}".format(expected),
        ):
            actual = verify_reproducible_wasm.on_chain_hash(
                "C" + "A" * 55,
                {
                    "rpc-url": "https://rpc.invalid",
                    "network-passphrase": "test passphrase",
                },
                {},
            )
        self.assertEqual(actual, expected)


if __name__ == "__main__":
    unittest.main()
