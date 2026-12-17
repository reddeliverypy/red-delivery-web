// Web del comercio: crear pedidos, mandar el link al cliente y seguirlos.
import { sb, BASE_LINK, ASUNCION, gs, ESTADOS, esc, kmPorCalle, leerCoordenadas, mensajeError } from './config.js';

const $ = id => document.getElementById(id);
const FINALES = ['entregado', 'cancelado'];
const CANCELABLES = ['esperando_ubicacion', 'buscando_driver', 'sin_driver'];

let comercios = [];     // comercios a los que tiene acceso
let actual = null;      // comercio elegido
let ajustes = null;     // reglas del piloto
let pedidos = [];
let vista = 'curso';

// ---------------------------------------------------------------- inicio
async function iniciar() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) { location.href = 'index.html'; return; }
  $('usuario').textContent = user.email;

  const [{ data: ajs }, { data: coms, error }] = await Promise.all([
    sb.from('ajustes').select('*').single(),
    sb.from('comercios').select('id, nombre, estado, motivo_bloqueo, lat, lng').order('nombre'),
  ]);
  ajustes = ajs;
  comercios = coms || [];
  if (error || !comercios.length) {
    avisar('Tu usuario todavía no está vinculado a ningún comercio. Escribile a Red Delivery.');
    $('form').querySelectorAll('input, textarea, button').forEach(e => e.disabled = true);
    $('lista').innerHTML = '<div class="vacio">Sin comercio vinculado.</div>';
    return;
  }

  $('comercio').innerHTML = comercios.map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('');
  const guardado = localStorage.getItem('rd-comercio');
  actual = comercios.find(c => c.id === guardado) || comercios[0];
  $('comercio').value = actual.id;
  $('comercio').classList.toggle('oculto', comercios.length < 2);
  elegirComercio();

  $('ayuda-pago').textContent = `Efectivo: el driver le paga el total al local al retirar. Tope por pedido: ${gs(ajustes?.tope_efectivo)}.`;
  setInterval(cargarPedidos, 10000);
}

function elegirComercio() {
  const avisos = [];
  if (actual.estado === 'pendiente') avisos.push('<b>Tu local está en revisión.</b> Te avisamos cuando esté activo; mientras tanto no se pueden pedir drivers.');
  if (actual.estado === 'bloqueado') avisos.push(`<b>Tu local está bloqueado:</b> no se pueden pedir drivers. ${esc(actual.motivo_bloqueo || 'Comunicate con Red Delivery.')}`);
  if (actual.lat == null && actual.estado === 'activo') avisos.push('Falta cargar la ubicación del local. Escribile a Red Delivery.');
  avisos.length ? avisar(avisos.join('<br>')) : $('aviso').classList.add('oculto');
  cargarPedidos();
}

function avisar(html) {
  $('aviso').innerHTML = html;
  $('aviso').classList.remove('oculto');
}

$('comercio').addEventListener('change', () => {
  actual = comercios.find(c => c.id === $('comercio').value);
  localStorage.setItem('rd-comercio', actual.id);
  elegirComercio();
});

$('salir').addEventListener('click', async () => {
  await sb.auth.signOut();
  location.href = 'index.html';
});

// ---------------------------------------------------------------- crear pedido
$('monto').addEventListener('input', () => {
  const n = $('monto').value.replace(/\D/g, '');
  $('monto').value = n ? Number(n).toLocaleString('es-PY') : '';
});

$('form').addEventListener('submit', async ev => {
  ev.preventDefault();
  $('error').textContent = '';
  const monto = Number($('monto').value.replace(/\D/g, ''));
  const pago = document.querySelector('input[name="pago"]:checked').value;
  if (pago === 'efectivo' && ajustes && monto > ajustes.tope_efectivo) {
    $('error').textContent = `En efectivo el tope es ${gs(ajustes.tope_efectivo)}. Pedile al cliente que pague por transferencia.`;
    return;
  }
  $('crear').disabled = true;
  const { data, error } = await sb.rpc('crear_pedido', {
    p_comercio: actual.id,
    p_cliente_nombre: $('cliente').value,
    p_cliente_telefono: $('telefono').value,
    p_monto: monto,
    p_forma_pago: pago,
    p_notas: $('notas').value,
  });
  $('crear').disabled = false;
  if (error) { $('error').textContent = mensajeError(error); return; }
  const nombre = $('cliente').value.trim();
  $('form').reset();
  mostrarLink({ numero: data.numero, codigo_link: data.codigo_link, cliente_nombre: nombre }, true);
  cargarPedidos();
});

