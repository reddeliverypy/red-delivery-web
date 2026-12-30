// Panel de administración de Red Delivery (solo para el rol admin)
import { sb, ASUNCION, gs, ESTADOS, esc, mensajeError } from './config.js';
import { avisar, confirmar, pedirTexto } from './dialogos.js';

const $ = id => document.getElementById(id);
const fecha = t => t ? new Date(t).toLocaleString('es-PY', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Asuncion' }) : '—';
const minutos = t => Math.round((Date.now() - new Date(t)) / 60000);
const DOCS = { cedula_frente: 'Cédula (frente)', cedula_dorso: 'Cédula (dorso)', licencia: 'Licencia', cedula_verde: 'Cédula verde', mochila: 'Mochila térmica', seguro: 'Póliza de seguro' };

let vista = 'vivo';
let mapa = null;
let reloj = null;

// ---------------------------------------------------------------- inicio
async function iniciar() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) { location.href = 'index.html'; return; }
  const { data: perfil } = await sb.from('perfiles').select('rol').eq('id', user.id).single();
  if (perfil?.rol !== 'admin') { location.href = 'comercio.html'; return; }
  $('usuario').textContent = user.email;
  if (!(await verificacion2Pasos())) return;
  contadores();
  mostrar();
}

// ---------------------------------------------------------------- verificación en 2 pasos
// El panel solo se abre con contraseña + código de 6 números de la app autenticadora.
async function verificacion2Pasos() {
  const { data: nivel } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (nivel?.currentLevel === 'aal2') return true;
  document.querySelector('.pestanas').classList.add('oculto');
  const { data: f } = await sb.auth.mfa.listFactors();
  const activa = (f?.totp || []).find(x => x.status === 'verified');
  activa ? pedirCodigo(activa.id) : activar2Pasos(f);
  return false;
}

function formCodigo(titulo, intro, boton) {
  return `
    <section class="tarjeta" style="max-width:460px;margin:1rem auto">
      <h1>${titulo}</h1>
      ${intro}
      <label for="codigo-2fa">Código de 6 números</label>
      <input id="codigo-2fa" class="codigo-2fa" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="000000">
      <div id="error-2fa" class="error"></div>
      <p><button class="boton ancho" id="verificar-2fa">${boton}</button></p>
    </section>`;
}

async function verificarCodigo(factorId) {
  const code = $('codigo-2fa').value.replace(/\D/g, '');
  if (code.length !== 6) { $('error-2fa').textContent = 'Escribí los 6 números que muestra la app.'; return; }
  $('verificar-2fa').disabled = true;
  const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) {
    $('error-2fa').textContent = 'El código no es correcto o ya cambió. Probá con el que aparece ahora en la app.';
    $('verificar-2fa').disabled = false;
    return;
  }
  location.reload();
}

function pedirCodigo(factorId) {
  $('vista').innerHTML = formCodigo('Verificación en 2 pasos',
    '<p>Abrí la app autenticadora de tu celular y escribí el código de <b>Red Delivery</b>.</p>', 'Entrar al panel');
  $('verificar-2fa').onclick = () => verificarCodigo(factorId);
  $('codigo-2fa').addEventListener('keydown', e => { if (e.key === 'Enter') verificarCodigo(factorId); });
  $('codigo-2fa').focus();
}

async function activar2Pasos(f) {
  // Si quedó un intento anterior sin terminar, se borra y se empieza de nuevo
  for (const x of (f?.all || []).filter(x => x.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: x.id });
  const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Red Delivery admin ' + Date.now() });
  if (error) { $('vista').innerHTML = `<div class="tarjeta error">${esc(mensajeError(error))}</div>`; return; }
  $('vista').innerHTML = formCodigo('Activá la verificación en 2 pasos', `
    <p>Para proteger el panel (desde acá se resuelven problemas y se marcan cierres), además de la contraseña vas a usar un código del celular.</p>
    <ol>
      <li>Instalá en tu celular <b>Google Authenticator</b> (o Microsoft Authenticator) desde Play Store.</li>
      <li>Abrila, tocá <b>+</b> → <b>Escanear un código QR</b> y apuntá a este código:</li>
    </ol>
    <img class="qr-2fa" src="${data.totp.qr_code}" alt="Código QR para la app autenticadora">
    <p class="ayuda" style="text-align:center">¿No podés escanear? Elegí "Ingresar clave de configuración" y escribí:<br><b style="word-break:break-all">${esc(data.totp.secret)}</b></p>
    <ol start="3"><li>Escribí abajo el código de 6 números que aparece en la app.</li></ol>`, 'Activar y entrar');
  $('verificar-2fa').onclick = () => verificarCodigo(data.id);
  $('codigo-2fa').addEventListener('keydown', e => { if (e.key === 'Enter') verificarCodigo(data.id); });
}

$('salir').onclick = async () => { await sb.auth.signOut(); location.href = 'index.html'; };

document.querySelectorAll('[data-vista]').forEach(b => b.addEventListener('click', () => {
  vista = b.dataset.vista;
  document.querySelectorAll('[data-vista]').forEach(x => x.classList.toggle('activa', x === b));
  mostrar();
}));

async function contadores() {
  const [d, c, p, co] = await Promise.all([
    sb.from('drivers').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente'),
    sb.from('cierres').select('id', { count: 'exact', head: true }).in('estado', ['pendiente', 'vencido']),
    sb.from('problemas').select('id', { count: 'exact', head: true }).or('estado.eq.en_revision,reclamo.is.true'),
    sb.from('comercios').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente'),
  ]);
  $('n-comercios').textContent = co.count ? `(${co.count})` : '';
  $('n-drivers').textContent = d.count ? `(${d.count})` : '';
  $('n-cierres').textContent = c.count ? `(${c.count})` : '';
  $('n-problemas').textContent = p.count ? `(${p.count})` : '';
}

function mostrar() {
  clearInterval(reloj);
  if (mapa) { mapa.remove(); mapa = null; }
  ({ vivo: enVivo, drivers: drivers, comercios: comercios, cierres: cierres, problemas: problemas, ajustes: ajustes })[vista]();
}

function error(e) { avisar(mensajeError(e)); }

function abrirModal(html) { $('modal-cont').innerHTML = html; $('modal').classList.remove('oculto'); }
function cerrarModal() { $('modal').classList.add('oculto'); $('modal-cont').innerHTML = ''; }
$('modal').addEventListener('click', ev => { if (ev.target === $('modal')) cerrarModal(); });

