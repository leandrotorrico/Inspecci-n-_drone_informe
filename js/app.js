/* Interfaz de la página. */
"use strict";

const COLOR_P = { 1: "#c62828", 2: "#ef6c00", 3: "#f9a825", 4: "#1e88e5", ok: "#2e7d32", gris: "#8a96a3" };
const $ = s => document.querySelector(s);
const fmt = (v, d = 1) => (v == null || isNaN(v)) ? "—" : (Math.abs(v) < 0.5 * 10 ** -d ? 0 : Number(v)).toLocaleString("es-BO", { minimumFractionDigits: d, maximumFractionDigits: d });
const chip = p => p ? `<span class="chip p${p}">${p}</span>` : `<span class="chip ok">OK</span>`;
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const MISION_POR_DEFECTO = {
  tramo: "", alimentador: "", fecha: new Date().toISOString().slice(0, 10), inspeccion_id: "", operador: "",
  tecnico_validador: "", condiciones: "", corriente_medida_a: "", corriente_nominal_a: "", temperatura_aire_c: "", emisividad: 0.95,
};

let est = null;
let mapa = null, capaPostes = null;
let posteSel = null, capSel = null;

// ---------- Carga ----------
async function cargar(files) {
  const estado = $("#estado-carga");
  estado.classList.remove("error");
  try {
    estado.textContent = "Leyendo archivos…";
    const m = await Carga.expandir(files);
    await iniciar(m);
  } catch (e) {
    console.error(e);
    estado.classList.add("error");
    estado.textContent = "Error al leer los archivos: " + e.message;
  }
}

async function iniciar(mapaArchivos) {
  const estado = $("#estado-carga");
  const datos = await Carga.procesar(mapaArchivos, t => { estado.textContent = t; });
  if (!datos.capturas.length) throw new Error("no se encontraron capturas (registros JSON, capturas.csv o imágenes con GPS)");
  // Completar la misión con los parámetros radiométricos de las capturas
  const r0 = datos.capturas.find(c => c.radiometria?.temperatura_ambiente_c != null)?.radiometria || {};
  const mision = { ...MISION_POR_DEFECTO, ...datos.mision };
  if (mision.temperatura_aire_c === "" && r0.temperatura_ambiente_c != null) mision.temperatura_aire_c = r0.temperatura_ambiente_c;
  if (!datos.mision.emisividad && r0.emisividad) mision.emisividad = r0.emisividad;
  if (!mision.inspeccion_id) mision.inspeccion_id = datos.capturas.find(c => c.inspeccion_id)?.inspeccion_id || "";
  est = { ...datos, mision, validacion: {} };
  estado.textContent = "Analizando las imágenes térmicas…";
  await Analisis.ejecutar(est);
  llenarFormulario();
  document.querySelectorAll(".panel.oculto").forEach(p => p.classList.remove("oculto"));
  $("#btn-pdf").disabled = false;
  const nT = est.capturas.filter(c => c.ter).length;
  estado.textContent = `Se cargaron ${est.capturas.length} capturas de ${est.postes.length} postes (${nT} imágenes térmicas radiométricas, ${est.componentes.length} componentes y ${est.defectos.length} defectos visibles del detector).`;
  const errores = est.capturas.filter(c => c.ir && c.errorTer).map(c => `${c.ir.nombre}: ${c.errorTer}`);
  $("#nota-carga").innerHTML = [...est.avisos, ...errores].map(a => "⚠ " + esc(a)).join("<br>");
  renderTodo();
  seleccionarPoste(est.postes.find(p => p.prioridad === Math.min(...est.postes.map(q => q.prioridad || 9)))?.id || est.postes[0].id);
  $("#sec-resumen").scrollIntoView({ behavior: "smooth" });
}

