"""Reads the ports of linked switches from the entities of their Home Assistant integration."""

from __future__ import annotations

from collections import defaultdict
import re
from typing import Any
from urllib.parse import urlsplit

from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT, UnitOfDataRate, UnitOfPower
from homeassistant.core import HomeAssistant, State, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.event import async_call_later, async_track_state_change_event
from homeassistant.util.unit_conversion import DataRateConverter, PowerConverter

from .compare import compare

# The integrations for Goodtop, TP-Link and HPE 1820 name their entities this way.
_UNIQUE_ID = re.compile(r".+_port_(\d+)_(link|speed|poe|poe_power)")
_DOMAINS = {"link": "binary_sensor", "speed": "sensor", "poe": "switch", "poe_power": "sensor"}
DELAY = 1  # Seconds. A switch updates all its entities at once.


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


class Live:
    """Knows the port entities of all switches and reports when a linked one changes."""

    def __init__(self, hass: HomeAssistant, get_data, on_change) -> None:
        self._hass = hass
        self._get_data = get_data
        self._on_change = on_change
        self._switches: dict[str, dict[int, dict[str, str]]] = {}  # HA device -> port -> kind -> entity
        self._tracked: set[str] = set()
        self._unsub_states = None
        self._unsub_registries: list = []
        self._unsub_timer = None
        self._stale = False
        self.available: list[dict[str, Any]] = []

    @callback
    def start(self) -> None:
        self._unsub_registries = [
            self._hass.bus.async_listen(event, self._registry_changed)
            for event in (er.EVENT_ENTITY_REGISTRY_UPDATED, dr.EVENT_DEVICE_REGISTRY_UPDATED)
        ]
        self._scan()

    @callback
    def stop(self) -> None:
        for unsub in (*self._unsub_registries, self._unsub_states, self._unsub_timer):
            if unsub:
                unsub()
        self._unsub_registries, self._unsub_states, self._unsub_timer = [], None, None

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
        if self._stale:
            self._scan()
        self._on_change()

    @callback
    def _scan(self) -> None:
        """Find all devices with port entities."""
        self._stale = False
        found: dict[str, dict[int, dict[str, str]]] = defaultdict(lambda: defaultdict(dict))
        for entity in er.async_get(self._hass).entities.values():
            match = _UNIQUE_ID.fullmatch(str(entity.unique_id))
            if match and entity.device_id and not entity.disabled_by and entity.domain == _DOMAINS[match[2]]:
                found[entity.device_id][int(match[1])][match[2]] = entity.entity_id
        registry = dr.async_get(self._hass)
        self._switches, self.available = {}, []
        for device_id, ports in found.items():
            ports = {number: kinds for number, kinds in ports.items() if "link" in kinds}
            if not ports or not (device := registry.async_get(device_id)):
                continue
            self._switches[device_id] = ports
            self.available.append({
                "id": device_id,
                "name": device.name_by_user or device.name or device.model or device_id,
                "model": device.model,
                "mac": next((value for kind, value in device.connections if kind == dr.CONNECTION_NETWORK_MAC), None),
                "host": urlsplit(device.configuration_url or "").hostname,
            })
        self.available.sort(key=lambda switch: switch["name"].casefold())
        self.track()

    @callback
    def track(self) -> None:
        """Follow the entities of the switches that are linked now."""
        wanted = {
            entity_id
            for dev in self._get_data()["devices"]
            for kinds in self._switches.get(dev["ha_device"], {}).values()
            for entity_id in kinds.values()
        }
        if wanted == self._tracked and self._unsub_states:
            return
        if self._unsub_states:
            self._unsub_states()
            self._unsub_states = None
        self._tracked = wanted
        if wanted:
            self._unsub_states = async_track_state_change_event(self._hass, wanted, self._schedule)

    def _port(self, kinds: dict[str, str]) -> dict[str, Any]:
        states = {kind: self._hass.states.get(entity_id) for kind, entity_id in kinds.items()}
        link = states["link"]
        details = link.attributes if link else {}
        return {
            "link": _is_on(link),
            "changed": link.last_changed if link else None,
            "enabled": details.get("enabled"),
            "full_duplex": details.get("full_duplex"),
            "speed": _number(states.get("speed"), DataRateConverter, UnitOfDataRate.MEGABITS_PER_SECOND),
            "untagged": _vlan(details.get("untagged_vlan")),
            "tagged": [vlan for label in details.get("tagged_vlans") or [] if (vlan := _vlan(label))],
            "poe": _is_on(states.get("poe")),
            "poe_power": _number(states.get("poe_power"), PowerConverter, UnitOfPower.WATT),
        }

    @callback
    def snapshot(self, status: dict[str, dict]) -> dict[str, dict[str, Any]]:
        """Return the ports and findings of every linked switch, by the id of its entry."""
        data = self._get_data()
        result = {}
        for dev in data["devices"]:
            if not dev["ha_device"]:
                continue
            if (switch := self._switches.get(dev["ha_device"])) is None:
                result[dev["id"]] = {"state": "missing", "ports": [], "findings": []}
                continue
            ports = {number: self._port(kinds) for number, kinds in switch.items()}
            if all(port["link"] is None for port in ports.values()):
                result[dev["id"]] = {"state": "unavailable", "ports": [], "findings": []}
                continue
            result[dev["id"]] = {"state": "ok", **compare(dev, data, status, ports)}
        return result
