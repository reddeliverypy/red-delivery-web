// Web del comercio: crear pedidos, mandar el link al cliente y seguirlos.
import { sb, BASE_LINK, ASUNCION, gs, ESTADOS, esc, kmPorCalle, leerCoordenadas, mensajeError, kmAprox, textoEta } from './config.js';
import { confirmar } from './dialogos.js';
import { crearExcel, descargar } from './excel.js';
import { pedirAceptacion, htmlBases, htmlAceptada, imprimirBases } from './bases.js';

const $ = id => document.getElementById(id);
const FINALES = ['entregado', 'cancelado'];
const CANCELABLES = ['esperando_ubicacion', 'cotizado', 'preparando', 'buscando_driver', 'sin_driver'];

// Con muchos pedidos juntos, el encargado abre solo el grupo que le interesa
const GRUPOS = {
  todos:         ['Todos', () => true],
  cotizando:     ['Esperan al cliente', p => p.estado === 'esperando_ubicacion' || (p.estado === 'cotizado' && !p.forma_pago)],
  transferencia: ['Falta la transferencia', p => p.estado === 'cotizado' && !!p.forma_pago],
  cocina:        ['Cocinando', p => p.estado === 'preparando'],
  driver:        ['Con driver', p => ['buscando_driver', 'sin_driver', 'driver_asignado', 'en_local', 'en_camino', 'problema'].includes(p.estado)],
};
// Arriba, los que esperan algo del local
const orden = p => problemas[p.id] ? 0 : GRUPOS.transferencia[1](p) ? 2
  : { en_local: 1, preparando: 3, cotizado: 4, esperando_ubicacion: 4, sin_driver: 5, buscando_driver: 5, driver_asignado: 5, en_camino: 6 }[p.estado] ?? 7;
let grupo = 'todos', busca = '';

let comercios = [];     // comercios a los que tiene acceso
let actual = null;      // comercio elegido
let roles = {};         // en cada comercio: 'dueno' (encargado) o 'cajero' (operación)
const aCargo = () => roles[actual?.id] !== 'cajero';   // la base es la que manda; esto solo ordena la pantalla
let ajustes = null;     // reglas del piloto
let pedidos = [];
let vista = 'curso';
let segui = {};          // seguimiento del driver por pedido (nombre, moto, ubicación)
let previos = null;      // estado anterior de cada pedido, para avisar los cambios
let problemas = {};      // problema abierto de cada pedido
let previosProb = null;  // para avisar cuando aparece o cambia un problema
let local = { abierto: true, frenado: false, salidas: {} };   // horario y bloqueos (los decide la base)
let bases = null;        // bases y condiciones vigentes y si el local ya las aceptó (null = no hay)
let desfase = 0;         // diferencia entre el reloj del servidor y el de esta compu

// ---------------------------------------------------------------- inicio
async function iniciar() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) { location.href = 'index.html'; return; }
  $('usuario').textContent = user.email;

  const [{ data: ajs }, { data: coms, error }, { data: vin }] = await Promise.all([
    sb.from('ajustes').select('*').single(),
    sb.from('comercios').select('id, nombre, estado, motivo_bloqueo, lat, lng').order('nombre'),
    sb.from('comercio_usuarios').select('comercio_id, rol_local').eq('usuario_id', user.id),
  ]);
  roles = Object.fromEntries((vin || []).map(v => [v.comercio_id, v.rol_local]));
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

  setInterval(cargarPedidos, 10000);
  setInterval(pintarRelojes, 1000);
}

// ---------------------------------------------------------------- plata del retiro
const ef = p => p.forma_pago === 'efectivo';
const adelanto = p => p.monto_pedido + p.comision_driver;   // efectivo: lo que el driver le paga al local
const ganaDriver = p => p.envio - p.comision_driver;        // transferencia: lo que el local le paga al driver
const cajaPlata = (recibe, titulo, monto, detalle) =>
  `<div class="plata ${recibe ? 'recibe' : ''}">${titulo}<b class="m">${gs(monto)}</b>${detalle}</div>`;

// Relojes: cuentan con la hora del servidor
const mmss = seg => { const s = Math.max(0, Math.floor(seg)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
function pintarRelojes() {
  const ahora = Date.now() + desfase;
  document.querySelectorAll('[data-desde]').forEach(e => { e.textContent = mmss((ahora - new Date(e.dataset.desde)) / 1000); });
  document.querySelectorAll('[data-hasta]').forEach(e => { e.textContent = mmss((new Date(e.dataset.hasta) - ahora) / 1000); });
}

function pintarLocal() {
  $('horario').textContent = local.horario || '';
  const motivo = bases?.falta ? (aCargo() ? 'Primero leé y aceptá las bases y condiciones, arriba.' : 'Falta que el encargado del local entre y acepte las bases y condiciones.')
    : !local.abierto ? local.horario : local.frenado ? 'Tenés un problema sin confirmar. Confirmalo en "En curso" para volver a pedir drivers.' : '';
  $('crear').disabled = !!motivo;
  $('no-crear').textContent = motivo;
}

function elegirComercio() {
  document.querySelectorAll('[data-vista="cierres"], [data-vista="reportes"], [data-vista="equipo"]').forEach(b => b.classList.toggle('oculto', !aCargo()));
  if (['cierres', 'reportes', 'equipo'].includes(vista)) document.querySelector('[data-vista="curso"]').click();
  cargarProductos();
  bases = null; cargarBases();
  const avisos = [];
  if (actual.estado === 'pendiente') avisos.push('<b>Tu local está en revisión.</b> Te avisamos cuando esté activo; mientras tanto no se pueden pedir drivers.');
  if (actual.estado === 'bloqueado') avisos.push(!aCargo() ? '<b>Tu local está en pausa:</b> no se pueden pedir drivers. Avisale al encargado.' : `<b>Tu local está bloqueado:</b> no se pueden pedir drivers. ${esc(actual.motivo_bloqueo || 'Comunicate con Red Delivery.')}`);
  if (actual.lat == null && actual.estado === 'activo') avisos.push('Falta cargar la ubicación del local. Escribile a Red Delivery.');
  avisos.length ? avisar(avisos.join('<br>')) : $('aviso').classList.add('oculto');
  cargarPedidos();
}

// ---------------------------------------------------------------- bases y condiciones
async function cargarBases() {
  const id = actual.id;
  $('bases').classList.add('oculto'); $('mis-bases').classList.add('oculto');
  const { data } = await sb.rpc('bases_local', { p_comercio: id });
  if (id !== actual.id) return;
  bases = data || null;
  pintarLocal();
  if (!bases || !aCargo()) return;
  if (!bases.falta) { $('mis-bases').classList.remove('oculto'); return; }
  pedirAceptacion($('bases'), actual, bases, () => { toast('✅ Listo, ya aceptaste las bases y condiciones.'); cargarBases(); });
  $('bases').classList.remove('oculto');
}

$('mis-bases').addEventListener('click', () => {
  abrirModal(`${htmlBases(bases.texto)}<hr>${htmlAceptada(actual, bases)}
    <p class="fila"><button class="boton sec" id="cerrar-bases">Volver</button><button class="boton" id="guardar-bases">Imprimir o guardar en PDF</button></p>`);
  $('cerrar-bases').onclick = cerrarModal;
  $('guardar-bases').onclick = () => { if (!imprimirBases(actual, bases)) toast('⚠️ El navegador no dejó abrir la hoja. Permití las ventanas emergentes y probá de nuevo.'); };
});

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
  if ($('telefono').value.replace(/\D/g, '').length < 9) { $('error').textContent = 'Revisá el teléfono: el driver lo necesita para llamar.'; return; }
  if (!monto) { $('error').textContent = 'Cargá el monto del pedido.'; return; }
  $('crear').disabled = true;
  const { data, error } = await sb.rpc('crear_pedido', {
    p_comercio: actual.id,
    p_cliente_nombre: $('cliente').value,
    p_cliente_telefono: $('telefono').value,
    p_monto: monto,
    p_notas: $('notas').value,
  });
  pintarLocal();
  if (error) { $('error').textContent = mensajeError(error); if (/Bases y condiciones/.test(error.message)) cargarBases(); return; }
  const nombre = $('cliente').value.trim(), detalle = $('detalle').value.trim();
  if (detalle) sb.rpc('detallar_pedido', { p_pedido: data.id, p_detalle: detalle }).then(r => { if (r.error) toast('⚠️ El pedido se creó, pero no se guardó qué pidió.'); cargarProductos(); cargarPedidos(); });
  $('form').reset();
  mostrarLink({ numero: data.numero, codigo_link: data.codigo_link, cliente_nombre: nombre }, true);
  cargarPedidos();
});

