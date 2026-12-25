# Marchland — jednostki

*Plik generowany przez `npm run docs` z `games/new-game/src/config.ts`. Nie poprawiaj ręcznie:
zmień konfigurację (albo tekst w `games/new-game/tools/docs.ts`) i wygeneruj ponownie.*

## 1. Zasady wspólne

- Limit armii: 100 żołnierzy na stronę w potyczce (do wyboru 100, 200, 300; 200 w kampanii). Kolejka koszar: maks. 3 rozkazy.
- **Straż domowa**: milicja działa do 115 m od własnego zamku i nie atakuje budynków; po przezbrojeniu staje się pełnoprawnym wojskiem.
- Wyżywienie: 0.25 racji/min z magazynu zamku; głodne wojsko traci 25 morale.
- **Kąt ostrzału i salwy szeregami**: strzelcy w linii strzelają w przednim sektorze ±55° (po zaznaczeniu widać dokładny łuk zasięgu na ziemi); piechota z bronią palną strzela **szeregami** (odstęp 4 s między szeregami, każda salwa obniża morale celu); w **czworoboku** piechota liniowa prowadzi ogień 360° i zatrzymuje szarże jazdy z każdej strony.
- **Wódz armii**: jedzie z wybranym oddziałem („Wódz tutaj”, inaczej automatycznie z najsilniejszym od 3 oddziałów): +6 morale w promieniu 45 m i 1,5× wyższy sztandar; ucieczka lub zagłada jego oddziału odejmuje całej armii 10 morale (nowy wódz po 120 s).

## 2. Tabela wszystkich 20 jednostek (3 Epoki)

| Jednostka | Epoka · Klasa | Wymagania | Ludzi | Cena regimentu | Życie | Atak / obrona | Pancerz | Obrażenia | Morale | Marsz / bieg (m/s) |
|---|---|---|---|---|---|---|---|---|---|---|
| **Milicja z tarczami** | E1 · piechota | K0 | 12 | 30 zł + 12 drewno | 24 | 4 / 5 | 0 % | 4 | 45 | 1.4 / 3.1 |
| **Pikinierzy** | E1 · piechota | K1 | 12 | 50 zł + 12 broń, 12 zbroja skórzana | 30 | 6 / 7 | 20 % | 5 | 60 | 1.4 / 2.9 |
| **Łucznicy** | E1 · strzelcy | K1 | 12 | 50 zł + 12 zbroja skórzana, 12 łuk | 24 | 3 / 3 | 20 % | 3 | 50 | 1.4 / 3.1 |
| **Miecznicy** | E1 · piechota | K2 | 12 | 90 zł + 12 broń, 12 kolczuga | 36 | 9 / 9 | 40 % | 7 | 75 | 1.4 / 2.7 |
| **Lancknechci** | E1 · piechota | K2 | 12 | 100 zł + 12 broń, 12 kolczuga | 34 | 7 / 6 | 35 % | 6 | 70 | 1.4 / 2.7 |
| **Kusznicy** | E1 · strzelcy | K2 | 12 | 80 zł + 12 drewno, 12 zbroja skórzana, 12 łuk | 26 | 4 / 5 | 20 % | 4 | 55 | 1.4 / 2.9 |
| **Lekka jazda** | E1 · jazda | K2 | 8 | 100 zł + 8 broń, 8 zbroja skórzana, 8 koń | 40 | 7 / 5 | 20 % | 6 | 65 | 3.6 / 8.5 |
| **Rycerze** | E1 · jazda | K3 | 8 | 160 zł + 8 broń, 8 kolczuga, 8 koń | 52 | 10 / 9 | 45 % | 8 | 85 | 3.6 / 7.5 |
| **Armaty** | E1 · artyleria | L1 (ludw.) | 2 (6 ludzi) | 140 zł + 12 drewno, 12 żelazo | 80 | 0 / 0 | 0 % | 0 | 55 | 0.9 / 0.9 |
| **Moździerz** | E1 · artyleria | L2 (ludw.) | 1 (5 ludzi) | 200 zł + 8 kamień, 10 żelazo | 120 | 0 / 0 | 0 % | 0 | 60 | 0.6 / 0.6 |
| **Muszkieterowie** | E2 · strzelcy | K4 | 12 | 110 zł + 12 zbroja skórzana, 12 muszkiety, 12 proch | 28 | 5 / 5 | 20 % | 4 | 60 | 1.4 / 3 |
| **Kirasjerzy** | E2 · jazda | K4 | 8 | 190 zł + 8 broń, 8 kolczuga, 8 koń, 8 proch | 54 | 10 / 9 | 45 % | 8 | 85 | 3.6 / 7.6 |
| **Dragoni** | E2 · jazda | K4 | 10 | 130 zł + 10 zbroja skórzana, 10 koń, 10 muszkiety, 10 proch | 44 | 7 / 6 | 20 % | 5 | 70 | 3.6 / 8 |
| **Falkonety** | E2 · artyleria | L4 (ludw.) | 2 (4 ludzi) | 110 zł + 6 drewno, 8 żelazo, 6 proch | 60 | 0 / 0 | 0 % | 0 | 60 | 1.8 / 1.8 |
| **Kolubryny** | E2 · artyleria | L4 (ludw.) | 2 (6 ludzi) | 220 zł + 10 drewno, 16 żelazo, 12 proch | 90 | 0 / 0 | 0 % | 0 | 60 | 0.9 / 0.9 |
| **Piechota liniowa** | E3 · strzelcy | K5 | 12 | 120 zł + 12 muszkiety, 12 proch | 32 | 8 / 7 | 5 % | 6 | 72 | 1.4 / 3 |
| **Strzelcy** | E3 · strzelcy | K5 | 12 | 150 zł + 12 żelazo, 12 muszkiety, 12 proch | 26 | 3 / 3 | 5 % | 4 | 50 | 1.4 / 3.2 |
| **Huzarzy** | E3 · jazda | K5 | 8 | 150 zł + 8 broń, 8 koń | 46 | 10 / 7 | 10 % | 7 | 90 | 3.8 / 9.2 |
| **Działa konne** | E3 · artyleria | L5 (ludw.) | 2 (6 ludzi) | 150 zł + 6 drewno, 10 żelazo, 8 proch | 70 | 0 / 0 | 0 % | 0 | 65 | 2.8 / 2.8 |
| **Armaty polowe** | E3 · artyleria | L5 (ludw.) | 2 (8 ludzi) | 260 zł + 10 drewno, 20 żelazo, 16 proch | 100 | 0 / 0 | 0 % | 0 | 65 | 1.4 / 1.4 |

