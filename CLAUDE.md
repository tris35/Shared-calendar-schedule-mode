# The Legend Wedding · Shared Calendar

## 画面文字规则（每次改画面都要遵守）

1. **标题不配副标题复述它。** 标题下面不要再加一句把标题换个说法讲一遍的小字。
2. **模块下面不加说明文字。** 卡片 / 区块只放内容本身，不在下面写一段说明。
3. **免责声明和更新时间只在页脚出现一次。** 不要在每个模块、每张卡片重复。
4. **按钮文字写清楚动作**（例如「下载照片」「交给别人」）。不要再写「点击按钮即可……」「按一下就会……」这种句子。
5. **空状态只写一句话，再给一个操作按钮**（例如「还没有活动」+「新增活动」）。不写长段解释。
6. **必要的解释放进 ⓘ 提示气泡，默认不显示**，点 ⓘ 才打开。

## UI copy rules (apply to every screen change)

1. No subtitle under a title that just restates it.
2. No explanation text under each section or card.
3. Disclaimers and "last updated" appear once, in the page footer only.
4. Button labels name the action. No "Tap the button to…" sentences.
5. Empty states: one sentence plus one action button.
6. Any needed explanation goes into an ⓘ tooltip, hidden by default.

## Google 日历同步规则（改同步程式都要遵守）

1. **已经连到 Google 的活动，只改那一个活动。** 在 App 里修改或补资料，就直接更新 Google 上同一个活动；不另外建立新的活动或副本。原本的 Google 活动找不到时，也不自己再建立一个。
2. **Google 活动里只放照片连结和留言。** 不放「在共享日历中打开」之类连到 App 的连结（说明文字和 source 都不放）。
3. **只同步主日历（tlwsalesmsg）。** 取消勾选或在 Google 不见了的日历：绝对不删 App 的活动，只拿掉那个日历的对应（event_google、google_twins）；那个日历里的 Google 活动也完全不动。没有对应的活动写进主日历（建立新的 Google 活动）。
4. **从 Google 删除失败要自动再试**（google_pending_deletes），读取 Google 时略过它们，删掉的活动不会被读回 App。

## Google Calendar sync rules (apply to every sync change)

1. An event already linked to a Google event is only ever updated in place. Never create a second event or copy for it, and never re-create an original that went missing.
2. Google events get only photo links and comments. No "open in app" link (neither in the description nor as source).
3. Sync only the main calendar (tlwsalesmsg). A calendar that is unticked or gone from Google never deletes App events: only its links (event_google, google_twins) are removed, and its Google events are left untouched. Events without a link are written to the main calendar as new Google events.
4. A failed delete on Google is retried automatically (google_pending_deletes), and pulls skip those events so a deleted event never comes back into the App.
