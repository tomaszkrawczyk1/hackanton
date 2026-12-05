# Lares

> Domowy opiekun z AI: odbiera domofon, pilnuje drzwi i pamięta, kto jest w domu.

Lares to system domowy łączący serwer Go + SQLite, panel webowy React (neo-brutalizm `v02`) oraz aplikację mobilną Expo (`mobile/`). Nazwa pochodzi od rzymskich Larów, opiekunów domowego ogniska.

> **Uwaga o nazwie:** produkt nazywa się Lares, ale identyfikatory techniczne (moduł Go, binarka i katalog `cmd/domownik`, plik `domownik.db`, jednostki `domownik*.service`) zachowują historyczną nazwę `domownik`. Dzięki temu istniejące wdrożenia i skrypty działają bez zmian.

## Spis treści

- [Główne funkcje](#główne-funkcje)
- [Jak to działa](#jak-to-działa)
- [Stos technologiczny](#stos-technologiczny)
- [Architektura](#architektura)
- [Struktura repozytorium](#struktura-repozytorium)
- [Uruchomienie lokalne](#uruchomienie-lokalne)
- [Zmienne środowiskowe](#zmienne-środowiskowe)
- [Demo](#demo-tailscale-kafelki-nagrania)
- [Testy](#testy)
- [Deploy](#deploy)
- [Rozwiązywanie problemów](#rozwiązywanie-problemów)

## Główne funkcje

- **Domofon AI** — rozmowa z gościem przy drzwiach w trybie głosowym (Gemini Live WebSocket) lub tekstowym (function calling), rozpoznawanie zapowiedzianych wizyt, powiadomienia i zdalne otwieranie drzwi z aplikacji.
- **Strażnik** — wykrywanie włamań łączące czujnik drzwi/kamerę (ROI + nagrania, detekcja gestu machania MoViNet na GPU PC) z obecnością domowników (Wi-Fi routera, GPS z telefonu, kalendarz). Odliczanie (weryfikacja 30 s + ostrzeżenie 10 s), alarm na wszystkich ekranach i powiadomienia push.
- **Agent domowy (Hermes)** — asynchroniczny czat z agentem przez `HERMES_URL` + MCP (`POST /internal/agent/mcp`), który odpowiada przez `answer()`, zarządza kalendarzem, zapowiedziami gości i odpowiada na pytania z domofonu.
- **Kalendarz i obecność** — wspólny kalendarz domu, import iCal (`.ics` / URL), eksport własnego feedu `cal/<token>.ics` oraz tygodniowe sloty obecności (`fixed_schedules`).

## Jak to działa

**Gość przy drzwiach.** Gość otwiera panel gościa (`/#domofon-gosc`) i rozmawia z Domofonem AI głosowo (Gemini Live) lub tekstowo. Asystent porównuje to, co mówi gość, z zapowiedzianymi wizytami, powiadamia domowników i pozwala im zdalnie otworzyć drzwi z aplikacji.

**Włamanie lub wejście domownika.** Otwarcie drzwi (czujnik lub kamera) uruchamia Strażnika, jeśli nikt zaufany nie jest w domu. Obecność wynika z kolejno: ręcznego wyboru z dzisiaj, zaufanego telefonu w Wi-Fi routera, kalendarza i tygodniowych slotów. Strażnik przechodzi stany `idle` → `counting` → `alarm`. Weryfikacja trwa 30 s, potem następuje 10 s ostrzeżenia. Alarm można wyciszyć w aplikacji albo gestem machania rozpoznanym na PC z GPU.

**Czat z agentem domu.** Wiadomości z czatu trafiają asynchronicznie do agenta Hermes. Agent odpowiada przez narzędzie MCP `answer()`, może też dodawać wydarzenia do kalendarza i zarządzać zapowiedziami gości.

## Stos technologiczny

| Warstwa | Technologie |
| --- | --- |
| Backend | Go 1.26, SQLite, HTTP + WebSocket |
| Web | React, Vite, TypeScript, osadzony w binarce Go (`web/embed.go`) |
| Mobile | Expo / React Native, TypeScript, Expo Push |
| AI | bramka LLM zgodna z OpenAI, Gemini Live (głos), Hermes Gateway + MCP |
| Wizja | MoViNet na PC z GPU (detekcja gestu), `ffmpeg` (klipy kamery) |
| Deploy | statyczna binarka Go, `systemd`, skrypt `deploy.sh` |

## Architektura

```text
  [Panel Gościa /#domofon-gosc] ──WS/REST──┐
  [Web React (osadzony w Go)]   ──REST/WS──┼──▶ [Backend Go: cmd/domownik] ──▶ [SQLite]
  [Mobile Expo (Bearer + Push)] ──REST/WS──┘       │          │          │
                                                   │          │          └──▶ [Expo Push / Web Push]
                                      LLM / Live ──┘          ├──▶ [Hermes Gateway] ◀──MCP──┐
                                      (127.0.0.1:8484)        │    (/internal/agent/mcp)    │
                                                              └──▶ [PC Wave (MoViNet GPU)] ─┘
                                                                   (WAVE_URL, np. :18767)
```

## Struktura repozytorium

- `cmd/domownik/` — punkt wejścia serwera (`main.go`), osadzający zbudowany frontend z `web/embed.go`.
- `cmd/llm-public/` — publiczne proxy LLM (`llm-public.service`; obecnie nieużywane przez aktywne funkcje aplikacji).
- `internal/app/` — logika backendu (API HTTP/WS, baza SQLite, Domofon AI, Strażnik, agent Hermes/MCP, kalendarz, powiadomienia).
- `web/` — aplikacja webowa React + Vite (wariant `v02`).
- `mobile/` — aplikacja mobilna Expo (React Native).

## Uruchomienie lokalne

Wymagania: Go 1.26+, Node.js 22.12+ (npm), opcjonalnie `ffmpeg` (klipy kamery Strażnika) oraz lokalna bramka LLM na `127.0.0.1:8484`.

### 1. Frontend i backend Go

Serwer Go osadza `web/dist` w binarce, więc przed kompilacją Go zbuduj frontend:

```sh
cd web && npm ci && npm run build
cd ..
go build -o domownik ./cmd/domownik
INSECURE=1 COOKIE_PATH=/ ./domownik
```

Aplikacja startuje pod `http://127.0.0.1:8797/` (panel gościa pod `/#domofon-gosc`). Kod zaproszenia do pierwszego konta odczytasz z bazy:

```sh
sqlite3 domownik.db "SELECT value FROM settings WHERE key='invite'"
```

### 2. Aplikacja mobilna (Expo)

```sh
cd mobile
npm ci
EXPO_PUBLIC_USE_MOCK=0 EXPO_PUBLIC_API_URL=http://127.0.0.1:8797 npm start
```

Na fizycznym telefonie podaj adres IP serwera osiągalny w sieci lokalnej lub przez Tailscale zamiast `127.0.0.1`.

### 3. Agent domowy (Hermes)

Uruchom Hermes Gateway w osobnym `HERMES_HOME` na loopbacku z tymi samymi sekretami co backend (`HERMES_API_KEY` = `API_SERVER_KEY`, `HOUSE_MCP_TOKEN` w nagłówku MCP):

```sh
API_SERVER_HOST=127.0.0.1 API_SERVER_PORT=18642 API_SERVER_KEY=<klucz> \
  hermes gateway run --no-supervise
```

W `config.yaml` Hermesa skonfiguruj `mcp_servers.domownik.url` na `http://127.0.0.1:8797/internal/agent/mcp` z nagłówkiem `Authorization: Bearer <HOUSE_MCP_TOKEN>`. Przy braku `HERMES_URL` czat może działać w trybie awaryjnym `CHAT_AGENT=legacy-llm`.

### 4. Usługa machania na PC (MoViNet GPU)

Detekcja gestu wyciszenia alarmu działa na PC z GPU i jest wystawiona lokalnie pod tunelem `WAVE_URL` (domyślnie `http://127.0.0.1:18767`, jednostka `domownik-wave-tunnel.service`). Gdy PC jest niedostępny, Strażnik zapisuje klip lokalnie i przechodzi w ostrzeżenie z informacją o braku weryfikacji.

## Zmienne środowiskowe

| Zmienna | Domyślnie | Opis |
| --- | --- | --- |
| `ADDR` | `127.0.0.1:8797` | Adres nasłuchu HTTP/WS serwera. |
| `DB` | `domownik.db` | Ścieżka do pliku SQLite. |
| `INSECURE` | `""` | Ustaw `1` dla lokalnego HTTP bez TLS. |
| `COOKIE_PATH` | `""` | Ustaw `/` przy serwowaniu z głównego katalogu hosta. |
| `LLM_URL` | `http://127.0.0.1:8484/v1` | Bazowy URL bramki OpenAI-compatible dla Domofonu/czatu. |
| `LLM_KEY` | `""` | Opcjonalny klucz Bearer dla `LLM_URL`. |
| `LLM_MODEL` | `opencode/deepseek-v4.1-flash-1017` | Model tekstowy (Domofon tekstowy / czat fallback). |
| `LIVE_URL` | `ws://127.0.0.1:8484/v1/realtime` | Endpoint WebSocket dla Gemini Live. |
| `LIVE_MODEL` | `gemini-free/gemini-3.8-live` | Model głosowy Gemini Live. |
| `HERMES_URL` | `""` | Adres API Hermes Gateway (np. `http://127.0.0.1:18642`). |
| `HERMES_API_KEY` | `""` | Token Bearer dla `HERMES_URL`. |
| `HOUSE_MCP_TOKEN` | `""` | Token Bearer wymagany na `POST /internal/agent/mcp`. |
| `CHAT_AGENT` | `""` | Ustaw `legacy-llm`, aby wymusić awaryjny tryb czatu bez Hermesa. |
| `WAVE_URL` | `http://127.0.0.1:18767` | Adres usługi detekcji gestu (tunel do PC GPU). |
| `GUARD_DEMO` | `""` | Ustaw `1`, aby włączyć tryb demo Strażnika (symulowane Wi-Fi/gest). |
| `GUARD_ROUTER_TOKEN` | `""` | Token Bearer dla `POST /internal/guard/presence`. |
| `DEMO_LOGINS` | `""` | Ustaw `1`, aby włączyć kafelki szybkiego logowania demo. |
| `DEMO_LOGIN_MEMBER_IDS` | `""` | Lista ID kont dopuszczonych do logowania kafelkiem. |
| `EXPO_ACCESS_TOKEN` | `""` | Opcjonalny token dla Expo Push API. |

## Demo (Tailscale, kafelki, nagrania)

- Środowisko demo uruchamia `~/sandbox/domownik-spikes/demo/start.py` (lokalnie) lub jednostka `domofon-demo.service` (Tailscale: web `http://100.124.70.68:18830/`, panel gościa `/#domofon-gosc`, Expo web `http://100.124.70.68:18832/`).
- Na ekranie logowania przy `DEMO_LOGINS=1` dostępne są kafelki domowników (np. Marta, Tomek).
- W zakładce **Strażnik** w trybie pliku wideo/obrazu użyj nagrań z `~/sandbox/domownik-spikes/demo/`:
  - `alarm.mp4` — przejście od detekcji ruchu przez ostrzeżenie do alarmu.
  - `gest.mp4` — wyciszenie alarmu gestem machania.

## Testy

```sh
go vet ./...
go test ./...
cd web && npm run build
cd ../mobile && npx tsc --noEmit
```

Kontrakt API znajduje się w [API.md](API.md).

## Deploy

Skrypt `./deploy.sh` buduje frontend (`web`), kompiluje statyczną binarkę Go (`./cmd/domownik`), wysyła ją na `srv@srv`, restartuje `domownik.service` i weryfikuje odpowiedź `https://dashboard.zxcvbnms.dev/`. Z `DEPLOY_LOCAL=1` skrypt wykonuje te same kroki lokalnie, bez SSH.

## Rozwiązywanie problemów

| Objaw | Przyczyna i rozwiązanie |
| --- | --- |
| `go build` kończy się błędem o brakującym `web/dist` | Frontend jest osadzany w binarce. Najpierw uruchom `cd web && npm ci && npm run build`. |
| Strona ładuje się, ale logowanie nie zapisuje sesji | Na lokalnym HTTP ustaw `INSECURE=1` i `COOKIE_PATH=/`. |
| Nie znam kodu zaproszenia do pierwszego konta | Odczytaj go z bazy poleceniem z sekcji „Frontend i backend Go". |
| Telefon nie łączy się z serwerem | `127.0.0.1` wskazuje na sam telefon. Ustaw `EXPO_PUBLIC_API_URL` na adres w LAN lub Tailscale. |
| Czat nie odpowiada | Sprawdź `HERMES_URL`, `HERMES_API_KEY` i `HOUSE_MCP_TOKEN`. Bez Hermesa użyj `CHAT_AGENT=legacy-llm`. |
| Domofon nie odpowiada głosem | Sprawdź, czy bramka LLM działa pod `LLM_URL` i `LIVE_URL` (domyślnie `127.0.0.1:8484`). |
| Alarm nie reaguje na machanie | PC z GPU jest nieosiągalny pod `WAVE_URL`. Strażnik zapisuje klip lokalnie i ostrzega o braku weryfikacji. |
| Brak klipów z kamery Strażnika | Zainstaluj `ffmpeg` (`sudo dnf install ffmpeg` na Fedorze). |