## 3. Strzelcy i artyleria

| Jednostka | Zasięg | Obrażenia | Przebicie pancerza | Przeładowanie | Rozprysk | Obrażenia budynków |
|---|---|---|---|---|---|---|
| **Łucznicy** | 6–64 m | 20 | 0 % | 6 s | — | 1.5 |
| **Kusznicy** | 6–56 m | 30 | 60 % | 10 s | — | 2 |
| **Armaty** | 10–72 m | 28 | 80 % | 15 s | 1.1 m | 24 |
| **Moździerz** | 28–90 m | 18 | 45 % | 20 s | 2.6 m | 80 |
| **Muszkieterowie** | 5–58 m | 38 | 75 % | 12 s | — | 2 |
| **Dragoni** | 5–54 m | 36 | 70 % | 11 s | — | 1 |
| **Falkonety** | 8–85 m | 26 | 80 % | 11 s | 0.9 m | 16 |
| **Kolubryny** | 12–122 m | 34 | 85 % | 15 s | 1.1 m | 42 |
| **Piechota liniowa** | 5–66 m | 36 | 85 % | 10 s | — | 2 |
| **Strzelcy** | 5–92 m | 36 | 85 % | 20 s | — | 1 |
| **Działa konne** | 8–102 m | 28 | 82 % | 11 s | 1 m | 20 |
| **Armaty polowe** | 12–142 m | 36 | 88 % | 13 s | 1.2 m | 48 |

Zamek broni się sam: zasięg 55–70 m, strzała co 1–0.3 s (9–20 obr.).

### Artyleria w polu

Działo strzela w łuku ±15° od kierunku lufy; poza łukiem obsługa najpierw je obraca. Przed marszem działo **przodkuje**, a na pozycji **odprzodkowuje**. Ciężkie kule i pociski moździerzowe zadają **3×** obrażeń budynków przeciwko Zamkowi oraz toczą się za punktem trafienia przez głębokie kolumny (do 2 dodatkowych trafień).

| Działo | Przodkowanie | Obrót | Zaprzęg | Marsz | Toczenie kuli |
|---|---|---|---|---|---|
| **Armaty** | 12 s | 7°/s | obsługa piesza | 0.9 m/s | 9 m |
| **Moździerz** | 20 s | 5°/s | obsługa piesza | 0.6 m/s | — |
| **Falkonety** | 6 s | 17°/s | 2 konie | 1.8 m/s | 8 m |
| **Kolubryny** | 15 s | 6°/s | 4 konie | 0.9 m/s | 11 m |
| **Działa konne** | 5 s | 17°/s | 4 konie | 2.8 m/s | 9 m |
| **Armaty polowe** | 10 s | 10°/s | 4 konie | 1.4 m/s | 20 m |

## 4. Do czego służą

