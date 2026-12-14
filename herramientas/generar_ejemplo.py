"""Genera los datos de ejemplo del tramo piloto (7 postes, Av. Transversal).

Las imágenes son escenas sintéticas con geometría y temperaturas conocidas,
como las de la sección 3.7 de la tesis. La imagen térmica se guarda como TIFF
de 16 bits en formato Y16 (centésimas de kelvin), igual que la salida lineal
en temperatura del núcleo Boson del Hadron 640R (sección 3.5.5).

Uso:  python herramientas/generar_ejemplo.py
Requiere: numpy, Pillow
"""
import csv
import io
import json
import math
import os
import zipfile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

RAIZ = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ejemplo")
DATOS = os.path.join(RAIZ, "tramo_piloto")

W_RGB, H_RGB = 1280, 960
W_IR, H_IR = 640, 512
SX, SY = W_IR / W_RGB, H_IR / H_RGB

T_AIRE = 28.5
LAT0, LON0 = -17.7834125, -63.1821458      # base de despegue, frente al poste 4
VANO = 280 / 6                              # m
RUMBO = 90.0                                # la línea va hacia el Este
M_POR_GRADO_LAT = 110_574
M_POR_GRADO_LON = 111_320 * math.cos(math.radians(LAT0))

FASES = {"A": 360, "B": 640, "C": 920}      # x de cada fase en la imagen RGB
Y_CONECTOR = 250

# Escenario de cada poste: calentamiento extra (°C) por fase y defectos visibles
POSTES = [
    dict(n=1, id="POSTE-MT-10K5-0409", extra={}, defectos=[]),
    dict(n=2, id="POSTE-MT-10K5-0410", extra={}, defectos=["nido_ave"]),
    dict(n=3, id="POSTE-MT-10K5-0411", extra={"A": 3.0}, defectos=[]),
    dict(n=4, id="POSTE-MT-10K5-0412", extra={}, defectos=[], trafo=True),
    dict(n=5, id="POSTE-MT-10K5-0413", extra={"C": 8.4}, defectos=[]),
    dict(n=6, id="POSTE-MT-10K5-0414", extra={"B": 1.5}, defectos=["aislador_roto_fisurado"]),
    dict(n=7, id="POSTE-MT-10K5-0415", extra={}, defectos=[], invalida=True),
]


def caja_conector(x):
    return (x - 14, Y_CONECTOR - 14, 28, 28)


def caja_borne(x):
    return (x - 13, 492, 26, 26)


BORNES = {"A": 585, "B": 640, "C": 695}


def dibujar_rgb(p, rng):
    img = Image.new("RGB", (W_RGB, H_RGB))
    d = ImageDraw.Draw(img)
    # fondo: suelo y vereda vistos en oblicuo
    for y in range(H_RGB):
        t = y / H_RGB
        d.line([(0, y), (W_RGB, y)], fill=(int(120 + 40 * t), int(130 + 30 * t), int(110 + 20 * t)))
    d.rectangle([0, 700, W_RGB, 960], fill=(150, 150, 145))           # calle
    for x in range(0, W_RGB, 160):
        d.rectangle([x, 820, x + 80, 832], fill=(235, 235, 220))
    d.polygon([(0, 0), (260, 0), (120, 380), (0, 420)], fill=(70, 120, 60))  # árbol
    # conductores
    for f, x in FASES.items():
        d.line([(x - 70, 0), (x + 90, H_RGB)], fill=(60, 60, 60), width=5)
    # poste, cruceta, aisladores
    d.rectangle([610, 300, 670, 960], fill=(175, 175, 170), outline=(120, 120, 120))
    d.rectangle([300, 330, 980, 360], fill=(160, 160, 160), outline=(110, 110, 110))
    for f, x in FASES.items():
        for k in range(5):
            d.ellipse([x - 20, 262 + k * 13, x + 20, 276 + k * 13], fill=(90, 95, 100))
        d.rectangle([x - 5, 262, x + 5, 330], fill=(80, 85, 90))
        cx, cy, w, h = caja_conector(x)
        d.rectangle([cx, cy, cx + w, cy + h], fill=(185, 185, 190), outline=(90, 90, 90))
    if p.get("trafo"):
        d.rectangle([540, 520, 740, 760], fill=(120, 135, 125), outline=(70, 80, 75), width=3)
        for f, x in BORNES.items():
            d.rectangle([x - 8, 505, x + 8, 520], fill=(200, 200, 190))
            cx, cy, w, h = caja_borne(x)
            d.rectangle([cx, cy, cx + w, cy + 13], fill=(185, 185, 190), outline=(90, 90, 90))
    defectos = []
    if "nido_ave" in p["defectos"]:
        d.ellipse([700, 300, 790, 345], fill=(110, 80, 45))
        for k in range(30):
            a = rng.uniform(0, math.pi)
            d.line([(745, 322), (745 + 50 * math.cos(a), 322 - 25 * math.sin(a))], fill=(90, 65, 35), width=2)
        defectos.append(dict(clase="nido_ave", x=690, y=290, w=110, h=65, prioridad=3))
    if "aislador_roto_fisurado" in p["defectos"]:
        x = FASES["C"]
        d.line([(x - 18, 280), (x + 4, 300), (x - 6, 318)], fill=(240, 240, 240), width=3)
        d.polygon([(x + 10, 300), (x + 22, 296), (x + 20, 312)], fill=(140, 120, 100))
        defectos.append(dict(clase="aislador_roto_fisurado", x=x - 26, y=258, w=52, h=74, prioridad=2))
    img = img.filter(ImageFilter.GaussianBlur(4 if p.get("invalida") else 0.6))
    arr = np.asarray(img).astype(np.int16) + rng.normal(0, 3, (H_RGB, W_RGB, 3)).astype(np.int16)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)), defectos


