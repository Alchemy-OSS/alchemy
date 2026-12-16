# Panel screens

Pictures of the real panel, used by the home page (`PanelScreens`) and the docs
(`<Screen name="…" />`). Each screen has a light and a dark take:

- `<name>-light.webp`, `<name>-dark.webp`: 1280 x 800, saved at 2x (2560 x 1600).
- `<name>-phone-light.webp`, `<name>-phone-dark.webp`: 390 x 780, saved at 2x.

## How they are taken

1. Run the dev stack (`bun run dev:stack`) from the code you want pictures of,
   with a demo account that has a few servers, players, backups and a schedule.
2. Open each page in a headless browser at the two sizes, in both themes, and
   save a PNG.
3. Convert the PNGs to WebP (quality 90) into this folder.

The servers in the takes are simulated, so these things are replaced with
example values in the API answers before the picture is taken, and nothing
else:

- the account: no name and no email, and the account row is hidden. The page
  is the one a customer sees, without the operator pages;
- addresses: `203.0.113.x` for the servers and `198.51.100.x` for players
  (ranges reserved for examples), and the city, one that is on sale;
- CPU, memory, disk, uptime and the metrics history: a simulated game uses
  next to nothing;
- backup sizes and dates: a simulated world is empty and minutes old;
- the simulator's autosave lines leave the console, and the banner for our
  other games leaves the Servers page;
- only in the pictures that live here: the world's size and date, the player
  heads (default skins), and who made a schedule is not shown.

Names, tabs, lists, files, schedules and every control are what the panel
showed. Retake the set when the panel's look or the logo changes.
