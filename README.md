# WCA Schedule Planner

Plans the schedule of a WCA competition. It is a standalone version of the
["Advanced WCA Competition Schedule Calculator"](https://docs.google.com/spreadsheets/d/1pdJK5tIV9XpCdG1Ifsu_O7O48fUKsJVuMErpVx4cv4c/)
spreadsheet.

## Use

Open `WCA Schedule Planner.html` in a browser (Firefox, Chrome, Edge, Safari) or follow ["this link"](https://skewber.github.io/wca-schedule-calculator/). It works on any
operating system, needs no installation and no internet connection. The single file is all you need
to copy or pass on.

- Fields marked red are required and still missing; the list at the top jumps to them.
- Times can be typed without a colon, as in other WCA tools: `15` is 15 seconds, `230` is 2:30,
  `1500` is 15:00. `2:30` and `15 min` work too.
- Grey numbers are automatic values. Type over them to use your own, clear the field to go back.
- Every further round of an event is added like the first one. The last one becomes the final.
- For FMC and Multi-Blind each row is one attempt.
- 4x4 and 5x5 BLD at the same time with a shared cumulative limit: add "4x4 / 5x5 BLD". There is also
  "6x6 / 7x7".
- Any other events at the same time in one room: add a second room, e.g. "Main room B", and divide
  the timers between the two.
- **+ Add room** is for events that run at the same time in another room. Each room has its own
  timers, stages and start time, and every day shows the rooms next to each other on a time axis.
  Rounds are numbered by when they start, whichever room they are in.
- "Not before" (under `▾`) keeps a room empty until a given time, e.g. until lunch is over.
- `▾` opens the fine tuning of a round (groups, stages, timers, extra minutes, ...).
- **Save** writes a `.schedule.json` file, **Open** loads it again. Chrome and Edge save back into
  the same file; Firefox and Safari save a new copy to the download folder each time.
- Unsaved work is kept in the browser as a safety net, but only a saved file is permanent.
- **Share link** creates a link that contains the whole schedule. Whoever opens it gets their own copy
  to look at or change. The schedule is only in the link itself and is not uploaded anywhere.
- **Export schedule** writes xlsx, ods, pdf, csv, html or md, or prints.

`examples/` contains the Kubkvarna 2022 example from the spreadsheet.

## Differences from the spreadsheet

The calculation gives the same results as the original, except:

- Activities such as lunch have an editable duration. In the spreadsheet "manual extra time" has no
  effect on them, although its help text says so.
- Later rounds reuse the time limit and the cutoff of the previous round unless you enter others
  (`0` for no cutoff). Everybody is expected to make a cutoff that is only carried over, so this does
  not change the duration.
- If you change the size of round 2, the suggestion for round 3 is based on it. The spreadsheet
  always starts from round 1.
- An empty cutoff in the first round means that there is none. The spreadsheet wants an explicit "none" for some events.
- A cutoff and a cumulative limit can be combined (an error in the spreadsheet). The share of
  people making the cutoff is used then.
- Long events on very few timers (e.g. 7x7 on 6 timers) get a sensible number of groups. The
  spreadsheet's formula always gives 2 there.

New here are several rooms, "not before" and FTO (official from 2 January 2027). The 4 minutes per
FTO attempt are an estimate; adjust them under "Calculation settings" when you have experience.

The tool does not check the WCA Regulations, apart from the limit of 4 rounds per event.