// ---------------------------------------------------------------- lista
async function cargarPedidos() {
  if (!actual) return;
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const { data, error } = await sb.from('pedidos')
    .select('id, numero, cliente_nombre, cliente_telefono, monto_pedido, forma_pago, notas, estado, envio, distancia_km, codigo_link, cliente_referencia, creado_en, entregado_en, cancelado_en, motivo_cancelacion')
    .eq('comercio_id', actual.id)
    .or(`estado.not.in.(${FINALES.join(',')}),creado_en.gte.${hoy.toISOString()}`)
    .order('numero', { ascending: false })
    .limit(200);
  if (error) { $('lista').innerHTML = `<div class="error">${esc(mensajeError(error))}</div>`; return; }
  pedidos = data;
  pintar();
}

function pintar() {
  const curso = pedidos.filter(p => !FINALES.includes(p.estado));
  const hoy = pedidos.filter(p => FINALES.includes(p.estado));
  $('n-curso').textContent = curso.length ? `(${curso.length})` : '';
  $('n-hoy').textContent = hoy.length ? `(${hoy.length})` : '';
  if (vista === 'cierres') { pintarCierres(); return; }
  const lista = vista === 'curso' ? curso : hoy;
  if (!lista.length) {
    $('lista').innerHTML = `<div class="vacio">${vista === 'curso' ? 'No hay pedidos en curso.' : 'Todavía no hay pedidos terminados hoy.'}</div>`;
    return;
  }
  $('lista').innerHTML = lista.map(p => `
    <div class="pedido">
      <div>
        <b>#${p.numero} · ${esc(p.cliente_nombre)}</b> <span class="pastilla ${p.estado}">${ESTADOS[p.estado] || p.estado}</span>
        <div class="dato">
          ${p.forma_pago === 'efectivo' ? 'Efectivo' : 'Ya pagó'} · Pedido ${gs(p.monto_pedido)}
          · Envío ${p.envio ? `${gs(p.envio)} (${String(p.distancia_km).replace('.', ',')} km)` : '—'}
        </div>
        ${p.cliente_referencia ? `<div class="dato">Referencia: ${esc(p.cliente_referencia)}</div>` : ''}
        ${p.motivo_cancelacion ? `<div class="dato">Motivo: ${esc(p.motivo_cancelacion)}</div>` : ''}
        <div class="dato">Creado ${new Date(p.creado_en).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit' })}</div>
      </div>
      <div class="acciones">
        ${!FINALES.includes(p.estado) ? `<button class="boton sec chico" data-link="${p.id}">Link del cliente</button>` : ''}
        ${p.estado === 'esperando_ubicacion' ? `<button class="boton sec chico" data-ubic="${p.id}">Cargar ubicación</button>` : ''}
        ${CANCELABLES.includes(p.estado) ? `<button class="boton sec chico" data-cancelar="${p.id}">Cancelar</button>` : ''}
      </div>
    </div>`).join('');
}

