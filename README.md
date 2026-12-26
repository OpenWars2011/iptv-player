# IPTV Player

Ein kostenloser IPTV-Player für Windows, der lokal auf deinem PC läuft.

- Über 21.000 frei verfügbare Sender und Radios, sortiert nach Land, Sprache und Art
- TV-Guide als Zeitraster mit „Heute 20:15“, eigene XMLTV-Quellen möglich
- Suche über Sender, TV-Programm und Mediatheken (ARD, ZDF, Arte, ORF, SRF, 3sat … über [MediathekViewWeb](https://mediathekviewweb.de))
- Live-TV anhalten, zurückspulen und für private Zwecke aufnehmen (keine kopiergeschützten Sender)
- Fällt ein Stream aus, springt der Player zur nächsten Quelle desselben Senders
- Multiview mit 2 bis 4 Sendern, Zapping-Modus, drehbare Weltkarte, eigener Sender mit eigenem Programm
- Sport-Alarm bei Anpfiff und Toren deiner Teams
- Handy als Fernbedienung per QR-Code
- Live-Untertitel mit Übersetzung ins Deutsche (experimentell, rechnet auf deinem PC, lädt beim ersten Mal ca. 190 MB)
- [Aktienkompass](https://www.aktienkompass.app) TV und Radio
- Mit einem Klick auf den Fernseher senden: Chromecast, Google TV, Apple TV (AirPlay) oder Smart-TVs mit DLNA
- Eigene Senderliste (M3U) aus den Favoriten für VLC auf Apple TV, Android TV und IPTV-Apps
- Live-Ergebnisse aus 15 Sportarten mit Tabellen, dazu Sport-News aus 18 Quellen
- Sender-Check, der zeigt, welche Sender gerade laufen
- Zugriff vom Handy im eigenen WLAN, mit Login

## Download

Unter **[Releases](../../releases/latest)**:

- **`IPTV-Player-Setup.exe`** – Installer (empfohlen). Node.js ist enthalten, keine Administratorrechte nötig.
- `IPTV-Player.zip` – Version ohne Installation, braucht [Node.js](https://nodejs.org).

## Installation

1. `IPTV-Player-Setup.exe` herunterladen und starten. Bei „Der Computer wurde geschützt“ auf „Weitere Informationen“ und „Trotzdem ausführen“ klicken (das Programm ist nicht signiert).
2. „Installieren“ klicken. Optional: Desktop-Verknüpfung und Start mit Windows.
3. Der Player öffnet sich im eigenen Fenster. Unter „Registrieren“ ein Konto anlegen.

Deinstallieren: Windows-Einstellungen → Apps → IPTV Player.

## Auf den Fernseher senden

Beim laufenden Sender auf **📺 Auf TV** klicken. Beim ersten Mal den WLAN-Zugriff einschalten und in der Windows-Firewall „Zugriff zulassen“ (private Netzwerke) wählen. Der Fernseher bekommt eine zeitlich begrenzte Adresse, die nur den Stream freigibt.

**Apple TV:** Vom iPhone, iPad oder Mac den Player in Safari öffnen und „AirPlay wählen“ tippen. Oder unter „Senderliste für TV-Apps“ einen Link aus deinen Favoriten erstellen und ihn in **VLC** auf dem Apple TV unter *Netzwerk → Netzwerkstream öffnen* eintragen.

## App für Android-Handy und Android TV

**Beta:** Unter **[Releases](../../releases/latest)** `IPTV-Player-Android.apk` laden, auf dem Gerät öffnen und die Installation aus dieser Quelle erlauben. Die App läuft ohne PC und ohne Konto, ab Android 6.0. Der Quellcode liegt im Ordner `android`, GitHub baut die App automatisch (Reiter **Actions**).

Wer die App selbst baut, hinterlegt unter *Settings → Secrets* einen eigenen Schlüssel, damit sich Updates einspielen lassen: `ANDROID_KEYSTORE_B64` (Keystore als Base64, Alias `iptv`) und `ANDROID_KEYSTORE_PASS`.

## Voraussetzungen

Windows 10 oder 11, Microsoft Edge oder Google Chrome. Für das Senden: Chromecast, Google TV oder ein DLNA-fähiger Smart-TV im selben WLAN.

## Hinweis

Der Player enthält keine Sendungen. Er spielt nur Streams ab, die die Anbieter frei ins Internet stellen, und lädt dafür öffentliche Senderlisten (u. a. [Free-TV/IPTV](https://github.com/Free-TV/IPTV) und [iptv-org](https://github.com/iptv-org/iptv)). Manche Sender sind nur in ihrem Land empfangbar oder zeitweise offline; kopiergeschützte Sender öffnen den offiziellen Player des Anbieters.

Du bist selbst dafür verantwortlich, die Nutzungsbedingungen der Sender und die Gesetze in deinem Land einzuhalten. Sportdaten stammen aus öffentlichen Schnittstellen (ESPN, OpenLigaDB), News aus den RSS-Feeds der jeweiligen Redaktionen. Der Installer enthält [Node.js](https://nodejs.org) (MIT-Lizenz).

## Lizenz

MIT, siehe [LICENSE](LICENSE).
