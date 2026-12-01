---
name: fairy-todos
description: 读写 Fairy 首页待办（个人待办 + 按工作区归类的项目待办）。当用户说「加个待办」「把这件事记到项目里」「看看还有什么没做」「标记完成」时使用。
---

# Fairy todos

Todos live in one JSON file written by the Fairy skin host:

```
~/.dsh/storages/fairy-skin/home.json
```

Shape:

```json
{
  "personal": [
    { "id": "uuid", "text": "≤200 chars", "done": false, "due": "", "createdAt": 1795940000000 }
  ],
  "projects": {
    "dsh-fairy-skin": [ { "id": "uuid", "text": "…", "done": false, "due": "", "createdAt": 0 } ]
  },
  "feishuIds": ["uuid"],
  "prefs": {
    "showSessions": true, "showPersonal": true, "showProject": true,
    "showDone": false, "sort": "due", "defaultProject": ""
  }
}
```

## Invariants

- **A project is a workspace**: the key under `projects` is the basename of the workspace directory (the session `cwd`), e.g. `/home/ubuntu/Work/my-project` → `my-project`. The UI reads the live workspace registry; never hardcode a project name.
- Keep `id` and `createdAt`; never renumber or reuse ids. Generate ids with `crypto.randomUUID()` when adding.
- `done: true` items stay in the list, so history survives. `showDone` only controls whether the home 会话任务 board keeps conversations finished more than two days ago; the 待办 page filters finished items itself.
- `text` is plain text, one line, ≤200 characters. No markdown.
- Never touch `prefs` unless the user asked about what the home page shows.
- Write atomically: write a temp file in the same directory, then rename over `home.json`. The host reads it on every request, so a partial write would be served.

## Recipes

Add personal:

```bash
python3 - <<'PY'
import json, os, time, uuid
p = os.path.expanduser('~/.dsh/storages/fairy-skin/home.json')
data = json.load(open(p))
data.setdefault('personal', []).append({
    'id': str(uuid.uuid4()), 'text': '交季度报销', 'done': False, 'due': '', 'createdAt': int(time.time() * 1000),
})
tmp = p + '.tmp'
json.dump(data, open(tmp, 'w'), ensure_ascii=False, indent=2)
os.replace(tmp, p)
PY
```

Add to the current workspace's project: same, but `data.setdefault('projects', {}).setdefault('<basename of cwd>', []).append(...)`.

Complete an item: find by fuzzy text match inside the right list, set `done = true`.

## HTTP surface (what the UI uses)

`GET /fairy-skin/home` returns the whole board: `sessions`, `todos`, `projectsInfo`
(`percent`, `todosDone`, `todosTotal`, `parts`), `prefs`, `today`. Writes go to
the same route as `POST` with `{ op, … }`:

| op | body | note |
| --- | --- | --- |
| `add` | `scope`, `project?`, `text`, `due?` | one item |
| `batch` | `scope`, `project?`, `items: [{text, due}]` | a whole plan in one write |
| `toggle` | `scope`, `project?`, `id`, `done` | |
| `remove` | `scope`, `project?`, `id` | |
| `due` / `edit` | `scope`, `project?`, `id`, `due` / `text` | |

Prefer the file; use HTTP only when a session must drive the live board.

## Long-term plan: one node at a time

A staged plan is just the project list with `due` dates: nodes with earlier
`due` come first, the board shows `下一步 <最早未完成节点>`, and the project
percentage is the normalised pool (session leaves + nodes), not an average.

Import a plan in one shot (one write, 200 nodes max):

```bash
curl -s -b "$JAR" -H 'content-type: application/json' -H "origin: $ORIGIN" \
  -X POST "$ORIGIN/fairy-skin/home" -d '{"op":"batch","scope":"project","project":"dsh-fairy-skin","items":[
    {"text":"节点4 依赖与阻塞","due":"2026-12-02"},
    {"text":"节点5 飞书同步","due":"2026-12-05"}]}'
```

In the UI: 待办 → 「新建待办」→「批量导入」, or a group's 「＋ 添加」.
Paste lines, each optionally prefixed with `2026-12-02` or `12/2`; the year
defaults to today's year. Home personal/project entries open the same dialog.

## Feishu Bitable sync (two-way, last writer wins)

Wired through the IM bot already configured
(`~/.dsh/integrations/dsh-feishu/config.json`): the host resolves the appId and
its credential ref, mints a tenant access token and mirrors by `id`.

- Base: **Fairy 待办** (`F84sbXvsvaPjX2sx4BPcuARanAd`), table `数据表`
  (`tblI4GhDRN05zQ8X`); target stored in `~/.dsh/storages/fairy-skin/feishu.json`.
  The base is shared to the owner's account with `full_access`.
- Project-only mirror: personal todos stay in Fairy and the user calendar, not
  in Bitable. Existing `个人` rows are removed from the table on the next sync.
- Fields (cleaned 2026-11-30): `待办` (title), `项目` (project name),
  `截止日期` (epoch ms, written at +08:00 midnight), `已完成` (checkbox),
  `节点ID` (stable sync key). Views: `全部待办`, `日历`, `未完成`, `已完成`.
- Conflict rule: an item's `updatedAt` vs the record's automatic
  `last_modified_time`, with a 3 s skew window. Newer wins; a change that only
  touches one side is written to the other.
- Deletions are two-way. A local delete travels as a tombstone in
  `store.deleted` until the remote row is gone. A row deleted in Feishu is the
  newer edit: the mirror deletes the local node instead of pushing it back
  (the pushed id set lives in `store.feishuIds`).
- Trigger: `POST /fairy-skin/feishu-sync` or the 待办 page's 「同步项目表格」.
  Idempotent: a run with no edits reports `0/0/0/0`.

## Calendar (OAuth, user identity)

The 待办 page's 「授权并同步」 starts Feishu OAuth v3. The callback is
`https://deeplab.icu/ds/fairy-skin/feishu-oauth/callback`; the app config now
whitelists it and requests only:

```
calendar:calendar.event:create calendar:calendar.event:update
calendar:calendar.event:delete calendar:calendar:read offline_access
```

- `GET /fairy-skin/feishu-calendar` reports authorization and last sync.
- `POST /fairy-skin/feishu-calendar/pull` imports all confirmed primary-calendar
  events (classes included) as personal todos. Ids are stable (`cal:<event_id>`);
  imported events stay calendar-owned, so sync never reshapes or deletes them.
- `POST /fairy-skin/feishu-calendar` manually syncs only open dated **personal**
  todos with the user's primary calendar as private all-day events. Project
  nodes stay in Bitable and are removed from the personal calendar if they
  were mirrored there by an older build. It pulls Feishu date/title
  edits when the local todo has not changed since the last push, and pushes
  local changes otherwise. Completed/deleted items remove their events; an
  event deleted or cancelled in Feishu deletes the local todo and is never
  recreated.
- Access and refresh tokens live in DSH's credential record
  `fairy-skin/feishu-calendar`, never in `feishu.json` or the browser.
- `GET /fairy-skin/todos.ics` remains the no-OAuth fallback and also exports
  personal todos only.

Writing to a personal calendar is user-authorized work: only the user can
complete the consent step. The app's tenant token is not used for Calendar V4.
