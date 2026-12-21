// Panel de administración de Red Delivery (solo para el rol admin)
import { sb, ASUNCION, gs, ESTADOS, esc, mensajeError } from './config.js';

const $ = id => document.getElementById(id);
const fecha = t => t ? new Date(t).toLocaleString('es-PY', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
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
    <p>Para proteger el panel (desde acá se marcan pagos y cierres), además de la contraseña vas a usar un código del celular.</p>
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
    sb.from('pagos_driver').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente'),
    sb.from('comercios').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente'),
  ]);
  $('n-comercios').textContent = co.count ? `(${co.count})` : '';
  $('n-drivers').textContent = d.count ? `(${d.count})` : '';
  $('n-cierres').textContent = c.count ? `(${c.count})` : '';
  $('n-pagos').textContent = p.count ? `(${p.count})` : '';
}

function mostrar() {
  clearInterval(reloj);
  if (mapa) { mapa.remove(); mapa = null; }
  ({ vivo: enVivo, drivers: drivers, comercios: comercios, cierres: cierres, pagos: pagos, ajustes: ajustes })[vista]();
}

function error(e) { alert(mensajeError(e)); }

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
    const [ped, drv, ubi, com, hoyEnt] = await Promise.all([
      sb.from('pedidos').select('id, numero, estado, cliente_nombre, envio, forma_pago, creado_en, comercios(nombre), drivers(nombre)')
        .not('estado', 'in', '(entregado,cancelado)').order('numero'),
      sb.from('drivers').select('id, nombre, conectado, estado'),
      sb.from('ubicaciones_actuales').select('*'),
      sb.from('comercios').select('nombre, lat, lng, estado'),
      sb.from('pedidos').select('envio, comision_driver, comision_comercio').eq('estado', 'entregado').gte('entregado_en', hoy.toISOString()),
    ]);
    if (ped.error) { $('lista-vivo').innerHTML = `<div class="error">${esc(mensajeError(ped.error))}</div>`; return; }
    const conectados = (drv.data || []).filter(d => d.conectado);
    const entregados = hoyEnt.data || [];
    const ganancia = entregados.reduce((s, p) => s + p.comision_driver + p.comision_comercio, 0);
    $('resumen').innerHTML = `
      <div class="tarjeta"><b>${ped.data.length}</b><span class="ayuda">pedidos en curso</span></div>
      <div class="tarjeta"><b>${conectados.length}</b><span class="ayuda">drivers conectados</span></div>
      <div class="tarjeta"><b>${entregados.length}</b><span class="ayuda">entregados hoy</span></div>
      <div class="tarjeta"><b>${gs(ganancia)}</b><span class="ayuda">ganancia de hoy</span></div>`;
    $('lista-vivo').innerHTML = ped.data.length ? `<div class="scroll"><table>
      <tr><th>#</th><th>Local</th><th>Cliente</th><th>Estado</th><th>Driver</th><th class="num">Hace</th><th></th></tr>
      ${ped.data.map(p => `<tr><td>${p.numero}</td><td>${esc(p.comercios?.nombre)}</td><td>${esc(p.cliente_nombre)}</td>
        <td><span class="pastilla ${p.estado}">${ESTADOS[p.estado]}</span></td><td>${esc(p.drivers?.nombre || '—')}</td>
        <td class="num">${minutos(p.creado_en)} min</td>
        <td style="white-space:nowrap">
          ${['driver_asignado', 'en_local'].includes(p.estado) ? `<button class="boton sec chico" data-liberar="${p.id}" data-num="${p.numero}">Liberar</button>` : ''}
          <button class="boton sec chico" style="color:var(--rojo)" data-cancelar="${p.id}" data-num="${p.numero}">Cancelar</button>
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
    if (b.dataset.liberar) {
      const motivo = prompt(`Liberar el pedido #${b.dataset.num}: se le saca al driver y se busca otro.\nMotivo (queda registrado):`, 'El driver no aparece');
      if (motivo === null) return;
      const { error: e } = await sb.rpc('liberar_pedido', { p_pedido: b.dataset.liberar, p_motivo: motivo });
      if (e) return error(e);
    }
    if (b.dataset.cancelar) {
      const motivo = prompt(`Cancelar el pedido #${b.dataset.num}. No se cobra al comercio ni se paga al driver.\nMotivo (lo ven el comercio y el cliente):`, '');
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
  const [{ data, error: e }, mails] = await Promise.all([
    sb.from('drivers').select('*, documentos_driver(*)').order('creado_en', { ascending: false }),
    sb.rpc('mails_de_drivers'),
  ]);
  if (e) { $('vista').innerHTML = `<div class="error">${esc(mensajeError(e))}</div>`; return; }
  const mail = Object.fromEntries((mails.data || []).map(m => [m.driver_id, m.email]));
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
        <div class="dato">Cobra en: ${esc([d.banco, d.cuenta_numero, d.cuenta_titular].filter(Boolean).join(' · ') || '—')}</div>
        <div class="dato">Seguro vence: ${d.seguro_vence || '—'} ${d.motivo_suspension ? `· Motivo: ${esc(d.motivo_suspension)}` : ''}</div>
      </div>
      <div class="ficha"><table>${docs}</table>
        <p class="fila" style="margin-top:.6rem;align-items:center">
          <span style="flex:0 0 auto">Seguro vence:</span><input type="date" id="seg-${d.id}" value="${d.seguro_vence || ''}" style="flex:0 0 170px">
          <button class="boton sec chico" style="flex:0 0 auto" data-seguro="${d.id}">Guardar fecha</button>
          <span class="espacio"></span>
          ${d.estado !== 'aprobado' ? `<button class="boton verde chico" style="flex:0 0 auto" data-drv="${d.id}" data-est="aprobado">Aprobar driver</button>` : ''}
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
      if (b.dataset.est === 'rechazado') { nota = prompt('¿Por qué se rechaza? (lo ve el driver)', 'La foto no se ve clara'); if (nota === null) return; }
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
      if (b.dataset.est === 'suspendido') { motivo = prompt('Motivo de la suspensión (lo ve el driver)'); if (motivo === null) return; }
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
  const [{ data, error: e }, usuarios] = await Promise.all([
    sb.from('comercios').select('*').order('nombre'),
    sb.rpc('usuarios_de_comercios'),
  ]);
  if (e) { $('vista').innerHTML = `<div class="error">${esc(mensajeError(e))}</div>`; return; }
  const usu = {};
  (usuarios.data || []).forEach(u => { (usu[u.comercio_id] ||= []).push(`${u.email} (${u.rol_local})`); });

  $('vista').innerHTML = `<section class="tarjeta">
    <div class="fila" style="align-items:center"><h2 style="margin:0">Comercios</h2><span class="espacio"></span>
      <button class="boton chico" style="flex:0 0 auto" id="nuevo-comercio">+ Nuevo comercio</button></div>
    ${data.map(c => `<div class="pedido">
      <div><b>${esc(c.nombre)}</b> <span class="pastilla ${c.estado === 'activo' ? 'entregado' : c.estado === 'bloqueado' ? 'cancelado' : 'esperando_ubicacion'}">${c.estado}</span>
        <div class="dato">${esc(c.direccion || '—')} · Tel. ${esc(c.telefono || '—')} ${c.lat == null ? '· <b>sin ubicación</b>' : ''}</div>
        <div class="dato">Usuarios: ${esc((usu[c.id] || []).join(', ') || 'ninguno')}</div>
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
      const email = prompt('Mail de la cuenta del comercio.\nPrimero creala en Supabase → Authentication → Add user.');
      if (!email) return;
      const { error: e2 } = await sb.rpc('vincular_usuario_comercio', { p_email: email, p_comercio: b.dataset.vincular, p_rol_local: 'dueno' });
      if (e2) return error(e2);
      comercios();
    }
    if (b.dataset.com) {
      let motivo = null;
      if (b.dataset.est === 'bloqueado') { motivo = prompt('Motivo del bloqueo (lo ve el comercio)'); if (motivo === null) return; }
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

// ---------------------------------------------------------------- CIERRES
async function cierres() {
  $('vista').innerHTML = '<div class="vacio">Cargando…</div>';
  const { data, error: e } = await sb.from('cierres').select('*, comercios(nombre)').order('numero', { ascending: false }).limit(200);
  if (e) { $('vista').innerHTML = `<div class="error">${esc(mensajeError(e))}</div>`; return; }
  const porCobrar = data.filter(c => c.estado !== 'pagado').reduce((s, c) => s + Number(c.total), 0);
  $('vista').innerHTML = `<section class="tarjeta">
    <div class="fila" style="align-items:center"><h2 style="margin:0">Cierres de comercios</h2><span class="espacio"></span>
      <button class="boton sec chico" style="flex:0 0 auto" id="cerrar-ahora">Generar cierres ahora</button></div>
    <p class="ayuda">Se arman solos cada 48 h. El comercio tiene 24 h para transferir; si no, queda bloqueado. Por cobrar: <b>${gs(porCobrar)}</b></p>
    <div class="scroll"><table>
      <tr><th>N°</th><th>Comercio</th><th>Pedidos</th><th class="num">Envíos</th><th class="num">Servicio</th><th class="num">Total</th><th>Vence</th><th>Estado</th><th></th></tr>
      ${data.map(c => `<tr><td>${c.numero}</td><td>${esc(c.comercios?.nombre)}</td><td>#${c.desde_pedido} a #${c.hasta_pedido} (${c.cantidad})</td>
        <td class="num">${gs(c.total_envios)}</td><td class="num">${gs(c.total_comision)}</td><td class="num"><b>${gs(c.total)}</b></td>
        <td>${fecha(c.vence_en)}</td><td><span class="pastilla ${c.estado === 'pagado' ? 'entregado' : c.estado === 'vencido' ? 'cancelado' : 'esperando_ubicacion'}">${c.estado}</span></td>
        <td>${c.estado !== 'pagado' ? `<button class="boton verde chico" data-pagado="${c.id}">Marcar pagado</button>` : fecha(c.pagado_en)}</td></tr>`).join('')
        || '<tr><td colspan="9" class="vacio">Todavía no hay cierres.</td></tr>'}
    </table></div></section>`;

  $('vista').onclick = async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.id === 'cerrar-ahora') {
      if (!confirm('¿Armar ahora el cierre de todos los comercios con pedidos entregados sin cerrar?')) return;
      const { data: n, error: e2 } = await sb.rpc('generar_cierres', { p_forzar: true, p_comercio: null });
      if (e2) return error(e2);
      alert(`Cierres creados: ${n}`); contadores(); cierres();
    }
    if (b.dataset.pagado) {
      if (!confirm('¿Confirmás que recibiste la transferencia de este cierre?')) return;
      const { error: e2 } = await sb.rpc('marcar_cierre_pagado', { p_cierre: b.dataset.pagado });
      if (e2) return error(e2);
      contadores(); cierres();
    }
  };
}

