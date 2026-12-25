# Medieval village — wszystkie zasady gry

*Plik generowany przez `npm run docs` z `src/config.ts` (tekst w `tools/rulesDoc.ts`). Nie poprawiaj ręcznie.
Ceny i statystyki jednostek: [UNITS.md](UNITS.md); budynki, receptury i ceny: [BUILDINGS.md](BUILDINGS.md);
ludność, jedzenie, transport, pola: [ECONOMY.md](ECONOMY.md); ekran, menu i sterowanie: [MANUAL.md](MANUAL.md);
misje: [CAMPAIGN.md](CAMPAIGN.md).*

## 1. Cel gry i tryby

- **Potyczka:** wygrywa strona, która zburzy gród przeciwnika (1800 punktów wytrzymałości na poziomie 1,
  6000 na poziomie 5). Na mapie *Trzech panów* trzeba pokonać obu; miasto pokonanego zostaje w ruinach.
- **Zwycięstwo punktami** (przełącznik w menu potyczki): wygrywa także ten, kto przez łącznie 8 min
  trzyma większość punktów na mapie. Kto traci większość, temu czas cofa się o 1,5 s na sekundę; gdy wróg
  właśnie zajmuje jeden z punktów, zegar stoi. Gra ostrzega na 4 min i 1 min przed końcem.
- **Obrona:** 9 min na przygotowania, potem 10 fal, jedna co 2,5 min. Kto stoi po 34 min, wygrywa; upadek grodu to przegrana.
  Miasto ma na start ×1,6 zapasów i dwa oddziały załogi, których nie trzeba żywić ani opłacać. Oddziałów
  w kolejnych falach (poziom normalny): 1, 1, 1, 2, 2, 2, 3, 3, 4, 5; ludzi w oddziale: 12, 14, 16, 12, 13, 14, 14, 15, 15, 16. Na miasto za murem
  fale niosą drabiny od 2. fali, a wieżę oblężniczą od 6.
- **Samouczek:** siedem kroków od drwala do koszar; bez przeciwnika.
- **Kampania:** siedem misji z własnymi celami (§18).
- **Epoki:** gród poziomu 1–3 to średniowiecze, 4 — epoka nowożytna, 5 — wiek XIX. Potyczkę i obronę można
  zacząć w każdej z nich. „Szybkie epoki”: poziomy 4 i 5 grodu kosztują ×0,65 i trwają ×0,65.

## 2. Mapa

- Mapa 560 × 560 m, *Trzech panów* 860 × 860 m. Układy: Przeprawa (M1), Otwarte pole, Bór (M2), Dolina (M3–M4), Twierdza (M5), Trzech panów (860 m).
- **Woda, skała i góry** są nieprzechodnie poza brodami i mostami. W lesie idzie się ×0,7, po bruku
  ×1,4, po ubitej ścieżce ×1,2. Pociski trafiają w las o 35 % rzadziej. Wycięty las
  jest zwykłym polem.
- **Wysokość** (różnica ponad 1,2 m): strzelcy z góry sięgają o 15 % dalej, szarża w dół jest o 25 %
  mocniejsza, atak pod górę słabszy o 1.
- **Punkty do zajęcia:** oddział w promieniu 30 m przez 20 s, gdy nie ma tam wroga. Punkt daje co minutę:
  kopalnia — ruda żelaza 8, złoto 6; kamieniołom — kamień 10, złoto 6; wieś — złoto 18, zboże 6.
  Zostaje przy właścicielu, aż zajmie go inny; budynki przy punkcie przechodzą razem z nim.

## 3. Miasto (skrót; szczegóły w ECONOMY.md i BUILDINGS.md)

- Każdy towar ktoś niesie: surowce do warsztatów i na budowy, wyroby do grodu i składów, jedzenie do domów. Czego
  potrzebuje stojący warsztat, to trafia do niego prosto z podwórza, bez drogi przez gród. Przy grodzie jest
  10 stanowisk dla tragarzy; taczki trzymają odstęp 2,6 m, wozy 5,5 m.
- Budynek stoi w zasięgu grodu albo do 70 m od własnego budynku, na suchym i równym terenie, nie bliżej niż
  90 m od grodu wroga. Najwyżej 64 budynki na stronę.
- **Gród ma pięć poziomów:**