// ---------------------------------------------------------------- EN VIVO
async function enVivo() {
  $('vista').innerHTML = `
    <div class="resumen" id="resumen"></div>
    <div class="fila" style="align-items:flex-start">
      <section class="tarjeta" style="flex:1 1 420px"><h2>Mapa</h2><div id="mapa" class="mapa" style="height:420px"></div>
        <p class="ayuda">Naranja: locales · Verde: drivers conectados (GPS de los últimos 5 minutos)</p></section>
      <section class="tarjeta" style="flex:1 1 420px"><h2>Pedidos en curso</h2><div id="lista-vivo"></div></section>
    </div>`;
  mapa = L.map('mapa').setView(ASUNCION, 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
  const capa = L.layerGroup().addTo(mapa);

  const cargar = async () => {
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const [ped, drv, ubi, com, hoyEnt, aj, llegadas] = await Promise.all([
      sb.from('pedidos').select('id, numero, estado, cliente_nombre, envio, monto_pedido, comision_driver, forma_pago, creado_en, buscando_desde, en_local_en, retirado_en, pago_local_en, comercios(nombre), drivers(nombre)')
        .not('estado', 'in', '(entregado,cancelado)').order('numero'),
      sb.from('drivers').select('id, nombre, conectado, estado'),
      sb.from('ubicaciones_actuales').select('*'),
      sb.from('comercios').select('nombre, lat, lng, estado'),
      sb.from('pedidos').select('envio, comision_driver, comision_comercio').eq('estado', 'entregado').gte('entregado_en', hoy.toISOString()),
      sb.from('ajustes').select('*').single(),
      sb.from('pedidos').select('asignado_en, en_local_en').gte('en_local_en', hoy.toISOString()),
    ]);
    if (ped.error) { $('lista-vivo').innerHTML = `<div class="error">${esc(mensajeError(ped.error))}</div>`; return; }
    const conectados = (drv.data || []).filter(d => d.conectado);
    const entregados = hoyEnt.data || [];
    const viajes = (llegadas.data || []).filter(p => p.asignado_en).map(p => (new Date(p.en_local_en) - new Date(p.asignado_en)) / 60000);
    const llegada = viajes.length ? Math.round(viajes.reduce((s, m) => s + m, 0) / viajes.length) : null;
    // Plata que se mueve en el retiro y quién la confirmó
    const plata = p => {
      if (!['driver_asignado', 'en_local', 'en_camino'].includes(p.estado)) return '—';
      const ef = p.forma_pago === 'efectivo', m = gs(ef ? p.monto_pedido + p.comision_driver : p.envio - p.comision_driver);
      if (p.estado !== 'en_camino') return `${ef ? 'Driver paga' : 'Local paga'} ${m}${p.pago_local_en ? ' · ✓ local' : ''}`;
      return `${ef ? 'Driver pagó' : 'Local pagó'} ${m} ${p.pago_local_en ? '✓✓' : '✓ · <b>falta el local</b>'}`;
    };
    // Tiempo esperando en el local (se corta al retirar)
    const espera = p => p.en_local_en ? `${Math.round((new Date(p.retirado_en || Date.now()) - new Date(p.en_local_en)) / 60000)} min` : '—';
    const radio = p => {
      const s = (Date.now() - new Date(p.buscando_desde)) / 1000, a = aj.data;
      return !a || !p.buscando_desde ? '' : ` a ${s < a.segundos_ampliar ? a.radio_1_km : s < a.segundos_ampliar * 2 ? a.radio_2_km : a.radio_oferta_km} km`;
    };
    const ganancia = entregados.reduce((s, p) => s + p.comision_driver + p.comision_comercio, 0);
    $('resumen').innerHTML = `
      <div class="tarjeta"><b>${ped.data.length}</b><span class="ayuda">pedidos en curso</span></div>
      <div class="tarjeta"><b>${conectados.length}</b><span class="ayuda">drivers conectados</span></div>
      <div class="tarjeta"><b>${entregados.length}</b><span class="ayuda">entregados hoy</span></div>
      <div class="tarjeta"><b>${gs(ganancia)}</b><span class="ayuda">ganancia de hoy</span></div>
      <div class="tarjeta"><b>${llegada == null ? "—" : llegada + " min"}</b><span class="ayuda">llegada al local, meta 5</span></div>`;
    $('lista-vivo').innerHTML = ped.data.length ? `<div class="scroll"><table>
      <tr><th>#</th><th>Local</th><th>Cliente</th><th>Estado</th><th>Driver</th><th>Plata al retirar</th><th class="num">Espera</th><th class="num">Hace</th><th></th></tr>
      ${ped.data.map(p => `<tr><td>${p.numero}</td><td>${esc(p.comercios?.nombre)}</td><td>${esc(p.cliente_nombre)}</td>
        <td><span class="pastilla ${p.estado}">${ESTADOS[p.estado]}${p.estado === 'buscando_driver' ? radio(p) : ''}</span></td><td>${esc(p.drivers?.nombre || '—')}</td>
        <td>${plata(p)}</td><td class="num">${espera(p)}</td>
        <td class="num">${minutos(p.creado_en)} min</td>
        <td style="white-space:nowrap">
          ${['driver_asignado', 'en_local'].includes(p.estado) ? `<button class="boton sec chico" data-liberar="${p.id}" data-num="${p.numero}">Liberar</button>` : ''}
          ${['en_camino', 'problema'].includes(p.estado)
            ? `<button class="boton sec chico" data-resolver="${p.id}" data-num="${p.numero}">Resolver</button>`
            : `<button class="boton sec chico" style="color:var(--rojo)" data-cancelar="${p.id}" data-num="${p.numero}">Cancelar</button>`}
        </td></tr>`).join('')}</table></div>`
      : '<div class="vacio">No hay pedidos en curso.</div>';

    capa.clearLayers();
    (com.data || []).filter(c => c.lat != null).forEach(c =>
      L.circleMarker([c.lat, c.lng], { radius: 7, color: '#E8590C', fillOpacity: .9 }).addTo(capa).bindTooltip(c.nombre));
    const nombres = Object.fromEntries((drv.data || []).map(d => [d.id, d]));
    (ubi.data || []).filter(u => nombres[u.driver_id]?.conectado && minutos(u.actualizado_en) <= 5).forEach(u =>
      L.circleMarker([u.lat, u.lng], { radius: 8, color: '#1C7C54', fillOpacity: 1 }).addTo(capa)
        .bindTooltip(`${nombres[u.driver_id].nombre} · hace ${minutos(u.actualizado_en)} min`));
  };
  $('lista-vivo').onclick = async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.resolver) { formResolver(b.dataset.resolver, b.dataset.num, cargar); return; }
    if (b.dataset.liberar) {
      const motivo = await pedirTexto(`Liberar el pedido #${b.dataset.num}: se le saca al driver y se busca otro.\nMotivo (queda registrado):`, 'El driver no aparece');
      if (motivo === null) return;
      const { error: e } = await sb.rpc('liberar_pedido', { p_pedido: b.dataset.liberar, p_motivo: motivo });
      if (e) return error(e);
    }
    if (b.dataset.cancelar) {
      const motivo = await pedirTexto(`Cancelar el pedido #${b.dataset.num}. No se cobra al comercio ni se paga al driver.\nMotivo (lo ven el comercio y el cliente):`, '');
      if (motivo === null) return;
      const { error: e } = await sb.rpc('admin_cancelar_pedido', { p_pedido: b.dataset.cancelar, p_motivo: motivo });
      if (e) return error(e);
    }
    cargar();
  };

  await cargar();
  setTimeout(() => mapa?.invalidateSize(), 50);
  reloj = setInterval(cargar, 10000);
}