async function cargarEjemplo() {
  const estado = $("#estado-carga");
  estado.classList.remove("error");
  estado.textContent = "Descargando los datos de ejemplo…";
  try {
    const raiz = "ejemplo/tramo_piloto/";
    const lista = await (await fetch(raiz + "indice.json")).json();
    const m = new Map();
    await Promise.all(lista.map(async n => { const r = await fetch(raiz + n); if (r.ok) m.set(n, await r.blob()); }));
    await iniciar(m);
  } catch (e) {
    console.error(e);
    estado.classList.add("error");
    estado.innerHTML = "No se pudieron descargar los datos de ejemplo. Si abriste la página desde el disco, carga el archivo <code>ejemplo/tramo_piloto_ejemplo.zip</code> con «Elegir archivos o ZIP».";
  }
}

// ---------- Formulario ----------
function llenarFormulario() {
  const f = $("#form-mision");
  for (const el of f.elements) if (el.name) el.value = est.mision[el.name] ?? "";
}
let temporizador = null;
$("#form-mision").addEventListener("input", e => {
  if (!est || !e.target.name) return;
  est.mision[e.target.name] = e.target.value;
  clearTimeout(temporizador);
  temporizador = setTimeout(async () => { await Analisis.ejecutar(est); renderTodo(); }, 300);
});

// ---------- Render ----------
function renderTodo() {
  renderTarjetas();
  renderMapa();
  renderTablaPostes();
  if (posteSel) renderPoste();
  renderHallazgos();
}

function contarPorPrioridad() {
  const c = { 1: 0, 2: 0, 3: 0, 4: 0 };
  est.hallazgos.filter(h => h.val.estado !== "descartado").forEach(h => c[h.val.prioridad]++);
  return c;
}

function renderTarjetas() {
  const c = contarPorPrioridad();
  const validos = est.postes.filter(p => p.validas > 0).length;
  const ld = est.carga;
  $("#tarjetas").innerHTML = `
    <div class="tarjeta"><div class="valor">${validos}/${est.postes.length}</div><div class="etiqueta">Postes inspeccionados</div></div>
    <div class="tarjeta"><div class="valor">${ld.relacion != null ? fmt(ld.relacion * 100, 0) + " %" : "—"}</div><div class="etiqueta">Carga del alimentador${ld.normaliza ? ` · factor ${fmt(ld.factor, 2)}` : ld.motivo ? " · " + ld.motivo : ""}</div></div>
    ${[1, 2, 3, 4].map(p => `<div class="tarjeta p${p}"><div class="valor">${c[p]}</div><div class="etiqueta">Prioridad ${p}</div></div>`).join("")}`;
}

function colorPoste(p) {
  if (!p.validas) return COLOR_P.gris;
  return p.prioridad ? COLOR_P[p.prioridad] : COLOR_P.ok;
}

function renderMapa() {
  const conGps = est.postes.filter(p => p.lat != null);
  if (!mapa) {
    mapa = L.map("mapa", { scrollWheelZoom: false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 20, maxNativeZoom: 19, attribution: "© OpenStreetMap",
    }).addTo(mapa);
  }
  if (capaPostes) capaPostes.remove();
  capaPostes = L.layerGroup().addTo(mapa);
  if (!conGps.length) { mapa.setView([-17.78, -63.18], 13); return; }
  L.polyline(conGps.map(p => [p.lat, p.lon]), { color: "#555", weight: 2, dashArray: "4 4" }).addTo(capaPostes);
  conGps.forEach(p => {
    const m = L.circleMarker([p.lat, p.lon], {
      radius: p.id === posteSel ? 11 : 8, color: "#fff", weight: 2, fillColor: colorPoste(p), fillOpacity: 1,
    }).addTo(capaPostes);
    m.bindTooltip(`${p.n}. ${esc(p.id)}<br>${!p.validas ? "Captura no válida" : p.prioridad ? "Prioridad " + p.prioridad : "Sin hallazgos"}`);
    m.on("click", () => seleccionarPoste(p.id));
  });
  if (!mapa._ajustado) { mapa.fitBounds(L.latLngBounds(conGps.map(p => [p.lat, p.lon])).pad(0.25)); mapa._ajustado = true; }
}

