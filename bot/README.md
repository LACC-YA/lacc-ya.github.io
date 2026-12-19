# YA Calendar access for Stephen

`yacal.mjs` lets a bot read and change the LA Central Young Adult Calendar (https://lacc-ya.github.io)
from a Linux server. It needs Node 18 or newer and nothing else.

## Setup on the server

```bash
mkdir -p ~/yacal && cd ~/yacal
curl -fsSLO https://lacc-ya.github.io/bot/yacal.mjs
mkdir -p ~/.config && nano ~/.config/yacal.json     # {"email": "stephen@lacc-ya.bot", "password": "..."}
chmod 600 ~/.config/yacal.json
node yacal.mjs list                                  # should print the next 60 days
```

To update later, run the `curl` line again.

## Commands

| Command | What it does |
|---|---|
| `node yacal.mjs list --from 2027-01-01 --to 2027-01-31` | Events in a date range (default: today + 60 days), as JSON with ids |
| `node yacal.mjs get <id>` | One event |
| `node yacal.mjs add '<json>'` | Add an event |
| `node yacal.mjs edit <id> '<json>'` | Change only the fields given |
| `node yacal.mjs delete <id>` | Delete (a repeating event: the whole series) |
| `node yacal.mjs delete <id> --date 2027-01-16` | Skip one day of a repeating event |

Add `--dry` to `add`, `edit` or `delete` to see what would be written without writing it.

## Event fields

- `title` (required), `date` YYYY-MM-DD (required), `endDate` for multi-day events
- `start`, `end`: 24-hour `HH:MM`. Leave out `start` for an all-day event
- `category`: `Bible Seminar`, `Church`, `Young Adults`, `Details`, `STAFF`
- `groups`: `YA` = All YA (everyone, the default), `YAG` = the YA group, `CM` = College Ministry, `Church` = church-wide, `Faith`, `Love`. Use `["YA"]` alone for everyone, or any mix of the others, e.g. `["YAG","CM"]`
- `kind`: `event` (default) or `duty` (someone's assignment, e.g. cleaning; category `Details`)
- `who`, `location`, `notes`: text
- `repeat`: `{"rule": "w1", "until": "2027-06-30"}`, or `"until": null` for never-ending.
  Rules: `d1` daily, `w1`–`w4` every 1–4 weeks, `m1` monthly (same date), `mw` monthly (same weekday, e.g. 2nd Saturday), `y1` yearly

Example: `node yacal.mjs add '{"title":"YA Fellowship","date":"2027-01-09","start":"18:00","end":"20:00","category":"Young Adults","groups":["YA"],"location":"LA Central Church"}'`

## Good to know

- Events with ids starting `c_` come from the church calendar (synced daily). Editing or deleting one
  saves a YA copy that replaces it; the church original is never touched.
- Every change appears in the site's **Change history** under "stephen", where Noah can see it and bring back anything removed.
- Check `list` before adding so you don't double-book something that's already there.