// ---------------------------------------------------------------- lista
async function cargarPedidos() {
  if (!actual) return;
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const { data, error } = await sb.from('pedidos')
    .select('id, numero, cliente_nombre, cliente_telefono, monto_pedido, forma_pago, notas, detalle, estado, envio, driver_pedido_en, distancia_km, comision_driver, codigo_link, cliente_referencia, creado_en, en_local_en, retirado_en, pago_local_en, entregado_en, cancelado_en, motivo_cancelacion')
    .eq('comercio_id', actual.id)
    .or(`estado.not.in.(${FINALES.join(',')}),creado_en.gte.${hoy.toISOString()}`)
    .order('numero', { ascending: false })
    .limit(1000);
  if (error) { $('lista').innerHTML = `<div class="error">${esc(mensajeError(error))}</div>`; return; }
  pedidos = data;
  const [{ data: est }, { data: pr }] = await Promise.all([
    sb.rpc('mi_estado_comercio', { p_comercio: actual.id }),
    sb.from('problemas').select('*').eq('comercio_id', actual.id).in('estado', ['esperando_version', 'por_confirmar', 'en_revision']),
  ]);
  if (est) { local = est; desfase = new Date(est.ahora) - Date.now(); }
  if (pr) problemas = Object.fromEntries(pr.map(x => [x.pedido_id, x]));
  pintarLocal();
  const conDriver = pedidos.some(p => ['driver_asignado', 'en_local', 'en_camino', 'problema'].includes(p.estado));
  segui = {};
  if (conDriver) {
    const { data: s } = await sb.rpc('seguimiento_comercio', { p_comercio: actual.id });
    (s || []).forEach(x => { segui[x.pedido_id] = x; });
  }
  avisarCambios();
  pintar();
  avisarCierre();
}

