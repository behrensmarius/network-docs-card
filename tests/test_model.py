"""Run with: python -m unittest discover tests"""

import importlib.util
import json
from pathlib import Path
import unittest

FOLDER = Path(__file__).parents[1] / "custom_components/network_docs"


def load(name):
    spec = importlib.util.spec_from_file_location(name, FOLDER / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


model, importer, const = load("model"), load("importer"), load("const")


class ModelTest(unittest.TestCase):
    def setUp(self):
        self.data = model.load_import({"networks": [{"id": "lan", "name": "LAN", "subnet": "192.168.1.5/24", "vlan": 1}],
            "devices": [{"id": "r", "name": "Router", "ip": "192.168.1.1", "network": "lan"},
                        {"id": "s", "name": "Switch", "uplink": "r", "port": 1}, {"id": "n", "name": "NAS", "uplink": "s", "port": 5}]})

    def bad(self, **device):
        with self.assertRaises(model.InvalidData):
            model.upsert(self.data, "devices", {"name": "x", **device})

    def test_normalises(self):
        self.assertEqual(self.data["networks"][0]["subnet"], "192.168.1.0/24")
        data, new = model.upsert(self.data, "devices", {"name": "a", "mac": "AA-BB-CC-DD-EE-FF", "url": "192.168.1.9:80"})
        dev = next(d for d in data["devices"] if d["id"] == new)
        self.assertEqual((dev["mac"], dev["url"]), ("aa:bb:cc:dd:ee:ff", "http://192.168.1.9:80"))

    def test_rejects(self):
        self.bad(name="")
        self.bad(ip="192.168.1.999")
        self.bad(ip="192.168.1.1")
        self.bad(ip="-c 5")
        self.bad(mac="zz")
        self.bad(url="http://nas..local")
        self.bad(url="javascript://alert(1)")
        self.bad(url="http://a:99999")
        self.bad(network="nope")
        self.bad(uplink="nope")
        self.bad(id="r", uplink="n")
        self.bad(id="n", uplink="n")
        for raw in (None, [], {}, {"devices": [1]}, {"devices": [], "networks": 5}):
            with self.assertRaises(model.InvalidData):
                model.load_import(raw)

    def test_remove_reconnects(self):
        data = model.remove(self.data, "devices", "s")
        nas = next(d for d in data["devices"] if d["id"] == "n")
        self.assertEqual((nas["uplink"], nas["port"]), ("r", ""))
        data = model.remove(data, "networks", "lan")
        self.assertEqual(data["devices"][0]["network"], "")

    def test_import_keeps_text(self):
        raw = importer.parse("devices:\n  - {id: 1, name: on, mac: 11:22:33:44:55:16, port: 010, note: 2024-13-45, ip: }\n  - {name: b, uplink: 1}")
        dev, other = model.load_import(raw)["devices"]
        self.assertEqual((dev["name"], dev["mac"], dev["port"], dev["note"], dev["ip"]), ("on", "11:22:33:44:55:16", "010", "2024-13-45", ""))
        self.assertEqual(other["uplink"], dev["id"])

    def test_import_reads_own_export(self):
        self.assertEqual(model.load_import(importer.parse(json.dumps(self.data, indent=2))), self.data)

    def test_import_rejects(self):
        for text in ("{", "a: b: c", "!!int x"):
            with self.assertRaises(ValueError):
                importer.parse(text)
        with self.assertRaises(model.InvalidData):
            model.load_import({"devices": []})

    def test_link_to_home_assistant(self):
        self.data = model.upsert(self.data, "devices", {"id": "s", "name": "Switch", "ha_device": "abc", "uplink_port": 8})[0]
        self.assertEqual(self.data["devices"][1]["uplink_port"], "8")
        self.bad(ha_device="abc")

    def test_upgrade_keeps_everything(self):
        new = model.upgrade({"networks": [], "devices": [{"id": "a", "name": "A"}, {"id": "b", "ha_device": "x", "uplink_port": "1"}]})
        self.assertEqual(new["devices"], [{"id": "a", "name": "A", "ha_device": "", "uplink_port": ""}, {"id": "b", "ha_device": "x", "uplink_port": "1"}])

    def test_versions_match(self):
        self.assertEqual(json.loads((FOLDER / "manifest.json").read_text())["version"], const.VERSION)


if __name__ == "__main__":
    unittest.main()
