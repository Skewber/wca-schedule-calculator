# WCA Schedule Planner

Plans the schedule of a WCA competition. It is a standalone version of the
["Advanced WCA Competition Schedule Calculator"](https://docs.google.com/spreadsheets/d/1pdJK5tIV9XpCdG1Ifsu_O7O48fUKsJVuMErpVx4cv4c/)
spreadsheet.

## Use

Open `WCA Schedule Planner.html` in a browser (Firefox, Chrome, Edge, Safari). It works on any
operating system, needs no installation and no internet connection. The single file is all you need
to copy or pass on.

- Fields marked red are required and still missing; the list at the top jumps to them.
- Grey numbers are automatic values. Type over them to use your own, clear the field to go back.
- Every further round of an event is added like the first one. The last one becomes the final.
- For FMC and Multi-Blind each row is one attempt.
- **+ Add room** is for events that run at the same time in another room. Each room has its own
  timers, stages and start time, and every day shows the rooms next to each other on a time axis.
  Rounds are numbered by when they start, whichever room they are in.
- "Not before" (under `▾`) keeps a room empty until a given time, e.g. until lunch is over.
- `▾` opens the fine tuning of a round (groups, stages, timers, extra minutes, ...).
- **Save** writes a `.schedule.json` file, **Open** loads it again. Chrome and Edge save back into
  the same file; Firefox and Safari save a new copy to the download folder each time.
- Unsaved work is kept in the browser as a safety net, but only a saved file is permanent.
- **Export schedule** writes xlsx, ods, pdf, csv, html or md, or prints.

`examples/` contains the Kubkvarna 2022 example from the spreadsheet.

## Differences from the spreadsheet

The calculation gives the same results as the original, except:

- Activities such as lunch have an editable duration. In the spreadsheet "manual extra time" has no
  effect on them, although its help text says so.
- Later rounds reuse the time limit of the previous round unless you enter another one.
- If you change the size of round 2, the suggestion for round 3 is based on it. The spreadsheet
  always starts from round 1.
- A cutoff and a cumulative limit can be combined (an error in the spreadsheet). The share of
  people making the cutoff is used then.
- Long events on very few timers (e.g. 7x7 on 6 timers) get a sensible number of groups. The
  spreadsheet's formula always gives 2 there.

New here are several rooms, "not before" and FTO (official from 2 January 2027). The 4 minutes per
FTO attempt are an estimate; adjust them under "Calculation settings" when you have experience.

The tool does not check the WCA Regulations, apart from the limit of 4 rounds per event.

## Host on GitHub Pages

Push the repository to GitHub, then choose Settings → Pages → "Deploy from a branch", branch `main`,
folder `/ (root)`. Competitions are never uploaded: they stay in files on your own device.

## Change and rebuild

Edit the files in `src/`, then run (Node.js, no packages needed):

    node --test      # checks the calculation and the exports
    node build.js    # writes "WCA Schedule Planner.html" and index.html (the same file twice)

- `src/engine.js`: events, standard values and all calculations
- `src/exporters.js`: file formats
- `src/icons.js`: event icons from [cubing/icons](https://github.com/cubing/icons) (MIT licence)
- `src/app.js`, `src/index.html`, `src/style.css`: user interface