// ---------------------------------------------------------------- aviso de cierre
const FH = new Intl.DateTimeFormat('es', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Asuncion' });
const partesFecha = f => Object.fromEntries(FH.formatToParts(new Date(f)).map(x => [x.type, x.value]));
const cuando = f => { const p = partesFecha(f); return `${p.weekday} ${p.day}/${p.month} a las ${p.hour}:${p.minute}${p.hour + p.minute === '1200' ? ' del mediodía' : ''}`; };
const enDias = h => { const d = Math.max(1, Math.round(h / 24)); return d === 1 ? '1 día' : `${d} días`; };
const corta = f => { const p = partesFecha(f); return `${p.day}/${p.month} ${p.hour}:${p.minute}`; };
async function avisarCierre() {
  const id = actual.id;
  if (!aCargo()) { $('aviso-cierre').classList.add('oculto'); return; }
  const { data } = await sb.from('cierres').select('id, numero, total, vence_en, dias, estado').eq('comercio_id', id).in('estado', ['pendiente', 'vencido']).order('numero');
  if (!data || id !== actual.id) return;
  $('aviso-cierre').classList.toggle('oculto', !data.length);
  $('aviso-cierre').innerHTML = data.map(c => `<p style="margin:.2rem 0"><b>${c.estado === 'vencido' ? 'Cierre vencido' : 'Tenés un cierre para pagar'}: ${gs(c.total)}</b> (N° ${c.numero})
    ${c.dias ? `<br>Entran todos los pedidos del <b>${esc(c.dias)}</b>.` : ''}
    <br>${c.estado === 'vencido' ? 'Venció el' : 'Tenés tiempo de pagar hasta el'} <b>${cuando(c.vence_en)}</b>.</p>`).join('') + (data.length ? '<button class="boton sec chico" id="ver-cierres" type="button">Ver el detalle</button>' : '');
  if (data.length) $('ver-cierres').onclick = () => document.querySelector('[data-vista="cierres"]').click();
  // Una sola vez por cierre: sonido y cartelito
  const ultimo = data.at(-1), clave = 'rd-cierre-' + id;
  if (ultimo && Number(localStorage.getItem(clave) || 0) < ultimo.numero) {
    localStorage.setItem(clave, ultimo.numero);
    sonar('suave');
    toast(`🧾 Salió tu cierre N° ${ultimo.numero}: ${gs(ultimo.total)}`);
  }
}

// ---------------------------------------------------------------- seguimiento del driver
function bloqueDriver(p) {
  const s = segui[p.id];
  if (!s) return '';
  const moto = ['moto', s.marca, s.color].filter(Boolean).join(' ');
  let eta = '';
  if (p.estado === 'driver_asignado') {
    const t = textoEta(kmAprox(s.driver_lat, s.driver_lng, actual.lat, actual.lng));
    eta = t ? `Llega a tu local en <b>${t}</b>` : 'Va camino a tu local';
  } else if (p.estado === 'en_local') {
    eta = `<b>Está en tu local.</b> Entregale la bolsa <b>#${p.numero}</b>`;
  } else if (p.estado === 'en_camino') {
    const t = textoEta(kmAprox(s.driver_lat, s.driver_lng, s.cliente_lat, s.cliente_lng));
    eta = t ? `Llega al cliente en <b>${t}</b>` : 'Va camino al cliente';
  }
  const hace = s.ubicacion_en ? Math.round((Date.now() - new Date(s.ubicacion_en)) / 60000) : null;
  return `
    <div class="driver-caja">
      <div>🛵 <b>${esc(s.driver_nombre)}</b> · ${esc(moto)}${s.chapa ? ` · chapa <b>${esc(s.chapa)}</b>` : ''}</div>
      <div>${eta}${hace != null && hace >= 3 ? ` <span class="ayuda">(ubicación de hace ${hace} min)</span>` : ''}</div>
      <div class="fila" style="margin-top:.35rem">
        ${s.driver_lat != null ? `<button class="boton sec chico" data-mapa="${p.id}">Ver en el mapa</button>` : ''}
        ${s.driver_telefono ? `<a class="boton sec chico" href="tel:${esc(s.driver_telefono)}">Llamar al driver</a>` : ''}
        ${problemas[p.id] ? '' : `<button class="boton sec chico" data-problema="${p.id}">⚠️ Tengo un problema</button>`}
      </div>
    </div>`;
}

// Plata del retiro y espera del driver
function bloqueRetiro(p) {
  if (!['driver_asignado', 'en_local', 'en_camino'].includes(p.estado) || problemas[p.id]) return '';
  if (p.pago_local_en) return `<div class="ok">✓ ${ef(p) ? `Te pagó ${gs(adelanto(p))}` : `Le pagaste ${gs(ganaDriver(p))}`} y le entregaste el pedido.</div>${p.estado === 'en_local' ? '<div class="ayuda">Ahora el driver marca en su app que lo retiró.</div>' : ''}`;
  const monto = ef(p) ? adelanto(p) : ganaDriver(p);
  const caja = cajaPlata(ef(p), ef(p) ? 'Al retirar, el driver te paga' : 'Al retirar, pagale al driver', monto,
    ef(p) ? `${gs(p.monto_pedido)} de la comida + ${gs(p.comision_driver)} de su comisión.` : `${gs(p.envio)} del envío − ${gs(p.comision_driver)} de su comisión.`);
  if (p.estado === 'driver_asignado') return caja;
  return `
    ${p.estado === 'en_local' ? `<div class="reloj"><span>Te espera hace</span><b data-desde="${p.en_local_en}"></b></div>
      <div class="ayuda">A los ${ajustes.minutos_espera_local} minutos puede irse, y buscamos otro driver.</div>` : ''}
    ${caja}
    <button class="boton verde ancho" data-retiro="${p.id}">${ef(p) ? 'Me pagó' : 'Le pagué'} ${gs(monto)} y le entregué el pedido</button>`;
}

// ---------------------------------------------------------------- problemas
const MOTIVOS = {
  ausente:   'el cliente no aparece o se arrepintió',
  ubicacion: 'la ubicación está mal marcada',
  local:     'el cliente lo rechaza porque el local se equivocó',
  driver:    'se dañó la comida',
  accidente: 'tuvo un accidente o un robo',
};

function bloqueProblema(p) {
  const x = problemas[p.id];
  if (!x) return '';
  const m = x.al_driver, abs = Math.abs(m);
  if (x.estado === 'esperando_version') {
    return `<div class="problema-caja"><b>Avisaste que el driver no entrega</b>
      <p>Le preguntamos qué pasó. Si no contesta en <b data-hasta="${x.vence_version}"></b>, la app decide que lo cubre él.</p></div>`;
  }
  const titulo = x.origen === 'driver' ? `El driver informó: ${MOTIVOS[x.motivo]}`
    : x.origen === 'comercio' ? 'El driver no contestó: el pedido queda a su cargo' : 'Red Delivery resolvió este pedido';
  const relato = x.origen === 'driver' && x.relato ? `<p>"${esc(x.relato)}"</p>` : '';
  const foto = x.foto ? `<p><button class="boton sec chico" data-foto="${esc(x.foto)}">Ver foto</button></p>` : '';
  if (x.estado === 'en_revision') {
    return `<div class="problema-caja"><h3>${titulo}</h3>${relato}${foto}
      ${cajaPlata(true, 'Red Delivery lo está revisando. Si se aprueba, descontamos de tu cierre', x.cobertura, `y vos ${m > 0 ? 'le devolvés al driver' : 'recibís del driver'} ${gs(abs)}.`)}</div>`;
  }

  const gana = ganaDriver(p);
  let caja, boton;
  if (x.motivo === 'accidente' && x.aprobado) {
    caja = cajaPlata(m < 0, m > 0 ? 'Aprobado. Devolvele al driver' : 'Aprobado. El driver te devuelve', abs, `Los ${gs(x.cobertura)} de la comida se descuentan de tu próximo cierre.`);
  } else if (x.responsable === 'driver') {
    caja = m > 0 ? cajaPlata(false, 'Pagale al driver', m, 'Es su comisión. La comida ya te la había pagado al retirar.')
      : cajaPlata(true, 'El driver te paga', abs, `${gs(gana)} que le diste + ${gs(p.monto_pedido)} de la comida.`);
  } else {
    caja = m > 0 ? cajaPlata(false, 'Pagale al driver', m, `${gs(adelanto(p))} que te adelantó + ${gs(m - adelanto(p))} por el viaje. Él te devuelve la comida.`)
      : cajaPlata(true, 'No tenés que pagarle nada más al driver', 0, `Se queda los ${gs(gana)} del viaje y te devuelve la comida.`);
  }
  boton = m > 0 ? `Pagué ${gs(m)}` : m < 0 ? `Recibí ${gs(abs)}` : 'Recibí la comida';
  const noLlego = x.local_ok == null && (m < 0 || x.devuelve_comida);
  const versionAbierta = x.origen === 'driver' && !x.version_en && new Date(x.vence_version) > Date.now() + desfase;
  return `<div class="problema-caja"><h3>${titulo}</h3>${relato}${foto}${caja}
    ${x.motivo === 'ausente' && ef(p) && !x.sin_restriccion ? '<p class="ayuda">Desde ahora, este cliente solo puede pagar por transferencia.</p>' : ''}
    ${x.driver_ok === false ? '<p class="error">El driver dice que no recibió la plata.</p>' : x.driver_ok ? '<p class="ok">✓ El driver ya confirmó.</p>' : ''}
    ${x.local_ok ? '<p class="ok">✓ Ya confirmaste. Falta el driver.</p>' : `
      ${x.local_ok === false ? '<p class="ayuda">Avisaste que falta algo. Red Delivery lo está mirando. Cuando se arregle, confirmalo acá.</p>' : ''}
      <div class="fila">
        <button class="boton verde" data-confirmo="${x.id}">${boton}</button>
        ${noLlego ? `<button class="boton sec" data-nollego="${x.id}">${m < 0 ? 'No lo recibí' : 'No me devolvió la comida'}</button>` : ''}
        ${versionAbierta ? `<button class="boton sec" data-version="${x.id}">Contar mi versión (<span data-hasta="${x.vence_version}"></span>)</button>` : ''}
      </div>`}
    ${x.version ? `<p class="ayuda">Tu versión: "${esc(x.version)}"</p>` : ''}</div>`;
}

// Lo que el local puede avisar depende de si el driver ya retiró
function abrirProblema(p) {
  const enCamino = p.estado === 'en_camino';
  const opciones = enCamino ? { no_entrega: 'El driver no entrega y no contesta' }
    : { otro_driver: 'Quiero otro driver', cancelar: 'Hay que cancelar el pedido' };
  abrirModal(`
    <h2>¿Qué pasó con el pedido #${p.numero}?</h2>
    ${Object.entries(opciones).map(([k, t], i) => `<label class="check"><input type="radio" name="prob" value="${k}" ${i ? '' : 'checked'}><span>${t}</span></label>`).join('')}
    <label for="relato">Contanos lo sucedido</label><textarea id="relato" rows="3" maxlength="300"></textarea>
    <p class="ayuda">${enCamino ? `Le preguntamos al driver y tiene ${ajustes.minutos_version} minutos para contestar. Primero probá llamarlo.` : 'Todavía no se movió plata: no se cobra nada.'}</p>
    <div id="error-prob" class="error"></div>
    <p class="fila"><button class="boton sec" id="volver">Volver</button><button class="boton" id="enviar-prob">Enviar</button></p>`);
  $('volver').onclick = cerrarModal;
  $('enviar-prob').onclick = async () => {
    $('enviar-prob').disabled = true;
    const { error } = await sb.rpc('reportar_problema_local', { p_pedido: p.id, p_motivo: document.querySelector('input[name="prob"]:checked').value, p_relato: $('relato').value });
    if (error) { $('error-prob').textContent = mensajeError(error); $('enviar-prob').disabled = false; return; }
    cerrarModal();
    cargarPedidos();
  };
}

function abrirVersion(id) {
  const opciones = { no_fue: 'El driver no fue a la casa del cliente', salio_bien: 'El pedido salió bien de mi local', otro: 'Pasó otra cosa' };
  abrirModal(`
    <h2>Tu versión</h2>
    ${Object.entries(opciones).map(([k, t], i) => `<label class="check"><input type="radio" name="ver" value="${k}" ${i ? '' : 'checked'}><span>${t}</span></label>`).join('')}
    <label for="relato">Contanos lo sucedido</label><textarea id="relato" rows="3" maxlength="500"></textarea>
    <div id="error-prob" class="error"></div>
    <p class="fila"><button class="boton sec" id="volver">Volver</button><button class="boton" id="enviar-prob">Enviar</button></p>`);
  $('volver').onclick = cerrarModal;
  $('enviar-prob').onclick = async () => {
    $('enviar-prob').disabled = true;
    const { data, error } = await sb.rpc('contar_version', { p_problema: id, p_motivo: document.querySelector('input[name="ver"]:checked').value, p_texto: $('relato').value });
    if (error) { $('error-prob').textContent = mensajeError(error); $('enviar-prob').disabled = false; return; }
    cerrarModal();
    toast(data.mensaje);
    cargarPedidos();
  };
}

// Llama a la base y muestra el error si lo hay
async function accion(boton, funcion, datos, nuevoPaso) {
  boton.disabled = true;
  const { error } = await sb.rpc(funcion, datos);
  if (error) { toast('⚠️ ' + mensajeError(error)); boton.disabled = false; if (boton.type === 'checkbox') boton.checked = false; }
  else if (nuevoPaso && previos) previos[datos.p_pedido] = nuevoPaso;   // lo hizo el propio local: no hace falta avisarle
  cargarPedidos();
}

function verMapa(p) {
  const s = segui[p.id];
  if (!s) return;
  abrirModal(`
    <h2>Pedido #${p.numero} · ${esc(s.driver_nombre)}</h2>
    <div id="mapa" class="mapa" style="height:340px"></div>
    <p class="ayuda">Naranja: tu local · Verde: el driver · Azul: el cliente</p>
    <p><button class="boton sec ancho" id="cerrar">Cerrar</button></p>`);
  const m = L.map('mapa');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  const puntos = [];
  if (actual.lat != null) { L.circleMarker([actual.lat, actual.lng], { radius: 8, color: '#E8590C', fillOpacity: .9 }).addTo(m).bindTooltip('Tu local'); puntos.push([actual.lat, actual.lng]); }
  if (s.cliente_lat != null) { L.marker([s.cliente_lat, s.cliente_lng]).addTo(m).bindTooltip(p.cliente_nombre); puntos.push([s.cliente_lat, s.cliente_lng]); }
  if (s.driver_lat != null) { L.circleMarker([s.driver_lat, s.driver_lng], { radius: 9, color: '#1C7C54', fillOpacity: 1 }).addTo(m).bindTooltip('Driver', { permanent: true }); puntos.push([s.driver_lat, s.driver_lng]); }
  puntos.length > 1 ? m.fitBounds(puntos, { padding: [30, 30] }) : m.setView(puntos[0] || ASUNCION, 15);
  $('cerrar').onclick = cerrarModal;
  setTimeout(() => m.invalidateSize(), 50);
}

// ---------------------------------------------------------------- avisos con sonido
const AVISOS = {
  cotizado:        ['📍', 'El cliente ya vio el total. Está eligiendo cómo paga.', 'suave'],
  transferencia:   ['💳', 'El cliente paga por transferencia. Cuando llegue, marcala.', 'suave'],
  preparando:      ['🍳', 'El cliente paga en efectivo. Ya podés cocinar.', 'alegre'],
  driver_asignado: ['🛵', 'Un driver aceptó y va a tu local.', 'alegre'],
  en_local:        ['🏪', 'El driver llegó a tu local.', 'alegre'],
  en_camino:       ['🚀', 'El pedido salió hacia el cliente.', 'suave'],
  entregado:       ['✅', 'Pedido entregado.', 'alegre'],
  sin_driver:      ['⚠️', 'No se encontró driver por ahora.', 'alerta'],
};
let audio = null;
const sonidoActivo = () => localStorage.getItem('rd-sonido') === '1';

function sonar(tipo) {
  if (!sonidoActivo()) return;
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    const notas = { alegre: [660, 880, 1100], suave: [660, 880], alerta: [440, 330, 440] }[tipo] || [880];
    notas.forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = 'sine'; o.frequency.value = f;
      const t = audio.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.17);
    });
  } catch (e) { /* el navegador no permite sonido */ }
}

