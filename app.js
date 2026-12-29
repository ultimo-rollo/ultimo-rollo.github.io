'use strict';
/* El último rollo — licencia MIT */

const $ = id => document.getElementById(id);
const PANTALLAS = ['cargando', 'aviso', 'entrada', 'camara', 'galeria', 'panel'];
const codigo = location.hash.slice(1);
const esPanel = codigo === 'admin';
let info = null;     // datos del evento
let desfase = 0;     // hora del servidor - hora del celular
let yo = null;       // { ficha, nombre, pelicula, usados }

/* ---------- Utilidades ---------- */

// Escribe números con papeles recortados. El texto real queda para lectores de pantalla.
function recortes(el, texto) {
  texto = String(texto);
  if (el.dataset.texto === texto) return;
  el.dataset.texto = texto;
  const real = Object.assign(document.createElement('span'), { className: 'oculto', textContent: texto });
  el.replaceChildren(real, ...[...texto].map(c => {
    if (!/\d/.test(c)) return Object.assign(document.createElement('i'), { textContent: c, ariaHidden: 'true' });
    return Object.assign(new Image(), { src: `n${c}.webp`, alt: '' });
  }));
}
for (let i = 0; i < 10; i++) new Image().src = `n${i}.webp`; // para que no parpadeen

function mostrar(id) {
  document.documentElement.classList.toggle('oscuro', id === 'camara');
  document.querySelector('meta[name=theme-color]').content = id === 'camara' ? '#000000' : '#f3f3f2';
  PANTALLAS.forEach(p => { $(p).hidden = p !== id; });
  if (id !== 'camara') apagarCamara();
  scrollTo(0, 0);
}

function avisar(titulo, texto, reintento) {
  $('aviso-titulo').textContent = titulo;
  $('aviso-texto').textContent = texto;
  $('aviso-boton').hidden = !reintento;
  $('aviso-boton').onclick = reintento || null;
  mostrar('aviso');
}

async function api(accion, datos = {}, espera = 60000) {
  const corte = new AbortController();
  const reloj = setTimeout(() => corte.abort(), espera);
  try {
    // Texto plano a propósito: Apps Script no acepta consultas CORS previas.
    const r = await fetch(window.API, {
      method: 'POST', body: JSON.stringify({ accion, codigo, ...datos }), signal: corte.signal,
    });
    const d = await r.json();
    if (d.error) throw Object.assign(new Error(d.error), { tipo: d.tipo });
    return d;
  } catch (e) {
    if (e.tipo === undefined) throw Object.assign(new Error('No hay conexión. Probá de nuevo.'), { tipo: '' });
    throw e;
  } finally {
    clearTimeout(reloj);
  }
}

const ahora = () => Date.now() + desfase;

function usarInfo(d) {
  info = d;
  desfase = d.ahora - Date.now();
  document.title = d.evento;
  document.querySelectorAll('.evento').forEach(e => { e.textContent = d.evento; });
  document.querySelectorAll('.n-disparos').forEach(e => { e.textContent = d.disparos; });
  document.querySelectorAll('.cuando').forEach(e => { e.textContent = fecha(d.revelado); });
}

