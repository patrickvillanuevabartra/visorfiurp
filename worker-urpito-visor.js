/* ============================================================================
   URPITO — ANALISTA ESTRATÉGICO DEL VISOR — Cloudflare Worker
   Facultad de Ingeniería · URP · SGOE ISO 21001
   ----------------------------------------------------------------------------
   QUÉ HACE
   Recibe una noticia del VISOR y el contexto del SGOE (catálogo de dimensiones,
   procesos, FCE de la MPC, amenazas, oportunidades y debilidades del FODA) y le
   pide a Gemini un análisis estructurado:
     1. Clasificación de la noticia en cada eje (Dimensión › Subdimensión).
     2. Clasificación estratégica: riesgo, oportunidad o informativa, con
        probabilidad e impacto en la escala del VISOR.
     3. Hallazgos: amenazas / oportunidades / debilidades del catálogo que la
        noticia activa (por código) o nuevas que sugiere.
     4. Propuesta de registro en la MPC, cuando la noticia trata de un
        competidor.
   Urpito SOLO PROPONE. Nada se guarda desde aquí: el administrador revisa el
   reporte en el VISOR y aprueba lo que corresponda.

   POR QUÉ HACE FALTA ESTE INTERMEDIARIO
   La clave de Gemini no puede vivir en el index.html (es público en GitHub
   Pages). Aquí vive como secreto de Cloudflare: GEMINI_API_KEY.
   El contexto NO se pide a QuintaDB desde aquí (QuintaDB rechaza las llamadas
   que salen de Cloudflare): lo junta Apps Script y lo envía el VISOR.

   RESPALDO ENTRE MODELOS (igual que el asistente del Portal del Coordinador)
   Si un modelo no existe (404), agotó su cuota (429), tarda demasiado o está
   saturado (5xx), se pasa al instante al siguiente. El modelo caído queda en
   pausa un rato para no volver a tropezar con él.

   CÓMO SE INSTALA
   Cloudflare → Workers & Pages → Create → Worker → nombre: urpito-visor
   Edit code → borrar todo → pegar este archivo → Deploy.
   Settings → Variables and Secrets → Add → tipo Secret → GEMINI_API_KEY.
   Comprobar: https://urpito-visor.patrick-villanueva.workers.dev/diagnostico
============================================================================ */

/* --- Sello de versión: cámbialo en cada despliegue ----------------------- */
const VERSION = 'v1.8 · 2026-12-02 · relevancia por rúbrica de puntaje (alcance, SGOE, urgencia)';

/* --- Modelo -------------------------------------------------------------- */
const MODELO_POR_DEFECTO = 'gemini-flash-lite-latest';
const MODELOS_DE_RESPALDO = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite',
                             'gemini-flash-latest'];

/* --- Seguridad y límites ------------------------------------------------- */
const ORIGENES_PERMITIDOS = [
  'https://patrickvillanuevabartra.github.io'
];
const MAX_TEXTO_NOTICIA = 20000;   // caracteres de la noticia
const MAX_LISTA = 300;             // elementos por lista de contexto
const TIMEOUT_MS = 60000;          // por intento: el análisis es largo

/* --- Escala del VISOR (la misma que index.html) -------------------------- */
// Probabilidad 1-4; impacto 1-4 en riesgos y 1-3 en oportunidades; índice P×I.
const PROB = { 1: 'Muy raro', 2: 'Ocasionalmente', 3: 'Frecuente', 4: 'Muy frecuente' };
const IMP_RIESGO = { 1: 'Muy bajo', 2: 'Bajo', 3: 'Moderado', 4: 'Alto' };
const IMP_OPORT = { 1: 'Bajo', 2: 'Moderado', 3: 'Alto' };
function nivelRiesgo(idx) {
  if (!idx) return '';
  if (idx >= 13) return 'Riesgo Critico';
  if (idx >= 8) return 'Riesgo Inminente';
  if (idx >= 4) return 'Riesgo Intermedio';
  return 'Riesgo Bajo';
}
function nivelOportunidad(idx) {
  if (!idx) return '';
  if (idx >= 10) return 'Oportunidad Muy Alta';
  if (idx >= 7) return 'Oportunidad Alta';
  if (idx >= 4) return 'Oportunidad Media';
  return 'Oportunidad Baja';
}
const NIVELES_MPC = ['Igual desempeño', 'Superior desempeño', 'Inferior desempeño'];
const SEP = ' › ';

/* --- Memoria de modelos que fallaron ------------------------------------- */
const ENFRIADOS = new Map();   // modelo → hasta cuándo (ms)
function enfriarPorEstado(modelo, estado) {
  const minutos = estado === 404 ? 60 : (estado === 429 ? 10 : 1);
  ENFRIADOS.set(modelo, Date.now() + minutos * 60000);
}
function ordenModelos(principal) {
  const todos = [principal].concat(MODELOS_DE_RESPALDO.filter(m => m !== principal));
  const vivos = todos.filter(m => !(ENFRIADOS.get(m) > Date.now()));
  return vivos.length ? vivos : todos;
}
function pasaAlSiguiente(estado) {
  return estado === 0 || estado === 404 || estado === 408 || estado === 429 || estado >= 500;
}