// Cierres cada 48 h: cuánto rinde el comercio (envío + servicio de cada pedido entregado)
const cierresAbiertos = new Set();   // cierres con el detalle desplegado
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// Tabla con el detalle pedido por pedido: envío + servicio de Red Delivery
function tablaDetalle(pedidos) {
  const tEnvio = pedidos.reduce((s, p) => s + p.envio, 0);
  const tServ = pedidos.reduce((s, p) => s + p.comision_comercio, 0);
  return `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-top:.4rem">
    <tr style="color:var(--gris);font-size:.8rem;text-align:left"><th>Pedido</th><th>Entregado</th><th>Km</th>
      <th style="text-align:right">Envío</th><th style="text-align:right">Servicio Red Delivery</th><th style="text-align:right">Total</th></tr>
    ${pedidos.map(p => `<tr style="border-top:1px solid var(--borde)">
      <td>#${p.numero} · ${esc(p.cliente_nombre)}</td>
      <td>${new Date(p.entregado_en).toLocaleString('es-PY', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
      <td>${String(p.distancia_km).replace('.', ',')}</td>
      <td style="text-align:right">${gs(p.envio)}</td><td style="text-align:right">${gs(p.comision_comercio)}</td>
      <td style="text-align:right"><b>${gs(p.envio + p.comision_comercio)}</b></td></tr>`).join('')}
    <tr style="border-top:2px solid var(--borde)"><td colspan="3"><b>Total</b></td>
      <td style="text-align:right"><b>${gs(tEnvio)}</b></td><td style="text-align:right"><b>${gs(tServ)}</b></td>
      <td style="text-align:right"><b>${gs(tEnvio + tServ)}</b></td></tr>
  </table></div>`;
}

async function pintarCierres() {
  const campos = 'numero, cliente_nombre, entregado_en, distancia_km, envio, comision_comercio, cierre_id';
  const [ci, sc] = await Promise.all([
    sb.from('cierres').select('*').eq('comercio_id', actual.id).order('numero', { ascending: false }).limit(50),
    sb.from('pedidos').select(campos).eq('comercio_id', actual.id).eq('estado', 'entregado').is('cierre_id', null).order('numero'),
  ]);
  if (vista !== 'cierres') return;
  if (ci.error) { $('lista').innerHTML = `<div class="error">${esc(mensajeError(ci.error))}</div>`; return; }
  const data = ci.data;
  const sinCerrar = sc.data || [];

  // Detalle de los cierres desplegados
  const detalles = {};
  const abiertos = data.filter(c => cierresAbiertos.has(c.id)).map(c => c.id);
  if (abiertos.length) {
    const { data: ped } = await sb.from('pedidos').select(campos).in('cierre_id', abiertos).order('numero');
    (ped || []).forEach(p => { (detalles[p.cierre_id] ||= []).push(p); });
  }
  if (vista !== 'cierres') return;

  const sEnvio = sinCerrar.reduce((s, p) => s + p.envio, 0);
  const sServ = sinCerrar.reduce((s, p) => s + p.comision_comercio, 0);
  const etiqueta = { pendiente: 'Pendiente de transferir', pagado: 'Pagado', vencido: 'Vencido' };
  const clase = { pendiente: 'esperando_ubicacion', pagado: 'entregado', vencido: 'cancelado' };
  $('lista').innerHTML = `
    <p class="ayuda">Cada 48 h se arma un cierre con tus pedidos entregados. Por cada pedido rendís el <b>envío</b> (lo que pagó tu cliente por la entrega)
      + <b>${gs(ajustes?.comision_comercio)} de servicio</b> de Red Delivery. Tenés ${ajustes?.horas_para_rendir} h para transferir; si no, no se pueden pedir drivers hasta ponerse al día.</p>
    <div class="tarjeta" style="background:var(--fondo);margin-bottom:.75rem">
      <b>Acumulado para el próximo cierre</b> · ${plural(sinCerrar.length, 'pedido', 'pedidos')}
      <div class="fila" style="margin-top:.4rem;text-align:center">
        <div><span class="ayuda">Envíos</span><br><b>${gs(sEnvio)}</b></div>
        <div><span class="ayuda">Servicio Red Delivery</span><br><b>${gs(sServ)}</b></div>
        <div><span class="ayuda">Total</span><br><b style="font-size:1.15rem">${gs(sEnvio + sServ)}</b></div>
      </div>
      ${sinCerrar.length ? tablaDetalle(sinCerrar) : ''}
    </div>
    ${data.length ? data.map(c => `
      <div class="pedido">
        <div><b>Cierre N° ${c.numero}</b> <span class="pastilla ${clase[c.estado]}">${etiqueta[c.estado]}</span>
          <div class="dato">Pedidos #${c.desde_pedido} a #${c.hasta_pedido} · ${plural(c.cantidad, 'envío', 'envíos')}</div>
          <div class="dato">Envíos ${gs(c.total_envios)} + servicio Red Delivery ${gs(c.total_comision)}</div>
          <div class="dato">${c.estado === 'pagado' ? `Pagado el ${new Date(c.pagado_en).toLocaleDateString('es-PY')}` : `Transferir hasta: ${new Date(c.vence_en).toLocaleString('es-PY', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`}</div>
        </div>
        <div class="acciones" style="flex-direction:column;align-items:flex-end">
          <b style="font-size:1.15rem">${gs(c.total)}</b>
          <button class="boton sec chico" data-detalle="${c.id}">${cierresAbiertos.has(c.id) ? 'Ocultar detalle' : 'Ver detalle'}</button>
        </div>
        ${cierresAbiertos.has(c.id) ? `<div style="grid-column:1/-1">${tablaDetalle(detalles[c.id] || [])}</div>` : ''}
      </div>`).join('') : '<div class="vacio">Todavía no tenés cierres.</div>'}`;
}

document.querySelectorAll('[data-vista]').forEach(b => b.addEventListener('click', () => {
  vista = b.dataset.vista;
  document.querySelectorAll('[data-vista]').forEach(x => x.classList.toggle('activa', x === b));
  pintar();
}));

$('lista').addEventListener('click', ev => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.dataset.detalle) {
    cierresAbiertos.has(b.dataset.detalle) ? cierresAbiertos.delete(b.dataset.detalle) : cierresAbiertos.add(b.dataset.detalle);
    pintarCierres();
    return;
  }
  const p = pedidos.find(x => x.id === (b.dataset.link || b.dataset.ubic || b.dataset.cancelar));
  if (!p) return;
  if (b.dataset.link) mostrarLink(p, false);
  if (b.dataset.ubic) cargarUbicacion(p);
  if (b.dataset.cancelar) cancelar(p);
});

