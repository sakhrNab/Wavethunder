# Version D, second design

Ambition: **transform**. Same branch, `mockup-startup-d-1226`. The first D is commit `f1a2656`.
Real data only, no fixtures file. Older notes: [RESEARCH.md](RESEARCH.md), [NEEDS-BACKEND.md](NEEDS-BACKEND.md).

## What it is

One window with one list of places on the left and one thing to look at on the right. The left side has two
parts: **this project** (Overview, then every kind of thing it loads, each with its count) and **every project**
(the board and the timeline). Whatever is picked fills the rest of the window from top to bottom. The Overview is
a night sky: the start total stands top left, and one bolt falls from the top right and splits until every branch
lands on the group it stands for. A branch is as thick as the tokens behind it. Bright branches can be changed,
the grey one cannot.

| Page | Its question | Its one big thing |
|---|---|---|
| Overview | What does a session load before I type, and what can I cut? | The branching bolt, thickness is tokens |
| Each kind | What does this kind cost here, and which of it is worth it? | The answer as headline under its own branch of the bolt, a bar of weight for every item, the picked one open beside it |
| Sessions | Does the start grow? | Start size of each session, on a scale the normal ones share |
| All projects | Where do projects differ, and where is the weight? | A board of lights, brighter is heavier, dark is off |
| Limits | When is it too much, and who decides that? | Every past session as a bar, and one line to drag to where it should be compacted |
| Advice | What does this project not need, and why? | The whole start coming down at the left, thinner after every line, to what would be left |
| New | What started loading since I last looked? | The bolt coming down with a knot for every moment something came, and a branch for every new thing, as thick as what it adds |
| Timeline, one day | How was it on that day, and how do I get back there? | The river lying down with a handle, brighter where a day was heavier, and the bolt of that day falling out of it, with the newest day as a dashed outline |
| Timeline | What changed, when, and how do I turn it back? | One line from now into the past, as thick as the start was large. Every stop is a day with its plus and minus lines open |

References for the shapes: photographs of forked lightning with the arithmetic of a flow diagram (Overview), a
mail program (kinds), city lights at night (board), a river seen from above with the history of a repository beside it (timeline).

## Rules

1. **Yellow is what you control**: the main action and what you changed. The bolt is pale light. A
   switch that is simply on is pale, so a page with a hundred switches stays calm and an exception stands out.
2. **A mark means one thing.** Thickness and brightness mean tokens. Orange means no use found. Colour means the
   kind. No striped bars, no decoration that looks like data.
3. **Global or only here** is always said in words, as a heading or a column.
4. **A name opens it, a switch changes it.** Everywhere, on every page.
5. One number is said once per page.
6. One big thing per page. Headline 38px, body 15px, nothing under 13px. No cut-off names, no empty half.
7. Every control comes from `ui/src/ui/controls.tsx`. No native control, no look of its own on a page.
8. Motion plays once, under two seconds, and shows what changed. Reduced motion shows the end. One exception: the
   bolt lives (`ui/src/ui/flow.tsx`). It is light made of data: its letters are the names and tokens of what really loads
   in that branch, digits where the log has no name. Thickness is the share of the tokens, of a branch and of each lane in
   it: what weighs much has a lane of its own, the rest shares rows of small letters. Every few seconds a branch is
   struck, turns white, lights up its group and cools down until the names are back. The hairs of light at its turns show
   only then, mean nothing and stay clear of the words. All of it is one canvas, because Safari and the Mac app do not blur parts of a drawing. It rests when
   scrolled away, slows down behind other windows and stands still with reduced motion.
9. Designed for 1494 by 797, then 1385 by 780, 1177 by 710 and 1900 by 1000.

10. **Every change is told in red and green, on every page**: `−` was there, `+` is there now, the sign as well as the
    colour. The person must see at a glance what was added or taken away, and turn back exactly that, without having
    to remember what they did. One component draws it (`ui/diff.tsx`). These two colours are used for nothing else.
11. **A change never stands without its way back.** Undo while things are as the line says, Redo once it was turned
    around, or the reason why there is no switch. A step that reaches over several versions, and every Undo and Redo
    in the side, shows its lines before it is pressed.
12. **A line only carries tokens it really moves.** What goes off weighs what this project loaded last time; what comes
    on weighs what it did where it loaded; a choice that changes nothing at the start has no number. The lines of a
    review add up to the sum in the bar.
13. **Open sessions are never glossed over.** Where a change goes to a project with an open session, the review says so
    and what gets there when: hooks, subagents and most likely skills at once, plugins after `/reload-plugins`,
    texts after `/clear` or `/compact`, connectors from the next start. What is loaded stays in the conversation until
    `/clear` or `/compact`. Skills and connectors are not documented one by one; the words say so ("most likely").