| Poziom | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| zasięg budowy (m) | 280 | 330 | 380 | 420 | 460 |
| wytrzymałość | 1800 | 2600 | 3600 | 4800 | 6000 |
| koszary najwyżej | 1 | 2 | 3 | 4 | 5 |
| strzała co (s) | 1 | 0,75 | 0,5 | 0,4 | 0,3 |
| zasięg strzał (m) | 55 | 58 | 62 | 66 | 70 |
| obrażenia strzały | 9 | 11 | 13 | 16 | 20 |
| koszt | — | złoto 250, drewno 60, kamień 120 | złoto 500, drewno 100, kamień 240 | złoto 1200, deski 200, kamień 400, żelazo 40 | złoto 2200, deski 300, kamień 600, żelazo 120 |
| rozbudowa | — | 1 min | 1 min | 3 min | 4 min |

- **Głód:** głodny dom pracuje ×0,5, a gdy w grodzie nie ma racji, górna granica morale wojska spada o
  25. Mieszkaniec zjada 0,3, żołnierz 0,25 racji na minutę.
- **Wielkie budowle** (po jednej): katedra +8 morale i szybszy przyrost ludzi (×0,75 czasu), ratusz ×1,25 złota,
  manufaktura ×1,2 tempa warsztatów.

## 4. Karawany

- Każdy ukończony targ wysyła co 70 s (pierwszy raz po 40 s) wóz z nadwyżką towaru na skraj mapy. Ładunek:
  12 sztuk i 3 więcej za każdy poziom targu. W mieście zostaje co najmniej 30 sztuk każdego towaru
  (drewno 90, kamień 70, deski 40, zboże 40).
- Karawana płaci ×1,25 wartości towaru (+0,08 za poziom targu); sam targ 0,6 / 0,7 / 0,78 / 0,84 / 0,9. Złoto jest
  twoje dopiero, gdy wóz wróci.
- **Rabunek:** wrogi oddział do 9 m od wozu zabiera 80 % wartości towaru albo całe złoto, chyba że do 24 m
  od wozu stoi oddział właściciela. Po stracie następny wóz rusza po 2,5 min. Komputer też wysyła karawany i poluje na
  twoje do 150 m od swojego grodu.
- Wysyłanie wyłącza się w panelu targu. Wóz widać na mapce jako mały romb.

## 5. Pożary i naprawa

- Budynek zapala się od strzał, bełtów, kul i pocisków moździerza oraz od pochodni oddziału, który go niszczy. Studnie,
  kamieniołomy, bramy i gród nie płoną; kamienne budowle zajmują się ogniem ×0,4 tak łatwo.
- Bez gaszenia iskra rośnie w pełny pożar w około 70 s. Od 20 % siły ognia budynek nie pracuje, od 55 %
  ogień przeskakuje na sąsiadów do 3,5 m; pełny pożar zabiera 1,1 % budynku na sekundę.
- Gasi najwyżej 7 mieszkańców z promienia 60 m; ze studnią do 45 m ×1,6 szybciej. Ulewa sama gasi ogień.
- **Naprawa** (przycisk w panelu budynku; w grodzie wszystko naraz, razem z murami): budynek kosztuje najwyżej
  40 % ceny, według zniszczeń, i około 75 s pracy jednego budowniczego. Mury i bramy: 9 punktów na
  sekundę, naraz 4 odcinki, za kamień. Nikt nie naprawia, gdy wróg jest bliżej niż 40 m.

## 6. Pogoda (przełącznik w menu)

- Pierwszy deszcz pada po 6–11 min, trwa 100–210 s, a przerwy mają 300–620 s. Ziemia
  zamienia się w błoto w 1 min i schnie 2,5 min. Drogi nie rozmiękają.
- **Deszcz:** 35 % strzałów z muszkietu nie odpala; ładowanie trwa dłużej: broń palna o 30 %, działa o 15 %,
  łuki i kusze o 10 %; łucznicy celują o 15 % gorzej. Pożar ma 15 % zwykłych szans.
- **Błoto** zwalnia piechotę o 10 %, jazdę i wozy o 25 %, działa o 35 %, a szarży zabiera 45 % siły.

## 7. Wojsko: werbunek i utrzymanie

- Limit: 100 żołnierzy na stronę (w kampanii 200; w potyczce do wyboru 100, 200, 300 — przy większym limicie
  żołnierz je i kosztuje proporcjonalnie mniej, a fale komputera rosną razem z nim), w polu i w wieżach. Kolejka szkolenia: najwyżej
  3 oddziały. Koszary poziomu N szkolą jednostki do poziomu N, tempo ×1 / 1,25 / 1,55 / 1,85 / 2,2; milicja szkoli się w
  grodzie, działa w ludwisarni. Werbunek zabiera wolnych mieszkańców.
