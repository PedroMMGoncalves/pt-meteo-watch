# Warning episodes: data dictionary

Made by `scripts/episodes.py` from `data/warnings`, `data/runs` and `data/stations`. Do not edit
the tables: every archive run writes them again. Times are UTC. A blank means unknown or not applicable.
Each file holds the episodes whose first version starts in that month.

An episode is the warning of one type in one area, followed while its periods overlap or are at
most 3 h apart. A warning that moves further is withdrawn and another episode starts.

## `YYYY-MM.csv`: one row per episode

| Column | Meaning |
|---|---|
| `id` | Area, type and first start. It does not change |
| `area`, `type` | As published by IPMA |
| `level_first`, `level_max` | Highest level in the first version, and in any version |
| `start_first`, `end_first` | Period of the first version |
| `start_last`, `end_last` | Period of the last version, with the part that had already passed |
| `first_seen` | First check that saw the warning. It is not the time of issue |
| `not_seen_at` | Last successful check before that, without the warning. Blank: present in the first check of the archive |
| `lead_min_h`, `lead_max_h` | Hours from publication to start, at least and at most. Negative: after the start. Blank maximum: unknown |
| `max_seen`, `max_not_seen_at`, `max_start`, `max_lead_min_h`, `max_lead_max_h` | The same for the highest level |
| `versions` | Published versions seen |
| `raised`, `lowered`, `period_changes`, `text_changes` | Number of each change. A change of text counts only when nothing else changed |
| `hours_yellow`, `hours_orange`, `hours_red` | Hours in force as the checks knew them: a version holds until the check that saw the next. Blank while open |
| `outcome` | `open`; `ended`; `withdrawn` (gone before its end); `merged` (joined to another episode) |
| `last_seen` | Last check with the warning. With `ended`, what happened between it and the end is not known |
| `outcome_seen` | Check that saw the outcome |
| `merged_into` | Episode in which it continues |

## `versions/YYYY-MM.csv`: one row per version and period

`change` has one or more of `new`, `raised`, `lowered`, `period`, `text`, `again` (published again after
being withdrawn) and `withdrawn` (without level or period), separated by `;`. Only the part that had not
passed is given. `text` is the text of IPMA. The start of a warning already in force is ignored.

## `measured/YYYY-MM.csv`: stations of the area while the warning was in force

| Column | Meaning |
|---|---|
| `metric` | `rain_1h`, `rain_6h` (complete hours only), `wind_mean`, `temp_max`, `temp_min` (hourly means) |
| `value`, `unit`, `time`, `idEstacao`, `station` | Most extreme value; `time` is the end of the hour or of the 6 h |
| `level_reached` | IPMA criterion met by the value: rain, and mean wind in the Azores. Blank: none, or no criterion to compare |
| `stations`, `stations_with_data` | Stations in the area, and those with at least one value |
| `hours_present`, `hours_expected` | Station hours with a value, and all of them until `through` |
| `through` | Last hour used |

## `hours/YYYY-MM.csv`: hours under warning in each day, by area and type

| Column | Meaning |
|---|---|
| `date` | Day in UTC |
| `area`, `type` | As published by IPMA. A blank type has the highest level of all the warnings of the area in each moment: its hours are not the sum of the types |
| `yellow`, `orange`, `red` | Hours in force at each level, up to the last check |
| `unconfirmed` | Part of those hours that is more than 3 h after a check |

A station maximum is not the maximum of the area. The stations measure no waves, gusts, snow, lightning or
visibility. `index.json` has the first and last check and the number of episodes of each month.
