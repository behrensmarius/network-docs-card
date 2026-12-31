"""Compares what Home Assistant knows about the network with the documentation. No Home Assistant imports, so it is easy to test."""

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


def compare(switch: dict[str, Any], data: dict[str, list], status: dict[str, dict], live: dict[int, dict], complete: bool = True) -> dict[str, list]:
    """Assign the documented devices to the live ports and list what does not match.

    If not complete, the switch may have more ports than Home Assistant knows.
    """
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
            if number not in ports and complete:
                add(DIFF, None, f"„{name}“ ist an Port {number} eingetragen, den hat der Switch nicht")
        return [ports[number] for number in numbers if number in ports]

    if switch["uplink"]:
        above = next(d["name"] for d in data["devices"] if d["id"] == switch["uplink"])
        wan = [port for port in ports.values() if port.get("wan")]
        own = wan if wan and not switch["uplink_port"] else assign(f"{above} (eigener Port)", switch["uplink_port"])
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

    free = [n for n, p in ports.items() if p["link"] and not p["devices"] and not p["uplink"] and not p.get("wan")]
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


def read_report(attributes: dict[str, Any]) -> dict[str, Any] | None:
    """Read from a device tracker where the device is connected. None if it does not say.

    Knows the attributes of FRITZ!Box Tools, UniFi and the two Omada integrations from HACS.
    """

    def first(*keys: str) -> Any:
        return next((attributes[key] for key in keys if attributes.get(key)), None)

    access_point = first("ap_mac", "ap_name", "connected_ap")
    ssid = first("ssid", "essid")
    medium = str(attributes.get("connection_type") or "").casefold()
    if medium in ("lan", "wired") or attributes.get("wireless") is False:
        wireless = False
    else:
        wireless = medium in ("wlan", "wireless") or attributes.get("wireless") is True or bool(access_point or ssid)
    report = {
        "to_mac": first("ap_mac") if wireless else first("switch_mac"),
        "to_name": first("connected_to", *(("ap_name", "connected_ap") if wireless else ("switch_name", "connected_switch"))),
        "port": None if wireless else first("switch_port"),
        "ssid": ssid if wireless else None,
        "wireless": wireless,
    }
    return report if report["to_mac"] or report["to_name"] or report["ssid"] else None


def attach(data: dict[str, list], reports: list[dict[str, Any]], macs: dict[str, set[str]], names: dict[str, set[str]]) -> dict[str, dict]:
    """Tell for each documented device where it is connected according to Home Assistant.

    macs: entry -> its MAC addresses. names: name in lower case -> entries that are called so.
    """
    by_id = {d["id"]: d for d in data["devices"]}
    by_mac = {mac: entry for entry, addresses in macs.items() for mac in addresses}
    by_ip = {d["ip"]: d["id"] for d in data["devices"] if d["ip"] and not macs.get(d["id"])}
    result: dict[str, dict] = {}
    # A router sees everything behind an access point or switch as wired. So the more exact report wins.
    for report in sorted(reports, key=lambda r: (r["wireless"], r["port"] is not None, bool(r["to_mac"]))):
        dev = by_id.get(by_mac.get(report["mac"]) or by_ip.get(report["ip"]) or "")
        if dev is None:
            continue
        target = by_mac.get(report["to_mac"])
        if target is None and len(found := names.get(str(report["to_name"] or "").casefold(), set())) == 1:
            target = next(iter(found))
        if target == dev["id"]:
            continue
        kind = ""
        if target and dev["uplink"]:
            if report["wireless"]:
                # Not an error, phones move from one access point to another.
                kind = "" if target == dev["uplink"] else HINT
            elif target not in (above := _above(by_id, dev["id"])):
                # Without a common top the documentation lacks a connection further up.
                kind = DIFF if {target, *_above(by_id, target)} & above else HINT
            elif target == dev["uplink"] and report["port"] and (ports := parse_ports(dev["port"])) and report["port"] not in ports:
                kind = DIFF
        result[dev["id"]] = {
            "to": target if target and dev["id"] not in _above(by_id, target) else None,
            "name": by_id[target]["name"] if target else report["to_name"],
            "kind": kind,
            **{key: report[key] for key in ("port", "ssid", "wireless", "source")},
        }
    return result


def _above(by_id: dict[str, dict], entry: str) -> set[str]:
    """Return the entries between this one and the top."""
    found = set()
    while entry := by_id[entry]["uplink"]:
        found.add(entry)
    return found