function fecha(t) {
  return new Date(t).toLocaleString('es-AR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: false });
}

const llave = 'rollo-' + codigo;
function leerYo() { try { return JSON.parse(localStorage.getItem(llave)); } catch { return null; } }
function guardarYo() { try { localStorage.setItem(llave, JSON.stringify(yo)); } catch { /* modo privado */ } }

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
  return b.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/* ---------- Año nuevo: cuenta regresiva y saludo, nada más ---------- */

setInterval(() => {
  if (!info || esPanel) return;
  const hoy = new Date(ahora()), dos = n => String(n).padStart(2, '0');
  const s = Math.ceil((new Date(hoy.getFullYear() + 1, 0, 1) - hoy) / 1000);
  const enero1 = hoy.getMonth() === 0 && hoy.getDate() === 1;
  $('medianoche').textContent = enero1 ? `Feliz ${hoy.getFullYear()}`
    : s > 4 * 86400 ? '' : `${Math.floor(s / 3600)}:${dos(Math.floor(s / 60) % 60)}:${dos(s % 60)}`;
}, 250);

/* ---------- Cola de subida: la foto queda en el celular hasta que llega ---------- */

const enMemoria = new Map(); // respaldo si el navegador no deja guardar
let base = null;

function abrirBase() {
  base = base || new Promise((ok, mal) => {
    const p = indexedDB.open('ultimo-rollo', 1);
    p.onupgradeneeded = () => p.result.createObjectStore('cola', { keyPath: 'id' });
    p.onsuccess = () => ok(p.result);
    p.onerror = () => mal(p.error);
  });
  return base;
}

async function conCola(modo, fn) {
  const b = await abrirBase();
  return new Promise((ok, mal) => {
    const t = b.transaction('cola', modo);
    const p = fn(t.objectStore('cola'));
    t.oncomplete = () => ok(p.result);
    t.onerror = t.onabort = () => mal(t.error);
  });
}

async function encolar(foto) {
  try { await conCola('readwrite', c => c.put(foto)); }
  catch { enMemoria.set(foto.id, foto); }
}

async function pendientes() {
  let l = [];
  try { l = await conCola('readonly', c => c.getAll()); } catch { /* sin base */ }
  return [...l, ...enMemoria.values()].filter(f => f.codigo === codigo).sort((a, b) => a.hecha - b.hecha);
}

async function quitar(id) {
  enMemoria.delete(id);
  try { await conCola('readwrite', c => c.delete(id)); } catch { /* sin base */ }
}

let subiendo = false;
let otraVuelta = false;
let reintento = 0;

async function subir() {
  if (subiendo) { otraVuelta = true; return; }
  subiendo = true;
  clearTimeout(reintento);
  try {
    let lista;
    while ((lista = await pendientes()).length) {
      pintarCola(lista.length);
      const f = lista[0];
      try {
        await api('foto', { ficha: f.ficha, id: f.id, hecha: f.hecha, img: f.img, mini: f.mini }, 120000);
        await quitar(f.id);
      } catch (e) {
        if (['LIMITE', 'DATOS'].includes(e.tipo)) { await quitar(f.id); continue; }
        reintento = setTimeout(subir, 12000);
        pintarCola(lista.length, true);
        return;
      }
    }
    pintarCola(0);
  } finally {
    subiendo = false;
    if (otraVuelta) { otraVuelta = false; subir(); }
  }
}

function pintarCola(n, trabada) {
  $('cola').textContent = !n ? (yo && yo.usados ? 'Todo subido' : '')
    : trabada ? `${n} sin subir. Reintentando…` : `Subiendo ${n}…`;
}

addEventListener('online', () => subir());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { apagarCamara(); return; }
  if (!info || esPanel) return;
  subir();
  if (!$('camara').hidden) prenderCamara();
});

/* ---------- Entrada ---------- */

async function entrar(soyYo) {
  const form = $('form-entrar'), error = form.querySelector('.error'), botones = form.querySelectorAll('.boton');
  error.textContent = '';
  $('soy-yo').hidden = true;
  botones.forEach(b => { b.disabled = true; });
  try {
    const d = await api('entrar', { nombre: $('nombre').value, pelicula: form.pelicula.value, soyYo });
    yo = { ficha: d.ficha, nombre: d.nombre, pelicula: d.pelicula, usados: d.usados };
    guardarYo();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    usarInfo(d);
    irCamara();
  } catch (e) {
    error.textContent = e.tipo === 'REPETIDO' ? `${e.message} Si no sos vos, sumá tu apellido.` : e.message;
    $('soy-yo').hidden = e.tipo !== 'REPETIDO';
  }
  botones.forEach(b => { b.disabled = false; });
}
$('form-entrar').addEventListener('submit', ev => { ev.preventDefault(); entrar(false); });
$('soy-yo').onclick = () => entrar(true);
$('nombre').oninput = () => { $('soy-yo').hidden = true; $('form-entrar').querySelector('.error').textContent = ''; };

/* ---------- Cámara ---------- */

const video = $('video');
let flujo = null, lado = 'environment', flash = false, ocupada = false, pedido = 0;

function irCamara() {
  if (info.abierto || ahora() >= info.revelado) return irGaleria();
  mostrar('camara');
  pintarContador();
  prenderCamara();
  subir();
}

