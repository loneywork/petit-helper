# petit-helper — a helper for Petit Planet

**English** · [Русский](README.ru.md)

Take a screenshot of your in-game inventory, press **Ctrl+V** in petit-helper, and it lists the items it recognised. From that inventory it shows what you can cook, what to give each neighbor today, what to put in the composter, which clothes you can trade in, and what is safe to sell.

petit-helper runs on your own computer. It opens in your browser and sends nothing about you. By default the only request to the internet asks for the latest version number, and you can turn it off. Prices from other planets and phone access are separate switches. It never touches the game: no memory reading, no game-file access, no keyboard or mouse automation. It only looks at the screenshots you paste.

![Today](docs/en/today.png)

> **Languages:** the interface is available in all 15 languages of the game — English, Русский, 简体中文, 繁體中文, 日本語, 한국어, Deutsch, Français, Español, Português, Italiano, Bahasa Indonesia, ภาษาไทย, Türkçe, Tiếng Việt. Item, dish, neighbor and place names are the game's own official names in each language. The language follows your browser and can be changed in ⚙ **Settings**.

## Features

- **Today** opens first: who to give what, which creatures you can catch now and don't have in your backpack, what to cook, how much the surplus is worth, market crops, upcoming birthdays and the game's holiday tasks, when your compost is ready, and your own to-do list whose ticks reset every game day.
- **Prices on other planets:** the best Greenmarket price on your server, the Star Codes of those planets, and whose Glenn's Goods has the item you need today. The data comes from [Miracle Parade](https://miracleparade.com). Turn it on in ⚙ Settings.
- **Phone:** point your camera at the QR code in Settings and the same app opens on your phone with the same backpack. Mark a gift on the phone and it is marked on the computer too. Both must be on the same home network and the computer must be on.
- **Dark theme**, your **game server** (it decides when a new day starts) and a **backup of all your data to a file** are in ⚙ Settings.
- **Inventory recognition from screenshots.** Fish, insects, shore creatures, all crops, flowers, materials, dishes and clothing, plus the stack count in the corner of each slot. It detects the inventory tab automatically and usually handles a screenshot in under a second. If it isn't sure about an item, it asks you and remembers your answer, so the same item is recognised automatically next time.
- **What can I cook.** It lists the dishes you have enough ingredients for, with the exact quality each ingredient slot needs, and separately the dishes that are one ingredient short.
  - **What fits.** Tap a "missing" line to see which items fill the slot and where to get them. Above the list you see which ingredient opens the most dishes.
  - **Dish effects.** Description, chance and duration in the dish window, and a "Good for" filter (fishing, watering, chopping and so on).
  - **Whole-inventory menu.** One button plans a menu for your entire inventory, so dishes don't compete for the same ingredients.
  - **Multi-portion cooking.** "Mark as cooked" removes the ingredients from your inventory, for one portion or several at once.
  - **Estimated sell price** on every dish, and sorting by it. The price is the sum of the prices of the ingredients shown, without the dish mastery bonus (up to 20%). Players worked the formula out; it is not in the game tables.
  - **Recipe book.** Mark the recipes you have as "in book"; everything else counts as "not in book". The *Freestyle* discovery filter shows recipes you haven't learned yet but could discover yourself from what you have.
- **All recipes.** Search all 166 dishes, locked ones included. Each shows its ingredients, strength, effect and **where the recipe comes from**: cooking level, a neighbor at friendship level 8, a birthday letter, an event, and so on. You can tick the recipes that are already in your book.
- **Catalog of more than 4,100 items in the game.** Creatures, crops, flowers, seeds, materials, dishes, furniture, clothing, tools, inspo and recipe cards, and more. Search works in your language and in English, ignores letter case and accents, tolerates small typos and word forms, and also finds items by shop, place or neighbor name.
  - **Filters:** item type, where to get it, max price, giftable or not, liked by a specific neighbor, needed for cooking, can be traded in at the wardrobe, in my inventory, **clothing slot**, **fits a neighbor** (by clothing size), and neighbor-wearable clothing.
  - **Item card:** how to get the item (shop and price, DIY Bench recipe, planting, chopping or shaking trees), where and when a creature appears (area, time, weather, season), which neighbors love or like it as a gift, which recipes it is used in (clickable), and its buy and sell prices.
