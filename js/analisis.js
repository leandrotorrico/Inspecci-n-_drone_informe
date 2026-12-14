/* Análisis térmico con criterios NETA (sección 3.6.3 de la tesis). */
"use strict";

const Analisis = (() => {
  const CARGA_MINIMA = 0.30;        // por debajo no se normaliza: «repetir con mayor carga»
  const LADO_MINIMO_PX = 3;         // R-05: defecto cubierto por al menos 3 × 3 píxeles térmicos
  const PERCENTIL = 99;

  const ACCIONES = {
    1: "Discrepancia mayor; reparar de inmediato",
    2: "Vigilar hasta tomar medidas correctivas",
    3: "Probable deficiencia; reparar cuando sea posible",
    4: "Posible deficiencia; investigar",
  };

  const NOMBRES = {
    conector_empalme: "Conector / empalme", borne_transformador: "Borne de transformador",
    seccionador_fusible: "Seccionador fusible", aislador_polimerico: "Aislador polimérico",
    aislador_porcelana: "Aislador de porcelana", pararrayos: "Pararrayos", transformador: "Transformador",
    conductor: "Conductor", cruceta: "Cruceta", poste: "Poste",
    aislador_roto_fisurado: "Aislador roto o fisurado", flameo: "Flameo", corrosion: "Corrosión",
    fusible_actuado: "Fusible actuado", fuga_aceite: "Fuga de aceite", nido_ave: "Nido de ave",
    vegetacion_invasora: "Vegetación invasora",
  };
  const nombre = k => NOMBRES[k] || String(k).replace(/_/g, " ").replace(/^./, c => c.toUpperCase());

  // Prioridad sugerida para los defectos visibles cuando el CSV no la trae (la confirma el técnico)
  const PRIORIDAD_VISUAL = {
    fusible_actuado: 1, aislador_roto_fisurado: 2, flameo: 2, fuga_aceite: 2,
    corrosion: 3, nido_ave: 3, vegetacion_invasora: 3,
  };

  /** Prioridad NETA para ΔT entre componentes similares. */
  function prioridadFases(dt) {
    if (dt < 1) return null;
    if (dt < 4) return 4;         // 1 a 3 °C (el intervalo 3–4 se asigna a la prioridad menor)
    if (dt <= 15) return 3;
    return 1;
  }
  /** Prioridad NETA para ΔT respecto al aire ambiente. */
  function prioridadAire(dt) {
    if (dt < 1) return null;
    if (dt <= 10) return 4;
    if (dt <= 20) return 3;
    if (dt <= 40) return 2;
    return 1;
  }

  const mediana = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  /** Factor de carga y si se puede normalizar. */
  function carga(mision) {
    const I = parseFloat(mision.corriente_medida_a), In = parseFloat(mision.corriente_nominal_a);
    if (!(I > 0) || !(In > 0)) return { factor: 1, relacion: null, normaliza: false, motivo: "sin datos de corriente" };
    const rel = I / In;
    if (rel < CARGA_MINIMA) return { factor: 1, relacion: rel, normaliza: false, motivo: "repetir con mayor carga" };
    return { factor: (In / I) ** 2, relacion: rel, normaliza: true, motivo: "" };
  }

  async function asegurarTermica(c) {
    if (c.ter !== undefined) return c.ter;
    if (!c.ir) { c.ter = null; c.errorTer = "sin imagen térmica"; return null; }
    try { c.ter = await Termico.decodificar(c.ir.blob, c.ir.nombre); }
    catch (e) { c.ter = null; c.errorTer = e.message; }
    return c.ter;
  }

  async function asegurarRgb(c) {
    if (c.img !== undefined) return c.img;
    if (!c.rgb) { c.img = null; return null; }
    try { c.img = await createImageBitmap(c.rgb.blob); } catch { c.img = null; }
    return c.img;
  }

  /** Recalcula mediciones y hallazgos. Conserva las decisiones del técnico. */
  async function ejecutar(est) {
    const Ta = parseFloat(est.mision.temperatura_aire_c);
    const ld = carga(est.mision);
    est.carga = ld;
    est.mediciones = [];
    const hallazgos = [];

    for (const c of est.capturas) {
      await asegurarTermica(c);
      if (!c.valida || !c.ter) continue;
      const irN = c.ir.nombre.toLowerCase();
      const comps = est.componentes.filter(k => k.archivo.toLowerCase() === irN);
      const med = comps.map(k => {
        const r = Termico.percentilCaja(c.ter, k.caja, PERCENTIL);
        const chica = k.caja.w < LADO_MINIMO_PX || k.caja.h < LADO_MINIMO_PX;
        return { cap: c, comp: k, T: r.p, Tmax: r.max, valida: !chica && r.n > 0, motivo: chica ? "menor que 3 × 3 píxeles (R-05)" : "" };
      });
      // Agrupar por tipo de componente dentro de la misma imagen
      const grupos = {};
      med.filter(m => m.valida).forEach(m => { (grupos[m.comp.componente] ||= []).push(m); });
      for (const m of med) {
        m.dtAire = isNaN(Ta) ? null : m.T - Ta;
        if (!m.valida) continue;
        const pares = grupos[m.comp.componente].filter(o => o !== m);
        if (pares.length) {
          m.criterio = "fases";
          m.Tref = mediana(pares.map(o => o.T));
          m.dt = m.T - m.Tref;
        } else if (!isNaN(Ta)) {
          m.criterio = "aire";
          m.Tref = Ta;
          m.dt = m.T - Ta;
        } else {
          m.criterio = "sin referencia"; m.dt = null;
        }
        if (m.dt != null) {
          m.dtc = Math.max(0, m.dt) * ld.factor;
          m.prioridad = m.criterio === "fases" ? prioridadFases(m.dtc) : prioridadAire(m.dtc);
          // Lo que habría dado comparar contra el aire (para mostrar el efecto del sol)
          m.prioridadSiAire = m.dtAire == null ? null : prioridadAire(Math.max(0, m.dtAire) * ld.factor);
        }
        if (m.prioridad) {
          hallazgos.push({
            id: `T|${c.ir.nombre}|${m.comp.componente}|${m.comp.fase}|${m.comp.caja.x},${m.comp.caja.y}`,
            tipo: "termico", cap: c, med: m,
            titulo: `${nombre(m.comp.componente)}${m.comp.fase !== "-" ? " fase " + m.comp.fase : ""}`,
            anomalia: "Punto caliente",
            prioridadPropuesta: m.prioridad,
            nota: !ld.normaliza && ld.motivo === "repetir con mayor carga" ? "Carga menor que 30 %: repetir con mayor carga" :
              m.criterio === "aire" ? "Sin componente par en la imagen: comparado con el aire (sensible al sol)" : "",
          });
        }
      }
      est.mediciones.push(...med);

      // Defectos visibles
      if (c.rgb) {
        const rgbN = c.rgb.nombre.toLowerCase();
        est.defectos.filter(d => d.archivo.toLowerCase() === rgbN).forEach(d => {
          const p = d.prioridad || PRIORIDAD_VISUAL[d.clase] || 4;
          hallazgos.push({
            id: `V|${c.rgb.nombre}|${d.clase}|${d.caja ? d.caja.x + "," + d.caja.y : ""}`,
            tipo: "visual", cap: c, def: d, titulo: nombre(d.clase), anomalia: "Defecto visible",
            prioridadPropuesta: p, nota: "",
          });
        });
      }
    }

    // Conservar lo que ya validó el técnico
    est.validacion ||= {};
    hallazgos.forEach(h => {
      const v = est.validacion[h.id] || (est.validacion[h.id] = { estado: "propuesto", prioridad: h.prioridadPropuesta });
      h.val = v;
    });
    hallazgos.sort((a, b) => a.val.prioridad - b.val.prioridad || a.cap.n - b.cap.n);
    est.hallazgos = hallazgos;
    est.postes = resumirPostes(est);
    return est;
  }

  function resumirPostes(est) {
    const ids = [...new Set(est.capturas.map(c => c.poste_id))];
    return ids.map(id => {
      const caps = est.capturas.filter(c => c.poste_id === id);
      const hs = est.hallazgos.filter(h => h.cap.poste_id === id && h.val.estado !== "descartado");
      const conGps = caps.filter(c => c.lat != null);
      const prios = hs.map(h => h.val.prioridad);
      return {
        id, n: caps[0].n, capturas: caps,
        lat: conGps.length ? conGps.reduce((s, c) => s + c.lat, 0) / conGps.length : null,
        lon: conGps.length ? conGps.reduce((s, c) => s + c.lon, 0) / conGps.length : null,
        validas: caps.filter(c => c.valida && c.ter).length,
        invalidas: caps.filter(c => !c.valida || !c.ter),
        hallazgos: hs,
        prioridad: prios.length ? Math.min(...prios) : null,
      };
    }).sort((a, b) => a.n - b.n);
  }

  return { ejecutar, carga, nombre, ACCIONES, asegurarRgb, asegurarTermica, prioridadFases, prioridadAire };
})();
