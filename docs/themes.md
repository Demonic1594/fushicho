# Themes

A theme changes Discord's colours. Fushicho reads the themes that exist for other
mobile clients; it has no format of its own.

Tried so far inside the real code of Discord 357.17 on a PC, where Discord's own pages
came out in the theme's colours. The chat is drawn by Android code that can't run there,
so its colours are not confirmed on a phone yet.

## Using one

1. Open **Settings › Fushicho › Themes**.
2. Paste the link of a theme's `.json` file (the link of its page on GitHub works too), or
   the text of the file itself.
3. Tap **Look at it**. You see its name, who made it and a sample in its colours. Nothing
   is kept yet.
4. Tap **Add and use it**, then **Restart Discord**.

A theme shows after a restart, not before: Discord keeps the colours it has already read,
so changing them while it runs would leave half of the app in the old ones.

- **Go back to Discord's own look**: tap that row on the Themes page and restart.
- **Update a theme**: add the same link again. Themes are never updated on their own.
- **Remove one**: open its page and tap **Remove**.
- **Something can't be read any more**: turn on [safe mode](install.md#safe-mode). It shows
  Discord's own colours, and the theme is still there afterwards.

## What works

| Theme made for | Works |
|---|---|
| Vendetta, and Bunny, Revenge or Kettu in the same format (`"spec": 2`) | Yes. Most published themes are of this kind. |
| Bunny's newer format (`"spec": 3`) | Yes |
| Unbound | Yes, its colours |

- Most published themes are written for the colour names Discord had in 2023. Used as they
  are, they colour about 59 of the 454 names Discord has today. Fushicho translates the old
  names, gives the other greys a place between the theme's own backgrounds and texts, and
  uses the theme's accent colour for Discord's blue. The same theme then reaches about 280.
  Those extra colours are worked out, not chosen by the theme's author.
- A theme whose text couldn't be read on its background isn't used, and Fushicho says so.
- Colours with a meaning, such as red for danger, stay Discord's unless the theme sets them.
- A theme with colours for dark looks only leaves Discord's light look as it is, and the
  other way round.
- **Background pictures, fonts and icons** in a theme are left out.
- Nitro's gradient themes don't show through while a theme is on.

A theme is only read as a list of colours. It can't run code, and nothing in it is loaded
from the internet.

## When a theme does nothing

**Settings › Fushicho › Logs › Share diagnostics** has a line that starts with `Theme:`. It
says how many colours were changed, and what happened on Android's side, which draws the
chat. When a Discord update changes how colours are stored, Fushicho leaves them alone and
says so there. After an update the theme is worked out again on its own.

How it works inside is in [architecture.md, section 8](architecture.md#8-themes).
