/* Runtime de los dashboards de demostración: SVG + JS sin dependencias externas.
 * Lee window.SPEC (incrustado en el HTML) y pinta KPIs, una línea de tendencia,
 * barras por segmento y una tabla, con filtros de segmento y periodo.
 * Todos los datos son FICTICIOS y se generan con una semilla fija.
 * Idioma: usa window.PORTAL_LANG ("es" | "en") que inyecta el visor del portal; si no existe,
 * el idioma del navegador. Todos los textos del SPEC vienen como { es, en }. */
(function () {
  "use strict";
  // Datos y textos: bloque JSON con id dashboard-spec (lo reemplaza el conector al actualizar desde Excel).
  var S = JSON.parse(document.getElementById("dashboard-spec").textContent);
  var LANG = window.PORTAL_LANG === "en" || window.PORTAL_LANG === "es" ? window.PORTAL_LANG : ((navigator.language || "es").slice(0, 2) === "en" ? "en" : "es");
  document.documentElement.lang = LANG;
  var LOC = LANG === "en" ? "en-US" : "es";
  /** Texto en el idioma activo: acepta "texto" o { es, en }. */
  function T(x) { return x == null ? "" : typeof x === "string" ? x : (x[LANG] || x.es || ""); }
  var UI = {
    es: {
      noPrev: "Sin periodo anterior para comparar",
      vsPrev: function (n) { return " vs. los " + n + " meses anteriores"; },
      equals: "Equivale a ",
      showTable: "Ver tabla", showChart: "Ver gráfico",
      month: "Mes", period: "Periodo", lastMonths: function (n) { return "Últimos " + n + " meses"; },
      csv: "Descargar CSV", showing: "Mostrando ", ofRange: ", de ", to: " a ",
      source: "Fuente: ", cutoff: ". Corte de datos: ", demo: "Datos ficticios de demostración",
      days: " días", csvMonth: "mes", sortHint: "Haz clic en un encabezado para ordenar"
    },
    en: {
      noPrev: "No previous period to compare",
      vsPrev: function (n) { return " vs. the previous " + n + " months"; },
      equals: "Equals ",
      showTable: "Show table", showChart: "Show chart",
      month: "Month", period: "Period", lastMonths: function (n) { return "Last " + n + " months"; },
      csv: "Download CSV", showing: "Showing ", ofRange: ", ", to: " to ",
      source: "Source: ", cutoff: ". Data as of ", demo: "Fictitious demo data",
      days: " days", csvMonth: "month", sortHint: "Click a header to sort"
    }
  }[LANG];
  /** Etiqueta visible de un segmento (los datos usan el identificador). */
  function SL(s) { return T((S.segmentLabels || {})[s]) || s; }
  var NS = "http://www.w3.org/2000/svg";
  var nf0 = new Intl.NumberFormat(LOC, { maximumFractionDigits: 0 });
  var nf1 = new Intl.NumberFormat(LOC, { maximumFractionDigits: 1 });
  var cf = new Intl.NumberFormat(LOC, { notation: "compact", maximumFractionDigits: 1 });
  var mf = new Intl.DateTimeFormat(LOC, { month: "short", year: "2-digit", timeZone: "UTC" });

  var state = { segment: "", months: S.defaultMonths || 12 };

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === "text") e.textContent = attrs[k];
      else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function sv(tag, attrs) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    return e;
  }

  /* ---------- Formatos (incluye equivalencias métricas/imperiales) ---------- */
  function fmt(v, kind, long) {
    switch (kind) {
      case "money": return "US$ " + (long ? nf0.format(v) : cf.format(v));
      case "pct": return nf1.format(v) + " %";
      case "pts": return nf1.format(v);
      case "km": return (long ? nf0.format(v) : cf.format(v)) + " km (" + cf.format(v * 0.621371) + " mi)";
      case "liters": return (long ? nf0.format(v) : cf.format(v)) + " L (" + cf.format(v * 0.264172) + " gal)";
      case "kg": return (long ? nf0.format(v) : cf.format(v)) + " kg (" + cf.format(v * 2.20462) + " lb)";
      case "mwh": return nf1.format(v) + " MWh";
      case "days": return nf1.format(v) + UI.days;
      default: return long ? nf0.format(v) : cf.format(v);
    }
  }
  /** Valor principal y equivalencia (imperial) por separado, para las tarjetas KPI. */
  function fmtParts(v, kind) {
    switch (kind) {
      case "km": return [cf.format(v) + " km", cf.format(v * 0.621371) + " mi"];
      case "liters": return [cf.format(v) + " L", cf.format(v * 0.264172) + " gal"];
      case "kg": return [cf.format(v) + " kg", cf.format(v * 2.20462) + " lb"];
      default: return [fmt(v, kind), null];
    }
  }
  function axisFmt(v, kind) {
    if (kind === "pct") return nf0.format(v) + " %";
    if (kind === "money") return "$" + cf.format(v);
    if (kind === "pts" || kind === "days" || kind === "mwh") return nf1.format(v);
    return cf.format(v);
  }

  /* ---------- Agregación ---------- */
  var months = S.months; // ["2026-01", ...]
  function selMonths() { return months.slice(-state.months); }
  function prevMonths() { return months.slice(-2 * state.months, -state.months); }
  function rowsFor(ms, seg) {
    return S.rows.filter(function (r) {
      return ms.indexOf(r.m) >= 0 && (!seg || r.s === seg);
    });
  }
  function agg(rows, measure) {
    var m = S.measures[measure];
    if (!rows.length) return null;
    var vals = rows.map(function (r) { return r.v[measure]; });
    if (m.agg === "avg") {
      if (m.weight) {
        var wsum = 0, tot = 0;
        rows.forEach(function (r) { wsum += r.v[measure] * r.v[m.weight]; tot += r.v[m.weight]; });
        return tot ? wsum / tot : null;
      }
      return vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
    }
    return vals.reduce(function (a, b) { return a + b; }, 0);
  }

  /* ---------- Tooltip compartido ---------- */
  var tip = el("div", { class: "tip", role: "tooltip" });
  function showTip(html, x, y) {
    tip.replaceChildren();
    html.forEach(function (line, i) { tip.appendChild(el(i === 0 ? "strong" : "span", { text: line })); });
    tip.style.display = "flex";
    var w = tip.offsetWidth, h = tip.offsetHeight;
    var left = Math.min(Math.max(8, x + 14), window.innerWidth - w - 8);
    var top = y - h - 12 < 8 ? y + 16 : y - h - 12;
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }
  function hideTip() { tip.style.display = "none"; }

  /* ---------- KPIs ---------- */
  function renderKpis(box) {
    box.replaceChildren();
    S.kpis.forEach(function (k) {
      var m = S.measures[k.measure];
      var cur = agg(rowsFor(selMonths(), state.segment), k.measure);
      var prev = agg(rowsFor(prevMonths(), state.segment), k.measure);
      var delta = prev ? ((cur - prev) / Math.abs(prev)) * 100 : null;
      var good = delta === null ? null : (m.higherIsBetter === false ? delta < 0 : delta > 0);
      var tile = el("div", { class: "kpi" }, [
        el("p", { class: "kpi__label", text: T(k.label || m.label) }),
        el("p", { class: "kpi__value", text: cur === null ? "—" : fmtParts(cur, m.format)[0] }),
        cur !== null && fmtParts(cur, m.format)[1] ? el("p", { class: "kpi__alt", text: UI.equals + fmtParts(cur, m.format)[1] }) : null,
        delta === null
          ? el("p", { class: "kpi__delta", text: UI.noPrev })
          : el("p", { class: "kpi__delta " + (good ? "is-good" : "is-bad") }, [
              el("span", { "aria-hidden": "true", text: delta >= 0 ? "▲ " : "▼ " }),
              el("span", { text: (delta >= 0 ? "+" : "") + nf1.format(delta) + " %" + UI.vsPrev(state.months) })
            ])
      ]);
      box.appendChild(tile);
    });
  }

  /* ---------- Línea (tendencia mensual) ---------- */
  function renderLine(box, tableBox) {
    box.replaceChildren();
    var measure = S.line.measure, m = S.measures[measure];
    var ms = selMonths();
    var segs = state.segment ? [state.segment] : S.segments.slice(0, S.line.maxSeries || 4);
    var series = segs.map(function (s) {
      return { name: SL(s), color: "var(--s" + (S.segments.indexOf(s) + 1) + ")", values: ms.map(function (mo) { return agg(rowsFor([mo], s), measure); }) };
    });
    var W = Math.max(320, Math.round(box.clientWidth || 720)), H = 280, L = 56, R = W < 480 ? 84 : 110, TOP = 16, B = 30;
    var all = [];
    series.forEach(function (s) { all = all.concat(s.values.filter(function (v) { return v !== null; })); });
    if (!all.length) all = [0];
    var max = Math.max.apply(null, all), min = Math.min.apply(null, all);
    var lo = m.format === "pct" || m.zeroBase === false ? Math.max(0, min - (max - min) * 0.25) : 0;
    var hi = max + (max - lo) * 0.08;
    var x = function (i) { return L + (ms.length === 1 ? 0 : (i / (ms.length - 1)) * (W - L - R)); };
    var y = function (v) { return TOP + (1 - (v - lo) / (hi - lo || 1)) * (H - TOP - B); };
    var svgEl = sv("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": T(S.line.title) });
    for (var g = 0; g <= 4; g++) {
      var gv = lo + ((hi - lo) * g) / 4, gy = y(gv);
      svgEl.appendChild(sv("line", { x1: L, x2: W - R, y1: gy, y2: gy, class: g === 0 ? "base" : "grid" }));
      var t = sv("text", { x: L - 8, y: gy + 4, class: "axis", "text-anchor": "end" });
      t.textContent = axisFmt(gv, m.format);
      svgEl.appendChild(t);
    }
    var step = Math.ceil(ms.length / 6);
    ms.forEach(function (mo, i) {
      if (i % step !== 0 && i !== ms.length - 1) return;
      var t = sv("text", { x: x(i), y: H - 8, class: "axis", "text-anchor": "middle" });
      t.textContent = mf.format(new Date(mo + "-01T00:00:00Z"));
      svgEl.appendChild(t);
    });
    function lastIdx(s) { for (var j = s.values.length - 1; j >= 0; j--) if (s.values[j] !== null) return j; return -1; }
    var ends = series.filter(function (s) { return lastIdx(s) >= 0; }).map(function (s) { return { s: s, y: y(s.values[lastIdx(s)]) }; }).sort(function (a, b) { return a.y - b.y; });
    for (var k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 15) ends[k].y = ends[k - 1].y + 15;
    var labelY = {};
    ends.forEach(function (e) { labelY[e.s.name] = e.y; });
    series.forEach(function (s) {
      var d = "", pen = false;
      s.values.forEach(function (v, i) {
        if (v === null) { pen = false; return; }
        d += (pen ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1) + " ";
        pen = true;
      });
      svgEl.appendChild(sv("path", { d: d, class: "line", style: "stroke:" + s.color }));
      var li = lastIdx(s);
      if (li < 0) return;
      var ly = labelY[s.name];
      var lab = sv("text", { x: W - R + 8, y: ly + 4, class: "endlabel" });
      lab.textContent = s.name;
      svgEl.appendChild(lab);
      svgEl.appendChild(sv("circle", { cx: x(li), cy: y(s.values[li]), r: 4, class: "enddot", style: "fill:" + s.color }));
    });
    // Capa de hover: línea vertical + tooltip con todas las series del mes
    var cross = sv("line", { x1: 0, x2: 0, y1: TOP, y2: H - B, class: "cross", visibility: "hidden" });
    svgEl.appendChild(cross);
    var hit = sv("rect", { x: L - 10, y: TOP, width: W - L - R + 20, height: H - TOP - B, fill: "transparent" });
    hit.addEventListener("pointermove", function (ev) {
      var r = svgEl.getBoundingClientRect();
      var px = ((ev.clientX - r.left) / r.width) * W;
      var i = Math.round(((px - L) / (W - L - R)) * (ms.length - 1));
      i = Math.max(0, Math.min(ms.length - 1, i));
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
      var lines = [mf.format(new Date(ms[i] + "-01T00:00:00Z"))];
      series.forEach(function (s) { lines.push(s.name + ": " + (s.values[i] === null ? "—" : fmt(s.values[i], m.format, true))); });
      showTip(lines, ev.clientX, ev.clientY);
    });
    hit.addEventListener("pointerleave", function () { cross.setAttribute("visibility", "hidden"); hideTip(); });
    svgEl.appendChild(hit);
    box.appendChild(svgEl);
    if (series.length > 1) {
      var lg = el("ul", { class: "legend" });
      series.forEach(function (s) { lg.appendChild(el("li", { style: "--c:" + s.color, text: s.name })); });
      box.appendChild(lg);
    }
    // Vista de tabla (accesibilidad)
    var head = [UI.month].concat(series.map(function (s) { return s.name; }));
    var body = ms.map(function (mo, i) {
      return [mf.format(new Date(mo + "-01T00:00:00Z"))].concat(series.map(function (s) { return s.values[i] === null ? "—" : fmt(s.values[i], m.format, true); }));
    });
    tableBox.replaceChildren(table(head, body));
  }

  /* ---------- Barras horizontales por segmento ---------- */
  function renderBars(box, tableBox) {
    box.replaceChildren();
    var measure = S.bars.measure, m = S.measures[measure];
    var ms = selMonths();
    var data = S.segments.map(function (s) { return { id: s, name: SL(s), value: agg(rowsFor(ms, s), measure) || 0, idx: S.segments.indexOf(s) + 1 }; });
    data.sort(function (a, b) { return b.value - a.value; });
    var max = Math.max.apply(null, data.map(function (d) { return d.value; })) || 1;
    var list = el("div", { class: "bars", role: "list" });
    data.forEach(function (d) {
      var selected = !state.segment || state.segment === d.id;
      var row = el("div", { class: "bar" + (selected ? "" : " is-dim"), role: "listitem" }, [
        el("span", { class: "bar__name", text: d.name }),
        el("span", { class: "bar__track" }, [el("span", { class: "bar__fill", style: "width:" + Math.max(1, (d.value / max) * 100) + "%;background:var(--s" + d.idx + ")" })]),
        el("span", { class: "bar__value", text: fmt(d.value, m.format) })
      ]);
      row.addEventListener("pointermove", function (ev) { showTip([d.name, T(S.bars.title), fmt(d.value, m.format, true)], ev.clientX, ev.clientY); });
      row.addEventListener("pointerleave", hideTip);
      list.appendChild(row);
    });
    box.appendChild(list);
    tableBox.replaceChildren(table([T(S.dimensionLabel), T(m.label)], data.map(function (d) { return [d.name, fmt(d.value, m.format, true)]; })));
  }

  /* ---------- Tabla de detalle ordenable ---------- */
  var sortState = { col: 1, dir: -1 };
  function renderDetail(box) {
    var ms = selMonths();
    var cols = S.table.measures;
    var rows = S.segments
      .filter(function (s) { return !state.segment || s === state.segment; })
      .map(function (s) { return [SL(s)].concat(cols.map(function (c) { return agg(rowsFor(ms, s), c); })); });
    rows.sort(function (a, b) {
      var va = a[sortState.col], vb = b[sortState.col];
      if (typeof va === "string") return va.localeCompare(vb, LOC) * sortState.dir;
      return ((va === null ? -Infinity : va) - (vb === null ? -Infinity : vb) || 0) * sortState.dir;
    });
    var head = [T(S.dimensionLabel)].concat(cols.map(function (c) { return T(S.measures[c].label); }));
    var t = el("table", { class: "data" });
    var tr = el("tr");
    head.forEach(function (h, i) {
      var sorted = sortState.col === i;
      var btn = el("button", { type: "button", text: h + (sorted ? (sortState.dir > 0 ? " ▲" : " ▼") : "") });
      btn.addEventListener("click", function () {
        sortState = { col: i, dir: sorted ? -sortState.dir : i === 0 ? 1 : -1 };
        renderDetail(box);
      });
      tr.appendChild(el("th", { scope: "col", "aria-sort": sorted ? (sortState.dir > 0 ? "ascending" : "descending") : "none" }, [btn]));
    });
    t.appendChild(el("thead", {}, [tr]));
    var tb = el("tbody");
    rows.forEach(function (r) {
      var row = el("tr");
      r.forEach(function (v, i) { row.appendChild(el(i === 0 ? "th" : "td", i === 0 ? { scope: "row", text: v } : { text: v === null ? "—" : fmt(v, S.measures[cols[i - 1]].format, true) })); });
      tb.appendChild(row);
    });
    t.appendChild(tb);
    box.replaceChildren(t);
  }

  function table(head, body) {
    var t = el("table", { class: "data" });
    var tr = el("tr");
    head.forEach(function (h) { tr.appendChild(el("th", { scope: "col", text: h })); });
    t.appendChild(el("thead", {}, [tr]));
    var tb = el("tbody");
    body.forEach(function (r) {
      var row = el("tr");
      r.forEach(function (v, i) { row.appendChild(el(i === 0 ? "th" : "td", i === 0 ? { scope: "row", text: v } : { text: v })); });
      tb.appendChild(row);
    });
    t.appendChild(tb);
    return t;
  }

  /* ---------- Exportar CSV (datos filtrados) ---------- */
  function downloadCsv() {
    var keys = Object.keys(S.measures);
    var lines = [[UI.csvMonth, T(S.dimensionLabel)].concat(keys.map(function (k) { return T(S.measures[k].label); })).join(LANG === "es" ? ";" : ",")];
    rowsFor(selMonths(), state.segment).forEach(function (r) {
      lines.push([r.m, SL(r.s)].concat(keys.map(function (k) { var n = String(Math.round(r.v[k] * 100) / 100); return LANG === "es" ? n.replace(".", ",") : n; })).join(LANG === "es" ? ";" : ","));
    });
    var blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    var a = el("a", { href: URL.createObjectURL(blob), download: S.slug + "-" + LANG + ".csv" });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ---------- Panel con conmutador gráfico/tabla ---------- */
  function panel(title, subtitle, wide) {
    var chart = el("div", { class: "panel__chart" });
    var tbl = el("div", { class: "panel__table", hidden: "" });
    var toggle = el("button", { type: "button", class: "ghost", "aria-pressed": "false", text: UI.showTable });
    toggle.addEventListener("click", function () {
      var showTable = tbl.hasAttribute("hidden");
      if (showTable) { tbl.removeAttribute("hidden"); chart.setAttribute("hidden", ""); }
      else { chart.removeAttribute("hidden"); tbl.setAttribute("hidden", ""); }
      toggle.textContent = showTable ? UI.showChart : UI.showTable;
      toggle.setAttribute("aria-pressed", String(showTable));
    });
    var p = el("section", { class: "panel" + (wide ? " panel--wide" : "") }, [
      el("header", { class: "panel__head" }, [el("div", {}, [el("h2", { text: T(title) }), el("p", { text: T(subtitle) })]), toggle]),
      chart,
      tbl
    ]);
    return { root: p, chart: chart, table: tbl };
  }

  /* ---------- Montaje ---------- */
  var root = document.getElementById("root");
  var periodLabel = function () {
    var ms = selMonths();
    return mf.format(new Date(ms[0] + "-01T00:00:00Z")) + UI.to + mf.format(new Date(ms[ms.length - 1] + "-01T00:00:00Z"));
  };

  var segSel = el("select", { id: "seg" }, [el("option", { value: "", text: T(S.allLabel) })].concat(S.segments.map(function (s) { return el("option", { value: s, text: SL(s) }); })));
  var perSel = el("select", { id: "per" }, [3, 6, 12].map(function (n) { var o = el("option", { value: String(n), text: UI.lastMonths(n) }); if (n === state.months) o.selected = true; return o; }));
  var csvBtn = el("button", { type: "button", class: "ghost", text: UI.csv });
  csvBtn.addEventListener("click", downloadCsv);

  var kpis = el("div", { class: "kpis" });
  var linePanel = panel(S.line.title, S.line.subtitle, true);
  var barPanel = panel(S.bars.title, S.bars.subtitle, false);
  var detail = panel(S.table.title, S.table.subtitle, false);
  var periodNote = el("p", { class: "period" });

  root.append(
    el("header", { class: "top" }, [
      el("div", {}, [el("p", { class: "client", translate: "no", text: S.client }), el("h1", { text: T(S.title) }), el("p", { class: "lede", text: T(S.description) })]),
      el("p", { class: "demo-badge", text: UI.demo })
    ]),
    el("div", { class: "controls" }, [
      el("label", { for: "seg", text: T(S.dimensionLabel) }), segSel,
      el("label", { for: "per", text: UI.period }), perSel,
      csvBtn
    ]),
    periodNote,
    kpis,
    el("div", { class: "panels" }, [linePanel.root, barPanel.root, detail.root]),
    el("footer", { class: "foot", text: UI.source + T(S.source) + UI.cutoff + new Intl.DateTimeFormat(LOC, { dateStyle: "long", timeZone: "UTC" }).format(new Date(S.dataAsOf + "T00:00:00Z")) + "." }),
    tip
  );
  var detailBox = detail.chart;
  detail.root.querySelector(".ghost").remove();

  function update() {
    var all = T(S.allLabel);
    periodNote.textContent = UI.showing + (state.segment ? SL(state.segment) : all.charAt(0).toLowerCase() + all.slice(1)) + UI.ofRange + periodLabel() + ".";
    renderKpis(kpis);
    renderLine(linePanel.chart, linePanel.table);
    renderBars(barPanel.chart, barPanel.table);
    renderDetail(detailBox);
  }
  segSel.addEventListener("change", function () { state.segment = segSel.value; update(); });
  perSel.addEventListener("change", function () { state.months = Number(perSel.value); update(); });
  update();
  var lastW = window.innerWidth, rt;
  window.addEventListener("resize", function () {
    if (window.innerWidth === lastW) return;
    lastW = window.innerWidth;
    clearTimeout(rt);
    rt = setTimeout(function () { renderLine(linePanel.chart, linePanel.table); }, 120);
  });
})();
