# Startup screen: three mockups

Each look is its own branch and replaces only `ui/src/Startup.tsx`, its own stylesheet and the colour
tokens. Engine, model, frame and controls are shared. Real data only; there is no fixtures file.

| Branch | Hero | How it is laid out |
|---|---|---|
| `mockup-startup-a-1226` The Strike | A bolt falls through the layers and lands on the project | Vertical: sky above, project below |
| `mockup-startup-b-1226` The Wave | One session as a tide: the startup crest, then what hooks add | Horizontal: time runs left to right, a mixer underneath |
| `mockup-startup-c-1226` The Grid | A breaker board of sources by projects | Matrix: all projects at once |

## Every version must show

1. One sentence: the startup total, and how much of it has no use found.
2. Global, This project and Fixed, told apart by word and position as well as colour.
3. Every source: name, size, use, switch. Fixed parts are shown and locked.
4. For global sources: On everywhere, Only here, Off here.
5. Hooks at startup, and hooks that repeat, with their cost each time and over a session.
6. The new total before a switch is flipped, and after.
7. One main action: switch off the connectors with no use found here.

## Look

- One hero. Headline 38px, body 15px, nothing below 12px. No cut-off text, no dead areas.
- Size is always a printed number plus a bar from a shared baseline. Thickness, glow and area only decorate.
- At most five category colours. Text contrast 4.5:1, meaningful marks 3:1.
- Motion plays once, under five seconds, and rests. Reduced motion shows the final frame.
- Design for 1385 by 780 first, then 1177 by 710. The page may scroll below that.
- Controls come from `ui/src/ui/controls.tsx` only.

Reasons and sources: [RESEARCH.md](RESEARCH.md). Missing parts: [NEEDS-BACKEND.md](NEEDS-BACKEND.md).
