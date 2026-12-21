"""Read the Legion Go's CPU and integrated GPU sensors without invoking ACPI."""
from pathlib import Path


def _read(path):
    try:
        return path.read_text(encoding="ascii").strip()
    except (OSError, UnicodeError):
        return None


def read_temperatures(hwmon=Path("/sys/class/hwmon")):
    # hwmon numbers can change across boots and driver reloads.
    result = {"cpu": None, "gpu": None}
    for chip in hwmon.glob("hwmon*"):
        name = _read(chip / "name")
        if name == "k10temp":
            key, label = "cpu", "Tctl"
        elif name == "amdgpu":
            key, label = "gpu", "edge"
        else:
            continue
        for sensor in chip.glob("temp*_label"):
            if _read(sensor) != label:
                continue
            raw = _read(sensor.with_name(sensor.name.replace("_label", "_input")))
            if raw and raw.isdecimal() and len(raw) <= 6:
                millidegrees = int(raw)
                if 0 < millidegrees <= 150000:
                    result[key] = round(millidegrees / 1000, 1)
                    break
        if all(value is not None for value in result.values()):
            break
    return result
