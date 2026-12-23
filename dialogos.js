// Ventanas propias para avisar, confirmar y pedir un texto.
// Reemplazan a alert(), confirm() y prompt(), que algunos navegadores no muestran.
import { esc } from './config.js';

let turno = Promise.resolve();   // si se piden dos seguidas, la segunda espera a que se cierre la primera

function abrir(texto, { campo = null, si = 'Aceptar', no = null }) {
  const mostrar = () => new Promise(listo => {
    const [titulo, ...resto] = String(texto).split('\n');
    const antes = document.activeElement;
    const fondo = document.createElement('div');
    fondo.className = 'fondo-modal dialogo';
    fondo.innerHTML = `<form class="modal" role="dialog" aria-modal="true" aria-labelledby="dlg-titulo">
      <p id="dlg-titulo" style="margin-top:0;font-weight:700">${esc(titulo)}</p>
      ${resto.length ? `<label for="dlg-texto">${esc(resto.join(' '))}</label>` : ''}
      ${campo === null ? '' : '<input id="dlg-texto" maxlength="500" autocomplete="off" aria-labelledby="dlg-titulo">'}
      <p class="fila" style="margin-bottom:0">${no ? `<button type="button" class="boton sec" data-no>${esc(no)}</button>` : ''}<button class="boton" data-si>${esc(si)}</button></p>
    </form>`;
    const entrada = fondo.querySelector('input');
    const cerrar = valor => { document.removeEventListener('keydown', tecla, true); fondo.remove(); antes?.focus?.(); listo(valor); };
    const cancelar = () => cerrar(campo === null ? false : null);
    const tecla = ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); cancelar(); }
      if (ev.key === 'Tab') {   // el foco no se va a la pantalla de atrás
        const f = [...fondo.querySelectorAll('input, button')], i = f.indexOf(document.activeElement);
        ev.preventDefault(); f[(i + (ev.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    };
    fondo.querySelector('form').onsubmit = ev => { ev.preventDefault(); cerrar(campo === null ? true : entrada.value); };
    fondo.querySelector('[data-no]')?.addEventListener('click', cancelar);
    document.addEventListener('keydown', tecla, true);
    document.body.append(fondo);
    if (entrada) { entrada.value = campo; entrada.focus(); entrada.select(); } else fondo.querySelector('[data-si]').focus();
  });
  return (turno = turno.then(mostrar));
}

export const avisar = texto => abrir(texto, { si: 'Entendido' });
export const confirmar = texto => abrir(texto, { si: 'Sí', no: 'No, volver' });              // true o false
export const pedirTexto = (texto, valor = '') => abrir(texto, { campo: valor, no: 'Volver' }); // el texto, o null si vuelve