- **Inventory triage.** Every stack is split: today's planned gift, seeds to plant, a cooking reserve (you set the size), a DIY Bench reserve, and the rest to sell or compost. It shows how much the advised sales bring in, and "Sold" subtracts the items and can be undone.
- **Neighbor Wardrobe helper.** Paste a screenshot of the Clothing tab. It shows which items the **Trade-In Kiosk** accepts and how many **Neighbor Outfit Tokens** each one gives, which items have a neighbor version and which neighbors that version fits, and how close you are to unlocking the kiosk. A built-in guide explains how to unlock it and why some items can't be traded in.
- **Garden → Flowers.** Breeding pairs for every flower species shown as icon cards (parents → hybrid, quality, sell price, a bed-layout diagram), a reference of every flower plant and bud with its name and color, and which flower colors raise the chance of colored "crown" crop mutations. Paste a screenshot of the build mode (**Items**), the planting bar or the backpack: the flower plants get their names in the same order as in the game, and pairs you can plant right now are highlighted. Colors, quality and prices come from the game data; the pairs themselves are player records ([Miracle Parade](https://miracleparade.com)) because the game client has no breeding table.
- **Garden → Crops.** All 17 vegetables, fruits and grains from the game tables: what to plant now (seeds from your backpack screenshot, this week's Greenmarket crops, your farming level), income per cell per day for each crop and with each fertilizer, the grade ladder (Stunted → Strange/Plump → Dreamcrown → Radiant Crown) with chances by neighbors, bed-layout diagrams (2×2 blocks of two crops win; 2×10 vs 2×5 beds make no real difference), and which flower, shrub, tree or crop colors nearby push a Dreamcrown towards each Radiant Crown variant (shared with Flowers). How neighbor bonuses add up is our reading of the tables and is marked as such.
- **Starsea Voyage.** All 335 things you can get on Starsea Voyage islets (fish, insects, shore-dwellers, flowers, ore, islet specialties, seeds, furniture, cards), with search and filters by zone, day/night, voyage-only and "not in my backpack". Each card shows every zone (Hexia H83, Taffeh T31, Season of Snowfall H84) and islet where it appears, the chance at each islet level (rare islets make rare creatures 10–15× more likely), day or night, and unlock conditions such as a restored habitat. A zone view lists the 12 islets with their resources, and a **wish list** ranks zones and islets by how much of your list they cover, with "found ✓" marks kept in the browser. All numbers come from the game tables; for Wandering Stars and puzzle solutions the tab links to the [petithub.ru interactive map](https://petithub.ru/interactive-map/).
- **Composter planner.** It picks a batch for the fertilizer you want (YieldBoost, QualityPro or FastGro) using a model built from the game's own formulas: bonus thresholds, number of bags and processing time for your farming level. Options let you keep some of each item, leave Rare and Stellar items alone, and skip cooking ingredients.
- **Daily gift plan.** It suggests one gift per neighbor for today from what you have or can cook right now. Birthdays come first, then loved gifts, then liked ones, and the same item is never suggested for two neighbors. You can swap a gift for another one (the rest of the plan is recalculated) or record that you gave something else. It also shows every neighbor's loves, likes and dislikes.
- **Settings.** A short first-run setup asks for your cooking level, farming level, language and the neighbors you already have, so suggestions match your game. Everything can be changed later in ⚙ Settings.
- **Undo.** Every action (cooked, gifted, composted, sold) can be undone on its own from the toast or the "Done" log.
- Your pasted screenshots and everything you mark (cooked dishes, your recipe book, neighbors, gifts given) are saved in your browser, so after a restart or F5 you don't need to paste anything again.

| | |
|---|---|
| ![What you can cook](docs/en/cook.png) | |
| ![Dish details](docs/en/dialog.png) | ![Gift plan](docs/en/gifts.png) |
| ![Inventory triage](docs/en/triage.png) | ![Composter planner](docs/en/compost.png) |
| ![Catalog](docs/en/catalog.png) | ![Neighbor Wardrobe helper](docs/en/clothes.png) |

## Install

You need **Python 3.10 or newer**.

### Windows

1. Install Python from [python.org](https://www.python.org/downloads/). In the installer, tick **"Add python.exe to PATH"**.
2. Download petit-helper: green **Code → Download ZIP** button on this page, then unzip it anywhere.
3. Run **`run.bat`**. The first run creates a local environment (`.venv`) and installs two libraries, OpenCV and NumPy, which takes about a minute. After that it opens petit-helper in your browser.

### Linux / macOS

```bash
git clone https://github.com/loneywork/petit-helper.git
cd petit-helper
./run.sh
```

petit-helper runs at <http://127.0.0.1:8765/>. To stop it, close the console window (or press Ctrl+C in the terminal).

## How to use

1. In the game, open your inventory on the tab you want: creatures, crops & materials, food, clothing… petit-helper detects the tab by itself.
2. Take a screenshot so that it ends up in the clipboard:
   - Windows: **Win+Shift+S** and select the screen, or **Print Screen**;
   - Linux (KDE): Print Screen, then **Ctrl+C** in the Spectacle window.
3. Switch to the petit-helper page and press **Ctrl+V**. You can paste several tabs and scrolled pages; items repeated across screenshots are counted only once. You can also drag and drop image files onto the page.

   **Or use a screen recording instead of screenshots:** start recording, open the inventory tabs one by one, scroll each from top to bottom, and drop the video file (MP4, MKV, WebM…) onto the page. Every slot is counted exactly once, even when several identical stacks are on different pages. A recording replaces earlier screenshots of the tabs it shows. The Furniture and Other tabs are skipped.
4. If a **"Check what this is"** box appears, pick the right item. petit-helper remembers your answer and will recognise that item on its own next time.
   If a name or count is wrong, click the screenshot thumbnail and then the cell. Remembered names can be removed in **⚙ Settings**.

   ![Check what this is](docs/en/check.png)

5. On first run, fill in the short setup card: **cooking level**, farming level and the neighbors you already have, so petit-helper doesn't suggest recipes you can't get. You can change it any time in ⚙ **Settings**.

The sections are **Today**, **Cooking** (with "All recipes"), **Gifts**, **Sort-out** (with the composter and clothing), **Garden** (Flowers and Crops), **Catalog**, **Starsea Voyage** (on a phone it sits inside Catalog) and ⚙ Settings.

If you paste a screenshot of the same inventory tab more than half an hour after the previous one, it replaces only that tab, so today's counts aren't added to yesterday's. A "Restore old" button in the notification brings the previous one back.

## Privacy

- petit-helper is a small local web server that by default listens only on `127.0.0.1` (your own computer). The page loads no external scripts, fonts or analytics.
- Screenshots and recordings are processed on your computer and never uploaded anywhere. A recording is only kept in a temporary file while it is being processed.
- It doesn't read game memory or files and doesn't send any input to the game. It only sees what you paste.
- **Prices from other planets (off by default):** if you turn them on in ⚙ **Settings**, the app asks the open [Miracle Parade](https://miracleparade.com) API for the best Greenmarket prices and Glenn's Goods stock on your server. That site sees your IP address, the server and the number of the item you opened. Star Codes are kept in memory only.
- **Phone (off by default):** the app listens only on `127.0.0.1` until you press “Connect phone” in Settings. Then it also opens on your home network address, and only devices that scanned the QR code get in. The connection is plain HTTP, so use it on a network you trust. Data shared with the phone is kept in `data/sync/` and deleted when you disconnect.
- **Update check (optional):** when the page opens, petit-helper asks GitHub once for the latest version number (`VERSION` file) and shows a notice if a newer one is out. Nothing else is sent. You can turn it off in ⚙ Settings.
- Pasted screenshots and your marks are stored in your browser's storage on this computer. Answers to "Check what this is" are saved as small icon files in `data/custom_icons/`.

## Limitations

- Tested on game client **live_1.0** (build 6985807, data hotfix d1911420) at resolutions from 1920×1080 to 3840×2160 with the default UI scale. The inventory panel must be on the right side of the screen, where the game puts it by default.
- Other UI scales, unusual aspect ratios, photos of the screen and heavily compressed images may not be recognised reliably.
- Item colors and styles, which matter for gifts like "likes purple things", can't be told from an inventory screenshot, so they are only listed.
- A new game day starts at 06:00 on your game server (choose it in Settings; until then your computer clock is used). Server offsets come from players, and daylight saving time is not handled.
- The composter and gift logic come from the game's tables, but some details, such as how much friendship gift wrapping adds, aren't stored in the files.
- Game patches can add or change items. Until the data is updated, new items may show up as unrecognised.
- Sources disagree on whether Glenn buys crops that are on the current Greenmarket list: a player says yes, the game text says no. The app assumes he does.
- If your phone can't open the app, check the firewall: on Windows, allow Python on private networks.

## Data sources and credits

- **Recipes, items, ingredient tags, neighbors' gift preferences, composter, prices, catalog and all names and texts** come from the game client's tables, via the [CozyGameData](https://github.com/devilr33f/CozyGameData) datamine by devilr33f (the [Starcove](https://starcove.wiki) pipeline).
- **Item icons:** [starcove.wiki](https://starcove.wiki).
- **Cross-checks:** [Miracle Parade](https://miracleparade.com) and other fan sites.
- **Font:** [Nunito](https://fonts.google.com/specimen/Nunito) (SIL Open Font License).

Thanks to everyone who datamines, documents and shares this game's data.

## Updating the data after a game patch (for developers)

The ready-to-use game data lives in `data/game/`, and `data/game/meta.json` shows the client build it was built from. The rebuild script is `tools/update_data.sh` (Linux, bash and git; run `./run.sh` once first to create `.venv`). It updates a sparse clone of CozyGameData in `vendor/`, builds everything into `build/` and then atomically replaces `data/game/`. Use `--dry-run` to see a summary of new, removed and renamed items without changing anything. Details (in Russian): [tools/README.md](tools/README.md).

Note that the pipeline also reads a cache of third-party fan-site snapshots in `tools/pipeline/cache/`. It provides cross-checks, old-name aliases and whether an item is live in the current version. **That cache is not included in the public repository**, so a full rebuild works only in the maintainer's checkout. The published `data/game/` is complete and is all the app needs.

## License

The code is under the [MIT](LICENSE) license. The game data and images in `data/game/` (names, texts, numbers, icons) belong to **HoYoverse / COGNOSPHERE PTE. LTD.** They are used here in a non-commercial fan project and are not covered by the MIT license.

This is an **unofficial fan project**. It is not affiliated with or endorsed by HoYoverse. Petit Planet is a trademark of its respective owners.