- **Milicja** nie oddala się od grodu dalej niż 115 m. Przezbrojona staje się zwykłym wojskiem.
- **Żołd:** 0,2 złota na żołnierza na minutę. Po 60 s bez żołdu górna granica morale spada o 15.
- **Łup:** za każdego zabitego do skarbca wpada ćwierć jego ceny w złocie, co najmniej 2.
- **Uzupełnianie:** do 40 m od koszar (milicja — od grodu), po 5 s bez walki, dochodzi jeden człowiek co 2,5 s za
  swoje złoto i sprzęt; zastępuje też poległego kapitana.
- **Przezbrajanie:** do 40 m od koszar, 20 s; płaci się różnicę sprzętu. Drogi są w UNITS.md.

## 8. Ranni

- Nie każdy, kto padnie, ginie. Do **kaplicy** trafia 40 % poległych (+4 punkty za poziom), leży 12 ludzi
  (+4 za poziom), każdy zdrowieje 75 s. Bez kaplicy przyjmuje ich **gród**: 20 %, 6 posłań,
  150 s. Załogi dział nie wracają.
- Wyleczony wraca za darmo do oddziału swojego rodzaju, któremu brakuje ludzi, który od 8 s nie walczy i stoi do
  45 m od grodu, koszar albo kaplicy. Gdy przez 60 s nikt go nie odbierze, zostaje mieszkańcem.

## 9. Ruch

- Oddział ma czoło i miejsca w szyku. Gdy ludzie zostają daleko w tyle, czoło zwalnia. Kolumna idzie ×1,2.
- Wodę, skałę i cudze mury oddział obchodzi sam: brodem, mostem, własną bramą albo wyłomem. Przez jedną przeprawę
  idzie naraz jeden oddział strony; najdłuższe czekanie 30 s.
- Do celu, do którego nie ma drogi, oddział podchodzi tak blisko, jak się da.

## 10. Walka wręcz

Walczy pierwsza linia: najwyżej 7 ludzi naraz, a z długą bronią 10. Cios co 1,45 s (miecznicy 1,28 s,
halabardnicy 1,54 s), ±12 %.

**Szansa trafienia** = 0,4 + 4,2 % za każdy punkt różnicy atak − obrona, w granicach 8 %–80 %.

- **Atak** = atak jednostki + 1 za stopień doświadczenia + premia szarży + premia przeciw jeździe
  + 5 z boku albo + 9 od tyłu − 1 bez kapitana − 2 przy zmęczeniu ponad 70 % − 1 pod górę
  − 3 na drabinie.
- **Obrona** = obrona jednostki + tarcza z przodu + 1 za stopień + postawa (§14) − 2 przy zmęczeniu ponad 75 %
  − 2 z boku albo − 4 od tyłu − 2 na drabinie.
- **Obrażenia** = obrażenia jednostki × (1 − pancerz celu); z boku ×1,35, od tyłu ×1,65. Każde trafienie odbiera
  też morale: 0,25 z przodu, 1,5 z boku, 2,6 od tyłu.
- **Szarża:** oddział, który wpada na wroga z prędkością co najmniej 3,2 m/s i nie jest wyczerpany (zmęczenie poniżej
  82 %). Pierwsze uderzenie zadaje silne ciosy (jazda do 10, piechota do 5) i odbiera morale: z boku dodatkowo
  14, od tyłu 24. Premia szarży trwa 4,5 s. Klin ×1,3; zmęczenie i błoto osłabiają.
- **Piki przeciw jeździe:** szarża jazdy w czoło stojących pikinierów lub halabardników, w ścianę pik i w czworobok nie działa,
  a jazda sama dostaje ciosy i traci 16 morale (na czworoboku 22).

## 11. Ostrzał

- Strzelcy strzelają z miejsca, w zasięgu z UNITS.md, w wycinku ±55° przed frontem (czworobok dookoła). Działa mierzą w
  wycinku ±15° i obracają się powoli; przed strzałem muszą odprzodkować.
- **Szansa trafienia** zależy od broni (kula z muszkietu 26 %, bełt 20 %, strzała 12,5 %, pocisk moździerza 28 %, kula armatnia
  24 %), maleje z odległością (×1,22 z bliska do ×0,42 z daleka), rośnie o 12 % za stopień; szyk luźny −40 %, cel w lesie
  −35 % (strzelcy wyborowi tego nie odczuwają).