// ---------------------------------------------------------------- DRIVERS
async function drivers() {
  $('vista').innerHTML = '<div class="vacio">Cargando…</div>';
  const [{ data, error: e }, mails, res] = await Promise.all([
    sb.from('drivers').select('*, documentos_driver(*), avisos_driver(tipo, texto, creado_en)').is('borrado_en', null).order('creado_en', { ascending: false }),
    sb.rpc('mails_de_drivers'),
    sb.rpc('resumen_drivers'),
  ]);
  if (e) { $('vista').innerHTML = `<div class="error">${esc(mensajeError(e))}</div>`; return; }
  const mail = Object.fromEntries((mails.data || []).map(m => [m.driver_id, m.email]));
  const resumen = Object.fromEntries((res.data || []).map(r => [r.driver_id, r]));
  const orden = { pendiente: 0, aprobado: 1, suspendido: 2 };
  data.sort((a, b) => orden[a.estado] - orden[b.estado]);

  $('vista').innerHTML = `<section class="tarjeta"><h2>Drivers</h2>${data.length ? data.map(d => {
    const docs = Object.keys(DOCS).map(t => {
      const doc = (d.documentos_driver || []).filter(x => x.tipo === t).sort((a, b) => b.creado_en.localeCompare(a.creado_en))[0];
      return `<tr><td>${DOCS[t]}</td><td>${doc ? `<span class="pastilla ${doc.estado === 'aprobado' ? 'entregado' : doc.estado === 'rechazado' ? 'cancelado' : 'esperando_ubicacion'}">${doc.estado}</span>` : '<span class="ayuda">falta</span>'}</td>
        <td>${doc ? `<button class="boton sec chico" data-ver="${esc(doc.archivo)}">Ver foto</button>
          ${doc.estado !== 'aprobado' ? `<button class="boton sec chico" data-doc="${doc.id}" data-est="aprobado">Aprobar</button>` : ''}
          ${doc.estado !== 'rechazado' ? `<button class="boton sec chico" data-doc="${doc.id}" data-est="rechazado">Rechazar</button>` : ''}` : ''}</td></tr>`;
    }).join('');
    return `<div class="pedido" style="grid-template-columns:1fr">
      <div><b>${esc(d.nombre || 'Sin nombre')}</b> <span class="pastilla ${d.estado === 'aprobado' ? 'entregado' : d.estado === 'suspendido' ? 'cancelado' : 'esperando_ubicacion'}">${d.estado}</span>
        ${d.conectado ? '<span class="pastilla en_camino">conectado</span>' : ''}
        <div class="dato">${esc(mail[d.id] || '')} · Tel. ${esc(d.telefono || '—')} · CI ${esc(d.cedula || '—')}</div>
        <div class="dato">${esc(d.vehiculo)} ${esc([d.marca, d.color].filter(Boolean).join(' '))} · chapa ${esc(d.chapa || '—')}</div>
        <div class="dato">Cuenta (opcional): ${esc([d.banco, d.cuenta_numero, d.cuenta_titular].filter(Boolean).join(' · ') || '—')}</div>
        <div class="dato">Últimos 30 días: llega al local en ${resumen[d.id]?.llegada_minutos ?? '—'} min · pedidos que dejó: ${resumen[d.id]?.pedidos_que_dejo ?? 0} · problemas a su cargo: ${resumen[d.id]?.problemas_del_driver ?? 0}</div>
        ${(d.avisos_driver || []).filter(x => Date.now() - new Date(x.creado_en) < 30 * 864e5).sort((x, y) => y.creado_en.localeCompare(x.creado_en)).map(x => `<div class="dato">${x.tipo === 'suspension' ? '⛔' : '⚠'} ${new Date(x.creado_en).toLocaleDateString('es-PY', { day: '2-digit', month: '2-digit' })}: ${esc(x.texto)}</div>`).join('')}
        <div class="dato">${d.seguro_delivery_en ? '✓ Confirmó que su seguro cubre delivery' : '<b>Falta que confirme que su seguro cubre delivery</b>'}</div>
        <div class="dato">${!d.seguro_vence ? '<b style="color:var(--rojo)">⚠ Falta la fecha del seguro: no se puede conectar.</b>' : d.seguro_vence < new Date().toLocaleDateString('sv', { timeZone: 'America/Asuncion' }) ? '<b style="color:var(--rojo)">⚠ Seguro vencido: no se puede conectar.</b>' : ''} Seguro vence: ${d.seguro_vence || '—'} ${d.motivo_suspension ? `· Motivo: ${esc(d.motivo_suspension)}` : ''}</div>
      </div>
      <div class="ficha"><table>${docs}</table>
        <p class="fila" style="margin-top:.6rem;align-items:center">
          <span style="flex:0 0 auto">Seguro vence:</span><input type="date" id="seg-${d.id}" value="${d.seguro_vence || ''}" style="flex:0 0 170px">
          <button class="boton sec chico" style="flex:0 0 auto" data-seguro="${d.id}">Guardar fecha</button>
          <span class="espacio"></span>
          ${d.estado !== 'aprobado' ? `<button class="boton verde chico" style="flex:0 0 auto" data-drv="${d.id}" data-est="aprobado">${d.estado === 'suspendido' ? 'Reactivar' : 'Aprobar driver'}</button>` : ''}
          ${d.estado !== 'suspendido' ? `<button class="boton chico" style="flex:0 0 auto;background:var(--rojo)" data-drv="${d.id}" data-est="suspendido">Suspender</button>` : ''}
        </p></div>
    </div>`;
  }).join('') : '<div class="vacio">Todavía no hay drivers registrados.</div>'}</section>`;

  $('vista').onclick = async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.ver) {
      const { data: u, error: e2 } = await sb.storage.from('documentos').createSignedUrl(b.dataset.ver, 120);
      if (e2) return error(e2);
      window.open(u.signedUrl, '_blank', 'noopener');
    }
    if (b.dataset.doc) {
      let nota = null;
      if (b.dataset.est === 'rechazado') { nota = await pedirTexto('¿Por qué se rechaza? (lo ve el driver)', 'La foto no se ve clara'); if (nota === null) return; }
      const { error: e2 } = await sb.from('documentos_driver').update({ estado: b.dataset.est, nota_admin: nota }).eq('id', b.dataset.doc);
      if (e2) return error(e2);
      drivers();
    }
    if (b.dataset.seguro) {
      const v = $(`seg-${b.dataset.seguro}`).value || null;
      const { error: e2 } = await sb.from('drivers').update({ seguro_vence: v }).eq('id', b.dataset.seguro);
      if (e2) return error(e2);
      drivers();
    }
    if (b.dataset.drv) {
      let motivo = null;
      if (b.dataset.est === 'suspendido') { motivo = await pedirTexto('Motivo de la suspensión (lo ve el driver)'); if (motivo === null) return; }
      const cambios = { estado: b.dataset.est, motivo_suspension: motivo };
      if (b.dataset.est === 'suspendido') cambios.conectado = false;
      const { error: e2 } = await sb.from('drivers').update(cambios).eq('id', b.dataset.drv);
      if (e2) return error(e2);
      contadores(); drivers();
    }
  };
}

