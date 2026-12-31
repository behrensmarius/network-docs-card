"""Compares the ports of a switch with the documentation. No Home Assistant imports, so it is easy to test."""

from __future__ import annotations

from datetime import datetime
import re
from typing import Any

DIFF = "diff"  # Switch and documentation contradict each other.
HINT = "hint"  # The documentation is too incomplete to tell.


def parse_ports(text: str) -> list[int] | None:
    """Read "5", "Port 5" or "9, 10". None if there is no port number to compare with."""
    ports = []
    for part in re.split(r"[,;+&]", text):
        if not (match := re.fullmatch(r"(?:port\s*)?0*(\d{1,3})", part.strip(), re.IGNORECASE)):
            return None
        ports.append(int(match[1]))
    return ports


def _names(names: list[str]) -> str:
    return ", ".join(f"„{name}“" for name in names)


def _online_since(status: dict[str, Any] | None, changed: datetime | None) -> bool:
    """True if the device answered after the port lost its link, so it must be plugged in elsewhere."""
    if not status or not status["online"] or not status["last_seen"] or changed is None:
        return False
    return datetime.fromisoformat(status["last_seen"]) > changed


def compare(switch: dict[str, Any], data: dict[str, list], status: dict[str, dict], live: dict[int, dict]) -> dict[str, list]:
    """Assign the documented devices to the live ports and list what does not match."""
    vlans = {n["id"]: n["vlan"] for n in data["networks"]}
    ports = {number: {**port, "port": number, "devices": [], "uplink": False} for number, port in sorted(live.items())}
    findings: list[dict[str, Any]] = []
    unassigned: list[str] = []

    def add(kind: str, port: int | None, text: str) -> None:
        findings.append({"kind": kind, "port": port, "text": text})

    def assign(name: str, text: str) -> list[dict]:
        """Return the ports that a documented port text stands for."""
        numbers = parse_ports(text) if text else None
        if numbers is None:
            unassigned.append(name)
            if text:
                add(HINT, None, f"„{name}“: Den Port „{text}“ kann ich keiner Nummer zuordnen")
            return []
        for number in numbers:
            if number not in ports:
                add(DIFF, None, f"„{name}“ ist an Port {number} eingetragen, den hat der Switch nicht")
        return [ports[number] for number in numbers if number in ports]

    if switch["uplink"]:
        above = next(d["name"] for d in data["devices"] if d["id"] == switch["uplink"])
        own = assign(f"{above} (eigener Port)", switch["uplink_port"])
        for port in own:
            port["uplink"] = True
        if own and all(p["link"] is False for p in own):
            add(DIFF, own[0]["port"], f"Hier geht es laut Eintrag zu „{above}“, der Port hat aber keine Verbindung")

    for dev in data["devices"]:
        if dev["uplink"] != switch["id"]:
            continue
        own = assign(dev["name"], dev["port"])
        for port in own:
            port["devices"].append(dev["id"])
            vlan = vlans.get(dev["network"])
            if port["enabled"] is False:
                add(DIFF, port["port"], f"Der Port ist abgeschaltet, eingetragen ist „{dev['name']}“")
            # Without an untagged VLAN the switch does not use VLANs or has not reported them yet.
            elif vlan and port["untagged"] and vlan != port["untagged"] and vlan not in port["tagged"]:
                add(DIFF, port["port"], f"„{dev['name']}“ gehört in VLAN {vlan}, der Port liegt in VLAN {port['untagged']}")
        if own and all(p["link"] is False and p["enabled"] is not False for p in own):
            if all(_online_since(status.get(dev["id"]), p["changed"]) for p in own):
                add(DIFF, own[0]["port"], f"„{dev['name']}“ ist online, der Port hat aber keine Verbindung. Steckt es woanders?")

    free = [n for n, p in ports.items() if p["link"] and not p["devices"] and not p["uplink"]]
    # Devices documented without a port explain as many of these ports.
    kind = DIFF if len(free) > len(unassigned) else HINT
    for number in free:
        add(kind, number, "Der Port ist aktiv, aber es ist kein Gerät eingetragen")
    if free and unassigned:
        add(HINT, None, f"Noch ohne passenden Port eingetragen: {_names(unassigned)}")

    for port in ports.values():
        del port["changed"]
    findings.sort(key=lambda f: (f["kind"] != DIFF, f["port"] is None, f["port"] or 0))
    return {"ports": list(ports.values()), "findings": findings}
