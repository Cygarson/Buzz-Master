# Buzz Master — Rodzinny Teleturniej Imprezowy na Żywo

🌐 **Gra online (Firebase Hosting):** https://buzz-masterquiz.web.app

Nowoczesna, wieloosobowa aplikacja webowa typu party-quiz w stylu studia telewizyjnego. Jeden ekran główny (TV/laptop) wyświetla pytania, kod QR oraz tabelę wyników, a gracze i prowadzący korzystają ze swoich telefonów pod jednym wspólnym adresem URL.

## Najważniejsze funkcje

- **Dwa tryby gry:** **Va Banque** (buzzery + słowny wybór kategorii przez zwycięzcę) oraz **1 z 10** (losowanie gracza i pytania, wybór „Na siebie · 2×” lub przekazanie innemu graczowi, opcjonalne **3 szanse**).
- **Ekran TV (`/room/:code/tv`)** — czytelny z kanapy układ w stylu Studio Prime-Time, kod QR do szybkiego dołączania, konfiguracja trybu, liczby rund (`5`, `10`, `20`, `30`, `50`) i kategorii, ikonka **Ustawień (zębatka)** w lobby, podium TOP 3 z **Galą Nagród AI** oraz syntezator dźwięków teleturniejowych w **Web Audio API**.
- **Pytania AI (Gemini / Firebase AI Logic)** — po zalogowaniu kontem Google gospodarza w lobby TV można rozszerzać dowolną z 9 istniejących kategorii lub tworzyć nowe własne kategorie (np. *Wiedźmin*, *Formuła 1*), zapisywane trwale we wspólnej bazie Firestore. Pytania AI mają 1-zdaniową ciekawostkę na TV w `REVEAL` oraz podpowiedź *„Zaliczyć też”* wyłącznie na telefonie Prowadzącego.
- **Chmurowa historia bez powtórek** — rozegrane pytania (zarówno z bazowych `900`, jak i z AI) są zapamiętywane między grami oraz między nowymi pokojami (z opcją ręcznego resetu w menu Ustawień w lobby).
- **Telefon Prowadzącego (`/room/:code/host`)** — start gry, podgląd pytania, odpowiedzi i akceptowanych wariantów, przycisk **„Pomiń / podmień pytanie”**, podgląd i wykluczanie pojedynczych pytań AI w lobby, ocena odpowiedzi, przycisk **„Dalej”** oraz ręczna korekta punktów.
- **Telefon Uczestnika (`/room/:code/play`)** — responsywny przycisk **BUZZ** (atomowa transakcja `runTransaction` + wibracja) w trybie *Va Banque*, status tury i `2×` w *1 z 10* oraz nagroda z Gali na ekranie końcowym.
- **900 pytań bazowych w 9 kategoriach** — osobne pliki JSON w `src/data/categories/` (po 100 pytań na kategorię) + trwałe rozszerzenia i kategorie AI w Firestore (`aiPools`).

## Stack technologiczny

- **Frontend:** Vite, React, TypeScript, Tailwind CSS, `lucide-react`, `qrcode.react`
- **Backend, AI i hosting:** Firebase (Cloud Firestore, Firebase Authentication — Google Sign-In, Firebase AI Logic — Gemini Developer API, Firebase Hosting w darmowym planie Spark)
- **Testy:** Vitest (`npm test`)

## Uruchomienie lokalne

1. Zainstaluj zależności:
   ```bash
   npm install
   ```
2. Skopiuj szablon zmiennych środowiskowych i uzupełnij dane swojego projektu Firebase:
   ```bash
   cp .env.example .env
   ```
3. Uruchom serwer deweloperski:
   ```bash
   npm run dev
   ```

## Przydatne komendy

- `npm run dev` — lokalny serwer deweloperski Vite
- `npm test` — testy jednostkowe Vitest (baza pytań + maszyna stanów gry)
- `npx tsc --noEmit` — sprawdzenie typów TypeScript
- `npm run build` — produkcyjny build aplikacji do folderu `dist/`
- `firebase deploy --only hosting,firestore:rules` — wdrożenie aplikacji oraz reguł Firestore

## Jak rozbudować bazę pytań

Wszystkie pytania znajdują się w folderze `src/data/categories/` (po jednym pliku JSON na kategorię):

- `kino.json` — Kino i Seriale
- `muzyka.json` — Hity Muzyczne
- `wiedza.json` — Wiedza Ogólna
- `geografia.json` — Geografia i Podróże
- `kuchnia.json` — Kuchnia i Smaki Świata
- `sport.json` — Sport i Wielkie Emocje
- `przyroda.json` — Świat Przyrody i Kosmos
- `popkultura.json` — Gry, Internet i Popkultura
- `absurdy.json` — Ciekawostki i Absurdy

Aby dodać kolejne pytania do wybranej kategorii:

1. Otwórz wybrany plik JSON w `src/data/categories/`.
2. Dopisz nowe obiekty zachowując unikalne `id` i zgodne `categoryId`:
   ```json
   {
     "id": "kino-011",
     "categoryId": "kino",
     "question": "Treść nowego pytania...",
     "answer": "Poprawna odpowiedź"
   }
   ```
3. Zweryfikuj poprawność bazy testem:
   ```bash
   npm test
   ```
4. Zbuduj i wdróż nową wersję:
   ```bash
   npm run build && firebase deploy --only hosting
   ```
