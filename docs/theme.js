// 外观：深色（默认）/ 浅色 / 自动（跟手机）。每个人自己的装置记住
(function () {
  var mq = window.matchMedia ? matchMedia("(prefers-color-scheme: light)") : null;
  function apply() {
    var p = "dark"; try { p = localStorage.getItem("theme") || "dark"; } catch (e) {}
    var t = p === "light" ? "light" : "dark"; // 只有深色（默认）和浅色
    document.documentElement.dataset.theme = t;
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = t === "light" ? "#f3f6fb" : "#050b1f";
  }
  apply(); window.applyTheme = apply;
  if (mq && mq.addEventListener) mq.addEventListener("change", apply);
  window.addEventListener("storage", function (e) { if (e.key === "theme") apply(); });
})();