function toast(texto) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = texto;
  let caja = $('avisos');   // si llegan varios juntos, se apilan
  if (!caja) { caja = document.createElement('div'); caja.id = 'avisos'; document.body.appendChild(caja); }
  caja.appendChild(t);
  while (caja.children.length > 5) caja.firstChild.remove();
  setTimeout(() => t.remove(), 7000);
}

const pasoDe = p => GRUPOS.transferencia[1](p) ? 'transferencia' : p.estado;
function avisarCambios() {
  const ahora = Object.fromEntries(pedidos.map(p => [p.id, pasoDe(p)]));
  if (previos) {
    for (const p of pedidos) {
      const antes = previos[p.id], paso = pasoDe(p);
      const loDejo = ['driver_asignado', 'en_local'].includes(antes) && paso === 'buscando_driver';
      if (!antes || antes === paso || !(AVISOS[paso] || loDejo)) continue;
      const [icono, texto, tipo] = loDejo ? ['⚠️', 'El driver dejó el pedido. Ya estamos buscando otro.', 'alerta'] : AVISOS[paso];
      const s = segui[p.id];
      const quien = p.estado === 'driver_asignado' && s ? `${s.driver_nombre} aceptó y va a tu local.` : texto;
      const msj = `${icono} Pedido #${p.numero} (${p.cliente_nombre}): ${quien}`;
      sonar(tipo);
      toast(msj);
      if (sonidoActivo() && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
        new Notification('Red Delivery', { body: msj, icon: 'img/icono.png' });
      }
    }
  }
  previos = ahora;

  const probAhora = Object.fromEntries(Object.values(problemas).map(x => [x.id, `${x.estado} ${x.al_driver} ${x.driver_ok}`]));
  if (previosProb) {
    for (const x of Object.values(problemas)) {
      if (previosProb[x.id] === probAhora[x.id] || (x.estado === 'esperando_version')) continue;
      const p = pedidos.find(y => y.id === x.pedido_id);
      sonar('alerta');
      toast(`⚠️ Pedido #${p?.numero ?? ''}: hay novedades de un problema. Mirá "En curso".`);
    }
  }
  previosProb = probAhora;
}

