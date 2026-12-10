# Buzz Master — Rodzinny Teleturniej Imprezowy na Żywo

🌐 **Gra online (Firebase Hosting):** https://buzz-masterquiz.web.app

Nowoczesna, wieloosobowa aplikacja webowa typu party-quiz w stylu studia telewizyjnego. Jeden ekran główny (TV/laptop) wyświetla pytania, kod QR oraz tabelę wyników, a gracze i prowadzący korzystają ze swoich telefonów pod jednym wspólnym adresem URL.

## Najważniejsze funkcje

- **Ekran TV (`/room/:code/tv`)** — czytelny z kanapy układ bez przewijania w trakcie rundy, kod QR do szybkiego dołączania, lista dostępnych kategorii podczas wyboru, konfiguracja liczby rund (`5`, `10`, `20`, `30`, `50`), włączanie/wyłączanie kategorii, podium TOP 3 i syntezator dźwięków teleturniejowych w **Web Audio API** (przycisk *Dźwięk: WŁ / WYŁ*).
- **Telefon Prowadzącego (`/room/:code/host`)** — przycisk **„Rozpocznij grę”** w lobby (wymaga obecności Prowadzącego i co najmniej 1 Uczestnika), klikanie wybranej ustnie przez zwycięzcę kategorii, podgląd pytania oraz poprawnej odpowiedzi, odblokowywanie buzzerów, przyznawanie punktów (`+1 pkt` / `-1 pkt`), odsłanianie odpowiedzi na TV gdy nikt nie odpowiada, obowiązkowe przejście do kolejnej rundy przyciskiem **„Dalej”** oraz ręczna korekta punktów.
- **Telefon Uczestnika (`/room/:code/play`)** — ogromny, responsywny przycisk **BUZZ** (atomowa synchronizacja przez transakcję Firestore `runTransaction` + wibracja), podgląd czyja kolej na słowny wybór kategorii z listy na TV oraz blokada po złej odpowiedzi.
- **100 pytań na start w 10 kategoriach** — osobne pliki JSON w `src/data/categories/`, bez kopiowania pytań do bazy Firestore (w bazie zapisywane są wyłącznie `usedQuestionIds`).

## Stack technologiczny

- **Frontend:** Vite, React, TypeScript, Tailwind CSS, `lucide-react`, `qrcode.react`
- **Backend i hosting:** Firebase (Cloud Firestore + Firebase Hosting w darmowym planie Spark)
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

- `kino.json` — Polskie Kino i Seriale
- `muzyka.json` — Hity Muzyczne
- `wiedza.json` — Wiedza Ogólna
- `geografia.json` — Geografia i Podróże
- `kuchnia.json` — Kuchnia i Smaki Świata
- `sport.json` — Sport i Wielkie Emocje
- `przyroda.json` — Świat Przyrody i Kosmos
- `popkultura.json` — Gry, Internet i Popkultura
- `absurdy.json` — Ciekawostki i Absurdy
- `sylwester.json` — Sylwester i Tradycje

Aby dodać kolejne pytania (np. rozszerzyć wybraną kategorię do 100 pytań):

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
