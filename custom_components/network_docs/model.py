"""Validation of the documented network. No Home Assistant imports, so it is easy to test."""

from __future__ import annotations

import ipaddress
import re
from typing import Any
from urllib.parse import urlsplit
from uuid import uuid4

TYPES = {"internet", "router", "switch", "ap", "server", "nas", "vm", "container", "computer",
         "phone", "tablet", "tv", "speaker", "camera", "printer", "light", "appliance", "iot", "other"}
ADDRESS = {"", "dhcp", "static"}
MONITORS = {"auto", "entity", "off"}
MAX_TEXT = 500


class InvalidData(ValueError):
    """The user entered something that cannot be stored. The message is shown as is."""


def empty() -> dict[str, list]:
    return {"networks": [], "devices": []}


def _text(raw: dict[str, Any], key: str) -> str:
    value = raw.get(key)
    if value is None:
        return ""
    if isinstance(value, (dict, list)):
        raise InvalidData(f"„{key}“ muss Text sein")
    return str(value).strip()[:MAX_TEXT]


def _id(raw: dict[str, Any]) -> str:
    return _text(raw, "id") or uuid4().hex[:12]


def clean_network(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise InvalidData("Ungültiges Netz")
    net: dict[str, Any] = {"id": _id(raw), "name": _text(raw, "name"), "note": _text(raw, "note")}
    if not net["name"]:
        raise InvalidData("Das Netz braucht einen Namen")
    vlan = _text(raw, "vlan")
    if vlan and not (vlan.isascii() and vlan.isdigit() and 1 <= int(vlan) <= 4094):
        raise InvalidData("Die VLAN-ID muss zwischen 1 und 4094 liegen")
    net["vlan"] = int(vlan) if vlan else None
    subnet = _text(raw, "subnet")
    if subnet:
        try:
            subnet = str(ipaddress.ip_network(subnet, strict=False))
        except ValueError as err:
            raise InvalidData(f"„{subnet}“ ist kein gültiges Subnetz (Beispiel: 192.168.1.0/24)") from err
    net["subnet"] = subnet
    color = _text(raw, "color").lower()
    net["color"] = color if re.fullmatch(r"#[0-9a-f]{6}", color) else "#1e88e5"
    return net


def clean_device(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise InvalidData("Ungültiges Gerät")
    dev: dict[str, Any] = {k: _text(raw, k) for k in ("name", "ip", "mac", "network", "url", "uplink", "port", "address", "note", "entity", "type", "monitor", "ha_device", "uplink_port")}
    dev["id"] = _id(raw)
    if not dev["name"]:
        raise InvalidData("Das Gerät braucht einen Namen")
    if dev["ip"]:
        try:
            dev["ip"] = str(ipaddress.ip_address(dev["ip"]))
        except ValueError as err:
            raise InvalidData(f"„{dev['ip']}“ ist keine gültige IP-Adresse") from err
    if dev["mac"]:
        digits = re.sub(r"[:\-.\s]", "", dev["mac"]).lower()
        if not re.fullmatch(r"[0-9a-f]{12}", digits):
            raise InvalidData(f"„{dev['mac']}“ ist keine gültige MAC-Adresse")
        dev["mac"] = ":".join(digits[i : i + 2] for i in range(0, 12, 2))
    if dev["url"]:
        if "://" not in dev["url"]:
            dev["url"] = "http://" + dev["url"]
        try:
            parts = urlsplit(dev["url"])
            valid = parts.scheme in ("http", "https") and parts.hostname and (parts.port or 1)
            if valid:
                parts.hostname.encode("idna")  # What the online check needs. Fails on "nas..local".
        except ValueError:
            valid = False
        if not valid:
            raise InvalidData("Das ist keine gültige Webadresse (Beispiel: http://192.168.1.10)")
    if dev["type"] not in TYPES:
        dev["type"] = "other"
    if dev["address"] not in ADDRESS:
        dev["address"] = ""
    if dev["monitor"] not in MONITORS:
        dev["monitor"] = "entity" if dev["entity"] else "auto"
    return dev


def check(data: dict[str, list]) -> None:
    """Check everything that spans several items."""
    networks, devices = data["networks"], data["devices"]
    for items in (networks, devices):
        ids = [item["id"] for item in items]
        if len(ids) != len(set(ids)):
            raise InvalidData("Eine ID ist doppelt vergeben")
    net_ids = {n["id"] for n in networks}
    by_id = {d["id"]: d for d in devices}
    ips: dict[str, str] = {}
    linked: dict[str, str] = {}
    for dev in devices:
        if dev["network"] and dev["network"] not in net_ids:
            raise InvalidData(f"{dev['name']}: Das Netz gibt es nicht")
        if dev["uplink"] and dev["uplink"] not in by_id:
            raise InvalidData(f"{dev['name']}: Das verbundene Gerät gibt es nicht")
        if dev["ip"]:
            if dev["ip"] in ips:
                raise InvalidData(f"{dev['ip']} gehört schon zu „{ips[dev['ip']]}“")
            ips[dev["ip"]] = dev["name"]
        if dev["ha_device"]:
            if dev["ha_device"] in linked:
                raise InvalidData(f"Der Switch aus Home Assistant ist schon mit „{linked[dev['ha_device']]}“ verknüpft")
            linked[dev["ha_device"]] = dev["name"]
        seen = {dev["id"]}
        cur = dev["uplink"]
        while cur:
            if cur in seen:
                raise InvalidData(f"{dev['name']}: Die Verbindung würde einen Kreis bilden")
            seen.add(cur)
            cur = by_id[cur]["uplink"] if cur in by_id else ""


def upgrade(data: dict[str, list]) -> dict[str, list]:
    """Add the fields that data saved by an older version does not have yet."""
    return {**data, "devices": [{"ha_device": "", "uplink_port": "", **dev} for dev in data["devices"]]}


def upsert(data: dict[str, list], kind: str, raw: Any) -> tuple[dict[str, list], str]:
    """Return a new, checked data set with one item added or replaced."""
    item = clean_device(raw) if kind == "devices" else clean_network(raw)
    items = list(data[kind])
    index = next((i for i, old in enumerate(items) if old["id"] == item["id"]), None)
    if index is None:
        items.append(item)
    else:
        items[index] = item
    new = {**data, kind: items}
    check(new)
    return new, item["id"]


def remove(data: dict[str, list], kind: str, item_id: str) -> dict[str, list]:
    """Remove one item. Devices behind it move up to its uplink instead of getting lost."""
    gone = next((i for i in data[kind] if i["id"] == item_id), None)
    if gone is None:
        raise InvalidData("Der Eintrag existiert nicht mehr")
    new = {**data, kind: [i for i in data[kind] if i["id"] != item_id]}
    if kind == "devices":
        new["devices"] = [{**d, "uplink": gone["uplink"], "port": ""} if d["uplink"] == item_id else d for d in new["devices"]]
    else:
        new["devices"] = [{**d, "network": ""} if d["network"] == item_id else d for d in new["devices"]]
    return new


def load_import(raw: Any) -> dict[str, list]:
    if not isinstance(raw, dict) or not isinstance(raw.get("devices"), list):
        raise InvalidData("Die Datei enthält keine Geräteliste")
    networks = raw.get("networks") or []
    if not isinstance(networks, list):
        raise InvalidData("Die Netze in der Datei sind ungültig")
    data = {"networks": [clean_network(n) for n in networks], "devices": [clean_device(d) for d in raw["devices"]]}
    if not data["networks"] and not data["devices"]:
        raise InvalidData("Die Datei enthält weder Geräte noch Netze")
    check(data)
    return data