function pintarBotonSonido() {
  $('sonido').textContent = sonidoActivo() ? '🔔 Avisos con sonido: activados' : '🔕 Activar avisos con sonido';
  $('sonido').classList.toggle('verde-suave', sonidoActivo());
}
$('sonido').addEventListener('click', async () => {
  if (sonidoActivo()) { localStorage.removeItem('rd-sonido'); pintarBotonSonido(); return; }
  localStorage.setItem('rd-sonido', '1');
  if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  pintarBotonSonido();
  sonar('alegre');
  toast('🔔 Listo: vas a escuchar un aviso cuando el driver acepte, llegue a tu local y entregue.');
});
// Los navegadores solo dejan sonar después de un toque en la página
document.addEventListener('click', () => { if (sonidoActivo()) { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } }, { once: true });
pintarBotonSonido();

// Lo que le toca hacer al local antes de que haya driver
const total = p => p.monto_pedido + p.envio;
function bloquePaso(p) {
  if (p.estado === 'esperando_ubicacion') return '<div class="ayuda">El envío y el total aparecen cuando el cliente marca su ubicación.</div>';
  if (p.estado === 'cotizado') {
    return `<div class="siguiente"><div class="ayuda">${p.forma_pago ? 'El cliente ya vio este total en su link.' : 'El cliente ve este total en su link y elige cómo pagar. Si te contesta por WhatsApp, marcalo vos:'}</div>
      <label class="check" style="margin-top:.4rem"><input type="checkbox" data-llego="${p.id}"><span>Verifiqué que llegaron ${gs(total(p))}</span></label>
      <div class="ayuda">Todavía no cocines. Cuando lo marques, pasa a cocina.</div>
      ${p.monto_pedido <= ajustes.tope_efectivo ? `<p style="margin:.4rem 0 0"><button class="boton sec chico" data-efectivo="${p.id}">Paga en efectivo</button></p>` : ''}</div>`;
  }
  if (p.estado === 'preparando') {
    return `<div class="siguiente"><button class="boton" data-pedir="${p.id}">🛵 Pedir driver</button>
      <div class="ayuda">Tocalo unos 10 minutos antes de que esté lista la comida.</div></div>`;
  }
  if (p.estado === 'buscando_driver') return '<div class="ayuda">Te avisamos cuando un driver acepte.</div>';
  return '';
}
const pastilla = p => GRUPOS.cotizando[1](p) ? [p.estado === 'cotizado' ? 'Eligiendo cómo paga' : 'Esperando su ubicación', '']
  : GRUPOS.transferencia[1](p) ? ['Falta la transferencia', 'toca'] : [ESTADOS[p.estado] || p.estado, p.estado === 'en_local' ? 'toca' : p.estado];
const coincide = p => {
  const t = busca.toLowerCase().replace('#', '').trim(), n = t.replace(/\D/g, '');
  return !t || p.cliente_nombre.toLowerCase().includes(t) || (n && (String(p.numero).includes(n) || (n.length >= 3 && (p.cliente_telefono || '').replace(/\D/g, '').includes(n))));
};
$('buscar').addEventListener('input', () => { busca = $('buscar').value; pintar(); });
$('grupos').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { grupo = b.dataset.grupo; pintar(); } });

function pintar() {
  const curso = pedidos.filter(p => !FINALES.includes(p.estado));
  const hoy = pedidos.filter(p => FINALES.includes(p.estado));
  $('n-curso').textContent = curso.length ? `(${curso.length})` : '';
  $('n-hoy').textContent = hoy.length ? `(${hoy.length})` : '';
  if (vista === 'cierres') { pintarCierres(); return; }
  if (vista === 'reportes') { if (!$('rep')) pintarReportes(); return; }
  if (vista === 'equipo') { if (!$('eq-form')) pintarEquipo(); return; }   // no se repinta solo: se perdería lo que estás escribiendo
  if (vista === 'curso') {
    $('grupos').innerHTML = Object.entries(GRUPOS).map(([k, [t, f]]) => `<button type="button" class="boton sec chico ${k === grupo ? 'activa' : ''}" aria-pressed="${k === grupo}" data-grupo="${k}">${t} (${curso.filter(f).length})</button>`).join('');
  }
  const lista = vista === 'curso' ? curso.filter(GRUPOS[grupo][1]).filter(coincide).sort((a, b) => orden(a) - orden(b) || a.numero - b.numero) : hoy;
  if (!lista.length) {
    $('lista').innerHTML = `<div class="vacio">${vista !== 'curso' ? 'Todavía no hay pedidos terminados hoy.' : curso.length ? 'No hay pedidos acá.' : 'No hay pedidos en curso.'}</div>`;
    return;
  }
  $('lista').innerHTML = lista.map(p => `
    <div class="pedido">
      <div>
        <b>#${p.numero} · ${esc(p.cliente_nombre)}</b> <span class="pastilla ${pastilla(p)[1]}">${pastilla(p)[0]}</span>
        <div class="dato">
          Pedido ${gs(p.monto_pedido)}${p.envio ? ` + envío ${gs(p.envio)} (${String(p.distancia_km).replace('.', ',')} km) = <b>${gs(total(p))}</b>` : ''}
          ${p.forma_pago ? `· ${ef(p) ? 'Efectivo' : 'Transferencia'}` : ''}
        </div>
        ${bloquePaso(p)}
        ${p.cliente_referencia ? `<div class="dato">Referencia: ${esc(p.cliente_referencia)}</div>` : ''}
        ${p.motivo_cancelacion ? `<div class="dato">Motivo: ${esc(p.motivo_cancelacion)}</div>` : ''}
        ${p.detalle ? `<div class="dato">Pidió: <b>${esc(p.detalle)}</b></div>` : ''}
        <div class="dato">${p.cliente_telefono ? `Tel. ${esc(p.cliente_telefono)} · ` : ''}Creado ${new Date(p.creado_en).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit' })}</div>
        ${p.estado === 'buscando_driver' && ['demora_local', 'driver_cancela', 'local_pide_otro', 'admin'].includes(local.salidas?.[p.id]) ? `<p>${{
          demora_local: `<b>El driver esperó ${ajustes.minutos_espera_local} minutos y se fue.</b> `, driver_cancela: '<b>El driver no pudo seguir.</b> ' }[local.salidas[p.id]] || ''}Ya estamos buscando otro automáticamente. Tené el pedido listo.</p>` : ''}
        ${bloqueDriver(p)}
        ${bloqueRetiro(p)}
        ${bloqueProblema(p)}
      </div>
      <div class="acciones">
        ${!FINALES.includes(p.estado) ? `<button class="boton sec chico" data-link="${p.id}">Link del cliente</button>` : ''}
        ${p.estado === 'esperando_ubicacion' ? `<button class="boton sec chico" data-ubic="${p.id}">Cargar ubicación</button>` : ''}
        ${CANCELABLES.includes(p.estado) ? `<button class="boton sec chico" data-cancelar="${p.id}">Cancelar</button>` : ''}
      </div>
    </div>`).join('');
  pintarRelojes();
}

