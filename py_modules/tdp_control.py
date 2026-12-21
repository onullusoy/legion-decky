"""Per-game power limits on Bazzite via PowerStation's TDP property."""
import asyncio
import json
import math
import re
import subprocess
from pathlib import Path

SERVICE = "org.shadowblip.PowerStation"
CARD = "/org/shadowblip/Performance/GPU/card1"
INTERFACE = "org.shadowblip.GPU.Card.TDP"
DEFAULT = "default"


class PowerError(Exception):
    pass


def _bus(*args):
    try:
        return subprocess.run(
            ["/usr/bin/busctl", "--system", "--json=short", *args],
            capture_output=True, text=True, timeout=3, check=True
        ).stdout
    except (OSError, subprocess.SubprocessError) as exc:
        raise PowerError("PowerStation is unavailable or refused the request.") from exc


def read_limits():
    raw = _bus("call", SERVICE, CARD, "org.freedesktop.DBus.Properties", "GetAll", "s", INTERFACE)
    try:
        data = json.loads(raw)["data"][0]
        low, high, current = (float(data[key]["data"]) for key in ("MinTdp", "MaxTdp", "TDP"))
        if not all(math.isfinite(x) for x in (low, high, current)) or not low <= current <= high:
            raise ValueError
        # The Legion Go 8APU1 custom range ends at 30 W even when the driver advertises 35.
        lower, upper = max(5, math.ceil(low)), min(30, math.floor(high))
        if lower > upper:
            raise ValueError
        return {"min": lower, "max": upper, "watts": round(current, 2)}
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise PowerError("Could not read the supported power range.") from exc


def write_limit(value):
    _bus("set-property", SERVICE, CARD, INTERFACE, "TDP", "d", str(value))
    limits = read_limits()
    if abs(limits["watts"] - value) > 0.1:
        raise PowerError("PowerStation did not confirm the requested wattage.")
    return limits


def ac_state():
    try:
        return Path("/sys/class/power_supply/ACAD/online").read_text().strip()
    except OSError:
        return None


class PowerProfiles:
    def __init__(self, settings):
        self.settings = settings
        self.lock = asyncio.Lock()
        self.error = None
        self.game = DEFAULT
        self.previous = None
        self.applied = None
        self.source = None
        self.retry = None

    def _profiles(self):
        profiles = self.settings.get_settings().get("tdpProfiles", {})
        return dict(profiles) if isinstance(profiles, dict) else {}

    async def _apply(self, value):
        limits = await asyncio.to_thread(read_limits)
        if type(value) is not int or not limits["min"] <= value <= limits["max"]:
            raise PowerError("Choose a whole number within the displayed range.")
        before = limits["watts"]
        if self.game != DEFAULT and not limits["min"] <= before <= limits["max"]:
            raise PowerError("The previous power limit is outside the restorable range.")
        if before != value:
            limits = await asyncio.to_thread(write_limit, value)
        if self.game != DEFAULT:
            if self.previous is None:
                self.previous, self.source = before, ac_state()
            self.applied = value
        return limits

    async def _restore(self):
        if self.previous is not None and self.source == ac_state():
            limits = await asyncio.to_thread(read_limits)
            if (limits["watts"] == self.applied and self.applied != self.previous
                    and limits["min"] <= self.previous <= limits["max"]):
                await asyncio.to_thread(write_limit, self.previous)
        self.previous = self.applied = self.source = None

    async def _check_startup(self):
        # Firmware can reset the limit as the game starts. Check once, without
        # continuously fighting later changes from another power manager.
        await asyncio.sleep(15)
        async with self.lock:
            if self.retry is not asyncio.current_task() or self.source != ac_state():
                return
            try:
                limits = await asyncio.to_thread(read_limits)
                if limits["watts"] == self.previous and self.previous != self.applied:
                    await self._apply(self.applied)
            except PowerError as error:
                self.error = str(error)

    def _cancel_retry(self):
        if self.retry is not None:
            self.retry.cancel()
            self.retry = None

    async def _switch(self, game):
        if game == self.game:
            return
        self._cancel_retry()
        await self._restore()
        self.game = game
        self.error = None
        if game != DEFAULT and game in self._profiles():
            await self._apply(self._profiles()[game])
            self.retry = asyncio.create_task(self._check_startup())

    async def request(self, action, game, watts=None):
        if not isinstance(game, str) or (game != DEFAULT and not re.fullmatch(r"[1-9][0-9]{0,9}", game)):
            return {"error": "Invalid Steam app ID."}
        async with self.lock:
            try:
                if action == "sync":
                    await self._switch(game)
                    return {"game": self.game}
                if game != self.game:
                    raise PowerError("The game changed. Reopen power controls.")
                profiles = self._profiles()
                if action == "status":
                    limits = await asyncio.to_thread(read_limits)
                elif action in ("apply", "save"):
                    if action == "save" and game == DEFAULT:
                        raise PowerError("Start a game before saving a preset.")
                    limits = await self._apply(watts)
                    self._cancel_retry()
                    if action == "save":
                        profiles[game] = watts
                        self.settings.set_setting("tdpProfiles", profiles)
                    self.error = None
                elif action == "remove" and game in profiles:
                    self._cancel_retry()
                    await self._restore()
                    del profiles[game]
                    self.settings.set_setting("tdpProfiles", profiles)
                    self.error = None
                    limits = await asyncio.to_thread(read_limits)
                else:
                    raise PowerError("Unknown power action.")
                return {**limits, "game": game, "saved": profiles.get(game), "error": self.error}
            except (PowerError, OSError) as exc:
                self.error = str(exc)
                return {"error": self.error, "game": self.game}
