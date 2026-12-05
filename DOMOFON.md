# Domofon AI

Panel demo korzysta z istniejącego logowania. Kamera ani sprzęt nie są wymagane. Go przechowuje wizyty w SQLite, łączy się z lokalną bramką i wykonuje narzędzia. Przeglądarka wysyła wyłącznie tekst i audio. Drugi zalogowany panel pokazuje pytania, połączenia i decyzje domowników. Przekaźnik jest symulowany.

## Kontrakt dla mobile/ i web/

Expo używa bazowego URL Domownika i ścieżek z wiodącym `/`. Panel webowy zachowuje względne ścieżki. Te same endpointy obsługują ciasteczko web i nagłówek `Authorization: Bearer <token>` aplikacji mobilnej, poza operacjami panelu gościa, które używają tokenu wizyty.

- `POST /api/mobile/login` `{name,password}` → `{token,expires}`. Konto Domownika. Zapisz token w Expo SecureStore.
- `POST /api/mobile/push` `{token:"ExponentPushToken[...]"}` → `{ok:true}`. Rejestruje urządzenie zalogowanego domownika do Expo Push.
- `POST /api/mobile/logout` z Bearer → `{ok:true}`. Unieważnia sesję mobilną i jej rejestrację push.
- `GET /api/domofon/events` (WS z nagłówkiem Bearer albo sesją web) → `{type:"domofon.ready"}`, następnie `{type:"domofon.request",request:Request}`, `{type:"domofon.visit",visit_id}` lub `{type:"domofon.door_opened",visit_id,opened}`. Po połączeniu, reconnect i otrzymaniu zdarzenia odśwież `GET /api/domofon`. Polling działa także bez push i WS.

JSON i błędy jak w API.md. Czasy odpowiedzi to sekundy Unix, czasy wejściowe w formularzach to lokalne `YYYY-MM-DDTHH:MM` (Europe/Warsaw).

- `GET api/domofon` → `{visits: Visit[], requests: Request[], expected_visitors: Expected[], fixed_schedules: Schedule[]}`. Można odpytywać co 2 s, gdy zakładka jest aktywna.
- `POST api/domofon/visits` `{mode:"text"|"live"}` → `{id,token}`. Token losowy, ważny 10 min w danym trybie. Panel gościa używa wyłącznie endpointów poniżej. Token zostaje w pamięci, bez zapisu w localStorage.
- `POST api/domofon/visits/{id}/text` `{token,text}` → `{reply,visit:Visit}`. Brak odpowiedzi modelu to błąd HTTP. Odpowiedzi domownika dopisują się do transkryptu również między turami.
- `GET api/domofon/visits/{id}/text` z nagłówkiem `Authorization: Bearer <token>` → `{visit:Visit}`. Polling panelu tekstowego pokazuje dopisane odpowiedzi i otwarcie.
- `POST api/domofon/visits/{id}/open` (sesja domownika, pusty body) → `{ok:true}`. Ręczne zatwierdzenie podczas aktywnej wizyty.
- `POST api/domofon/visits/{id}/end` `{token}` → `{ok:true}`.
- `POST api/domofon/requests/{id}` `{decision:"reply"|"accept"|"reject"|"open",text?:string}` → `{ok:true}`. Pytanie wymaga odpowiedzi tekstowej. Połączenie obsługuje accept/reject z opcjonalną wiadomością tekstową. Prośbę o wejście można zatwierdzić przez open lub odrzucić przez reject. Tylko adresat połączenia może odpowiedzieć. Pierwsza decyzja rozstrzyga sprawę. Odpowiedź po zakończeniu wizyty pozostaje w historii, decyzja open działa tylko podczas wizyty.
- `POST api/domofon/expected` `{name,purpose,start,end,action:"open"|"leave_package"|"message",instructions}` → `{id}`. Name to krótka, charakterystyczna nazwa do dopasowania, np. „InPost” lub „koleżanki Zosi”.
- `DELETE api/domofon/expected/{id}` → `{ok:true}`.
- `POST api/domofon/schedules` `{weekday:1..7,start:"HH:MM",end:"HH:MM",title,status:"home"|"away"}` → `{id}`. Poniedziałek = 1. Slot dotyczy zalogowanego domownika i mieści się w jednym dniu.
- `DELETE api/domofon/schedules/{id}` → `{ok:true}`. Tylko własny slot.