// ---------------------------------------------------------------- COMERCIOS
async function comercios() {
  $('vista').innerHTML = '<div class="vacio">Cargando…</div>';
  const [{ data, error: e }, usuarios, res, vig, ace] = await Promise.all([
    sb.from('comercios').select('*').order('nombre'),
    sb.rpc('usuarios_de_comercios'),
    sb.rpc('resumen_comercios'),
    sb.from('bases_locales').select('version').order('version', { ascending: false }).limit(1),
    sb.from('aceptaciones_local').select('*').order('version'),
  ]);
  if (e) { $('vista').innerHTML = `<div class="error">${esc(mensajeError(e))}</div>`; return; }
  const resumen = Object.fromEntries((res.data || []).map(r => [r.comercio_id, r]));
  const metricas = c => {
    const r = resumen[c.id] || {}, rojo = (t, mal) => mal ? `<b style="color:var(--rojo)">${t}</b>` : t;
    return `Últimos 30 días: espera ${rojo(r.espera_minutos == null ? '—' : `${r.espera_minutos} min`, r.espera_minutos >= 10)} · ${rojo(`drivers que se fueron por demora: ${r.drivers_que_se_fueron ?? 0}`, r.drivers_que_se_fueron > 2)} · problemas del local: ${r.problemas_del_local ?? 0}`;
  };
  // Bases y condiciones: sin una versión cargada no se muestra nada
  const version = vig.data?.[0]?.version, ultima = Object.fromEntries((ace.data || []).map(a => [a.comercio_id, a]));
  const lasBases = c => {
    if (!version) return '';
    const a = ultima[c.id], falta = !a || a.version < version;
    return `<div class="dato">${falta ? `<b style="color:var(--rojo)">⚠ Falta que acepte las bases${a ? ' nuevas' : ''}</b>${a ? '<br>' : ''}` : ''}${a ? `Bases v${a.version} aceptadas el ${new Date(a.aceptado_en).toLocaleDateString('es-PY', { timeZone: 'America/Asuncion' })} por ${esc(a.firmante)} (${a.cargo}, C.I. ${esc(a.cedula)}) · Titular: ${esc(a.titular)}${a.ruc ? ` · RUC ${esc(a.ruc)}` : ' · sin RUC'}` : ''}</div>`;
  };
  const usu = {};
  (usuarios.data || []).forEach(u => { (usu[u.comercio_id] ||= []).push(`${u.email} (${u.rol_local === 'cajero' ? 'operación' : 'encargado'})`); });

  $('vista').innerHTML = `<section class="tarjeta">
    <div class="fila" style="align-items:center"><h2 style="margin:0">Comercios</h2><span class="espacio"></span>
      <button class="boton chico" style="flex:0 0 auto" id="nuevo-comercio">+ Nuevo comercio</button></div>
    ${data.map(c => `<div class="pedido">
      <div><b>${esc(c.nombre)}</b> <span class="pastilla ${c.estado === 'activo' ? 'entregado' : c.estado === 'bloqueado' ? 'cancelado' : 'esperando_ubicacion'}">${c.estado}</span>
        <div class="dato">${esc(c.direccion || '—')} · Tel. ${esc(c.telefono || '—')} ${c.lat == null ? '· <b>sin ubicación</b>' : ''}</div>
        <div class="dato">Usuarios: ${esc((usu[c.id] || []).join(', ') || 'ninguno')}</div>
        <div class="dato">${metricas(c)}</div>
        ${lasBases(c)}
        ${c.motivo_bloqueo ? `<div class="dato">Motivo: ${esc(c.motivo_bloqueo)}</div>` : ''}</div>
      <div class="acciones">
        <button class="boton sec chico" data-editar="${c.id}">Editar</button>
        <button class="boton sec chico" data-vincular="${c.id}">Agregar usuario</button>
        ${c.estado !== 'activo' ? `<button class="boton verde chico" data-com="${c.id}" data-est="activo">Activar</button>` : ''}
        ${c.estado !== 'bloqueado' ? `<button class="boton chico" style="background:var(--rojo)" data-com="${c.id}" data-est="bloqueado">Bloquear</button>` : ''}
      </div></div>`).join('') || '<div class="vacio">No hay comercios.</div>'}
  </section>`;

  $('vista').onclick = async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.id === 'nuevo-comercio') return formComercio(null);
    if (b.dataset.editar) return formComercio(data.find(c => c.id === b.dataset.editar));
    if (b.dataset.vincular) {
      const email = await pedirTexto('Mail de la cuenta del comercio.\nPrimero creala en Supabase → Authentication → Add user.');
      if (!email) return;
      const { error: e2 } = await sb.rpc('vincular_usuario_comercio', { p_email: email, p_comercio: b.dataset.vincular, p_rol_local: 'dueno' });
      if (e2) return error(e2);
      comercios();
    }
    if (b.dataset.com) {
      let motivo = null;
      if (b.dataset.est === 'bloqueado') { motivo = await pedirTexto('Motivo del bloqueo (lo ve el comercio)'); if (motivo === null) return; }
      const { error: e2 } = await sb.from('comercios').update({ estado: b.dataset.est, motivo_bloqueo: motivo }).eq('id', b.dataset.com);
      if (e2) return error(e2);
      comercios();
    }
  };
}