function renderTablaPostes() {
  $("#tabla-postes").innerHTML = `<thead><tr><th>N.°</th><th>Poste</th><th>Coordenadas</th><th>Hallazgos</th><th>Estado</th></tr></thead><tbody>` +
    est.postes.map(p => `<tr class="clic ${p.id === posteSel ? "sel" : ""}" data-id="${esc(p.id)}">
      <td>${p.n}</td><td>${esc(p.id)}</td>
      <td>${p.lat != null ? fmt(p.lat, 6) + ", " + fmt(p.lon, 6) : "—"}</td>
      <td>${p.hallazgos.length}</td>
      <td>${!p.validas ? `<span class="chip gris">No válida</span> <small>${esc(p.invalidas.map(c => c.fallos.join(", ") || c.errorTer || "").join("; "))}</small>` : chip(p.prioridad)}</td></tr>`).join("") + "</tbody>";
  document.querySelectorAll("#tabla-postes tr.clic").forEach(tr => tr.addEventListener("click", () => seleccionarPoste(tr.dataset.id)));
}

function seleccionarPoste(id) {
  posteSel = id;
  const p = est.postes.find(q => q.id === id);
  capSel = p.capturas.find(c => c.valida && c.ter) || p.capturas[0];
  renderTablaPostes();
  renderMapa();
  renderPoste();
}

