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

`ended` i `opened` są zerami przed zdarzeniem. `decision` jest pusty do czasu decyzji. Tablice mogą być puste. `POST api/chat` przyjmuje dodatkowo opcjonalne `session_id` (stałe w obrębie rozmowy) i zachowuje dotychczasowe akcje i może dodać propozycje `{type:"expected", ...pola POST expected}`, `{type:"schedule", ...pola POST schedules}`, `{type:"domofon_reply",id,text}`. Zatwierdzenie woła właściwy endpoint REST.

### WebSocket

`GET api/domofon/visits/{id}/live?token=...` (ws/wss, ten sam host i ścieżka bazowa co aplikacja). Jeden WebSocket na wizytę. Zamknięcie kończy wizytę, chyba że serwer zgłosi przejście na tekst. Serwer po konfiguracji upstream wysyła `{type:"domofon.ready"}`. Klient wysyła:

- `{type:"input_audio_buffer.append",audio:"base64 PCM16 LE mono 16 kHz"}`, automatyczne VAD, opcjonalnie `{type:"input_audio_buffer.commit"}`.
- `{type:"conversation.item.create",item:{type:"message",role:"user",content:[{type:"input_text",text:"..."}]}}` i następnie `{type:"response.create"}`.

Serwer przekazuje `response.audio.delta` (pole `delta`, base64 PCM16 LE mono 24 kHz), `response.audio_transcript.delta`, `conversation.item.input_audio_transcription.completed`, `response.done` i `error`. `{type:"domofon.door_opened",visit_id,opened}` oznacza impuls symulowanego przekaźnika. Błędy po upgrade: `{type:"error",error:{message}}`. Klient nie może konfigurować modelu, dodawać narzędzi ani podsyłać ich wyników.

## Dane i zasady

`fixed_schedules` przechowuje tygodniowe sloty. Ręczna obecność z bieżącego dnia zastępuje plan. Jawny wpis obecności w domu ma pierwszeństwo przed pokrywającą się nieobecnością. Widoczne zdarzenia kalendarza mają pierwszeństwo przed slotami. Kalendarz zachowuje dotychczasowe znaczenie nieobecności poza wpisami z `status:"home"` (`POST api/events` przyjmuje pole opcjonalne, `api/state` je zwraca).

`expected_visitors` przechowuje okno i instrukcję, `visits` czas, dane gościa, wynik i otwarcie, `visit_transcript` wypowiedzi, `domofon_requests` pytania i decyzje, a `mobile_sessions` i `expo_devices` sesje i urządzenia. Narzędzia serwera: `register_visit`, `presence`, `open_door`, `call_member`, `ask_members`. Serwer dopasowuje nazwę w aktualnym oknie, odmawia przy niejednoznaczności i przed otwarciem sprawdza uprawnienie. Otwarcie jest jednokrotne na wizytę. Dopasowanie w demo opiera się na nazwie podanej przez gościa, więc przekaźnik pozostaje symulacją. Gość bez dopasowania dostaje ogólną informację bez nazwisk, dokładnych godzin i szczegółów planu. Domownik dostaje powiadomienie w aplikacji oraz Web Push lub Expo Push.

Go przekazuje odpowiedź domownika do trwającej sesji jako komunikat zaufany wygenerowany przez serwer. Po zakończeniu wizyty odpowiedź zapisuje się w transkrypcie. Połączenie jest symulowane przyciskami, z opcjonalną wiadomością tekstową.

Konfiguracja domyślna: `LLM_URL=http://127.0.0.1:8484/v1`, `LLM_MODEL=opencode/deepseek-v4.1-flash-1017`, `LIVE_URL=ws://127.0.0.1:8484/v1/realtime`, `LIVE_MODEL=gemini-free/gemini-3.8-live`. Tryb tekstowy i czat wysyłają `X-OpenCode-Session` per rozmowa. `CHAT_AGENT=llm` jest domyślny. `CHAT_AGENT=hermes` używa `HERMES_URL` (domyślnie `http://127.0.0.1:8642/v1`), opcjonalnie `HERMES_KEY` i przechodzi na LLM przy błędzie. Port 8642 na srv odmówił połączenia podczas testów. Domyślne demo działało z DeepSeek.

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