function restan() { return Math.max(0, info.disparos - yo.usados); }

function pintarContador(anima) {
  const c = $('restan');
  recortes(c, restan());
  $('disparador').setAttribute('aria-label', `Sacar foto. Quedan ${restan()}`);
  if (anima) { c.classList.remove('avanza'); void c.offsetWidth; c.classList.add('avanza'); }
  const fin = restan() === 0;
  $('fin').hidden = !fin;
  if (fin) { $('sin-camara').hidden = true; apagarCamara(); }
  actualizarBoton();
}

function actualizarBoton() {
  $('disparador').disabled = ocupada || !flujo || restan() === 0;
}

function apagarCamara() {
  pedido++;
  if (flujo) flujo.getTracks().forEach(t => t.stop());
  flujo = null;
  video.srcObject = null;
  actualizarBotonSeguro();
}
function actualizarBotonSeguro() { if (info && yo) actualizarBoton(); }

async function prenderCamara() {
  if (restan() === 0) return;
  apagarCamara();
  const este = pedido;
  $('sin-camara').hidden = true;
  try {
    const f = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: lado, width: { ideal: 1920 }, height: { ideal: 1440 } },
    });
    if (este !== pedido) { f.getTracks().forEach(t => t.stop()); return; }
    flujo = f;
    video.srcObject = f;
    video.classList.toggle('espejo', lado === 'user');
    await video.play().catch(() => {});
  } catch {
    if (este === pedido) $('sin-camara').hidden = false;
  }
  actualizarBoton();
}

$('reintentar').onclick = prenderCamara;
$('girar').onclick = () => { if (!ocupada) { lado = lado === 'user' ? 'environment' : 'user'; prenderCamara(); } };
$('flash').onclick = () => {
  flash = !flash;
  $('flash').setAttribute('aria-pressed', flash);
  $('flash').querySelector('b').textContent = flash ? 'sí' : 'no';
};
const pausa = ms => new Promise(r => setTimeout(r, ms));

$('disparador').onclick = async () => {
  if (ocupada || !flujo || !video.videoWidth || restan() === 0) return;
  if (ahora() >= info.revelado) return irGaleria();
  ocupada = true;
  actualizarBoton();
  const cortina = $('cortina'), pista = flujo.getVideoTracks()[0];
  let linterna = false;
  try {
    if (flash) {
      if (lado === 'user') cortina.className = 'blanca';
      else {
        const puede = pista.getCapabilities && pista.getCapabilities().torch;
        if (puede) { try { await pista.applyConstraints({ advanced: [{ torch: true }] }); linterna = true; } catch { /* sin flash */ } }
      }
      await pausa(linterna || lado === 'user' ? 450 : 0);
    }
    const v = $('visor').getBoundingClientRect();
    const cuadro = recortar(video, video.videoWidth, video.videoHeight, v.width / v.height);
    cortina.className = 'activa';
    if (navigator.vibrate) navigator.vibrate(30);
    await pausa(60);
    await registrar(cuadro);
  } catch {
    $('cola').textContent = 'Esa foto falló y no gastó rollo. Probá de nuevo.';
  } finally {
    if (linterna) pista.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
    cortina.className = '';
    ocupada = false;
    actualizarBoton();
  }
};

$('archivo').onchange = async ev => {
  const a = ev.target.files[0];
  ev.target.value = '';
  if (!a || ocupada || restan() === 0) return;
  ocupada = true;
  const url = URL.createObjectURL(a);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    await registrar(recortar(img, img.naturalWidth, img.naturalHeight, img.naturalWidth / img.naturalHeight));
  } catch { $('cola').textContent = 'No pudimos leer esa foto. Probá de nuevo.'; }
  URL.revokeObjectURL(url);
  ocupada = false;
  actualizarBoton();
};

// Primero se guarda, después se descuenta: si algo falla, no se pierde el disparo.
async function registrar(cuadro) {
  revelar(cuadro);
  const foto = { id: uuid(), codigo, ficha: yo.ficha, hecha: Math.round(ahora()), img: aJpeg(cuadro, .86), mini: aJpeg(achicar(cuadro, 360), .6) };
  await encolar(foto);
  const guardado = leerYo(); // por si hay otra pestaña abierta
  if (guardado && guardado.ficha === yo.ficha) yo.usados = Math.max(yo.usados, guardado.usados);
  yo.usados++;
  guardarYo();
  pintarContador(true);
  subir();
}