// ---------- Ficha del poste ----------
async function renderPoste() {
  const p = est.postes.find(q => q.id === posteSel);
  if (!p) return;
  $("#titulo-poste").textContent = `${p.n}. ${p.id}`;
  $("#selector-captura").innerHTML = p.capturas.map((c, i) =>
    `<button class="btn ${c === capSel ? "primario" : ""}" data-i="${i}">Posición P${c.posicion}${c.valida ? "" : " (no válida)"}</button>`).join("");
  document.querySelectorAll("#selector-captura button").forEach(b => b.addEventListener("click", () => { capSel = p.capturas[+b.dataset.i]; renderPoste(); }));
  const c = capSel;
  const img = await Analisis.asegurarRgb(c);
  const ter = c.ter;
  // RGB
  const cvR = $("#cv-rgb"), g = cvR.getContext("2d");
  if (img) { cvR.width = img.width; cvR.height = img.height; g.drawImage(img, 0, 0); }
  else { cvR.width = 640; cvR.height = 480; g.fillStyle = "#222"; g.fillRect(0, 0, 640, 480); }
  // Térmica
  const cvI = $("#cv-ir"), gi = cvI.getContext("2d");
  if (ter) {
    const r = Termico.rango(ter);
    cvI.width = ter.ancho; cvI.height = ter.alto;
    gi.drawImage(Termico.colorear(ter, r), 0, 0);
    $("#escala").style.background = Termico.gradienteCss();
    $("#escala").innerHTML = `<span style="left:0">${fmt(r.min)} °C</span><span style="right:0">${fmt(r.max)} °C</span>`;
  } else {
    cvI.width = 640; cvI.height = 512; gi.fillStyle = "#222"; gi.fillRect(0, 0, 640, 512);
    gi.fillStyle = "#ccc"; gi.font = "20px sans-serif"; gi.fillText(c.errorTer || "Sin imagen térmica", 20, 40);
    $("#escala").innerHTML = "";
  }
  const sx = img && ter ? img.width / ter.ancho : 2, sy = img && ter ? img.height / ter.alto : 2;
  // Cajas
  const meds = est.mediciones.filter(m => m.cap === c);
  meds.forEach(m => {
    const col = m.prioridad ? COLOR_P[m.prioridad] : (m.valida ? "#7CFC00" : "#aaa");
    const k = m.comp.caja;
    caja(gi, k.x, k.y, k.w, k.h, col, `${m.comp.fase !== "-" ? m.comp.fase + " " : ""}${fmt(m.T)}°`, 1);
    caja(g, k.x * sx, k.y * sy, k.w * sx, k.h * sy, col, m.comp.fase !== "-" ? m.comp.fase : "", sx);
  });
  if (c.rgb) est.defectos.filter(d => d.caja && d.archivo.toLowerCase() === c.rgb.nombre.toLowerCase()).forEach(d => {
    caja(g, d.caja.x, d.caja.y, d.caja.w, d.caja.h, "#ff00ff", Analisis.nombre(d.clase), sx);
  });
  if (!c.valida) {
    g.fillStyle = "rgba(0,0,0,.55)"; g.fillRect(0, 0, cvR.width, 60 * sx / 2);
    g.fillStyle = "#fff"; g.font = `${Math.round(18 * sx)}px sans-serif`;
    g.fillText("Captura no válida: " + (c.fallos.join(", ") || "control de calidad"), 12 * sx, 24 * sx);
  }
  // Tabla de componentes
  $("#tabla-componentes").innerHTML = `<thead><tr><th>Componente</th><th>Fase</th><th>T (P99)</th><th>T referencia</th><th>Criterio</th><th>ΔT</th><th>ΔT corregido</th><th>Prioridad</th><th>Si se comparara con el aire</th><th>Origen</th><th></th></tr></thead><tbody>` +
    (meds.length ? meds.map((m, i) => `<tr>
      <td>${esc(Analisis.nombre(m.comp.componente))}</td><td>${esc(m.comp.fase)}</td>
      <td>${fmt(m.T)} °C</td><td>${m.valida ? fmt(m.Tref) + " °C" : "—"}</td>
      <td>${m.valida ? (m.criterio === "fases" ? "Entre fases" : m.criterio === "aire" ? "Aire ambiente" : m.criterio) : esc(m.motivo)}</td>
      <td>${m.valida ? fmt(m.dt) + " °C" : "—"}</td><td>${m.valida ? fmt(m.dtc) + " °C" : "—"}</td>
      <td>${m.valida ? chip(m.prioridad) : "—"}</td>
      <td>${m.valida && m.criterio === "fases" && m.prioridadSiAire ? `<span class="chip p${m.prioridadSiAire}">${m.prioridadSiAire}</span> <small>ΔT aire ${fmt(m.dtAire)} °C</small>` : "—"}</td>
      <td>${m.comp.origen === "manual" ? "Manual" : "Detector"}</td>
      <td>${m.comp.origen === "manual" ? `<button class="btn" data-borrar="${i}">Quitar</button>` : ""}</td></tr>`).join("")
      : `<tr><td colspan="11">${c.valida ? "No hay componentes marcados en esta imagen. Marca uno arrastrando sobre la imagen térmica." : "La captura no superó el control de calidad y no se analiza."}</td></tr>`) + "</tbody>";
  document.querySelectorAll("[data-borrar]").forEach(b => b.addEventListener("click", async () => {
    const m = meds[+b.dataset.borrar];
    est.componentes.splice(est.componentes.indexOf(m.comp), 1);
    await Analisis.ejecutar(est); renderTodo();
  }));
}

function caja(g, x, y, w, h, color, texto, s) {
  g.lineWidth = Math.max(1.5, 1.5 * s);
  g.strokeStyle = color;
  g.strokeRect(x, y, w, h);
  if (texto) {
    g.font = `bold ${Math.round(11 * s)}px sans-serif`;
    const tw = g.measureText(texto).width;
    g.fillStyle = "rgba(0,0,0,.65)";
    g.fillRect(x, y - 14 * s, tw + 6 * s, 14 * s);
    g.fillStyle = "#fff";
    g.fillText(texto, x + 3 * s, y - 3 * s);
  }
}

