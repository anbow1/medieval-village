# Medieval Village na Windows

Cała gra w jednym pliku `MedievalVillage.exe` (Electron): bez instalacji, bez internetu. Gra leży w środku
i jest podawana oknu pod adresem `app://game/`, więc ma bezpieczny adres (WebGPU działa) i niczego nie pobiera.

| Plik | Co robi |
|---|---|
| `main.cjs` | okno: pełny ekran (F11, Alt+Enter), odnośniki na zewnątrz w przeglądarce, mocna karta graficzna w laptopach z dwiema |
| `copy-game.cjs` | kopiuje zbudowaną grę z `games/new-game/dist` do `game/` (bez tego, co potrzebne tylko stronie) |
| `splash.bmp` | obrazek na czas rozpakowywania pliku |

Budowa (Linux, Windows albo macOS; nie trzeba Wine):

```
cd games/new-game && npm ci && npm run build
cd ../../desktop && npm ci && npm run dist      # dist/MedievalVillage.exe
```

`npm start` uruchamia okno bez budowania pliku. Na GitHubie robi to workflow *Medieval Village for Windows*
(uruchamiany ręcznie), który wystawia plik w wydaniu `medieval-village-windows`.

- Plik nie ma podpisu, więc Windows ostrzega przy pierwszym uruchomieniu („Więcej informacji” → „Uruchom mimo to”).
- Zapisy i ustawienia są w profilu użytkownika (`%APPDATA%\Medieval Village`), nie w pliku: nowa wersja je zachowuje.
- `MEDIEVAL_VILLAGE_QUERY` (np. `?autostart&debug&q=ultra`) przekazuje grze parametry adresu, do sprawdzania.