/* ---------- Película ---------- */

function lienzo(w, h) { return Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) }); }

function recortar(fuente, w, h, proporcion) {
  let rw = w, rh = h;
  if (w / h > proporcion) rw = h * proporcion; else rh = w / proporcion;
  const escala = Math.min(1, 1800 / Math.max(rw, rh));
  const c = lienzo(rw * escala, rh * escala);
  c.getContext('2d').drawImage(fuente, (w - rw) / 2, (h - rh) / 2, rw, rh, 0, 0, c.width, c.height);
  return c;
}

function achicar(c, ancho) {
  const m = lienzo(ancho, ancho * c.height / c.width);
  const x = m.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(c, 0, 0, m.width, m.height);
  return m;
}

function aJpeg(c, calidad) {
  const u = c.toDataURL('image/jpeg', calidad);
  if (!u.startsWith('data:image/jpeg') || u.length < 1000) throw new Error('captura vacía');
  return u.slice(u.indexOf(',') + 1);
}

function revelar(c) {
  const x = c.getContext('2d'), w = c.width, h = c.height, byn = yo.pelicula === 'byn';
  const curva = (negro, blanco, gama) => Uint8ClampedArray.from({ length: 256 }, (_, i) => {
    const t = Math.pow(i / 255, gama), s = t * t * (3 - 2 * t);
    return negro + (blanco - negro) * (t * .55 + s * .45);
  });
  const R = curva(16, 255, .88), G = curva(12, 248, .95), B = curva(26, 226, 1.02), N = curva(10, 246, .92);
  const im = x.getImageData(0, 0, w, h), p = im.data;
  const cx = w / 2, cy = h / 2, lejos = cx * cx + cy * cy;
  for (let y = 0, i = 0; y < h; y++) {
    const dy = (y - cy) * (y - cy);
    for (let k = 0; k < w; k++, i += 4) {
      const d = ((k - cx) * (k - cx) + dy) / lejos;
      const luz = 1 - .42 * d * d;
      const grano = (Math.random() + Math.random() - 1) * (byn ? 30 : 20);
      if (byn) {
        const g = N[(p[i] * .3 + p[i + 1] * .59 + p[i + 2] * .11) | 0] * luz + grano;
        p[i] = p[i + 1] = p[i + 2] = g;
      } else {
        p[i] = R[p[i]] * luz + grano;
        p[i + 1] = G[p[i + 1]] * luz + grano;
        p[i + 2] = B[p[i + 2]] * luz + grano;
      }
    }
  }
  x.putImageData(im, 0, 0);
  // Velado: a veces entra luz por un borde, como en una descartable
  if (!byn && Math.random() < .3) {
    const izq = Math.random() < .5, y0 = Math.random() * h;
    const g = x.createRadialGradient(izq ? 0 : w, y0, 0, izq ? 0 : w, y0, w * .55);
    g.addColorStop(0, 'rgba(255,120,40,.6)');
    g.addColorStop(.45, 'rgba(255,60,90,.22)');
    g.addColorStop(1, 'rgba(255,60,90,0)');
    x.globalCompositeOperation = 'screen';
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
    x.globalCompositeOperation = 'source-over';
  }
  // Fecha impresa
  const f = new Date(ahora()), dos = n => String(n).padStart(2, '0');
  const t = Math.round(Math.min(w, h) * .04);
  x.font = `600 ${t}px ui-monospace, Menlo, monospace`;
  x.textAlign = 'right';
  x.fillStyle = byn ? 'rgba(255,255,255,.8)' : '#ff8a3c';
  x.shadowColor = byn ? 'transparent' : '#ff5a00';
  x.shadowBlur = t * .35;
  x.fillText(`${dos(f.getDate())} ${dos(f.getMonth() + 1)} '${dos(f.getFullYear() % 100)}`, w - t * 1.3, h - t * 1.3);
}

/* ---------- Galería ---------- */

