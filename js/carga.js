/* Carga de archivos: ZIP, carpeta o archivos sueltos. Arma la lista de capturas y de cajas. */
"use strict";

const Carga = (() => {
  const EXT_IMG = /\.(jpe?g|png)$/i;
  const EXT_TERM = /\.(tiff?|csv)$/i;

  const base = n => n.split(/[\\/]/).pop();
  const norm = s => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "_");

  /** Convierte una lista de File (o un ZIP) en un mapa nombre -> Blob. */
  async function expandir(files) {
    const mapa = new Map();
    for (const f of files) {
      if (/\.zip$/i.test(f.name)) {
        const zip = await JSZip.loadAsync(f);
        const ent = Object.values(zip.files).filter(e => !e.dir && !/__MACOSX|\/\._|^\._/.test(e.name));
        for (const e of ent) mapa.set(base(e.name), await e.async("blob"));
      } else {
        mapa.set(base(f.webkitRelativePath || f.name), f);
      }
    }
    return mapa;
  }

  function buscar(mapa, nombre) {
    if (!nombre) return null;
    const b = base(nombre);
    if (mapa.has(b)) return { nombre: b, blob: mapa.get(b) };
    const bl = b.toLowerCase();
    for (const [k, v] of mapa) if (k.toLowerCase() === bl) return { nombre: k, blob: v };
    return null;
  }

  function parseCsv(texto) {
    texto = texto.replace(/^﻿/, "");
    const lineas = texto.split(/\r?\n/).filter(l => l.trim());
    if (!lineas.length) return [];
    const sep = (lineas[0].match(/;/g) || []).length > (lineas[0].match(/,/g) || []).length ? ";" : ",";
    const partir = l => {
      const out = []; let cur = "", q = false;
      for (const ch of l) {
        if (ch === '"') q = !q;
        else if (ch === sep && !q) { out.push(cur); cur = ""; }
        else cur += ch;
      }
      out.push(cur);
      return out.map(s => s.trim());
    };
    const cab = partir(lineas[0]).map(norm);
    return lineas.slice(1).map(l => {
      const v = partir(l), o = {};
      cab.forEach((c, i) => { o[c] = v[i] ?? ""; });
      return o;
    });
  }

  const campo = (o, ...nombres) => { for (const n of nombres) if (o[n] !== undefined && o[n] !== "") return o[n]; return ""; };
  const num = s => { const v = parseFloat(String(s).replace(",", ".")); return isNaN(v) ? null : v; };
  const bool = s => !/^(0|no|false|falso|invalida)$/i.test(String(s).trim());

  function caja(o) {
    return {
      x: num(campo(o, "x", "x_min", "xmin")), y: num(campo(o, "y", "y_min", "ymin")),
      w: num(campo(o, "ancho", "w", "width")), h: num(campo(o, "alto", "h", "height")),
    };
  }

  /** Lee todo y devuelve el estado inicial de la inspección. */
  async function procesar(mapa, progreso = () => {}) {
    const avisos = [];
    let mision = {};
    const capturas = [];
    const componentes = [];
    const defectos = [];

    // 1) JSON: misión y registros por captura
    for (const [nombre, blob] of mapa) {
      if (!/\.json$/i.test(nombre) || /^indice\.json$/i.test(nombre)) continue;
      let j;
      try { j = JSON.parse(await blob.text()); } catch { avisos.push(`No se pudo leer ${nombre}`); continue; }
      if (j && j.poste_id && j.archivos) capturas.push(desdeRegistro(j, mapa, avisos));
      else if (j && typeof j === "object" && !Array.isArray(j)) mision = { ...mision, ...j };
    }

    // 2) CSV
    for (const [nombre, blob] of mapa) {
      if (!/\.csv$/i.test(nombre)) continue;
      const n = nombre.toLowerCase();
      if (n.includes("componente")) {
        for (const o of parseCsv(await blob.text())) {
          const c = caja(o);
          if ([c.x, c.y, c.w, c.h].some(v => v === null)) continue;
          componentes.push({
            archivo: base(campo(o, "archivo_termico", "termico", "archivo_ir", "imagen_termica", "archivo")),
            componente: norm(campo(o, "componente", "clase")) || "componente",
            fase: (campo(o, "fase") || "-").toUpperCase(),
            caja: c, confianza: num(campo(o, "confianza")), origen: "detector",
          });
        }
      } else if (n.includes("defecto")) {
        for (const o of parseCsv(await blob.text())) {
          const c = caja(o);
          defectos.push({
            archivo: base(campo(o, "archivo_rgb", "rgb", "imagen_rgb", "archivo")),
            clase: norm(campo(o, "clase", "defecto")),
            caja: [c.x, c.y, c.w, c.h].some(v => v === null) ? null : c,
            prioridad: num(campo(o, "prioridad")), confianza: num(campo(o, "confianza")),
          });
        }
      } else if (n.includes("captura") && !capturas.length) {
        for (const o of parseCsv(await blob.text())) capturas.push(desdeFilaCsv(o, mapa, avisos));
      }
    }

    // 3) Sin registros: usar el GPS del EXIF de las imágenes RGB
    if (!capturas.length) {
      progreso("Leyendo el GPS de las imágenes…");
      capturas.push(...await desdeExif(mapa, avisos));
    }

    // Orden de los postes a lo largo del tramo
    ordenarPostes(capturas);
    return { mision, capturas, componentes, defectos, avisos };
  }

  function desdeRegistro(j, mapa, avisos) {
    const rgb = buscar(mapa, j.archivos.rgb), ir = buscar(mapa, j.archivos.termico || j.archivos.termica);
    if (!rgb) avisos.push(`Falta la imagen RGB ${j.archivos.rgb}`);
    if (!ir) avisos.push(`Falta la imagen térmica ${j.archivos.termico}`);
    const cal = j.calidad || {};
    return {
      poste_id: j.poste_id, orden: j.orden_en_tramo ?? null, posicion: j.posicion_captura ?? 1,
      lat: j.posicion?.latitud, lon: j.posicion?.longitud, alt: j.posicion?.altitud_elipsoidal_m,
      fijacion: j.posicion?.fijacion || "", timestamp: j.timestamp_utc || "",
      radiometria: j.radiometria || {}, geometria: j.geometria || {}, actitud: j.actitud || {},
      valida: cal.valida !== false, fallos: cal.fallos || [],
      rgb, ir, inspeccion_id: j.inspeccion_id,
    };
  }

  function desdeFilaCsv(o, mapa, avisos) {
    const rgbN = campo(o, "archivo_rgb", "rgb", "imagen_rgb"), irN = campo(o, "archivo_termico", "termico", "imagen_termica");
    const rgb = buscar(mapa, rgbN), ir = buscar(mapa, irN);
    if (rgbN && !rgb) avisos.push(`Falta la imagen RGB ${rgbN}`);
    if (irN && !ir) avisos.push(`Falta la imagen térmica ${irN}`);
    const fallos = campo(o, "fallos", "causa").split(/[|;]/).map(s => s.trim()).filter(Boolean);
    return {
      poste_id: campo(o, "poste_id", "poste"), orden: num(campo(o, "orden", "orden_en_tramo")),
      posicion: num(campo(o, "posicion", "posicion_captura")) ?? 1,
      lat: num(campo(o, "latitud", "lat")), lon: num(campo(o, "longitud", "lon", "lng")), alt: num(campo(o, "altitud", "alt")),
      fijacion: campo(o, "fijacion"), timestamp: campo(o, "timestamp", "fecha_hora"),
      radiometria: {}, geometria: {}, actitud: {},
      valida: campo(o, "valida") === "" ? !fallos.length : bool(campo(o, "valida")), fallos, rgb, ir,
    };
  }

  async function desdeExif(mapa, avisos) {
    const imgs = [...mapa.keys()].filter(n => EXT_IMG.test(n) && !/(_LWIR|_IR|_T)\.\w+$/i.test(n));
    const term = [...mapa.keys()].filter(n => EXT_TERM.test(n) && !/componente|defecto|captura/i.test(n));
    const tallo = n => n.replace(/\.\w+$/, "").replace(/_(RGB|VIS|V|W|LWIR|IR|T)$/i, "").toLowerCase();
    const caps = [];
    for (const n of imgs) {
      let gps = null;
      try { gps = await exifr.gps(mapa.get(n)); } catch { /* sin EXIF */ }
      if (!gps || gps.latitude == null) { avisos.push(`${n} no tiene coordenadas GPS en el EXIF`); continue; }
      const irN = term.find(t => tallo(t) === tallo(n));
      if (!irN) avisos.push(`No se encontró la imagen térmica de ${n}`);
      caps.push({
        poste_id: null, orden: null, posicion: 1, lat: gps.latitude, lon: gps.longitude, alt: null,
        fijacion: "EXIF", timestamp: "", radiometria: {}, geometria: {}, actitud: {}, valida: true, fallos: [],
        rgb: { nombre: n, blob: mapa.get(n) }, ir: irN ? { nombre: irN, blob: mapa.get(irN) } : null,
      });
    }
    // agrupar capturas a menos de 10 m como un mismo poste
    let k = 0;
    for (const c of caps) {
      const cerca = caps.find(o => o.poste_id && distancia(o, c) < 10);
      c.poste_id = cerca ? cerca.poste_id : `Poste ${++k}`;
    }
    return caps;
  }

  function distancia(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const dlat = (b.lat - a.lat) * r, dlon = (b.lon - a.lon) * r * Math.cos(a.lat * r);
    return R * Math.hypot(dlat, dlon);
  }

  function ordenarPostes(capturas) {
    const ids = [...new Set(capturas.map(c => c.poste_id))];
    const cen = ids.map(id => {
      const cs = capturas.filter(c => c.poste_id === id && c.lat != null);
      const orden = capturas.find(c => c.poste_id === id && c.orden != null)?.orden;
      return { id, orden, lat: cs.reduce((s, c) => s + c.lat, 0) / (cs.length || 1), lon: cs.reduce((s, c) => s + c.lon, 0) / (cs.length || 1) };
    });
    if (cen.every(c => c.orden != null)) cen.sort((a, b) => a.orden - b.orden);
    else {
      // proyectar sobre el eje más largo del tramo
      const dlat = Math.max(...cen.map(c => c.lat)) - Math.min(...cen.map(c => c.lat));
      const dlon = (Math.max(...cen.map(c => c.lon)) - Math.min(...cen.map(c => c.lon))) * Math.cos(cen[0].lat * Math.PI / 180);
      cen.sort((a, b) => dlon >= dlat ? a.lon - b.lon : b.lat - a.lat);
    }
    const pos = new Map(cen.map((c, i) => [c.id, i + 1]));
    capturas.forEach(c => { c.n = pos.get(c.poste_id); });
    capturas.sort((a, b) => a.n - b.n || a.posicion - b.posicion);
  }

  return { expandir, procesar, parseCsv, distancia };
})();
