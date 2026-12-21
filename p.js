// Link del cliente: enviar su ubicación con un toque y después seguir el pedido.
import { sb, ASUNCION, gs, esc, kmPorCalle, mensajeError, kmAprox, minutosMoto } from './config.js';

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

const PASOS = [
  ['buscando_driver', 'Buscando driver'],
  ['driver_asignado', 'El driver va al local'],
  ['en_local',        'El driver está en el local'],
  ['en_camino',       'Tu pedido va en camino'],
  ['entregado',       'Entregado'],
];

async function cargar() {
  if (!/^[a-f0-9]{12}$/.test(codigo)) { mostrarMensaje('Este link no es válido', 'Revisá que lo hayas copiado completo.'); return; }
  const { data, error } = await sb.rpc('ver_pedido_link', { p_codigo: codigo });
  if (error) { mostrarMensaje('No pudimos cargar tu pedido', mensajeError(error)); return; }
  pedido = data;
  if (!pedido.encontrado) { mostrarMensaje('Este link no es válido', 'Revisá que lo hayas copiado completo.'); return; }
  if (pedido.vencido) { mostrarMensaje(`Pedido #${pedido.numero}`, 'Este pedido ya terminó. ¡Gracias por elegir Red Delivery!'); return; }
  if (pedido.estado === 'esperando_ubicacion') { if (!enPasoUbicacion) pasoUbicacion(); return; }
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
      <p><b>${esc(pedido.comercio)}</b> te manda tu pedido <b>#${pedido.numero}</b> con Red Delivery.</p>
      <p>Para que el driver llegue directo, enviá tu ubicación:</p>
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

// ---------------------------------------------------------------- 2. seguimiento
function seguimiento() {
  const p = pedido;
  if (p.estado === 'cancelado') {
    mostrarMensaje(`Pedido #${p.numero}`, `${p.comercio} canceló este pedido. Si tenés dudas, escribile al local.`);
    return;
  }
  const idx = PASOS.findIndex(([e]) => e === p.estado);
  const pasos = PASOS.map(([e, texto], i) =>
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
    <ul class="pasos">${pasos}</ul>
    ${d ? `<p>Te lo lleva <b>${esc(d.nombre)}</b> en ${esc(d.vehiculo === 'auto' ? 'auto' : 'moto')} ${esc([d.marca, d.color].filter(Boolean).join(' '))}${d.chapa ? ` · chapa <b>${esc(d.chapa)}</b>` : ''}.</p>` : ''}
    ${etaCliente(p)}
    ${p.codigo_entrega ? `
      <p style="margin-bottom:0">Tu código de entrega:</p>
      <div class="codigo">${esc(p.codigo_entrega)}</div>
      <p class="ayuda">Dáselo al driver solo cuando tengas tu pedido en la mano.</p>` : ''}
    ${p.estado === 'entregado' ? '<p class="ok">¡Tu pedido fue entregado! Gracias por elegir Red Delivery.</p>' : ''}`;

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