- **Tarcza z przodu** zatrzymuje część pocisków: milicja 20 %, pikinierzy 35 %, miecznicy 35 %, lancknechci 45 %, kusznicy 30 %, lekka jazda 20 %, rycerze ciężkozbrojni 30 %, kirasjerzy 25 %. Załogi dział kryją się
  za lawetami (60–80 %). W postawie „tarcze” ×2,
  najwyżej 85 %. Kule z broni palnej przebijają tarcze tak jak pancerz.
- **Broń palna** strzela szeregami, salwa co 4 s; każdy strzał salwy odbiera celowi 0,35 morale. Oddział nosi
  8 salw; bez prochu ładuje ×1,8 dłużej. Zapas uzupełnia do 55 m od grodu, składu lub koszar.
- **Kula armatnia** toczy się dalej przez szeregi i trafia jeszcze najwyżej 2 ludzi. **Moździerz** strzela stromo nad murami i razi
  wokół miejsca upadku. Ciężkie pociski niszczą gród ×3, a w czworobok trafiają ×1,4 mocniej.

## 12. Zmęczenie

- Świeży oddział wyczerpuje bieg w 71 s (jazdę w 38 s), a walka w 56 s. Szarża kosztuje od razu 12 % sił
  (jazdę 22 %). Pełny odpoczynek trwa 40 s na postoju i 167 s w marszu.
- Wyczerpany oddział idzie wolniej (piechota do 24 %, jazda do 34 %), słabiej walczy (§10) i nie szarżuje.

## 13. Morale, ucieczka, doświadczenie, wódz

- **Górna granica morale** = morale jednostki + 8 za stopień + kaplica 6 / 9 / 12 / 15 / 18 (poziom 1–5) + 8 z katedrą
  + 6 przy wodzu − 10 bez kapitana − 25 przy głodzie − 15 bez żołdu − 6 w szyku luźnym.
- **Spada:** 3,83 za poległego w oddziale 12 ludzi (w większych mniej), 12 za kapitana, 6 gdy obok (35 m) ucieka własny
  oddział, a także od trafień, salw i szarż. **Rośnie:** 2,6 na sekundę po walce (bez kapitana ×0,5), 0,5 za zabitego, 5 gdy obok
  ucieka wróg.
- **Ucieczka:** przy morale 10 oddział biegnie do grodu i nie słucha rozkazów; zbiera się przy 36.
- **Rozbicie:** oddział, który ucieka 3. raz albo ma mniej niż 25 % ludzi, już się nie zbiera; ocaleli wracają do miasta.
- **Doświadczenie** = zabici na człowieka: zaprawieni od 0,6, weterani od 1,5.
- **Wódz:** jeden oddział strony, wskazany przez gracza albo (od 3 oddziałów) wybrany sam. W promieniu 45 m daje
  +6 morale i szybsze zbieranie się (×1,25). Gdy ucieknie albo padnie, całe wojsko traci 10 morale, a następny
  obejmuje dowództwo po 2 min.

## 14. Szyki i postawy

| | Działanie |
|---|---|
| Linia, liczba szeregów | szersza linia obejmuje wroga i strzela większą salwą, głębsza mieści się w ciasnym miejscu |
| Kolumna | marsz ×1,2 |
| Szyk luźny | pociski trafiają o 40 % rzadziej, górna granica morale −6 |
| Klin | szarża ×1,3; straty z boku i od tyłu bolą morale ×1,35 |
| Krąg pik (schiltron) | nie ma boku ani tyłu, przeciw jeździe ×1,35, marsz ×0,5 |
| Czworobok | nie ma boku ani tyłu, zatrzymuje szarżę jazdy, strzela dookoła, ale ładuje ×1,54 i idzie ×0,35 |
| Tarcze | blok pocisków ×2, obrona +1, marsz ×0,65 |
| Ściana pik | od przodu obrona +3 i żadnej szarży, przeciw jeździe ×2, marsz ×0,35 |
| Salwa (broń palna) | zasięg ×0,9, celność ×1,08, większy wstrząs |
| Straż | rusza na wroga do 12 m |
| Harcownicy (strzelcy) | odchodzą, gdy wróg jest bliżej niż 32 m |

## 15. Mury, bramy, wieże

- **Mur:** 15 kamienia na 10 m; odcinek 2 m wytrzymuje 260. Piechota bije w mury i budynki wręcz (45 % obrażeń
  ciosu), działa z daleka. Rozbity odcinek to wyłom, przez który się przechodzi.