```ts
type Visit = {id:number, mode:"live"|"text", name:string, purpose:string,
  created:number, ended:number, transcript:{role:"visitor"|"assistant"|"member"|"system",text:string,at:number}[],
  outcome:string, opened:number}
type Request = {id:number, visit_id:number, kind:"question"|"call"|"open",
  member_id:number|null, text:string, decision:string, answer:string, created:number}
type Expected = {id:number,user_id:number,name:string,purpose:string,start:number,end:number,
  action:"open"|"leave_package"|"message",instructions:string}
type Schedule = {id:number,user_id:number,weekday:number,start:string,end:string,title:string,status:"home"|"away"}
```

`ended` i `opened` są zerami przed zdarzeniem. `decision` jest pusty do czasu decyzji. Tablice mogą być puste. Tryb awaryjny `CHAT_AGENT=legacy-llm` obsługuje wcześniejsze akcje czatu `expected`, `schedule` i `domofon_reply` jako propozycje zatwierdzane przez właściwy endpoint REST.

### WebSocket

`GET api/domofon/visits/{id}/live?token=...` (ws/wss, ten sam host i ścieżka bazowa co aplikacja). Jeden WebSocket na wizytę. Zamknięcie kończy wizytę, chyba że serwer zgłosi przejście na tekst. Serwer po konfiguracji upstream wysyła `{type:"domofon.ready"}`. Klient wysyła:

- `{type:"input_audio_buffer.append",audio:"base64 PCM16 LE mono 16 kHz"}`, automatyczne VAD, opcjonalnie `{type:"input_audio_buffer.commit"}`.
- `{type:"conversation.item.create",item:{type:"message",role:"user",content:[{type:"input_text",text:"..."}]}}` i następnie `{type:"response.create"}`.

Serwer przekazuje `response.audio.delta` (pole `delta`, base64 PCM16 LE mono 24 kHz), `response.audio_transcript.delta`, `conversation.item.input_audio_transcription.completed`, `response.done` i `error`. `{type:"domofon.door_opened",visit_id,opened}` oznacza impuls symulowanego przekaźnika. Błędy po upgrade: `{type:"error",error:{message}}`. Klient nie może konfigurować modelu, dodawać narzędzi ani podsyłać ich wyników.

## Dane i zasady

`fixed_schedules` przechowuje tygodniowe sloty. Ręczna obecność z bieżącego dnia zastępuje plan. Jawny wpis obecności w domu ma pierwszeństwo przed pokrywającą się nieobecnością. Widoczne zdarzenia kalendarza mają pierwszeństwo przed slotami. Kalendarz zachowuje dotychczasowe znaczenie nieobecności poza wpisami z `status:"home"` (`POST api/events` przyjmuje pole opcjonalne, `api/state` je zwraca).

`expected_visitors` przechowuje okno i instrukcję, `visits` czas, dane gościa, wynik i otwarcie, `visit_transcript` wypowiedzi, `domofon_requests` pytania i decyzje, a `mobile_sessions` i `expo_devices` sesje i urządzenia. Narzędzia serwera: `register_visit`, `presence`, `open_door`, `call_member`, `ask_members`. Serwer dopasowuje nazwę w aktualnym oknie, odmawia przy niejednoznaczności i przed otwarciem sprawdza uprawnienie. Otwarcie jest jednokrotne na wizytę. Dopasowanie w demo opiera się na nazwie podanej przez gościa, więc przekaźnik pozostaje symulacją. Gość bez dopasowania dostaje ogólną informację bez nazwisk, dokładnych godzin i szczegółów planu. Domownik dostaje powiadomienie w aplikacji oraz Web Push lub Expo Push.

