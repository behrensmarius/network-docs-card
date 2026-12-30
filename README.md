# Network Docs Card

Dashboard-Karte für Home Assistant, die dein Heimnetz dokumentiert: Geräte nach VLAN, Verbindungen als Baum und Links zu allen Weboberflächen. Mit Suche und optionalem Online-Status.

Alle Netzdaten stehen nur in deiner Dashboard-Konfiguration. Dieses Repository enthält ausschließlich Beispieldaten.

## Installation über HACS

1. HACS → Menü (drei Punkte) → **Benutzerdefinierte Repositories**
2. URL dieses Repositorys eintragen, Kategorie **Dashboard**
3. **Network Docs Card** herunterladen und den Browser neu laden
4. Im Dashboard **Karte hinzufügen → Manuell** und die Konfiguration einfügen

## Konfiguration

Ein vollständiges Beispiel steht in [examples/network-docs.yaml](examples/network-docs.yaml).

| Option | Bedeutung |
|---|---|
| `title` | Überschrift |
| `default_tab` | `devices`, `topology` oder `services` |
| `networks` | Liste mit `id`, `name`, `vlan`, `subnet`, `color`, `note` |
| `devices` | Liste der Geräte (Pflicht) |

Felder je Gerät: `name` (Pflicht), `id`, `ip`, `mac`, `network`, `url`, `note`, `type`, `uplink` (die `id` des Geräts, an dem es hängt), `port` (Port am Uplink), `link` (z. B. `10G` oder `WLAN`), `entity`.

`entity` steuert den Statuspunkt, z. B. mit einem `binary_sensor` der Ping-Integration oder einem `device_tracker`. Ohne `entity` bleibt der Punkt leer.

Trage keine Passwörter ein: Die Konfiguration kann jeder lesen, der das Dashboard sieht.