14. **"No use found" needs a real chance.** It is only said, and orange is only shown, where at least 10 sessions loaded
    the thing and none used it, with that number of sessions. Below that it is "No use yet" or "Too early to say", in
    the calm colour, and no button offers to switch it off as unused. What had loaded before is "back", not "new".
15. An open row keeps its red or green. The first session known is a list, not a change. An edit that was undone and put
    back on one day is told once.
16. **One session is a place, not a page.** One picker in the side says for whom the changes count: every session or one. In one session
    the same pages show the same things, the bar below says so and how it starts, and nothing there waits for Apply.
    It is told against the project in red and green, with the command that starts it. What the project blocks and a session
    cannot bring back has no switch, and says why.
17. **A limit is set against what really happened.** Each one stands beside what past sessions did, and says in words whose
    it is where it is not Claude Code's own. The headline and the count follow the line while it is dragged; the axis never moves. A number is only offered where Claude Code takes it.
18. **News is quiet.** One bell with one number, one line at the foot of the other pages, nothing that covers work. It goes
    when the person says so, and can be brought back. The page, the bell and the icon in the Dock say the same number.
19. **Advice is a suggestion from outside.** What is sent, to whom and what it costs is shown before the button is pressed.
    The words are the tool's, the numbers are the app's own. Taking it makes choices that wait, like any other.
20. **A number is one somebody pays.** A size is what one start carries. Over all projects it is the average start, never a
    sum of all of them, and a thing says what it takes off one start and in how many projects. Bringing back a day says
    what the next start will weigh, not what that day weighed.
21. **A button says what it does.** Where a line tells how things are, it is "Switch off" or "Switch on". "Undo" and "Redo"
    stand where the line tells what was done.

| Where a change appears | Its lines | Its way back |
|---|---|---|
| Choices that wait | was, will be, for each | Forget one, a place, or all |
| Timeline, each day | came on, went off, with tokens | Undo or Redo for a line or the whole day |
| Own versions (Timeline, open item) | setting or text before and after | Undo, Redo, Use this version, Go back to here |
| Open item, tab Changes | what waits, own versions, when the logs saw it | the same |
| Text not saved yet | lines with their numbers | Discard |
| A session, and the Overview | against the session before | Undo or Redo for a line or all |
| All projects | the light turns red or green | press it again |
| New | what came or grew, with what it adds | Switch off, then Undo while it waits |
| One day | two lists: gone since, came since | Switch on or off for a line, or bring back the whole day |
| Advice | what each piece takes off | Undo for a line or for all of it |
| Set here, on each kind | in global, here | the switch |
| Undo, Redo, going back | everything it will change, before it is pressed | the opposite button |

## What must keep working

Pick a project. See the start total, what is fixed and what the log does not list. Switch one thing, a whole
group, or a thing in every project. Preview a total before switching. Switch off connectors with no use found.
Global and own state for each item, "set here" and back to default. Four ways to load a skill. Edit a text, keep
unsaved text, notice a change made elsewhere. Versions, undo, redo, undo only one, go to a version, go back to
before Wavethunder. Reset one project, all, global. Filters and search. Choices wait until Apply, can be reviewed
and forgotten. Free and Team. Scan again. Loading, empty and error screens. Keyboard and screen reader names.

## The three shapes considered

1. **Forked bolt over landing columns** (one object). Chosen: a flow diagram already is a lightning bolt, so the
   brand picture carries exact sizes and explains the total without a legend.
2. **Itemised bill** (one long list, like a till receipt). Honest and quick to read, but 250 lines long, and the
   part that cannot be changed would be the biggest line on every page.
3. **Mixing desk** (one channel strip for each kind). Good for switching, poor for reading: a fader suggests an
   amount can be set, and Claude Code only has on and off.

## What was wrong before, and must not come back

- Two competing big things on the Overview, the total said three times, and the biggest part, 37k that cannot be
  changed, missing from the picture.
- Striped bars nobody could read.
- Ten controls of equal weight in one row, and a second menu inside Setup.
- Hundreds of yellow switches, so yellow meant nothing.
- Empty space between a name and its number, and an empty Global column beside things that only exist here.
- One resumed session of 919k flattening every other session to a stub.
- Half the Timeline empty, and a large card for "before Wavethunder".
- A timeline that told one story three times (chart, list, panel) under thirteen filter buttons.
- An empty page after a filter, without saying why. One session is a story too: it shows what it loaded.
- Two pages with different numbers for the same thing, and a headline that did not match the line under it.
