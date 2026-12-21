import asyncio
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock

from py_modules import tdp_control as power
from py_modules.temperatures import read_temperatures


class TemperatureTests(unittest.TestCase):
    def test_selects_labels_and_handles_sensor_loss(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(read_temperatures(root), {"cpu": None, "gpu": None})
            for name, label, value in (("k10temp", "Tctl", "78125"), ("amdgpu", "edge", "66000")):
                chip = root / ("hwmon13" if name == "k10temp" else "hwmon4")
                chip.mkdir()
                (chip / "name").write_text(name)
                (chip / "temp1_label").write_text("junction")
                (chip / "temp1_input").write_text("91000")
                (chip / "temp2_label").write_text(label)
                (chip / "temp2_input").write_text(value)
            self.assertEqual(read_temperatures(root), {"cpu": 78.1, "gpu": 66.0})
            for value in ["-1", "0", "junk", "999999"]:
                (chip / "temp2_input").write_text(value)
                self.assertEqual(read_temperatures(root), {"cpu": 78.1, "gpu": None})


class PowerTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.current = 30
        self.saved = {}
        settings = Mock()
        settings.get_settings.return_value = self.saved
        settings.set_setting.side_effect = self.saved.__setitem__
        self.controller = power.PowerProfiles(settings)
        self.request = self.controller.request
        self.enterContext(patch.object(power, "read_limits", side_effect=self.read))
        self.writes = self.enterContext(patch.object(power, "write_limit", side_effect=self.write))
        self.ac = self.enterContext(patch.object(power, "ac_state", return_value="1"))

    def read(self):
        return {"min": 5, "max": 30, "watts": self.current}

    def write(self, value):
        self.current = value
        return self.read()

    async def test_preset_switch_remove_and_restore(self):
        await self.request("sync", "3000000001")
        await self.request("save", "3000000001", 20)
        await self.request("sync", "42")
        self.assertEqual(self.current, 30)
        await self.request("save", "42", 15)
        await self.request("sync", "3000000001")
        self.assertEqual(self.current, 20)
        await self.request("remove", "3000000001")
        self.assertEqual(self.current, 30)
        self.assertEqual(self.saved["tdpProfiles"], {"42": 15})
        await self.request("sync", "42")
        self.assertEqual(self.current, 15)
        await self.request("sync", "default")
        self.assertEqual(self.current, 30)

    async def test_temporary_and_manual_override(self):
        await self.request("sync", "42")
        await self.request("apply", "42", 20)
        self.current = 17
        await self.request("sync", "default")
        self.assertEqual(self.current, 17)
        self.assertEqual(self.saved, {})

    async def test_no_raise_after_unplug(self):
        await self.request("sync", "42")
        await self.request("save", "42", 20)
        self.ac.return_value = "0"
        await self.request("sync", "default")
        self.assertEqual(self.current, 20)

    async def test_invalid_or_stale_requests_do_not_write(self):
        for game in ["default", "0", "42", "-7", "3 /tmp", None]:
            self.assertIn("error", await self.request("save", game, 15))
        await self.request("sync", "42")
        for value in (True, 4, 31, 16.5, "25", None):
            self.assertIn("error", await self.request("save", "42", value))
        self.writes.assert_not_called()
        self.assertEqual(self.saved, {})

    async def test_failed_write_does_not_save(self):
        await self.request("sync", "42")
        self.writes.side_effect = power.PowerError("failed")
        self.assertEqual((await self.request("save", "42", 20))["error"], "failed")
        self.assertEqual(self.saved, {})

    async def test_one_startup_retry(self):
        self.saved["tdpProfiles"] = {"42": 20}
        with patch.object(asyncio, "sleep", return_value=None):
            await self.request("sync", "42")
            self.current = 30
            await self.controller.retry
        self.assertEqual(self.current, 20)
        self.assertEqual(self.writes.call_count, 2)


class PowerStationTests(unittest.TestCase):
    def test_restrict_range_and_check_readback(self):
        data = {key: {"data": value} for key, value in (("MinTdp", 7), ("MaxTdp", 35), ("TDP", 20.000001))}
        with patch.object(power, "_bus", return_value=json.dumps({"data": [data]})):
            self.assertEqual(power.read_limits(), {"min": 7, "max": 30, "watts": 20})
            with self.assertRaises(power.PowerError):
                power.write_limit(25)
