// people.js — Label & People · Labels and people
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= Label & People =================
// sec = member / label / access：Label & Team 下面的三页，各自只显示自己那一块
async function renderPeople(sec = "member") {
  $("#main").innerHTML = topBar(t("nav_" + sec)) + `<section class="page">
    <div class="card" data-part="member"><div class="card-head"><h2>${t("members")} <span class="muted-n" id="mem-n"></span></h2></div><div class="people mem-list" id="people"></div></div>
    ${state.config.calendarRole === "viewer" ? "" : `<div class="card" id="inv-card" data-part="access"><div class="card-head"><h2>${t("invite")}${tip(t("inv_tip"))}</h2></div>
      <div class="field"><label for="inv-mail">${t("email")}</label><input class="input" id="inv-mail" type="email" placeholder="name@example.com" autocomplete="off"></div>
      <div class="row"><div class="seg" role="group" id="inv-role">${["editor", "viewer"].map((k, n) => `<button type="button" data-ir="${k}" aria-pressed="${!n}">${t(k)}</button>`).join("")}</div>
        <button class="btn" id="inv-make">${t("inv_make")}</button></div>
      <div id="inv-new"></div>
      <h3 class="inv-h">${t("inv_waiting")}</h3><div class="list" id="inv-list"></div></div>`}
    ${state.config.calendarRole === "viewer" ? `<div class="card empty" data-part="access">${t("viewer")}</div>` : ""}
    ${isAdmin() ? `<div class="card" data-part="access"><div class="card-head"><h2>${t("requests")}</h2></div><div class="list" id="req-list"></div></div>` : ""}
    ${state.config.calendarRole === "owner" ? `<div class="card" data-part="access" id="xfer-card"><div class="card-head"><div class="xfer-h"><h2>${t("xfer_title")}</h2>${tip(t("xfer_help"))}</div></div><div class="g-xfer"><div class="row"><button class="btn ghost sm" id="g-xfer">${t("xfer_btn")}</button></div><div id="g-xfer-box" hidden></div></div></div>` : ""}
    ${isAdmin() ? `
    <div class="card" data-part="access"><div class="card-head"><h2>${t("admins")}</h2></div><div class="list" id="adm-list"></div></div>` : ""}
    <div class="card" data-part="label"><div class="card-head"><h2>${t("labels")}</h2>${canEdit() ? `<button class="btn sm" id="lab-add">${ICON.plus}${t("new_label")}</button>` : ""}</div><div class="labels" id="lab-list"></div></div>
    ${calAdmin() ? `<div class="card" data-part="label"><div class="card-head"><h2>${t("templates")}</h2></div>
      <div class="tpl-row">${(state.config.templates || []).map((x) => `<div class="tpl-in"><input class="input" data-tn="${x.id}" maxlength="20" value="${esc(x.name)}" aria-label="${esc(x.name)}"><button type="button" class="btn ghost sm" data-tpl-edit="${x.id}">${t("tpl_edit")}</button></div>`).join("")}</div>
      <div class="row"><button class="btn sm" id="tpl-rename">${t("save")}</button></div></div>` : ""}
  </section>`;
  $$("[data-part]").forEach((c) => (c.hidden = c.dataset.part !== sec));
  const page = $("#main .page");
  if (isAdmin() && sec === "access") { drawRequests(page); drawAdmins(page); }
  if (sec === "access" && $("#xfer-card")) wireXfer(null, $("#xfer-card"));
  // 模板（选片 / 了解 / 普通）的名字：放在 Label 页
  $("#tpl-rename")?.addEventListener("click", async () => {
    try {
      const r = await api("/api/event-templates", { method: "PUT", body: { templates: $$("[data-tn]").map((i) => ({ ...tplOf(i.dataset.tn), name: i.value })) } });
      state.config.templates = r.templates; toast(t("saved")); chime("ok");
    } catch (e) { fail(e); }
  });
  $$("[data-tpl-edit]").forEach((b) => b.addEventListener("click", () => openTplDlg(b.dataset.tplEdit, () => renderPeople(sec))));
  $("#lab-add")?.addEventListener("click", () => openLabelDlg(() => drawLabels()));
  drawLabels();
  $("#people").innerHTML = Array.from({ length: 4 }, (_, i) => sk("sk-person", `animation-delay:${i * 0.08}s`)).join("");
  const cal = store.get("cal") || state.config.calendarId;
  const manage = state.config.calendarRole === "owner" || isAdmin(); // 创建者和管理员一样
  const roleTag = (k) => `<span class="tag role-${k}">${t({ owner: "role_owner", admin: "admin", editor: "editor", viewer: "viewer" }[k])}</span>`;
  const day = (iso) => new Date(iso).toLocaleDateString(loc(), { timeZone: tz(), day: "numeric", month: "short", year: "numeric" });
  let people = [];
  try { people = await api("/api/people"); } catch (e) { return fail(e); }
  $("#mem-n").textContent = t("n_people", { n: people.length });
  $("#people").innerHTML = people.map((p, i) => `<div class="person rise" style="--i:${i}">${avatar(p.emoji, p.color, "", p.avatar)}
    <div class="grow"><div class="person-name">${esc(p.name)}${p.id === state.me.id ? ` <span class="you">${t("you")}</span>` : ""}</div>${p.joined_at ? `<div class="person-sub">${t("joined_on", { d: day(p.joined_at) })}</div>` : ""}</div>
    <div class="row tags">${roleTag(p.role === "owner" ? "owner" : p.role === "viewer" ? "viewer" : "editor")}${p.admin && p.role !== "owner" ? roleTag("admin") : ""}
    ${manage && p.id !== state.me.id && p.role !== "owner" ? `<button class="btn danger sm" data-rm="${p.id}">${t("remove")}</button>` : ""}</div></div>`).join("");
  $("#people").onclick = async (e) => {
    const b = e.target.closest("[data-rm]"); if (!b) return;
    const who = b.closest(".person")?.querySelector(".person-name")?.firstChild?.textContent || "";
    if (!(await confirmBox({ title: t("cf_person", { n: who }), text: t("cf_person_t"), ok: t("remove") }))) return;
    try { await api(`/api/people/${b.dataset.rm}`, { method: "DELETE" }); toast(t("deleted")); renderPeople(sec); } catch (er) { fail(er); }
  };
  // 邀请：只给一个 Gmail（只能查看的人没有这一块）
  if (!$("#inv-card")) return;
  let invRole = "editor";
  $("#inv-role")?.addEventListener("click", (e) => { const b = e.target.closest("[data-ir]"); if (!b) return; invRole = b.dataset.ir; $$("[data-ir]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); });
  const copyBtn = (url) => `<button class="btn ghost sm" data-copy="${esc(url)}">${t("copy_link")}</button>`;
  const drawInvites = async () => {
    let list = [];
    try { list = await api(`/api/calendars/${cal}/invites`); } catch { list = []; }
    const left = (iso) => { const h = Math.max(1, Math.ceil((Date.parse(iso) - Date.now()) / 3600000)); return h >= 48 ? t("inv_days", { n: Math.ceil(h / 24) }) : t("inv_hours", { n: h }); };
    $("#inv-list").innerHTML = list.length ? list.map((x) => `<div class="item"><span class="avatar sm inv-ico">✉️</span>
      <div class="grow"><b class="raw inv-mail">${esc(x.email)}</b><div class="sub">${t("not_joined")} · ${left(x.expires_at)}</div></div>
      <div class="row tags">${roleTag(x.role === "viewer" ? "viewer" : "editor")}${copyBtn(new URL(x.url, location.href).href)}<button class="btn danger sm" data-cancel="${esc(x.token)}">${t("inv_cancel")}</button></div></div>`).join("")
      : `<p class="empty">${t("inv_none")}</p>`;
  };
  $("#inv-make").onclick = async () => {
    const email = $("#inv-mail").value.trim();
    if (!EMAIL_RE.test(email)) return toast(t("bad_email"), true);
    try {
      const r = await api(`/api/calendars/${cal}/invite`, { method: "POST", body: { email, role: invRole } });
      const url = new URL(r.url, location.href).href;
      $("#inv-new").innerHTML = `<div class="link-box"><input class="input" readonly value="${esc(url)}">${copyBtn(url)}</div>`;
      $("#inv-mail").value = ""; chime("ok"); drawInvites();
    } catch (e) { fail(e); }
  };
  $("#inv-card").addEventListener("click", async (e) => {
    const c = e.target.closest("[data-copy]");
    if (c) { try { await navigator.clipboard.writeText(c.dataset.copy); toast(t("copied")); } catch { toast(c.dataset.copy); } return; }
    const x = e.target.closest("[data-cancel]");
    if (x) {
      if (!(await confirmBox({ title: t("cf_inv_cancel"), ok: t("inv_cancel") }))) return;
      try { await api(`/api/calendars/${cal}/invites/${encodeURIComponent(x.dataset.cancel)}`, { method: "DELETE" }); toast(t("saved")); drawInvites(); } catch (er) { fail(er); }
    }
  });
  drawInvites();
}
function drawLabels() {
  const box = $("#lab-list"); if (!box) return;
  box.innerHTML = (state.config.labelList || []).map((l) => `<button class="lab" data-l="${esc(l.id)}" style="--c:${esc(labelHex(l.color))};--ink:${inkOf(labelHex(l.color))}" ${calAdmin() ? "" : "disabled"}><i></i>${esc(l.name)}</button>`).join("");
  box.onclick = (e) => {
    const b = e.target.closest("[data-l]"); if (!b || !calAdmin()) return;
    openLabelDlg(() => drawLabels(), state.config.labelList.find((x) => x.id === b.dataset.l));
  };
}

// 模板弹层：改模板名字 + 新增活动时的预设内容（标题、时长、备注）。保存后关闭
function openTplDlg(id, done) {
  const x = (state.config.templates || []).find((y) => y.id === id); if (!x) return;
  const durs = [0, 30, 60, 90, 120, 180, 240, 480];
  const durTxt = (m) => (!m ? t("tpl_no_dur") : m % 60 ? `${Math.floor(m / 60) ? Math.floor(m / 60) + "h " : ""}${m % 60}m` : `${m / 60}h`);
  showDlg("#dlg2", `<form class="dlg" id="tpl-form" novalidate>
    <div class="dlg-head"><h2>${t("tpl_edit_t")}</h2><button type="button" class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body">
      <div class="field"><label for="tp-name">${t("tpl_name")}</label><input class="input" id="tp-name" maxlength="20" value="${esc(x.name)}"></div>
      <div class="field"><label for="tp-title">${t("tpl_def_title")}</label><input class="input" id="tp-title" maxlength="300" value="${esc(x.def_title || "")}" placeholder="${t("add_title")}"></div>
      <div class="field"><label for="tp-mins">${t("tpl_def_dur")}</label><select class="input" id="tp-mins">${[...new Set([...durs, x.def_mins || 0])].sort((a, b) => a - b).map((m) => `<option value="${m}" ${m === (x.def_mins || 0) ? "selected" : ""}>${durTxt(m)}</option>`).join("")}</select></div>
      <div class="field"><label for="tp-notes">${t("tpl_def_notes")}</label><textarea class="input" id="tp-notes" rows="6" maxlength="5000" placeholder="${t("notes")}">${esc(x.def_notes || "")}</textarea></div>
      <p class="err" id="tp-err"></p>
    </div>
    <div class="dlg-foot"><span class="spacer"></span><button type="button" class="btn ghost" data-close>${t("cancel")}</button><button class="btn" type="submit">${t("save")}</button></div>
  </form>`, (d) => {
    $("#tpl-form", d).addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = $("#tp-name", d).value.trim();
      if (!name) { $("#tp-err", d).textContent = t("tpl_need_name"); $("#tp-name", d).focus(); return; }
      const list = state.config.templates.map((y) => (y.id === id ? { ...y, name, def_title: $("#tp-title", d).value, def_mins: Number($("#tp-mins", d).value), def_notes: $("#tp-notes", d).value } : y));
      try {
        const r = await api("/api/event-templates", { method: "PUT", body: { templates: list } });
        state.config.templates = r.templates; d.close(); toast(t("saved")); chime("ok"); done?.();
      } catch (er) { $("#tp-err", d).textContent = er.message || String(er); }
    });
  });
}
