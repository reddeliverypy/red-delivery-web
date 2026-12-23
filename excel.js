// Arma un archivo de Excel (.xlsx) con una hoja, sin librerías.
// columnas: [{ titulo, ancho, tipo }] con tipo 'texto', 'numero' o 'fecha' ('2026-12-23')
const LETRA = i => String.fromCharCode(65 + i);   // hasta 26 columnas
const limpio = t => String(t ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function celda(ref, valor, tipo) {
  if (valor == null || valor === '') return '';
  if (tipo === 'numero') return `<c r="${ref}" s="2"><v>${Number(valor)}</v></c>`;
  if (tipo === 'fecha') return `<c r="${ref}" s="3"><v>${Date.parse(valor + 'T00:00:00Z') / 86400000 + 25569}</v></c>`;
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${limpio(valor)}</t></is></c>`;   // como texto: no se pierde el 0 del teléfono
}

const TABLA = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = b => { let c = 0xFFFFFFFF; for (const x of b) c = TABLA[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

// Un .xlsx es un .zip con varios .xml adentro (acá van sin comprimir)
function zip(archivos) {
  const partes = [], indice = []; let pos = 0;
  for (const [nombre, texto] of archivos) {
    const n = new TextEncoder().encode(nombre), d = new TextEncoder().encode(texto), crc = crc32(d);
    const comun = v => { v.setUint16(0, 20, true); v.setUint16(2, 0x0800, true); v.setUint16(8, 0x21, true); v.setUint32(10, crc, true); v.setUint32(14, d.length, true); v.setUint32(18, d.length, true); v.setUint16(22, n.length, true); };
    const a = new Uint8Array(30), va = new DataView(a.buffer); va.setUint32(0, 0x04034B50, true); comun(new DataView(a.buffer, 4));
    const c = new Uint8Array(46), vc = new DataView(c.buffer); vc.setUint32(0, 0x02014B50, true); vc.setUint16(4, 20, true); comun(new DataView(c.buffer, 6)); vc.setUint32(42, pos, true);
    partes.push(a, n, d); indice.push(c, n); pos += 30 + n.length + d.length;
  }
  const largo = indice.reduce((s, x) => s + x.length, 0), f = new Uint8Array(22), vf = new DataView(f.buffer);
  vf.setUint32(0, 0x06054B50, true); vf.setUint16(8, archivos.length, true); vf.setUint16(10, archivos.length, true); vf.setUint32(12, largo, true); vf.setUint32(16, pos, true);
  return new Blob([...partes, ...indice, f], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export function crearExcel(hoja, columnas, filas) {
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006', T = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const ultima = LETRA(columnas.length - 1);
  return zip([
    ['[Content_Types].xml', `${X}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${T}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${T}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${T}.styles+xml"/></Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="${limpio(hoja)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${X}<styleSheet xmlns="${M}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ['xl/worksheets/sheet1.xml', `${X}<worksheet xmlns="${M}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columnas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.ancho}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1">${columnas.map((c, i) => `<c r="${LETRA(i)}1" t="inlineStr" s="1"><is><t>${limpio(c.titulo)}</t></is></c>`).join('')}</row>${filas.map((f, n) => `<row r="${n + 2}">${f.map((v, i) => celda(LETRA(i) + (n + 2), v, columnas[i].tipo)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A1:${ultima}${filas.length + 1}"/></worksheet>`],
  ]);
}

export function descargar(blob, nombre) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
