// docs/RULES.md: every rule of the game in Polish, with its numbers read from src/config.ts.
// Numbers that live in the code of the rules themselves are written out here and named beside their file.

import {
  AI_AGES, AI_ESCALADE, ALL_UNIT_TYPES, ARMY_CAPTAIN, CAMPAIGN, CARAVAN, COMBAT, DEFENCE_GEAR, DIFFICULTY_SETTINGS,
  ECONOMY, FIRE, GREAT, GUNS, KEEP_BAYS, CART_SPACING, POINTS_VICTORY, REPAIR, SHATTER, SIEGE_GEAR, SQUARE_FORMATION,
  STANCES, UNIT_DEFS, WEATHER, WORLD, WOUNDED, type GoodId, type ResourceMap,
} from '../src/config.ts';
import { STRINGS } from '../src/ui/strings.ts';

const PL = STRINGS.pl;
const num = (v: number): string => String(Math.round(v * 100) / 100).replace('.', ',');
const pct = (v: number): string => `${num(v * 100)} %`;
const mins = (s: number): string => (s < 60 || (s < 120 && s % 60 !== 0) ? `${num(s)} s` : s % 60 === 0 ? `${s / 60} min` : `${num(s / 60)} min`);
/** How long it takes from nothing to full at this rate. */
const full = (perS: number): string => `${Math.round(1 / perS)} s`;
const steps = (a: readonly number[]): string => a.map(num).join(' / ');
const goods = (r: ResourceMap): string =>
  (Object.keys(r) as GoodId[]).map((g) => `${PL.goods[g].toLowerCase()} ${num(r[g] ?? 0)}`).join(', ');
const shielded = ALL_UNIT_TYPES.filter((u) => UNIT_DEFS[u].shieldBlock > 0 && UNIT_DEFS[u].unitClass !== 'siege');

