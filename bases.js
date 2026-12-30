// Bases y condiciones para locales: leerlas, aceptarlas con los datos del titular y guardarlas.
import { sb, esc, mensajeError } from './config.js';

const CARGO = { titular: 'Titular', autorizado: 'Persona autorizada por el titular' };
const fechaLarga = f => new Date(f).toLocaleString('es-PY', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Asuncion' });

// El texto viene de la base con una marca por renglón (T título, S subtítulo, H sección, P párrafo, B punto,
// X tabla: filas con ~ y columnas con ;). Un renglón sin marca sale como párrafo: nunca se esconde nada.
const tabla = t => `<div style="overflow-x:auto"><table class="cuenta">${t.split('~').map(f => `<tr>${f.replace(/;$/, '').split(';').map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
export function htmlBases(texto) {
  let html = '', lista = false;
  for (const renglon of String(texto).split(/\r?\n/)) {
    if (!renglon.trim()) continue;
    const m = renglon.match(/^([TSHPBX])\|(.+)$/), k = m ? m[1] : 'P', t = m ? m[2] : renglon;
    if (lista && k !== 'B') { html += '</ul>'; lista = false; }
    if (k === 'B' && !lista) { html += '<ul>'; lista = true; }
    html += k === 'X' ? tabla(t) : { T: `<h2>${esc(t)}</h2>`, S: `<p class="ayuda">${esc(t)}</p>`, H: `<h3>${esc(t)}</h3>`, P: `<p>${esc(t)}</p>`, B: `<li>${esc(t)}</li>` }[k];
  }
  return html + (lista ? '</ul>' : '');
}

// Tarjeta para aceptar. "alAceptar" se llama cuando la base ya lo guardó.
export function pedirAceptacion(caja, comercio, b, alAceptar) {
  const d = b.datos || {}, $ = id => caja.querySelector('#' + id);
  caja.innerHTML = `
    <h2>${b.datos ? 'Actualizamos las bases y condiciones' : 'Antes de empezar: bases y condiciones'}</h2>
    <p>Leelas y aceptalas para poder crear pedidos desde <b>${esc(comercio.nombre)}</b>. Te mandamos una confirmación por correo.</p>
    <div class="texto-bases" tabindex="0" role="region" aria-label="Bases y condiciones para locales">${htmlBases(b.texto)}</div>
    <form id="form-bases">
      <div class="fila">
        <div><label for="b-titular">Titular o razón social del local</label><input id="b-titular" maxlength="120" required value="${esc(d.titular)}"></div>
        <div><label for="b-ruc">RUC <span class="ayuda">(si tiene)</span></label><input id="b-ruc" maxlength="15" placeholder="1234567-8" value="${esc(d.ruc)}"></div>
      </div>
      <div class="fila">
        <div><label for="b-firmante">Tu nombre y apellido</label><input id="b-firmante" maxlength="120" required autocomplete="name" value="${esc(d.firmante)}"></div>
        <div><label for="b-cedula">Tu número de cédula</label><input id="b-cedula" maxlength="12" inputmode="numeric" required value="${esc(d.cedula)}"></div>
      </div>
      <label for="b-cargo">¿Quién sos en el local?</label>
      <select id="b-cargo" required><option value="">Elegí una opción</option>${Object.entries(CARGO).map(([k, t]) => `<option value="${k}" ${d.cargo === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" id="b-acepto" required><span>Leí y acepto las Bases y condiciones para locales. Declaro que soy el titular del local o que estoy autorizado para aceptar en su nombre, y me comprometo a pagar los cierres dentro del plazo.</span></label>
      <div id="b-error" class="error" role="alert"></div>
      <p><button class="boton ancho" id="b-aceptar">Aceptar y continuar</button></p>
    </form>`;
  $('form-bases').onsubmit = async ev => {
    ev.preventDefault();
    $('b-error').textContent = ''; $('b-aceptar').disabled = true;
    const { error } = await sb.rpc('aceptar_bases', {
      p_comercio: comercio.id, p_version: b.version, p_titular: $('b-titular').value, p_ruc: $('b-ruc').value,
      p_firmante: $('b-firmante').value, p_cedula: $('b-cedula').value, p_cargo: $('b-cargo').value,
    });
    if (error) { $('b-error').textContent = mensajeError(error); $('b-aceptar').disabled = false; return; }
    alAceptar();
  };
}

// Lo que aceptó el local, para leerlo o guardarlo
export const htmlAceptada = (comercio, b) => `
  <p>Aceptadas por <b>${esc(b.datos.firmante)}</b> (${esc(CARGO[b.datos.cargo].toLowerCase())}, C.I. ${esc(b.datos.cedula)}) el <b>${fechaLarga(b.datos.aceptado_en)}</b>, desde la cuenta ${esc(b.datos.email)}.<br>
  Local: ${esc(comercio.nombre)} · Titular: ${esc(b.datos.titular)}${b.datos.ruc ? ` · RUC ${esc(b.datos.ruc)}` : ''} · Versión ${b.version}</p>`;

export function imprimirBases(comercio, b) {
  const v = window.open('', '_blank'); if (!v) return false;
  v.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Bases Red Delivery - ${esc(comercio.nombre)}</title>
    <style>body{font:12pt/1.45 system-ui,sans-serif;max-width:720px;margin:2rem auto;padding:0 1rem;color:#222}h2,h3{break-after:avoid}</style></head>
    <body>${htmlBases(b.texto)}<hr>${htmlAceptada(comercio, b)}</body></html>`);
  v.document.close(); v.focus(); v.print();
  return true;
}
