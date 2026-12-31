"""Reads ports and connections from the entities that other integrations provide."""

from __future__ import annotations

from collections import defaultdict
import re
from typing import Any

from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT, UnitOfDataRate, UnitOfPower
from homeassistant.core import HomeAssistant, State, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.event import TrackStates, async_call_later, async_track_state_change_filtered
from homeassistant.util.unit_conversion import DataRateConverter, PowerConverter

from .compare import attach, compare, read_report

# How the integrations name the entities of a port: domain and unique id.
# The first pattern belongs to the integrations for Goodtop, TP-Link and HPE 1820.
_PORT = re.compile(r".+_port_(?P<port>\d+)_(?P<kind>link|speed|poe|poe_power)")
_PORT_OF = {
    "tplink_omada": re.compile(r"[^_]+_(?P<port>[^_]+)_(?P<kind>lan_status|wan_link|poe|poe_power)"),
    "omada_open_api": re.compile(r"[^_]+_port(?P<port>\d+)_(?P<kind>poe|poe_power)"),
}
_DOMAINS = {"link": "binary_sensor", "lan_status": "binary_sensor", "wan_link": "binary_sensor",
            "speed": "sensor", "poe": "switch", "poe_power": "sensor"}
_LINKS = ("link", "lan_status", "wan_link")
_SOURCES = {"fritz": "FRITZ!Box", "tplink_omada": "Omada", "omada": "Omada", "omada_open_api": "Omada", "unifi": "UniFi"}
_TRACKER = "device_tracker"
DELAY = 1  # Seconds. An integration updates all its entities at once.


def _port_entity(entity: er.RegistryEntry) -> tuple[int, str] | None:
    """Return port number and kind if the entity belongs to a port."""
    match = _PORT_OF.get(entity.platform, _PORT).fullmatch(str(entity.unique_id))
    if not match or entity.domain != _DOMAINS[match["kind"]]:
        return None
    if len(match["port"]) > 3 or not match["port"].isdigit():
        # Omada identifies the ports of a switch by a random key. The number is part of the name.
        match_name = re.search(r"\bPort (\d+)", entity.original_name or "")
        return (int(match_name[1]), match["kind"]) if match_name else None
    return int(match["port"]), match["kind"]


def _vlan(label: Any) -> int | None:
    match = re.match(r"VLAN (\d+)", str(label))
    return int(match[1]) if match else None


def _is_on(state: State | None) -> bool | None:
    return {"on": True, "off": False}.get(state.state) if state else None


def _number(state: State | None, converter, unit: str) -> float | None:
    """Return the value in the given unit, whatever unit the user chose for the entity."""
    try:
        return round(converter.convert(float(state.state), state.attributes[ATTR_UNIT_OF_MEASUREMENT], unit), 3)
    except (AttributeError, KeyError, ValueError, HomeAssistantError):  # Missing, unavailable or unknown unit
        return None


def _mac(value: Any) -> str | None:
    return dr.format_mac(str(value)) if value else None


def _port_number(value: Any) -> int | None:
    return int(value) if str(value).isdigit() else None


