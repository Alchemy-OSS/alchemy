# Game icons

One square PNG per game (256px, or 128px for the newer ones, which is
still twice the largest size shown), named after the game id in
`packages/shared/src/games.ts` or `games-more.ts`. `GameIcon` (`src/components/game-icon.tsx`)
shows them; a game without a file falls back to a line glyph.

These are the publishers' own application icons, shown only to identify the
game a server runs. They stay the property of their owners (see the
trademark note in the site footer).

| File | Source |
| --- | --- |
| `cs2.png` | Steam client icon of app 730 (Valve) |
| `tf2.png` | Steam client icon of app 440 (Valve) |
| `minecraft-java.png` | `icons/icon_256x256.png` from the Java Edition asset index (Mojang) |
| `minecraft-bedrock.png` | App Store icon of Minecraft, app 479516143 (Mojang) |
| `l4d2.png` | Steam client icon of app 550 (Valve) |
| `rust.png` | Steam client icon of app 252490 (Facepunch) |
| `palworld.png` | Steam client icon of app 1623730 (Pocketpair) |
| `terraria.png` | Steam client icon of app 105600 (Re-Logic) |
| `project-zomboid.png` | Steam client icon of app 108600 (The Indie Stone) |
| `gmod.png` | `apple-touch-icon.png` of gmod.facepunch.com (Facepunch); the Steam icon is only 48px |
| `valheim.png` | `apple-touch-icon.png` of valheimgame.com (Iron Gate); the Steam icon is only 32px |
| `satisfactory.png` | `apple-touch-icon.png` of satisfactorygame.com (Coffee Stain); the Steam icon is only 32px |
| `cs16.png` | Steam client icon of app 10 (Valve), the 256px image of its macOS icon set; the Windows client icon is only 16px |
| `core-keeper.png` | Steam client icon of app 1621690 (Pugstorm) |
| `7dtd.png` | Steam client icon of app 251570 (The Fun Pimps) |
| `barotrauma.png` | Steam client icon of app 602960 (FakeFish, Undertow Games) |
| `black-mesa.png` | Steam client icon of app 362890 (Crowbar Collective) |
| `css.png` | Steam client icon of app 240 (Valve) |
| `dods.png` | Steam client icon of app 300 (Valve), the 256px image of its macOS icon set; the Windows client icon is only 64px |
| `fof.png` | Steam client icon of app 265630 (Fistful of Frags Team) |
| `hl2dm.png` | Steam client icon of app 320 (Valve) |
| `insurgency.png` | Steam client icon of app 222880 (New World Interactive) |
| `doi.png` | Steam client icon of app 447820 (New World Interactive) |
| `l4d.png` | Steam client icon of app 500 (Valve) |

Killing Floor 2 (`kf2`) has no file: its Steam client icon (app 232090) and
the favicon of killingfloor2.com are only 32px, so it shows its glyph.

Unturned (`unturned`) has no file: its Steam client icon (app 304930) is only
32px and the favicon of smartlydressedgames.com only 64px, so it shows its
glyph.

## Adding a game

1. Save the publisher's own icon as `<game-id>.png`, 256x256. For Steam games
   the client icon is the usual source, but check it by eye: some are only
   32px or an outdated design, and then the store or press kit icon is better.
2. Import the file in `src/components/game-icon.tsx` and add it to `GAME_LOGOS`.
