# Arrivals branding

One look for every edition (Web, Server, Network). The product name is **Arrivals**; "Orbit" is only the name of the symbol.

## Files in `ui/brand/`

| File | Use |
|---|---|
| `arrivals.svg` | wordmark, 205 × 48, letters as paths (no font needed), light on dark |
| `orbit.svg` | symbol alone, 48 × 48, transparent, light on dark |
| `tile.svg` | rounded app tile, 64 × 64 |
| `favicon.svg` | symbol on a transparent background for browser tabs; dark on light themes, light on dark themes (`prefers-color-scheme`) |
| `favicon.ico` | 16, 32 and 48 px, transparent, one mid grey (`#7F8798`) that reads on light and dark tabs; for browsers without SVG favicons |
| `favicon-16.png`, `favicon-32.png`, `favicon-48.png` | single raster sizes, transparent like `favicon.ico` |
| `apple-touch-icon.png` | 180 × 180 on the dark tile; iOS needs an opaque icon (it would fill transparency with black anyway) |
| `icon-192.png`, `icon-512.png` | square app icons for later use (web app manifest) |

`docs/logo-dark.svg` and `docs/logo-light.svg` are only for the README on GitHub (light theme needs dark letters). They are not part of the interface.

## In the interface

- Header: full wordmark, 24 px high. Up to 420 px screen width only the symbol (24 × 24), alt text "Arrivals", never the name twice
- Favicon and Apple touch icon from `brand/`, all loaded from the same server (strict Content-Security-Policy)
- New editions load the same `ui/` folder and therefore the same `brand/` files; an edition with its own file list must ship `brand/` completely

## Colours

| Part | Colour |
|---|---|
| Ring | `#D8DFEB` |
| Core and lettering | `#ECEEF5` |
| Satellite | `#9299AC` |
| Tile | `#0C0D13` |
| Favicon on light themes | ring `#2B3038`, core `#0C0D13`, satellite `#6B7285` |
| Raster favicon fallback | `#7F8798`, satellite `#A4ABBB` |

The brand is monochrome. Colour in the interface only shows status (normal, client error, attack, blocked, server error) and is never used for the logo: no green or other accents, no gradients, glows or animation, no change to shape or tilt.