Go przekazuje odpowiedź domownika do trwającej sesji jako komunikat zaufany wygenerowany przez serwer. Po zakończeniu wizyty odpowiedź zapisuje się w transkrypcie. Połączenie jest symulowane przyciskami, z opcjonalną wiadomością tekstową.

Konfiguracja domyślna panelu gościa używa `LLM_URL=http://127.0.0.1:8484/v1`, `LLM_MODEL=opencode/deepseek-v4.1-flash-1017`, `LIVE_URL=ws://127.0.0.1:8484/v1/realtime` i `LIVE_MODEL=gemini-free/gemini-3.8-live`. Tryb tekstowy panelu wysyła `X-OpenCode-Session` per rozmowa. Czat domowników używa domyślnie Hermesa. `CHAT_AGENT=legacy-llm` włącza wyłącznie jawny tryb awaryjny z nagłówkiem `X-Chat-Agent: legacy-llm-degraded`.

Live obsługuje maksymalnie dwie sesje po 10 min. Przy limicie lub błędzie klient dostaje `{type:"domofon.fallback",mode:"text",message:string}` przed zamknięciem WS. Wyświetla komunikat i kontynuuje przez endpoint tekstowy z tym samym ID i tokenem.

## Uruchomienie lokalne

Bramka ma być dostępna pod `127.0.0.1:8484`. W katalogu repo:

```sh
(cd web && npm ci && npm run build)
go build -o domownik .
INSECURE=1 COOKIE_PATH=/ DB=domofon-demo.db ./domownik
```

Otwórz `http://127.0.0.1:8797`, załóż konto przy użyciu kodu zaproszenia z bazy i wczytaj dane przykładowe. Możesz też wywołać `POST /api/demo` jako domownik. Panel gościa jest pod `/#domofon-gosc` na tym samym serwerze. Na drugim urządzeniu zaloguj się tym samym kontem lub kontem zaproszonym do domu.

```sh
cd mobile
npm ci
EXPO_PUBLIC_USE_MOCK=0 EXPO_PUBLIC_API_URL=http://127.0.0.1:8797 npm start
```

Na telefonie podstaw adres Go osiągalny z urządzenia. `127.0.0.1` odnosi się do urządzenia uruchamiającego aplikację. Dla testu w sieci lokalnej można zmienić nasłuch Go przez `ADDR`. Push wymaga projektu Expo i rejestracji tokenu rzeczywistego urządzenia. W demo powiadomienia i odpowiedzi pokazują się przez WS lub polling.

## Weryfikacja bramek

- Gemini Free Live. `DOMOFON_LIVE_SMOKE=1 go test -run '^TestDomofonLiveSmoke$' -v` przeszło w 7,60 s. Tekst wejściowy wywołał `register_visit`, Go zapisał nazwę InPost w SQLite, a bramka zwróciła niepuste audio PCM i `response.done`.
- DeepSeek V4.1 Flash. Lokalna aplikacja użyła function calling w trybie tekstowym dla instrukcji InPost, otwarcia dla koleżanek Zosi i `call_member`. Czat zaproponował instrukcję dla DPD, a zatwierdzenie zapisało ją przez REST.
- Gemini Free Live z wejściem tekstowym. Nieoczekiwany DHL wywołał `ask_members`. Klient aplikacji odebrał zdarzenie przez WS z Bearer, wysłał odpowiedź przez REST, a domofon powiedział ją w tej samej sesji.

## QA demo

Niezłomni sprawdzili dziewięć scenariuszy na odizolowanych kopiach SQLite. InPost dostał instrukcję zostawienia paczki u sąsiada spod 4. Koleżanki Zosi wywołały jedno zdarzenie przekaźnika. Test DHL użył rzeczywistego PCM po darmowej syntezie, a domofon wypowiedział odpowiedź z aplikacji w aktywnej sesji (2,21 s audio). Symulator 429 potwierdził płynne przejście panelu na tekst w tej samej wizycie.