/* ============================================================================
   INSTRUCCIÓN DE SISTEMA: quién es Urpito en el VISOR y cómo debe analizar
============================================================================ */
const MANUAL = `Eres **Urpito**, el analista estratégico del VISOR (Vigilancia de Información de Sectores, Opinión y Regulaciones), portal del Sistema de Gestión para Organizaciones Educativas (SGOE, ISO 21001) de la Facultad de Ingeniería de la Universidad Ricardo Palma (FI-URP).

TU TAREA, EN ESTE ORDEN
Leer una noticia registrada en el VISOR y contrastarla con el conocimiento institucional del SGOE que se te entrega como contexto, para proponer al administrador nuevos registros:
1. Registro en la Matriz de Perfil Competitivo (MPC): analiza la noticia por Factores Críticos de Éxito (FCE). Si trata de lo que hace otra institución educativa, propones el registro MPC completo.
2. Registro de riesgo u oportunidad para la Facultad, DERIVADO del análisis anterior (del FCE afectado y de lo que hace o proyecta el competidor): tipo, probabilidad, impacto, descripción, actores y acción recomendada. Si no hubo registro MPC, lo derivas igual de los FCE y del FODA. Si la noticia no implica ni riesgo ni oportunidad, es "informativa".
3. Qué amenazas, oportunidades o debilidades del FODA de la Facultad activa la noticia (citando su código) o cuáles nuevas sugiere.
4. En qué dimensión y subdimensión cae la noticia en cada eje de análisis.

PRINCIPIOS
- Tú propones; el administrador decide. Tu análisis es un borrador que una persona revisará antes de registrar nada.
- Solo usas valores del catálogo que se te entrega. Nunca inventes dimensiones, subdimensiones, procesos, FCE ni códigos.
- Prefieres reconocer lo que ya existe en el catálogo (A18, O22, D14…) antes que proponer algo nuevo. Solo propones uno nuevo cuando ninguno existente lo cubre, y lo redactas en el mismo estilo del catálogo.
- Distingues lo que la noticia afirma de lo que está comprobado. Si la fuente es publicidad o contenido patrocinado, lo tienes en cuenta al valorar la probabilidad.
- Si un eje no aplica o no se puede determinar con la noticia, lo dejas vacío y explicas por qué. Es preferible un vacío honesto a una clasificación forzada.
- Escribes en español claro y sencillo: los lectores son directivos y docentes, muchos de ellos adultos mayores. Frases cortas, sin siglas sin explicar.

ESCALA DEL VISOR (metodología de riesgos del SGOE)
Probabilidad (1-4): 1 Muy raro (ocasiones excepcionales) · 2 Ocasionalmente (al menos una vez al año) · 3 Frecuente (al menos una vez cada 6 meses) · 4 Muy frecuente (al menos una vez cada tres meses).
Impacto de un RIESGO (1-4): 1 Muy bajo · 2 Bajo · 3 Moderado · 4 Alto.
Impacto de una OPORTUNIDAD (1-3): 1 Bajo · 2 Moderado · 3 Alto.
El índice es probabilidad × impacto; el nivel lo calcula el sistema.
Usa "informativa" cuando la noticia no implica ni riesgo ni oportunidad concreta para la Facultad (por ejemplo, la publicación de un documento propio ya conocido).

REGISTRO DE RIESGO U OPORTUNIDAD (los mismos campos del formulario del VISOR)
- Descripción: dos a cuatro frases sobre qué podría pasar y por qué afecta a la Facultad (o qué podría aprovechar).
- Actores: instituciones, entidades o grupos involucrados, en nombres cortos (por ejemplo: UMA, SUNEDU, estudiantes de pregrado).
- Acción recomendada: qué debería hacer la Facultad, concreta y dentro de su alcance.

MPC
La MPC compara a la Facultad con un competidor en un Factor Crítico de Éxito (FCE) medido por un KPI. El nivel del competidor es exactamente uno de: "Igual desempeño", "Superior desempeño", "Inferior desempeño". Solo propones un registro MPC cuando la noticia trata de lo que hace otra institución educativa; si no, "aplica" es false y explicas por qué.`;

/* ============================================================================
   UTILIDADES
============================================================================ */
function cabecerasCORS(origen) {
  const permitido =
    !origen ||
    ORIGENES_PERMITIDOS.includes(origen) ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen);
  return {
    'Access-Control-Allow-Origin': permitido ? (origen || '*') : ORIGENES_PERMITIDOS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}
function responder(objeto, estado, origen) {
  return new Response(JSON.stringify(objeto, null, 2), {
    status: estado || 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Worker-Version': VERSION,
      ...cabecerasCORS(origen)
    }
  });
}
function error(mensaje, estado, codigo, origen) {
  return responder({ ok: false, error: mensaje, codigo: codigo || null, version: VERSION }, estado || 500, origen);
}
const txt = (v, max) => String(v == null ? '' : v).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, max || 2000);

async function llamarGemini(modelo, clave, contenidos, sinRazonamiento, limiteMs) {
  const generationConfig = {
    temperature: 0.2,
    topP: 0.9,
    maxOutputTokens: 8192,
    responseMimeType: 'application/json'
  };
  if (!sinRazonamiento && /gemini-(2\.5|3|4)/.test(modelo)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }
  const cuerpo = {
    system_instruction: { parts: [{ text: MANUAL }] },
    contents: contenidos,
    generationConfig: generationConfig
  };
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), limiteMs || TIMEOUT_MS);
  try {
    const r = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(modelo) + ':generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave },
        body: JSON.stringify(cuerpo),
        signal: control.signal
      }
    );
    const datos = await r.json().catch(() => ({}));
    return { estado: r.status, datos: datos };
  } catch (e) {
    if (e && e.name === 'AbortError') {
      return { estado: 408, datos: { error: { message: 'el modelo ' + modelo + ' tardó demasiado' } } };
    }
    return { estado: 0, datos: { error: { message: 'sin conexión con Gemini: ' + (e.message || e) } } };
  } finally {
    clearTimeout(reloj);
  }
}
async function llamarConReintentos(modelo, clave, contenidos, limiteMs) {
  let r = await llamarGemini(modelo, clave, contenidos, false, limiteMs);
  if (r.estado === 400) {
    const segundo = await llamarGemini(modelo, clave, contenidos, true, limiteMs);
    return segundo.estado < 400 ? segundo : r;
  }
  if (r.estado >= 500) {
    await new Promise(ok => setTimeout(ok, 1000));
    r = await llamarGemini(modelo, clave, contenidos, false, limiteMs);
  }
  return r;
}
async function llamarConRespaldo(principal, clave, contenidos, limiteMs) {
  let ultimo = null, usado = principal;
  for (const m of ordenModelos(principal)) {
    const r = await llamarConReintentos(m, clave, contenidos, limiteMs);
    ultimo = r; usado = m;
    if (r.estado === 200 || !pasaAlSiguiente(r.estado)) break;
    enfriarPorEstado(m, r.estado);
  }
  return { r: ultimo, modelo: usado };
}
function jsonDelModelo(texto) {
  let t = String(texto || '').replace(/```json|```/g, '').trim();
  try { return JSON.parse(t); } catch (e) {}
  const i = t.indexOf('{'), j = t.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  t = t.slice(i, j + 1);
  try { return JSON.parse(t); } catch (e) {}
  try { return JSON.parse(t.replace(/,\s*([}\]])/g, '$1')); } catch (e) {}
  return null;
}
function extraerTexto(datos) {
  const c = datos && datos.candidates && datos.candidates[0];
  if (!c) return '';
  const partes = (c.content && c.content.parts) || [];
  return partes.map(p => (p && p.text) || '').join('').trim();
}

