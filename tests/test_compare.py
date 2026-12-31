"""Run with: python -m unittest discover tests"""

from datetime import datetime, timezone
import unittest

from test_model import load, model

compare = load("compare")
CHANGED = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
BEFORE, AFTER = "2026-01-01T11:00:00+00:00", "2026-01-01T13:00:00+00:00"


def port(link=True, untagged=None, tagged=(), enabled=True):
    return {"link": link, "changed": CHANGED, "enabled": enabled, "untagged": untagged, "tagged": list(tagged)}


class CompareTest(unittest.TestCase):
    def run_compare(self, devices, live, status=None, **switch):
        data = model.load_import({
            "networks": [{"id": "lan", "name": "LAN", "vlan": 1}, {"id": "iot", "name": "IoT", "vlan": 20}, {"id": "x", "name": "Ohne VLAN"}],
            "devices": [{"id": "r", "name": "Router"}, {"id": "s", "name": "Switch", "ha_device": "abc", **switch},
                        *({"uplink": "s", **d} for d in devices)]})
        entry = next(d for d in data["devices"] if d["id"] == "s")
        self.result = compare.compare(entry, data, status or {}, live)
        return [(f["kind"], f["port"]) for f in self.result["findings"]]

    def test_parse_ports(self):
        for text, ports in (("5", [5]), ("Port 05", [5]), ("9, 10", [9, 10]), ("9+10", [9, 10]), ("SFP1", None), ("", None), ("1-2", None)):
            self.assertEqual(compare.parse_ports(text), ports, text)

    def test_all_fine(self):
        devices = [{"id": "a", "name": "A", "port": "1", "network": "lan"}, {"id": "b", "name": "B", "port": "Port 2", "network": "iot"},
                   {"id": "c", "name": "C", "port": "2", "network": "x"}, {"id": "v", "name": "VM", "uplink": "a", "port": "9"}]
        live = {1: port(untagged=1), 2: port(untagged=1, tagged=[20]), 3: port(link=False), 8: port()}
        self.assertEqual(self.run_compare(devices, live, uplink="r", uplink_port="8"), [])
        self.assertEqual([(p["port"], p["devices"], p["uplink"]) for p in self.result["ports"]],
                         [(1, ["a"], False), (2, ["b", "c"], False), (3, [], False), (8, [], True)])

    def test_wrong_vlan(self):
        devices = [{"id": "a", "name": "A", "port": "1", "network": "iot"}]
        self.assertEqual(self.run_compare(devices, {1: port(untagged=30)}), [("diff", 1)])
        self.assertEqual(self.run_compare(devices, {1: port()}), [])  # The switch does not use VLANs

    def test_unknown_and_disabled_port(self):
        devices = [{"id": "a", "name": "A", "port": "1"}, {"id": "b", "name": "B", "port": "9"}]
        self.assertEqual(self.run_compare(devices, {1: port(link=False, enabled=False)}), [("diff", 1), ("diff", None)])

    def test_online_without_link(self):
        devices = [{"id": "a", "name": "A", "port": "1"}]
        for online, seen, expected in ((True, AFTER, [("diff", 1)]), (True, BEFORE, []), (False, AFTER, []), (False, None, [])):
            status = {"a": {"online": online, "last_seen": seen}}
            self.assertEqual(self.run_compare(devices, {1: port(link=False)}, status), expected)
        # One of two bundled ports is enough, and an unknown port proves nothing.
        status = {"a": {"online": True, "last_seen": AFTER}}
        self.assertEqual(self.run_compare([{**devices[0], "port": "1,2"}], {1: port(link=False), 2: port()}, status), [])
        self.assertEqual(self.run_compare(devices, {1: port(link=None)}, status), [])

    def test_active_port_without_device(self):
        self.assertEqual(self.run_compare([], {1: port()}), [("diff", 1)])
        # It may be the uplink, whose own port is not documented.
        self.assertEqual(self.run_compare([], {1: port()}, uplink="r"), [("hint", 1), ("hint", None)])
        self.assertEqual(self.run_compare([], {1: port(), 2: port()}, uplink="r"), [("diff", 1), ("diff", 2), ("hint", None)])

    def test_uplink_without_link(self):
        self.assertEqual(self.run_compare([], {1: port(link=False)}, uplink="r", uplink_port="1"), [("diff", 1)])

    def test_text_that_is_no_number(self):
        self.assertEqual(self.run_compare([{"id": "a", "name": "A", "port": "SFP"}], {1: port(link=False)}), [("hint", None)])


if __name__ == "__main__":
    unittest.main()
