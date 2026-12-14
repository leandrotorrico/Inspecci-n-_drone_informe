/* Lectura de imágenes térmicas radiométricas y utilidades de color. */
"use strict";

const Termico = (() => {
  const KELVIN = 273.15;

  /** Decodifica un archivo térmico y devuelve {ancho, alto, temp: Float32Array (°C), formato}. */
  async function decodificar(blob, nombre) {
    const ext = nombre.toLowerCase().split(".").pop();
    if (ext === "tif" || ext === "tiff") return desdeTiff(await blob.arrayBuffer());
    if (ext === "csv" || ext === "txt") return desdeCsv(await blob.text());
    throw new Error("Formato térmico no radiométrico: " + nombre);
  }

  function desdeTiff(buf) {
    const ifds = UTIF.decode(buf);
    const ifd = ifds.find(i => i.t256) || ifds[0];
    UTIF.decodeImage(buf, ifd, ifds);
    const ancho = ifd.width, alto = ifd.height;
    const bps = ifd.t258 ? ifd.t258[0] : 8;
    const formatoMuestra = ifd.t339 ? ifd.t339[0] : 1;   // 1 entero, 3 flotante
    const n = ancho * alto;
    const temp = new Float32Array(n);
    const dv = new DataView(ifd.data.buffer, ifd.data.byteOffset, ifd.data.byteLength);
    let formato;
    if (bps === 16) {
      // UTIF deja los datos de 16 bits en little endian
      let max = 0;
      for (let i = 0; i < n; i++) { const v = dv.getUint16(i * 2, true); temp[i] = v; if (v > max) max = v; }
      if (max > 15000) {           // Y16 en centésimas de kelvin (Boson, salida lineal en T)
        for (let i = 0; i < n; i++) temp[i] = temp[i] / 100 - KELVIN;
        formato = "TIFF Y16 (0,01 K)";
      } else if (max > 2500) {     // décimas de kelvin
        for (let i = 0; i < n; i++) temp[i] = temp[i] / 10 - KELVIN;
        formato = "TIFF 16 bits (0,1 K)";
      } else {
        throw new Error("TIFF de 16 bits sin escala de temperatura reconocible");
      }
    } else if (bps === 32 && formatoMuestra === 3) {
      for (let i = 0; i < n; i++) temp[i] = dv.getFloat32(i * 4, ifd.isLE);
      if (temp[0] > 200) for (let i = 0; i < n; i++) temp[i] -= KELVIN;
      formato = "TIFF flotante 32 bits";
    } else {
      throw new Error("El TIFF térmico debe ser de 16 bits (Y16) o flotante de 32 bits");
    }
    return { ancho, alto, temp, formato };
  }

  function desdeCsv(texto) {
    const filas = texto.trim().split(/\r?\n/).map(l => l.split(/[;,\t ]+/).filter(Boolean).map(s => parseFloat(s.replace(",", "."))));
    const validas = filas.filter(f => f.length && f.every(v => !isNaN(v)));
    if (!validas.length) throw new Error("CSV térmico vacío");
    const ancho = validas[0].length, alto = validas.length;
    const temp = new Float32Array(ancho * alto);
    validas.forEach((f, y) => f.forEach((v, x) => { temp[y * ancho + x] = v; }));
    return { ancho, alto, temp, formato: "Matriz CSV (°C)" };
  }

  /** Percentil q (0–100) de la temperatura dentro de una caja en píxeles térmicos. */
  function percentilCaja(ter, caja, q = 99) {
    const x0 = Math.max(0, Math.floor(caja.x)), y0 = Math.max(0, Math.floor(caja.y));
    const x1 = Math.min(ter.ancho, Math.ceil(caja.x + caja.w)), y1 = Math.min(ter.alto, Math.ceil(caja.y + caja.h));
    const vals = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) vals.push(ter.temp[y * ter.ancho + x]);
    if (!vals.length) return { p: NaN, max: NaN, n: 0 };
    vals.sort((a, b) => a - b);
    const idx = Math.min(vals.length - 1, Math.max(0, Math.ceil(q / 100 * vals.length) - 1));
    return { p: vals[idx], max: vals[vals.length - 1], n: vals.length };
  }

  function rango(ter) {
    // percentiles 0,5 y 99,9 para que unos pocos píxeles no aplasten el contraste
    const paso = Math.max(1, Math.floor(ter.temp.length / 20000));
    const m = [];
    for (let i = 0; i < ter.temp.length; i += paso) m.push(ter.temp[i]);
    m.sort((a, b) => a - b);
    return { min: m[Math.floor(m.length * 0.005)], max: m[Math.floor(m.length * 0.999)] };
  }

  // Paleta "ironbow" aproximada por puntos de control
  const CONTROL = [
    [0, 0, 0, 10], [0.15, 32, 0, 120], [0.35, 140, 0, 160], [0.55, 220, 50, 60],
    [0.72, 250, 130, 0], [0.88, 255, 210, 40], [1, 255, 255, 230],
  ];
  const LUT = (() => {
    const lut = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let k = 0;
      while (k < CONTROL.length - 2 && t > CONTROL[k + 1][0]) k++;
      const a = CONTROL[k], b = CONTROL[k + 1];
      const u = (t - a[0]) / (b[0] - a[0]);
      for (let c = 0; c < 3; c++) lut[i * 3 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * u;
    }
    return lut;
  })();

  function colorear(ter, r = rango(ter)) {
    const img = new ImageData(ter.ancho, ter.alto);
    const esc = 255 / Math.max(0.1, r.max - r.min);
    for (let i = 0; i < ter.temp.length; i++) {
      const k = Math.max(0, Math.min(255, Math.round((ter.temp[i] - r.min) * esc))) * 3;
      img.data[i * 4] = LUT[k]; img.data[i * 4 + 1] = LUT[k + 1]; img.data[i * 4 + 2] = LUT[k + 2]; img.data[i * 4 + 3] = 255;
    }
    const cv = document.createElement("canvas");
    cv.width = ter.ancho; cv.height = ter.alto;
    cv.getContext("2d").putImageData(img, 0, 0);
    return cv;
  }

  function gradienteCss() {
    return "linear-gradient(90deg," + CONTROL.map(c => `rgb(${c[1]},${c[2]},${c[3]}) ${c[0] * 100}%`).join(",") + ")";
  }

  return { decodificar, percentilCaja, rango, colorear, gradienteCss };
})();