export function rulesDoc(): string {
  const K = ECONOMY.keepLevels;
  const [L, T] = [SIEGE_GEAR.ladders, SIEGE_GEAR.tower];
  const lossPerMan = COMBAT.moraleLossPerCasualtyFrac / 12;
  return `# Medieval village — wszystkie zasady gry

*Plik generowany przez \`npm run docs\` z \`src/config.ts\` (tekst w \`tools/rulesDoc.ts\`). Nie poprawiaj ręcznie.
Ceny i statystyki jednostek: [UNITS.md](UNITS.md); budynki, receptury i ceny: [BUILDINGS.md](BUILDINGS.md);
ludność, jedzenie, transport, pola: [ECONOMY.md](ECONOMY.md); ekran, menu i sterowanie: [MANUAL.md](MANUAL.md);
misje: [CAMPAIGN.md](CAMPAIGN.md).*

## 1. Cel gry i tryby

- **Potyczka:** wygrywa strona, która zburzy gród przeciwnika (${K[0].maxHp} punktów wytrzymałości na poziomie 1,
  ${K[4].maxHp} na poziomie 5). Na mapie *Trzech panów* trzeba pokonać obu; miasto pokonanego zostaje w ruinach.
- **Zwycięstwo punktami** (przełącznik w menu potyczki): wygrywa także ten, kto przez łącznie ${mins(POINTS_VICTORY.holdS)}
  trzyma większość punktów na mapie. Kto traci większość, temu czas cofa się o ${num(POINTS_VICTORY.decayPerS)} s na sekundę; gdy wróg
  właśnie zajmuje jeden z punktów, zegar stoi. Gra ostrzega na ${POINTS_VICTORY.warnAtS.map(mins).join(' i ')} przed końcem.
- **Obrona:** ${mins(CAMPAIGN.defenceFirstWaveS)} na przygotowania, potem ${CAMPAIGN.defenceWaveRegiments.length} fal, jedna co ${mins(CAMPAIGN.defenceWaveIntervalS)}. Kto stoi po ${mins(CAMPAIGN.defenceWinTimeS)}, wygrywa; upadek grodu to przegrana.
  Miasto ma na start ×${num(CAMPAIGN.defenceStockMul)} zapasów i dwa oddziały załogi, których nie trzeba żywić ani opłacać. Oddziałów
  w kolejnych falach (poziom normalny): ${CAMPAIGN.defenceWaveRegiments.join(', ')}; ludzi w oddziale: ${CAMPAIGN.defenceWaveMen.join(', ')}. Na miasto za murem
  fale niosą drabiny od ${DEFENCE_GEAR.laddersFromWave}. fali, a wieżę oblężniczą od ${DEFENCE_GEAR.towerFromWave}.
- **Samouczek:** siedem kroków od drwala do koszar; bez przeciwnika.
- **Kampania:** siedem misji z własnymi celami (§18).
- **Epoki:** gród poziomu 1–3 to średniowiecze, 4 — epoka nowożytna, 5 — wiek XIX. Potyczkę i obronę można
  zacząć w każdej z nich. „Szybkie epoki”: poziomy 4 i 5 grodu kosztują ×${num(AI_AGES.fastAgesCostMul)} i trwają ×${num(AI_AGES.fastAgesTimeMul)}.

## 2. Mapa

- Mapa ${WORLD.sizeM} × ${WORLD.sizeM} m, *Trzech panów* ${WORLD.triangleSizeM} × ${WORLD.triangleSizeM} m. Układy: ${Object.values(PL.mapNames).join(', ')}.
- **Woda, skała i góry** są nieprzechodnie poza brodami i mostami. W lesie idzie się ×${num(ECONOMY.forestSpeedMultiplier)}, po bruku
  ×${num(ECONOMY.roadSpeedMultiplier)}, po ubitej ścieżce ×${num(ECONOMY.trackSpeedMultiplier)}. Pociski trafiają w las o ${pct(COMBAT.missileForestCover)} rzadziej. Wycięty las
  jest zwykłym polem.
- **Wysokość** (różnica ponad ${num(COMBAT.elevationHeightThresholdM)} m): strzelcy z góry sięgają o ${pct(COMBAT.downhillRangeBonusFrac)} dalej, szarża w dół jest o ${pct(COMBAT.downhillChargeBonusFrac)}
  mocniejsza, atak pod górę słabszy o ${COMBAT.uphillMeleeAttackPenalty}.
- **Punkty do zajęcia:** oddział w promieniu ${COMBAT.captureRadiusM} m przez ${COMBAT.captureTimeS} s, gdy nie ma tam wroga. Punkt daje co minutę:
  kopalnia — ${goods(COMBAT.captureIncomePerMin.mine)}; kamieniołom — ${goods(COMBAT.captureIncomePerMin.quarry)}; wieś — ${goods(COMBAT.captureIncomePerMin.village)}.
  Zostaje przy właścicielu, aż zajmie go inny; budynki przy punkcie przechodzą razem z nim.

## 3. Miasto (skrót; szczegóły w ECONOMY.md i BUILDINGS.md)

- Każdy towar ktoś niesie: surowce do warsztatów i na budowy, wyroby do grodu i składów, jedzenie do domów. Czego
  potrzebuje stojący warsztat, to trafia do niego prosto z podwórza, bez drogi przez gród. Przy grodzie jest
  ${KEEP_BAYS.count} stanowisk dla tragarzy; taczki trzymają odstęp ${num(CART_SPACING.barrowGapM)} m, wozy ${num(CART_SPACING.wagonGapM)} m.
- Budynek stoi w zasięgu grodu albo do ${ECONOMY.ownBuildingExtendM} m od własnego budynku, na suchym i równym terenie, nie bliżej niż
  ${ECONOMY.enemyKeepMinDistM} m od grodu wroga. Najwyżej ${ECONOMY.maxBuildingsPerSide} budynki na stronę.
- **Gród ma pięć poziomów:**

| Poziom | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| zasięg budowy (m) | ${K.map((k) => k.reachM).join(' | ')} |
| wytrzymałość | ${K.map((k) => k.maxHp).join(' | ')} |
| koszary najwyżej | ${K.map((k) => k.maxBarracksLevel).join(' | ')} |
| strzała co (s) | ${K.map((k) => num(k.arrowIntervalS)).join(' | ')} |
| zasięg strzał (m) | ${K.map((k) => k.arrowRangeM).join(' | ')} |
| obrażenia strzały | ${K.map((k) => k.arrowDamage).join(' | ')} |
| koszt | ${K.map((k) => (Object.keys(k.cost).length ? goods(k.cost) : '—')).join(' | ')} |
| rozbudowa | ${K.map((k) => (k.upgradeS ? mins(k.upgradeS) : '—')).join(' | ')} |

- **Głód:** głodny dom pracuje ×${num(ECONOMY.hungryWorkSpeedMul)}, a gdy w grodzie nie ma racji, górna granica morale wojska spada o
  ${ECONOMY.starvingArmyMoralePenalty}. Mieszkaniec zjada ${num(ECONOMY.residentRationsPerMin)}, żołnierz ${num(ECONOMY.soldierRationsPerMin)} racji na minutę.
- **Wielkie budowle** (po jednej): katedra +${GREAT.cathedralMorale} morale i szybszy przyrost ludzi (×${num(GREAT.cathedralGrowthMultiplier)} czasu), ratusz ×${num(GREAT.townHallGoldMultiplier)} złota,
  manufaktura ×${num(GREAT.manufactoryWorkSpeedMultiplier)} tempa warsztatów.

## 4. Karawany

- Każdy ukończony targ wysyła co ${mins(CARAVAN.everyS)} (pierwszy raz po ${CARAVAN.firstS} s) wóz z nadwyżką towaru na skraj mapy. Ładunek:
  ${CARAVAN.lot} sztuk i ${CARAVAN.lotPerLevel} więcej za każdy poziom targu. W mieście zostaje co najmniej ${CARAVAN.keepsEach} sztuk każdego towaru
  (${(Object.keys(CARAVAN.keeps) as GoodId[]).map((g) => `${PL.goods[g].toLowerCase()} ${CARAVAN.keeps[g]}`).join(', ')}).
- Karawana płaci ×${num(CARAVAN.payMul)} wartości towaru (+${num(CARAVAN.payPerLevel)} za poziom targu); sam targ ${steps(ECONOMY.marketSellMulByLevel)}. Złoto jest
  twoje dopiero, gdy wóz wróci.
- **Rabunek:** wrogi oddział do ${CARAVAN.robM} m od wozu zabiera ${pct(CARAVAN.lootShare)} wartości towaru albo całe złoto, chyba że do ${CARAVAN.guardM} m
  od wozu stoi oddział właściciela. Po stracie następny wóz rusza po ${mins(CARAVAN.afterRobberyS)}. Komputer też wysyła karawany i poluje na
  twoje do ${CARAVAN.aiHuntsM} m od swojego grodu.
- Wysyłanie wyłącza się w panelu targu. Wóz widać na mapce jako mały romb.

## 5. Pożary i naprawa

- Budynek zapala się od strzał, bełtów, kul i pocisków moździerza oraz od pochodni oddziału, który go niszczy. Studnie,
  kamieniołomy, bramy i gród nie płoną; kamienne budowle zajmują się ogniem ×${num(FIRE.stoneMul)} tak łatwo.
- Bez gaszenia iskra rośnie w pełny pożar w około 70 s. Od ${pct(FIRE.stopsWorkFrom)} siły ognia budynek nie pracuje, od ${pct(FIRE.spreadsFrom)}
  ogień przeskakuje na sąsiadów do ${num(FIRE.spreadGapM)} m; pełny pożar zabiera ${num(FIRE.burnPerS * 100)} % budynku na sekundę.
- Gasi najwyżej ${FIRE.maxHelpers} mieszkańców z promienia ${FIRE.helpWithinM} m; ze studnią do ${FIRE.wellM} m ×${num(FIRE.wellMul)} szybciej. Ulewa sama gasi ogień.
- **Naprawa** (przycisk w panelu budynku; w grodzie wszystko naraz, razem z murami): budynek kosztuje najwyżej
  ${pct(REPAIR.costShare)} ceny, według zniszczeń, i około ${REPAIR.builderS} s pracy jednego budowniczego. Mury i bramy: ${num(REPAIR.wallHpPerS)} punktów na
  sekundę, naraz ${REPAIR.wallsAtOnce} odcinki, za kamień. Nikt nie naprawia, gdy wróg jest bliżej niż ${REPAIR.safeM} m.

## 6. Pogoda (przełącznik w menu)

- Pierwszy deszcz pada po ${WEATHER.firstRainS.map((v) => v / 60).join('–')} min, trwa ${WEATHER.rainS.join('–')} s, a przerwy mają ${WEATHER.dryS.join('–')} s. Ziemia
  zamienia się w błoto w ${mins(WEATHER.soakS)} i schnie ${mins(WEATHER.dryUpS)}. Drogi nie rozmiękają.
- **Deszcz:** ${pct(WEATHER.misfire)} strzałów z muszkietu nie odpala; ładowanie trwa dłużej: broń palna o ${pct(WEATHER.reloadSlows.musketball ?? 0)}, działa o ${pct(WEATHER.reloadSlows.cannonball ?? 0)},
  łuki i kusze o ${pct(WEATHER.reloadSlows.arrow ?? 0)}; łucznicy celują o ${pct(WEATHER.bowAimLoss)} gorzej. Pożar ma ${pct(WEATHER.fireChanceLeft)} zwykłych szans.
- **Błoto** zwalnia piechotę o ${pct(WEATHER.mudSlows.foot)}, jazdę i wozy o ${pct(WEATHER.mudSlows.horse)}, działa o ${pct(WEATHER.mudSlows.guns)}, a szarży zabiera ${pct(WEATHER.mudChargeLoss)} siły.

## 7. Wojsko: werbunek i utrzymanie

- Limit: ${COMBAT.skirmishArmyCap} żołnierzy na stronę (w kampanii ${COMBAT.campaignArmyCap}; w potyczce do wyboru ${COMBAT.skirmishArmyCaps.join(', ')} — przy większym limicie
  żołnierz je i kosztuje proporcjonalnie mniej, a fale komputera rosną razem z nim), w polu i w wieżach. Kolejka szkolenia: najwyżej
  ${COMBAT.barracksQueueMax} oddziały. Koszary poziomu N szkolą jednostki do poziomu N, tempo ×${steps(ECONOMY.recruitSpeedByLevel)}; milicja szkoli się w
  grodzie, działa w ludwisarni. Werbunek zabiera wolnych mieszkańców.
- **Milicja** nie oddala się od grodu dalej niż ${UNIT_DEFS.militia.homeDefenceRadiusM} m. Przezbrojona staje się zwykłym wojskiem.
- **Żołd:** ${num(COMBAT.upkeepGoldPerManPerMin)} złota na żołnierza na minutę. Po ${COMBAT.unpaidGraceS} s bez żołdu górna granica morale spada o ${COMBAT.unpaidMoralePenalty}.
- **Łup:** za każdego zabitego do skarbca wpada ćwierć jego ceny w złocie, co najmniej 2.
- **Uzupełnianie:** do ${COMBAT.reinforceRadiusM} m od koszar (milicja — od grodu), po ${COMBAT.reinforceOutOfCombatS} s bez walki, dochodzi jeden człowiek co ${num(COMBAT.reinforcePerManS)} s za
  swoje złoto i sprzęt; zastępuje też poległego kapitana.
- **Przezbrajanie:** do ${COMBAT.refitRadiusM} m od koszar, ${COMBAT.refitDurationS} s; płaci się różnicę sprzętu. Drogi są w UNITS.md.

## 8. Ranni

- Nie każdy, kto padnie, ginie. Do **kaplicy** trafia ${pct(WOUNDED.chapelShare)} poległych (+${num(WOUNDED.sharePerLevel * 100)} punkty za poziom), leży ${WOUNDED.chapelBeds} ludzi
  (+${WOUNDED.bedsPerLevel} za poziom), każdy zdrowieje ${WOUNDED.chapelHealS} s. Bez kaplicy przyjmuje ich **gród**: ${pct(WOUNDED.keepShare)}, ${WOUNDED.keepBeds} posłań,
  ${WOUNDED.keepHealS} s. Załogi dział nie wracają.
- Wyleczony wraca za darmo do oddziału swojego rodzaju, któremu brakuje ludzi, który od ${WOUNDED.quietS} s nie walczy i stoi do
  ${WOUNDED.rejoinM} m od grodu, koszar albo kaplicy. Gdy przez ${WOUNDED.waitS} s nikt go nie odbierze, zostaje mieszkańcem.

## 9. Ruch

- Oddział ma czoło i miejsca w szyku. Gdy ludzie zostają daleko w tyle, czoło zwalnia. Kolumna idzie ×1,2.
- Wodę, skałę i cudze mury oddział obchodzi sam: brodem, mostem, własną bramą albo wyłomem. Przez jedną przeprawę
  idzie naraz jeden oddział strony; najdłuższe czekanie 30 s.
- Do celu, do którego nie ma drogi, oddział podchodzi tak blisko, jak się da.

## 10. Walka wręcz

Walczy pierwsza linia: najwyżej 7 ludzi naraz, a z długą bronią 10. Cios co ${num(COMBAT.meleeSwingIntervalS)} s (miecznicy 1,28 s,
halabardnicy 1,54 s), ±12 %.

**Szansa trafienia** = ${num(COMBAT.baseHitChance)} + ${num(COMBAT.hitChancePerPoint * 100)} % za każdy punkt różnicy atak − obrona, w granicach ${pct(COMBAT.minHitChance)}–${pct(COMBAT.maxHitChance)}.

- **Atak** = atak jednostki + ${COMBAT.vetAttackBonusPerTier} za stopień doświadczenia + premia szarży + premia przeciw jeździe
  + ${COMBAT.flankAttackBonus} z boku albo + ${COMBAT.rearAttackBonus} od tyłu − ${COMBAT.missingCaptainAttackPenalty} bez kapitana − ${COMBAT.fatigueExhaustedAttackPenalty} przy zmęczeniu ponad 70 % − ${COMBAT.uphillMeleeAttackPenalty} pod górę
  − ${SIEGE_GEAR.climbAttackPenalty} na drabinie.
- **Obrona** = obrona jednostki + tarcza z przodu + ${COMBAT.vetDefenceBonusPerTier} za stopień + postawa (§14) − ${COMBAT.fatigueExhaustedDefencePenalty} przy zmęczeniu ponad 75 %
  − 2 z boku albo − 4 od tyłu − ${SIEGE_GEAR.climbDefencePenalty} na drabinie.
- **Obrażenia** = obrażenia jednostki × (1 − pancerz celu); z boku ×${num(COMBAT.flankDamageMul)}, od tyłu ×${num(COMBAT.rearDamageMul)}. Każde trafienie odbiera
  też morale: 0,25 z przodu, 1,5 z boku, 2,6 od tyłu.
- **Szarża:** oddział, który wpada na wroga z prędkością co najmniej ${num(COMBAT.chargeMinSpeedMs)} m/s i nie jest wyczerpany (zmęczenie poniżej
  ${pct(COMBAT.fatigueNoChargeThreshold)}). Pierwsze uderzenie zadaje silne ciosy (jazda do 10, piechota do 5) i odbiera morale: z boku dodatkowo
  ${COMBAT.flankMoraleShock}, od tyłu ${COMBAT.rearMoraleShock}. Premia szarży trwa ${num(COMBAT.chargeDurationS)} s. Klin ×1,3; zmęczenie i błoto osłabiają.
- **Piki przeciw jeździe:** szarża jazdy w czoło stojących pikinierów lub halabardników, w ścianę pik i w czworobok nie działa,
  a jazda sama dostaje ciosy i traci 16 morale (na czworoboku 22).

## 11. Ostrzał

- Strzelcy strzelają z miejsca, w zasięgu z UNITS.md, w wycinku ±${Math.round((COMBAT.rangedFrontArcRad * 180) / Math.PI)}° przed frontem (czworobok dookoła). Działa mierzą w
  wycinku ±${Math.round((GUNS.arcRad * 180) / Math.PI)}° i obracają się powoli; przed strzałem muszą odprzodkować.
- **Szansa trafienia** zależy od broni (kula z muszkietu 26 %, bełt 20 %, strzała 12,5 %, pocisk moździerza 28 %, kula armatnia
  24 %), maleje z odległością (×1,22 z bliska do ×0,42 z daleka), rośnie o ${pct(COMBAT.vetAccuracyBonusPerTier)} za stopień; szyk luźny −${pct(COMBAT.missileLooseReduction)}, cel w lesie
  −${pct(COMBAT.missileForestCover)} (strzelcy wyborowi tego nie odczuwają).
- **Tarcza z przodu** zatrzymuje część pocisków: ${shielded.map((u) => `${PL.units[u].toLowerCase()} ${pct(UNIT_DEFS[u].shieldBlock)}`).join(', ')}. Załogi dział kryją się
  za lawetami (60–80 %). W postawie „tarcze” ×${num(STANCES.shieldWall.arrowBlockMul)},
  najwyżej 85 %. Kule z broni palnej przebijają tarcze tak jak pancerz.
- **Broń palna** strzela szeregami, salwa co ${num(COMBAT.volleyGapS)} s; każdy strzał salwy odbiera celowi ${num(COMBAT.volleyShockPerBall)} morale. Oddział nosi
  ${COMBAT.firearmMaxAmmoVolleys} salw; bez prochu ładuje ×${num(COMBAT.firearmLowAmmoReloadMul)} dłużej. Zapas uzupełnia do ${COMBAT.firearmResupplyRadiusM} m od grodu, składu lub koszar.
- **Kula armatnia** toczy się dalej przez szeregi i trafia jeszcze najwyżej ${GUNS.rollMaxHits} ludzi. **Moździerz** strzela stromo nad murami i razi
  wokół miejsca upadku. Ciężkie pociski niszczą gród ×${GUNS.keepFactor}, a w czworobok trafiają ×${num(SQUARE_FORMATION.siegeDamageMul)} mocniej.

## 12. Zmęczenie

- Świeży oddział wyczerpuje bieg w ${full(COMBAT.fatigueRunPerS)} (jazdę w ${full(COMBAT.fatigueCavRunPerS)}), a walka w ${full(COMBAT.fatigueMeleePerS)}. Szarża kosztuje od razu ${pct(COMBAT.fatigueChargeCostInf)} sił
  (jazdę ${pct(COMBAT.fatigueChargeCostCav)}). Pełny odpoczynek trwa ${full(COMBAT.fatigueRecoverIdlePerS)} na postoju i ${full(COMBAT.fatigueRecoverWalkPerS)} w marszu.
- Wyczerpany oddział idzie wolniej (piechota do 24 %, jazda do 34 %), słabiej walczy (§10) i nie szarżuje.

## 13. Morale, ucieczka, doświadczenie, wódz

- **Górna granica morale** = morale jednostki + ${COMBAT.vetMaxMoraleBonusPerTier} za stopień + kaplica ${steps(ECONOMY.chapelMoraleByLevel)} (poziom 1–5) + ${GREAT.cathedralMorale} z katedrą
  + ${ARMY_CAPTAIN.moraleBonus} przy wodzu − ${COMBAT.missingCaptainMaxMoralePenalty} bez kapitana − ${ECONOMY.starvingArmyMoralePenalty} przy głodzie − ${COMBAT.unpaidMoralePenalty} bez żołdu − 6 w szyku luźnym.
- **Spada:** ${num(lossPerMan)} za poległego w oddziale 12 ludzi (w większych mniej), ${COMBAT.captainDeathMoraleShock} za kapitana, 6 gdy obok (35 m) ucieka własny
  oddział, a także od trafień, salw i szarż. **Rośnie:** ${num(COMBAT.moraleRecoveryOutOfCombatPerS)} na sekundę po walce (bez kapitana ×${num(COMBAT.missingCaptainRallySpeedMul)}), 0,5 za zabitego, 5 gdy obok
  ucieka wróg.
- **Ucieczka:** przy morale ${COMBAT.routThresholdMorale} oddział biegnie do grodu i nie słucha rozkazów; zbiera się przy ${COMBAT.rallyThresholdMorale}.
- **Rozbicie:** oddział, który ucieka ${SHATTER.maxRouts}. raz albo ma mniej niż ${pct(SHATTER.minStrengthFrac)} ludzi, już się nie zbiera; ocaleli wracają do miasta.
- **Doświadczenie** = zabici na człowieka: zaprawieni od ${num(COMBAT.vetTier1KillsPerMan)}, weterani od ${num(COMBAT.vetTier2KillsPerMan)}.
- **Wódz:** jeden oddział strony, wskazany przez gracza albo (od ${ARMY_CAPTAIN.minAutoRegiments} oddziałów) wybrany sam. W promieniu ${ARMY_CAPTAIN.auraRadiusM} m daje
  +${ARMY_CAPTAIN.moraleBonus} morale i szybsze zbieranie się (×${num(ARMY_CAPTAIN.rallySpeedMul)}). Gdy ucieknie albo padnie, całe wojsko traci ${ARMY_CAPTAIN.fallMoraleShock} morale, a następny
  obejmuje dowództwo po ${mins(ARMY_CAPTAIN.respawnAfterS)}.

## 14. Szyki i postawy

| | Działanie |
|---|---|
| Linia, liczba szeregów | szersza linia obejmuje wroga i strzela większą salwą, głębsza mieści się w ciasnym miejscu |
| Kolumna | marsz ×1,2 |
| Szyk luźny | pociski trafiają o ${pct(COMBAT.missileLooseReduction)} rzadziej, górna granica morale −6 |
| Klin | szarża ×1,3; straty z boku i od tyłu bolą morale ×1,35 |
| Krąg pik (schiltron) | nie ma boku ani tyłu, przeciw jeździe ×1,35, marsz ×0,5 |
| Czworobok | nie ma boku ani tyłu, zatrzymuje szarżę jazdy, strzela dookoła, ale ładuje ×${num(SQUARE_FORMATION.reloadMul)} i idzie ×${num(SQUARE_FORMATION.speedMul)} |
| Tarcze | blok pocisków ×${num(STANCES.shieldWall.arrowBlockMul)}, obrona +${STANCES.shieldWall.defenceBonus}, marsz ×${num(STANCES.shieldWall.speedMul)} |
| Ściana pik | od przodu obrona +${STANCES.pikeWall.defenceBonus} i żadnej szarży, przeciw jeździe ×${num(STANCES.pikeWall.antiCavMul)}, marsz ×${num(STANCES.pikeWall.speedMul)} |
| Salwa (broń palna) | zasięg ×${num(STANCES.volleyFire.rangeMul)}, celność ×${num(STANCES.volleyFire.accuracyBonus)}, większy wstrząs |
| Straż | rusza na wroga do ${COMBAT.guardRadiusM} m |
| Harcownicy (strzelcy) | odchodzą, gdy wróg jest bliżej niż ${COMBAT.skirmishKeepDistM} m |

## 15. Mury, bramy, wieże

- **Mur:** ${ECONOMY.wallStonePer10M} kamienia na 10 m; odcinek ${num(ECONOMY.wallSegmentLenM)} m wytrzymuje ${ECONOMY.wallSegmentHp}. Piechota bije w mury i budynki wręcz (45 % obrażeń
  ciosu), działa z daleka. Rozbity odcinek to wyłom, przez który się przechodzi.
- **Brama:** ${goods(ECONOMY.gateCost)}, ${num(ECONOMY.gateWidthM)} m szerokości, wytrzymałość ${ECONOMY.gateHp}. Własna strona przechodzi.
- **Wieża strażnicza** (poziomy 1–5): załoga ${steps(ECONOMY.watchtowerGarrisonByLevel)} strzelców jednego rodzaju, zasięg o ${steps(ECONOMY.watchtowerRangeBonusByLevel)} m większy.

## 16. Szturm murów

- Oddział pieszy do walki wręcz może zbudować i nieść sprzęt. W czasie walki praca stoi, w marszu idzie dwa razy wolniej.

| | Drabiny | Wieża oblężnicza |
|---|---|---|
| koszt | ${goods(L.cost)} | ${goods(T.cost)} |
| poziom grodu | ${L.keepLevel} | ${T.keepLevel} |
| budowa / ustawienie przy murze (s) | ${L.buildS} / ${L.raiseS} | ${T.buildS} / ${T.raiseS} |
| wytrzymałość | ${L.hp} | ${T.hp} |
| marsz z nią | ×${num(L.carrySpeedMul)} | ×${num(T.carrySpeedMul)} |
| przejście przez mur | ×${num(L.climbSpeedMul)} | ×${num(T.climbSpeedMul)} |

- Rozkaz szturmu na mur: oddział ustawia sprzęt i przechodzi górą; za nim może przejść każda piechota tej strony.
  Jazda i działa muszą mieć bramę albo wyłom.
- **Obrona muru:** oddział do ${num(SIEGE_GEAR.defendM)} m od drabiny zrzuca ją, gdy nikt nie pilnuje jej z drugiej strony. Kto jest wtedy na
  szczeblach, spada (${SIEGE_GEAR.fallDamage} obrażeń). Działa też niszczą sprzęt.

## 17. Komputer (potyczka)

- Buduje miasto, werbuje oddziały przeciw temu, co ma przeciwnik, naprawia, gasi pożary, handluje, wysyła karawany i zajmuje punkty.
- Atakuje, gdy zbierze ${2} / ${3} / ${4} oddziały (zagończyk / rycerz / gospodarz): ustawia linię przed miastem wroga, potem szturmuje. Fala,
  która straciła 70 % ludzi, wraca. Na miasto za murem (od ${AI_ESCALADE.minWallSegments} odcinków) niesie drabiny, a od ${AI_ESCALADE.towerWallSegments} także wieżę.
- Poziomy łatwy / normalny / trudny: praca jego miasta ×${num(DIFFICULTY_SETTINGS.easy.aiProdMul)} / ×${num(DIFFICULTY_SETTINGS.normal.aiProdMul)} / ×${num(DIFFICULTY_SETTINGS.hard.aiProdMul)}, twoje zapasy na start ×${num(DIFFICULTY_SETTINGS.easy.playerStockMul)} / ×${num(DIFFICULTY_SETTINGS.normal.playerStockMul)} / ×${num(DIFFICULTY_SETTINGS.hard.playerStockMul)},
  liczebność fal i wojsk w misjach ×${num(DIFFICULTY_SETTINGS.easy.enemyArmyMul)} / ×${num(DIFFICULTY_SETTINGS.normal.enemyArmyMul)} / ×${num(DIFFICULTY_SETTINGS.hard.enemyArmyMul)}, namysł co ${num(DIFFICULTY_SETTINGS.easy.aiReactS)} / ${num(DIFFICULTY_SETTINGS.normal.aiReactS)} / ${num(DIFFICULTY_SETTINGS.hard.aiReactS)} s.
- Przy zwycięstwie punktami rusza na punkty, gdy ktoś trzyma większość dłużej niż ${POINTS_VICTORY.aiContestsAfterS} s.

## 18. Kampania

- Do następnej misji idzie najwyżej ${CAMPAIGN.maxCarryOverRegiments} najsilniejszych oddziałów i ${pct(CAMPAIGN.carryOverGoldFrac)} złota, najwyżej ${CAMPAIGN.carryOverGoldCap}. Oddziały mają do ${COMBAT.campaignRegimentMaxMen} ludzi.
${([1, 2, 3, 4, 5, 6, 7] as const).map((n) => `- **${PL.missions[n].title}:** ${PL.missions[n].objective}`).join('\n')}

Ważne chwile:

- Misja I: danina to ${goods(CAMPAIGN.m1Tribute)}. Po ${mins(CAMPAIGN.m1DeadlineS)} najeźdźca uderza; wygrana także, gdy wszystkie jego oddziały uciekają
  ${mins(CAMPAIGN.routWinS)} bez przerwy.
- Misja III: odsiecz po ${mins(CAMPAIGN.m3ReliefTimeS)}, a ${mins(CAMPAIGN.m3MarchDelayS)} później wróg rusza na miasto.
- Misja IV: najazdy w ${CAMPAIGN.m4RaidTimesS.map((s) => `${s / 60}.`).join(', ')} minucie.
- Misja V: wypad, gdy działo podejdzie na ${CAMPAIGN.m5SortieTriggerM} m do donżonu; odsiecz po ${mins(CAMPAIGN.m5ReliefTimeS)}; koszary twierdzy wystawiają oddział co
  ${mins(CAMPAIGN.m5BarracksSpawnS)}, dopóki stoją. Mury mają ×${num(CAMPAIGN.m5WallHpMul)} wytrzymałości. Trzecia gwiazdka: wyłom w ${mins(CAMPAIGN.m5BreachStarTimeS)} bez straty działa.
- Misja VI: jak piąta, w epoce prochu: odsiecz po ${mins(CAMPAIGN.m6ReliefTimeS)}, nowy oddział co ${mins(CAMPAIGN.m6BarracksSpawnS)}.
- Misja VII: szarża huzarów na skrzydło w 8. minucie.
- Misje V–VII przegrywa się także po 60 s bez żadnego oddziału.
`;
}
