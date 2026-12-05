# Domownik: kontrakt API

Jeden dom na instancję. Backend w Go (`cmd/domownik/`, `internal/app/`), frontend w `web/`, aplikacja mobilna w `mobile/`. Frontend webowy używa wyłącznie ścieżek względnych (`api/state`, nie `/api/state`); aplikacja mobilna używa bazowego URL z wiodącym `/` i nagłówka `Authorization: Bearer <token>`.

Sesja web to ciasteczko HttpOnly (`401` = pokaż logowanie). Żądania z danymi mają `Content-Type: application/json`, chyba że zaznaczono inaczej. Błąd: status 4xx/5xx i `{"error":"tekst po polsku"}`. Czas w odpowiedziach to sekundy Unix; w formularzach lokalne `YYYY-MM-DDTHH:MM` (`Europe/Warsaw`). Wartości logiczne w `state`: `0`/`1`.

## Konto i logowanie

- `POST api/join` `{name,password,code}` — nowe konto (hasło min. 8 znaków, `#code=<kod>` w URL wpisuje kod automatycznie).
- `POST api/login` `{name,password}` — logowanie web (ciasteczko).
- `POST api/logout` — wylogowanie web.
- `GET api/demo/accounts` / `POST api/demo/login` `{id}` — lista i logowanie kafelkiem demo (aktywne tylko przy `DEMO_LOGINS=1`).
- `POST /api/mobile/login` `{name,password}` → `{token,expires}` — sesja mobilna (Bearer).
- `POST /api/mobile/push` `{token:"ExponentPushToken[...]"}` — rejestracja Expo Push.
- `POST /api/mobile/logout` — unieważnienie sesji mobilnej i tokenu push.
- `PATCH api/me` `{ics_url?:string, presence?:""|"home"|"away"}` (`""` = według kalendarza).
- `POST api/me/ics` surowy plik `.ics` (`text/calendar`) — import planu lekcji/pracy.

## GET api/state

```json
{
  "me": { "id": 1, "name": "...", "color": "...", "ics_url": "", "ics_error": "", "ics_at": 0, "feed": "cal/<token>.ics" },
  "invite": "kod domu",
  "vapid": "klucz publiczny Web Push",
  "today": "RRRR-MM-DD",
  "users": [{ "id": 1, "name": "...", "color": "...", "demo": 0, "status": "home|away", "until": 0, "manual": false, "wifi": false }],
  "events": [{ "id": 1, "user_id": 1, "title": "...", "start": 0, "end": 0, "source": "manual|chat|ics", "status": "home|away" }],
  "notifs": [{ "id": 1, "title": "...", "body": "...", "created": 0, "read": 0 }],
  "guard": {
    "status": "idle|counting|alarm",
    "deadline": 0,
    "delay": 60,
    "devices": [{ "id": 1, "name": "Telefon: ...", "trusted": 1, "connected": 0, "user_id": 1 }],
    "log": [{ "id": 1, "kind": "door|countdown|wifi|ok|guest|alarm|dismiss|device|reset", "text": "...", "created": 0, "device_id": null, "user_id": null }]
  }
}
```

Obecność (`status`): ręczny wybór z dzisiaj (`manual`) wygrywa do północy; bez niego zaufany telefon w Wi-Fi (`wifi`) lub kalendarz/sloty tygodniowe (`fixed_schedules`). Cudze wpisy `ics` mają tytuł `"Zajęte"`.

## Kalendarz, czat i agent domowy

- `GET api/events?from=unix&to=unix` → `{events}` (zakres maks. 62 dni).
- `POST api/events` `{title,start:"RRRR-MM-DDTHH:MM",end:"RRRR-MM-DDTHH:MM",source?:"manual"|"chat",status?:"home"|"away"}`.
- `DELETE api/events/{id}` — tylko własne wpisy.
- `POST api/chat` `{messages:[{role:"user"|"assistant",content}], session_id?, delivery?:"async"}` — wysyła wiadomość do agenta Hermes (`{event_id,status:"queued"}`) lub w trybie `CHAT_AGENT=legacy-llm` zwraca propozycje `{reply,actions}`.
- `GET api/chat/history?session_id=X&after=0` → `{messages,status}`.
- `POST /internal/agent/mcp` (Bearer `HOUSE_MCP_TOKEN`) — serwer MCP dla Hermesa (`answer(event_id,text)` i narzędzia kalendarza/domofonu).

