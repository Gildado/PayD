"""Shared parsing helpers for scripts that read environments.toml."""

from pathlib import Path
from typing import Any, Dict


def load_config(path: Path) -> Dict[str, Any]:
    try:
        import tomllib
    except ModuleNotFoundError:
        try:
            import tomli as tomllib
        except ModuleNotFoundError as error:
            raise RuntimeError(
                "Python 3.11+ is required, or install tomli for older Python versions"
            ) from error

    with path.open("rb") as config_file:
        return tomllib.load(config_file)


def load_environment(config: Dict[str, Any], name: str) -> Dict[str, Any]:
    environment = config.get(name)
    if not isinstance(environment, dict):
        raise ValueError("environment '{}' is missing from environments.toml".format(name))

    network = environment.get("network")
    if not isinstance(network, dict):
        raise ValueError("[{}.network] is missing from environments.toml".format(name))

    for key in ("rpc-url", "network-passphrase"):
        if not isinstance(network.get(key), str) or not network[key].strip():
            raise ValueError("[{}.network] must define {}".format(name, key))

    contracts = environment.get("contracts", {})
    if not isinstance(contracts, dict):
        raise ValueError("[{}.contracts] must be a table".format(name))
    accounts = environment.get("accounts", [])
    if not isinstance(accounts, list):
        raise ValueError("[{}.accounts] must be an array of tables".format(name))

    return {
        "network": network,
        "accounts": accounts,
        "contracts": contracts,
    }
