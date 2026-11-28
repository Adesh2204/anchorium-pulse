# Anchorium Pulse design system

Gold on black for a payments product. The black carries the content and the gold marks what you can act on. This file explains
the tokens in `src/app/globals.css` and the primitives in `src/components/ui.tsx`; pages use those names, never raw values.

The direction comes from the project itself (its gold-and-black brand and the dashboard layout), not from a survey of other sites.

## Principles

- Gold is for action and state: primary buttons, the selected item, the Live Pulse track, links and small accents. No gold
  gradients, glows or gold-filled cards.
- Flat surfaces separated by hairlines. No glass, no film grain, no background glows.
- Show real things: real commands, addresses and numbers. No decorative fake UI.
- One type family, a short scale, sentence case.
- Motion confirms a change (hover, open, a value updating). Nothing loops to get attention.

## Color

| Token | Value | Role |
| --- | --- | --- |
| `ink-950` | `#0a0a0a` | Page, inputs, the agent terminal |
| `ink-900` | `#111111` | Cards and panels |
| `ink-800` | `#181818` | Menus, popovers, toasts, hovered rows |
| `ink-700` | `#222222` | Selected segment, tags |
| `white/8%` | | Hairline borders (`white/12%` on controls) |
| `mist-50` | `#f8f4ea` | Headings and primary text |
| `mist-300` | `#bcb19b` | Body text |
| `mist-400` | `#a19884` | Secondary text and labels |
| `mist-500` | `#8a8172` | Captions; the dimmest text allowed (4.6:1 on `ink-800`) |
| `mist-600` | `#5e584d` | Decorative lines and disabled icons only, never text |
| `pulse-400` | `#e2b044` | Primary buttons, selected indicators, the Live Pulse track |
| `pulse-300` | `#f2cd72` | Hover on gold; gold text and links on black |
| `pulse-200` | `#f9e2a6` | Gold text on a gold-tinted background |
| `pulse-500` | `#c7952d` | Pressed gold |
| `bronze-*` | `#f7ebd8` to `#7a5830` | Secondary accent: mainnet label, the guest flow |
| `ember-*` | `#ffe7d6` to `#b8521a` | Warnings, expiring soon, local test mode |
| `rose-*` | Tailwind | Errors, expired |

## Typography

- Outfit (variable) for all text. Inter only for numbers that tick (`.tabular`, tabular figures). System mono for commands,
  addresses and hashes.
- Put `.tabular` on the amount itself, never on a whole sentence: Inter widens the hyphen under tabular figures, so
  "on-chain" turns into "on - chain".
- Scale: 12, 13, 14, 15, 18, 24 and 32px, plus two display sizes: the wordmark (40 to 72px) and the live stats (28 to 40px, weight 300).
- Weights: 400 for body, 500 for labels and buttons, 600 for headings.
- Sentence case everywhere. No letter-spaced all-caps labels; the wordmark is the only all-caps text.
- Body text 14 to 16px, lines under 75 characters.

## Spacing

4px base. Card padding 20px (16px on phones). 40px between dashboard sections, 12px between cards. The dashboard is up to
1480px wide; other pages 1024px.

## Shape and depth

- Radius: 6px tags, 8px small controls, 12px buttons, inputs and segmented controls, 16px cards, menus and popovers, 20px sheets.
  Circles only for avatars, status dots and timeline markers.
- Borders: 1px `white/8%` on surfaces, `white/12%` on controls.
- One shadow, for floating layers only (menus, popovers, sheets, toasts): `0 16px 40px -12px rgb(0 0 0 / 0.7)`. Cards have none.

## Components

- Button: primary (gold fill, black text), secondary (outline), ghost (text only), danger (rose outline). Heights 36, 44 and 48px.
  Focus is a 2px gold ring.
- Tabs: text with a 2px gold underline under the selected tab.
- Segmented control: a dark track; the selected segment is raised in `ink-700`.
- Filter chips: quiet text; the selected chip gets `ink-700`, never gold.
- Inputs: `ink-950` fill, 12px radius, gold border on focus.
- Cards: `ink-900`, hairline border, no shadow. A selected card gets a gold border and a faint gold tint.
- Navigation: an icon rail on desktop (the current page has a gold bar and a gold icon), a docked tab bar on phones.
- Toasts: bottom center, `ink-800`, with an icon in the status color.

## Icons and imagery

- Lucide icons at 16 to 20px with a 1.75 stroke, in `mist-400` unless they show state.
- No illustrations and no fake screenshots. The agent demo is a terminal transcript of the documented `baw` flow.
- The logo is a flat gold coin with a pulse line. The O in the wordmark is the same pulse inside a gold ring.

## Motion

- 150ms color and border transitions on hover.
- First load: sections fade up 8px over 0.5s, 60ms apart. No blur.
- Menus and popovers: a 180ms fade with a 4px rise.
- Loops only where they mean something: loading spinners and the typing caret in the agent transcript.
- With `prefers-reduced-motion`, nothing animates in and the transcript shows in full.