// ---------------------------------------------------------------- PAGOS A DRIVERS
async function pagos() {
  $('vista').innerHTML = '<div class="vacio">Cargando…</div>';
  const { data, error: e } = await sb.from('pagos_driver').select('*, drivers(nombre, banco, cuenta_numero, cuenta_titular)').order('numero', { ascending: false }).limit(200);
  if (e) { $('vista').innerHTML = `<div class="error">${esc(mensajeError(e))}</div>`; return; }
  const porPagar = data.filter(p => p.estado === 'pendiente').reduce((s, p) => s + Number(p.total), 0);
  $('vista').innerHTML = `<section class="tarjeta">
    <div class="fila" style="align-items:center"><h2 style="margin:0">Pagos a drivers</h2><span class="espacio"></span>
      <button class="boton sec chico" style="flex:0 0 auto" id="pagar-ahora">Generar pagos ahora</button></div>
    <p class="ayuda">Se arman solos cada 3 días. Por transferir: <b>${gs(porPagar)}</b></p>
    <div class="scroll"><table>
      <tr><th>N°</th><th>Driver</th><th>Cuenta</th><th>Envíos</th><th class="num">Envíos Gs.</th><th class="num">Comisión</th><th class="num">A transferir</th><th>Estado</th><th></th></tr>
      ${data.map(p => `<tr><td>${p.numero}</td><td>${esc(p.drivers?.nombre)}</td>
        <td>${esc([p.drivers?.banco, p.drivers?.cuenta_numero, p.drivers?.cuenta_titular].filter(Boolean).join(' · ') || '— falta cargar —')}</td>
        <td>${p.cantidad}</td><td class="num">${gs(p.total_envios)}</td><td class="num">−${gs(p.total_comision)}</td><td class="num"><b>${gs(p.total)}</b></td>
        <td><span class="pastilla ${p.estado === 'pagado' ? 'entregado' : 'esperando_ubicacion'}">${p.estado}</span></td>
        <td>${p.estado === 'pendiente' ? `<button class="boton verde chico" data-pagar="${p.id}">Marcar transferido</button>` : `${fecha(p.pagado_en)} ${esc(p.comprobante || '')}`}</td></tr>`).join('')
        || '<tr><td colspan="9" class="vacio">Todavía no hay pagos.</td></tr>'}
    </table></div></section>`;

  $('vista').onclick = async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.id === 'pagar-ahora') {
      if (!confirm('¿Armar ahora el pago de todos los drivers con envíos sin pagar?')) return;
      const { data: n, error: e2 } = await sb.rpc('generar_pagos_driver', { p_forzar: true, p_driver: null });
      if (e2) return error(e2);
      alert(`Pagos creados: ${n}`); contadores(); pagos();
    }
    if (b.dataset.pagar) {
      const comp = prompt('N° de comprobante de la transferencia (opcional)', '');
      if (comp === null) return;
      const { error: e2 } = await sb.rpc('marcar_pago_driver', { p_pago: b.dataset.pagar, p_comprobante: comp });
      if (e2) return error(e2);
      contadores(); pagos();
    }
  };
}

