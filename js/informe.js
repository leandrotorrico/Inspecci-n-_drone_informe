/* Informe PDF (sección 3.6.4), capa GeoJSON y CSV de hallazgos. */
"use strict";

const Informe = (() => {
  const VERSION = "1.0.0";
  const COL = { 1: [198, 40, 40], 2: [239, 108, 0], 3: [249, 168, 37], 4: [30, 136, 229], ok: [46, 125, 50], gris: [138, 150, 163] };
  const AZUL = [13, 42, 74];
  const f = (v, d = 1) => (v == null || isNaN(v)) ? "—" : (Math.abs(v) < 0.5 * 10 ** -d ? 0 : Number(v)).toLocaleString("es-BO", { minimumFractionDigits: d, maximumFractionDigits: d });

  // ---------- Recortes de imagen con la caja marcada ----------
  async function recortes(h, lado = 400) {
    const c = h.cap;
    const img = await Analisis.asegurarRgb(c);
    const ter = c.ter;
    const sx = img && ter ? img.width / ter.ancho : 1, sy = img && ter ? img.height / ter.alto : 1;
    let cajaIr, cajaRgb;
    if (h.tipo === "termico") {
      cajaIr = h.med.comp.caja;
      cajaRgb = { x: cajaIr.x * sx, y: cajaIr.y * sy, w: cajaIr.w * sx, h: cajaIr.h * sy };
    } else {
      cajaRgb = h.def.caja || (img ? { x: img.width * 0.4, y: img.height * 0.4, w: img.width * 0.2, h: img.height * 0.2 } : null);
      cajaIr = cajaRgb && ter ? { x: cajaRgb.x / sx, y: cajaRgb.y / sy, w: cajaRgb.w / sx, h: cajaRgb.h / sy } : null;
    }
    const color = `rgb(${(COL[h.val?.prioridad] || COL.ok).join(",")})`;
    const out = {};
    if (img && cajaRgb) out.rgb = recortar(img, img.width, img.height, cajaRgb, lado, color, "image/jpeg");
    if (ter && cajaIr) out.ir = recortar(Termico.colorear(ter), ter.ancho, ter.alto, cajaIr, lado, color, "image/jpeg");
    return out;
  }

  function recortar(fuente, W, H, k, lado, color, tipo) {
    // ventana de contexto 4:3 alrededor de la caja
    let w = Math.max(k.w * 4, W * 0.28), h = w * 0.75;
    if (h < k.h * 3) { h = k.h * 3; w = h / 0.75; }
    w = Math.min(w, W); h = Math.min(h, H);
    const x = Math.max(0, Math.min(W - w, k.x + k.w / 2 - w / 2)), y = Math.max(0, Math.min(H - h, k.y + k.h / 2 - h / 2));
    const cv = document.createElement("canvas");
    cv.width = lado; cv.height = Math.round(lado * h / w);
    const g = cv.getContext("2d");
    g.imageSmoothingEnabled = true;
    g.drawImage(fuente, x, y, w, h, 0, 0, cv.width, cv.height);
    const e = cv.width / w;
    g.strokeStyle = color; g.lineWidth = 3;
    g.strokeRect((k.x - x) * e - 3, (k.y - y) * e - 3, k.w * e + 6, k.h * e + 6);
    return cv.toDataURL(tipo, 0.88);
  }

  // ---------- Mapa del tramo para el PDF ----------
  async function mapaTramo(postes, W = 1100, H = 520) {
    const pts = postes.filter(p => p.lat != null);
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const g = cv.getContext("2d");
    g.fillStyle = "#eef1f4"; g.fillRect(0, 0, W, H);
    if (!pts.length) return { url: cv.toDataURL("image/png"), conTeselas: false };
    const merc = (lat, lon, z) => {
      const s = 256 * 2 ** z, r = lat * Math.PI / 180;
      return { x: (lon + 180) / 360 * s, y: (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * s };
    };
    let z = 19, a, b;
    for (; z > 3; z--) {
      const xs = pts.map(p => merc(p.lat, p.lon, z));
      a = { x: Math.min(...xs.map(q => q.x)), y: Math.min(...xs.map(q => q.y)) };
      b = { x: Math.max(...xs.map(q => q.x)), y: Math.max(...xs.map(q => q.y)) };
      if (b.x - a.x < W * 0.8 && b.y - a.y < H * 0.7) break;
    }
    const cx = (a.x + b.x) / 2 - W / 2, cy = (a.y + b.y) / 2 - H / 2;
    let conTeselas = false;
    try {
      const tiles = [];
      for (let tx = Math.floor(cx / 256); tx <= Math.floor((cx + W) / 256); tx++)
        for (let ty = Math.floor(cy / 256); ty <= Math.floor((cy + H) / 256); ty++) tiles.push([tx, ty]);
      const imgs = await Promise.race([
        Promise.all(tiles.map(([tx, ty]) => new Promise((res, rej) => {
          const im = new Image(); im.crossOrigin = "anonymous";
          im.onload = () => res([im, tx, ty]); im.onerror = rej;
          im.src = `https://tile.openstreetmap.org/${z}/${tx}/${ty}.png`;
        }))),
        new Promise((_, rej) => setTimeout(() => rej(new Error("tiempo")), 8000)),
      ]);
      imgs.forEach(([im, tx, ty]) => g.drawImage(im, tx * 256 - cx, ty * 256 - cy));
      g.getImageData(0, 0, 1, 1);            // falla si el lienzo quedó contaminado
      conTeselas = true;
    } catch {
      g.fillStyle = "#eef1f4"; g.fillRect(0, 0, W, H);
    }
    const P = pts.map(p => { const m = merc(p.lat, p.lon, z); return { ...p, x: m.x - cx, y: m.y - cy }; });
    g.strokeStyle = "#333"; g.lineWidth = 3; g.setLineDash([8, 6]);
    g.beginPath(); P.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)); g.stroke(); g.setLineDash([]);
    P.forEach(p => {
      const col = !p.validas ? COL.gris : p.prioridad ? COL[p.prioridad] : COL.ok;
      g.beginPath(); g.arc(p.x, p.y, 13, 0, 2 * Math.PI);
      g.fillStyle = `rgb(${col.join(",")})`; g.fill(); g.lineWidth = 3; g.strokeStyle = "#fff"; g.stroke();
      g.fillStyle = "#fff"; g.font = "bold 14px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(String(p.n), p.x, p.y + 1);
    });
    // escala gráfica
    const mPorPx = 156543.03 * Math.cos(pts[0].lat * Math.PI / 180) / 2 ** z;
    const L = [10, 20, 50, 100, 200, 500, 1000].find(l => l / mPorPx > 90) || 1000;
    g.fillStyle = "rgba(255,255,255,.85)"; g.fillRect(14, H - 40, L / mPorPx + 60, 28);
    g.fillStyle = "#222"; g.fillRect(22, H - 22, L / mPorPx, 4);
    g.font = "13px sans-serif"; g.textAlign = "left"; g.textBaseline = "alphabetic";
    g.fillText(`${L} m`, 28 + L / mPorPx, H - 17);
    if (conTeselas) { g.font = "11px sans-serif"; g.fillStyle = "rgba(255,255,255,.85)"; g.fillRect(W - 128, H - 18, 128, 18); g.fillStyle = "#333"; g.fillText("© OpenStreetMap", W - 122, H - 5); }
    return { url: cv.toDataURL("image/jpeg", 0.9), conTeselas };
  }

  // ---------- PDF ----------
  async function pdf(est) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const autoTable = window.jspdf_autotable?.autoTable || window.jspdf_autotable?.default || window.autoTable || ((d, o) => d.autoTable(o));
    let fuente = "helvetica";
    if (window.FUENTES_PDF) {
      doc.addFileToVFS("DejaVuSans.ttf", FUENTES_PDF["DejaVuSans"]);
      doc.addFont("DejaVuSans.ttf", "DejaVu", "normal");
      doc.addFileToVFS("DejaVuSans-Bold.ttf", FUENTES_PDF["DejaVuSans-Bold"]);
      doc.addFont("DejaVuSans-Bold.ttf", "DejaVu", "bold");
      fuente = "DejaVu";
    }
    const DT = fuente === "DejaVu" ? "ΔT" : "Dif. T";
    const M = 15, AN = 210 - 2 * M;
    const mi = est.mision;
    const estilos = { font: fuente, fontSize: 8.5, cellPadding: 1.6, lineColor: [210, 215, 222], lineWidth: 0.1 };
    const cab = { fillColor: AZUL, textColor: 255, fontStyle: "bold" };
    doc.setFont(fuente, "normal");

    const titulo = (t, y = 22) => {
      doc.setFont(fuente, "bold"); doc.setFontSize(14); doc.setTextColor(...AZUL);
      doc.text(t, M, y);
      doc.setDrawColor(...AZUL); doc.setLineWidth(0.5); doc.line(M, y + 2, 210 - M, y + 2);
      doc.setFont(fuente, "normal"); doc.setTextColor(30);
      return y + 9;
    };
    const parrafo = (t, y, tam = 9.5) => {
      doc.setFont(fuente, "normal"); doc.setFontSize(tam); doc.setTextColor(40);
      const l = doc.splitTextToSize(t, AN);
      doc.text(l, M, y);
      return y + l.length * tam * 0.42 + 2;
    };
    const ultimaY = () => doc.lastAutoTable.finalY;
    const vivos = est.hallazgos.filter(h => h.val.estado !== "descartado");
    const conteo = { 1: 0, 2: 0, 3: 0, 4: 0 };
    vivos.forEach(h => conteo[h.val.prioridad]++);
    const ld = est.carga;
    const cargaTxt = ld.relacion != null ? `${f(mi.corriente_medida_a, 0)} A de ${f(mi.corriente_nominal_a, 0)} A nominales (${f(ld.relacion * 100, 0)} %)` : "No informada";

    // --- Portada ---
    doc.setFillColor(...AZUL); doc.rect(0, 0, 210, 70, "F");
    doc.setTextColor(255); doc.setFont(fuente, "bold"); doc.setFontSize(21);
    doc.text(doc.splitTextToSize("Informe de inspección visual y termográfica", AN), M, 30);
    doc.setFont(fuente, "normal"); doc.setFontSize(11.5);
    doc.text("Red de distribución de media tensión · Inspección con dron autónomo", M, 52);
    doc.text(mi.tramo || "Tramo sin nombre", M, 60);
    autoTable(doc, {
      startY: 82, theme: "plain", styles: { ...estilos, fontSize: 10.5, cellPadding: 2.2 },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 62, textColor: AZUL } },
      body: [
        ["Tramo", mi.tramo || "—"], ["Alimentador", mi.alimentador || "—"], ["Fecha de inspección", mi.fecha || "—"],
        ["ID de inspección", mi.inspeccion_id || "—"], ["Operador (piloto)", mi.operador || "—"],
        ["Técnico validador", mi.tecnico_validador || "—"], ["Condiciones meteorológicas", mi.condiciones || "—"],
        ["Carga del alimentador", cargaTxt], ["Temperatura del aire", mi.temperatura_aire_c !== "" ? `${f(mi.temperatura_aire_c)} °C` : "—"],
        ["Aeronave", mi.aeronave || "Dron autónomo con ArduPilot"], ["Cámara", mi.camara || "—"],
        ["Postes inspeccionados", `${est.postes.filter(p => p.validas).length} de ${est.postes.length}`],
        ["Hallazgos validados", `${vivos.length} (P1: ${conteo[1]} · P2: ${conteo[2]} · P3: ${conteo[3]} · P4: ${conteo[4]})`],
      ],
    });
    let y = ultimaY() + 8;
    y = parrafo(`Este informe se generó automáticamente a partir de las imágenes RGB y térmicas radiométricas capturadas por el dron. La temperatura de cada componente es el percentil 99 dentro de su caja en la imagen térmica. La severidad se evalúa con el ${DT} entre componentes equivalentes de la misma imagen (por ejemplo, el conector de una fase frente a los de las otras dos), lo que cancela el calentamiento solar uniforme, el error de emisividad y la exactitud absoluta de la cámara. El ${DT} se normaliza a la corriente nominal con ${DT}c = ${DT} · (Inom / I)² y se clasifica con los criterios de ANSI/NETA MTS (tabla 100.18).`, y);
    const pend = est.hallazgos.filter(h => h.val.estado === "propuesto").length;
    if (pend) {
      doc.setTextColor(...COL[1]);
      parrafo(`Atención: ${pend} hallazgo(s) figuran como «pendiente de validación» porque el técnico no los confirmó antes de generar el informe.`, y);
    }

    // --- Resumen ejecutivo ---
    doc.addPage();
    y = titulo("1. Resumen ejecutivo");
    autoTable(doc, {
      startY: y, styles: estilos, headStyles: cab, margin: { left: M, right: M },
      head: [["Prioridad", "Hallazgos", "Acción recomendada"]],
      body: [1, 2, 3, 4].map(p => [String(p), String(conteo[p]), Analisis.ACCIONES[p]]),
      columnStyles: { 0: { cellWidth: 22, halign: "center", fontStyle: "bold" }, 1: { cellWidth: 22, halign: "center" } },
      didParseCell: d => { if (d.section === "body" && d.column.index === 0) { d.cell.styles.fillColor = COL[d.row.index + 1]; d.cell.styles.textColor = d.row.index === 2 ? 30 : 255; } },
    });
    y = ultimaY() + 6;
    const mp = await mapaTramo(est.postes);
    const hMapa = AN * 520 / 1100;
    doc.addImage(mp.url, "JPEG", M, y, AN, hMapa);
    y += hMapa + 4;
    doc.setFontSize(8); doc.setTextColor(90);
    doc.text("Mapa del tramo. Color de cada poste según su prioridad más alta: rojo P1, naranja P2, amarillo P3, azul P4, verde sin hallazgos, gris captura no válida.", M, y, { maxWidth: AN });
    y += 8;
    autoTable(doc, {
      startY: y, styles: estilos, headStyles: cab, margin: { left: M, right: M },
      head: [["N.°", "Poste", "Latitud", "Longitud", "Capturas válidas", "Hallazgos", "Prioridad máx."]],
      body: est.postes.map(p => [p.n, p.id, f(p.lat, 7), f(p.lon, 7), `${p.validas}/${p.capturas.length}`, p.hallazgos.length,
        !p.validas ? "No válida" : p.prioridad ? String(p.prioridad) : "Sin hallazgos"]),
      didParseCell: d => {
        if (d.section !== "body" || d.column.index !== 6) return;
        const p = est.postes[d.row.index];
        const col = !p.validas ? COL.gris : p.prioridad ? COL[p.prioridad] : COL.ok;
        d.cell.styles.fillColor = col; d.cell.styles.textColor = p.prioridad === 3 ? 30 : 255; d.cell.styles.fontStyle = "bold";
      },
    });

    // --- Fichas por hallazgo ---
    doc.addPage();
    y = titulo("2. Fichas de hallazgos");
    if (!vivos.length) y = parrafo("No se registraron hallazgos en el tramo.", y);
    for (const h of vivos) {
      const alto = 118;
      if (y + alto > 285) { doc.addPage(); y = 20; }
      const col = COL[h.val.prioridad];
      doc.setFillColor(...col); doc.rect(M, y, AN, 8, "F");
      doc.setTextColor(h.val.prioridad === 3 ? 30 : 255); doc.setFont(fuente, "bold"); doc.setFontSize(10.5);
      doc.text(`Prioridad ${h.val.prioridad} · Poste ${h.cap.n} (${h.cap.poste_id}) · ${h.titulo}`, M + 2.5, y + 5.6);
      if (h.val.estado === "propuesto") { doc.setFontSize(8); doc.text("PENDIENTE DE VALIDACIÓN", 210 - M - 2.5, y + 5.6, { align: "right" }); }
      y += 10;
      const r = await recortes(h, 520);
      const wI = (AN - 4) / 2, hI = wI * 0.75;
      if (r.rgb) doc.addImage(r.rgb, "JPEG", M, y, wI, hI);
      if (r.ir) doc.addImage(r.ir, "JPEG", M + wI + 4, y, wI, hI);
      doc.setFont(fuente, "normal"); doc.setFontSize(7.5); doc.setTextColor(90);
      doc.text("Imagen visible", M, y + hI + 3.5);
      doc.text("Imagen térmica", M + wI + 4, y + hI + 3.5);
      y += hI + 5;
      const m = h.med;
      const filas = [
        ["Coordenadas RTK", `${f(h.cap.lat, 7)}, ${f(h.cap.lon, 7)}`, "Posición de captura", `P${h.cap.posicion} · ${h.cap.timestamp || "—"}`],
        ["Componente", h.tipo === "termico" ? Analisis.nombre(m.comp.componente) + (m.comp.fase !== "-" ? ` · fase ${m.comp.fase}` : "") : "—", "Tipo de anomalía", h.tipo === "termico" ? "Punto caliente" : h.titulo],
      ];
      if (h.tipo === "termico") {
        filas.push(
          ["Temperatura máx. (P99)", `${f(m.T)} °C`, "Referencia", `${f(m.Tref)} °C (${m.criterio === "fases" ? "otras fases" : "aire"})`],
          [`${DT} medido`, `${f(m.dt)} °C`, `${DT} corregido por carga`, `${f(m.dtc)} °C`],
        );
      } else {
        filas.push(["Confianza del detector", h.def.confianza != null ? `${f(h.def.confianza * 100, 0)} %` : "—", "Origen", "Detector de defectos visibles"]);
      }
      filas.push(["Acción recomendada", Analisis.ACCIONES[h.val.prioridad], "Validado por", h.val.estado === "confirmado" ? (mi.tecnico_validador || "Técnico validador") : "Pendiente"]);
      if (h.nota) filas.push(["Observación", { content: h.nota, colSpan: 3 }]);
      autoTable(doc, {
        startY: y, theme: "grid", styles: { ...estilos, fontSize: 8 }, margin: { left: M, right: M },
        columnStyles: { 0: { fontStyle: "bold", cellWidth: 38, fillColor: [240, 243, 246] }, 2: { fontStyle: "bold", cellWidth: 38, fillColor: [240, 243, 246] } },
        body: filas,
      });
      y = ultimaY() + 8;
    }

    // --- Postes sin hallazgos y capturas no válidas ---
    doc.addPage();
    y = titulo("3. Postes sin hallazgos y capturas no válidas");
    const sin = est.postes.filter(p => p.validas && !p.hallazgos.length);
    autoTable(doc, {
      startY: y, styles: estilos, headStyles: cab, margin: { left: M, right: M },
      head: [["N.°", "Poste", "Coordenadas", "Componentes medidos", "Resultado"]],
      body: sin.length ? sin.map(p => {
        const n = est.mediciones.filter(m => m.cap.poste_id === p.id && m.valida).length;
        return [p.n, p.id, `${f(p.lat, 7)}, ${f(p.lon, 7)}`, n, "Sin anomalías"];
      }) : [["—", "Todos los postes válidos tienen hallazgos", "", "", ""]],
    });
    y = ultimaY() + 8;
    const malas = est.capturas.filter(c => !c.valida || !c.ter);
    doc.setFont(fuente, "bold"); doc.setFontSize(10.5); doc.setTextColor(...AZUL);
    doc.text("Capturas no válidas", M, y); y += 3;
    autoTable(doc, {
      startY: y, styles: estilos, headStyles: cab, margin: { left: M, right: M },
      head: [["N.°", "Poste", "Posición", "Archivo", "Causa registrada"]],
      body: malas.length ? malas.map(c => [c.n, c.poste_id, `P${c.posicion}`, c.ir?.nombre || c.rgb?.nombre || "—",
        (c.fallos.join(", ") || c.errorTer || "Sin imagen térmica").replace(/_/g, " ")]) : [["—", "No hubo capturas no válidas", "", "", ""]],
    });
    y = ultimaY() + 6;
    // Comparación entre fases vs. aire: casos donde el sol habría generado una falsa alarma
    const falsas = est.mediciones.filter(m => m.valida && m.criterio === "fases" && !m.prioridad && m.prioridadSiAire);
    const solares = falsas.filter(m => m.prioridadSiAire <= 2);
    if (falsas.length) {
      y = parrafo(`Calentamiento solar uniforme. ${falsas.length} componentes están por encima de la temperatura del aire pero a la misma temperatura que sus pares de las otras fases, por lo que no se consideran fallas. Si se hubieran comparado contra el aire, todos habrían sido marcados como anomalías.${solares.length ? " La tabla muestra los que habrían recibido prioridad 1 o 2:" : ""}`, y, 8.5);
    }
    if (solares.length) {
      autoTable(doc, {
        startY: y, styles: estilos, headStyles: cab, margin: { left: M, right: M },
        head: [["Poste", "Componente", "Fase", "T (P99)", `${DT} entre fases`, `${DT} contra el aire`, "Prioridad si se usara el aire"]],
        body: solares.map(m => [`${m.cap.n}. ${m.cap.poste_id}`, Analisis.nombre(m.comp.componente), m.comp.fase, `${f(m.T)} °C`, `${f(m.dt)} °C`, `${f(m.dtAire)} °C`, `${m.prioridadSiAire} (descartada)`]),
      });
    }

    // --- Anexo ---
    doc.addPage();
    y = titulo("Anexo. Parámetros y criterios");
    const r0 = est.capturas.find(c => c.radiometria && Object.keys(c.radiometria).length)?.radiometria || {};
    const g0 = est.capturas.find(c => c.geometria && Object.keys(c.geometria).length)?.geometria || {};
    const formatos = [...new Set(est.capturas.filter(c => c.ter).map(c => c.ter.formato))].join(", ");
    autoTable(doc, {
      startY: y, theme: "grid", styles: estilos, margin: { left: M, right: M },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 70, fillColor: [240, 243, 246] } },
      body: [
        ["Emisividad", f(mi.emisividad || r0.emisividad, 2)],
        ["Temperatura reflejada", r0.temperatura_reflejada_c != null ? `${f(r0.temperatura_reflejada_c)} °C` : "—"],
        ["Temperatura del aire", mi.temperatura_aire_c !== "" ? `${f(mi.temperatura_aire_c)} °C` : "—"],
        ["Humedad relativa", r0.humedad_rel_pct != null ? `${f(r0.humedad_rel_pct, 0)} %` : (mi.humedad_rel_pct ? `${mi.humedad_rel_pct} %` : "—")],
        ["Distancia de captura", g0.distancia_oblicua_m != null ? `${f(g0.distancia_oblicua_m, 2)} m` : "—"],
        ["GSD térmico", g0.gsd_termico_mm != null ? `${f(g0.gsd_termico_mm, 2)} mm/px` : "—"],
        ["Formato térmico", formatos || "—"],
        ["Temperatura del componente", "Percentil 99 dentro de la caja; se descartan cajas menores que 3 × 3 píxeles (R-05)"],
        ["Normalización por carga", ld.normaliza ? `${DT}c = ${DT} · (Inom / I)² = ${DT} × ${f(ld.factor, 2)}` : `No aplicada (${ld.motivo})`],
        ["Modelo de detección", mi.modelo_deteccion || "—"],
        ["Programa", `Generador web de informes v${VERSION}`],
        ["Fecha de generación", new Date().toLocaleString("es-BO")],
      ],
    });
    y = ultimaY() + 8;
    doc.setFont(fuente, "bold"); doc.setFontSize(10.5); doc.setTextColor(...AZUL);
    doc.text("Criterios de severidad por diferencia de temperatura (NETA MTS, tabla 100.18)", M, y); y += 3;
    autoTable(doc, {
      startY: y, styles: estilos, headStyles: cab, margin: { left: M, right: M },
      head: [["Prioridad", `${DT} entre componentes similares`, `${DT} respecto al aire`, "Acción"]],
      body: [["4", "1 a 3 °C", "1 a 10 °C", Analisis.ACCIONES[4]], ["3", "4 a 15 °C", "11 a 20 °C", Analisis.ACCIONES[3]],
        ["2", "—", "21 a 40 °C", Analisis.ACCIONES[2]], ["1", "> 15 °C", "> 40 °C", Analisis.ACCIONES[1]]],
    });
    y = ultimaY() + 6;
    parrafo("Si la carga del alimentador es menor que el 30 % de la nominal, el ΔT no se normaliza (amplificaría el ruido) y el hallazgo se marca «repetir con mayor carga». La comparación con el aire ambiente solo se usa cuando el componente no tiene un par equivalente en la misma imagen, porque es sensible a la radiación solar.".replace(/ΔT/g, DT), y, 8.5);

    // Pie de página
    const n = doc.getNumberOfPages();
    for (let i = 2; i <= n; i++) {
      doc.setPage(i);
      doc.setFont(fuente, "normal"); doc.setFontSize(7.5); doc.setTextColor(120);
      doc.text(`${mi.inspeccion_id || "Informe de inspección"} · ${mi.tramo || ""}`, M, 290);
      doc.text(`Página ${i} de ${n}`, 210 - M, 290, { align: "right" });
    }
    const nombre = `Informe_${(mi.inspeccion_id || "inspeccion").replace(/[^\w-]+/g, "_")}_${mi.fecha || ""}.pdf`;
    doc.save(nombre);
    return doc;
  }

  // ---------- GeoJSON y CSV ----------
  function bajar(nombre, texto, tipo) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([texto], { type: tipo }));
    a.download = nombre; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function filasHallazgos(est) {
    return est.hallazgos.filter(h => h.val.estado !== "descartado").map(h => ({
      poste_id: h.cap.poste_id, orden: h.cap.n, latitud: h.cap.lat, longitud: h.cap.lon, posicion_captura: h.cap.posicion,
      tipo: h.tipo === "termico" ? "Punto caliente" : "Defecto visible",
      componente: h.tipo === "termico" ? h.med.comp.componente : h.def.clase,
      fase: h.tipo === "termico" ? h.med.comp.fase : "",
      t_max_c: h.tipo === "termico" ? +h.med.T.toFixed(2) : null,
      t_ref_c: h.tipo === "termico" ? +h.med.Tref.toFixed(2) : null,
      dt_c: h.tipo === "termico" ? +h.med.dt.toFixed(2) : null,
      dt_corregido_c: h.tipo === "termico" ? +h.med.dtc.toFixed(2) : null,
      criterio: h.tipo === "termico" ? h.med.criterio : "visual",
      prioridad: h.val.prioridad, accion: Analisis.ACCIONES[h.val.prioridad], estado: h.val.estado,
      imagen_rgb: h.cap.rgb?.nombre || "", imagen_termica: h.cap.ir?.nombre || "",
    }));
  }

  function geojson(est) {
    const fc = {
      type: "FeatureCollection",
      name: est.mision.inspeccion_id || "inspeccion",
      features: [
        ...est.postes.filter(p => p.lat != null).map(p => ({
          type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] },
          properties: { capa: "poste", poste_id: p.id, orden: p.n, prioridad_max: p.prioridad, hallazgos: p.hallazgos.length, capturas_validas: p.validas },
        })),
        ...filasHallazgos(est).filter(h => h.latitud != null).map(h => ({
          type: "Feature", geometry: { type: "Point", coordinates: [h.longitud, h.latitud] }, properties: { capa: "hallazgo", ...h },
        })),
      ],
    };
    bajar(`${fc.name}.geojson`, JSON.stringify(fc, null, 2), "application/geo+json");
  }

  function csv(est) {
    const filas = filasHallazgos(est);
    const cols = Object.keys(filas[0] || { poste_id: "" });
    const q = v => v == null ? "" : /[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    bajar(`hallazgos_${est.mision.inspeccion_id || "inspeccion"}.csv`, "﻿" + [cols.join(","), ...filas.map(r => cols.map(c => q(r[c])).join(","))].join("\n"), "text/csv");
  }

  return { recortes, pdf, geojson, csv, mapaTramo };
})();