function formComercio(c) {
  abrirModal(`
    <h2>${c ? 'Editar comercio' : 'Nuevo comercio'}</h2>
    <label for="f-nombre">Nombre del local</label><input id="f-nombre" value="${esc(c?.nombre || '')}" maxlength="80">
    <label for="f-dir">Dirección</label><input id="f-dir" value="${esc(c?.direccion || '')}" maxlength="150">
    <label for="f-tel">Teléfono del local</label><input id="f-tel" value="${esc(c?.telefono || '')}" maxlength="30">
    <label>Ubicación del local <span class="ayuda">(tocá en el mapa)</span></label><div id="f-mapa" class="mapa"></div>
    <div id="f-error" class="error"></div>
    <p class="fila"><button class="boton sec" id="f-volver">Volver</button><button class="boton verde" id="f-guardar">Guardar</button></p>`);
  const centro = c?.lat != null ? [c.lat, c.lng] : ASUNCION;
  const m = L.map('f-mapa').setView(centro, c?.lat != null ? 16 : 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  let pin = c?.lat != null ? L.marker(centro, { draggable: true }).addTo(m) : null;
  m.on('click', e => { if (pin) pin.setLatLng(e.latlng); else pin = L.marker(e.latlng, { draggable: true }).addTo(m); });
  setTimeout(() => m.invalidateSize(), 50);
  $('f-volver').onclick = cerrarModal;
  $('f-guardar').onclick = async () => {
    const datos = { nombre: $('f-nombre').value.trim(), direccion: $('f-dir').value.trim() || null, telefono: $('f-tel').value.trim() || null };
    if (!datos.nombre) { $('f-error').textContent = 'Falta el nombre.'; return; }
    if (!pin) { $('f-error').textContent = 'Marcá la ubicación del local en el mapa.'; return; }
    const p = pin.getLatLng(); datos.lat = p.lat; datos.lng = p.lng;
    const r = c ? await sb.from('comercios').update(datos).eq('id', c.id) : await sb.from('comercios').insert({ ...datos, estado: 'pendiente' });
    if (r.error) { $('f-error').textContent = mensajeError(r.error); return; }
    cerrarModal(); comercios();
  };
}

// Celular paraguayo en el formato de WhatsApp: 0981 123 456 → 595981123456
const telWhatsApp = t => { const d = String(t || '').replace(/\D/g, '').replace(/^595/, '').replace(/^0/, ''); return /^9\d{8}$/.test(d) ? '595' + d : null; };

// ---------------------------------------------------------------- CIERRES
// Datos para transferir: nombre que ve el local, pregunta, ejemplo y si es obligatorio
const COBRO = [['Alias', 'Alias', 'cédula, RUC, celular o correo registrado en el banco'], ['Banco', 'Banco', 'nombre del banco', true], ['Cuenta', 'Tipo y número de cuenta', 'Caja de ahorro 123456', true], ['Titular', 'Titular', 'nombre completo', true], ['CI o RUC', 'Cédula o RUC del titular', '', true]];
async function cierres() {
  $('vista').innerHTML = '<div class="vacio">Cargando…</div>';
  const { data, error: e } = await sb.from('cierres').select('*, comercios(nombre, telefono), avisos_cierre(tipo, para, texto, creado_en)').order('numero', { ascending: false }).limit(200);
  if (e) { $('vista').innerHTML = `<div class="error">${esc(mensajeError(e))}</div>`; return; }
  const [{ data: aj }, correo, cobro] = await Promise.all([sb.from('ajustes').select('hora_cierre, hora_pago, horas_cierre, horas_para_rendir').single(), sb.rpc('admin_correo_listo'), sb.rpc('datos_para_transferir')]);
  const enDias = h => { const d = Math.max(1, Math.round(h / 24)); return d === 1 ? '1 día' : `${d} días`; };
  const hc = String(aj?.hora_cierre).slice(0, 5), hp = String(aj?.hora_pago).slice(0, 5);
  // El detalle de los que faltan pagar queda listo para el mensaje de WhatsApp
  const deben = data.filter(c => c.estado !== 'pagado').map(c => c.id);
  const { data: detalle } = deben.length ? await sb.from('pedidos').select('numero, cliente_nombre, comision_comercio, comision_driver, cierre_id').in('cierre_id', deben).order('numero') : { data: [] };
  // Avisos de deuda que salieron solos: se pueden abrir para ver el texto exacto
  const AVISO = { recordatorio: 'Recordatorio', vencido: 'Aviso de vencido', formal: 'Aviso formal' };
  const avisosDe = c => (c.avisos_cierre || []).filter(a => AVISO[a.tipo]).sort((a, b) => a.creado_en.localeCompare(b.creado_en));
  const htmlAvisos = c => avisosDe(c).map(a => `<div class="ayuda">✉ <a href="#" data-aviso="${c.id}|${a.tipo}">${AVISO[a.tipo]}</a>: ${fecha(a.creado_en)}</div>`).join('');
  const porCobrar = data.filter(c => c.estado !== 'pagado').reduce((s, c) => s + Number(c.total), 0);
  $('vista').innerHTML = `<section class="tarjeta">
    <div class="fila" style="align-items:center"><h2 style="margin:0">Cierres de comercios</h2><span class="espacio"></span>
      <button class="boton sec chico" style="flex:0 0 auto" id="cerrar-ahora">Generar cierres ahora</button></div>
    <p class="ayuda">Salen solos a las ${hc}, cada ${enDias(aj?.horas_cierre)}. El comercio paga hasta las ${hp}, ${enDias(aj?.horas_para_rendir)} después; si no, queda bloqueado. Por cobrar: <b>${gs(porCobrar)}</b></p>
    <p class="ayuda">${correo.data ? '✓ Los avisos por correo al dueño están activados.' : '<b>Los avisos por correo todavía no están activados.</b>'} <button class="boton sec chico" id="correo-config">${correo.data ? 'Cambiar' : 'Activar'}</button> ${correo.data ? '<button class="boton sec chico" id="correo-probar">Mandarme una prueba</button>' : ''}</p>
    <p class="ayuda">${cobro.data ? '✓ Los locales ven tus datos para transferir.' : '<b style="color:var(--rojo)">⚠ Faltan los datos para transferir: los locales no saben a qué cuenta pagar.</b>'} <button class="boton sec chico" id="cobro-config">${cobro.data ? 'Ver o cambiar' : 'Cargar'}</button></p>
    <div class="scroll"><table>
      <tr><th>N°</th><th>Comercio</th><th>Pedidos</th><th class="num">Servicio</th><th class="num">Comisión drivers</th><th class="num">Descuentos</th><th class="num">Total</th><th>Vence</th><th>Estado</th><th></th></tr>
      ${data.map(c => `<tr><td>${c.numero}</td><td>${esc(c.comercios?.nombre)}</td><td>#${c.desde_pedido} a #${c.hasta_pedido} (${c.cantidad})${c.dias ? `<div class="ayuda">${esc(c.dias)}</div>` : ''}</td>
        <td class="num">${gs(c.total_comision)}</td><td class="num">${gs(c.total_comision_driver)}</td><td class="num">${c.total_descuentos > 0 ? `− ${gs(c.total_descuentos)}` : c.total_envios > 0 ? `+ envíos ${gs(c.total_envios)}` : '—'}</td><td class="num"><b>${gs(c.total)}</b></td>
        <td>${fecha(c.vence_en)}</td><td><span class="pastilla ${c.estado === 'pagado' ? 'entregado' : c.estado === 'vencido' ? 'cancelado' : 'esperando_ubicacion'}">${c.estado}</span></td>
        <td>${c.estado !== 'pagado' ? `<button class="boton verde chico" data-pagado="${c.id}">Marcar pagado</button> <button class="boton sec chico" data-wa="${c.id}">Avisar por WhatsApp</button><div class="ayuda">${c.avisado_en ? `Correo enviado: ${fecha(c.avisado_en)}` : 'Sin correo'}</div>` : fecha(c.pagado_en)}${htmlAvisos(c)}</td></tr>`).join('')
        || '<tr><td colspan="10" class="vacio">Todavía no hay cierres.</td></tr>'}
    </table></div></section>`;

  $('vista').onclick = async ev => {
    const av = ev.target.closest('[data-aviso]');
    if (av) {
      ev.preventDefault();
      const [id, tipo] = av.dataset.aviso.split('|'), a = data.find(c => c.id === id).avisos_cierre.find(x => x.tipo === tipo);
      abrirModal(`<h2>${AVISO[tipo]}</h2><p class="ayuda">Enviado el ${fecha(a.creado_en)} a ${esc(a.para)}</p><p style="white-space:pre-wrap">${esc(a.texto)}</p>`);
      return;
    }
    const b = ev.target.closest('button'); if (!b) return;
    if (b.id === 'cobro-config') {
      const guardado = Object.fromEntries(String(cobro.data || '').split('\n').map(l => l.match(/^([^:]+): (.*)$/)).filter(Boolean).map(m => [m[1], m[2]]));
      abrirModal(`<h2>Datos para transferir</h2><p class="ayuda">Los ven los encargados de los locales, en su panel y en los correos del cierre. Revisalos bien antes de guardar.</p>
        ${COBRO.map(([k, t, ej, falta], n) => `<label for="cobro-${n}">${t}${falta ? '' : ' <span class="ayuda">(opcional)</span>'}</label><input id="cobro-${n}" maxlength="80" autocomplete="off" placeholder="${ej}" value="${esc(guardado[k] || '')}">`).join('')}
        <div id="cobro-error" class="error"></div><p class="fila"><button class="boton sec" id="cobro-volver">Volver</button><button class="boton" id="cobro-guardar">Guardar</button></p>`);
      $('cobro-volver').onclick = cerrarModal;
      $('cobro-guardar').onclick = async () => {
        const v = COBRO.map((c, n) => $(`cobro-${n}`).value.replace(/\s+/g, ' ').trim()), f = COBRO.find((c, n) => c[3] && !v[n]);
        if (f) { $('cobro-error').textContent = `Falta completar: ${f[1]}`; return; }
        const { error: e2 } = await sb.rpc('admin_datos_cobro', { p_texto: COBRO.map((c, n) => v[n] && `${c[0]}: ${v[n]}`).filter(Boolean).join('\n') });
        if (e2) { $('cobro-error').textContent = mensajeError(e2); return; }
        cerrarModal(); cierres();
      };
      return;
    }
    if (b.id === 'cerrar-ahora') {
      if (!await confirmar('¿Armar ahora el cierre de todos los comercios con pedidos entregados sin cerrar?')) return;
      const { data: n, error: e2 } = await sb.rpc('generar_cierres', { p_forzar: true, p_comercio: null });
      if (e2) return error(e2);
      avisar(`Cierres creados: ${n}`); contadores(); cierres();
    }
    if (b.dataset.wa) {
      const c = data.find(x => x.id === b.dataset.wa), tel = telWhatsApp(c.comercios?.telefono);
      if (!tel) return avisar('Ese comercio no tiene un celular cargado. Cargalo en Comercios → Editar.');
      const suyos = (detalle || []).filter(p => p.cierre_id === c.id);
      const renglones = suyos.slice(0, 40).map(p => `#${p.numero} ${p.cliente_nombre}: servicio ${gs(p.comision_comercio)} + driver ${gs(p.comision_driver)}`).join('\n') + (suyos.length > 40 ? `\n…y ${suyos.length - 40} más, en tu panel` : '');
      const texto = `Hola! Ya salió el cierre N° ${c.numero} de ${c.comercios.nombre}: ${gs(c.total)}.\n${c.dias ? `Entran todos los pedidos del ${c.dias}.\n` : ''}Tenés tiempo de pagar hasta el ${fecha(c.vence_en).replace(',', ' a las').replace('12:00', '12:00 del mediodía')}.\n\nDetalle por pedido:\n${renglones}\n\nTu servicio: ${gs(c.total_comision)}\nComisión del driver, que ya te quedó: ${gs(c.total_comision_driver)}${c.total_descuentos > 0 ? `\nComida que cubrimos: - ${gs(c.total_descuentos)}` : ''}\n*Total a transferir: ${gs(c.total)}*\n\nTambién lo ves en tu panel, en "Mis cierres".`;
      window.open(`https://wa.me/${tel}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
    }
    if (b.id === 'correo-config') {
      const url = await pedirTexto('Pegá la dirección de la aplicación web de Google (termina en /exec):');
      if (!url) return;
      const { error: e2 } = await sb.rpc('admin_guardar_correo', { p_url: url });
      if (e2) return error(e2);
      cierres();
    }
    if (b.id === 'correo-probar') {
      const { data: ok, error: e2 } = await sb.rpc('admin_probar_correo');
      if (e2) return error(e2);
      avisar(ok ? 'Mandado. Fijate en tu correo en un minuto.' : 'No se pudo mandar.');
    }
    if (b.dataset.pagado) {
      if (!await confirmar('¿Confirmás que recibiste la transferencia de este cierre?')) return;
      const { error: e2 } = await sb.rpc('marcar_cierre_pagado', { p_cierre: b.dataset.pagado });
      if (e2) return error(e2);
      contadores(); cierres();
    }
  };
}

// ---------------------------------------------------------------- PROBLEMAS
const MOTIVOS = {
  ausente: 'El cliente no aparece o se arrepintió', ubicacion: 'La ubicación está mal marcada',
  local: 'El cliente lo rechaza: el local se equivocó', driver: 'El driver dañó o no entregó la comida', accidente: 'Accidente o robo',
};
const VERSIONES = { no_fue: 'el driver no fue', salio_bien: 'el pedido salió bien del local', otro: 'pasó otra cosa' };
const CARGO = { cliente: 'Cliente', local: 'Local', driver: 'Driver', red_delivery: 'Red Delivery' };
const movimiento = x => x.al_driver > 0 ? `Local paga ${gs(x.al_driver)} al driver` : x.al_driver < 0 ? `Driver paga ${gs(-x.al_driver)} al local` : 'El driver se queda lo del viaje';

// Fijar o corregir qué pasó en un pedido ya retirado
function formResolver(pedido, numero, despues) {
  abrirModal(`
    <h2>Resolver el pedido #${esc(numero)}</h2>
    <p class="ayuda">Elegí qué pasó y la app calcula quién le paga a quién. Si ya había una decisión, la reemplaza y los dos tienen que confirmar de nuevo.</p>
    ${Object.entries(MOTIVOS).map(([k, t], i) => `<label class="check"><input type="radio" name="mot" value="${k}" ${i ? '' : 'checked'}><span>${t}</span></label>`).join('')}
    <label for="r-nota">Nota <span class="ayuda">(queda registrada)</span></label><textarea id="r-nota" rows="2" maxlength="300"></textarea>
    <div id="r-error" class="error"></div>
    <p class="fila"><button class="boton sec" id="r-volver">Volver</button><button class="boton" id="r-guardar">Resolver</button></p>`);
  $('r-volver').onclick = cerrarModal;
  $('r-guardar').onclick = async () => {
    $('r-guardar').disabled = true;
    const { error: e } = await sb.rpc('admin_fijar_problema', { p_pedido: pedido, p_motivo: document.querySelector('input[name="mot"]:checked').value, p_nota: $('r-nota').value });
    if (e) { $('r-error').textContent = mensajeError(e); $('r-guardar').disabled = false; return; }
    cerrarModal(); contadores(); despues();
  };
}

async function verRecorrido(x) {
  const { data, error: e } = await sb.from('recorridos').select('lat, lng, registrado_en').eq('pedido_id', x.pedido_id).order('registrado_en').limit(1000);
  if (e) return error(e);
  const p = x.pedidos;
  abrirModal(`<h2>Recorrido del pedido #${p.numero}</h2><div id="m-rec" class="mapa" style="height:360px"></div>
    <p class="ayuda">${data.length ? `Línea: GPS del driver, de ${fecha(data[0].registrado_en)} a ${fecha(data[data.length - 1].registrado_en)}. Punto rojo: último lugar. Marcador: el cliente.` : 'No hay puntos de GPS guardados para este pedido.'}</p>
    <p><button class="boton sec ancho" id="m-cerrar">Cerrar</button></p>`);
  $('m-cerrar').onclick = cerrarModal;
  const m = L.map('m-rec').setView(p.cliente_lat != null ? [p.cliente_lat, p.cliente_lng] : ASUNCION, 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  if (p.cliente_lat != null) L.marker([p.cliente_lat, p.cliente_lng]).addTo(m);
  if (data.length) {
    const linea = data.map(r => [r.lat, r.lng]);
    L.polyline(linea, { color: '#E8590C' }).addTo(m);
    L.circleMarker(linea[linea.length - 1], { radius: 7, color: '#B42318', fillOpacity: 1 }).addTo(m);
    m.fitBounds([...linea, [p.cliente_lat, p.cliente_lng]], { padding: [30, 30], maxZoom: 16 });
  }
  setTimeout(() => m.invalidateSize(), 50);
}

async function problemas() {
  $('vista').innerHTML = '<div class="vacio">Cargando…</div>';
  const { data, error: e } = await sb.from('problemas')
    .select('*, comercios(nombre), drivers(nombre), pedidos(numero, forma_pago, monto_pedido, cliente_lat, cliente_lng)')
    .order('creado_en', { ascending: false }).limit(200);
  if (e) { $('vista').innerHTML = `<div class="error">${esc(mensajeError(e))}</div>`; return; }
  const { data: aj } = await sb.from('ajustes').select('tope_cobertura').single();
  const quien = x => `${esc(x.comercios?.nombre)} · driver ${esc(x.drivers?.nombre)} · ${x.pedidos.forma_pago === 'efectivo' ? 'efectivo' : 'transferencia'} · ${fecha(x.creado_en)}`;
  const relatos = x => `${x.relato ? `<p>${x.origen === 'comercio' ? 'Local' : 'Driver'}: "${esc(x.relato)}"</p>` : ''}${x.version ? `<p>Local dice que ${VERSIONES[x.version_motivo]}: "${esc(x.version)}"</p>` : ''}`;
  const fotos = x => `<button class="boton sec chico" data-rec="${x.id}">Ver recorrido</button>${x.foto ? `<button class="boton sec chico" data-ver="${esc(x.foto)}">Ver foto</button>` : ''}`;
  const pruebas = x => {
    const p = x.prueba || {};
    return [p.llego != null && (p.llego ? `GPS: llegó al cliente${p.minutos ? ` y esperó ${p.minutos} min` : ''}` : 'GPS: no figura en el lugar del cliente'),
      p.llamadas > 0 && `Llamó ${p.llamadas} veces`, p.paquete && 'Confirmó que recibió el paquete cerrado', p.minutos_viaje != null && `${p.minutos_viaje} min desde el retiro`]
      .filter(Boolean).map(t => `<div class="dato">· ${t}</div>`).join('');
  };
  const revision = data.filter(x => x.estado === 'en_revision');
  const reclamos = data.filter(x => x.reclamo && x.estado !== 'en_revision');
  const resto = data.filter(x => !revision.includes(x) && !reclamos.includes(x));
  const confirma = x => x.estado === 'anulado' ? '<span class="pastilla">Sin efecto</span>' : x.estado === 'cerrado' ? '<span class="pastilla entregado">Cerrado</span>'
    : x.estado === 'esperando_version' ? '<span class="pastilla esperando_ubicacion">Espera al driver</span>'
      : `<span class="pastilla esperando_ubicacion">Falta ${[x.driver_ok ? '' : 'driver', x.local_ok ? '' : 'local'].filter(Boolean).join(' y ')}</span>`;

  $('vista').innerHTML = `
    <section class="tarjeta" ${revision.length ? 'style="border:2px solid var(--naranja)"' : ''}><h2>Esperan tu aprobación</h2>
      ${revision.map(x => `<div class="pedido" style="grid-template-columns:1fr"><div><b>#${x.pedidos.numero} · Accidente o robo</b><div class="dato">${quien(x)}</div>
        ${relatos(x)}${pruebas(x)}
        <div class="dato">${x.denuncia ? `✓ Denuncia subida el ${fecha(x.denuncia_en)}` : `… Falta la denuncia: tiene hasta el ${fecha(x.vence_denuncia)}`}</div>
        <p class="ayuda">Si aprobás, Red Delivery cubre ${gs(x.cobertura)} de comida (máximo por caso: ${gs(aj?.tope_cobertura)}) y se descuenta del próximo cierre del local. Si rechazás, la comida la cubre el driver.</p>
        <div class="acciones" style="justify-content:flex-start">${fotos(x)}
          ${x.denuncia ? `<button class="boton sec chico" data-ver="${esc(x.denuncia)}">Ver denuncia</button><button class="boton verde chico" data-aprobar="${x.id}">Aprobar ${gs(x.cobertura)}</button>` : ''}
          <button class="boton chico" style="background:var(--rojo)" data-rechazar="${x.id}">Rechazar</button></div></div></div>`).join('') || '<div class="vacio">Ningún accidente o robo pendiente.</div>'}
    </section>
    <section class="tarjeta"><h2>Reclamos</h2><p class="ayuda">La app ya decidió, pero alguien no está de acuerdo. Vale la decisión de la app hasta que la cambies.</p>
      ${reclamos.map(x => `<div class="pedido" style="grid-template-columns:1fr"><div><b>#${x.pedidos.numero} · ${MOTIVOS[x.motivo]}</b><div class="dato">${quien(x)}</div>
        ${relatos(x)}${pruebas(x)}
        ${x.estado === 'por_confirmar' ? `<div class="dato"><b>${movimiento(x)}</b></div>` : ''}
        ${x.driver_ok === false ? '<div class="dato error">El driver dice que no recibió la plata.</div>' : ''}${x.local_ok === false ? '<div class="dato error">El local dice que no recibió lo que corresponde.</div>' : ''}
        ${x.nota_admin ? `<div class="dato">${esc(x.nota_admin)}</div>` : ''}
        <div class="acciones" style="justify-content:flex-start">${fotos(x)}
          ${x.estado === 'por_confirmar' ? `<button class="boton chico" data-cambiar="${x.pedido_id}" data-num="${x.pedidos.numero}">Cambiar la decisión</button>
            <button class="boton sec chico" data-cerrar="${x.id}">Cerrar el caso</button>` : ''}
          <button class="boton sec chico" data-visto="${x.id}">Está bien así</button></div></div></div>`).join('') || '<div class="vacio">Sin reclamos.</div>'}
    </section>
    <section class="tarjeta"><h2>Resueltos por la app</h2><div class="scroll"><table>
      <tr><th>#</th><th>Qué pasó</th><th>Local</th><th>Driver</th><th>Se hizo cargo</th><th>Movimiento</th><th>Estado</th><th></th></tr>
      ${resto.map(x => `<tr><td>${x.pedidos.numero}</td><td>${MOTIVOS[x.motivo]}${x.aprobado === false ? ' (no aprobado)' : ''}<div class="ayuda">${x.pedidos.forma_pago === 'efectivo' ? 'efectivo' : 'transferencia'} · ${fecha(x.creado_en)}</div></td>
        <td>${esc(x.comercios?.nombre)}</td><td>${esc(x.drivers?.nombre)}</td><td>${CARGO[x.responsable] || '—'}</td><td>${['anulado', 'esperando_version'].includes(x.estado) ? '—' : movimiento(x)}</td>
        <td>${confirma(x)}</td><td>${x.estado === 'por_confirmar' ? `<button class="boton sec chico" data-cambiar="${x.pedido_id}" data-num="${x.pedidos.numero}">Cambiar</button>` : ''}
        ${x.motivo === 'ausente' && x.pedidos.forma_pago === 'efectivo' && x.estado === 'cerrado' && !x.sin_restriccion ? `<button class="boton sec chico" data-perdonar="${x.id}" title="El cliente puede volver a pagar en efectivo">Permitir efectivo</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="8" class="vacio">Todavía no hubo problemas.</td></tr>'}
    </table></div></section>`;

  $('vista').onclick = async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    const d = b.dataset;
    const llamar = async (f, datos) => { const { error: e2 } = await sb.rpc(f, datos); if (e2) return error(e2); contadores(); problemas(); };
    if (d.rec) return verRecorrido(data.find(x => x.id === d.rec));
    if (d.ver) {
      const { data: u, error: e2 } = await sb.storage.from('documentos').createSignedUrl(d.ver, 120);
      if (e2) return error(e2);
      window.open(u.signedUrl, '_blank', 'noopener');
    }
    if (d.cambiar) return formResolver(d.cambiar, d.num, problemas);
    if (d.aprobar && await confirmar('¿Aprobar? La comida se descuenta del próximo cierre del local.')) return llamar('admin_resolver_accidente', { p_problema: d.aprobar, p_aprobar: true, p_nota: null });
    if (d.rechazar) {
      const nota = await pedirTexto('¿Por qué se rechaza? La comida la cubre el driver.', '');
      if (nota !== null) return llamar('admin_resolver_accidente', { p_problema: d.rechazar, p_aprobar: false, p_nota: nota });
    }
    if (d.cerrar) {
      const nota = await pedirTexto('Cerrar el caso: los dos ya arreglaron la plata.\nNota (queda registrada):', '');
      if (nota !== null) return llamar('admin_cerrar_problema', { p_problema: d.cerrar, p_nota: nota });
    }
    if (d.visto) return llamar('admin_reclamo_visto', { p_problema: d.visto });
    if (d.perdonar && await confirmar('¿Permitir que este cliente vuelva a pagar en efectivo?')) return llamar('admin_quitar_restriccion', { p_problema: d.perdonar });
  };
}
// ---------------------------------------------------------------- AJUSTES
const CAMPOS = [
  ['tarifa_por_km', 'Envío por km (Gs.)'], ['envio_minimo', 'Envío mínimo (Gs.)'],
  ['comision_driver', 'Comisión al driver por envío, con IVA (Gs.)'], ['comision_comercio', 'Servicio al comercio por pedido, con IVA (Gs.)'],
  ['tope_efectivo', 'Tope de efectivo por pedido (Gs.)'], ['segundos_oferta', 'Segundos para aceptar una oferta'],
  ['hora_desde', 'Atendemos desde', 'time'], ['hora_hasta', 'Atendemos hasta', 'time'],
  ['minutos_espera_local', 'Minutos de espera en el local'], ['minutos_espera_cliente', 'Minutos de espera al cliente'],
  ['minutos_version', 'Minutos para contar su versión'], ['compensacion_viaje', 'Compensación por viaje fallido en efectivo (Gs.)'],
  ['tope_cobertura', 'Máximo que cubrimos por caso (Gs.)'], ['horas_denuncia', 'Horas para subir la denuncia'],
  ['minutos_bloqueo_local', 'Minutos del local para confirmar un problema'], ['minutos_reclamo_entrega', 'Minutos desde el retiro para avisar "no entrega"'],
  ['radio_1_km', 'Buscar driver primero a (km)', 'km'], ['radio_2_km', 'Después hasta (km)', 'km'], ['radio_oferta_km', 'Y al final hasta (km)', 'km'],
  ['segundos_ampliar', 'Segundos de búsqueda en cada distancia'],
  ['conducta_dias', 'Días que se cuentan para suspender a un driver'],
  ['dejados_aviso', 'Pedidos dejados para avisar'], ['dejados_suspende', 'Pedidos dejados para suspender'],
  ['danados_aviso', 'Pedidos dañados o no entregados para avisar'], ['danados_suspende', 'Pedidos dañados o no entregados para suspender'],
  ['horas_cierre', 'Horas entre cierres (de a 24)'], ['hora_cierre', 'Hora en que sale el cierre', 'time'],
  ['horas_para_rendir', 'Horas para pagar un cierre (de a 24)'], ['hora_pago', 'Se paga hasta las', 'time'],
  ['dias_aviso_deuda', 'Días sin pagar para el aviso formal de deuda'],
];
async function ajustes() {
  const { data: a, error: e } = await sb.from('ajustes').select('*').single();
  if (e) { $('vista').innerHTML = `<div class="error">${esc(mensajeError(e))}</div>`; return; }
  $('vista').innerHTML = `<section class="tarjeta" style="max-width:820px">
    <h2>Reglas del piloto</h2>
    <p class="ayuda">Los cambios valen para los pedidos nuevos. Avisá a comercios y drivers antes de cambiar precios.</p>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:0 1rem;align-items:end">
      ${CAMPOS.map(([k, t, tipo]) => `<div><label for="a-${k}">${t}</label><input id="a-${k}" ${tipo === 'time' ? `type="time" value="${String(a[k]).slice(0, 5)}"` : `type="number" min="0" ${tipo === 'km' ? 'step="0.5"' : ''} value="${a[k]}"`}></div>`).join('')}</div>
    <div id="a-error" class="error"></div>
    <p><button class="boton ancho" id="a-guardar">Guardar cambios</button></p></section>`;
  $('a-guardar').onclick = async () => {
    const cambios = Object.fromEntries(CAMPOS.map(([k, , tipo]) => [k, tipo === 'time' ? $(`a-${k}`).value : Number($(`a-${k}`).value)]));
    if (Object.values(cambios).some(v => typeof v === 'string' ? !v : !Number.isFinite(v) || v < 0)) { $('a-error').textContent = 'Revisá los números.'; return; }
    if (!await confirmar('¿Guardar las reglas nuevas?')) return;
    const { error: e2 } = await sb.from('ajustes').update({ ...cambios, actualizado_en: new Date().toISOString() }).eq('id', 1);
    if (e2) { $('a-error').textContent = mensajeError(e2); return; }
    avisar('Guardado.'); ajustes();
  };
}

iniciar();
