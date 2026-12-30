"""Run with: python -m unittest discover tests"""

import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("model", Path(__file__).parents[1] / "custom_components/network_docs/model.py")
model = importlib.util.module_from_spec(spec)
spec.loader.exec_module(model)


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


if __name__ == "__main__":
    unittest.main()
