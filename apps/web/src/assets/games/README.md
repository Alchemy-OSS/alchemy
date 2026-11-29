# Game icons

One 256x256 PNG per game, named after the game id in
`packages/shared/src/games.ts`. `GameIcon` (`src/components/game-icon.tsx`)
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

## Adding a game

1. Save the publisher's own icon as `<game-id>.png`, 256x256. For Steam games
   the client icon is the usual source, but check it by eye: some are only
   32px or an outdated design, and then the store or press kit icon is better.
2. Import the file in `src/components/game-icon.tsx` and add it to `GAME_LOGOS`.
