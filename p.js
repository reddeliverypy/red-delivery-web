// Link del cliente: enviar su ubicación con un toque y después seguir el pedido.
import { sb, ASUNCION, BASE_LINK, gs, esc, kmPorCalle, mensajeError, kmAprox, minutosMoto } from './config.js';

// Tiempo estimado de llegada para el cliente (aproximado, moto a 25 km/h)
function etaCliente(p) {
  const hasta = (lat, lng) => kmAprox(lat, lng, p.cliente_lat, p.cliente_lng);
  let km = null, extra = 0;
  if (p.estado === 'driver_asignado' && p.driver_lat != null) {
    km = kmAprox(p.driver_lat, p.driver_lng, p.comercio_lat, p.comercio_lng) + hasta(p.comercio_lat, p.comercio_lng);
    extra = 3;   // retirar el pedido en el local
  } else if (p.estado === 'en_local') {
    km = hasta(p.comercio_lat, p.comercio_lng); extra = 3;
  } else if (p.estado === 'en_camino') {
    km = p.driver_lat != null ? hasta(p.driver_lat, p.driver_lng) : hasta(p.comercio_lat, p.comercio_lng);
  }
  if (km == null || isNaN(km)) return '';
  return `<p class="eta">⏱️ Tu pedido llega en <b>~${minutosMoto(km) + extra} min</b> <span class="ayuda">(aproximado)</span></p>`;
}

