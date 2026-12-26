# The usage guard

Branch `mockup-usage-guard-1226`, from `main`. The design rules are those of [../startup/SPEC.md](../startup/SPEC.md).

## What it is

Two pages.

| Page | Its question | Its one big thing |
|---|---|---|
| Guard | What is stopped, when, and what would be stopped right now? | The week as a bolt that climbs through its gates: 60 a note, 70 slow down, 85 nearly stop, 90 pause. A gate can be dragged, and the open sessions below say at once what that means for each of them |
| Spending | Which session wastes the most, and why? | Every session as a bar, the wasted part in orange, with the reason and what to do about it in words |

## Decisions

1. **The guard is a hook.** Claude Code calls it before every tool call, so it works with the app closed. There is no
   background job, and nothing that has to be started with the computer. The program it calls is a copy in Wavethunder's own folder, so moving the
   app does not break it. If anything goes wrong inside it, the call goes through, and it never takes longer than five seconds to decide.
2. **A `claude -p` run is held, not stopped.** At the pause its next tool call simply waits inside the hook until the week
   is below the line again, and then goes on. No signal is sent to any process, so no terminal can break and it is the same on
   Windows and Linux. In a session with a person in front of it the call is refused with the reason, and the session stays open.
3. **The weekly number needs no request by Wavethunder.** Claude Code gives it to the status line after each answer, and keeps a
   copy itself. If the person switches it on, Wavethunder also has Claude Code look it up (`claude -p "/usage"`, no model, no
   tokens). Claude Code then asks Anthropic with its own sign-in. Wavethunder never reads that sign-in.
4. **An old number still counts.** Until the reset the week only fills up, so a number read an hour ago is a lower bound. Its age is always
   shown. It ends with the reset, or when another account signs in.
5. **Its numbers stand in Claude Code's settings** (`env`, names that begin with `WAVETHUNDER_`), like every other limit. So a project or one
   session can have its own, they wait for Apply, and versions, Undo and the Timeline know them. Not set means the usual number.
6. **Helpers at once and their model are the limits that exist already.** The guard page shows the same two controls. The guard itself
   only adds what Claude Code cannot do: how many in an hour, and less of it when the week runs low.
7. **One guard at a time.** Another hook that refuses calls because of tokens is found by what its script does, not by its name.
   Putting this guard in place takes the other one out in the same version: its hook, its status line and its background jobs. Undo brings all of it back.
   A job that is not loaded at the moment counts too, because it would come back at the next sign-in.
8. **What only a person can do** is kept in Wavethunder's own folder: off, who goes first, a few more calls for one session. It works at once,
   without Apply. The guard refuses every tool call that touches that file or its own numbers. That stops slips, not a session that sets out to get around it.

9. **A short wait is also a plain one.** A command that begins with a sleep of 10 seconds or more counts, not only a loop. Starting a program and
   giving it two seconds does not.

## Not in it

- Stopping a run in the middle of an answer. The guard acts at the next tool call, so a run that only writes text finishes that text.
- Codex. The week, the sessions and the hook are Claude Code's.

## Before it is put in place

The page says what would be stopped at this moment, session by session, with the lines as they are drawn on the screen.
