# Panel screens

Pictures of the real panel, used by the home page (`PanelScreens`) and the docs
(`<Screen name="…" />`). Each screen has a light and a dark take:

- `<name>-light.webp`, `<name>-dark.webp`: 1280 x 800, saved at 2x (2560 x 1600).
- `<name>-phone-light.webp`, `<name>-phone-dark.webp`: 390 x 780, saved at 2x.

## How they are taken

1. Run the web app from the branch you want pictures of, against an API that
   has a demo account with a few servers (the preview API works).
2. Open each page in a headless browser at the two sizes, in both themes, and
   save a PNG.
3. Convert the PNGs to WebP (quality 90) into this folder.

The takes here came from simulated servers on the preview, so four things
were replaced with example values before the picture was taken, and nothing
else:

- addresses: the preview shows `127.0.0.1`, the takes show `203.0.113.x`
  (the range reserved for examples);
- CPU, memory, disk and the metrics history: those of a stand-in process and
  of the shared preview machine;
- backup sizes: a simulated world is empty, so its backups are 0 bytes;
- the address in the activity log, and the player heads (default skins).

Names, tabs, lists, console lines, files, schedules and every control are what
the panel showed. Retake the set when the panel's look changes.