const app = document.getElementById('app');
// El código viene como /p/CODIGO (con dominio) o como p.html?c=CODIGO
const codigo = new URLSearchParams(location.search).get('c') || location.pathname.split('/p/')[1]?.split(/[/?#]/)[0] || '';

let pedido = null;
let mapa = null;
let capas = [];
let enPasoUbicacion = false;

const PASOS = ['Preparando tu pedido', 'El driver va al local', 'Tu pedido va en camino', 'Entregado'];
const PASO_DE = { preparando: 0, buscando_driver: 0, sin_driver: 0, driver_asignado: 1, en_local: 1, en_camino: 2, problema: 2, entregado: 3 };

async function cargar() {
  if (!/^[a-f0-9]{12}$/.test(codigo)) { mostrarMensaje('Este link no es válido', 'Revisá que lo hayas copiado completo.'); return; }
  const { data, error } = await sb.rpc('ver_pedido_link', { p_codigo: codigo });
  if (error) { mostrarMensaje('No pudimos cargar tu pedido', mensajeError(error)); return; }
  pedido = data;
  if (!pedido.encontrado) { mostrarMensaje('Este link no es válido', 'Revisá que lo hayas copiado completo.'); return; }
  if (pedido.vencido) { mostrarMensaje(`Pedido #${pedido.numero}`, 'Este pedido ya terminó. ¡Gracias por elegir Red Delivery!'); return; }
  if (pedido.estado === 'esperando_ubicacion') { if (!enPasoUbicacion) pasoUbicacion(); return; }
  if (enPasoUbicacion) return;
  if (pedido.estado === 'cotizado') { pasoPago(); return; }
  seguimiento();
}

function mostrarMensaje(titulo, texto) {
  app.innerHTML = `<div class="tarjeta"><h1>${esc(titulo)}</h1><p>${esc(texto)}</p></div>`;
}

function nuevoMapa(id, centro, zoom) {
  if (mapa) { mapa.remove(); mapa = null; }
  mapa = L.map(id).setView(centro, zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
  return mapa;
}

// ---------------------------------------------------------------- 1. enviar ubicación
function pasoUbicacion() {
  enPasoUbicacion = true;
  app.innerHTML = `
    <div class="tarjeta">
      <h1>Hola ${esc(pedido.cliente_nombre)} 👋</h1>
      <p>Tu pedido <b>#${pedido.numero}</b> de <b>${esc(pedido.comercio)}</b> va con Red Delivery.</p>
      <p>Marcá dónde te lo llevamos y te mostramos el total:</p>
      <button class="boton ancho" id="gps">📍 Enviar mi ubicación</button>
      <div id="estado-gps" class="ayuda"></div>
    </div>
    <div class="tarjeta oculto" id="confirmar">
      <h2>¿Estás acá?</h2>
      <p class="ayuda">Si el punto no está exacto, movelo o tocá en el mapa.</p>
      <div id="mapa" class="mapa"></div>
      <label for="ref">Referencia <span class="ayuda">(opcional)</span></label>
      <input id="ref" maxlength="200" placeholder="Ej.: portón negro, casa de dos pisos">
      <div id="error" class="error"></div>
      <p><button class="boton verde ancho" id="enviar">Confirmar ubicación</button></p>
    </div>`;

  const gps = document.getElementById('gps');
  gps.onclick = () => {
    gps.disabled = true;
    document.getElementById('estado-gps').textContent = 'Buscando tu ubicación…';
    if (!navigator.geolocation) { mostrarMapa(null); return; }
    navigator.geolocation.getCurrentPosition(
      pos => mostrarMapa([pos.coords.latitude, pos.coords.longitude]),
      () => mostrarMapa(null),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };
}

function mostrarMapa(punto) {
  document.getElementById('estado-gps').textContent = punto
    ? 'Listo. Revisá el punto en el mapa de abajo.'
    : 'No pudimos leer tu ubicación. Tocá en el mapa dónde estás.';
  document.getElementById('gps').disabled = false;
  document.getElementById('confirmar').classList.remove('oculto');
  const m = nuevoMapa('mapa', punto || ASUNCION, punto ? 17 : 13);
  let pin = punto ? L.marker(punto, { draggable: true }).addTo(m) : null;
  m.on('click', e => {
    if (pin) pin.setLatLng(e.latlng); else pin = L.marker(e.latlng, { draggable: true }).addTo(m);
  });
  setTimeout(() => m.invalidateSize(), 50);
  document.getElementById('confirmar').scrollIntoView({ behavior: 'smooth' });

  const enviar = document.getElementById('enviar');
  enviar.onclick = async () => {
    const err = document.getElementById('error');
    if (!pin) { err.textContent = 'Tocá en el mapa dónde estás.'; return; }
    enviar.disabled = true;
    err.textContent = '';
    const { lat, lng } = pin.getLatLng();
    const km = pedido.comercio_lat != null ? await kmPorCalle(pedido.comercio_lat, pedido.comercio_lng, lat, lng) : null;
    const { error } = await sb.rpc('enviar_ubicacion', {
      p_codigo: codigo, p_lat: lat, p_lng: lng, p_referencia: document.getElementById('ref').value, p_km_calle: km,
    });
    if (error) { err.textContent = mensajeError(error); enviar.disabled = false; return; }
    enPasoUbicacion = false;
    cargar();
  };
}

// ---------------------------------------------------------------- WhatsApp del local
// Solo celulares paraguayos: 0981 123 456 → 595981123456. Con línea baja no se muestra el botón.
function linkWhatsApp(p) {
  const d = String(p.comercio_telefono || '').replace(/\D/g, '').replace(/^595/, '').replace(/^0/, '');
  if (!/^9\d{8}$/.test(d)) return '';
  const total = gs(p.monto_pedido + p.envio), transf = p.forma_pago !== 'efectivo';
  const texto = ['cotizado', 'preparando', 'buscando_driver'].includes(p.estado) ? [
    `Hola ${p.comercio}, soy ${p.cliente_nombre}. Ya completé mi pedido #${p.numero}.`,
    `📍 Ubicación: ya la cargué en el link${p.cliente_referencia ? ` (${p.cliente_referencia})` : ''}`,
    `💵 Total: ${total} (pedido ${gs(p.monto_pedido)} + envío ${gs(p.envio)})`,
    `💳 Pago: ${transf ? 'por transferencia' : 'en efectivo, al driver'}`,
    ...(p.estado === 'cotizado' ? ['¿Me pasás los datos para transferir?'] : []),
    `Link del pedido: ${BASE_LINK}${codigo}`,
  ].join('\n') : `Hola ${p.comercio}, soy ${p.cliente_nombre}. Te escribo por mi pedido #${p.numero}.`;
  return `https://wa.me/595${d}?text=${encodeURIComponent(texto)}`;
}
const botonWhatsApp = p => { const l = linkWhatsApp(p); return l ? `<p style="margin-bottom:0"><a class="boton verde ancho" id="wa" style="text-align:center;text-decoration:none" href="${esc(l)}">Escribirle a ${esc(p.comercio)} por WhatsApp</a></p>` : ''; };
const recibido = p => `<p class="ok" id="recibido">✓ ${esc(p.comercio)} ya recibió tu ubicación y cómo vas a pagar.</p>`;

// ---------------------------------------------------------------- 2. total y forma de pago
function pasoPago() {
  const p = pedido, clave = `${p.forma_pago}|${p.acepta_efectivo}|${p.envio}`;
  if (document.getElementById('total')?.dataset.clave === clave) return;   // sin cambios: no se redibuja
  const total = gs(p.monto_pedido + p.envio);
  const cuenta = `<table class="cuenta"><tr><td>Tu pedido</td><td>${gs(p.monto_pedido)}</td></tr>
    <tr><td>Envío (${String(p.distancia_km).replace('.', ',')} km)</td><td>${gs(p.envio)}</td></tr>
    <tr class="total"><td>Total</td><td>${total}</td></tr></table>`;
  app.innerHTML = `<div class="tarjeta" id="total" data-clave="${clave}"><p class="ayuda" style="margin-top:0">${esc(p.comercio)} · Pedido #${p.numero}</p>${p.forma_pago
    ? `${recibido(p)}<h1>Transferí ${total}</h1>${cuenta}<p>El local te pasa los datos por WhatsApp. Cuando le llegue, empieza a cocinar.</p>${botonWhatsApp(p)}`
    : `<h1>Esto es lo que pagás</h1>${cuenta}<b>¿Cómo querés pagar?</b>
      <div class="pago">
        <button type="button" data-forma="pagado"><b>Transferencia</b><br><span class="ayuda">Le transferís al local antes de que cocine.</span></button>
        ${p.acepta_efectivo ? '<button type="button" data-forma="efectivo"><b>Efectivo</b><br><span class="ayuda">Le pagás al driver cuando te entrega.</span></button>'
          : '<div class="ayuda">Este pedido se paga solo por transferencia.</div>'}
      </div>
      <div id="error" class="error"></div>
      <p><button type="button" class="boton verde ancho" id="enviar-pago" disabled>Elegí cómo pagás</button></p>
      ${linkWhatsApp(p) ? '<p class="ayuda">Se abre WhatsApp con el detalle ya escrito para el local.</p>' : ''}
      <p class="ayuda">El precio del envío ya no cambia, salvo que corrijas tu ubicación.</p>
      <p style="margin-bottom:0"><button type="button" class="boton sec chico" id="corregir">Corregir mi ubicación</button></p>`}</div>`;
  if (p.forma_pago) return;
  document.getElementById('corregir').onclick = pasoUbicacion;
  const botones = app.querySelectorAll('[data-forma]'), enviar = document.getElementById('enviar-pago');
  let forma = null;
  botones.forEach(b => { b.onclick = () => {
    forma = b.dataset.forma;
    botones.forEach(x => { x.classList.toggle('elegida', x === b); x.setAttribute('aria-pressed', x === b); });
    enviar.disabled = false;
    enviar.textContent = 'Listo, enviar';
  }; });
  enviar.onclick = async () => {
    [...botones, enviar].forEach(x => { x.disabled = true; });
    const { error } = await sb.rpc('elegir_pago', { p_codigo: codigo, p_forma: forma });
    if (error) { document.getElementById('error').textContent = mensajeError(error); [...botones, enviar].forEach(x => { x.disabled = false; }); return; }
    await cargar();                                  // primero queda la confirmación en pantalla
    document.getElementById('wa')?.click();          // y después se abre el chat con el detalle escrito
  };
}

// ---------------------------------------------------------------- 3. seguimiento
function seguimiento() {
  const p = pedido;
  if (p.estado === 'cancelado') {
    mostrarMensaje(`Pedido #${p.numero}`, `Este pedido de ${p.comercio} se canceló. Si tenés dudas, escribile al local.`);
    return;
  }
  const idx = PASO_DE[p.estado];
  const pasos = PASOS.map((texto, i) =>
    `<li class="${i < idx || p.estado === 'entregado' ? 'hecho' : i === idx ? 'actual' : ''}">${texto}</li>`).join('');
  const total = (p.monto_pedido || 0) + (p.envio || 0);
  const d = p.driver;

  const primeraVez = !document.getElementById('seg');
  if (primeraVez) {
    app.innerHTML = `
      <div id="seg">
        <div class="tarjeta" id="t-estado"></div>
        <div class="tarjeta"><div id="mapa" class="mapa"></div></div>
        <div class="tarjeta" id="t-pago"></div>
      </div>`;
  }

  document.getElementById('t-estado').innerHTML = `
    <h1>Pedido #${p.numero}</h1>
    <p class="ayuda">${esc(p.comercio)}</p>
    ${p.estado === 'sin_driver' ? '<p class="error">Por ahora no hay drivers libres. El local te va a avisar.</p>' : ''}
    ${p.estado === 'problema' ? '<p class="error">Hubo un inconveniente con tu pedido. El local te va a avisar.</p>' : ''}
    ${['preparando', 'buscando_driver'].includes(p.estado) ? recibido(p) : ''}
    <ul class="pasos">${pasos}</ul>
    ${d ? `<p>Te lo lleva <b>${esc(d.nombre)}</b> en moto ${esc([d.marca, d.color].filter(Boolean).join(' '))}${d.chapa ? ` · chapa <b>${esc(d.chapa)}</b>` : ''}.</p>` : ''}
    ${etaCliente(p)}
    ${p.codigo_entrega ? `
      <p style="margin-bottom:0">Tu código de entrega:</p>
      <div class="codigo">${esc(p.codigo_entrega)}</div>
      <p class="ayuda">Dáselo al driver solo cuando tengas tu pedido en la mano.</p>` : ''}
    ${p.estado === 'entregado' ? '<p class="ok">¡Tu pedido fue entregado! Gracias por elegir Red Delivery.</p>' : botonWhatsApp(p)}`;

  document.getElementById('t-pago').innerHTML = p.forma_pago === 'efectivo'
    ? `<h2>Pagás en efectivo al driver</h2>
       <p>Pedido ${gs(p.monto_pedido)} + envío ${gs(p.envio)} = <b>${gs(total)}</b></p>
       <p class="ayuda">Tené el monto listo, si podés justo.</p>`
    : `<h2>Tu pedido ya está pagado</h2><p class="ayuda">No tenés que pagarle nada al driver.</p>`;

  // Mapa: local, tu casa y el driver
  if (primeraVez) nuevoMapa('mapa', [p.cliente_lat, p.cliente_lng], 14);
  capas.forEach(c => c.remove());
  capas = [];
  const puntos = [];
  if (p.comercio_lat != null) {
    capas.push(L.circleMarker([p.comercio_lat, p.comercio_lng], { radius: 8, color: '#E8590C', fillOpacity: .9 }).addTo(mapa).bindTooltip(p.comercio));
    puntos.push([p.comercio_lat, p.comercio_lng]);
  }
  capas.push(L.marker([p.cliente_lat, p.cliente_lng]).addTo(mapa).bindTooltip('Vos'));
  puntos.push([p.cliente_lat, p.cliente_lng]);
  if (p.driver_lat != null) {
    capas.push(L.circleMarker([p.driver_lat, p.driver_lng], { radius: 9, color: '#1C7C54', fillOpacity: 1 }).addTo(mapa).bindTooltip('Driver', { permanent: true }));
    puntos.push([p.driver_lat, p.driver_lng]);
  }
  if (primeraVez && puntos.length > 1) mapa.fitBounds(puntos, { padding: [30, 30] });
  setTimeout(() => mapa.invalidateSize(), 50);
}

cargar();
// Se actualiza solo cada 10 segundos (sin tocar el paso de la ubicación)
setInterval(() => { if (!enPasoUbicacion && pedido?.encontrado && !pedido.vencido && pedido.estado !== 'entregado' && pedido.estado !== 'cancelado') cargar(); }, 10000);