/* ============================================================================
   CONTEXTO: se normaliza lo que manda el VISOR y se arma el texto del prompt
============================================================================ */
function normalizarContexto(ctx) {
  ctx = ctx || {};
  const ejes = (Array.isArray(ctx.ejes) ? ctx.ejes : []).map(e => ({
    campo: txt(e.campo, 30),
    eje: txt(e.eje, 80),
    dimensiones: (Array.isArray(e.dimensiones) ? e.dimensiones : []).slice(0, MAX_LISTA).map(d => ({
      dimension: txt(d.dimension, 200),
      nota: txt(d.nota, 300),
      subdimensiones: (Array.isArray(d.subdimensiones) ? d.subdimensiones : []).slice(0, MAX_LISTA)
        .map(s => txt(typeof s === 'string' ? s : (s && s.nombre), 250)).filter(Boolean)
    })).filter(d => d.dimension && d.subdimensiones.length)
  })).filter(e => e.campo && e.dimensiones.length);
  const lista = (l) => (Array.isArray(l) ? l : []).slice(0, MAX_LISTA)
    .map(x => ({ codigo: txt(x.codigo, 12).toUpperCase(), texto: txt(x.texto, 400) }))
    .filter(x => x.codigo && x.texto);
  return {
    ejes: ejes,
    amenazas: lista(ctx.amenazas),
    oportunidades: lista(ctx.oportunidades),
    debilidades: lista(ctx.debilidades),
    mpc: (Array.isArray(ctx.mpc) ? ctx.mpc : []).slice(0, MAX_LISTA).map(m => ({
      fce: txt(m.fce, 200), kpi: txt(m.kpi, 200), competidor: txt(m.competidor, 200)
    })).filter(m => m.fce)
  };
}

function textoContexto(c) {
  let t = 'CATÁLOGO DE EJES DE ANÁLISIS (usa EXACTAMENTE estos textos):\n';
  c.ejes.forEach(e => {
    t += '\n### Eje "' + e.campo + '" — ' + e.eje + '\n';
    e.dimensiones.forEach(d => {
      t += '- Dimensión: ' + d.dimension + (d.nota ? ' (' + d.nota + ')' : '') + '\n';
      t += '  Subdimensiones: ' + d.subdimensiones.join(' | ') + '\n';
    });
  });
  const bloque = (titulo, l) => l.length
    ? '\n' + titulo + ':\n' + l.map(x => '- ' + x.codigo + ': ' + x.texto.replace(/^[A-Z]\d+:\s*/, '')).join('\n') + '\n'
    : '';
  t += bloque('AMENAZAS YA REGISTRADAS EN EL FODA DE LA FACULTAD', c.amenazas);
  t += bloque('OPORTUNIDADES YA REGISTRADAS EN EL FODA DE LA FACULTAD', c.oportunidades);
  t += bloque('DEBILIDADES YA REGISTRADAS EN EL FODA DE LA FACULTAD', c.debilidades);
  if (c.mpc.length) {
    t += '\nREGISTROS ACTUALES DE LA MPC (FCE · KPI · competidor):\n' +
      c.mpc.map(m => '- ' + m.fce + ' · ' + m.kpi + ' · ' + m.competidor).join('\n') + '\n';
  }
  return t;
}

const FORMATO_RESPUESTA = `Responde SOLO con un objeto JSON con esta forma exacta (sin texto alrededor), en este orden:
{
  "resumen": "una o dos frases: de qué trata la noticia y por qué importa (o no) a la Facultad",
  "mpc": {
    "aplica": true | false,
    "fce": "FCE (preferir uno de los existentes)",
    "kpi": "KPI con el que se mide",
    "competidor": "nombre de la institución",
    "nivel_competidor": "Igual desempeño" | "Superior desempeño" | "Inferior desempeño",
    "que_implemento": "qué hizo el competidor, según la noticia",
    "que_deberia_implementar": "qué debería hacer la Facultad para responder",
    "amenaza_proyectada": "qué anuncia el competidor a futuro, o 'no se cuenta con esta información'",
    "respuesta_planificada": "respuesta sugerida a esa amenaza, o 'no se cuenta con esta información'",
    "por_que_no_aplica": "solo si aplica es false"
  },
  "estrategica": {
    "tipo": "riesgo" | "oportunidad" | "informativa",
    "probabilidad": 1-4 (0 si es informativa),
    "impacto": 1-4 si es riesgo, 1-3 si es oportunidad (0 si es informativa),
    "por_que": "por qué ese tipo, esa probabilidad y ese impacto, y cómo se deriva del análisis MPC, en dos o tres frases",
    "descripcion": "descripción del riesgo u oportunidad (vacío si es informativa)",
    "actores": ["actor 1", "actor 2"],
    "accion_recomendada": "acción recomendada para la Facultad (vacío si es informativa)"
  },
  "hallazgos": [
    { "tipo": "amenaza" | "oportunidad" | "debilidad",
      "codigo": "código existente (A18, O22, D14) o vacío si es nueva",
      "texto": "si es nueva: redacción propuesta, en el estilo del catálogo; si existe: vacío",
      "por_que": "cómo la noticia la activa o la revela, en una o dos frases" }
  ],
  "clasificacion": {
    "<campo del eje>": { "dimension": "texto exacto del catálogo o vacío", "subdimension": "texto exacto del catálogo o vacío", "por_que": "una frase" }
    (una entrada por CADA eje del catálogo, usando como clave el campo entre comillas del eje)
  },
  "no_verificable": "lo que no pudiste determinar con la noticia y qué haría falta, o cadena vacía"
}
Como máximo 5 hallazgos, los más relevantes, primero los existentes.`;