// Cierres cada 48 h: servicio del local + comisión del driver (que el local ya cobró o descontó al retirar)
const cierresAbiertos = new Set();   // cierres con el detalle desplegado
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// Tabla con el detalle pedido por pedido
function tablaDetalle(pedidos) {
  const tServ = pedidos.reduce((s, p) => s + p.comision_comercio, 0);
  const tCom = pedidos.reduce((s, p) => s + p.comision_driver, 0);
  return `<div style="overflow-x:auto"><table class="detalle-cierre">
    <tr><th>Pedido</th><th class="no-cel">Entregado</th><th class="num">Tu servicio</th><th class="num">Comisión del driver</th><th class="num">Total</th></tr>
    ${pedidos.map(p => `<tr>
      <td>#${p.numero} · ${esc(p.cliente_nombre)}<small class="solo-cel">${corta(p.entregado_en)}</small></td>
      <td class="no-cel">${corta(p.entregado_en)}</td>
      <td class="num">${gs(p.comision_comercio)}</td><td class="num">${gs(p.comision_driver)}</td>
      <td class="num"><b>${gs(p.comision_comercio + p.comision_driver)}</b></td></tr>`).join('')}
    <tr class="total"><td><b>Total</b></td><td class="no-cel"></td>
      <td class="num"><b>${gs(tServ)}</b></td><td class="num"><b>${gs(tCom)}</b></td>
      <td class="num"><b>${gs(tServ + tCom)}</b></td></tr>
  </table></div>`;
}

async function pintarCierres() {
  const campos = 'numero, cliente_nombre, entregado_en, comision_comercio, comision_driver, cierre_id';
  const [ci, sc, de, px, dt] = await Promise.all([
    sb.from('cierres').select('*, cierre_descuentos(monto, descuentos(concepto))').eq('comercio_id', actual.id).order('numero', { ascending: false }).limit(50),
    sb.from('pedidos').select(campos).eq('comercio_id', actual.id).eq('estado', 'entregado').is('cierre_id', null).order('numero'),
    sb.from('descuentos').select('concepto, monto, usado').eq('comercio_id', actual.id),
    sb.rpc('proximo_cierre', { p_comercio: actual.id }),
    sb.rpc('datos_para_transferir'),
  ]);
  if (vista !== 'cierres') return;
  if (ci.error) { $('lista').innerHTML = `<div class="error">${esc(mensajeError(ci.error))}</div>`; return; }
  const data = ci.data;
  const sinCerrar = sc.data || [];
  const aFavor = (de.data || []).reduce((s, d) => s + d.monto - d.usado, 0);

  // Detalle de los cierres desplegados
  const detalles = {};
  const abiertos = data.filter(c => cierresAbiertos.has(c.id)).map(c => c.id);
  if (abiertos.length) {
    const { data: ped } = await sb.from('pedidos').select(campos).in('cierre_id', abiertos).order('numero');
    (ped || []).forEach(p => { (detalles[p.cierre_id] ||= []).push(p); });
  }
  if (vista !== 'cierres') return;

  const sServ = sinCerrar.reduce((s, p) => s + p.comision_comercio, 0);
  const sCom = sinCerrar.reduce((s, p) => s + p.comision_driver, 0);
  const etiqueta = { pendiente: 'Pendiente de transferir', pagado: 'Pagado', vencido: 'Vencido' };
  const clase = { pendiente: 'esperando_ubicacion', pagado: 'entregado', vencido: 'cancelado' };
  $('lista').innerHTML = `
    <p class="ayuda">Cada cierre junta todos los pedidos de ${enDias(ajustes.horas_cierre)} y sale a las ${String(ajustes.hora_cierre).slice(0, 5)} del día siguiente. Pagás hasta las ${String(ajustes.hora_pago).slice(0, 5)}, ${enDias(ajustes.horas_para_rendir)} después de que sale; si no, no se pueden pedir drivers hasta ponerse al día.</p>
    <div class="tarjeta" style="background:var(--fondo);margin-bottom:.75rem">
      <b>Datos para transferir</b>
      <p style="white-space:pre-wrap;margin:.4rem 0 0">${dt.data ? esc(dt.data) : 'Escribinos a reddeliverypy@gmail.com y te pasamos los datos de la cuenta.'}</p>
      ${/^Alias: /m.test(dt.data || '') ? `<button class="boton sec chico" type="button" style="margin-top:.5rem" data-copiar="${esc(dt.data.match(/^Alias: (.*)$/m)[1])}">Copiar alias</button>` : ''}
    </div>
    <div class="tarjeta" style="background:var(--fondo);margin-bottom:.75rem">
      <b>Acumulado para el próximo cierre</b> · ${plural(sinCerrar.length, 'pedido', 'pedidos')}
      ${px.data ? `<ul class="fechas-cierre">
        <li><span>Entran todos los pedidos del</span><b>${esc(px.data.dias)}</b></li>
        <li><span>El cierre sale el</span><b>${cuando(px.data.hasta)}</b></li>
        <li><span>Pagás hasta el</span><b>${cuando(px.data.vence)}</b></li></ul>` : ''}
      <div class="resumen-cierre">
        <div><span class="ayuda">Tu servicio</span><b>${gs(sServ)}</b></div>
        <div><span class="ayuda">Comisión del driver, ya la tenés</span><b>${gs(sCom)}</b></div>
        ${aFavor ? `<div><span class="ayuda">Comida que cubrimos</span><b style="color:var(--verde)">− ${gs(aFavor)}</b></div>` : ''}
        <div><span class="ayuda">Total a transferir</span><b style="color:var(--naranja-osc)">${gs(Math.max(0, sServ + sCom - aFavor))}</b></div>
      </div>
      ${sinCerrar.length ? tablaDetalle(sinCerrar) : ''}
    </div>
    ${data.length ? data.map(c => `
      <div class="pedido">
        <div><b>Cierre N° ${c.numero}</b> <span class="pastilla ${clase[c.estado]}">${etiqueta[c.estado]}</span>
          <div class="dato">Pedidos #${c.desde_pedido} a #${c.hasta_pedido} · ${plural(c.cantidad, 'entregado', 'entregados')}</div>
          ${c.dias ? `<div class="dato">Pedidos del ${esc(c.dias)}</div>` : ''}
          <div class="dato">${c.total_envios > 0 ? `Envíos ${gs(c.total_envios)} + ` : ''}Tu servicio ${gs(c.total_comision)}${c.total_comision_driver > 0 ? ` + comisión del driver ${gs(c.total_comision_driver)}` : ''}</div>
          ${(c.cierre_descuentos || []).map(d => `<div class="dato ok">${esc(d.descuentos?.concepto)}: − ${gs(d.monto)}</div>`).join('')}
          <div class="dato">${c.estado === 'pagado' ? `Pagado el ${new Date(c.pagado_en).toLocaleDateString('es-PY')}` : `Pagás hasta el ${cuando(c.vence_en)}`}</div>
        </div>
        <div class="acciones" style="flex-direction:column;align-items:flex-end">
          <b style="font-size:1.15rem">${gs(c.total)}</b>
          <button class="boton sec chico" data-detalle="${c.id}">${cierresAbiertos.has(c.id) ? 'Ocultar detalle' : 'Ver detalle'}</button>
        </div>
        ${cierresAbiertos.has(c.id) ? `<div style="grid-column:1/-1">${tablaDetalle(detalles[c.id] || [])}</div>` : ''}
      </div>`).join('') : '<div class="vacio">Todavía no tenés cierres.</div>'}`;
}

// ---------------------------------------------------------------- qué pidió: botones con lo que más se vende
async function cargarProductos() {
  const id = actual.id, { data } = await sb.rpc('productos_local', { p_comercio: id });
  if (id !== actual.id) return;
  $('productos').innerHTML = (data || []).map(n => `<button type="button" class="boton sec chico" data-producto="${esc(n)}">+ ${esc(n)}</button>`).join('');
}
$('productos').addEventListener('click', ev => {
  const n = ev.target.closest('[data-producto]')?.dataset.producto;
  if (!n) return;
  // Si ya está, suma uno; si no, lo agrega
  const items = $('detalle').value.split(',').map(x => x.trim()).filter(Boolean);
  const i = items.findIndex(x => x.replace(/^\d+\s+/, '').toLowerCase() === n.toLowerCase());
  if (i < 0) items.push('1 ' + n); else items[i] = `${(parseInt(items[i], 10) || 1) + 1} ${n}`;
  $('detalle').value = items.join(', ').slice(0, 300);
});