let fotos = [], reloj = 0, tanda = [], esperaTanda = 0, actual = null, vuelta = 0;
const imagenes = new Map();
const dataUrl = b => 'data:image/jpeg;base64,' + b;

const vigia = new IntersectionObserver(entradas => {
  entradas.filter(e => e.isIntersecting).forEach(e => { vigia.unobserve(e.target); tanda.push(e.target); });
  clearTimeout(esperaTanda);
  esperaTanda = setTimeout(pedirMinis, 80);
}, { rootMargin: '400px' });

async function pedirMinis() {
  while (tanda.length) {
    const grupo = tanda.splice(0, 12).filter(c => c.isConnected);
    if (!grupo.length) continue;
    try {
      const { minis } = await api('minis', { ids: grupo.map(c => c.dataset.id) });
      grupo.forEach(c => {
        const b = minis[c.dataset.id];
        if (!b) { c.remove(); return; } // borrada por el organizador
        imagenes.set(c.dataset.id, dataUrl(b));
        ponerMini(c);
      });
    } catch {
      setTimeout(() => grupo.forEach(c => c.isConnected && vigia.observe(c)), 5000);
    }
  }
}

function ponerMini(c) {
  const i = new Image();
  i.alt = 'Foto de ' + c.dataset.nombre;
  i.src = imagenes.get(c.dataset.id);
  c.firstChild.replaceChildren(i);
}

async function irGaleria() {
  mostrar('galeria');
  clearInterval(reloj);
  $('ir-camara').hidden = !yo;
  subir();
  try {
    const d = await api('galeria');
    usarInfo(d);
  } catch (e) { return avisar('No pudimos abrir la galería', e.message, irGaleria); }
  $('cerrada').hidden = info.abierto;
  $('abierta').hidden = !info.abierto;
  if (!info.abierto) {
    const pintar = () => {
      const s = Math.ceil((info.revelado - ahora()) / 1000);
      if (s <= 0) { clearInterval(reloj); setTimeout(irGaleria, 800); return; }
      const dos = n => String(n).padStart(2, '0');
      recortes($('cuenta'), `${Math.floor(s / 3600)}:${dos(Math.floor(s / 60) % 60)}:${dos(s % 60)}`);
    };
    pintar();
    if (info.revelado > ahora()) reloj = setInterval(pintar, 1000);
    return;
  }
  $('ir-camara').hidden = true;
  fotos = info.fotos;
  const nombres = [...new Set(fotos.map(f => f.nombre))].sort((a, b) => a.localeCompare(b, 'es'));
  $('quien').replaceChildren(new Option(`Todos (${fotos.length})`, ''), ...nombres.map(n => new Option(n, n)));
  pintarContactos();
}

function pintarContactos() {
  vigia.disconnect();
  tanda = [];
  const n = $('quien').value;
  $('vacia').hidden = fotos.length > 0;
  $('contactos').replaceChildren(...fotos.map((f, i) => ({ ...f, n: i + 1 })).filter(f => !n || f.nombre === n).map(f => {
    const c = document.createElement('button');
    c.className = 'cuadro';
    c.dataset.id = f.id;
    c.dataset.nombre = f.nombre;
    const marco = document.createElement('div'), pie = document.createElement('span');
    const quien = document.createElement('i'), num = document.createElement('b');
    quien.textContent = f.nombre;
    num.textContent = f.n;
    pie.append(quien, num);
    c.append(marco, pie);
    c.onclick = () => ampliar(f);
    if (imagenes.has(f.id)) ponerMini(c); else vigia.observe(c);
    return c;
  }));
}
$('quien').onchange = pintarContactos;