- **Brama:** drewno 20, kamień 12, 6 m szerokości, wytrzymałość 400. Własna strona przechodzi.
- **Wieża strażnicza** (poziomy 1–5): załoga 4 / 6 / 8 / 10 / 12 strzelców jednego rodzaju, zasięg o 12 / 16 / 20 / 25 / 30 m większy.

## 16. Szturm murów

- Oddział pieszy do walki wręcz może zbudować i nieść sprzęt. W czasie walki praca stoi, w marszu idzie dwa razy wolniej.

| | Drabiny | Wieża oblężnicza |
|---|---|---|
| koszt | drewno 14 | drewno 40, deski 12, skórznie 4 |
| poziom grodu | 1 | 2 |
| budowa / ustawienie przy murze (s) | 10 / 5 | 40 / 8 |
| wytrzymałość | 220 | 1100 |
| marsz z nią | ×0,88 | ×0,45 |
| przejście przez mur | ×0,34 | ×0,68 |

- Rozkaz szturmu na mur: oddział ustawia sprzęt i przechodzi górą; za nim może przejść każda piechota tej strony.
  Jazda i działa muszą mieć bramę albo wyłom.
- **Obrona muru:** oddział do 7,5 m od drabiny zrzuca ją, gdy nikt nie pilnuje jej z drugiej strony. Kto jest wtedy na
  szczeblach, spada (16 obrażeń). Działa też niszczą sprzęt.

## 17. Komputer (potyczka)

- Buduje miasto, werbuje oddziały przeciw temu, co ma przeciwnik, naprawia, gasi pożary, handluje, wysyła karawany i zajmuje punkty.
- Atakuje, gdy zbierze 2 / 3 / 4 oddziały (zagończyk / rycerz / gospodarz): ustawia linię przed miastem wroga, potem szturmuje. Fala,
  która straciła 70 % ludzi, wraca. Na miasto za murem (od 8 odcinków) niesie drabiny, a od 16 także wieżę.
- Poziomy łatwy / normalny / trudny: praca jego miasta ×0,78 / ×1 / ×1,28, twoje zapasy na start ×1,45 / ×1 / ×0,75,
  liczebność fal i wojsk w misjach ×0,7 / ×1 / ×1,35, namysł co 6 / 3 / 1 s.
- Przy zwycięstwie punktami rusza na punkty, gdy ktoś trzyma większość dłużej niż 90 s.

## 18. Kampania

- Do następnej misji idzie najwyżej 8 najsilniejszych oddziałów i 50 % złota, najwyżej 800. Oddziały mają do 20 ludzi.
- **I. Danina pograniczna:** Zapłać daninę (600 zł, 200 chleba, 40 broni) przed 30:00 — lub odeprzyj najazd.
- **II. Mroczny Bór:** Zniszcz obóz rozbójników na wschodniej polanie.
- **III. Osada w Dolinie:** Zdobądź i utrzymaj środkową osadę przez 20 sekund.
- **IV. Wielki Zaciąg:** Ulepsz Gród do poziomu 3 i wystaw 160 żołnierzy w 10 oddziałach.
- **V. Donżon Twierdzy:** Wyłom mur twierdzy i pokonaj gwardię na wewnętrznym dziedzińcu.
- **VI. Bastion Epoki Prochu:** Uciszyć działa bastionu Epoki 2 i pokonać Gwardię Prochową.
- **VII. Pole Artylerii:** Przełam XIX-wieczną Wielką Baterię i rozbij Korpus Karmazynu.

Ważne chwile:

- Misja I: danina to złoto 600, chleb 200, broń 40. Po 30 min najeźdźca uderza; wygrana także, gdy wszystkie jego oddziały uciekają
  3 min bez przerwy.
- Misja III: odsiecz po 12 min, a 3 min później wróg rusza na miasto.
- Misja IV: najazdy w 25., 30., 35. minucie.
- Misja V: wypad, gdy działo podejdzie na 155 m do donżonu; odsiecz po 15 min; koszary twierdzy wystawiają oddział co
  5 min, dopóki stoją. Mury mają ×2 wytrzymałości. Trzecia gwiazdka: wyłom w 10 min bez straty działa.
- Misja VI: jak piąta, w epoce prochu: odsiecz po 11 min, nowy oddział co 4,5 min.
- Misja VII: szarża huzarów na skrzydło w 8. minucie.
- Misje V–VII przegrywa się także po 60 s bez żadnego oddziału.
