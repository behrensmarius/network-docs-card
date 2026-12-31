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

    def test_incomplete_and_wan_ports(self):
        """Omada tells only about ports with PoE, and the internet needs no device."""
        entry = {"id": "s", "uplink": "", "ha_device": "abc"}
        data = {"networks": [], "devices": [entry, {"id": "a", "name": "A", "uplink": "s", "port": "9", "network": ""}]}
        live = {1: {**port(), "wan": True}, 2: port(link=None)}
        self.assertEqual(compare.compare(entry, data, {}, live, False)["findings"], [])
        self.assertEqual(len(compare.compare(entry, data, {}, live, True)["findings"]), 1)
        # A gateway is connected upwards by its internet port, unless the user says otherwise.
        entry.update(uplink="r", uplink_port="")
        data["devices"].append({"id": "r", "name": "Router", "uplink": "", "port": "", "network": ""})
        result = compare.compare(entry, data, {}, {1: {**port(), "wan": True}, 2: port()}, False)
        self.assertEqual(([p["uplink"] for p in result["ports"]], [(f["kind"], f["port"]) for f in result["findings"]]), ([True, False], [("diff", 2)]))


class AttachTest(unittest.TestCase):
    """box - switch - (nas, ap - tv), and a phone without connection."""

    def attach(self, attributes, mac="02:00:00:00:00:0a", names=(), **changes):
        devices = [{"id": "box", "name": "Box"}, {"id": "switch", "name": "Switch", "uplink": "box"}, {"id": "ap", "name": "Flur", "uplink": "switch", "mac": "020000000001"},
                   {"id": "other", "name": "Keller", "uplink": "box"}, {"id": "nas", "name": "NAS", "uplink": "switch", "port": "3", "mac": "02000000000a"},
                   {"id": "phone", "name": "Handy", "ip": "192.168.1.9"}, {"id": "lost", "name": "Verloren"}]
        for dev in devices:
            dev.update(changes.get(dev["id"], {}))
        data = model.load_import({"devices": devices})
        report = {**compare.read_report(attributes), "mac": mac, "ip": attributes.get("ip"), "source": "Test"}
        macs = {d["id"]: {d["mac"]} if d["mac"] else set() for d in data["devices"]}
        names = {d["name"].casefold(): {d["id"]} for d in data["devices"]} | dict(names)
        return compare.attach(data, [report], macs, names)

    def test_read_report(self):
        fritz = compare.read_report({"connected_to": "fritz.repeater", "connection_type": "WLAN", "ssid": "Heim"})
        self.assertEqual((fritz["to_name"], fritz["wireless"], fritz["ssid"]), ("fritz.repeater", True, "Heim"))
        self.assertFalse(compare.read_report({"connected_to": "fritz.box", "connection_type": "LAN", "ssid": None})["wireless"])
        self.assertEqual(compare.read_report({"wireless": True, "ap_mac": "x", "ap_name": "Flur", "ssid": "Heim"})["to_mac"], "x")
        self.assertEqual(compare.read_report({"connection_type": "wired", "connected_switch": "SG"})["to_name"], "SG")
        self.assertIsNone(compare.read_report({"mac": "x", "ip": "y"}))

    def test_wired(self):
        lan = {"connection_type": "LAN"}
        # A FRITZ!Box sees everything behind a switch as its own.
        self.assertEqual(self.attach({**lan, "connected_to": "Box"})["nas"]["kind"], "")
        self.assertEqual(self.attach({**lan, "connected_to": "Keller"})["nas"], {"to": "other", "name": "Keller", "kind": "diff", "port": None, "ssid": None, "wireless": False, "source": "Test"})
        # The documentation of the switch ends in nothing, so the box cannot be above it.
        self.assertEqual(self.attach({**lan, "connected_to": "Box"}, switch={"uplink": ""})["nas"]["kind"], "hint")
        self.assertEqual(self.attach({**lan, "connected_to": "Unbekannt"})["nas"]["to"], None)

    def test_port(self):
        report = {"wireless": False, "switch_name": "Switch"}
        self.assertEqual(self.attach({**report, "switch_port": 3})["nas"]["kind"], "")
        self.assertEqual(self.attach({**report, "switch_port": 4})["nas"]["kind"], "diff")

    def test_wireless(self):
        found = self.attach({"wireless": True, "ap_mac": "02:00:00:00:00:01", "ssid": "Heim", "ip": "192.168.1.9"}, mac="02:00:00:00:00:99")
        self.assertEqual((found["phone"]["to"], found["phone"]["kind"]), ("ap", ""))  # Found by its IP address
        self.assertEqual(self.attach({"wireless": True, "ap_name": "Flur"})["nas"]["kind"], "hint")

    def test_never_offers_a_circle(self):
        found = self.attach({"connected_to": "NAS", "connection_type": "LAN"}, mac="02:00:00:00:00:01", ap={"uplink": "switch"}, nas={"uplink": "ap"})
        self.assertIsNone(found["ap"]["to"])

    def test_ambiguous_name(self):
        self.assertIsNone(self.attach({"connected_to": "SG", "connection_type": "LAN"}, names={"sg": {"switch", "other"}})["nas"]["to"])


if __name__ == "__main__":
    unittest.main()
