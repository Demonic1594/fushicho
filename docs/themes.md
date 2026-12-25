# Themes, fonts and icons

A theme changes Discord's colours. Fushicho reads the themes that exist for other
mobile clients; it has no format of its own. [Fonts](#fonts) and [icons](#icons) are
chosen separately, in the same place of the settings.

Tried so far inside the real code of Discord 357.17 on a PC, where Discord's own pages
came out in the theme's colours. The chat is drawn by Android code that can't run there,
so its colours are not confirmed on a phone yet.

## Using one

1. Open **Settings › Fushicho › Themes**.
2. Tap **Themes to pick from** for a list, or paste the link of a theme's `.json` file (the link of its page on GitHub works too), or
   the text of the file itself.
3. Tap **Look at it** (a theme from the list is shown right away). You see its name, who made it and a sample in its colours. Nothing
   is kept yet.
4. Tap **Add and use it**, then **Restart Discord**.

A theme shows after a restart, not before: Discord keeps the colours it has already read,
so changing them while it runs would leave half of the app in the old ones.

- **Go back to Discord's own look**: tap that row on the Themes page and restart.
- **Update a theme**: add the same link again. Themes are never updated on their own.
- **Remove one**: open its page and tap **Remove**.
- **Something can't be read any more**: turn on [safe mode](install.md#safe-mode). It shows
  Discord's own colours, and the theme is still there afterwards.

## Making one

**Themes › Make your own** makes a theme from three colours: the background, the text and
the accent (buttons and links). Everything else is worked out from them. Start from one of
eight palettes or pick each colour with Discord's own colour picker, and watch the sample
change. A text that couldn't be read on its background is refused. A theme you made has
**Change its colours** on its page.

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
- **Background pictures, fonts and icons** in a theme are left out. Fonts and icons can be
  chosen on their own, below.
- Nitro's gradient themes don't show through while a theme is on.

A theme is only read as a list of colours. It can't run code, and nothing in it is loaded
from the internet.

## Fonts

**Settings › Fushicho › Fonts** changes the letters of Discord's text, and those of code in
messages. The list has 19 fonts for text, some with Japanese letters and three for easier
reading (Lexend, Atkinson Hyperlegible, OpenDyslexic), and 5 for code. A font of your own goes in as
a link: a `.ttf` or `.otf` file, or a font made for Bunny (`.json`). It shows after a
restart. Letters a font doesn't have, such as emoji, stay Discord's.

Each font is downloaded once, from the place it is published, and checked against the
fingerprint in Fushicho's list. In safe mode Discord uses its own fonts. This needs the
Fushicho app itself to be new enough; the page says when it isn't. Not yet confirmed on a
phone.

## Icons

**Settings › Fushicho › Icons** changes Discord's icons for those of a pack, at once for
everything drawn from then on; **Reload Discord** changes the rest. There are 11 packs, made
by others for the Themes+ plugin. A pack has between 190 and 990 of Discord's about 4100
pictures; the others stay Discord's. A pack's pictures come from its author's repository on
GitHub the first time each is shown, and from the phone after that. The icons that Android
draws in the chat itself don't change.

## When a theme does nothing

**Settings › Fushicho › Logs › Share diagnostics** has a line that starts with `Theme:`. It
says how many colours were changed, and what happened on Android's side, which draws the
chat. A line that starts with `Looks:` says the same of fonts and icons. When a Discord update changes how colours are stored, Fushicho leaves them alone and
says so there. After an update the theme is worked out again on its own.

How it works inside is in [architecture.md, section 8](architecture.md#8-themes).