// Lectura de temperatura y marcado manual sobre la imagen térmica
(() => {
  const cv = $("#cv-ir");
  let ini = null;
  const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
  cv.addEventListener("mousemove", e => {
    const ter = capSel?.ter; if (!ter) return;
    const p = pos(e), x = Math.floor(p.x), y = Math.floor(p.y);
    if (x >= 0 && y >= 0 && x < ter.ancho && y < ter.alto) $("#lectura-temp").textContent = `${fmt(ter.temp[y * ter.ancho + x], 1)} °C`;
    if (ini) {
      renderPosteRapido();
      const g = cv.getContext("2d"); g.setLineDash([4, 3]); g.strokeStyle = "#0ff"; g.lineWidth = 1.5;
      g.strokeRect(ini.x, ini.y, p.x - ini.x, p.y - ini.y); g.setLineDash([]);
    }
  });
  cv.addEventListener("mousedown", e => { if (capSel?.ter && capSel.valida) ini = pos(e); });
  window.addEventListener("mouseup", async e => {
    if (!ini) return;
    const p = pos(e), a = ini; ini = null;
    const x = Math.min(a.x, p.x), y = Math.min(a.y, p.y), w = Math.abs(p.x - a.x), h = Math.abs(p.y - a.y);
    if (w < 1 || h < 1) return;
    est.componentes.push({
      archivo: capSel.ir.nombre, componente: $("#sel-componente").value, fase: $("#sel-fase").value,
      caja: { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }, confianza: null, origen: "manual",
    });
    await Analisis.ejecutar(est); renderTodo();
  });
  let cache = null;
  function renderPosteRapido() {
    if (!cache || cache.cap !== capSel) { cache = { cap: capSel, img: cv.getContext("2d").getImageData(0, 0, cv.width, cv.height) }; }
    cv.getContext("2d").putImageData(cache.img, 0, 0);
  }
  cv.addEventListener("mousedown", () => { cache = null; renderPosteRapido(); });
})();

// ---------- Hallazgos ----------
async function renderHallazgos() {
  const cont = $("#lista-hallazgos");
  if (!est.hallazgos.length) { cont.innerHTML = `<p class="nota">No se encontraron hallazgos térmicos ni defectos visibles.</p>`; return; }
  cont.innerHTML = est.hallazgos.map((h, i) => {
    const m = h.med;
    const datos = h.tipo === "termico" ? `
      <dt>T máx. (P99)</dt><dd>${fmt(m.T)} °C</dd>
      <dt>Referencia</dt><dd>${fmt(m.Tref)} °C (${m.criterio === "fases" ? "mediana de las otras fases" : "aire ambiente"})</dd>
      <dt>ΔT medido</dt><dd>${fmt(m.dt)} °C</dd>
      <dt>ΔT corregido</dt><dd>${fmt(m.dtc)} °C ${est.carga.normaliza ? `(× ${fmt(est.carga.factor, 2)} por carga)` : ""}</dd>` : `
      <dt>Clase</dt><dd>${esc(h.titulo)}</dd>
      <dt>Confianza</dt><dd>${h.def.confianza != null ? fmt(h.def.confianza * 100, 0) + " %" : "—"}</dd>`;
    return `<div class="hallazgo ${h.val.estado}" data-i="${i}">
      <div class="cab"><strong>${chip(h.val.prioridad)} ${esc(h.titulo)}</strong><span class="nota">${h.anomalia}</span></div>
      <div class="imgs"><img data-rgb="${i}" alt="Recorte RGB"><img data-ir="${i}" alt="Recorte térmico"></div>
      <dl><dt>Poste</dt><dd>${h.cap.n}. ${esc(h.cap.poste_id)} · P${h.cap.posicion}</dd>
      <dt>Coordenadas</dt><dd>${fmt(h.cap.lat, 7)}, ${fmt(h.cap.lon, 7)}</dd>${datos}
      <dt>Acción</dt><dd>${Analisis.ACCIONES[h.val.prioridad]}</dd></dl>
      ${h.nota ? `<div class="aviso">${esc(h.nota)}</div>` : ""}
      <div class="controles">
        <label>Prioridad <select data-prio="${i}">${[1, 2, 3, 4].map(p => `<option ${p === h.val.prioridad ? "selected" : ""}>${p}</option>`).join("")}</select></label>
        <button class="btn" data-conf="${i}">${h.val.estado === "confirmado" ? "✔ Confirmado" : "Confirmar"}</button>
        <button class="btn" data-desc="${i}">${h.val.estado === "descartado" ? "Descartado (deshacer)" : "Descartar"}</button>
      </div></div>`;
  }).join("");
  cont.querySelectorAll("[data-prio]").forEach(s => s.addEventListener("change", () => { const h = est.hallazgos[+s.dataset.prio]; h.val.prioridad = +s.value; h.val.estado = "confirmado"; reordenar(); }));
  cont.querySelectorAll("[data-conf]").forEach(b => b.addEventListener("click", () => { est.hallazgos[+b.dataset.conf].val.estado = "confirmado"; reordenar(); }));
  cont.querySelectorAll("[data-desc]").forEach(b => b.addEventListener("click", () => { const v = est.hallazgos[+b.dataset.desc].val; v.estado = v.estado === "descartado" ? "propuesto" : "descartado"; reordenar(); }));
  for (let i = 0; i < est.hallazgos.length; i++) {
    const r = await Informe.recortes(est.hallazgos[i], 360);
    const a = cont.querySelector(`[data-rgb="${i}"]`), b = cont.querySelector(`[data-ir="${i}"]`);
    if (a && r.rgb) a.src = r.rgb;
    if (b && r.ir) b.src = r.ir;
  }
}