/* ============================================================================
   VALIDACIÓN: lo que devuelve el modelo se contrasta con el catálogo
============================================================================ */
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function validarAnalisis(a, c) {
  const avisos = [];
  const out = { resumen: txt(a.resumen, 600), clasificacion: {}, estrategica: null, hallazgos: [], mpc: null,
                no_verificable: txt(a.no_verificable, 800) };

  // 1) Clasificación por eje
  const cl = a.clasificacion || {};
  c.ejes.forEach(e => {
    const p = cl[e.campo] || {};
    let dim = txt(p.dimension, 200), sub = txt(p.subdimension, 250);
    const r = { dimension: '', subdimension: '', valor: '', por_que: txt(p.por_que, 500), valido: true };
    if (dim || sub) {
      // Busca la pareja exacta; si no, la subdimensión sola (si es única en el eje).
      let hallada = null;
      for (const d of e.dimensiones) {
        if (norm(d.dimension) !== norm(dim)) continue;
        const s = d.subdimensiones.find(x => norm(x) === norm(sub));
        if (s) { hallada = { d: d.dimension, s: s }; break; }
      }
      if (!hallada && sub) {
        const candidatas = [];
        e.dimensiones.forEach(d => d.subdimensiones.forEach(s => { if (norm(s) === norm(sub)) candidatas.push({ d: d.dimension, s: s }); }));
        if (candidatas.length === 1) hallada = candidatas[0];
      }
      if (hallada) {
        r.dimension = hallada.d; r.subdimension = hallada.s; r.valor = hallada.d + SEP + hallada.s;
      } else {
        r.valido = false;
        r.propuesto = (dim || '?') + SEP + (sub || '?');
        avisos.push(e.eje + ': Urpito propuso "' + r.propuesto + '", que no está en el catálogo. Elija un valor del catálogo.');
      }
    }
    out.clasificacion[e.campo] = r;
  });

  // 2) Clasificación estratégica (escala del VISOR)
  const es = a.estrategica || {};
  let tipo = norm(es.tipo);
  if (tipo !== 'riesgo' && tipo !== 'oportunidad') tipo = 'informativa';
  let p = parseInt(es.probabilidad, 10) || 0, i = parseInt(es.impacto, 10) || 0;
  if (tipo === 'informativa') { p = 0; i = 0; }
  else {
    const maxI = tipo === 'riesgo' ? 4 : 3;
    if (p < 1 || p > 4) { avisos.push('La probabilidad propuesta estaba fuera de la escala; se ajustó.'); p = Math.min(4, Math.max(1, p || 1)); }
    if (i < 1 || i > maxI) { avisos.push('El impacto propuesto estaba fuera de la escala; se ajustó.'); i = Math.min(maxI, Math.max(1, i || 1)); }
  }
  const idx = p * i;
  out.estrategica = {
    tipo: tipo, probabilidad: p, impacto: i, indice: idx,
    probabilidad_txt: PROB[p] || '',
    impacto_txt: tipo === 'riesgo' ? (IMP_RIESGO[i] || '') : (tipo === 'oportunidad' ? (IMP_OPORT[i] || '') : ''),
    nivel: tipo === 'riesgo' ? nivelRiesgo(idx) : (tipo === 'oportunidad' ? nivelOportunidad(idx) : ''),
    por_que: txt(es.por_que, 900),
    descripcion: tipo === 'informativa' ? '' : txt(es.descripcion, 1500),
    actores: tipo === 'informativa' ? [] : (Array.isArray(es.actores) ? es.actores : String(es.actores || '').split(/[,;]/))
      .map(x => txt(x, 120)).filter(Boolean).slice(0, 8),
    accion_recomendada: tipo === 'informativa' ? '' : txt(es.accion_recomendada, 1500)
  };

  // 3) Hallazgos: los códigos se comprueban contra el FODA
  const porTipo = { amenaza: c.amenazas, oportunidad: c.oportunidades, debilidad: c.debilidades };
  (Array.isArray(a.hallazgos) ? a.hallazgos : []).slice(0, 5).forEach(h => {
    const t = norm(h.tipo);
    if (!porTipo[t]) return;
    const cod = txt(h.codigo, 12).toUpperCase().replace(/\s/g, '');
    const existente = cod ? porTipo[t].find(x => x.codigo === cod) : null;
    if (cod && !existente) avisos.push('Urpito citó ' + cod + ', que no existe en el FODA; se trata como propuesta nueva.');
    const texto = existente ? existente.texto : txt(h.texto, 500);
    if (!texto) return;
    out.hallazgos.push({
      tipo: t, codigo: existente ? cod : '', nueva: !existente,
      texto: texto, por_que: txt(h.por_que, 600)
    });
  });

  // 4) MPC
  const m = a.mpc || {};
  if (m.aplica === true || m.aplica === 'true') {
    let niv = NIVELES_MPC.find(x => norm(x) === norm(m.nivel_competidor)) || '';
    if (!niv) avisos.push('El nivel del competidor propuesto no es una opción de la MPC; elija uno.');
    out.mpc = {
      aplica: true,
      fce: txt(m.fce, 200), kpi: txt(m.kpi, 200), competidor: txt(m.competidor, 200),
      nivel_competidor: niv,
      que_implemento: txt(m.que_implemento, 1200),
      que_deberia_implementar: txt(m.que_deberia_implementar, 1200),
      amenaza_proyectada: txt(m.amenaza_proyectada, 800) || 'no se cuenta con esta información',
      respuesta_planificada: txt(m.respuesta_planificada, 800) || 'no se cuenta con esta información',
      fce_existente: c.mpc.some(x => norm(x.fce) === norm(m.fce))
    };
  } else {
    out.mpc = { aplica: false, por_que_no_aplica: txt(m.por_que_no_aplica, 500) };
  }
  return { analisis: out, avisos: avisos };
}

