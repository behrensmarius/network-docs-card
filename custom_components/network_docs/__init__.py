"""Network Docs: document your home network in a panel."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import voluptuous as vol

from homeassistant.components import frontend, panel_custom, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.storage import Store
from homeassistant.helpers.typing import ConfigType
from homeassistant.util import dt as dt_util

from . import importer, model
from .const import DOMAIN, PANEL_URL, STATIC_URL, VERSION
from .live import Live
from .monitor import Monitor

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
KINDS = vol.In(["devices", "networks"])
MAX_IMPORT = 1_000_000
LISTENERS = f"{DOMAIN}_listeners"  # Outlives a reload, so that open panels stay up to date.
BACKUP = f"{DOMAIN}.backup"


class NetworkDocs:
    """Holds the documentation, saves it and tells open panels about changes."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.store: Store[dict[str, list]] = Store(hass, 1, DOMAIN, private=True, atomic_writes=True)
        self.backup_store: Store[dict[str, Any]] = Store(hass, 1, BACKUP, private=True, atomic_writes=True)
        self.data = model.empty()
        self.backup: dict[str, Any] | None = None  # {"time": ..., "data": ...}, the state before the last import
        self.listeners: set = hass.data[LISTENERS]
        self.monitor = Monitor(hass, lambda: self.data["devices"], self.notify)
        self.live = Live(hass, lambda: self.data, lambda: self.monitor.status, self.notify)

    async def load(self) -> None:
        self.data = model.upgrade(await self.store.async_load() or model.empty())
        self.backup = await self.backup_store.async_load()
        if self.backup:
            self.backup["data"] = model.upgrade(self.backup["data"])

    @callback
    def snapshot(self) -> dict[str, Any]:
        status = self.monitor.status
        live, attached = self.live.snapshot(status)
        return {
            **self.data,
            "status": status,
            "backup": self.backup and self.backup["time"],
            "switches": self.live.available,
            "live": live,
            "attached": attached,
        }

    @callback
    def notify(self) -> None:
        for listener in list(self.listeners):
            listener()

    async def replace(self, data: dict[str, list]) -> None:
        self.data = data
        self.live.track()
        self.notify()
        await self.store.async_save(data)
        self.monitor.check_now(again=True)

    async def replace_all(self, data: dict[str, list]) -> bool:
        """Replace everything, but keep the current state as backup. False if there was nothing to keep."""
        if keep := bool(self.data["devices"] or self.data["networks"]):
            # Set together with the data and before any await, so that no edit can slip in between.
            self.backup = {"time": dt_util.utcnow().isoformat(), "data": self.data}
            self.data = data
            await self.backup_store.async_save(self.backup)
            data = self.data
        await self.replace(data)
        return keep


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register what may only be registered once per start."""
    hass.data[LISTENERS] = set()
    await hass.http.async_register_static_paths(
        [StaticPathConfig(STATIC_URL, str(Path(__file__).parent / "frontend"), False)]
    )
    for command in (ws_subscribe, ws_save, ws_delete, ws_import, ws_restore, ws_check):
        websocket_api.async_register_command(hass, command)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    docs = NetworkDocs(hass)
    await docs.load()
    hass.data[DOMAIN] = docs
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_URL,
        webcomponent_name="network-docs-panel",
        module_url=f"{STATIC_URL}/network-docs-panel.js?v={VERSION}",
        sidebar_title="Netzwerk",
        sidebar_icon="mdi:lan",
        require_admin=True,
    )
    docs.live.start()
    docs.monitor.start()
    docs.notify()
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    frontend.async_remove_panel(hass, PANEL_URL)
    docs: NetworkDocs = hass.data.pop(DOMAIN)
    docs.live.stop()
    await docs.monitor.stop()
    return True


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    for key in (DOMAIN, BACKUP):
        await Store(hass, 1, key, private=True).async_remove()


@callback
def _docs(hass: HomeAssistant, connection, msg) -> NetworkDocs | None:
    if (docs := hass.data.get(DOMAIN)) is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Network Docs ist nicht eingerichtet")
    return docs


@websocket_api.websocket_command({vol.Required("type"): "network_docs/subscribe"})
@websocket_api.require_admin
@callback
def ws_subscribe(hass, connection, msg) -> None:
    if not (docs := _docs(hass, connection, msg)):
        return

    @callback
    def send() -> None:
        if current := hass.data.get(DOMAIN):
            connection.send_message(websocket_api.event_message(msg["id"], current.snapshot()))

    listeners = docs.listeners
    listeners.add(send)
    connection.subscriptions[msg["id"]] = lambda: listeners.discard(send)
    connection.send_result(msg["id"])
    send()


@websocket_api.websocket_command(
    {vol.Required("type"): "network_docs/save", vol.Required("kind"): KINDS, vol.Required("item"): dict}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_save(hass, connection, msg) -> None:
    if not (docs := _docs(hass, connection, msg)):
        return
    try:
        data, item_id = model.upsert(docs.data, msg["kind"], msg["item"])
    except model.InvalidData as err:
        connection.send_error(msg["id"], websocket_api.ERR_INVALID_FORMAT, str(err))
        return
    await docs.replace(data)
    connection.send_result(msg["id"], {"id": item_id})


@websocket_api.websocket_command(
    {vol.Required("type"): "network_docs/delete", vol.Required("kind"): KINDS, vol.Required("item_id"): str}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_delete(hass, connection, msg) -> None:
    if not (docs := _docs(hass, connection, msg)):
        return
    try:
        data = model.remove(docs.data, msg["kind"], msg["item_id"])
    except model.InvalidData as err:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, str(err))
        return
    await docs.replace(data)
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "network_docs/import", vol.Required("text"): str})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_import(hass, connection, msg) -> None:
    """Replace everything with the content of a JSON or YAML file."""
    if not (docs := _docs(hass, connection, msg)):
        return
    try:
        if len(msg["text"]) > MAX_IMPORT:
            raise model.InvalidData("Die Datei ist zu groß")
        raw = await hass.async_add_executor_job(importer.parse, msg["text"])
        data = model.load_import(raw)
    except ValueError as err:
        text = str(err) if isinstance(err, model.InvalidData) else "Die Datei ist weder gültiges JSON noch YAML"
        connection.send_error(msg["id"], websocket_api.ERR_INVALID_FORMAT, text)
        return
    undo = await docs.replace_all(data)
    connection.send_result(msg["id"], {"devices": len(data["devices"]), "networks": len(data["networks"]), "undo": undo})


@websocket_api.websocket_command({vol.Required("type"): "network_docs/restore"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_restore(hass, connection, msg) -> None:
    """Go back to the state before the last import. The current state becomes the backup."""
    if not (docs := _docs(hass, connection, msg)):
        return
    if docs.backup is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Es gibt keine Sicherung")
        return
    await docs.replace_all(docs.backup["data"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "network_docs/check"})
@websocket_api.require_admin
@callback
def ws_check(hass, connection, msg) -> None:
    if docs := _docs(hass, connection, msg):
        docs.monitor.check_now()
        connection.send_result(msg["id"])