// ---------------------------------------------------------------- modales
function abrirModal(html) {
  $('modal-cont').innerHTML = html;
  $('modal').classList.remove('oculto');
}
function cerrarModal() {
  $('modal').classList.add('oculto');
  $('modal-cont').innerHTML = '';
}
$('modal').addEventListener('click', ev => { if (ev.target === $('modal')) cerrarModal(); });

async function copiar(texto, boton) {
  try {
    await navigator.clipboard.writeText(texto);
  } catch (e) {
    const t = document.createElement('textarea');
    t.value = texto; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
  }
  const antes = boton.textContent;
  boton.textContent = '¡Copiado!';
  setTimeout(() => { boton.textContent = antes; }, 1500);
}

function mostrarLink(p, nuevo) {
  const link = BASE_LINK + p.codigo_link;
  const primer = (p.cliente_nombre || '').split(' ')[0];
  const mensaje = `Hola ${primer}, tu pedido de ${actual.nombre} sale con Red Delivery. Tocá este link y enviá tu ubicación con un toque: ${link}\nCon el mismo link vas a poder seguir tu pedido en vivo.`;
  abrirModal(`
    <h2>${nuevo ? `Pedido #${p.numero} creado` : `Link del pedido #${p.numero}`}</h2>
    <p>Mandale este link a tu cliente por tu WhatsApp. Ahí envía su ubicación y después sigue el pedido.</p>
    <div class="link-caja">${esc(link)}</div>
    <p class="fila">
      <button class="boton" id="copiar-link">Copiar link</button>
      <button class="boton sec" id="copiar-msj">Copiar mensaje completo</button>
    </p>
    <p class="ayuda">Si el cliente igual te manda su ubicación por WhatsApp, usá "Cargar ubicación" en el pedido.</p>
    <p><button class="boton sec ancho" id="cerrar">Listo</button></p>`);
  $('copiar-link').onclick = e => copiar(link, e.target);
  $('copiar-msj').onclick = e => copiar(mensaje, e.target);
  $('cerrar').onclick = cerrarModal;
}

function cargarUbicacion(p) {
  abrirModal(`
    <h2>Cargar ubicación · #${p.numero}</h2>
    <label for="pegar">Pegá el link o las coordenadas que te mandó ${esc(p.cliente_nombre)}</label>
    <textarea id="pegar" rows="2" placeholder="Ej.: https://maps.google.com/?q=-25.29,-57.63"></textarea>
    <div id="estado-pegar" class="ayuda">Si el link no funciona, tocá en el mapa dónde está el cliente.</div>
    <div id="mapa" class="mapa"></div>
    <label for="ref">Referencia <span class="ayuda">(opcional)</span></label>
    <input id="ref" maxlength="200" placeholder="Ej.: portón negro, casa de dos pisos">
    <div id="error-ubic" class="error"></div>
    <p class="fila">
      <button class="boton sec" id="cancelar-ubic">Volver</button>
      <button class="boton verde" id="guardar-ubic" disabled>Guardar ubicación</button>
    </p>`);

  const centro = actual.lat != null ? [actual.lat, actual.lng] : ASUNCION;
  const mapa = L.map('mapa').setView(centro, 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
  if (actual.lat != null) L.circleMarker(centro, { radius: 7, color: '#E8590C' }).addTo(mapa).bindTooltip('Tu local');
  let pin = null;

  const poner = (lat, lng) => {
    if (pin) pin.setLatLng([lat, lng]);
    else pin = L.marker([lat, lng], { draggable: true }).addTo(mapa);
    mapa.setView([lat, lng], 16);
    $('guardar-ubic').disabled = false;
  };

  $('pegar').addEventListener('input', () => {
    const c = leerCoordenadas($('pegar').value);
    if (c) {
      poner(c.lat, c.lng);
      $('estado-pegar').innerHTML = '<span class="ok">Ubicación encontrada. Revisá el punto en el mapa.</span>';
    } else if ($('pegar').value.trim()) {
      $('estado-pegar').textContent = /goo\.gl|maps\.app/.test($('pegar').value)
        ? 'Ese link corto no trae las coordenadas. Abrilo, copiá las coordenadas o tocá en el mapa.'
        : 'No encontré coordenadas en ese texto. Tocá en el mapa dónde está el cliente.';
    }
  });
  mapa.on('click', e => poner(e.latlng.lat, e.latlng.lng));

  $('cancelar-ubic').onclick = cerrarModal;
  $('guardar-ubic').onclick = async () => {
    const { lat, lng } = pin.getLatLng();
    $('guardar-ubic').disabled = true;
    $('error-ubic').textContent = '';
    const km = actual.lat != null ? await kmPorCalle(actual.lat, actual.lng, lat, lng) : null;
    const { error } = await sb.rpc('cargar_ubicacion_comercio', {
      p_pedido: p.id, p_lat: lat, p_lng: lng, p_referencia: $('ref').value, p_km_calle: km,
    });
    if (error) { $('error-ubic').textContent = mensajeError(error); $('guardar-ubic').disabled = false; return; }
    cerrarModal();
    cargarPedidos();
  };
  setTimeout(() => mapa.invalidateSize(), 50);
}

function cancelar(p) {
  abrirModal(`
    <h2>¿Cancelar el pedido #${p.numero}?</h2>
    <p>${esc(p.cliente_nombre)} · ${gs(p.monto_pedido)}</p>
    <label for="motivo">Motivo <span class="ayuda">(opcional)</span></label>
    <input id="motivo" maxlength="200" placeholder="Ej.: el cliente lo retira en el local">
    <div id="error-canc" class="error"></div>
    <p class="fila">
      <button class="boton sec" id="volver">No, volver</button>
      <button class="boton" id="confirmar" style="background:var(--rojo)">Sí, cancelar</button>
    </p>`);
  $('volver').onclick = cerrarModal;
  $('confirmar').onclick = async () => {
    $('confirmar').disabled = true;
    const { error } = await sb.rpc('cancelar_pedido', { p_pedido: p.id, p_motivo: $('motivo').value });
    if (error) { $('error-canc').textContent = mensajeError(error); $('confirmar').disabled = false; return; }
    cerrarModal();
    cargarPedidos();
  };
}

iniciar();