## Strażnik

- `POST api/guard/door` — otwarcie drzwi (startuje odliczanie, gdy brak zaufanych telefonów w Wi-Fi).
- `POST api/guard/wifi` `{id, connected:bool}` — zmiana połączenia urządzenia z Wi-Fi.
- `POST api/guard/devices` `{name}` / `DELETE api/guard/devices/{id}` — zarządzanie urządzeniami gości.
- `POST api/guard/dismiss` — wyłączenie alarmu (`409`, gdy nie trwa).
- `PATCH api/guard` `{delay:int}` — czas odliczania (10–60 s).
- `POST api/guard/reset` — rozłączenie urządzeń i wyczyszczenie dziennika.
- `GET/PUT api/guard/camera` `{roi:{x,y,width,height}, enabled:bool}` — konfiguracja ROI kamery (0..1).
- `POST api/guard/camera/frame` — wysłanie klatki JPEG do analizy (weryfikacja 30 s + ostrzeżenie 10 s + detekcja gestu przez `WAVE_URL`).
- `GET api/guard/incidents`, `POST api/guard/incidents/{id}/confirm`, `GET api/guard/incidents/{id}/clip` — incydenty kamery i klipy MP4.
- `POST api/guard/presence` `{source:"gps",inside,observed_at,accuracy}` — obecność GPS z telefonu.
- `POST /internal/guard/presence` (Bearer `GUARD_ROUTER_TOKEN`) — obecność z routera Wi-Fi (`source:"wifi"`, `user_id`).

## Domofon AI

- `GET api/domofon` → `{visits, requests, expected_visitors, fixed_schedules}`.
- `GET api/domofon/events` (WebSocket z sesją web lub Bearer) — zdarzenia na żywo: `domofon.ready`, `domofon.request`, `domofon.visit`, `domofon.door_opened`, `agent.answer`, `guard.verify`, `guard.warning`, `guard.alarm`, `guard.cleared`.
- `POST api/domofon/visits` `{mode:"text"|"live"}` → `{id,token}` (token gościa ważny 10 min).
- `GET api/domofon/visits/{id}/text` (Bearer token gościa) / `POST api/domofon/visits/{id}/text` `{token,text}` → `{reply,visit}`.
- `GET api/domofon/visits/{id}/live?token=...` (WebSocket) — sesja audio Gemini Live (PCM16 LE mono 16 kHz wejście, 24 kHz wyjście; fallback na tekst przez `domofon.fallback`).
- `POST api/domofon/visits/{id}/open` — zdalne otwarcie drzwi przez domownika.
- `POST api/domofon/visits/{id}/end` `{token}` — zakończenie wizyty.
- `POST api/domofon/requests/{id}` `{decision:"reply"|"accept"|"reject"|"open", text?:string}`.
- `POST api/domofon/expected` `{name,purpose,start,end,action:"open"|"leave_package"|"message",instructions}` → `{id}`.
- `DELETE api/domofon/expected/{id}`.
- `POST api/domofon/schedules` `{weekday:1..7,start:"HH:MM",end:"HH:MM",title,status:"home"|"away"}` → `{id}`.
- `DELETE api/domofon/schedules/{id}`.

## Inne

- `POST api/push` — zapis subskrypcji Web Push (`PushSubscription.toJSON()`).
- `POST api/notifs/read` — oznaczenie powiadomień jako przeczytane.
- `POST api/demo` / `DELETE api/demo` — wczytanie / usunięcie danych przykładowych (`demo=1`).
- `GET health` — status bazy SQLite.
