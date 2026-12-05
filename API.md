# Domownik: kontrakt API

Jeden dom na instancję. Backend w Go (katalog główny), frontend w `web/`. Aplikacja działa na
`https://dashboard.zxcvbnms.dev/`, ale może też stać pod podścieżką. Frontend używa więc **wyłącznie ścieżek względnych** (`api/state`, nie `/api/state`).

Sesja to ciasteczko HttpOnly. Żądania z danymi mają `Content-Type: application/json` (wyjątki opisane niżej).
Błąd: status 4xx/5xx i `{"error":"tekst po polsku do pokazania"}`. 401 = pokaż logowanie.
Kwoty w bazie i w `state` są w **groszach** (int). Daty: `RRRR-MM-DD`. Czas zdarzeń w `state`: sekundy unix. Strefa: Europe/Warsaw.
Wartości logiczne w `state` to 0/1. Każda zmiana zwraca `{"ok":true}`, chyba że napisano inaczej. Po zmianie frontend odświeża `api/state`.

## Konto
- `POST api/join` `{name,password,code}`: nowe konto, `code` = kod domu, hasło min. 8 znaków
  Link z zaproszeniem to adres aplikacji z `#code=<kod domu>`: otwiera formularz dołączania z wpisanym kodem.
- `POST api/login` `{name,password}`
- `POST api/logout`
- `PATCH api/me` dowolne z: `{diet:string, allergens:string[], ics_url:string, presence:""|"home"|"away"}` (`""` = według kalendarza)
- `POST api/me/ics` surowa treść pliku .ics (`text/calendar`): import planu lekcji

## GET api/state
```
{ me: {id,name,color,diet,allergens:string[],ics_url,ics_error,ics_at,feed:"cal/<token>.ics"},
  invite: "kod domu", vapid: "klucz publiczny Web Push", today: "RRRR-MM-DD",
  users: [{id,name,color,diet,allergens:string[],demo, status:"home"|"away", until:unix|0, manual:bool, wifi:bool}],
  products: [{id,name,qty,category,price,receipt_id|null,expiry,estimated,opened,left_pct,owner_id|null,locked,
              effective:"data, która obowiązuje (uwzględnia otwarcie) albo ''"}],
  events: [{id,user_id,title,start,end,source:"manual"|"chat"|"ics"}],   // cudze z ics mają title "Zajęte"
  meals: [{id,title,created,by_id}], shopping: [{id,name,price,reason,done}],
  notifs: [{id,title,body,created,read}],
  equipment: string[], budget: int, spent: int, spent_by_category: {kategoria:int},
  wasted: int,   // jedzenie wyrzucone w tym miesiącu: suma cena * left_pct / 100, bez chemii
  guard: {status:"idle"|"counting"|"alarm", deadline:unix|0, delay:int(s),
          devices: [{id,name,trusted,connected,user_id|null}],   // telefony kont (trusted=1) i urządzenia gości
          log: [{id,kind,text,created,device_id|null,user_id|null}] } }   // najnowsze 30
```
Obecność (`status`): ręczny wybór z dzisiaj (`manual`) wygrywa do północy. Bez niego zaufany telefon w Wi-Fi Strażnika (`wifi`) oznacza „w domu”,
a dopiero potem liczy się kalendarz. Rozłączony telefon niczego nie zmienia.
Kategorie: `nabial uht sery jajka mieso ryby wedliny warzywa owoce pieczywo mrozonki suche napoje sosy slodycze gotowe chemia inne`.
Alergeny: `gluten, mleko, jaja, orzechy, orzeszki ziemne, soja, ryby, skorupiaki, seler, gorczyca, sezam`.

## Paragon i produkty
- `POST api/receipt/scan` surowe bajty obrazka (`image/jpeg`, max 6 MB; przed wysłaniem zmniejsz do 1800 px). Trwa 5–60 s.
  Zwraca `{store,date,total,match:bool,items:[{name,qty,price,category,skip,expiry}]}`. Tu `price` i `total` są w **złotych** (float).
  `match:false` = suma pozycji nie zgadza się z paragonem, pokaż ostrzeżenie. `expiry` to przewidywanie.
- `POST api/receipt` `{store,date,items:[{name,qty,price(zł),category,expiry,estimated:bool,owner_id|null,locked:bool}]}`: bez pozycji odznaczonych przez użytkownika. `estimated:false`, gdy użytkownik sam ustawił datę.
- `POST api/products` `{name,qty,category?,expiry?,owner_id?,locked?}`: pusta kategoria/data = serwer przewidzi
- `PATCH api/products/{id}` dowolne z `{name,expiry,left_pct,opened:bool,owner_id,locked,status:"used"|"trashed"}`. 403, gdy produkt jest cudzy i zablokowany.
- `DELETE api/products/{id}`: pomyłka, znika też z budżetu

