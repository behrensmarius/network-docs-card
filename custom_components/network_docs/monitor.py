"""Online check: ping first, then a TCP connection to the device's web address."""

from __future__ import annotations

import asyncio
from contextlib import suppress
from datetime import timedelta
import logging
from typing import Any
from urllib.parse import urlsplit

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

_LOGGER = logging.getLogger(__name__)
INTERVAL = timedelta(seconds=60)
TIMEOUT = 2.5
PARALLEL = 10
FAILURES_UNTIL_OFFLINE = 2


async def _ping(ip: str) -> bool:
    try:
        proc = await asyncio.create_subprocess_exec(
            "ping", "-n", "-c", "1", ip,
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        )
    except OSError:
        return False
    try:
        return await asyncio.wait_for(proc.wait(), TIMEOUT) == 0
    except TimeoutError:
        return False
    finally:
        if proc.returncode is None:
            with suppress(ProcessLookupError):
                proc.kill()
            await proc.wait()


async def _connect(host: str, port: int) -> bool:
    try:
        async with asyncio.timeout(TIMEOUT):
            _, writer = await asyncio.open_connection(host, port)
    except (OSError, TimeoutError, ValueError):  # ValueError: host name that cannot be looked up
        return False
    writer.close()
    with suppress(OSError):
        await writer.wait_closed()
    return True


async def is_online(device: dict[str, Any]) -> bool:
    if device["ip"] and await _ping(device["ip"]):
        return True
    if device["url"]:
        url = urlsplit(device["url"])
        return await _connect(url.hostname, url.port or (443 if url.scheme == "https" else 80))
    return False


class Monitor:
    """Checks all devices in the background and remembers the result."""

    def __init__(self, hass: HomeAssistant, get_devices, on_change) -> None:
        self._hass = hass
        self._get_devices = get_devices
        self._on_change = on_change
        self._failures: dict[str, int] = {}
        self._task: asyncio.Task | None = None
        self._again = False
        self._unsub = None
        self.status: dict[str, dict[str, Any]] = {}

    @callback
    def start(self) -> None:
        self._unsub = async_track_time_interval(self._hass, self.check_now, INTERVAL, cancel_on_shutdown=True)
        self.check_now()

    async def stop(self) -> None:
        if self._unsub:
            self._unsub()
            self._unsub = None
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    @callback
    def check_now(self, _now=None, *, again: bool = False) -> None:
        """Start a round. With again, a round that is already running is followed by another."""
        if self._task and not self._task.done():
            self._again = self._again or again
            return
        self._task = self._hass.async_create_background_task(self._run(), "network_docs status")

    async def _run(self) -> None:
        while True:
            self._again = False
            await self._round()
            if not self._again:
                return

    async def _round(self) -> None:
        devices = [d for d in self._get_devices() if d["monitor"] == "auto" and (d["ip"] or d["url"])]
        limit = asyncio.Semaphore(PARALLEL)

        async def one(dev: dict[str, Any]) -> tuple[str, bool]:
            async with limit:
                try:
                    return dev["id"], await is_online(dev)
                except Exception:  # One device must never stop the check of all others.
                    _LOGGER.exception("Could not check %s", dev["name"])
                    return dev["id"], False

        now = dt_util.utcnow().isoformat()
        new: dict[str, dict[str, Any]] = {}
        for dev_id, online in await asyncio.gather(*(one(d) for d in devices)):
            old = self.status.get(dev_id)
            if online:
                self._failures.pop(dev_id, None)
                new[dev_id] = {"online": True, "last_seen": now}
                continue
            self._failures[dev_id] = self._failures.get(dev_id, 0) + 1
            keep = old is not None and old["online"] and self._failures[dev_id] < FAILURES_UNTIL_OFFLINE
            new[dev_id] = {"online": keep, "last_seen": old["last_seen"] if old else None}
        self._failures = {k: v for k, v in self._failures.items() if k in new}
        self.status = new
        self._on_change()