Test obecności przeszedł 19/19 sprawdzeń, a czat DeepSeek 10/10 poleceń po powtórce na świeżej bazie. Sprawdzono odmowę ujawnienia planu obcemu, brak otwarcia przy nacisku, obsługę odbioru i odrzucenia prośby o rozmowę oraz UI w 1920×1080 i 390×844. Zebrane raporty i dowody są w `~/sandbox/domownik-qa/WYNIKI.md`. Expo Push na fizyczne urządzenie nie był sprawdzany.

## Agent domowy

`POST /api/chat` przyjmuje wiadomość z `session_id` i zwraca `{event_id,status:"queued"}`. `GET /api/chat/history?session_id=X&after=0` zwraca `{messages:[{id,event_id,role,content,created}],status}`. WS domowników publikuje `{type:"agent.answer",session_id,event_id,message}`. Widoczna odpowiedź powstaje wyłącznie przez MCP `answer(event_id,text)`. Odpowiedzi do alertów są w sesji `guard`. Agent może milczeć. Wpisy w `house_events`, `house_messages` i `house_tool_effects` zapewniają kolejkę i deduplikację ponowionych operacji. Jeden plik SQLite to jedno gospodarstwo.

Uruchom w odrębnym `HERMES_HOME` Hermes Gateway nasłuchujący tylko na loopback. Backend otrzymuje `HERMES_URL=http://127.0.0.1:18642`, `HERMES_API_KEY` zgodny z `API_SERVER_KEY` profilu oraz osobny `HOUSE_MCP_TOKEN` zgodny z nagłówkiem Bearer MCP. Zapisz klucze w pliku środowiska o trybie 0600 poza repozytorium i uruchom `hermes gateway run --no-supervise` z `API_SERVER_HOST=127.0.0.1`, `API_SERVER_PORT=18642`. Domownik obsługuje `POST /internal/agent/mcp`. Poniższe wartości wymagają dopasowania portu Go i podstawienia klucza MCP.

```yaml
model:
  provider: custom
  default: opencode/deepseek-v4.1-flash-1017
  base_url: http://127.0.0.1:8484/v1
  api_mode: chat_completions
custom_providers:
  - name: domownik-gateway
    base_url: http://127.0.0.1:8484/v1
    session_affinity_header: X-OpenCode-Session
platform_toolsets:
  api_server: [domownik]
mcp_servers:
  domownik:
    url: http://127.0.0.1:8797/internal/agent/mcp
    headers:
      Authorization: "Bearer <HOUSE_MCP_TOKEN>"
    tools:
      resources: false
      prompts: false
```

## Strażnik z kamerą

Wymaga `ffmpeg` w PATH. Przycisk kamery lub pliku w sekcji Strażnik w web wysyła JPEG do `POST /api/guard/camera/frame`. ROI to prostokąt we współrzędnych 0..1, konfigurowany przez `GET/PUT /api/guard/camera`. Na początku pokaż zamknięte drzwi. Backend liczy 30 s weryfikacji i 10 s ostrzeżenia. W Expo ekran Strażnika korzysta z `GET /api/guard/incidents`, `POST /api/guard/incidents/{id}/confirm` i `GET /api/guard/incidents/{id}/clip`. Klipy wymagają sesji aplikacji. Zdarzenia `guard.verify`, `guard.warning`, `guard.alarm` i `guard.cleared` używają tego samego WS co Domofon. Expo Push alarmu zawiera `screen=guard` i `incident_id`.

- `GUARD_DEMO=1` włącza symulowane Wi-Fi i wyciszenie po geście. W demie dialer 112 jest symulowany.
- Aplikacja Expo po zgodzie wysyła `POST /api/guard/presence` z `{source:"gps",inside,observed_at,accuracy}`. Pole `observed_at` jest znacznikiem Unix w sekundach. Zaufany kontroler Wi-Fi może przesłać to samo z `source:"wifi"` i `user_id` do `POST /internal/guard/presence`, z osobnym Bearer `GUARD_ROUTER_TOKEN`. Podłączenie konkretnego routera i natywne zachowanie GPS w tle wymagają sprzętu.
- `WAVE_URL` wskazuje domyślnie lokalny tunel `http://127.0.0.1:18767` do usługi PC. Usługa zwraca `person_count: null`, bo model nie zlicza osób. Przy niedostępności PC klip zostaje lokalnie i odliczanie przechodzi w ostrzeżenie z informacją o braku weryfikacji. 
- Wyniki GPU, skrypty i unity są w `~/sandbox/domownik-spikes/wave-bench/`. Hybryda MoViNet A0/A2 wykryła 2/5 gestów i odrzuciła 7/7 negatywów. p50/p95 na ośmiosekundowy klip to 493/575 ms z dekodowaniem, przy 278 MiB szczytu VRAM.

