# Startup-view research (read 2026-12-24)

"5 seconds" lines are design judgement from the pages read, not user tests. No app was installed or run.

## 1. Competitor teardown

| Product (URL read) | First screen | Understood in 5 s | Missing (not found on the page) |
|---|---|---|---|
| Loadout for Mac, https://loadoutmac.com | Page: "Decide what your agents load. Project by project." Panel: sidebar of Global/clients/projects, switches, Undo footer. Token counts for skills and CLAUDE.md sections | "I can switch things per project" | One total cost picture; whether items are ever used |
| migsilva89/loadout, https://github.com/migsilva89/loadout and its raw README | README opens with a demo video (not watched): inventory, switches, usage counts, editor | "A manager for skills and MCP across assistants" | Token cost (README never says "token"). It does show use counts, last use, and marks unprovable history instead of zero |
| claude-loadout, https://github.com/marcellobarile/claude-loadout | Terminal gate: "scoped out 4 of 11 tools + 9 connectors", keep/edit/cancel | "It trimmed my session before launch" | Visual overview; usage history; hook-injected text in estimates; per-connector control |
| Claude Code `/context`, `/usage`, `/skills`: https://code.claude.com/docs/en/commands.md, https://code.claude.com/docs/en/costs | Coloured grid by category with suggestions; `/context all` lists items | "Something fills part of my window" | Projects side by side. Usage share lives in `/usage`, switches in `/skills` and `/mcp` |
| DaisyDisk, https://daisydiskapp.com and https://daisydiskapp.com/guide/4/en/DeletingFiles/ | Disk capacity and free space; ring map (per quoted reviews; map not seen) | "Big arc, big thing" | Not a config tool. Borrow: collect first, then a 5-second cancellable delete |

So "switches per project" and "token counts" already exist elsewhere. The opening is cost, use and scope in one view.

## 2. Evidence

| Finding | Source | Strength |
|---|---|---|
| Position on a common scale beats length; area judgements are less accurate still (crowd replication of Cleveland and McGill) | https://homes.cs.washington.edu/~jheer/files/2010-MTurk-CHI.pdf | strong |
| Squares (aspect 1) gave the worst rectangle-area comparisons | same | moderate |
| Treemaps performed worse than pie and circular-slice charts on multi-slice part-to-whole; stacked bars were also tested | https://diglib.eg.org/bitstream/handle/10.2312/evs20191162/007-011.pdf | moderate (one study) |
| Colour target search was rapid and accurate with 3 and 5 colours; some colours got much harder at 7 and 9 | https://www.cs.ubc.ca/sites/default/files/tr/1996/TR-96-10_0.pdf | moderate (small lab study) |
| Colour must not be the only carrier of information (WCAG 1.4.1, A) | https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html | strong (standard) |
| Text 4.5:1, large text 3:1 (1.4.3, AA) | https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html | strong (standard) |
| Graphics needed for understanding: 3:1 against adjacent colours (1.4.11, AA) | https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html | strong (standard) |
| Auto-starting motion over 5 s beside other content needs pause/stop/hide unless essential (2.2.2, A) | https://www.w3.org/TR/WCAG22/ | strong (standard) |
| Interaction-triggered motion can be disabled unless essential (2.3.3, AAA) | https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html | strong (standard) |
| Previewing an action's effect and highlighting changes: higher reported transparency, preference, more selective use (news recommender, not settings) | https://par.nsf.gov/servlets/purl/10170898 | moderate, indirect |
| Toggles take effect immediately; label says what "on" does; show a visible result | https://www.nngroup.com/articles/toggle-switch-guidelines/ | moderate (expert guidance) |
| Provide undo; overused confirmations get ignored; a needed confirmation states the consequence | https://www.nngroup.com/articles/confirmation-dialog/ | moderate (expert guidance) |

## So we will

1. **Encode cost as length from a shared baseline, with the token number printed.** Position/length beat area. (All; A: bolt thickness only decorates, a straight aligned scale carries the value.)
2. **Never ask users to compare areas, glows or wave fill.** Area is weaker. (B: compare crest height on one axis, not area under the wave. C: cells show number plus bar, not sized tiles.)
3. **Show the total as one stacked bar split Global / This project / Fixed**, with items as sorted bars below. Part-to-whole study: treemap did worse. (All)
4. **At most 5 category colours; scope and state also get a label, shape or position.** Healey; WCAG 1.4.1. (All; C: on/off is breaker position plus word, "Fixed" has a lock.)
5. **Meet 4.5:1 text and 3:1 meaningful marks, including on every sky layer and dimmed off states that carry information.** WCAG 1.4.3, 1.4.11. (All, especially A)
6. **Motion plays once, under 5 s, then rests; reduced-motion shows the final frame; no information lives only in motion.** WCAG 2.2.2, 2.3.3. (A, B mostly)
7. **On hover or focus of a switch, ghost the new total and state tokens saved, last use and what stops working.** Preview study (indirect). (All)
8. **Apply switches immediately, visibly change the total, and keep a persistent Undo; say when a restart is needed.** NN/g toggle and undo guidance. (All)
9. **Confirm only hard-to-reverse or many-project actions, naming the count affected.** NN/g confirmation guidance. (C chiefly)
10. **Lead with one sentence: total at startup, share never used; print "unknown" where use cannot be proven, never 0.** Gap in the teardown, and migsilva's honest counts; a product decision, not research. (All)