- **Milicja z tarczami** — Jednostka startowa z zamku: włócznia i drewniana tarcza, bez zbroi. Chroni miasto, potem do przezbrojenia. *(straż domowa do 115 m od zamku; 20 % blok pocisków)*
- **Pikinierzy** — Skórzana zbroja, 3 m pika i mała tarcza. Zatrzymują szarżę jazdy od czoła; słabsi wobec strzelców. *(+8 przeciw jeździe; 35 % blok pocisków; zasięg broni 3 m)*
- **Łucznicy** — Szybki ostrzał lekko zbrojnych z daleka; w zwarciu bezbronni, trzymać za piechotą lub w wieżach.
- **Miecznicy** — Ciężka piechota w kolczudze z tarczą: wygrywają zwarcie z każdą piechotą i dobrze znoszą strzały. *(35 % blok pocisków)*
- **Lancknechci** — Ciężcy pikinierzy z 3,6 m piką i dużą tarczą: zatrzymują każdą jazdę, znoszą ostrzał (Ściana Pik i Ściana Tarcz), kontrowani w zwarciu przez mieczników. *(+8 przeciw jeździe; 45 % blok pocisków; zasięg broni 3.6 m)*
- **Kusznicy** — Bełt przebija kolczugę (60 %): odpowiedź na ciężkozbrojnych i rycerzy. *(30 % blok pocisków)*
- **Lekka jazda** — Szybkie zagony na strzelców, artylerię i wsie oraz pościg za uciekającymi. *(szarża +8 ataku, wstrząs 9; 20 % blok pocisków)*
- **Rycerze** — Ciężka jazda z kopią i tarczą: potężna szarża łamiąca piechotę z flanki; nie szarżować na piki od czoła. *(szarża +12 ataku, wstrząs 15; 30 % blok pocisków)*
- **Armaty** — Dwa działa polowe (ludwisarnia poz. 1): kula na wprost przebija pancerz, toczy się przez szyk i burzy mury. *(70 % blok pocisków)*
- **Moździerz** — Jedno ciężkie działo (ludwisarnia poz. 2): stromy tor nad murami, wysokie obrażenia budynków i murów. *(80 % blok pocisków)*
- **Muszkieterowie** — Epoka 2: salwa muszkietowa przebija kolczugi i tarcze; słabi w walce wręcz. *(broń palna)*
- **Kirasjerzy** — Epoka 2: ciężka jazda w kirysie z pałaszem; potężna szarża i wysokie morale. *(szarża +12 ataku, wstrząs 14; 25 % blok pocisków)*
- **Dragoni** — Epoka 2: konni muszkieterowie zdolni do strzału z siodła lub spieszenia się jako celna piechota. *(szarża +7 ataku, wstrząs 6; broń palna)*
- **Falkonety** — Epoka 2: lekkie działa zaprzęgowe (2 konie), szybkie w manewrze i wsparciu piechoty. *(60 % blok pocisków)*
- **Kolubryny** — Epoka 2: dalekosiężne ciężkie działa (4 konie) do ognia kontrbateryjnego i oblężeń. *(70 % blok pocisków)*
- **Piechota liniowa** — Epoka 3: karabin z bagnetem i szyk czworoboku 360° przeciw jeździe. *(+3 przeciw jeździe; broń palna)*
- **Strzelcy** — Epoka 3: gwintowany karabin o największym zasięgu piechoty i celności, z premią osłony w lesie. *(broń palna)*
- **Huzarzy** — Epoka 3: najszybsza lekka jazda z szablą do oskrzydleń, niszczenia baterii i pościgu. *(szarża +12 ataku, wstrząs 12)*
- **Działa konne** — Epoka 3: mobilna bateria (4 konie, szybkie przodkowanie 5 s) dotrzymująca kroku jeździe. *(65 % blok pocisków)*
- **Armaty polowe** — Epoka 3: ciężka bateria o największym zasięgu i 20 m toczeniu kuli przez kolumnę. *(70 % blok pocisków)*

## 5. Przezbrojenie (także między epokami)

Oddział w promieniu 40 m od własnych koszar (poza walką) można przezbroić w 20 s, dopłacając tylko różnicę w ekwipunku i złocie:

- **Milicja z tarczami** → Pikinierzy, Łucznicy, Miecznicy, Lancknechci, Kusznicy, Muszkieterowie, Piechota liniowa, Strzelcy
- **Pikinierzy** → Lancknechci, Miecznicy, Muszkieterowie, Piechota liniowa
- **Łucznicy** → Kusznicy, Muszkieterowie, Strzelcy
- **Miecznicy** → Lancknechci, Muszkieterowie, Piechota liniowa
- **Lancknechci** → Miecznicy, Muszkieterowie, Piechota liniowa
- **Kusznicy** → Muszkieterowie, Strzelcy
- **Lekka jazda** → Rycerze, Dragoni, Huzarzy
- **Rycerze** → Kirasjerzy, Huzarzy
- **Muszkieterowie** → Piechota liniowa, Strzelcy
- **Kirasjerzy** → Huzarzy
- **Dragoni** → Huzarzy
- **Piechota liniowa** → Strzelcy
- **Strzelcy** → Piechota liniowa

## 6. Kamień-papier-nożyce

- **Pikinierzy i Lancknechci** zatrzymują **jazdę** od czoła; **Lancknechci** dodatkowo blokują strzały dużą tarczą (Ściana Tarcz / Ściana Pik).
- **Miecznicy** wygrywają zwarcie z pikinierami i lancknechtami.
- **Jazda** rozjeżdża strzelców i artylerię oraz łamie szyk z flanki (+5 ataku, -14 morale) i od tyłu (+9 ataku, -24 morale).
- **Kusznicy, muszkieterowie i strzelcy** przebijają ciężkie pancerze; **czworobok** piechoty liniowej zatrzymuje szarże kawalerii.