async function reordenar() { await Analisis.ejecutar(est); renderTodo(); }

$("#btn-confirmar-todos").addEventListener("click", () => {
  est.hallazgos.forEach(h => { if (h.val.estado === "propuesto") h.val.estado = "confirmado"; });
  reordenar();
});

// ---------- Exportar ----------
async function descargarPdf() {
  const st = $("#estado-pdf");
  const pend = est.hallazgos.filter(h => h.val.estado === "propuesto").length;
  st.classList.remove("error");
  if (pend) {
    st.textContent = `Hay ${pend} hallazgo(s) sin validar. Confírmalos o descártalos en la sección 5; los pendientes saldrán marcados como «pendiente de validación».`;
  } else st.textContent = "";
  try {
    st.textContent += " Generando el PDF…";
    await Informe.pdf(est);
    st.textContent = st.textContent.replace(" Generando el PDF…", " Informe descargado.");
  } catch (e) {
    console.error(e);
    st.classList.add("error");
    st.textContent = "No se pudo generar el PDF: " + e.message;
  }
}
$("#btn-pdf").addEventListener("click", () => { $("#sec-exportar").scrollIntoView({ behavior: "smooth" }); descargarPdf(); });
$("#btn-pdf2").addEventListener("click", descargarPdf);
$("#btn-geojson").addEventListener("click", () => Informe.geojson(est));
$("#btn-csv").addEventListener("click", () => Informe.csv(est));

// ---------- Entradas ----------
$("#in-archivos").addEventListener("change", e => cargar([...e.target.files]));
$("#in-carpeta").addEventListener("change", e => cargar([...e.target.files]));
$("#btn-ejemplo").addEventListener("click", cargarEjemplo);
const zona = $("#zona-carga");
["dragenter", "dragover"].forEach(t => zona.addEventListener(t, e => { e.preventDefault(); zona.classList.add("activa"); }));
["dragleave", "drop"].forEach(t => zona.addEventListener(t, e => { e.preventDefault(); zona.classList.remove("activa"); }));
zona.addEventListener("drop", async e => {
  const items = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  const files = [];
  const leer = ent => new Promise(res => {
    if (ent.isFile) ent.file(f => { files.push(f); res(); }, res);
    else {
      // readEntries entrega los archivos en lotes: leer hasta que venga vacío
      const lector = ent.createReader();
      const lote = () => lector.readEntries(async es => {
        if (!es.length) return res();
        for (const x of es) await leer(x);
        lote();
      }, res);
      lote();
    }
  });
  if (items.length) { for (const it of items) await leer(it); }
  else files.push(...e.dataTransfer.files);
  cargar(files);
});
if (new URLSearchParams(location.search).has("ejemplo")) cargarEjemplo();
