# Marchland — ekonomia

*Plik generowany przez `npm run docs` z `games/new-game/src/config.ts`. Nie poprawiaj ręcznie:
zmień konfigurację (albo tekst w `games/new-game/tools/docs.ts`) i wygeneruj ponownie.*

## 1. Zasada

Miasto to ludzie, towary i drogi między nimi. Nic nie pojawia się w magazynie
samo: zboże trzeba zebrać z pola, przynieść do piekarni, upiec i roznieść po
domach. Im dłuższa droga, tym wolniej działa cały łańcuch — dlatego układ miasta,
ulice i składy są decyzją gracza, a nie ozdobą.

## 2. Ludzie

- Zamek ma własną załogę: 8 osób na start. Chata mieści 8 / 12 / 16 / 20 / 24 osób (poziomy 1–5), a wyższe poziomy podnoszą podatek (×1 / ×1.12 / ×1.25 / ×1.4 / ×1.55).
- Najedzona chata z wolnym miejscem przyjmuje nowego mieszkańca co 30 s (studnia skraca ten czas do ×0.75 / ×0.65 / ×0.56 / ×0.48 / ×0.42 w promieniu 40 / 52 / 65 / 78 / 92 m, a wino do ×0.6).
- Role przydzielane co sekundę:
  1. **pracownik** — po jednym na czynny budynek produkcyjny (najbliższy wolny człowiek),
  2. **budowniczy** — 30 % wolnych rąk podczas budowy (maks. 3 na plac),
  3. **tragarz** — wszyscy pozostali (miasto zawsze zachowuje co najmniej 4 tragarzy),
  4. **rekrut** — wezwany do koszar lub ludwisarni.
- Podatek bazowy: 1.2 zł/min od najedzonego mieszkańca; zamek daje 24 / 32 / 42 / 54 / 68 zł/min (poziomy 1–5).
- Ucieczka przed zagrożeniem: gdy wróg zbliży się na 32 m, cywile uciekają do zamku i wracają 6 s po odejściu zagrożenia.
- Prędkość marszu cywilów: 2 m/s (bruk ×1.4, polna droga ×1.2, las ×0.7).

## 3. Transport i logistyka

- **Zamek** i każdy ukończony **Skład** tworzą wspólną sieć magazynów. Skład podnosi udźwig tragarzy (+0 / +2 / +4 / +6 / +8) i tempo obsługi (×1 / ×1.06 / ×1.12 / ×1.18 / ×1.25).
- **Rozbudowa transportu**:
  - **Poziom 1** (pieszo): udźwig 8 szt., tempo ×1
  - **Poziom 2** (taczki): udźwig 14 szt., tempo ×1 (wymaga Zamku poz. 1, koszt: 120 złoto, 60 drewno, 45 s)
  - **Poziom 3** (wozy konne): udźwig 20 szt., tempo ×1.35 (wymaga Zamku poz. 2, koszt: 260 złoto, 100 drewno, 6 koń, 60 s)
- Wózki i wozy jadące w tym samym kierunku zachowują odstęp, a nadjeżdżające z naprzeciwka mijają się bez hamowania.
- Magazyn wejściowy warsztatu mieści 8 / 12 / 16 / 20 / 24 szt., a podwórze wyjściowe 24 / 34 / 44 / 56 / 68 szt. (poziomy 1–5); tragarze odbierają towar od 4 szt.

## 4. Jedzenie i wino

- Mieszkaniec zjada 0.3 racji/min, żołnierz 0.25 racji/min.
- Wartość racji: chleb = 1, ryba = 1, kiełbasa = 2.
- Głodna chata pracuje z prędkością 50 % i nie płaci podatku; głodne wojsko traci 25 morale.
- Chata z winem (cel: 3 beczułki, zużycie 0.05/min/os.) daje podatek ×1.8 i rośnie w 60 % czasu.

## 5. Ulice, polne drogi i rozbudowa

- **Ulice brukowane**: 1 kamienia za 10 m, prędkość ×1.4. Komputer planuje ulice na szachownicy od skrzyżowania do skrzyżowania (Dijkstra z kosztem 0,08× dla istniejącego bruku).
- **Polne drogi (darmowe)**: budynki poza siatką miejską (zagrody, winnice, drwale, kamieniołomy, kopalnie, wieże) automatycznie wydeptują prostą drogę polną (×1.2) do najbliższej ulicy w promieniu 65 m. Przecięcie drogi polnej nowym budynkiem automatycznie ją usuwa.
- **Rozbudowa budynków (poziomy 1–5)**: koszt ×1 / ×1.5 / ×2.5 / ×3.5 / ×5, tempo pracy ×1 / ×1.6 / ×2.3 / ×2.9 / ×3.5, premia wydajności wyjścia +0 % / +15 % / +30 % / +50 % / +75 %, czas pracy budowniczych 15 s.
- **Targ**: handel pakietami po 10 szt.; kolejne poziomy zawężają marżę (sprzedaż 60 % / 70 % / 78 % / 84 % / 90 %, kupno 160 % / 145 % / 132 % / 122 % / 112 %) i dają myto targowe (0 / 6 / 12 / 20 / 30 zł/min).
- **Rozbiórka** zwraca 50 % kosztu bazowego i towar z podwórza.

## 6. Start partii

Każda strona zaczyna z zamkiem, 8 mieszkańcami i zapasem: 340 złoto, 90 drewno, 40 kamień, 40 chleb.
