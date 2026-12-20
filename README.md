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
- **Share → Send a copy** creates a link that contains the whole schedule. Whoever opens it gets their own
  copy to look at or change. The schedule is only in the link itself and is not uploaded anywhere.
- **Share → Edit together live** lets several people change the same schedule at the same time. Only
  the person who starts it needs a [setup](#host-live-editing); everyone else just opens the link. They
  can look at the schedule right away and edit it after entering a name (no account needed).
- **History** (while editing live) lists who changed what and when. **Restore** brings back the schedule as
  it was after any of these changes. Restoring is a change like any other, so it can be undone too.
- **Export schedule** writes xlsx, ods, pdf, csv, html or md, or prints.

`examples/` contains the Kubkvarna 2022 example from the spreadsheet.

## Host live editing

Live schedules are stored in a Firebase Realtime Database. The planner does not come with one: you
create your own, so nobody else can use up your space and you do not use anybody else's. The free plan
(Spark) is enough and needs no credit card. You only have to do this once.

**1. Create the database**

1. Open the [Firebase console](https://console.firebase.google.com), sign in with a Google account and
   create a project. Google Analytics is not needed.
2. In the menu, open **Databases & Storage → Realtime Database** (not Firestore) and click
   **Create database**.
3. Choose a location close to you, e.g. Belgium (`europe-west1`). It cannot be changed later.
4. Choose **Locked mode** and finish.
5. Copy the address shown above the (still empty) data. It looks like
   `https://my-project-default-rtdb.europe-west1.firebasedatabase.app`.

**2. Connect the planner**

1. In the planner, click **Share… → Set up live editing…** and paste the address. A whole
   `firebaseConfig` works too, if it contains a `databaseURL`. If it does not, it was copied before the
   database existed.
2. Click **Copy rules**.
3. In the Firebase console, open the **Rules** tab of the Realtime Database, replace everything there
   with the copied rules and click **Publish**.
4. Back in the planner, click **Test the connection**. New rules can take a few minutes to work.

**3. Edit together**

1. Open the schedule and click **Share… → Start live editing**.
2. Send the link to the others. They need no account and no setup, only a name before they can edit.
3. When you are done, click **Share… → End for everyone…**. This removes the schedule from the database;
   everyone who has it open keeps a copy.

**Good to know**

- Everyone with the link can change the schedule, and can pass the link on.
- The names are not checked: anybody can enter any name. They are there to keep an overview, not as a
  protection.
- The history keeps the last 1000 changes of each live schedule and is deleted with it when you end live
  editing. Save a file now and then as a backup that does not depend on the database.
- If the planner says that the database refused a change, its access rules may be from an older version of
  the planner. Copy them again under **Share… → Setup…** and publish them in Firebase.
- The rules contain a random **organiser code**. Only who has it can start or end live schedules in your
  database. Never publish the rules or the setup text.
- Other organisers can set up their own database, or use yours: send them the text from
  **Copy setup text**, and they paste it in the same window. You need it yourself for a second computer
  or browser, because the setup is only stored in the browser.
- If the setup text gets into the wrong hands, click **New organiser code…** and publish the new rules.
  Links to live schedules keep working.
- The schedules and the names in the history are stored in readable form, so the owner of the database can
  see them.
- The [free plan](https://firebase.google.com/pricing) allows 100 people at the same time, 1 GB of
  storage and 10 GB of downloads per month. Above that, Firebase stops the database until the next month;
  it costs nothing as long as you do not add a billing account.

## Differences from the spreadsheet

The calculation gives the same results as the original, except:

- Activities such as lunch have an editable duration. In the spreadsheet "manual extra time" has no
  effect on them, although its help text says so.
- Each round can say who advances, as a share (`75%`) or as a number (`16` for the top 16). The next round
  takes its number of competitors from it. Empty fields use the share under "Calculation settings" (75%),
  as the spreadsheet does for all rounds. More than 75% gets a warning, as the WCA Regulations forbid it.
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

The tool does not check the WCA Regulations, apart from the limit of 4 rounds per event and of 75% advancing.
