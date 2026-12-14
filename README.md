# Informe de inspección visual y termográfica con dron autónomo

Página web para generar el informe de estado de un tramo de la red de distribución de media tensión a partir de las imágenes RGB y térmicas que captura el dron. Forma parte de la tesis *Diseño de un sistema de inspección visual y termográfica para la detección de anomalías térmicas y fallas físicas en la red de distribución con drones autónomos* (UAGRM, 2026).

Todo se procesa en el navegador. Los archivos no se suben a ningún servidor.

## Cómo se usa

1. Abre la página y pulsa **Cargar datos de ejemplo** para ver el tramo piloto de 7 postes, o carga tus propios datos (carpeta, ZIP o archivos sueltos).
2. Revisa los datos de la inspección. La corriente medida (SCADA) y la nominal se usan para normalizar el ΔT por carga.
3. Revisa el mapa y la ficha de cada poste. Puedes marcar componentes a mano arrastrando sobre la imagen térmica.
4. Confirma, corrige o descarta cada hallazgo (validación del técnico).
5. Descarga el **informe PDF**, la **capa GeoJSON** para el GIS o el **CSV** de hallazgos.

## Archivos que acepta

| Archivo | Contenido |
|---|---|
| `*.json` por captura | Formato de la sección 3.5.5: `poste_id`, `posicion` (latitud, longitud), `radiometria`, `calidad` (valida, fallos) y `archivos` (rgb, termico) |
| Imagen térmica | TIFF de 16 bits Y16 en centésimas de kelvin (Hadron 640R / Boson), TIFF flotante de 32 bits o CSV con la matriz de temperaturas en °C |
| Imagen RGB | JPG o PNG. Sin JSON ni `capturas.csv`, la posición se lee del GPS del EXIF |
| `componentes.csv` | Salida del detector: `archivo_termico, componente, fase, x, y, ancho, alto, confianza` (píxeles de la imagen térmica) |
| `defectos.csv` | Defectos visibles: `archivo_rgb, clase, x, y, ancho, alto, confianza, prioridad` (píxeles de la imagen RGB) |
| `capturas.csv` | Opcional, en lugar de los JSON: `poste_id, latitud, longitud, archivo_rgb, archivo_termico, valida, fallos` |
| `mision.json` | Opcional: tramo, alimentador, fecha, operador, `corriente_medida_a`, `corriente_nominal_a`, `temperatura_aire_c` |

## Criterio de análisis térmico (sección 3.6.3)

- La temperatura de cada componente es el **percentil 99** dentro de su caja. Las cajas menores que 3 × 3 píxeles térmicos se descartan (R-05).
- La severidad se evalúa con el **ΔT entre componentes equivalentes de la misma imagen** (la mediana de las otras fases). Así el calentamiento solar uniforme, la emisividad y el error absoluto de la cámara se cancelan y no se marcan como falla.
- Solo si el componente no tiene par en la imagen se compara con la temperatura del aire, y el hallazgo se marca como sensible al sol.
- Normalización por carga: ΔTc = ΔT · (Inom / I)². Si I < 30 % de Inom no se normaliza y se marca «repetir con mayor carga».
- Prioridades según ANSI/NETA MTS, tabla 100.18:

| Prioridad | ΔT entre similares | ΔT respecto al aire | Acción |
|---|---|---|---|
| 4 | 1 a 3 °C | 1 a 10 °C | Posible deficiencia; investigar |
| 3 | 4 a 15 °C | 11 a 20 °C | Probable deficiencia; reparar cuando sea posible |
| 2 | — | 21 a 40 °C | Vigilar hasta tomar medidas correctivas |
| 1 | > 15 °C | > 40 °C | Discrepancia mayor; reparar de inmediato |

## Datos de ejemplo

`ejemplo/tramo_piloto/` tiene 7 postes del tramo piloto de la Av. Transversal con escenas sintéticas de temperatura conocida:

| Poste | Escenario | Resultado esperado |
|---|---|---|
| 1 | Normal | Sin hallazgos |
| 2 | Nido de ave | Defecto visible, prioridad 3 |
| 3 | Conector fase A +2,6 °C | ΔTc 5,9 °C → prioridad 3 |
| 4 | Transformador calentado por el sol (bornes a 49 °C, 21 °C sobre el aire) | Sin hallazgos: no hay diferencia entre fases |
| 5 | Conector fase C +7,8 °C | ΔTc 17,6 °C → prioridad 1 |
| 6 | Conector fase B +1,3 °C y aislador fisurado | Prioridad 4 y prioridad 2 |
| 7 | Captura desenfocada | Captura no válida |

Para regenerarlos: `python herramientas/generar_ejemplo.py` (requiere numpy y Pillow).

## Publicación

Es un sitio estático sin compilación. Se publica con GitHub Pages desde la rama `main`. También funciona abriendo `index.html` en el disco (en ese caso carga el ejemplo con `ejemplo/tramo_piloto_ejemplo.zip`).

## Bibliotecas incluidas (carpeta `vendor/`)

Leaflet, jsPDF, jsPDF-AutoTable, JSZip, exifr, UTIF.js, pako y la fuente DejaVu Sans. Todas con licencias libres. El mapa usa teselas de OpenStreetMap y necesita internet; el resto funciona sin conexión.