// ---------------------------------------------------------------- AJUSTES
const CAMPOS = [
  ['tarifa_por_km', 'Envío por km (Gs.)'], ['envio_minimo', 'Envío mínimo (Gs.)'],
  ['comision_driver', 'Comisión al driver por envío (Gs.)'], ['comision_comercio', 'Servicio al comercio por pedido (Gs.)'],
  ['tope_efectivo', 'Tope de efectivo por pedido (Gs.)'], ['segundos_oferta', 'Segundos para aceptar una oferta'],
  ['radio_oferta_km', 'Radio de búsqueda de drivers (km)'], ['horas_cierre', 'Horas entre cierres'],
  ['horas_para_rendir', 'Horas para rendir un cierre'], ['dias_pago_driver', 'Días entre pagos a drivers'],
];

async function ajustes() {
  const { data: a, error: e } = await sb.from('ajustes').select('*').single();
  if (e) { $('vista').innerHTML = `<div class="error">${esc(mensajeError(e))}</div>`; return; }
  $('vista').innerHTML = `<section class="tarjeta angosto" style="max-width:520px">
    <h2>Reglas del piloto</h2>
    <p class="ayuda">Los cambios valen para los pedidos nuevos. Avisá a comercios y drivers antes de cambiar precios.</p>
    ${CAMPOS.map(([k, t]) => `<label for="a-${k}">${t}</label><input id="a-${k}" type="number" min="0" value="${a[k]}">`).join('')}
    <div id="a-error" class="error"></div>
    <p><button class="boton ancho" id="a-guardar">Guardar cambios</button></p></section>`;
  $('a-guardar').onclick = async () => {
    const cambios = Object.fromEntries(CAMPOS.map(([k]) => [k, Number($(`a-${k}`).value)]));
    if (Object.values(cambios).some(v => !Number.isFinite(v) || v < 0)) { $('a-error').textContent = 'Revisá los números.'; return; }
    if (!confirm('¿Guardar las reglas nuevas?')) return;
    const { error: e2 } = await sb.from('ajustes').update({ ...cambios, actualizado_en: new Date().toISOString() }).eq('id', 1);
    if (e2) { $('a-error').textContent = mensajeError(e2); return; }
    alert('Guardado.'); ajustes();
  };
}

iniciar();