// ---------------------------------------------------------------- reportes (solo el encargado)
let repDias = 30;
const DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
// Barras horizontales con su número al lado; todas del mismo color porque miden lo mismo
const barras = filas => {
  const max = Math.max(1, ...filas.map(f => f.n));
  return `<div class="barras">${filas.map(f => `<div class="b-fila" title="${esc(f.ayuda || '')}"><span>${esc(f.t)}</span><span class="b-pista"><i style="width:${f.n / max * 100}%"></i></span><b>${f.n}</b></div>`).join('')}</div>`;
};
async function pintarReportes() {
  const id = actual.id, dias = repDias;
  const { data: r, error } = await sb.rpc('reporte_local', { p_comercio: id, p_dias: dias });
  if (vista !== 'reportes' || id !== actual.id || dias !== repDias) return;
  const filtro = `<div class="filtros">${[7, 30, 90].map(d => `<button class="boton sec chico ${d === dias ? 'activa' : ''}" data-dias="${d}">Últimos ${d} días</button>`).join('')}<button class="boton sec chico" data-clientes="1">⬇ Descargar mis clientes (Excel)</button></div>`;
  if (error) { $('lista').innerHTML = `<div class="error">${esc(mensajeError(error))}</div>`; return; }
  if (!r.pedidos) { $('lista').innerHTML = `<div id="rep">${filtro}<div class="vacio">Todavía no hay pedidos entregados en estos días.</div></div>`; return; }
  const cambio = (n, a) => !a ? '' : `<span class="ayuda">${n === a ? 'Igual que' : `${Math.round(Math.abs(n - a) / a * 100)}% ${n > a ? 'más' : 'menos'} que`} los ${dias} días anteriores</span>`;
  // Horas seguidas, sin huecos, en el orden de la noche
  const o1 = r.horas[0].orden, o2 = r.horas.at(-1).orden, base = r.horas[0].hora - o1;
  const horas = Array.from({ length: o2 - o1 + 1 }, (_, i) => { const h = (base + o1 + i + 24) % 24, x = r.horas.find(y => y.hora === h); return { t: `${h} a ${(h + 1) % 24} h`, n: x?.pedidos || 0, ayuda: `Vendiste ${gs(x?.ventas)}` }; });
  const semana = DIAS.map((t, i) => { const x = r.dias.find(y => y.dia === i + 1); return { t, n: x?.pedidos || 0, ayuda: `Vendiste ${gs(x?.ventas)}` }; });
  const mejor = l => { const m = Math.max(...l.map(x => x.n)), x = l.filter(y => y.n === m); return x.length === 1 ? x[0].t : ''; };   // con empate no hay un mejor
  $('lista').innerHTML = `<div id="rep">${filtro}
    <div class="resumen-cierre">
      <div><span class="ayuda">Vendiste en comida</span><b>${gs(r.ventas)}</b>${cambio(r.ventas, r.ventas_antes)}</div>
      <div><span class="ayuda">Pedidos entregados</span><b>${r.pedidos}</b>${cambio(r.pedidos, r.pedidos_antes)}</div>
      <div><span class="ayuda">Promedio por pedido</span><b>${gs(r.ventas / r.pedidos)}</b></div>
      <div><span class="ayuda">Clientes</span><b>${r.clientes}</b><span class="ayuda">${r.repiten} ${r.repiten === 1 ? 'pidió' : 'pidieron'} más de una vez</span></div>
    </div>
    <h3>Quién te pide más</h3>
    <div style="overflow-x:auto"><table class="detalle-cierre">
      <tr><th>Cliente</th><th class="no-cel">Teléfono</th><th class="num">Pedidos</th><th class="num">Compró</th><th class="num">Último</th></tr>
      ${r.mejores.map(c => `<tr><td>${esc(c.nombre)}<small class="solo-cel">${esc(c.telefono)}</small></td><td class="no-cel">${esc(c.telefono)}</td><td class="num"><b>${c.pedidos}</b></td><td class="num">${gs(c.total)}</td><td class="num">${c.ultimo}</td></tr>`).join('')}
    </table></div>
    <h3>Qué se vende más</h3>
    ${r.productos.length ? barras(r.productos.map(p => ({ t: p.nombre, n: p.cantidad }))) + (r.con_detalle < r.pedidos ? `<p class="ayuda">Sale de ${r.con_detalle} de tus ${r.pedidos} pedidos: los que tienen cargado "¿Qué pidió?".</p>` : '')
      : '<p class="ayuda">Completá "¿Qué pidió?" al crear cada pedido y acá vas a ver lo que más se vende.</p>'}
    <h3>A qué hora te piden más</h3>
    <p class="ayuda">${mejor(horas) ? `Tu mejor hora es de <b>${mejor(horas)}</b>. ` : ''}El número es la cantidad de pedidos.</p>${barras(horas)}
    <h3>Qué día te piden más</h3>
    ${mejor(semana) ? `<p class="ayuda">Tu mejor día es el <b>${mejor(semana)}</b>.</p>` : ''}${barras(semana)}
    <p class="ayuda">Pagaron en efectivo ${r.efectivo} y por transferencia ${r.pedidos - r.efectivo}. Pedidos cancelados: ${r.cancelados}.</p></div>`;
}

// Lista completa de clientes en Excel: todos sus pedidos entregados, sin límite de días
async function descargarClientes(boton) {
  const { id, nombre } = actual;
  boton.disabled = true;
  const { data, error } = await sb.rpc('clientes_local', { p_comercio: id });
  boton.disabled = false;
  if (error) { toast('⚠️ ' + mensajeError(error)); return; }
  if (!data.length) { toast('Todavía no tenés clientes con pedidos entregados.'); return; }
  const columnas = [
    { titulo: 'Cliente', ancho: 28 }, { titulo: 'Teléfono', ancho: 18 }, { titulo: 'Pedidos', ancho: 10, tipo: 'numero' },
    { titulo: 'Compró en total (Gs.)', ancho: 22, tipo: 'numero' }, { titulo: 'Promedio por pedido (Gs.)', ancho: 25, tipo: 'numero' },
    { titulo: 'Primer pedido', ancho: 15, tipo: 'fecha' }, { titulo: 'Último pedido', ancho: 15, tipo: 'fecha' }, { titulo: 'Lo que más pide', ancho: 28 }];
  const hoy = new Date(Date.now() + desfase).toLocaleDateString('en-CA', { timeZone: 'America/Asuncion' });
  descargar(crearExcel('Clientes', columnas, data.map(c => [c.nombre, c.telefono, c.pedidos, c.total, Math.round(c.total / c.pedidos), c.primero, c.ultimo, c.favorito])),
    `Clientes ${nombre.replace(/[\\/:*?"<>|]/g, '').trim()} ${hoy}.xlsx`);
  toast(`✅ Descargaste ${plural(data.length, 'cliente', 'clientes')}.`);
}

