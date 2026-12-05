# Domownik

Domownik to aplikacja do wspólnego prowadzenia domu. Łączy prosty serwer Go i bazę SQLite z interfejsem webowym w React.

- Zeskanuj zdjęcie paragonu, popraw rozpoznane pozycje i dodaj je do domowej lodówki.
- Śledź terminy ważności, zawartość lodówki, listę zakupów i budżet.
- Proś AI o przepisy uwzględniające zapasy, diety, alergie i dostępny sprzęt.
- Korzystaj ze wspólnego kalendarza, importu ICS, czatu i powiadomień.

[Otwórz działającego Domownika](https://dashboard.zxcvbnms.dev/)

## Strażnik

Strażnik pilnuje domu bez kamer. Serwer symuluje czujnik drzwi i domowe Wi-Fi. Każde konto ma jeden zaufany telefon, a domownicy mogą dopisać urządzenia gości.

- Drzwi otwierają się, a w Wi-Fi nie ma żadnego telefonu domownika: rusza odliczanie (10–60 s).
- Zaufany telefon łączy się z Wi-Fi: wszystko w porządku, odliczanie znika.
- Łączy się urządzenie gościa: wszyscy dostają powiadomienie „Gość w domu”, bez alarmu.
- Nikt się nie łączy: alarm na każdej zakładce i powiadomienie u wszystkich domowników, aż ktoś go wyłączy.

Telefon w Wi-Fi Strażnika liczy się też jako obecność w zakładce Dom, chyba że ktoś ustawił swój status ręcznie. Rozłączony telefon niczego nie zmienia: wtedy obowiązuje kalendarz. Szczegóły API są w [API.md](API.md).

### Pokaz dla jury (1 minuta)

1. W profilu wybierz „Wczytaj dane przykładowe”. Na zakładce Dom widać domowników, a przy każdym ikonę Wi-Fi jego telefonu.
2. Otwórz Strażnika, w „Tryb prezentacji” wybierz „Pokaż”, zostaw „Skrócony czas” (odliczanie 10 s).
3. „Domownik wraca”: drzwi się otwierają, rusza odliczanie, Twój telefon łączy się z Wi-Fi i odliczanie znika. W zakładce Dom jesteś teraz „w domu · telefon w Wi-Fi”.
4. „Wybierz inny scenariusz”, potem „Gość wchodzi”: łączy się urządzenie gościa, w dzwonku pojawia się „Gość w domu”, alarmu nie ma.
5. „Włamanie”: nikt nie łączy się z Wi-Fi. Po 10 s na każdej zakładce wyskakuje ALARM. Pokaż go na innej zakładce, potem kliknij „Pokaż Strażnika” i „Wyłącz alarm”.
6. Po pokazie czas odliczania wraca do poprzedniej wartości. „Reset” rozłącza wszystkie urządzenia i czyści dziennik.

## Uruchomienie lokalne

Potrzebujesz Go 1.26 lub nowszego, Node.js co najmniej 22.12 z linii 22 lub nowszej wspieranej przez Vite oraz npm. Serwer Go osadza pliki statyczne w binarce, więc po sklonowaniu najpierw zbuduj frontend.

```sh
cd web && npm ci && npm run build
cd ..
go build -o domownik .
INSECURE=1 COOKIE_PATH=/ ./domownik
```

Otwórz [http://127.0.0.1:8797/](http://127.0.0.1:8797/). Przy pierwszym uruchomieniu aplikacja tworzy bazę SQLite. Kod zaproszenia do pierwszego konta odczytasz lokalnie poleceniem `sqlite3 domownik.db "SELECT value FROM settings WHERE key='invite'"` po uruchomieniu serwera.

Domyślnie funkcje AI korzystają z publicznego proxy pod adresem `https://dashboard.zxcvbnms.dev/llm/v1`. Limit 100 żądań na dobę według strefy Europe/Warsaw jest wspólny dla wszystkich użytkowników publicznego tokena. Proxy ma też limit 30 żądań na godzinę z jednego adresu IP. Aby użyć własnej bramki zgodnej z API OpenAI, ustaw `LLM_URL` i w razie potrzeby `LLM_KEY`.

```sh
INSECURE=1 COOKIE_PATH=/ LLM_URL=http://127.0.0.1:8484/v1 ./domownik
```

## Zmienne środowiskowe aplikacji

| Zmienna | Znaczenie |
| --- | --- |
| `ADDR` | Adres HTTP serwera. Domyślnie `127.0.0.1:8797`. |
| `DB` | Ścieżka do bazy SQLite. Domyślnie `domownik.db`. |
| `INSECURE` | Ustaw `1` przy lokalnym HTTP. Wdrożenie przez HTTPS może zostawić tę zmienną pustą. |
| `COOKIE_PATH` | Ścieżka ciasteczka sesji. Ustaw `/` przy serwowaniu aplikacji z głównej ścieżki hosta. |
| `LLM_URL` | Bazowy URL własnego API, zwykle z końcówką `/v1`. |
| `LLM_KEY` | Opcjonalny token Bearer własnego API, używany po ustawieniu `LLM_URL`. |

Kod publicznego proxy znajduje się w katalogu `proxy/`. Testy proxy uruchomisz przez `go test ./proxy`, a testy całej aplikacji przez `go test ./...`.
