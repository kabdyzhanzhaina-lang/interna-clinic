/* Лендинг «Гастрочекап» (/gastro-checkup/): переходы к блокам, формы заявок, события аналитики, cookies.
   Без библиотек и без общего site.js — страница рекламная, грузится быстро.
   Настройки приходят из страницы в window.GZ (режим формы, адрес API, тексты, версия уведомления о cookies).

   Правила из ТЗ, которые здесь соблюдаются:
   — реклама ведёт на /gastro-checkup/#stomach | #liver | #intestine (или ?block=…): блок открывается с заголовка
     при первой загрузке, обновлении и возврате назад; позиция поправляется после загрузки шрифтов;
   — UTM и идентификаторы кликов запоминаются на время визита и уходят с заявкой, вместе с блоком, из которого
     посетитель пришёл, и блоком, где он оставил заявку;
   — у заявки уникальный ID: повторное нажатие, повтор после сбоя сети и обновление страницы не создают дубль,
     generate_lead отправляется один раз на ID и только после ответа сервера; имя и телефон в аналитику не попадают. */
(function () {
  "use strict";
  var GZ = window.GZ || {};
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var html = document.documentElement;
  var BLOCKS = GZ.blocks || {};
  var ss = { get: function (k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set: function (k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }, del: function (k) { try { sessionStorage.removeItem(k); } catch (e) {} } };
  var ls = { get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
  var uid = function () { try { return crypto.randomUUID(); } catch (e) { return "gz-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10); } };

  /* ── 1. Переход к блоку из рекламы ── */
  var q = new URLSearchParams(location.search);
  var hashId = location.hash.slice(1), paramId = q.get("block");
  var target = BLOCKS[hashId] ? hashId : BLOCKS[paramId] ? paramId : "";
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";   // обновление и «назад» — снова к началу нужного блока, а не к случайной позиции
  var userMoved = false;
  ["wheel", "touchstart", "keydown", "mousedown"].forEach(function (ev) { addEventListener(ev, function () { userMoved = true; }, { passive: true, once: true }); });
  var toTarget = function () {
    if (!target || userMoved) return;
    var el = document.getElementById(target); if (!el) return;
    var top = el.getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(el).scrollMarginTop) || 0);
    if (Math.abs(scrollY - top) > 1) scrollTo({ top: top, behavior: "instant" });
  };
  if (target) {
    toTarget();
    // шрифты и поздняя загрузка меняют высоту текста выше блока — выравниваем, пока посетитель сам не начал прокручивать
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(toTarget);
    addEventListener("load", toTarget);
    addEventListener("pageshow", function (e) { if (e.persisted) { userMoved = false; toTarget(); } });
    if ("ResizeObserver" in window) { var ro = new ResizeObserver(toTarget); ro.observe(document.body); setTimeout(function () { ro.disconnect(); }, 4000); }
  } else scrollTo(0, 0);
  // блок, с которого начался визит (первое касание за визит) — сохраняется, даже если заявку оставят в другом блоке
  if (target && !ss.get("gz_entry")) ss.set("gz_entry", target);

  /* ── 2. UTM и идентификаторы рекламных кликов: первое касание за визит ── */
  var UTM_RE = /^(utm_source|utm_medium|utm_campaign|utm_content|utm_term|utm_id|gclid|gbraid|wbraid|yclid|ymclid|fbclid|ttclid)$/;
  var fresh = {};
  q.forEach(function (v, k) { if (UTM_RE.test(k) && v) fresh[k] = v.slice(0, 300); });
  if (Object.keys(fresh).length && !ss.get("gz_utm")) ss.set("gz_utm", JSON.stringify(fresh));
  var utm = function () { try { return JSON.parse(ss.get("gz_utm") || "null") || fresh; } catch (e) { return fresh; } };

  /* ── 3. События аналитики: в dataLayer (GTM → GA4, Google Ads, Meta) и цели Метрики. Без имён и телефонов. ── */
  var track = function (event, params) {
    var u = utm(), w = innerWidth;
    var data = Object.assign({ event: event, page_path: location.pathname, device_type: w < 768 ? "mobile" : w < 1024 ? "tablet" : "desktop",
      block_entry: ss.get("gz_entry") || "", traffic_source: u.utm_source || "", traffic_medium: u.utm_medium || "", traffic_campaign: u.utm_campaign || "", traffic_content: u.utm_content || "" }, params || {});
    (window.dataLayer = window.dataLayer || []).push(data);
    try { if (window.ym && GZ.ym) window.ym(GZ.ym, "reachGoal", event, params || {}); } catch (e) {}
    if (window.GZ_DEBUG) console.log("[gz]", event, data);
  };
  window.gzTrack = track;
  var blockOf = function (el) { var s = el && el.closest("[data-block]"); return s ? s.getAttribute("data-block") : ""; };

  // section_view — блок попал в кадр (раз на блок за просмотр страницы)
  if ("IntersectionObserver" in window) {
    var seen = {};
    var io = new IntersectionObserver(function (en) {
      en.forEach(function (x) { var id = x.target.id; if (x.isIntersecting && !seen[id]) { seen[id] = 1; track("section_view", { block: id }); io.unobserve(x.target); } });
    }, { threshold: 0.35 });
    $$("section[data-block]").forEach(function (s) { io.observe(s); });
  }
  // click_whatsapp / click_phone — с блоком или местом (шапка, подвал); не считаются заявкой
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href]"); if (!a) return;
    var href = a.getAttribute("href"), place = a.getAttribute("data-place") || (a.closest(".gz-apply") ? "form" : "block");
    if (/wa\.me|whatsapp/i.test(href)) track("click_whatsapp", { block: blockOf(a), link_place: place });
    else if (/^tel:/.test(href)) track("click_phone", { block: blockOf(a), link_place: place });
  }, true);

  /* ── 4. Телефон: маска +7 (7xx) xxx-xx-xx ── */
  var fmtPhone = function (v) {
    var d = v.replace(/\D/g, "");
    if (d.length === 10 && !/^\s*\+/.test(v)) d = "7" + d;
    if (d.charAt(0) === "8") d = "7" + d.slice(1);
    if (d && d.charAt(0) !== "7") d = "7" + d;
    d = d.slice(0, 11);
    if (!d) return "";
    var out = "+7";
    if (d.length > 1) out += " (" + d.slice(1, 4);
    if (d.length > 4) out += ") " + d.slice(4, 7);
    if (d.length > 7) out += "-" + d.slice(7, 9);
    if (d.length > 9) out += "-" + d.slice(9, 11);
    return out;
  };
  var phoneOk = function (v) { return /^\+7 \(7\d\d\) \d{3}-\d\d-\d\d$/.test(String(v).trim()); };
  $$('input[name="phone"]').forEach(function (inp) {
    inp.addEventListener("input", function () { var p = fmtPhone(inp.value); if (p !== inp.value) inp.value = p; });
    inp.addEventListener("focus", function () { if (!inp.value) inp.value = "+7 ("; });
    inp.addEventListener("blur", function () { if (inp.value === "+7 (" || inp.value === "+7") inp.value = ""; });
    inp.addEventListener("keydown", function (e) { if (e.key === "Backspace" && inp.value.replace(/\D/g, "").length <= 1) { e.preventDefault(); inp.value = ""; } });
  });

  /* ── 5. Окно формы (вариант Б на телефоне) ── */
  var mqDesk = matchMedia("(min-width:1024px)");
  var isSheet = function () { return html.classList.contains("gz-btn") && !mqDesk.matches; };
  var lastBtn = null, openBox = null;
  var vv = window.visualViewport;
  var fitKb = function () {   // клавиатура на телефоне: лист поднимается над ней и не уходит за край
    if (!openBox || !vv) return;
    var kb = Math.max(0, innerHeight - vv.height - vv.offsetTop);
    html.style.setProperty("--kb", kb + "px"); html.style.setProperty("--vvh", vv.height + "px");
  };
  if (vv) { vv.addEventListener("resize", fitKb); vv.addEventListener("scroll", fitKb); }
  var openForm = function (box, btn) {
    if (!isSheet()) {   // форма уже открыта (вариант А или десктоп): подводим к ней и ставим курсор в «Имя»
      var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      box.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
      var f = $('input[name="name"]', box); if (f) setTimeout(function () { f.focus({ preventScroll: true }); }, reduce ? 0 : 450);
      return;
    }
    lastBtn = btn || null; openBox = box;
    box.classList.add("open"); box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true");
    html.classList.add("gz-lock");
    fitKb();
    var done = $(".gz-done", box);
    setTimeout(function () { if (done && !done.hidden) done.focus(); else { var n = $('input[name="name"]', box); if (n) n.focus({ preventScroll: true }); } }, 60);
  };
  var closeForm = function () {
    if (!openBox) return;
    openBox.classList.remove("open"); openBox.removeAttribute("role"); openBox.removeAttribute("aria-modal");
    html.classList.remove("gz-lock"); html.style.removeProperty("--kb"); html.style.removeProperty("--vvh");
    openBox = null; if (lastBtn) lastBtn.focus({ preventScroll: true });
    if (window.gzSync) window.gzSync();
  };
  $$(".gz-open-form").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var box = document.getElementById(btn.getAttribute("aria-controls"));
      track("cta_click", { block: blockOf(btn), form_mode: GZ.mode === "open" ? "open" : "sheet", cta_place: "block" });
      openForm(box, btn);
      if (window.gzSync) window.gzSync();
    });
  });
  $$(".gz-apply").forEach(function (box) {
    box.addEventListener("click", function (e) { if (e.target === box) closeForm(); });
    $$(".gz-x, .gz-close", box).forEach(function (b) { b.addEventListener("click", closeForm); });
  });
  addEventListener("keydown", function (e) {
    if (e.key === "Escape") { if (!$(".gz-cset").hidden) closeSettings(); else closeForm(); }
    if (e.key === "Tab" && openBox) {   // фокус не уходит из открытого окна
      var f = $$("input:not([type=hidden]):not([tabindex='-1']), button, a[href]", openBox).filter(function (x) { return x.offsetParent !== null; });
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  mqDesk.addEventListener && mqDesk.addEventListener("change", function () { if (mqDesk.matches) closeForm(); });

  /* ── 5а. Закреплённая кнопка внизу (телефон и планшет): открывает форму блока, который сейчас на экране ── */
  var secs = $$("section[data-block]"), bar = $(".gz-bar"), barBtn = $(".gz-bar-btn");
  var cur = "", hdrH = function () { var h = $(".gz-hdr"); return h ? h.getBoundingClientRect().bottom : 0; };
  var sync = function () {
    var top = hdrH(), line = top + (innerHeight - top) * 0.4, now = secs.length ? secs[0].id : "";
    secs.forEach(function (s) { if (s.getBoundingClientRect().top <= line) now = s.id; });
    if (now !== cur) {
      cur = now;
      if (bar) bar.setAttribute("data-cur", cur);
    }
    if (!bar) return;
    // кнопка внизу закреплена на телефоне и планшете всегда; прячется только под открытой формой-листом и уведомлением о cookies
    var show = !mqDesk.matches && !openBox && !html.classList.contains("gz-ask") && !!document.getElementById(cur);
    if (show !== html.classList.contains("gz-bar-on")) { html.classList.toggle("gz-bar-on", show); bar.inert = !show; }
  };
  if (bar) bar.inert = true;
  var tick = false;
  var onScroll = function () { if (!tick) { tick = true; requestAnimationFrame(function () { tick = false; sync(); }); } };
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onScroll);
  window.gzSync = onScroll;   // форма и cookies сообщают о смене состояния
  sync();
  if (barBtn) barBtn.addEventListener("click", function () {
    var box = document.getElementById("f-" + cur); if (!box) return;
    track("cta_click", { block: cur, form_mode: GZ.mode === "open" ? "open" : "sheet", cta_place: "sticky" });
    openForm(box, barBtn); onScroll();
  });

  /* ── 6. Отправка заявки ── */
  var FT = { name: "Укажите имя", phone: "Введите номер полностью: +7 (7xx) xxx-xx-xx", agree: "Нужно согласие на обработку данных" };
  var ferr = function (el, msg) {
    var chk = el.type === "checkbox", box = chk ? el.closest("label") : el.closest(".gz-field");
    box.classList.add("err"); el.setAttribute("aria-invalid", "true");
    if (!el._err) { el._err = document.createElement("span"); el._err.className = "gz-ferr"; el._err.id = el.id ? el.id + "-err" : ""; box[chk ? "after" : "append"](el._err); if (el._err.id) el.setAttribute("aria-describedby", el._err.id); }
    el._err.textContent = msg;
    el.addEventListener(chk ? "change" : "input", function () { box.classList.remove("err"); el.removeAttribute("aria-invalid"); if (el._err) { el._err.remove(); el._err = null; el.removeAttribute("aria-describedby"); } }, { once: true });
  };
  var sentIds = function () { try { return JSON.parse(ls.get("gz_conv") || "[]"); } catch (e) { return []; } };
  var markTracked = function (id) { var l = sentIds(); if (l.indexOf(id) < 0) { l.push(id); ls.set("gz_conv", JSON.stringify(l.slice(-50))); return true; } return false; };

  var post = function (payload) {
    var api = (GZ.api || "").replace(/\/$/, "");
    if (!api) return new Promise(function (r) { setTimeout(function () { r({ ok: true, demo: true }); }, 600); });   // локально без API — демо-режим
    var ctrl = "AbortController" in window ? new AbortController() : null, t = ctrl && setTimeout(function () { ctrl.abort(); }, 15000);
    return fetch(api + "/lead", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: ctrl ? ctrl.signal : undefined, keepalive: false })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok && d.ok === true, status: r.status, error: d.error }; }); })
      .catch(function (e) { return { ok: false, error: e && e.name === "AbortError" ? "timeout" : "network" }; })
      .finally(function () { if (t) clearTimeout(t); });
  };
  var report = function (why, block) { if (window.reportBug) window.reportBug("form", "Гастрочекап: заявка не отправилась — " + why + " · " + block, "", 0, 0); };

  $$(".gz-form").forEach(function (form) {
    var block = form.getAttribute("data-block"), busy = false, opened = Date.now(), started = false;
    var name = form.elements.name, phone = form.elements.phone, agree = form.elements.agree, btn = $(".gz-submit", form), status = $(".gz-status", form);
    form.addEventListener("focusin", function (e) { if (!started && /INPUT/.test(e.target.tagName) && e.target.name !== "website") { started = true; track("form_start", { block: block, form_mode: isSheet() ? "sheet" : "open" }); } });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (busy) return;   // двойное нажатие
      status.textContent = "";
      var nm = name.value.trim().replace(/\s+/g, " "), ph = phone.value.trim(), bad = null;
      if (!nm) { ferr(name, FT.name); bad = bad || name; }
      if (!phoneOk(ph)) { ferr(phone, FT.phone); bad = bad || phone; }
      if (!agree.checked) { ferr(agree, FT.agree); bad = bad || agree; }
      if (bad) { bad.focus(); return; }
      // один ID на обращение: тот же при повторе после ошибки — сервер не создаст второй лид
      var key = "gz_lead_" + block, id = ss.get(key);
      if (!id) { id = uid(); ss.set(key, id); }
      var u = utm(), entry = ss.get("gz_entry") || "";
      var payload = Object.assign({}, u, {
        type: "gastro", lead_id: id, name: nm, phone: ph, agree: true, consent_text: GZ.consentText || "",
        service: "Гастрочекап · " + (BLOCKS[block] || block), direction: BLOCKS[block] || block, direction_id: block,
        direction_first: entry ? BLOCKS[entry] || entry : "", direction_first_id: entry,
        page: location.pathname, url: location.origin + location.pathname + location.search, referrer: document.referrer.slice(0, 300),
        website: form.elements.website ? form.elements.website.value : "", fill_ms: Date.now() - opened,
      });
      busy = true; btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.firstElementChild.textContent = "Отправляем…";
      post(payload).then(function (res) {
        busy = false; btn.disabled = false; btn.removeAttribute("aria-busy"); btn.firstElementChild.textContent = btn.getAttribute("data-label") || "Отправить";
        if (!res.ok) {   // ошибка не выглядит как успех; введённое остаётся в полях
          status.textContent = res.error === "phone" ? FT.phone : res.error === "rate" ? "Слишком много заявок подряд. Позвоните нам или напишите в WhatsApp — ответим сразу." : GZ.error;
          report(res.error || ("ответ " + res.status), block);
          return;
        }
        ss.del(key);
        if (markTracked(id)) {
          track("generate_lead", { block: block, lead_id: id, transaction_id: id, form_mode: isSheet() ? "sheet" : "open", block_first: entry || block });
          // прежнее событие сайта: на нём в GTM висят существующие теги (цель Метрики, Lead пикселя) — с тем же ID для дедупликации
          track("submit_form", { form_type: "gastro", block: block, lead_id: id });
        }
        form.reset(); form.hidden = true;
        var done = $(".gz-done", form.parentNode); done.hidden = false; done.focus({ preventScroll: true });
        if (!isSheet()) done.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    });
    btn.setAttribute("data-label", btn.firstElementChild.textContent);
  });

  /* ── 7. Cookies: уведомление, настройки, отзыв согласия ── */
  var sets = $(".gz-cset");
  var OPTIONAL = /^(_ga|_gid|_gat|_gcl_|_ym|_fbp|_fbc|_ttp|_uetsid|_uetvid|yandexuid|ymex|_ym_|b24_|_ct|ringostat)/;
  var dropCookies = function () {   // удаляем cookies отключённых счётчиков на этом домене и родительском
    var host = location.hostname, doms = ["", host, "." + host, "." + host.split(".").slice(-2).join(".")];
    document.cookie.split(";").forEach(function (c) {
      var n = c.split("=")[0].trim(); if (!OPTIONAL.test(n)) return;
      doms.forEach(function (d) { document.cookie = n + "=; Max-Age=0; path=/" + (d ? "; domain=" + d : ""); });
    });
  };
  var save = function (c) {
    var prev = window.gzConsent && window.gzConsent();
    var rec = { v: GZ.cookieVersion, at: new Date().toISOString(), analytics: !!c.analytics, ads: !!c.ads };
    ls.set("ic_consent", JSON.stringify(rec));
    html.classList.remove("gz-ask"); closeSettings(); if (window.gzSync) window.gzSync();
    track("consent_choice", { consent_analytics: rec.analytics, consent_ads: rec.ads });
    // согласие отозвано: счётчики уже загружены — чистим их cookies и перезагружаем страницу без них
    if (prev && ((prev.analytics && !rec.analytics) || (prev.ads && !rec.ads))) { dropCookies(); location.reload(); return; }
    if (window.gzTrackers) window.gzTrackers(rec);
  };
  var lastFocus = null;
  var openSettings = function () {
    var c = (window.gzConsent && window.gzConsent()) || {};
    sets.querySelector('[name="analytics"]').checked = !!c.analytics;
    sets.querySelector('[name="ads"]').checked = !!c.ads;
    lastFocus = document.activeElement; sets.hidden = false; html.classList.add("gz-lock");
    setTimeout(function () { sets.querySelector('[name="analytics"]').focus(); }, 30);
  };
  function closeSettings() { if (sets.hidden) return; sets.hidden = true; if (!openBox) html.classList.remove("gz-lock"); if (lastFocus) lastFocus.focus({ preventScroll: true }); }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-consent], .gz-cookie-open"); if (!b) return;
    var a = b.getAttribute("data-consent");
    if (b.classList.contains("gz-cookie-open") || a === "settings") openSettings();
    else if (a === "all") save({ analytics: true, ads: true });
    else if (a === "none") save({ analytics: false, ads: false });
    else if (a === "save") save({ analytics: sets.querySelector('[name="analytics"]').checked, ads: sets.querySelector('[name="ads"]').checked });
    else if (a === "close") closeSettings();
  });
  sets.addEventListener("click", function (e) { if (e.target === sets) closeSettings(); });
})();