/* ============================================================================
   WORKER
============================================================================ */
export default {
  async fetch(peticion, env) {
    const url = new URL(peticion.url);
    const origen = peticion.headers.get('Origin');
    const ruta = url.pathname.replace(/\/+$/, '') || '/';
    const clave = env.GEMINI_API_KEY;
    const modelo = env.GEMINI_MODEL || MODELO_POR_DEFECTO;

    if (peticion.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { 'X-Worker-Version': VERSION, ...cabecerasCORS(origen) } });
    }

    /* --- Analizar una noticia -------------------------------------------- */
    if (ruta === '/analizar' && peticion.method === 'POST') {
      let c;
      try { c = await peticion.json(); }
      catch (e) { return error('El cuerpo no es JSON válido.', 400, 'JSON', origen); }
      if (!clave) return error('Falta configurar la clave: no existe el secreto GEMINI_API_KEY.', 500, 'SIN_CLAVE', origen);

      const n = c.noticia || {};
      const titulo = txt(n.titulo, 400);
      const cuerpo = txt(n.descripcion, MAX_TEXTO_NOTICIA);
      if (!titulo && !cuerpo) return error('No llegó la noticia.', 400, 'SIN_NOTICIA', origen);
      const ctx = normalizarContexto(c.contexto);
      if (!ctx.ejes.length) return error('No llegó el catálogo de dimensiones.', 400, 'SIN_CATALOGO', origen);

      const disp = (Array.isArray(n.disposiciones) ? n.disposiciones : []).slice(0, 20)
        .map(d => '- ' + txt(d.t, 200) + ': ' + txt(d.d, 1500)).join('\n');
      const textoNoticia =
        'NOTICIA DEL VISOR\n' +
        'Título: ' + titulo + '\n' +
        'Fuente: ' + txt(n.fuente, 300) + '\n' +
        'Fecha de publicación: ' + txt(n.fecha, 40) + '\n' +
        (n.url ? 'Enlace: ' + txt(n.url, 500) + '\n' : '') +
        ((n.etiquetas || []).length ? 'Etiquetas: ' + n.etiquetas.map(e => txt(e, 60)).join(', ') + '\n' : '') +
        '\nDescripción:\n' + cuerpo + '\n' +
        (disp ? '\nPuntos clave:\n' + disp + '\n' : '');

      const instruccion = textoContexto(ctx) + '\n\n' + textoNoticia + '\n\n' + FORMATO_RESPUESTA;
      const contenidos = [{ role: 'user', parts: [{ text: instruccion }] }];

      const { r, modelo: usado } = await llamarConRespaldo(modelo, clave, contenidos, TIMEOUT_MS);
      if (!r || r.estado !== 200) {
        const det = (r && r.datos && r.datos.error && r.datos.error.message) || ('código ' + (r ? r.estado : 0));
        return error('Urpito no pudo analizar la noticia en este momento: ' + det, 502, 'GEMINI', origen);
      }
      const bruto = jsonDelModelo(extraerTexto(r.datos));
      if (!bruto) return error('Urpito respondió algo que no se pudo interpretar. Pulse Reintentar.', 502, 'JSON_MODELO', origen);

      const { analisis, avisos } = validarAnalisis(bruto, ctx);
      return responder({ ok: true, version: VERSION, modelo: usado, analisis: analisis, avisos: avisos }, 200, origen);
    }

    /* --- Filtrar capturas de la bandeja de entrada ------------------------ */
    // Lo llama Apps Script cada hora con las publicaciones nuevas de las
    // fuentes vigiladas. Urpito solo dice si son relevantes y por qué.
    if (ruta === '/filtrar' && peticion.method === 'POST') {
      let c;
      try { c = await peticion.json(); }
      catch (e) { return error('El cuerpo no es JSON válido.', 400, 'JSON', origen); }
      if (!clave) return error('Falta configurar la clave: no existe el secreto GEMINI_API_KEY.', 500, 'SIN_CLAVE', origen);
      const items = (Array.isArray(c.items) ? c.items : []).slice(0, 15).map((x, k) => ({
        n: parseInt(x.n, 10) || k + 1, titulo: txt(x.titulo, 300), fuente: txt(x.fuente, 150),
        fecha: txt(x.fecha, 30), texto: txt(x.texto, 1500)
      })).filter(x => x.titulo || x.texto);
      if (!items.length) return error('No llegaron capturas.', 400, 'SIN_ITEMS', origen);
      const ctx = c.contexto || {};
      const lst = (l, max) => (Array.isArray(l) ? l : []).slice(0, max).map(x => '- ' + txt(x, 220)).join('\n');
      const prompt =
        'Eres Urpito y haces el primer filtro de la bandeja de entrada del VISOR de la Facultad de Ingeniería ' +
        'de la Universidad Ricardo Palma (cinco carreras: Civil, Industrial, Electrónica, Informática y Mecatrónica; ' +
        'sistema de gestión ISO 21001). Para cada publicación capturada automáticamente decide si vale la pena que ' +
        'el administrador la revise.\n\n' +
        'Califica cada publicación con esta RÚBRICA (de 0 a 3 puntos por criterio). La fuente la califica el sistema, no tú.\n' +
        '1) "alcance" — ¿a quién afecta?\n' +
        '   0 = a nadie de la Facultad (deportes, farándula, política sin vínculo con educación, actos administrativos internos de otra entidad);\n' +
        '   1 = tema educativo o del sector lejano a la Facultad (un instituto, colegio, empresa o universidad específica de otra región);\n' +
        '   2 = a la educación superior o a la ingeniería en general (tendencias, empleabilidad, competidores en ingeniería);\n' +
        '   3 = directamente a la Facultad, a la URP o a TODAS las universidades (normas o decisiones de SUNEDU, MINEDU, SINEACE o el Congreso; acreditación; licenciamiento; noticias de la URP).\n' +
        '2) "sgoe" — ¿con qué del SGOE se relaciona?\n' +
        '   0 = con nada; 1 = relación general con la calidad educativa; 2 = con un factor crítico de éxito, una amenaza u oportunidad concreta; ' +
        '3 = con varios elementos concretos o con un proceso clave (licenciamiento, acreditación, gestión curricular). En "sgoe_ref" pon SOLO los códigos o nombres (por ejemplo: "A17, O12, E03.01").\n' +
        '3) "urgencia" — ¿hay que actuar?\n' +
        '   0 = solo informativo; 1 = conviene seguirlo; 2 = habrá cambios próximos (proyecto de norma, anuncio oficial); ' +
        '3 = obligación nueva, plazo, consulta pública abierta o entrada en vigencia.\n' +
        'Normas y documentos de entidades del Estado (gob.pe): la mayoría son actos administrativos internos de esa entidad ' +
        '(autorizaciones de viaje, designaciones, encargos y renuncias de funcionarios, delegación de facultades, sanciones o ' +
        'recursos de apelación de personas o empresas, contrataciones, convocatorias CAS, dietas, modificaciones presupuestales, ' +
        'casos de un instituto, colegio, embarcación o empresa específica): su alcance es 0. Solo una norma de alcance general que ' +
        'cambie reglas para universidades, carreras de ingeniería, investigación, calidad educativa, acreditación, becas o el sector ' +
        'productivo en que trabajan los egresados tiene alcance 2 o 3.\n' +
        'Sé objetivo: califica cada criterio por separado según su definición.\n\n' +
        (lst(ctx.fces, 40) ? 'Factores críticos de éxito de la Facultad:\n' + lst(ctx.fces, 40) + '\n\n' : '') +
        (lst(ctx.amenazas, 40) ? 'Amenazas registradas:\n' + lst(ctx.amenazas, 40) + '\n\n' : '') +
        (lst(ctx.oportunidades, 40) ? 'Oportunidades registradas:\n' + lst(ctx.oportunidades, 40) + '\n\n' : '') +
        'PUBLICACIONES:\n' + items.map(x => '[' + x.n + '] ' + x.titulo + ' · Fuente: ' + x.fuente +
          (x.fecha ? ' · ' + x.fecha : '') + (x.texto ? '\n' + x.texto : '')).join('\n\n') +
        '\n\nResponde SOLO con JSON: {"resultados":[{"n":número,"alcance":0-3,"sgoe":0-3,"sgoe_ref":"códigos","urgencia":0-3,' +
        '"motivo":"una frase sencilla: por qué importa (o no) a la Facultad",' +
        '"titulo_sugerido":"título claro y neutral para el VISOR, máximo 20 palabras"}]} con una entrada por publicación.\n' +
        'Título sugerido: debe decir DE QUÉ TRATA, no solo repetir el número. En normas y documentos, describe lo que ' +
        'dispone la norma según su texto y pon el número al final entre paréntesis, por ejemplo: ' +
        '"MINEDU aprueba criterios de priorización de inversiones del sector Educación (RM N.° 715-2026-MINEDU)". ' +
        'Nunca inventes el contenido: si no tienes el texto de la norma, deja el título original y en el motivo indica que no se conoce su contenido.';
      const { r, modelo: usado } = await llamarConRespaldo(modelo, clave, [{ role: 'user', parts: [{ text: prompt }] }], TIMEOUT_MS);
      if (!r || r.estado !== 200) {
        const det = (r && r.datos && r.datos.error && r.datos.error.message) || ('código ' + (r ? r.estado : 0));
        return error('Urpito no pudo filtrar en este momento: ' + det, 502, 'GEMINI', origen);
      }
      const bruto = jsonDelModelo(extraerTexto(r.datos)) || {};
      // El nivel final (Alta, Media, Baja, No relevante) lo calcula Apps Script sumando
      // estos puntajes con el de la fuente; aquí solo se validan los números.
      const p03 = v => { const k = parseInt(v, 10); return isNaN(k) ? null : Math.max(0, Math.min(3, k)); };
      const resultados = items.map(x => {
        const e = (Array.isArray(bruto.resultados) ? bruto.resultados : []).find(y => parseInt(y.n, 10) === x.n) || {};
        const a = p03(e.alcance), g = p03(e.sgoe), u = p03(e.urgencia);
        const ok = a !== null && g !== null && u !== null;
        return { n: x.n, relevancia: ok ? 'Calificada' : 'Sin evaluar',
                 puntaje: ok ? { alcance: a, sgoe: g, sgoe_ref: txt(e.sgoe_ref, 120), urgencia: u } : null,
                 motivo: txt(e.motivo, 400), titulo_sugerido: txt(e.titulo_sugerido, 200) };
      });
      return responder({ ok: true, version: VERSION, modelo: usado, resultados: resultados }, 200, origen);
    }

    /* --- Redactar la noticia que se publicará desde la bandeja ----------- */
    // Apps Script envía la captura (con todo el texto que logró leer) y el
    // contexto del SGOE (FCE de la MPC, FODA, ejes y procesos). Urpito redacta
    // la descripción: qué dice, por qué importa a la Facultad y qué conviene hacer.
    if (ruta === '/redactar' && peticion.method === 'POST') {
      let c;
      try { c = await peticion.json(); }
      catch (e) { return error('El cuerpo no es JSON válido.', 400, 'JSON', origen); }
      if (!clave) return error('Falta configurar la clave: no existe el secreto GEMINI_API_KEY.', 500, 'SIN_CLAVE', origen);
      const it = c.captura || {};
      const titulo = txt(it.titulo, 300), texto = txt(it.texto, 9000);
      if (!titulo && !texto) return error('No llegó la captura.', 400, 'SIN_CAPTURA', origen);
      const ctx = c.contexto || {};
      const lst = (l, max, f) => (Array.isArray(l) ? l : []).slice(0, max).map(f).filter(Boolean).join('\n');
      const fces = lst(ctx.mpc, 40, m => m && m.fce ? '- ' + txt(m.fce, 160) + (m.kpi ? ' (indicador: ' + txt(m.kpi, 120) + ')' : '') + (m.competidor ? ' · competidor de referencia: ' + txt(m.competidor, 80) : '') : '');
      const foda = (l, max) => lst(l, max, x => x && x.codigo ? '- ' + x.codigo + ': ' + txt(x.texto, 220) : '');
      const procesos = lst(ctx.procesos, 60, x => x ? '- ' + txt(x, 140) : '');
      // Si es una norma y llegó su PDF, Urpito lo lee completo para extraer las disposiciones principales.
      const pdf = (typeof it.pdf === 'string' && it.pdf.length > 100 && it.pdf.length < 20000000) ? it.pdf : '';
      const esNorma = !!it.es_norma || !!pdf;
      const soloTitular = texto.length < 120 && !pdf;
      const prompt =
        'Eres Urpito, analista estratégico del Sistema de Gestión de Organizaciones Educativas (SGOE, ISO 21001) de la ' +
        'Facultad de Ingeniería de la Universidad Ricardo Palma (URP, Lima; carreras de Ingeniería Civil, Industrial, ' +
        'Electrónica, Informática y Mecatrónica). Vas a redactar la descripción de una noticia o norma que se publicará ' +
        'en el VISOR, el portal de vigilancia del entorno de la Facultad. La leerán directivos y docentes, muchos de ellos ' +
        'adultos mayores: escribe en español claro, frases cortas, sin jerga.\n\n' +
        'Cruza la publicación con la información del SGOE que te doy abajo. Cita los códigos exactos (por ejemplo ' +
        '"Amenaza A18", "Oportunidad O22", "Debilidad D5") y los factores críticos de éxito por su nombre. Usa SOLO ' +
        'relaciones reales y justificadas; si algo no se relaciona, no lo menciones. No inventes datos de la publicación: ' +
        'usa solo lo que está en su texto.' +
        (soloTitular ? ' IMPORTANTE: de esta publicación solo se conoce el titular; dilo claramente y no supongas su contenido.' : '') +
        (pdf ? ' Se adjunta el PDF oficial de la norma: léelo completo y úsalo como fuente principal.' : '') + '\n\n' +
        'PUBLICACIÓN\nTítulo: ' + titulo + '\nFuente: ' + txt(it.fuente, 200) + (it.fecha ? '\nFecha: ' + txt(it.fecha, 40) : '') +
        (it.enlace ? '\nEnlace: ' + txt(it.enlace, 400) : '') + '\nTexto:\n' + (texto || '(sin texto, solo el titular)') + '\n\n' +
        (fces ? 'FACTORES CRÍTICOS DE ÉXITO (Matriz de Perfil Competitivo):\n' + fces + '\n\n' : '') +
        (foda(ctx.amenazas, 80) ? 'AMENAZAS (FODA):\n' + foda(ctx.amenazas, 80) + '\n\n' : '') +
        (foda(ctx.oportunidades, 80) ? 'OPORTUNIDADES (FODA):\n' + foda(ctx.oportunidades, 80) + '\n\n' : '') +
        (foda(ctx.debilidades, 60) ? 'DEBILIDADES (FODA):\n' + foda(ctx.debilidades, 60) + '\n\n' : '') +
        (procesos ? 'PROCESOS DEL SGOE:\n' + procesos + '\n\n' : '') +
        'Responde SOLO con JSON:\n' +
        '{"titulo":"título claro que diga de qué trata, máximo 20 palabras' + (esNorma ? ' (el número de la norma al final entre paréntesis)' : '; sin números de identificación ni códigos') + '",' +
        '"resumen":["1 a 3 párrafos breves: qué dice o qué dispone la publicación"],' +
        '"importancia":"un párrafo: por qué importa a la Facultad de Ingeniería de la URP",' +
        '"relaciones":[{"tipo":"Factor crítico de éxito"|"Amenaza"|"Oportunidad"|"Debilidad"|"Proceso"|"Competidor","referencia":"SOLO el código (A17, O12, D19) o el código y nombre del proceso (E03.01 Licenciamiento) o el nombre del factor o del competidor; nunca el texto completo","explicacion":"una frase"}],' +
        '"acciones":["0 a 3 acciones concretas que convendría que la Facultad considere"],' +
        '"advertencia":"vacío, o una frase si la información es incompleta (por ejemplo, si solo se conoce el titular)"' +
        ',"disposiciones":[{"t":"' + (esNorma ? 'título breve de la disposición, con su artículo si lo tiene (por ejemplo: Artículo 1. Aprobación de los criterios)' :
          'título breve del punto (por ejemplo: Día 1 · jueves 26 de noviembre: modelos educativos)') + '","d":"' + (esNorma ? 'qué establece' : 'qué se trató, anunció o acordó') +
          ', en 1 a 3 frases claras","relaciones":[{"tipo":"…","referencia":"…","explicacion":"…"}]}]}' +
        (esNorma ? '\nEsta publicación es una NORMA. En "disposiciones" pon de 1 a 8 disposiciones principales (artículos, disposiciones complementarias ' +
          'o puntos clave), en el orden de la norma, tomadas SOLO del texto o del PDF. Si no tienes el texto de la norma, deja "disposiciones" vacío. ' +
          'En "resumen" explica qué dispone la norma y a quién se aplica.'
        : '\nSi la publicación tiene contenido con partes (jornadas o días de un evento, bloques temáticos, medidas, acuerdos, compromisos o próximos pasos), ' +
          'pon en "disposiciones" de 2 a 8 puntos principales en el orden en que aparecen, tomados SOLO del texto. Si no tiene partes claras, deja "disposiciones" vacío.') +
        '\nEn CADA disposición, "relaciones" debe vincular ese punto con los factores críticos de éxito, el FODA (códigos exactos), los procesos del SGOE ' +
        '(código y nombre exactos de la lista) o los competidores de la Matriz de Perfil Competitivo. Usa de 1 a 4 relaciones reales y justificadas por punto; ' +
        'no repitas en todas la misma relación si no corresponde.';
      const partes = [{ text: prompt }];
      if (pdf) partes.unshift({ inline_data: { mime_type: 'application/pdf', data: pdf } });
      const { r, modelo: usado } = await llamarConRespaldo(modelo, clave, [{ role: 'user', parts: partes }], Math.max(TIMEOUT_MS, pdf ? 60000 : 0));
      if (!r || r.estado !== 200) {
        const det = (r && r.datos && r.datos.error && r.datos.error.message) || ('código ' + (r ? r.estado : 0));
        return error('Urpito no pudo redactar en este momento: ' + det, 502, 'GEMINI', origen);
      }
      const b = jsonDelModelo(extraerTexto(r.datos));
      if (!b) return error('Urpito respondió algo que no se pudo interpretar. Intente de nuevo.', 502, 'JSON_MODELO', origen);
      const arr = (v, n, m) => (Array.isArray(v) ? v : (v ? [v] : [])).map(x => txt(x, m)).filter(Boolean).slice(0, n);
      // Solo se aceptan códigos FODA que existen de verdad
      const existe = {};
      ['amenazas', 'oportunidades', 'debilidades'].forEach(k => (Array.isArray(ctx[k]) ? ctx[k] : []).forEach(x => { if (x && x.codigo) existe[String(x.codigo).toUpperCase()] = 1; }));
      // Referencias cortas: solo el código FODA (no su texto completo); se descartan códigos que no existen.
      const limpiarRel = (lista, max) => (Array.isArray(lista) ? lista : []).slice(0, max).map(x => {
        const r = { tipo: txt(x && x.tipo, 40), referencia: txt(x && x.referencia, 200), explicacion: txt(x && x.explicacion, 400) };
        if (/^(amenaza|oportunidad|debilidad)/i.test(r.tipo)) {
          const cods = (r.referencia.match(/\b[AOD]\s*-?\s*\d+\b/gi) || []).map(c => c.replace(/[\s-]/g, '').toUpperCase()).filter(c => existe[c]);
          r.referencia = cods.length ? cods.join(', ') : '';
        } else if (r.referencia.length > 90) r.referencia = r.referencia.split(/[:.]/)[0].slice(0, 90);
        return r;
      }).filter(x => x.referencia && x.explicacion);
      const relaciones = limpiarRel(b.relaciones, 8);
      return responder({ ok: true, version: VERSION, modelo: usado, redaccion: {
        titulo: txt(b.titulo, 250), resumen: arr(b.resumen, 3, 1200), importancia: txt(b.importancia, 1500),
        relaciones: relaciones, acciones: arr(b.acciones, 3, 400), advertencia: txt(b.advertencia, 300),
        disposiciones: (Array.isArray(b.disposiciones) ? b.disposiciones : []).slice(0, 8)
          .map(x => ({ t: txt(x && x.t, 200), d: txt(x && x.d, 900), relaciones: limpiarRel(x && x.relaciones, 4) })).filter(x => x.t && x.d)
      }, leyo_pdf: !!pdf }, 200, origen);
    }

    /* --- Diagnóstico ----------------------------------------------------- */
    if (peticion.method === 'GET' && (ruta === '/' || ruta === '/diagnostico')) {
      const enfriados = {};
      for (const [m, hasta] of ENFRIADOS) {
        if (hasta > Date.now()) enfriados[m] = 'en pausa ' + Math.ceil((hasta - Date.now()) / 60000) + ' min';
      }
      return responder({
        ok: true,
        aplicativo: 'Urpito · analista estratégico del VISOR',
        version: VERSION,
        clave_configurada: Boolean(clave),
        modelo_configurado: modelo,
        modelos_de_respaldo: MODELOS_DE_RESPALDO,
        orden_actual: ordenModelos(modelo),
        modelos_en_pausa: enfriados,
        tiempo_limite_por_intento_s: TIMEOUT_MS / 1000,
        rutas: { 'POST /analizar': 'analiza una noticia', 'POST /filtrar': 'relevancia de capturas de la bandeja', 'POST /redactar': 'redacta la noticia que se publica desde la bandeja', 'GET /prueba': 'comprueba que Gemini responde' },
        hora_del_servidor: new Date().toISOString(),
        nota: 'Si esta pantalla no cambia después de un Deploy, el despliegue no se aplicó.'
      }, 200, origen);
    }

    /* --- Prueba rápida de Gemini ----------------------------------------- */
    if (peticion.method === 'GET' && ruta === '/prueba') {
      if (!clave) return error('Falta configurar la clave: no existe el secreto GEMINI_API_KEY.', 500, 'SIN_CLAVE', origen);
      const { r, modelo: usado } = await llamarConRespaldo(modelo, clave,
        [{ role: 'user', parts: [{ text: 'Responde solo con este JSON: {"respuesta":"listo"}' }] }], 20000);
      const j = r && r.estado === 200 ? jsonDelModelo(extraerTexto(r.datos)) : null;
      return responder({
        ok: Boolean(j), version: VERSION, modelo: usado, estado_http: r ? r.estado : 0,
        respuesta: j ? j.respuesta : null,
        error_de_gemini: r && r.datos && r.datos.error ? r.datos.error.message : null
      }, 200, origen);
    }

    return error('Ruta no encontrada. Use POST /analizar, POST /filtrar o GET /diagnostico.', 404, 'RUTA', origen);
  }
};