def rect_ir(caja):
    x, y, w, h = caja
    return int(round(x * SX)), int(round(y * SY)), max(1, int(round(w * SX))), max(1, int(round(h * SY)))


def dibujar_termica(p, rng):
    yy, xx = np.mgrid[0:H_IR, 0:W_IR]
    t = 33.0 + 3.0 * yy / H_IR + rng.normal(0, 0.15, (H_IR, W_IR))       # suelo al sol
    t[int(700 * SY):, :] += 4.0                                            # asfalto
    t[:int(380 * SY), :int(200 * SX)] = 27.0 + rng.normal(0, 0.2, (int(380 * SY), int(200 * SX)))  # árbol

    def rect(x0, y0, x1, y1, val):
        a, b = int(x0 * SX), int(x1 * SX)
        c, e = int(y0 * SY), int(y1 * SY)
        t[c:e, a:b] = val + rng.normal(0, 0.12, (e - c, b - a))

    for f, x in FASES.items():   # conductores
        for y in range(0, H_RGB, 2):
            xc = (x - 70) + 160 * y / H_RGB
            t[int(y * SY), max(0, int((xc - 3) * SX)):int((xc + 3) * SX)] = 31.0
    rect(610, 300, 670, 960, 37.0)          # poste de concreto calentado por el sol
    rect(300, 330, 980, 360, 36.0)          # cruceta
    for f, x in FASES.items():
        rect(x - 20, 262, x + 20, 330, 32.0)
    comps = []
    base_con = 34.0
    for f, x in FASES.items():
        cx, cy, w, h = caja_conector(x)
        rect(cx, cy, cx + w, cy + h, base_con)
        extra = p["extra"].get(f, 0.0)
        if extra:
            ix, iy, iw, ih = rect_ir(caja_conector(x))
            cxp, cyp = ix + iw / 2, iy + ih / 2
            r2 = (xx - cxp) ** 2 + (yy - cyp) ** 2
            t += extra * np.exp(-r2 / (2 * 3.2 ** 2))
        comps.append(dict(componente="conector_empalme", fase=f, caja=rect_ir(caja_conector(x))))
    if p.get("trafo"):
        rect(540, 520, 740, 760, 46.0)      # tanque del transformador al sol
        for f, x in BORNES.items():
            # calentamiento solar uniforme: los tres bornes a ~49 °C, 20 °C sobre el aire
            rect(x - 13, 492, x + 13, 518, 49.0)
            comps.append(dict(componente="borne_transformador", fase=f, caja=rect_ir(caja_borne(x))))
    if "nido_ave" in p["defectos"]:
        rect(700, 300, 790, 345, 35.0)
    if p.get("invalida"):
        k = np.ones(9) / 9                 # desenfoque: la captura no pasa el control de calidad
        t = np.apply_along_axis(lambda r: np.convolve(r, k, "same"), 1, t)
        t = np.apply_along_axis(lambda c: np.convolve(c, k, "same"), 0, t)
    kelvin_c = np.clip(np.round((t + 273.15) * 100), 0, 65535).astype("<u2")
    return kelvin_c, comps


