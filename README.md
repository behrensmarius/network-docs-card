# Network Docs

Integration für Home Assistant, mit der du dein Heimnetz grafisch dokumentierst. Alles wird in der Oberfläche gepflegt, YAML ist nicht nötig.

- **Karte:** Welches Gerät hängt an welchem Port. Umstecken per Ziehen, mit Rückgängig.
- **Geräte:** Liste nach Netz und IP, mit DHCP oder fester Adresse, MAC und Notiz.
- **Dienste:** Kacheln mit Links zu allen Weboberflächen.
- **Online-Status:** Home Assistant prüft alle Geräte einmal pro Minute (Ping, sonst die Webadresse). Alternativ zählt der Zustand einer Entität.
- **Live-Daten:** Jeder Eintrag lässt sich mit einem Gerät in Home Assistant verknüpfen. Network Docs zeigt dessen Werte und Ports und meldet, was nicht zur Dokumentation passt.
- **Hilfen:** Freie IP vorschlagen, doppelte IPs verhindern, Netz anhand der IP erkennen.
- **Sichern und Importieren** als Datei (JSON, Import auch als YAML). Vor jedem Import wird der alte Stand automatisch gesichert.

Die Seite sehen nur Administratoren. Deine Daten bleiben in Home Assistant und sind in dessen Backups enthalten.

## Installation über HACS

[![Network Docs in HACS öffnen](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=behrensmarius&repository=network-docs-card&category=integration)

Der Button öffnet dieses Repository direkt in HACS in deinem Home Assistant. Dann geht es mit Schritt 3 weiter. Ohne Button:

1. HACS → Menü mit den drei Punkten → **Benutzerdefinierte Repositories**
2. Adresse dieses Repositorys eintragen, Typ **Integration**
3. **Network Docs** herunterladen und Home Assistant neu starten
4. **Einstellungen → Geräte & Dienste → Integration hinzufügen → Network Docs**

Danach steht **Netzwerk** in der Seitenleiste.

## Geräte mit Home Assistant verknüpfen

Öffne einen Eintrag und wähle bei **Gerät in Home Assistant** das passende Gerät. Das geht mit jedem Gerät aus jeder Integration. Leere Felder wie Name, IP und MAC werden dabei vorgeschlagen, gespeichert wird erst mit **Speichern**. Danach zeigt Network Docs die Werte des Geräts live an.

Was Home Assistant darüber hinaus weiß, hängt von der Integration ab:

| Integration | Ports | Wo ein Gerät angeschlossen ist |
| --- | --- | --- |
| [Goodtop](https://github.com/behrensmarius/ha-goodtop-switch), [TP-Link](https://github.com/behrensmarius/ha-tplink-sg), [HPE 1820](https://github.com/behrensmarius/ha-hpe-1820) | Verbindung, Tempo, VLAN, PoE | – |
| FRITZ!Box Tools | – | FRITZ!Box oder Repeater, WLAN oder Kabel (nur mit Mesh) |
| TP-Link Omada (in Home Assistant enthalten) | Gateway: Verbindung. Switch: nur PoE | – |
| [Omada](https://github.com/zachcheatham/ha-omada) (HACS) | – | Access Point |
| [Omada Open API](https://github.com/bullitt186/ha-omada-open-api) (HACS) | nur PoE | Access Point oder Switch |

### Anschluss abgleichen

Network Docs erkennt Geräte an der MAC-Adresse, ersatzweise an der IP. Weicht der gemeldete Anschluss ab, steht das im Eintrag, und **Übernehmen** trägt ihn ein. Bei Geräten im WLAN zählt das nicht als Abweichung, weil sie den Access Point wechseln. Eine FRITZ!Box sieht alles hinter einem Switch als direkt angeschlossen, das berücksichtigt Network Docs.

### Ports abgleichen

1. Hängt der Switch an einem anderen Gerät, bei **Eigener Port, der dorthin führt** den Port des Switches eintragen.
2. Bei den angeschlossenen Geräten unter **Port dort** die Portnummer eintragen, zum Beispiel `5`, oder `9, 10` bei gebündelten Ports.

Danach zeigt die Karte die Ports am Switch. Ein Tipp darauf öffnet die Einzelheiten. Gemeldet wird, wenn

- ein Gerät in einem anderen VLAN eingetragen ist als sein Port,
- ein Port aktiv ist, aber kein Gerät eingetragen ist,
- ein Gerät online ist, sein Port aber keine Verbindung hat,
- der eingetragene Port abgeschaltet ist oder nicht existiert,
- der eigene Port zum übergeordneten Gerät keine Verbindung hat.

Network Docs ändert von selbst nichts, weder an deinen Geräten noch an deiner Dokumentation.

## Gut zu wissen

- Wer die Integration löscht, löscht auch die Dokumentation. Vorher über das Menü **Als Datei sichern**.
- Aufgehoben wird nur der Stand vor dem letzten Import. Zurück geht es über das Menü **Stand vor dem Import**.
- „Freie IP“ kennt nur eingetragene Geräte, nicht den DHCP-Bereich deines Routers.
- Trage keine Passwörter in Notizen ein.