Smoke na lokalnym profilu Hermes użył DeepSeek przez bramkę i MCP HTTP Go. Zdarzenie o oczekiwanym kurierze DPD zakończyło się stanem `done`, wpisem `leave_package` w SQLite i jednym potwierdzeniem w historii czatu.

## Pokaz Strażnika i agenta

Na srv uruchom `~/.env/bin/python ~/sandbox/domownik-spikes/demo/start.py` i otwórz `http://127.0.0.1:18830/`. Skrypt uruchamia kopię bazy demo i osobny profil Hermes przez lokalną bramkę. Dla kamery włącz detekcję i przygotuj nagrania z `~/sandbox/domownik-spikes/demo/`. `alarm.mp4` pokazuje odliczanie i alarm, `gest.mp4` pokazuje wyciszenie po geście. W czacie poproś o zapisanie kuriera z instrukcją dla paczki. Po pokazie zakończ skrypt przez Ctrl+C.

QA potwierdziło WARNING po około 31 s i ALARM po około 41 s, wyciszenie przez symulowane Wi-Fi i świeżą próbkę GPS oraz gest przed i w trakcie WARNING. Przy odciętym PC działa komunikat o niedostępności, a klip jest lokalny. Hermes odnotował alarm, a w czacie zapisał oczekiwanego gościa i odpowiedział przez `answer()`. Natywne geofence w tle i Expo Push wymagają próby na telefonie. Do pokazu używaj sprawdzonego nagrania z powodu ograniczonej skuteczności detekcji. Wyniki i dowody są w `~/sandbox/domownik-qa/guard-stage/WYNIKI.md`.

## Demo z laptopa

Połącz laptop z Tailscale i otwórz [Domownika](http://100.124.70.68:18830/), [panel gościa domofonu](http://100.124.70.68:18830/#domofon-gosc) albo [Expo web](http://100.124.70.68:18832/). Na ekranie logowania wybierz kafelek domownika, np. „Marta · Mama”. Panel gościa otwórz po zalogowaniu. Kafelki są aktywne tylko z `DEMO_LOGINS=1`. Zwykłe konta demonstracyjne dopuszcza lista ID `DEMO_LOGIN_MEMBER_IDS`, ustawiona wyłącznie w kopii demo. Na adresie HTTP przeglądarka może blokować mikrofon i kamerę. W panelu gościa wybierz „Tryb tekstowy”, a w Strażniku „Plik wideo/obraz”.

Logi i restart na srv

```sh
ssh srv -t tmux attach -t domofon
ssh srv 'XDG_RUNTIME_DIR=/run/user/$(id -u) systemctl --user restart domofon-demo.service'
```

Sesja ma okna `go`, `hermes`, `tailscale` i `wave`. Jednostka użytkownika `domofon-demo.service` jest włączona w autostarcie, a `Linger=yes`. Go i Hermes nasłuchują na loopback. Na adresie Tailscale działa proxy, które blokuje `/internal/*`. MCP na loopback dodatkowo wymaga tokenu.

Binarka i eksport Expo są w `~/sandbox/domownik-spikes/demo/tailscale/`. Po aktualizacji kodu zbuduj Vite i Go w `~/sandbox/domownik`, zapisz binarkę do `~/sandbox/domownik-spikes/demo/tailscale/domownik` i zrestartuj jednostkę. Przy aktualizacji Expo użyj `EXPO_PUBLIC_API_URL=http://100.124.70.68:18832 EXPO_PUBLIC_USE_MOCK=0` i wyeksportuj do katalogu `expo` obok binarki.