## Kucharz
- `POST api/recipes` `{eaters:int[], wish:string, at?:unix}` (`at` = pora planowanego posiłku) → `{recipes:[{title,minutes,portions,uses:[{id,name}],missing:string[],steps:string[],note}], rejected:int}`.
  `rejected` = ile przepisów odrzuciła kontrola alergenów. `note` to ostrzeżenie o składzie albo "". Trwa do 60 s.
- `POST api/dinner` `{eaters:int[]}` → `{start:unix|0}`: najbliższa pora wspólnej kolacji w ciągu 7 dni (16:00–21:00, wszyscy w domu przez co najmniej godzinę); 0 = brak. Liczone bez AI, nic nie zapisuje w kalendarzu.
- `POST api/meals` `{title, uses:[{id,left_pct}]}`: „ugotowane”; kto wraca później, dostanie powiadomienie o podgrzaniu
- `DELETE api/meals/{id}`: zjedzone
- `PATCH api/settings` dowolne z `{equipment:string[], budget:int(grosze)}`

## Kalendarz i czat
- `GET api/events?from=unix&to=unix` → `{events}`: wpisy nachodzące na zakres (najwyżej 62 dni), w tym samym kształcie co w `state`
- `POST api/events` `{title,start:"RRRR-MM-DDTHH:MM",end:"RRRR-MM-DDTHH:MM",source?:"manual"|"chat"}`
- `DELETE api/events/{id}`: tylko własne
- `POST api/chat` `{messages:[{role:"user"|"assistant",content}]}` (ostatnie 10) →
  `{reply, actions:[{type:"event",title,start,end} | {type:"cancel",id,title} | {type:"shopping",name}]}`.
  Akcje są **propozycjami**: frontend pokazuje je z przyciskiem potwierdzenia i dopiero wtedy woła `events` / `DELETE events` / `shopping`.

## Zakupy
- `POST api/shopping/suggest` → `{items:[{name,price(grosze),reason}], left:int}`: mieści się w pozostałym budżecie, jeszcze nie zapisane
- `POST api/shopping` `{items:[{name,price,reason}]}`, `PATCH api/shopping/{id}` `{done:bool}`, `DELETE api/shopping/{id}`
- `POST api/shopping/{id}/fridge`: przenosi odhaczoną pozycję do produktów (serwer przewidzi kategorię i datę). 404, gdy już jej nie ma albo nie jest odhaczona. Nie wlicza się do `spent`.

## Strażnik (symulacja)
Czujnik drzwi i domowe Wi-Fi są symulowane na serwerze. Każde konto ma jeden telefon (zaufany, nazwa `Telefon: <imię>`), urządzenia gości dodają domownicy.
Wejście, gdy żaden zaufany telefon nie jest połączony, zaczyna odliczanie (`delay` s, domyślnie 60). Do `deadline`:
zaufany telefon łączy się z Wi-Fi = w porządku; urządzenie gościa = powiadomienie „Gość w domu”, bez alarmu; nic = alarm.
Alarm włącza serwer sam (także bez otwartej aplikacji) i wysyła powiadomienie do wszystkich kont. Trwa do `dismiss`.
`kind` w `log`: `door countdown wifi ok guest alarm dismiss device reset`.
- `POST api/guard/door`: drzwi otwarte
- `POST api/guard/wifi` `{id, connected:bool}`: urządzenie łączy się z Wi-Fi albo rozłącza
- `POST api/guard/devices` `{name}`: nowe urządzenie gościa (2–40 znaków)
- `DELETE api/guard/devices/{id}`: usuń urządzenie gościa (telefonu konta nie da się usunąć: 404)
- `POST api/guard/dismiss`: wyłącz alarm (409, gdy nie trwa)
- `PATCH api/guard` `{delay:int}`: długość odliczania, 10–60 s, dotyczy następnego wejścia
- `POST api/guard/reset`: wszystko rozłączone, stan `idle`, dziennik wyczyszczony

## Inne
- `POST api/push` subskrypcja z `PushSubscription.toJSON()`; payload powiadomienia: `{"title","body"}`
- `POST api/notifs/read`
- `POST api/demo` / `DELETE api/demo`: wczytaj / usuń dane przykładowe
