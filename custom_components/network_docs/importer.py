"""Reads an import file. No Home Assistant imports, so it is easy to test."""

from __future__ import annotations

from typing import Any

import yaml

_KEEP = {"tag:yaml.org,2002:null", "tag:yaml.org,2002:merge"}


class _TextLoader(yaml.SafeLoader):
    """Leaves unquoted values as text. YAML would turn the MAC 11:22:33:44:55:16 into a number."""

    yaml_implicit_resolvers = {
        first: [(tag, pattern) for tag, pattern in resolvers if tag in _KEEP]
        for first, resolvers in yaml.SafeLoader.yaml_implicit_resolvers.items()
    }


def parse(text: str) -> Any:
    """Parse JSON or YAML. Raises ValueError if it is neither."""
    try:
        return yaml.load(text, Loader=_TextLoader)  # noqa: S506 - based on SafeLoader
    except (yaml.YAMLError, RecursionError) as err:
        raise ValueError("neither JSON nor YAML") from err