// ---------------------------------------------------------------- personal del local (solo el encargado)
const ROL = { dueno: 'Encargado', cajero: 'Operación' };
const LINK_EQUIPO = BASE_LINK.replace('p.html?c=', 'equipo.html');
async function pintarEquipo() {
  const { data, error } = await sb.rpc('equipo_local', { p_comercio: actual.id });
  if (vista !== 'equipo') return;
  if (error) { $('lista').innerHTML = `<div class="error">${esc(mensajeError(error))}</div>`; return; }
  $('lista').innerHTML = `
    <p class="ayuda"><b>Operación</b> carga pedidos, verifica las transferencias y pide drivers. <b>Encargado</b> hace todo eso y además ve los cierres y maneja el personal.</p>
    ${data.map(x => `<div class="pedido"><div><b>${esc(x.email)}</b>${x.yo ? ' (vos)' : ''} <span class="pastilla ${x.rol === 'dueno' ? 'entregado' : ''}">${ROL[x.rol]}</span>
        ${x.pendiente ? '<div class="dato">Falta que cree su contraseña.</div>' : ''}</div>
      <div class="acciones">${x.pendiente ? `<button class="boton sec chico" data-invitar="${esc(x.email)}">Copiar mensaje</button>` : ''}
        ${x.yo ? '' : `<button class="boton sec chico" data-quitar="${esc(x.email)}">Quitar</button>`}</div></div>`).join('')}
    <form id="eq-form" class="tarjeta" style="background:var(--fondo);margin-top:.75rem">
      <b>Agregar a alguien</b>
      <label for="eq-mail">Su correo</label><input id="eq-mail" type="email" maxlength="120" required>
      <label class="check"><input type="radio" name="eq-rol" value="cajero" checked><span>Operación: solo pedidos</span></label>
      <label class="check"><input type="radio" name="eq-rol" value="dueno"><span>Encargado: también cierres y personal</span></label>
      <div id="eq-error" class="error"></div>
      <p style="margin-bottom:0"><button class="boton" id="eq-agregar">Agregar</button></p>
    </form>`;
  $('eq-form').onsubmit = async ev => {
    ev.preventDefault();
    const mail = $('eq-mail').value.trim().toLowerCase();
    $('eq-agregar').disabled = true;
    const { data: yaTenia, error: e } = await sb.rpc('agregar_personal', { p_comercio: actual.id, p_email: mail, p_rol: document.querySelector('input[name="eq-rol"]:checked').value });
    if (e) { $('eq-error').textContent = mensajeError(e); $('eq-agregar').disabled = false; return; }
    await pintarEquipo();
    yaTenia ? toast('✅ Listo: ya puede entrar con su cuenta.') : mostrarInvitacion(mail);
  };
}
function mostrarInvitacion(mail) {
  const mensaje = `Hola! Te agregué al panel de pedidos de ${actual.nombre} en Red Delivery. Creá tu contraseña acá, con tu correo ${mail}: ${LINK_EQUIPO}`;
  abrirModal(`<h2>Mandale este mensaje</h2><p>Con ese link crea su propia contraseña. Vos no necesitás saberla.</p>
    <div class="link-caja">${esc(mensaje)}</div>
    <p class="fila"><button class="boton" id="copiar-inv">Copiar mensaje</button><button class="boton sec" id="cerrar">Listo</button></p>`);
  $('copiar-inv').onclick = e => copiar(mensaje, e.target);
  $('cerrar').onclick = cerrarModal;
}
async function quitarPersonal(mail) {
  if (!await confirmar(`¿Quitar a ${mail}? Ya no va a poder entrar al panel de ${actual.nombre}.`)) return;
  const { error } = await sb.rpc('quitar_personal', { p_comercio: actual.id, p_email: mail });
  if (error) { toast('⚠️ ' + mensajeError(error)); return; }
  pintarEquipo();
}

document.querySelectorAll('[data-vista]').forEach(b => b.addEventListener('click', () => {
  vista = b.dataset.vista;
  $('filtros').classList.toggle('oculto', vista !== 'curso');
  document.querySelectorAll('[data-vista]').forEach(x => x.classList.toggle('activa', x === b));
  pintar();
}));

$('lista').addEventListener('change', ev => {
  const c = ev.target.closest('[data-llego]');
  if (c) accion(c, 'confirmar_pago', { p_pedido: c.dataset.llego, p_forma: 'pagado' }, 'preparando');
});
$('lista').addEventListener('click', async ev => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.dataset.detalle) {
    cierresAbiertos.has(b.dataset.detalle) ? cierresAbiertos.delete(b.dataset.detalle) : cierresAbiertos.add(b.dataset.detalle);
    pintarCierres();
    return;
  }
  const d = b.dataset;
  if (d.copiar) { copiar(d.copiar, b); return; }
  if (d.dias) { repDias = Number(d.dias); pintarReportes(); return; }
  if (d.clientes) { descargarClientes(b); return; }
  if (d.invitar) { mostrarInvitacion(d.invitar); return; }
  if (d.quitar) { quitarPersonal(d.quitar); return; }
  if (d.efectivo) { accion(b, 'confirmar_pago', { p_pedido: d.efectivo, p_forma: 'efectivo' }, 'preparando'); return; }
  if (d.pedir) { accion(b, 'pedir_driver', { p_pedido: d.pedir }, 'buscando_driver'); return; }
  if (d.retiro) { accion(b, 'confirmar_retiro', { p_pedido: d.retiro }); return; }
  if (d.confirmo) { accion(b, 'confirmar_problema', { p_problema: d.confirmo, p_ok: true }); return; }
  if (d.nollego) {
    if (await confirmar('¿Avisar que no lo recibiste? Red Delivery lo va a revisar.')) accion(b, 'confirmar_problema', { p_problema: d.nollego, p_ok: false });
    return;
  }
  if (d.version) { abrirVersion(d.version); return; }
  if (d.foto) { verFoto(d.foto); return; }
  if (d.problema) { abrirProblema(pedidos.find(x => x.id === d.problema)); return; }
  const p = pedidos.find(x => x.id === (b.dataset.link || b.dataset.ubic || b.dataset.cancelar || b.dataset.mapa));
  if (!p) return;
  if (b.dataset.mapa) verMapa(p);
  if (b.dataset.link) mostrarLink(p, false);
  if (b.dataset.ubic) cargarUbicacion(p);
  if (b.dataset.cancelar) cancelar(p);
});

async function verFoto(archivo) {
  const { data, error } = await sb.storage.from('documentos').createSignedUrl(archivo, 120);
  if (error) { toast('⚠️ No se pudo abrir la foto.'); return; }
  abrirModal(`<img src="${esc(data.signedUrl)}" alt="Foto del problema" style="max-width:100%;border-radius:10px"><p><button class="boton sec ancho" id="cerrar">Cerrar</button></p>`);
  $('cerrar').onclick = cerrarModal;
}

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
  const mensaje = `Hola ${primer}, tu pedido de ${actual.nombre} va con Red Delivery. Marcá tu ubicación acá y te sale el total con el envío: ${link}\nCon el mismo link elegís cómo pagar y seguís tu pedido en vivo.`;
  abrirModal(`
    <h2>${nuevo ? `Pedido #${p.numero} creado` : `Link del pedido #${p.numero}`}</h2>
    <p>Mandale este link a tu cliente por tu WhatsApp. Ahí marca su ubicación, ve el total, elige cómo pagar y después sigue el pedido.</p>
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
