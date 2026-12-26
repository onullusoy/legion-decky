from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("node") and (ROOT / "node_modules/typescript").exists(),
                     "Node.js dependencies are not installed")
class UiStateTests(unittest.TestCase):
    def run_scenario(self, name):
        result = subprocess.run(["node", str(ROOT / "tests/ui_state_test.cjs"), name],
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_settings_pages_reload_on_open(self):
        self.run_scenario("pagesReloadSettings")

    def test_reload_keeps_unsaved_fan_edit(self):
        self.run_scenario("reloadKeepsUnsavedFanEdit")

    def test_night_mode_refreshes_lighting_page(self):
        self.run_scenario("nightModeRefreshesLightingPage")