async function ampliar(f) {
  const esta = ++vuelta;
  actual = null;
  $('guardar').disabled = true;
  $('grande').src = imagenes.get(f.id) || '';
  $('grande').alt = 'Foto de ' + f.nombre;
  $('credito').textContent = `${f.nombre}, ${new Date(f.hecha).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
  if (!$('ampliada').open) $('ampliada').showModal();
  try {
    const { img } = await api('original', { id: f.id });
    if (esta !== vuelta) return;
    $('grande').src = dataUrl(img);
    const bytes = Uint8Array.from(atob(img), c => c.charCodeAt(0));
    actual = new File([bytes], `${f.nombre} ${f.id.slice(0, 4)}.jpg`, { type: 'image/jpeg' });
    $('guardar').disabled = false;
  } catch (e) { if (esta === vuelta) $('credito').textContent = e.message; }
}

$('guardar').onclick = async () => {
  if (!actual) return;
  const tactil = matchMedia('(pointer: coarse)').matches;
  if (tactil && navigator.canShare && navigator.canShare({ files: [actual] })) {
    try { await navigator.share({ files: [actual] }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(actual), download: actual.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
$('cerrar').onclick = () => $('ampliada').close();
$('ampliada').onclose = () => { vuelta++; };
$('ir-galeria').onclick = irGaleria;
$('ir-camara').onclick = () => { clearInterval(reloj); irCamara(); };

/* ---------- Panel ---------- */

let clave = '', link = '';

function pintarPanel(d) {
  usarInfo(d);
  link = location.href.split('#')[0] + '#' + d.codigo;
  const q = qrcode(0, 'M');
  q.addData(link);
  q.make();
  $('qr').innerHTML = q.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
  $('form-clave').hidden = true;
  $('panel-datos').hidden = false;
  $('panel-estado').textContent = d.abierto ? 'La galería ya está abierta.' : `Se abre el ${fecha(d.revelado)}.`;
  $('revelar').hidden = d.abierto;
  const t = new Date(d.revelado);
  $('fecha').value = new Date(t - t.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $('total').textContent = `(${d.invitados.length})`;
  $('lista').replaceChildren(...d.invitados.map(i => {
    const li = document.createElement('li'), n = document.createElement('span'), u = document.createElement('span');
    n.textContent = i.nombre;
    u.textContent = `${i.usados} de ${d.disparos}`;
    li.append(n, u);
    return li;
  }));
  $('drive').href = d.carpeta;
}

async function pedirPanel(extra) { pintarPanel(await api('admin', { clave, ...extra })); }

$('form-clave').addEventListener('submit', async ev => {
  ev.preventDefault();
  const error = ev.currentTarget.querySelector('.error');
  error.textContent = '';
  clave = $('clave').value.trim();
  try { await pedirPanel(); } catch (e) { error.textContent = e.message; }
});
$('form-fecha').addEventListener('submit', async ev => {
  ev.preventDefault();
  try { await pedirPanel({ revelado: new Date($('fecha').value).getTime() }); }
  catch (e) { $('panel-estado').textContent = e.message; }
});
$('revelar').onclick = async () => {
  if (!confirm('¿Abrir la galería para todos ahora? Ya nadie va a poder sacar más fotos.')) return;
  try { await pedirPanel({ revelado: Date.now() + desfase - 1000 }); }
  catch (e) { $('panel-estado').textContent = e.message; }
};
$('compartir').onclick = async () => {
  if (navigator.share) { try { await navigator.share({ title: info.evento, url: link }); } catch { /* canceló */ } return; }
  try { await navigator.clipboard.writeText(link); $('compartir').textContent = 'Link copiado'; }
  catch { prompt('Copiá el link:', link); }
};

/* ---------- Inicio ---------- */

async function iniciar() {
  if (!window.API) return avisar('Falta un paso', 'Pegá la dirección de Apps Script en el archivo config.js y volvé a subir la carpeta.');
  if (esPanel) return mostrar('panel');
  if (!codigo) return avisar('Escaneá el QR', 'Para entrar necesitás el QR o el link que te pasó quien organiza.');
  mostrar('cargando');
  yo = leerYo();
  try {
    const d = await api('estado', { ficha: yo ? yo.ficha : '' });
    usarInfo(d);
    if (yo && !d.nombre) yo = null;
    if (yo) {
      const enCola = (await pendientes()).length;
      yo.usados = Math.max(yo.usados, d.usados, Math.min(d.disparos, d.usados + enCola));
      guardarYo();
    }
  } catch (e) {
    return avisar(e.tipo ? 'Ese link no sirve' : 'No pudimos conectar', e.message, iniciar);
  }
  if (info.abierto) return irGaleria();
  if (yo) return irCamara();
  mostrar('entrada');
}
addEventListener('hashchange', () => location.reload());
iniciar();
