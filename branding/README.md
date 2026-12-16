# CockpitCast logo

The mark is an attitude indicator (the cockpit) sending out its picture (the green waves).

| File | What it is |
|---|---|
| `cockpitcast.svg` | The mark, the source for everything above 32 px. |
| `cockpitcast-small.svg` | The mark for 16–32 px: no pitch lines, a bigger instrument, one wave. |
| `cockpitcast.ico` | Windows icon (16–256 px): host tray and window, local screens, installers. A copy is the display app's `client/windows/runner/resources/app_icon.ico`. |
| `cockpitcast-wordmark-dark.png`, `-light.png` | Mark and name, for dark and light backgrounds (README). |
| `png/` | The mark as PNG, 32–1024 px. |

Colours: sky `#1d5aa8`–`#3b8de2`, ground `#8c5629`–`#5a3416`, bezel `#ece9e1`, aircraft `#f4a01e`,
waves `#33c27a`, tile `#2b2e35`–`#111216`. Wordmark: Inter Bold (SIL Open Font Licence), "Cast" in the
waves' green (`#1f9d5c` on light backgrounds).

`make-icons.ps1` renders the SVGs into every icon file the project uses: the files above, the website's
(`site/`), the host's pages (`host/public/`), and the display app's for Windows, Linux, Android, iOS
and macOS. It needs Microsoft Edge and internet access (the wordmark's Inter font comes from Google
Fonts; without it the script stops before writing anything). After changing an SVG, run it and commit
what it wrote:

```
powershell -ExecutionPolicy Bypass -File branding\make-icons.ps1
```
