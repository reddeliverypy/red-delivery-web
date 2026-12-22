// Configuración común de la web de Red Delivery.
// La "publishable key" es pública a propósito: la seguridad la ponen las reglas de la base (RLS).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const SUPABASE_URL = 'https://awqpinlrnzbblnaxkpni.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_po5w35hdoekktkPC63SCDA_71sZdJ8R';
export const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

// Dirección del link del cliente. Cuando tengamos el dominio pasa a ser https://reddelivery.com.py/p/
export const BASE_WEB = location.origin + location.pathname.replace(/[^/]*$/, '');
export const BASE_LINK = BASE_WEB + 'p.html?c=';

// Centro del mapa por defecto: Asunción
export const ASUNCION = [-25.2865, -57.6470];

export const gs = n => 'Gs. ' + Math.round(n || 0).toLocaleString('es-PY');

export const ESTADOS = {
  esperando_ubicacion: 'Esperando ubicación del cliente',
  cotizado:            'Esperando el pago',
  preparando:          'Cocinando',
  buscando_driver:     'Buscando driver',
  driver_asignado:     'Driver yendo al local',
  en_local:            'Driver en el local',
  en_camino:           'En camino al cliente',
  entregado:           'Entregado',
  cancelado:           'Cancelado',
  sin_driver:          'Sin driver disponible',
  problema:            'Con problema',
};

// Texto seguro para meter en HTML
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Distancia por calle (km) con el servidor gratuito de OSRM. Si falla, devuelve null
// y la base usa una estimación (línea recta × 1,3).
// OJO: el servidor de demostración de OSRM sirve para el piloto; antes del lanzamiento
// público hay que pasar a un servicio con cuenta propia.
export async function kmPorCalle(lat1, lng1, lat2, lng2) {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${lng1},${lat1};${lng2},${lat2}?overview=false`;
    const r = await fetch(url);
    const j = await r.json();
    if (j.code === 'Ok' && j.routes?.length) return Math.round(j.routes[0].distance / 10) / 100;
  } catch (e) { /* sin conexión al servicio de rutas */ }
  return null;
}

// ---------------------------------------------------------------- tiempo estimado
// Km aproximados por calle entre dos puntos (línea recta × 1,3, sin consultar servicios).
export function kmAprox(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some(v => v == null)) return null;
  const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLng = (lng2 - lng1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.3;
}
// Minutos en moto por la ciudad (promedio 25 km/h) + 1 minuto para estacionar.
export const minutosMoto = km => km == null ? null : Math.max(1, Math.round(km / 25 * 60) + 1);
// "~6 min (1,8 km)"
export const textoEta = km => km == null ? '' : `~${minutosMoto(km)} min (${km.toFixed(1).replace('.', ',')} km)`;

// Saca latitud y longitud de un link de Google Maps o de coordenadas pegadas
export function leerCoordenadas(texto) {
  let t = String(texto || '');
  try { t = decodeURIComponent(t); } catch (e) { /* texto con % sueltos */ }
  const patrones = [
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,                                     // lugar marcado en Google Maps
    /[?&](?:q|query|ll|destination|daddr)=(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/, // ubicación compartida
    /@(-?\d+\.\d+),\s*(-?\d+\.\d+)/,                                      // vista del mapa
    /(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/,                      // coordenadas sueltas
  ];
  for (const p of patrones) {
    const m = t.match(p);
    if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };
  }
  return null;
}

// Mensaje de error entendible
export function mensajeError(e) {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return 'Mail o contraseña incorrectos.';
  if (/Email not confirmed/i.test(m)) return 'Falta confirmar el mail.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Sin conexión. Revisá internet y probá de nuevo.';
  if (/User already registered/i.test(m)) return 'Ese mail ya tiene cuenta. Entrá con tu contraseña.';
  if (/Password should be|at least 6/i.test(m)) return 'La contraseña tiene que tener al menos 6 caracteres.';
  if (/rate limit|too many/i.test(m)) return 'Se enviaron demasiados correos. Probá de nuevo en un rato.';
  if (/same.*password|different from the old/i.test(m)) return 'La contraseña nueva tiene que ser distinta de la anterior.';
  return m;
}