def main():
    rng = np.random.default_rng(42)
    os.makedirs(DATOS, exist_ok=True)
    for f in os.listdir(DATOS):
        os.remove(os.path.join(DATOS, f))
    filas_comp, filas_def = [], []
    ts0 = 1794500000
    for p in POSTES:
        dist = (p["n"] - 4) * VANO
        lat = LAT0 + rng.normal(0, 0.3) / M_POR_GRADO_LAT - 2.0 / M_POR_GRADO_LAT
        lon = LON0 + dist / M_POR_GRADO_LON
        ts = ts0 + p["n"] * 85
        base = f'{p["id"]}_P1_{ts}'
        rgb_name, ir_name = base + "_RGB.jpg", base + "_LWIR.tiff"
        rgb, defectos = dibujar_rgb(p, rng)
        rgb.save(os.path.join(DATOS, rgb_name), quality=85)
        y16, comps = dibujar_termica(p, rng)
        Image.fromarray(y16).save(os.path.join(DATOS, ir_name), compression="tiff_adobe_deflate")
        fallos = ["imagen_desenfocada"] if p.get("invalida") else []
        reg = {
            "inspeccion_id": "INSP-CRE-2026-0842",
            "poste_id": p["id"],
            "orden_en_tramo": p["n"],
            "posicion_captura": 1,
            "timestamp_utc": f"2026-11-12T14:{(p['n'] * 85) // 60:02d}:{(p['n'] * 85) % 60:02d}Z",
            "posicion": {"latitud": round(lat, 7), "longitud": round(lon, 7),
                         "altitud_elipsoidal_m": 435.8, "fijacion": "RTK_FIXED",
                         "precision_horizontal_m": 0.014},
            "actitud": {"yaw_deg": 90.0, "gimbal_pitch_deg": -56.3},
            "geometria": {"distancia_oblicua_m": 3.61, "gsd_termico_mm": 3.18},
            "radiometria": {"temperatura_ambiente_c": T_AIRE, "humedad_rel_pct": 60,
                            "temperatura_reflejada_c": 25.0, "emisividad": 0.95},
            "calidad": {"valida": not fallos, "fallos": fallos, "centrado_verificado": True,
                        "error_posicion_m": 0.12, "velocidad_m_s": 0.05},
            "archivos": {"rgb": rgb_name, "termico": ir_name},
        }
        with open(os.path.join(DATOS, base + ".json"), "w", encoding="utf-8") as fh:
            json.dump(reg, fh, ensure_ascii=False, indent=2)
        if not p.get("invalida"):
            for c in comps:
                x, y, w, h = c["caja"]
                filas_comp.append([ir_name, c["componente"], c["fase"], x, y, w, h, 0.9])
            for dfc in defectos:
                filas_def.append([rgb_name, dfc["clase"], dfc["x"], dfc["y"], dfc["w"], dfc["h"], 0.88, dfc["prioridad"]])

    with open(os.path.join(DATOS, "componentes.csv"), "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["archivo_termico", "componente", "fase", "x", "y", "ancho", "alto", "confianza"])
        w.writerows(filas_comp)
    with open(os.path.join(DATOS, "defectos.csv"), "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["archivo_rgb", "clase", "x", "y", "ancho", "alto", "confianza", "prioridad"])
        w.writerows(filas_def)
    mision = {
        "inspeccion_id": "INSP-CRE-2026-0842",
        "tramo": "Tramo piloto Av. Transversal (280 m, 7 postes)",
        "alimentador": "10K5",
        "fecha": "2026-11-12",
        "operador": "N. L. Torrico Torrico",
        "tecnico_validador": "",
        "condiciones": "Cielo parcialmente nublado, viento 4 m/s",
        "corriente_medida_a": 200,
        "corriente_nominal_a": 300,
        "temperatura_aire_c": T_AIRE,
        "humedad_rel_pct": 60,
        "emisividad": 0.95,
        "temperatura_reflejada_c": 25.0,
        "aeronave": "Cuadricóptero 7\" 1375 g, ArduPilot Copter 4.6",
        "camara": "Teledyne FLIR Hadron 640R",
        "modelo_deteccion": "YOLO11m (datos de ejemplo sintéticos)",
    }
    with open(os.path.join(DATOS, "mision.json"), "w", encoding="utf-8") as fh:
        json.dump(mision, fh, ensure_ascii=False, indent=2)

    archivos = sorted(os.listdir(DATOS))
    with open(os.path.join(DATOS, "indice.json"), "w", encoding="utf-8") as fh:
        json.dump(archivos, fh, indent=1)
    with zipfile.ZipFile(os.path.join(RAIZ, "tramo_piloto_ejemplo.zip"), "w", zipfile.ZIP_DEFLATED) as z:
        for f in archivos:
            z.write(os.path.join(DATOS, f), arcname="tramo_piloto/" + f)
    print("Listo:", len(archivos), "archivos en", DATOS)


if __name__ == "__main__":
    main()
