import importlib
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch


class FileSettings:
    """Same read/commit contract as Decky's SettingsManager."""

    def __init__(self, name, settings_directory):
        self.path = Path(settings_directory) / f"{name}.json"
        self.settings = {}

    def read(self):
        if self.path.exists():
            self.settings = json.loads(self.path.read_text())

    def commit(self):
        self.path.write_text(json.dumps(self.settings))


class SettingsMergeTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        modules = {
            "settings": types.SimpleNamespace(SettingsManager=FileSettings),
            "fan_capability": types.SimpleNamespace(),
        }
        with patch.dict(os.environ, {"DECKY_PLUGIN_SETTINGS_DIR": directory.name}), patch.dict(sys.modules, modules):
            sys.modules.pop("py_modules.controller_settings", None)
            self.settings = importlib.import_module("py_modules.controller_settings")

    def test_cleared_sections_can_be_stored_again(self):
        # Night mode and sleep telemetry clear their snapshot with None after each cycle.
        for section, key in (("nightMode", "snapshot"), ("sleepTelemetry", "pending")):
            self.settings.merge_settings({section: {key: {"awake": True}}})
            self.settings.merge_settings({section: {key: None}})
            self.settings.merge_settings({section: {key: {"awake": False}}})
            self.assertEqual(self.settings.get_settings()[section][key], {"awake": False})

    def test_nested_values_are_merged(self):
        self.settings.merge_settings({"fan": {"default": {"10": 20}}})
        self.settings.merge_settings({"fan": {"game": {"10": 30}}})
        self.assertEqual(self.settings.get_settings()["fan"], {"default": {"10": 20}, "game": {"10": 30}})


if __name__ == "__main__":
    unittest.main()
