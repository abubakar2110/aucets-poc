# data/ layout (reconciled with dashboard-data-format.md v1 by Talha's list; the file itself is not on the Jetson)

`events.json` is a JSON list sorted by `video_t_ms`. Every message: `v`, `type`, `id`, `ts` (nominal: processing time
plus video time), `site`, `source` (`dataset` or `replay`, as in `index.json`), `environment`, `video_t_ms`.

| type | Fields |
|---|---|
| `config` | `cameras[]`: `camera_id` (= video id), `name`, `environment`, `view`, `id_quality`, `target_fps`. `flag_types[]`: `code`, `label`, `experimental`. `zones[]`: `zone_id`, `name`, `kind`, `camera_id`, `quality`, `poly` (fractions) |
| `occupancy` (every 5 s) | `camera_id`, `people_count`, `zones[]`: `zone_id`, `state`, `detail`, `count`, `identified` (0), `quality` |
| `presence` (on change) | `camera_id`, `zone_id`, `state` (`at_desk`, `away`), `person_id` (null), `track_id` (null), `quality` |
| `flag` | Two per flag, same `flag_id`: `state` `ongoing` at the start (`ended`, `duration_s` null) and `ended` at the end. Both carry `started_video_t_ms`, `ended_video_t_ms`, `quality`. `looking_at_phone` has `confidence` null |

`tracks.json`: list of `{t_ms, objects}`. Object: `track_id`, `bbox` `[x, y, width, height]` (fractions), `label`, `kind`,
`state`, `detail`, `keypoints`. A `track_id` keeps one `label` for the whole clip and no two share one. Empty
`keypoints` = a desk where the pose model sees nobody (negative `track_id` if the desk never had a pose track).

`detail` is `not_clear` when a desk is occupied but the pose model sees nobody there. `quality` `low`: show as uncertain.

`index.json`: per clip, `source` (`dataset` = found stock clip, `replay` = filmed by us) and, on stock clips,
`usage: "development only"`.
