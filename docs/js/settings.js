// settings.js — 设置 · Settings
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= ⚙️ 设置 =================
// sec：打开哪一块（profile / general / google / storage / backup），其他块不显示
async function openSettings(sec = "profile") {
  try { history.replaceState(null, "", "#" + state.page); } catch {}
  const me = state.me;
  const tzs = [...new Set([tz(), "Asia/Kuala_Lumpur", "Asia/Singapore", "Asia/Hong_Kong", "Asia/Taipei", "Asia/Shanghai", "Asia/Jakarta", "Asia/Bangkok", "Asia/Tokyo", "Australia/Sydney", "Europe/London", "America/Los_Angeles", "America/New_York"])];
  const p = { emoji: me.emoji, color: me.color };
  const cal = state.cals.find((c) => String(c.id) === SESSION.cal);
  const html = `<div class="dlg">
    <div class="dlg-head"><h2>${t("nav_" + sec)}</h2><button class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body">
      <div class="sec" id="s-prof" data-sec="profile">
        <div class="row" style="align-items:center"><span id="s-av">${avEdit(p.emoji, p.color, me.avatar, false)}</span>
          <div class="field" style="flex:1"><label for="s-name">${t("name")}</label><input class="input" id="s-name" maxlength="40" value="${esc(me.name)}"></div></div>
        <div class="av-panel" id="s-look" hidden>
          <span class="lbl">${t("profile_pic")}</span><div class="row" id="s-photo">${photoBtns(me.avatar)}</div>
          <div class="field"><span class="lbl">Emoji</span><div class="emojis">${EMOJIS.map((e) => `<button type="button" class="emo" data-emo="${e}" aria-pressed="${e === p.emoji}">${e}</button>`).join("")}</div></div>
          <span class="lbl">${t("bg_colour")}</span>
          <div class="swatches" style="grid-template-columns:repeat(12,minmax(0,1fr))">${PROFILE_COLORS.map((c) => `<button type="button" class="sw" style="--c:${c}" data-col="${c}" aria-pressed="${c === p.color}" aria-label="${c}"></button>`).join("")}</div>
        </div>
        <div class="field"><span class="lbl">${t("birthday")}${tip(t("ob_bd_note"))}</span><div class="bd-row">${bdSelects(me.birth_month || "", me.birth_day || "", "s")}</div></div>
        <div class="row"><button class="btn" id="s-save">${t("save")}</button></div>
      </div>
      <div class="sec" data-sec="general"><div class="row">
        <div class="field"><label for="s-lang">${t("language")}</label><select class="input" id="s-lang">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}" ${k === lang ? "selected" : ""}>${v}</option>`).join("")}</select></div>
        <div class="field"><span class="lbl">${t("appearance")}</span><div class="seg" role="group" id="s-theme">${["dark", "light"].map((k) => `<button type="button" data-theme-pick="${k}" aria-pressed="${(store.get("theme") === "dark" ? "dark" : "light") === k}">${t("theme_" + k)}</button>`).join("")}</div></div>
        ${isTop() ? `<div class="field"><label for="s-tz">${t("timezone")}</label><select class="input" id="s-tz">${tzs.map((z) => `<option ${z === tz() ? "selected" : ""}>${esc(z)}</option>`).join("")}</select></div>` : ""}</div>
        ${state.cals.length > 1 ? `<div class="field"><label for="s-cal">${t("calendar")}</label><select class="input" id="s-cal">${state.cals.map((c) => `<option value="${c.id}" ${c.id === cal?.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>` : ""}
      </div>
      <div class="sec" data-sec="general" id="s-push"><label class="item check push-row"><input type="checkbox" id="s-push-on" role="switch"><span class="grow">${t("push_label")}</span></label></div>
      <div class="sec" data-sec="general" id="s-native" hidden><div class="item push-row"><span class="grow">${t("nat_label")}<br><small class="muted" id="s-nat-st"></small></span></div><div class="push-tools"><button type="button" class="btn ghost sm" id="s-nat-setup">${t("nat_setup")}</button><button type="button" class="btn ghost sm" id="s-nat-test">${t("nat_test")}</button></div></div>
      <div class="sec" data-sec="general" id="s-shake"><label class="item check push-row"><input type="checkbox" id="s-shake-on" role="switch"><span class="grow">${t("fb_shake")}</span></label></div>
      <div class="sec" id="s-google" data-sec="google"><h3>${t("nav_google")}${state.cals.length > 1 && cal ? ` · <span class="cal-dot" style="--c:${esc(calColor(cal))}"></span>${esc(cal.name)}` : ""}${tip(t("g_per_cal"))}</h3><div id="g-box"></div></div>
      ${isAdmin() ? `
      <div class="sec" data-sec="storage"><h3>${t("nav_storage")}</h3><div id="st-box">${sk("", "height:46px")}</div></div>
      <div class="sec" data-sec="backup"><h3>${t("nav_backup")} ${tip(t("no_backup"))}</h3><div class="sub" id="bk-info"></div>
        <div class="lbl" style="margin-top:6px">${t("now_data")}</div>
        <div class="row"><button class="btn sm" data-dl="csv">${t("dl_csv")}</button><button class="btn ghost sm" data-dl="json">${t("dl_json")}</button></div>
        <div id="bk-saved"></div><div class="sub" id="bk-photos"></div></div>
`
      : `<div class="sec" data-sec="profile"><div id="apply-box"></div></div>`}
      <div class="sec" data-sec="profile"><div class="row"><button class="btn ghost" id="s-logout">${t("logout")}</button></div></div>
    </div></div>`;
  showDlg("#sheet", html, (d) => {
    // General = 语言 / 外观 / 时区 + Google Sync + Photo Space + Backup
    const PART = { general: ["general", "google", "storage", "backup"] };
    $$("[data-sec]", d).forEach((x) => (x.hidden = !(PART[sec] || [sec]).includes(x.dataset.sec)));
    // 手机通知开关
    if (isNative()) {
      // Android App：提醒由手机自己响，不用网页通知
      $("#s-push", d).hidden = true; $("#s-native", d).hidden = false;
      // 通知、后台、闹钟都允许了 → 不显示「设定提醒」
      const st = () => nativeStatus().then((s) => { $("#s-nat-st", d).textContent = s.text; $("#s-nat-setup", d).hidden = s.ok; });
      st();
      $("#s-nat-setup", d).onclick = async () => { await nativeSetup(true); await nativeSync(); setTimeout(st, 1500); };
      $("#s-nat-test", d).onclick = () => nativeTest();
    }
    const pushBox = isNative() ? null : $("#s-push-on", d);
    if (pushBox) {
      if (!pushSupported()) $("#s-push", d).hidden = true;
      else pushIsOn().then((on) => (pushBox.checked = on));
      pushBox.onchange = async () => {
        pushBox.disabled = true;
        try { if (pushBox.checked) { await enablePush(); toast(t("push_done")); } else { await disablePush(); toast(t("saved")); } chime("ok"); }
        catch (e) { pushBox.checked = false; fail(e); }
        pushBox.disabled = false;
      };
    }
    // 摇一摇回馈开关（只有手机有）
    const shakeBox = $("#s-shake-on", d);
    if (shakeBox) {
      if (!shakeSupported()) $("#s-shake", d).hidden = true;
      shakeBox.checked = shakeOn();
      shakeBox.onchange = async () => {
        try { await setShake(shakeBox.checked); toast(t("saved")); } catch (e) { shakeBox.checked = false; fail(e); }
      };
    }
    d.addEventListener("click", (e) => {
      const x = e.target.closest("[data-emo],[data-col]"); if (!x || !d.querySelector("#s-prof").contains(x)) return;
      if (x.dataset.emo) p.emoji = x.dataset.emo; else p.color = x.dataset.col;
      $$("[data-emo]", d).forEach((b) => b.setAttribute("aria-pressed", b.dataset.emo === p.emoji));
      $$("[data-col]", d).forEach((b) => b.setAttribute("aria-pressed", b.dataset.col === p.color));
      $("#s-av", d).innerHTML = avEdit(p.emoji, p.color, state.me.avatar, false);
      // emoji 和颜色：一按就保存
      api("/api/auth/me", { method: "PATCH", body: { emoji: p.emoji, color: p.color } }).then((u) => {
        state.me = { ...state.me, ...u }; chime("ok"); toast(t("saved"));
        $(".me-chip").innerHTML = `${avatar(state.me.emoji, state.me.color, "sm", state.me.avatar)}<span>${esc(state.me.name)}</span>`;
        if (["member", "label", "access", "activity"].includes(state.page)) renderPage();
      }).catch(fail);
    });
    // 头像照片：上传 / 换 / 移除（马上保存）
    const saveAv = async (go) => {
      try {
        state.me = { ...state.me, ...(await go()) };
        chime("ok"); toast(t("saved"));
        $("#s-av", d).innerHTML = avEdit(p.emoji, p.color, state.me.avatar, false);
        $("#s-photo", d).innerHTML = photoBtns(state.me.avatar);
        $(".me-chip").innerHTML = `${avatar(state.me.emoji, state.me.color, "sm", state.me.avatar)}<span>${esc(state.me.name)}</span>`;
        if (state.page === "people") renderPage();
      } catch (er) { fail(er); }
    };
    // 点头像上的 ✏️ → 打开 / 收起：头像照片、Emoji、背景颜色
    $("#s-av", d).addEventListener("click", (e) => {
      if (!e.target.closest("[data-avedit]")) return;
      const box = $("#s-look", d); box.hidden = !box.hidden; chime("ok");
      if (!box.hidden) box.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    $("#s-photo", d).addEventListener("click", async (e) => {
      const b = e.target.closest("[data-sphoto]"); if (!b) return;
      if (b.dataset.sphoto === "up") { const data = await pickAvatarPhoto(); if (data) saveAv(() => api("/api/auth/me/avatar", { method: "PUT", body: { data } })); }
      else if (await confirmBox({ title: t("cf_rm_photo"), text: t("cf_rm_photo_t"), ok: t("remove_photo") })) saveAv(() => api("/api/auth/me/avatar", { method: "DELETE" }));
    });
    $("#s-bm", d).onchange = () => { const v = $("#s-bd", d).value; $("#s-bm", d).parentElement.innerHTML = bdSelects($("#s-bm", d).value, v, "s"); rewireBd(d); };
    const rewireBd = (dd) => { $("#s-bm", dd).onchange = () => { const v = $("#s-bd", dd).value; $("#s-bm", dd).parentElement.innerHTML = bdSelects($("#s-bm", dd).value, v, "s"); rewireBd(dd); }; };
    $("#s-save", d).onclick = async () => {
      const bm = $("#s-bm", d).value, bd = $("#s-bd", d).value;
      if (!!bm !== !!bd) return toast(t("ob_bd"), true);
      try {
        state.me = { ...state.me, ...(await api("/api/auth/me", { method: "PATCH", body: { name: $("#s-name", d).value, emoji: p.emoji, color: p.color, birth_month: bm ? Number(bm) : null, birth_day: bd ? Number(bd) : null } })) };
        toast(t("saved")); chime("ok"); $(".me-chip").innerHTML = `${avatar(state.me.emoji, state.me.color, "sm", state.me.avatar)}<span>${esc(state.me.name)}</span>`;
        refreshCalendar();
      } catch (e) { fail(e); }
    };
    $("#s-theme", d)?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-theme-pick]"); if (!b) return;
      store.set("theme", b.dataset.themePick); window.applyTheme?.();
      d.querySelectorAll("[data-theme-pick]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      // 已经打开的 Dashboard 也跟着换
      document.querySelectorAll("iframe").forEach((f) => { try { f.contentWindow.applyTheme?.(); } catch {} });
      chime("ok");
    });
    $("#s-lang", d).onchange = async (e) => {
      lang = e.target.value; store.set("lang", lang);
      try { await api("/api/auth/me", { method: "PATCH", body: { lang } }); } catch {}
      d.close(); renderApp(); stopFeedback(); startFeedback(); openSettings("general");
    };
    if ($("#s-tz", d)) $("#s-tz", d).onchange = async (e) => {
      try { const r = await api("/api/settings/timezone", { method: "PUT", body: { timezone: e.target.value } }); state.config.timezone = r.timezone; toast(t("saved")); refreshCalendar(); } catch (er) { fail(er); }
    };
    $("#s-cal", d)?.addEventListener("change", async (e) => { d.close(); await useCalendar(e.target.value); });
    $("#s-logout", d).onclick = async (e) => { const b = e.currentTarget; if (!(await confirmBox({ title: t("cf_logout"), text: t("cf_logout_t"), ok: t("logout"), danger: false }))) return; setBusy([b], true); try { await logoutFlow(); } finally { setBusy([b], false); } };
    drawGoogle(d);
    if (isAdmin()) wireAdmin(d); else drawApply(d);
  });
}
async function drawApply(d) {
  const box = $("#apply-box", d);
  if (!box.children.length) box.innerHTML = sk("", "width:180px;height:42px");
  try {
    const r = await api("/api/admin-request");
    const pendingReq = r.request?.status === "pending";
    box.innerHTML = pendingReq ? `<span class="tag">${t("applied")}</span>` : `<button class="btn ghost" id="apply">${t("apply_admin")}</button>`;
    $("#apply", box)?.addEventListener("click", async () => {
      try { await api("/api/admin-request", { method: "POST" }); chime("ok"); drawApply(d); } catch (e) { fail(e); }
    });
  } catch (e) { box.textContent = e.message; }
}
function wireAdmin(d) {
  drawStorage(d);
  api("/api/admin/backup/info").then((r) => {
    // 每周存下来的备份：每一份都可以下载（Excel / 完整）
    const pb = r.photoBackup, pbox = $("#bk-photos", d);
    if (pb && pbox) pbox.innerHTML = `${t("photo_backup", { n: pb.backed, total: pb.photos })}${pb.last ? ` · ${new Date(pb.last).toLocaleString(loc(), { timeZone: tz(), day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}${tip(t("photo_backup_tip"))}`;
    const box = $("#bk-saved", d);
    if (box && r.saved?.length) box.innerHTML = `<div class="lbl" style="margin-top:12px">${t("saved_backups")}</div><div class="list">${r.saved.map((x) => `<div class="row" style="justify-content:space-between;gap:8px"><span>${esc(x.stamp)}${x.events != null ? ` · ${x.events}` : ""}</span><span class="row" style="gap:6px"><button class="btn sm" data-dl="csv" data-bk="${x.id}">Excel</button><button class="btn ghost sm" data-dl="json" data-bk="${x.id}">JSON</button></span></div>`).join("")}</div>`;
    box?.querySelectorAll("[data-dl]").forEach(wireDl);
    if (r.lastBackup) $("#bk-info", d).textContent = t("last_backup", { d: new Date(r.lastBackup).toLocaleString(loc(), { timeZone: tz(), dateStyle: "medium", timeStyle: "short" }) }); }).catch(() => {});
  const wireDl = (b) => b.addEventListener("click", async () => {
    b.disabled = true;
    try {
      await download(`/api/admin/backup${b.dataset.bk ? `/saved/${b.dataset.bk}` : ""}${b.dataset.dl === "csv" ? "?format=csv" : ""}`);
      chime("ok");
    } catch (e) { fail(e); }
    b.disabled = false;
  });
  d.querySelectorAll("[data-dl]").forEach(wireDl);
}
async function drawStorage(d) {
  const box = $("#st-box", d);
  try {
    const s = await api("/api/admin/storage"), pct = Math.min(100, Math.round((s.bytes / s.limit) * 100));
    const fmt = (b) => (b >= 1073741824 ? +(b / 1073741824).toFixed(2) + " GB" : Math.round(b / 1048576) + " MB");
    box.innerHTML = `<div class="meter ${pct >= 95 ? "bad" : pct >= 80 ? "warn" : ""}"><i style="width:${pct}%"></i></div>
      <div class="row" style="justify-content:space-between"><span class="sub"><b>${pct}%</b> · ${fmt(s.bytes)} / ${fmt(s.limit)}</span></div>`;
  } catch (e) { box.textContent = e.message; }
}
async function drawRequests(d) {
  const box = $("#req-list", d);
  if (!box.children.length) box.innerHTML = skRows(1, 58);
  try {
    const list = await api("/api/admin/requests");
    box.innerHTML = list.length ? list.map((r) => `<div class="item">${avatar(r.emoji, r.color, "sm", r.avatar)}<div class="grow"><b>${esc(r.name)}</b><div class="sub raw">${esc(r.email)}</div></div>
      ${isTop() ? `<button class="btn sm" data-ok="${r.id}">${t("approve")}</button><button class="btn danger sm" data-no="${r.id}">${t("reject")}</button>` : ""}</div>`).join("") : `<p class="empty">${t("no_requests")}</p>`;
    box.onclick = async (e) => {
      const b = e.target.closest("[data-ok],[data-no]"); if (!b) return;
      if (await decide(Number(b.dataset.ok || b.dataset.no), !!b.dataset.ok)) { clearPops(); drawRequests(d); drawAdmins(d); }
    };
  } catch (e) { box.textContent = e.message; }
}
async function drawAdmins(d) {
  const box = $("#adm-list", d);
  if (!box.children.length) box.innerHTML = skRows(2, 58);
  try {
    const [list, people] = await Promise.all([api("/api/admin/list"), isTop() ? api("/api/people") : []]);
    const tag = (k) => `<span class="tag role-${k}">${t(k === "owner" ? "role_owner" : "admin")}</span>`;
    const others = people.filter((p) => !p.admin && p.role !== "viewer");
    box.innerHTML = list.map((a, i) => `<div class="person rise" style="--i:${i}">${avatar(a.emoji, a.color, "", a.avatar)}
      <div class="grow"><div class="person-name">${esc(a.name)}${a.id === state.me.id ? ` <span class="you">${t("you")}</span>` : ""}</div><div class="person-sub raw">${esc(a.email)}</div></div>
      <div class="row tags">${tag(a.owner ? "owner" : "admin")}${isTop() && !a.owner ? `<button class="btn danger sm" data-unadmin="${a.id}">${t("remove")}</button>` : ""}</div></div>`).join("")
      + (isTop() && others.length ? `<div class="row adm-add"><select class="input" id="adm-pick" aria-label="${t("make_admin")}">${others.map((p) => `<option value="${p.id}">${esc((p.emoji ? p.emoji + " " : "") + p.name)}</option>`).join("")}</select><button class="btn sm" id="adm-make">${t("make_admin")}</button></div>` : "");
    box.onclick = async (e) => {
      if (e.target.closest("#adm-make")) {
        try { await api(`/api/admin/list/${$("#adm-pick", box).value}`, { method: "PUT" }); chime("ok"); toast(t("saved")); drawAdmins(d); } catch (er) { fail(er); }
        return;
      }
      const b = e.target.closest("[data-unadmin]"); if (!b) return;
      const who = b.closest(".person")?.querySelector(".person-name")?.firstChild?.textContent || "";
      if (!(await confirmBox({ title: t("cf_admin", { n: who }), text: t("cf_admin_t"), ok: t("remove") }))) return;
      try { await api(`/api/admin/list/${b.dataset.unadmin}`, { method: "DELETE" }); drawAdmins(d); } catch (er) { fail(er); }
    };
  } catch (e) { box.textContent = e.message; }
}
async function drawGoogle(d) {
  const box = $("#g-box", d);
  if (!box.children.length) box.innerHTML = skRows(3, 50);
  const me = await api("/api/auth/me").catch(() => state.me);
  // 每个日历只有一个 Google 连结：大家都看得到连到哪个 Gmail、谁连的
  const cs = me.calendarSync;
  const linked = cs ? `<div class="g-linked">🔗 ${t("g_linked", { g: cs.gmail, n: cs.by })}</div>` : "";
  // 只有日历的创建者（owner）有同步的按钮，也可以把创建者交给别人
  const owner = state.config?.calendarRole === "owner";
  const xfer = ""; // 「交给别人」在 Label & Team ▸ Access
  if (cs && !cs.mine) { box.innerHTML = `${linked}${xfer}`; wireXfer(d, box); return; }
  if (!me.google && !owner) { box.innerHTML = `<p class="sub">${t("g_not_linked")}</p>`; return; }
  if (!me.google) {
    box.innerHTML = `<div class="row"><div class="field"><label for="g-mail">${t("gmail_for_sync")}</label><input class="input" id="g-mail" type="email" value="${esc(me.email)}"></div>
      <button class="btn" id="g-connect">${t("connect")}</button></div>${xfer}`;
    wireXfer(d, box);
    $("#g-connect", box).onclick = async () => {
      try { const r = await api("/api/google/connect", { method: "POST", body: { gmail: $("#g-mail", box).value.trim() } }); location.href = r.url; } catch (e) { fail(e); }
    };
    return;
  }
  box.innerHTML = `${linked || `<div class="sub">${t("connected_as", { g: me.google.gmail })}</div>`}<div class="list" id="g-cals"></div>
    <div class="row"><button class="btn sm" id="g-sync">${t("sync_now")}</button><button class="btn danger sm" id="g-off">${t("disconnect")}</button></div>${xfer}`;
  wireXfer(d, box);
  try {
    const cals = await api("/api/google/calendars");
    $("#g-cals", box).innerHTML = cals.map((c) => `<label class="item check"><input type="checkbox" data-gcal="${esc(c.id)}" ${c.enabled ? "checked" : ""} ${c.primary ? "disabled" : ""}><span class="grow">${esc(c.name)}</span></label>`).join("");
    $("#g-cals", box).onchange = async (e) => {
      const x = e.target.closest("[data-gcal]"); if (!x) return;
      try { await api(`/api/google/calendars/${encodeURIComponent(x.dataset.gcal)}`, { method: "PUT", body: { enabled: x.checked } }); toast(t("saved")); if (x.checked) syncNow(box); } catch (er) { fail(er); x.checked = !x.checked; }
    };
  } catch (e) { $("#g-cals", box).textContent = e.message; }
  $("#g-sync", box).onclick = () => syncNow(box);
  $("#g-off", box).onclick = async () => {
    if (!(await confirmBox({ title: t("cf_google"), text: t("cf_google_t"), ok: t("cf_google_ok") }))) return;
    try { await api("/api/google/disconnect", { method: "POST", body: {} }); drawGoogle(d); } catch (er) { fail(er); }
  };
}
// 把日历的创建者（和 Google 同步）交给另一个成员
function wireXfer(d, box) { // d：要关掉的视窗（在 Access 页是 null）
  const b = $("#g-xfer", box); if (!b) return;
  b.onclick = async () => {
    const wrap = $("#g-xfer-box", box);
    if (!wrap.hidden) { wrap.hidden = true; return; }
    let people = [];
    try { people = (await api("/api/people")).filter((p) => p.id !== state.me.id); } catch (e) { return fail(e); }
    wrap.innerHTML = people.length ? `<div class="row"><select class="input" id="g-xfer-to" aria-label="${t("xfer_btn")}">${people.map((p) => `<option value="${p.id}">${esc((p.emoji || "") + " " + p.name)}</option>`).join("")}</select>
      <button class="btn sm" id="g-xfer-go">${t("xfer_go")}</button></div>` : `<div class="empty">${t("xfer_nobody")}<button class="btn sm" data-goinvite>${t("inv_make")}</button></div>`;
    $("[data-goinvite]", wrap)?.addEventListener("click", () => { d?.close(); go("access"); setTimeout(() => $("#inv-mail")?.focus(), 600); });
    wrap.hidden = false;
    $("#g-xfer-go", wrap)?.addEventListener("click", async () => {
      const sel = $("#g-xfer-to", wrap), name = sel.options[sel.selectedIndex].textContent.trim();
      if (!(await confirmBox({ title: t("cf_xfer", { n: name }), text: t("cf_xfer_t", { n: name }), ok: t("xfer_go") }))) return;
      try {
        await api(`/api/calendars/${state.config.calendarId}/transfer`, { method: "POST", body: { userId: Number(sel.value) } });
        toast(t("xfer_done", { n: name })); chime("ok"); d?.close(); boot();
      } catch (e) { fail(e); }
    });
  };
}
async function syncNow(box) {
  const b = $("#g-sync", box); if (b) { b.disabled = true; b.textContent = t("syncing"); }
  try {
    for (let i = 0; i < 20; i++) { const r = await api("/api/google/pull", { method: "POST", body: { force: true } }); if (r.done !== false) break; }
    toast(t("synced")); chime("ok"); refreshCalendar();
  } catch (e) { fail(e); }
  if (b) { b.disabled = false; b.textContent = t("sync_now"); }
}