class Live:
    """Knows the port entities of all switches and reports when something relevant changes."""

    def __init__(self, hass: HomeAssistant, get_data, get_status, on_change) -> None:
        self._hass = hass
        self._get_data = get_data
        self._get_status = get_status
        self._on_change = on_change
        self._switches: dict[str, dict[int, dict[str, str]]] = {}  # HA device -> port -> kind -> entity
        self._tracked = None
        self._unsub_registries: list = []
        self._unsub_timer = None
        self._stale = False
        self._last = None
        self.available: list[str] = []  # HA devices with ports

    @callback
    def start(self) -> None:
        self._unsub_registries = [
            self._hass.bus.async_listen(event, self._registry_changed)
            for event in (er.EVENT_ENTITY_REGISTRY_UPDATED, dr.EVENT_DEVICE_REGISTRY_UPDATED)
        ]
        self._scan()

    @callback
    def stop(self) -> None:
        for unsub in (*self._unsub_registries, self._unsub_timer):
            if unsub:
                unsub()
        self._unsub_registries, self._unsub_timer = [], None
        if self._tracked:
            self._tracked.async_remove()
            self._tracked = None

    @callback
    def _registry_changed(self, _event) -> None:
        self._stale = True
        self._schedule()

    @callback
    def _schedule(self, _event=None) -> None:
        if self._unsub_timer is None:
            self._unsub_timer = async_call_later(self._hass, DELAY, self._fire)

    @callback
    def _fire(self, _now) -> None:
        self._unsub_timer = None
        before = self.available
        if self._stale:
            self._scan()
        # Trackers change all the time without any news about the connection.
        if self._last != self.snapshot(self._get_status()) or before != self.available:
            self._on_change()

    @callback
    def _scan(self) -> None:
        """Find all devices with port entities."""
        self._stale = False
        found: dict[str, dict[int, dict[str, str]]] = defaultdict(lambda: defaultdict(dict))
        for entity in er.async_get(self._hass).entities.values():
            if entity.device_id and not entity.disabled_by and (port := _port_entity(entity)):
                found[entity.device_id][port[0]][port[1]] = entity.entity_id
        self._switches = {device_id: dict(ports) for device_id, ports in found.items()}
        self.available = sorted(self._switches)
        self.track()

    @callback
    def track(self) -> None:
        """Follow all trackers and the ports of the switches that are linked now."""
        wanted = TrackStates(False, {
            entity_id
            for dev in self._get_data()["devices"]
            for kinds in self._switches.get(dev["ha_device"], {}).values()
            for entity_id in kinds.values()
        }, {_TRACKER})
        if self._tracked:
            self._tracked.async_update_listeners(wanted)
        else:
            self._tracked = async_track_state_change_filtered(self._hass, wanted, self._schedule)

    def _port(self, kinds: dict[str, str]) -> dict[str, Any]:
        states = {kind: self._hass.states.get(entity_id) for kind, entity_id in kinds.items()}
        state = next((states[kind] for kind in _LINKS if states.get(kind)), None)
        details = state.attributes if state else {}
        link = _is_on(state)
        power = _number(states.get("poe_power"), PowerConverter, UnitOfPower.WATT)
        if power and not any(kind in kinds for kind in _LINKS):
            link = True  # Something draws power, so something is connected.
        return {
            "link": link,
            "wan": "wan_link" in kinds,
            "changed": state.last_changed if state else None,
            "enabled": details.get("enabled"),
            "full_duplex": details.get("full_duplex"),
            "speed": _number(states.get("speed"), DataRateConverter, UnitOfDataRate.MEGABITS_PER_SECOND),
            "untagged": _vlan(details.get("untagged_vlan")),
            "tagged": [vlan for label in details.get("tagged_vlans") or [] if (vlan := _vlan(label))],
            "poe": _is_on(states.get("poe")),
            "poe_power": power,
        }

    def _switch(self, dev: dict[str, Any], data: dict[str, list], status: dict[str, dict]) -> dict[str, Any]:
        switch = self._switches[dev["ha_device"]]
        ports = {number: self._port(kinds) for number, kinds in switch.items()}
        if all(port["link"] is None and port["poe"] is None and port["poe_power"] is None for port in ports.values()):
            return {"state": "unavailable", "ports": [], "findings": []}
        complete = all("link" in kinds for kinds in switch.values())
        return {"state": "ok", **compare(dev, data, status, ports, complete)}

    def _attached(self, data: dict[str, list]) -> dict[str, dict]:
        """Collect from all trackers where the documented devices are connected."""
        entities = er.async_get(self._hass)
        reports = []
        for state in self._hass.states.async_all(_TRACKER):
            attributes = state.attributes
            if state.state != "home" or not attributes.get("mac") or not (report := read_report(attributes)):
                continue
            entity = entities.async_get(state.entity_id)
            reports.append({
                **report,
                "mac": _mac(attributes["mac"]),
                "ip": attributes.get("ip"),
                "to_mac": _mac(report["to_mac"]),
                "port": _port_number(report["port"]),
                "source": _SOURCES.get(entity.platform, entity.platform) if entity else "Home Assistant",
            })
        if not reports:
            return {}

        macs = {dev["id"]: {dev["mac"]} if dev["mac"] else set() for dev in data["devices"]}
        linked = {dev["ha_device"]: dev["id"] for dev in data["devices"] if dev["ha_device"]}
        by_mac = {dev["mac"]: dev["id"] for dev in data["devices"] if dev["mac"]}
        names: dict[str, set[str]] = defaultdict(set)
        for dev in data["devices"]:
            names[dev["name"].casefold()].add(dev["id"])
        for device in dr.async_get(self._hass).devices.values():
            own = {value for kind, value in device.connections if kind == dr.CONNECTION_NETWORK_MAC}
            entry = linked.get(device.id) or next((by_mac[mac] for mac in own if mac in by_mac), None)
            if entry is None:
                continue
            macs[entry] |= {mac for mac in own if by_mac.get(mac, entry) == entry}
            for name in (device.name, device.name_by_user):
                if name:
                    names[name.casefold()].add(entry)
        return attach(data, reports, macs, names)

    @callback
    def snapshot(self, status: dict[str, dict]) -> tuple[dict[str, dict], dict[str, dict]]:
        """Return the ports of every linked switch and the connections, both by the id of the entry."""
        data = self._get_data()
        devices = dr.async_get(self._hass)
        live = {}
        for dev in data["devices"]:
            if dev["ha_device"] in self._switches:
                live[dev["id"]] = self._switch(dev, data, status)
            elif dev["ha_device"] and not devices.async_get(dev["ha_device"]):
                live[dev["id"]] = {"state": "missing", "ports": [], "findings": []}
        self._last = live, self._attached(data)
        return self._last
