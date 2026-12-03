/**
 * ============================================================================
 *  PROXY QUINTADB  —  Google Apps Script
 *  Aplicativo: ALERTA NORMATIVA — Facultad de Ingeniería URP
 * ============================================================================
 *
 *  ARQUITECTURA
 *    Navegador (index.html)  →  este Apps Script (proxy)  →  QuintaDB
 *
 *  QUÉ HACE
 *    - Reenvía a QuintaDB las operaciones del frontend (listar, crear,
 *      actualizar, eliminar) traduciendo nombres de campo -> field_id.
 *    - La API key NUNCA llega al navegador: vive en Propiedades del Script.
 *    - Resuelve el CORS (el navegador no puede llamar a quintadb.com directo).
 *    - Conserva las 3 funciones del backend original que NO dependían de Sheets:
 *        (1) Correo de alerta cuando una norma pasa a riesgo inminente/crítico.
 *        (2) Subida de archivos adjuntos a Google Drive.
 *        (3) Página compartible ?noticia=ID  (ahora leyendo de QuintaDB).
 *
 *  CONFIGURACIÓN (una sola vez)
 *    1. script.google.com -> Nuevo proyecto -> pega este archivo como Codigo.gs
 *    2. Engranaje (Configuración) -> Propiedades del script -> Agregar:
 *         REST_API_KEY = (tu clave de QuintaDB — ROTA la que pegaste en el chat)
 *    3. Crea un archivo HTML llamado "index" y pega ahí el index.html adaptado.
 *    4. Implementar -> Nueva implementación -> Aplicación web:
 *         Ejecutar como: Yo    |    Quién tiene acceso: Cualquier usuario
 *    5. Copia la URL /exec  (esa es la PROXY_URL del frontend).
 * ============================================================================
 */

// ====== CONFIGURACIÓN ========================================================
var QUINTA_BASE = 'https://quintadb.com';
var APP_ID      = 'bxW5nYl8nlkOokW4JcMfb2';
var ENTITY_ID   = 'dcTSkFW5jdLPVdQSo-WQT8';   // tabla "Alertas" (URP)
var ENTITY_COM  = 'dcOabkW4LcTykaW77dJ8kb';   // tabla "Comentarios" (URP)
var ENTITY_USR  = 'aBpCk9ssbnW79XWRfmWOmO';   // tabla "Usuarios" (destinatarios de notificaciones)
var ENTITY_TPL  = 'bmcZNdHmjihykyW47dHCkC';   // tabla "Plantillas" (correos editables)

// ====== ANALÍTICA / CLASIFICACIÓN (etapa 1) ==================================
var ENTITY_CAT   = 'ddUCofBSneW5DdWRvgWQ9O';  // tabla "Catálogo dimensiones VISOR"
var ENTITY_PROC0 = 'czzdJdKmjnWPSYbSk7v8ot';  // tabla "Procesos nivel 0" (Mapa de Procesos)
var ENTITY_PROC1 = 'bjW7pcICjogOowWR_cISkf';  // tabla "Procesos nivel 1"
var ENTITY_MPC   = 'c1DSkiW4zcMQCRgmoidCki';  // tabla "MPC" (Matriz de Perfil Competitivo)

// Campos del catálogo
var FCAT = {
  eje:       'cgWODZWP5jj4kzW6ddVNqH',
  codEje:    'b_w8kQW4bcW4r7x3qns8kL',
  dimension: 'ddLIyCWPfcJRJcNSozb8o3',
  subdim:    'dcKConxCjpW5zeWQi_B8ks',
  codigo:    'ddMColDmnom4khuSoFp2aw',
  orden:     'bHWR5rW4jdTzdcM8ogWP5D',
  estado:    'aCc8k9WObcUio4gbCXWOTE',
  nota:      'cad8oDkx5cK7P8W5qBaSoZ'
};
// Campos del Mapa de Procesos y de la MPC que se usan como dimensiones
var FPROC0 = { codigo: 'bUW6ZcI8njgk5-gmkNpCog', nombre: 'aKxhRdI8nlWPBdSSkph2Dm' };
var FPROC1 = { nivel0: 'c3WOhdNSjfeytdUSoqz8kF', codigo: 'dcOr1kWQbdMlldUCoyBmou', nombre: 'bExSoiW6LgkypdKZpdKSk7' };
var FMPC   = { fce: 'cYW6iXW4rcU4kce8kAwCoz', kpi: 'ddUX_dNxziWRGhW6NdGImn' };

// Ejes de clasificación: campo de la noticia en el que se guarda cada uno.
// Los ejes PES, TIP, EMI, ALC e ISO vienen del catálogo; PRO y FCE se leen
// del Mapa de Procesos y de la MPC para estar siempre sincronizados.
var EJES_CLASIF = [
  { codigo:'PES', campo:'pestel',  eje:'Entorno (PESTEL)',          fuente:'catalogo' },
  { codigo:'TIP', campo:'tipo',    eje:'Tipo de información',       fuente:'catalogo' },
  { codigo:'EMI', campo:'emisor',  eje:'Emisor',                    fuente:'catalogo' },
  { codigo:'PRO', campo:'proceso', eje:'Proceso afectado',          fuente:'Mapa de Procesos' },
  { codigo:'FCE', campo:'fce',     eje:'Factor crítico de éxito',   fuente:'MPC' },
  { codigo:'ISO', campo:'iso',     eje:'ISO 21001',                 fuente:'catalogo' },
  { codigo:'ALC', campo:'alcance', eje:'Alcance',                   fuente:'catalogo' }
];
var SEP_CLASIF = ' › ';   // separa Dimensión › Subdimensión en el valor guardado

// ====== URPITO (etapa 2): FODA y MPC como contexto y destino de propuestas ===
var URPITO_URL = 'https://urpito-visor.patrick-villanueva.workers.dev';
// Tablas del FODA. Los registros EXISTENTES no se modifican desde VISOR: tienen
// campos de relación y escribir por REST los borraría. Solo se crean nuevos.
var FODA = {
  amenaza:     { entity:'ddLmklpYHlqOGGWRauyf8c', prefijo:'A', codigo:'cmtZbIW49jEOoKoCkwesmH', texto:'csxcxdTCjldl3dTr4Fqmk0', evidencia:'dcSda5exvnWRyiuWBdVmk8' },
  oportunidad: { entity:'cCn3pdNt9odOogW4euW5Xw', prefijo:'O', codigo:'aDgqxdLenpDiKraJy_nSkc', texto:'cIW7FdOLbcQBLOW7pcTsOB', evidencia:'ddNCkVW7XeDPtcQezvWRjt' },
  debilidad:   { entity:'a5W6vwW4ndVOkkWQtdM8kg', prefijo:'D', codigo:'clWPLGWRrfW4pdP8kMbmoT', texto:'cBW5VdPMncGQTNumoVWRCw', evidencia:'cCW5L8WQfkW73cISoVoCkx' }
};
// ====== VIGILANCIA AUTOMÁTICA (fuentes RSS → bandeja de entrada) ============
var ENTITY_FUENTES = 'dcQtddLvrcN4omWRG1WP5c';  // tabla "Fuentes vigiladas VISOR"
var ENTITY_BANDEJA = 'cvzCoozHndGAWZW47dTdml';
var FBAN_PUNTAJE = 'cVW4fIWPLcUPpcOCkIWRqh';   // «Calificación de Urpito» (JSON con el puntaje por criterio)  // tabla "Bandeja de entrada VISOR"
var FFUE = { nombre:'cbWPtcQ0Lpkz3dHSkBcvH6', feed:'acehJdPYfikBDJCmk8W6mi', tipo:'c2W6dcQZDdLOk-WRpcI8oO',
             activa:'b3umo_WQjcKiohhNldJmo3', ultima:'dcQCoxmY5cTykXW4jzgCkR', resultado:'ckWRO4pSjcpOhcQXinW7jt' };
var FBAN = { titulo:'dcP8k2WPHcV4BdI1dcLmk2', enlace:'dcGwvEW6jcPOoTFLaiDmkh', fuente:'amkSkRW61gdOksWR43zq5b',
             fecha:'dcJ8klnCnaczFcHJVcGSkr', texto:'c5W6yJWR9lW492mCo4W6W8', estado:'baW4rtWRndI4oqWRFcJSom',
             relevancia:'cWW5VdQSndW5NcR1WBgWXp', motivo:'absmoitHvdh4oHw0undSoh', sugerido:'cQd2RdVsHdUykMlCo6Deat',
             capturada:'ddVLnXW4PcV4kei8ofw8km', revisado:'bYD8o1W65aW7PmW54xCmkn', noticia:'ciW67dNmniWQZcN8oGhmoa' };
var CAPTURA_MAX_POR_FUENTE = 10;   // publicaciones más recientes que se miran por fuente
var CAPTURA_DIAS_MAX = 14;         // no se capturan publicaciones más antiguas que esto
var CAPTURA_LOTE_URPITO = 10;      // capturas que Urpito evalúa por llamada

// Campos de la MPC que se llenan al crear un registro propuesto por Urpito.
var FMPC_ALTA = {
  evaluador:  'bjpM7cPSjiWRO5WPVdJ8kk',
  cargo:      'cBuHK6WRDdRQGZWOFdSSk_',
  fce:        'cYW6iXW4rcU4kce8kAwCoz',
  kpi:        'ddUX_dNxziWRGhW6NdGImn',
  competidor: 'aDW5rgW7LdRyypWPqiyCoB',
  nivel:      'cqW4DEiNfcVzepvW3cSSkc',
  implemento: 'dcISkYuCnmWPxcGN_cVsTo',
  deberia:    'dcKYaCfbLkWO9AWOfeW4Xs',
  proyecta:   'dcN3FdUSjaWRxcMt7cVCks',
  respuesta:  'cGdtqBWPnpW53cKxycWQjg'
};

// Carpeta de Drive donde se guardan los adjuntos (la misma del original).
var DRIVE_FOLDER_ID = '1rYHfTiHCKmY-zHRQK6sWSop1RvX75J4d';

// Hoja de Usuarios para los destinatarios del correo de alerta.
// (Se mantiene en Google Sheets; el proxy ya corre con permisos de Gmail.)
var USUARIOS_SHEET_ID = '1LuW8BZi7ceX7naH7rWmz47fthwJde2xgera_W1Au1p8';

function getApiKey() {
  return PropertiesService.getScriptProperties().getProperty('REST_API_KEY');
}

// ====== MAPEO nombre <-> field_id (tabla Alertas URP) ========================
// El front trabaja con nombres legibles; QuintaDB exige los field_id internos.
var F = {
  id:                 'bBW6VdRNnjw4ZdO8k5W40S',
  titulo:             'cMgbRcNdfdVRfyWO_dGCoQ',
  rm:                 'cUW6ZdTHTdP6rflmo5W41Z',
  estado:             'cnW4juBmjgW7fCjSkDFbf-',
  riesgo:             'bhW5X6q8jaWPW4mSoZW4rP',
  fecha:              'awW74TASnoeOkKWRzYB8kt',   // tipo Fecha en QuintaDB
  url:                'cCW4BcGSjlxioXArziWRCy',   // tipo URL en QuintaDB
  desc:               'c3W6W9W4PdMikDeSkFlmoP',
  heroTitle:          'ddPSoGoJPdNQddJCo1C8os',
  heroSub:            'cTv8oLW41cPje9CXzYh38u',
  arch:               'aPBsrHsGjmWPJdImoDWRmg',
  disposiciones_json: 'ddJ2tcLfTcIlFdPZhcIhSI',
  riesgoDetalle_json: 'dcJ2hcM0jayOVdJCkxWRjr',
  etiquetas_json:     'ddOWhdUmjopRWSWOVcUePY',
  destacado:          'dcTuXqW7PcO4oTahSEiSkv',
  relacionadas_json:  'cHWQGmW6LaW4VcISojW5qT',
  archivos_json:      'cSrCoNxSjbW5uKfmouy8o5',
  padre_id:           'cpzsldV3bmb6ZdG1tcIerD',
  hora:               'aLW4yjW7TcJOkqh2tdP1SV',
  region:             'dcV8klFx1dU4omW6DlbCk_',
  video:              'dcGCkghgTpiyFdSCkWWPjJ',
  likes:              'cmatn1CSjgaOoZmqzplCkJ',
  embed:              'aDCSkof8jhuOoEoh7cMmk5',
  tipo_ro:            'a8bSk-W79cS5XgW4zrmSoQ',
  probabilidad:       'dcPmoxw8jjvOk2qCk3W7jJ',
  impacto:            'besmocW7bdt7u-eSoJq8ou',
  indice_ro:          'ddSxjcW7XcH4kNW7e5d8kk',
  nivel_ro:           'c-W5hdGtjdW4FdI2xdNSoo',
  email:              'dcOsiKocrdM4kswSkbW689',
  likers:             'ddH8oTWOTlxyona8kUaSof',  // <-- campo Texto "likers" en la tabla Alertas
  // Clasificación por dimensiones (no se escriben al guardar/editar la noticia,
  // solo con guardarClasificacion, para que editar no borre la clasificación)
  clas_pestel:        'aes8kpW55eWPark0u2F141',
  clas_tipo:          'a3W6akW6DcKOkIfCo3rCkJ',
  clas_emisor:        'aLWPNcRWDjC7uTWR_dKa9A',
  clas_proceso:       'ddRSkkW7zcG6pdQ8ophCoX',
  clas_fce:           'a7lsBdMuLcQOoVx8kFsSow',
  clas_iso:           'c7jCosySndWRxcIcuhjhX4',
  clas_alcance:       'ddJ8o5wmnmW4NdTSkonrGr',
  clas_estado:        'cYwWmeeSnfWPRcSCoZzCoa',
  clas_justif:        'ddVCkKq8ncW4eZjxRcTmo2',
  clas_por:           'cpDCovFSniiykNF3mvdLSj',
  clas_fecha:         'cYFvfEWRHcKioiWRC1jCkV',
  clas_foda:          'c1WODqA8nbEOoSs8oyamoQ'   // códigos del FODA vinculados (A18 | O22)
};
// Mapa inverso field_id -> nombre, para leer las respuestas de QuintaDB.
var F_INV = (function(){ var o={}; for (var k in F) o[F[k]] = k; return o; })();

// ====== MAPEO de campos de la tabla Comentarios =============================
var FC = {
  id:       'ddUv_dJCnbiOb6WPz2zxPU',
  norma_id: 'cNfCkrumnfWPpdLmoaCh5x',
  padre_id: 'clEmoetM1mW4lcUqKzWRfs',
  autor:    'dcSge5b8jdD4kLWOtcKXGK',
  texto:    'a-W7lcPvXdKApdNmkQDSkg',
  fecha:    'buWOOhW6PdOykpW4BdPqqK',   // tipo "Fecha y hora", devuelve d/m/Y H:M
  aprobado: 'b9mmkjW71pW5dcHCoLwSk5',
  likes:    'cQgmk9W5XcWQLPW7FdSX1_',
  email:    'dcQq8OB8jgW5DXAComkCkD',
  likers:   'cbamoXWPriWQO_s1pdICoT'   // <-- campo Texto "likers" en la tabla Comentarios
};

// Mapeo de la tabla Usuarios (destinatarios de notificaciones)
var FU = {
  email:  'cdWORcN8nnm4kKnY7dSmkt',
  nombre: 'cyW6FcHtXcWQVdQthdLW4p',
  activo: 'c5qColAHXcQOoLW57cOmky'
};

// Mapeo de la tabla Plantillas (correos editables)
var FT = {
  clave:  'cabmobW7noA4kaWR7dLtvL',
  asunto: 'c0W6eXWOXdMikmWOxcLSkB',
  cuerpo: 'dcNuuOzJ9cWQFcVh95n8oD'
};

// ====== CONVERSIÓN DE FECHA ==================================================
// NOTA: esta instancia de QuintaDB almacena y devuelve la fecha en formato
// d/m/Y (ej. "25/6/2026"), el MISMO que usa el front. Por eso la conversión
// es prácticamente passthrough; se normaliza por robustez ante otros formatos.
function fechaToQuinta(s) {                 // front (d/m/Y) -> QuintaDB (d/m/Y)
  if (!s) return '';
  s = String(s).trim();
  var m;
  // Si llega como Y-m-d lo pasamos a d/m/Y; si ya es d/m/Y lo dejamos igual.
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)))
    return parseInt(m[3],10)+'/'+parseInt(m[2],10)+'/'+m[1];
  return s;
}
function fechaFromQuinta(s) {               // QuintaDB -> front (d/m/Y)
  if (!s) return '';
  s = String(s).trim();
  var m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)))        // Y-m-d -> d/m/Y
    return parseInt(m[3],10)+'/'+parseInt(m[2],10)+'/'+m[1];
  if ((m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/))) // d/m/Y o d.m.Y
    return parseInt(m[1],10)+'/'+parseInt(m[2],10)+'/'+m[3];
  return s;
}

// ====== ROUTER PRINCIPAL =====================================================
function doGet(e) {
  var params = e.parameter;
  var cb = params.callback || '_cb';

  // Página compartible de una noticia (no usa JSONP, devuelve HTML).
  if (params.noticia) return renderNoticia(params.noticia);

  if (params.eliminar) {
    return jsonp(cb, withLock(function(){ return eliminarNorma(String(params.eliminar)); }));
  }
  if (params.actualizar) {
    return jsonp(cb, withLock(function(){
      var norma = JSON.parse(decodeURIComponent(params.actualizar));
      var riesgoAnterior = params.riesgoAnterior || '';
      var r = actualizarNorma(norma);
      // Nota: al EDITAR no reenviamos notificaciones masivas para no saturar.
      // El aviso a usuarios (Tipo 1) se envía solo al CREAR (ver params.payload).
      return r;
    }));
  }
  if (params.payload) {
    return jsonp(cb, withLock(function(){
      var norma = JSON.parse(decodeURIComponent(params.payload));
      return guardarNormaConAvisos(norma);
    }));
  }
  // ---- REENVIAR NOTIFICACIÓN de una noticia ya publicada (solo admin) ----
  if (params.reenviar_aviso) {
    var adminNombre = params.nombre ? decodeURIComponent(String(params.nombre)) : '';
    var adminEmail  = params.email  ? decodeURIComponent(String(params.email))  : '';
    return jsonp(cb, withLock(function(){ return reenviarAvisoNorma(String(params.reenviar_aviso), adminNombre, adminEmail); }));
  }
  // ---- COMENTARIOS ----
  if (params.com_listar) {                  // listar comentarios de una norma
    return jsonp(cb, obtenerComentarios(String(params.com_listar)));
  }
  if (params.com_conteos) {                 // conteo de comentarios por cada norma
    return jsonp(cb, contarComentariosPorNorma());
  }
  if (params.like_norma) {
    var emN = params.email ? decodeURIComponent(String(params.email)) : '';
    var nmN = params.nombre ? decodeURIComponent(String(params.nombre)) : '';
    return jsonp(cb, withLock(function(){ return toggleLikeNorma(String(params.like_norma), emN, nmN); }));
  }
  if (params.like_comentario) {
    var emC = params.email ? decodeURIComponent(String(params.email)) : '';
    var nmC = params.nombre ? decodeURIComponent(String(params.nombre)) : '';
    return jsonp(cb, withLock(function(){ return toggleLikeComentario(String(params.like_comentario), emC, nmC); }));
  }
  if (params.com_guardar) {
    return jsonp(cb, withLock(function(){
      var com = JSON.parse(decodeURIComponent(params.com_guardar));
      var res = guardarComentario(com);
      if (res && res.ok) {
        var textoCorto = (com.texto || '').substring(0, 200);
        // TIPO 2: avisar a admin del nuevo comentario
        notificarAdmin('Nuevo comentario', '"' + textoCorto + '"', com.autor || com.email, com.norma_id);
        // TIPO 3: confirmar al autor (si dejó su correo)
        if (com.email) {
          notificarUsuarioConfirmacion(com.email, 'Comentario', '"' + textoCorto + '"');
        }
      }
      return res;
    }));
  }
  if (params.com_eliminar) {
    return jsonp(cb, withLock(function(){ return eliminarComentario(String(params.com_eliminar)); }));
  }
  if (params.com_editar) {
    return jsonp(cb, withLock(function(){
      var d = JSON.parse(decodeURIComponent(params.com_editar));
      return editarComentario(d.id, d.texto);
    }));
  }

  if (params.usr_listar) {
    return jsonp(cb, listarUsuarios());
  }
  if (params.usr_guardar) {
    return jsonp(cb, withLock(function(){
      var u = JSON.parse(decodeURIComponent(params.usr_guardar));
      return guardarUsuario(u);
    }));
  }
  if (params.usr_eliminar) {
    return jsonp(cb, withLock(function(){ return eliminarUsuario(String(params.usr_eliminar)); }));
  }
  if (params.tpl_listar) {
    return jsonp(cb, listarPlantillas());
  }
  // ---- CLASIFICACIÓN POR DIMENSIONES ----
  if (params.catalogo_dims) {               // catálogo completo de ejes/dimensiones/subdimensiones
    return jsonp(cb, obtenerCatalogoDimensiones(params.fresco === '1'));
  }
  // ---- VIGILANCIA AUTOMÁTICA ----
  if (params.bandeja_listar) {
    return jsonp(cb, listarBandeja());
  }
  if (params.fuentes_listar) {
    return jsonp(cb, listarFuentes());
  }
  if (params.capturar_ahora) {
    return jsonp(cb, capturarFuentes());
  }
  if (params.bandeja_reevaluar) {           // botón «Calificar ahora» (y «Recalificar con la rúbrica»)
    return jsonp(cb, reevaluarPendientes(30, params.bandeja_reevaluar === 'rubrica'));
  }
  if (params.captura_activar) {             // botón «Activar la revisión automática» de la bandeja
    return jsonp(cb, cambiarCapturaAutomatica(params.captura_activar !== '0'));
  }
  if (params.contexto_urpito) {             // contexto que Urpito necesita para analizar
    return jsonp(cb, obtenerContextoUrpito(params.fresco === '1'));
  }
  if (params.clasif_guardar) {              // guardar la clasificación aprobada de una noticia
    return jsonp(cb, withLock(function(){
      var d = JSON.parse(decodeURIComponent(params.clasif_guardar));
      return guardarClasificacion(d);
    }));
  }
  if (params.tpl_guardar) {
    return jsonp(cb, withLock(function(){
      var p = JSON.parse(decodeURIComponent(params.tpl_guardar));
      return guardarPlantilla(p);
    }));
  }

  if (params.callback) {                    // listar todas las normas
    return jsonp(cb, obtenerNormas());
  }

  // Sin parámetros: sirve el portal (index.html).
  var tpl = HtmlService.createTemplateFromFile('index');
  tpl.PROXY_URL = ScriptApp.getService().getUrl();
  tpl.ABRIR_NOTICIA = params.abrir || '';
  return tpl.evaluate()
    .setTitle('Alerta Normativa — Facultad de Ingeniería URP')
    .addMetaTag('viewport','width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .setSandboxMode(HtmlService.SandboxMode.IFRAME);
}

// doPost: para subir archivos adjuntos (multipart no cabe en GET).
// Guarda una norma y dispara los avisos por correo. Reutilizable (GET y POST).
function guardarNormaConAvisos(norma) {
  var res = guardarNorma(norma);
  if (res && res.ok) {
    notificarUsuariosRO(norma);
    if (norma.email) notificarUsuarioConfirmacion(norma.email, 'Publicación', norma.titulo || '');
    notificarAdmin('Nueva publicación', (norma.titulo || 'Sin título'), norma.autorNombre || norma.email, norma.id);
  }
  return res;
}

// Reenvía las notificaciones por correo de una noticia YA publicada (por su id).
// Útil para noticias creadas fuera del flujo normal (p. ej. cargadas directo en
// la base de datos). Respeta la misma lógica: a la lista de usuarios solo si es
// riesgo/oportunidad de nivel medio o alto; al admin siempre.
function reenviarAvisoNorma(normaId, adminNombre, adminEmail) {
  var n = null;
  var normas = obtenerNormas();
  for (var i=0;i<normas.length;i++) if (String(normas[i].id) === String(normaId)) { n = normas[i]; break; }
  if (!n) return {ok:false, error:'noticia no encontrada'};

  // Ahora SIEMPRE se avisa a toda la lista de usuarios activos.
  var nUsuarios = 0;
  try { nUsuarios = listarUsuarios().filter(function(u){ return u.activo && u.email; }).length; } catch(e){}

  // Quién reenvía: el administrador que pulsó el botón (si viene), si no el
  // autor de la noticia, y por último su correo.
  var quien = (adminNombre || '').trim() || (adminEmail || '').trim() || n.autorNombre || n.email || '';

  // Enviar
  notificarUsuariosRO(n);                                         // avisa a todos los usuarios activos
  notificarAdmin('Reenvío de aviso', (n.titulo || 'Sin título'), quien, n.id);

  return {
    ok: true,
    titulo: n.titulo || '',
    avisoUsuarios: true,
    usuariosNotificados: nUsuarios,
    avisoAdmin: true
  };
}

function doPost(e) {
  var cb = (e.parameter && e.parameter.callback) || '_cb';
  try {
    var data = JSON.parse(e.postData.contents);
    if (data.accion === 'subirArchivo') {
      return jsonp(cb, subirArchivoDrive(data.nombre, data.mime, data.base64));
    }
    // Guardar noticia nueva por POST (permite contenido enriquecido largo)
    if (data.accion === 'guardarNorma') {
      return jsonp(cb, withLock(function(){ return guardarNormaConAvisos(data.norma); }));
    }
    // Actualizar noticia por POST
    if (data.accion === 'actualizarNorma') {
      return jsonp(cb, withLock(function(){ return actualizarNorma(data.norma); }));
    }
    // Guardar clasificación por POST (la justificación puede ser larga)
    if (data.accion === 'guardarClasificacion') {
      return jsonp(cb, withLock(function(){ return guardarClasificacion(data.clasificacion); }));
    }
    // Aprobar (total o parcialmente) el análisis de Urpito sobre una noticia
    if (data.accion === 'bandejaPublicar') {
      return jsonp(cb, withLock(function(){ return publicarDesdeBandeja(data.captura); }));
    }
    if (data.accion === 'bandejaRedactar') {   // Urpito redacta la noticia antes de publicarla (sin bloqueo: tarda)
      return jsonp(cb, redactarDesdeBandeja(data.captura));
    }
    if (data.accion === 'redactarNoticia') {
      return jsonp(cb, redactarNoticia(data.noticia));
    }
    if (data.accion === 'bandejaDescartar') {
      return jsonp(cb, withLock(function(){ return descartarDeBandeja(data.captura); }));
    }
    if (data.accion === 'fuenteGuardar') {
      return jsonp(cb, withLock(function(){ return guardarFuente(data.fuente); }));
    }
    if (data.accion === 'aprobarAnalisisUrpito') {
      return jsonp(cb, withLock(function(){ return aprobarAnalisisUrpito(data.aprobacion); }));
    }
    return jsonp(cb, {ok:false, error:'acción no reconocida'});
  } catch (ex) {
    return jsonp(cb, {ok:false, error:String(ex)});
  }
}

function jsonp(cb, obj) {
  return ContentService
    .createTextOutput(cb + '(' + JSON.stringify(obj) + ')')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}
function withLock(fn) {
  var lock = LockService.getScriptLock();
  lock.tryLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// ====== LLAMADAS A QUINTADB ==================================================
function quintaFetch(url, method, payloadObj) {
  var opts = {
    method: method || 'get',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify(payloadObj || {})
  };
  // QuintaDB acepta la api_key dentro del cuerpo JSON.
  if (!payloadObj) opts.payload = JSON.stringify({rest_api_key: getApiKey()});
  else { payloadObj.rest_api_key = getApiKey(); opts.payload = JSON.stringify(payloadObj); }
  var resp = UrlFetchApp.fetch(url, opts);
  var code = resp.getResponseCode();
  var txt = resp.getContentText();
  try { return {code:code, json: JSON.parse(txt)}; }
  catch (ex) { return {code:code, json:null, raw:txt}; }
}

// Construye el objeto de valores {field_id: valor} para crear/actualizar.
function normaToQuintaValues(norma) {
  function J(v){ return JSON.stringify(v || ([] )); }
  var vals = {};
  vals[F.id]                 = String(norma.id || '');
  vals[F.titulo]             = norma.titulo || '';
  vals[F.rm]                 = norma.rm || '';
  vals[F.estado]             = norma.estado || '';
  vals[F.riesgo]             = norma.riesgo || '';
  vals[F.fecha]              = fechaToQuinta(norma.fecha || '');
  vals[F.url]                = norma.url || '';
  vals[F.desc]               = norma.desc || '';
  vals[F.heroTitle]          = norma.heroTitle || norma.titulo || '';
  vals[F.heroSub]            = norma.heroSub || '';
  vals[F.arch]               = norma.arch ? 'TRUE' : 'FALSE';
  vals[F.disposiciones_json] = JSON.stringify(norma.disposiciones || []);
  vals[F.riesgoDetalle_json] = JSON.stringify(norma.riesgoDetalle || {});
  vals[F.etiquetas_json]     = JSON.stringify(norma.etiquetas || []);
  vals[F.destacado]          = norma.destacado ? 'TRUE' : 'FALSE';
  vals[F.relacionadas_json]  = JSON.stringify(norma.relacionadas || []);
  vals[F.archivos_json]      = JSON.stringify(norma.archivos || []);
  vals[F.padre_id]           = norma.padreId || '';
  vals[F.hora]               = norma.hora || '';
  vals[F.region]             = norma.region || '';
  vals[F.video]              = norma.video || '';
  vals[F.embed]              = norma.embed || '';
  vals[F.tipo_ro]            = norma.tipo_ro || '';
  if (norma.probabilidad) vals[F.probabilidad] = String(norma.probabilidad);
  if (norma.impacto)      vals[F.impacto]      = String(norma.impacto);
  if (norma.indice_ro)    vals[F.indice_ro]    = String(norma.indice_ro);
  vals[F.nivel_ro]           = norma.nivel_ro || '';
  vals[F.email]              = norma.email || '';
  if (norma.likes !== undefined && norma.likes !== null && norma.likes !== '') vals[F.likes] = String(norma.likes);
  return vals;
}

// Convierte un registro de QuintaDB (record) al objeto "norma" del front.
function quintaRecordToNorma(rec) {
  // rec.values es un objeto {field_id: valor} (o array según versión).
  var v = {};
  if (rec.values && !Array.isArray(rec.values)) v = rec.values;
  else if (rec.values && Array.isArray(rec.values)) {
    rec.values.forEach(function(pair){ v[pair[0]] = pair[1]; });
  } else { v = rec; }

  function g(name){ var fid = F[name]; return v[fid] !== undefined ? v[fid] : ''; }
  function PJ(s, fb){ try { return JSON.parse(s); } catch(ex){ return fb; } }

  return {
    quinta_record_id: rec.id || rec.record_id || '',   // id interno QuintaDB (para update/delete)
    id:            String(g('id')),
    titulo:        g('titulo'),
    rm:            g('rm'),
    estado:        g('estado'),
    riesgo:        g('riesgo'),
    fecha:         fechaFromQuinta(g('fecha')),
    url:           g('url'),
    desc:          g('desc'),
    heroTitle:     g('heroTitle'),
    heroSub:       g('heroSub'),
    arch:          g('arch') === 'TRUE' || g('arch') === true,
    disposiciones: PJ(g('disposiciones_json'), []),
    riesgoDetalle: PJ(g('riesgoDetalle_json'), {}),
    etiquetas:     PJ(g('etiquetas_json'), []),
    destacado:     g('destacado') === 'TRUE' || g('destacado') === true,
    relacionadas:  PJ(g('relacionadas_json'), []),
    archivos:      PJ(g('archivos_json'), []),
    padreId:       g('padre_id'),
    hora:          g('hora'),
    region:        g('region'),
    video:         g('video'),
    embed:         g('embed'),
    tipo_ro:       g('tipo_ro'),
    probabilidad:  parseInt(g('probabilidad'),10) || 0,
    impacto:       parseInt(g('impacto'),10) || 0,
    indice_ro:     parseInt(g('indice_ro'),10) || 0,
    nivel_ro:      g('nivel_ro'),
    email:         g('email'),
    likes:         parseInt(g('likes'),10) || 0,
    likers:        g('likers') || '',
    clasificacion: {
      pestel:        g('clas_pestel')  || '',
      tipo:          g('clas_tipo')    || '',
      emisor:        g('clas_emisor')  || '',
      proceso:       g('clas_proceso') || '',
      fce:           g('clas_fce')     || '',
      iso:           g('clas_iso')     || '',
      alcance:       g('clas_alcance') || '',
      estado:        g('clas_estado')  || 'Sin clasificar',
      justificacion: g('clas_justif')  || '',
      por:           g('clas_por')     || '',
      fecha:         g('clas_fecha')   || '',
      foda:          g('clas_foda')    || ''
    }
  };
}

// ---- LISTAR -----------------------------------------------------------------
// Ruta confirmada para esta instancia de QuintaDB:
//   GET /apps/APP_ID/dtypes/entity/ENTITY_ID.json?rest_api_key=KEY&page=N
// Respuesta: { records:[ { id, values:{field_id:valor}, ... } ] }
function obtenerNormas() {
  var todas = [];
  var page = 1;
  while (page <= 100) {
    var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/entity/' + ENTITY_ID
            + '.json?rest_api_key=' + encodeURIComponent(getApiKey()) + '&page=' + page;
    var resp = UrlFetchApp.fetch(url, {method:'get', muteHttpExceptions:true});
    if (resp.getResponseCode() !== 200) break;
    var data; try { data = JSON.parse(resp.getContentText()); } catch(ex){ break; }
    if (!data.records || !data.records.length) break;
    for (var i=0;i<data.records.length;i++) {
      try { todas.push(quintaRecordToNorma(data.records[i])); } catch(ex){}
    }
    if (data.records.length < 20) break;   // última página (QuintaDB pagina de 20)
    page++;
  }
  todas.sort(function(a,b){ return String(b.id).localeCompare(String(a.id)); });
  return todas;
}

// Busca el id interno de QuintaDB a partir del id propio del aplicativo.
function buscarRecordId(idApp) {
  var page = 1;
  while (page <= 100) {
    var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/entity/' + ENTITY_ID
            + '.json?rest_api_key=' + encodeURIComponent(getApiKey()) + '&page=' + page;
    var resp = UrlFetchApp.fetch(url, {method:'get', muteHttpExceptions:true});
    if (resp.getResponseCode() !== 200) break;
    var data; try { data = JSON.parse(resp.getContentText()); } catch(ex){ break; }
    if (!data.records || !data.records.length) break;
    for (var i=0;i<data.records.length;i++) {
      var n = quintaRecordToNorma(data.records[i]);
      if (String(n.id) === String(idApp)) return n.quinta_record_id;
    }
    if (data.records.length < 20) break;
    page++;
  }
  return null;
}

// Construye el cuerpo form-urlencoded values[field_id]=valor para crear/editar.
function buildFormPayload(norma) {
  var vals = normaToQuintaValues(norma);
  var parts = ['rest_api_key=' + encodeURIComponent(getApiKey())];
  for (var fid in vals) {
    parts.push('values[' + encodeURIComponent(fid) + ']=' + encodeURIComponent(vals[fid]));
  }
  return parts.join('&');
}

// ---- CREAR ------------------------------------------------------------------
function guardarNorma(norma) {
  if (buscarRecordId(norma.id)) return {ok:false, error:'id ya existe'};
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes.json';
  var vals = normaToQuintaValues(norma);
  var formData = 'rest_api_key=' + encodeURIComponent(getApiKey());
  formData += '&entity_id=' + encodeURIComponent(ENTITY_ID);
  for (var fid in vals) {
    formData += '&values[' + encodeURIComponent(fid) + ']=' + encodeURIComponent(vals[fid]);
  }
  var resp = UrlFetchApp.fetch(url, {
    method:'post',
    contentType:'application/x-www-form-urlencoded',
    payload: formData,
    muteHttpExceptions:true
  });
  var code = resp.getResponseCode();
  return (code >= 200 && code < 300) ? {ok:true} : {ok:false, error:'HTTP '+code+': '+resp.getContentText()};
}

// ---- ACTUALIZAR -------------------------------------------------------------
function actualizarNorma(norma) {
  var recId = buscarRecordId(norma.id);
  if (!recId) return {ok:false, error:'registro no encontrado'};
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + recId + '.json';
  var body = { rest_api_key: getApiKey(), values: normaToQuintaValues(norma) };
  var resp = UrlFetchApp.fetch(url, {
    method:'put',
    contentType:'application/json',
    payload: JSON.stringify(body),
    muteHttpExceptions:true
  });
  var code = resp.getResponseCode();
  return (code >= 200 && code < 300) ? {ok:true} : {ok:false, error:'HTTP '+code+': '+resp.getContentText()};
}

// ---- ELIMINAR ---------------------------------------------------------------
function eliminarNorma(idApp) {
  var recId = buscarRecordId(idApp);
  if (!recId) return {ok:false, error:'registro no encontrado'};
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + recId + '.json';
  var resp = UrlFetchApp.fetch(url, {
    method:'delete',
    contentType:'application/json',
    payload: JSON.stringify({rest_api_key: getApiKey()}),
    muteHttpExceptions:true
  });
  var code = resp.getResponseCode();
  return (code >= 200 && code < 300) ? {ok:true} : {ok:false, error:'HTTP '+code+': '+resp.getContentText()};
}

// ====== (2) ARCHIVOS EN DRIVE ===============================================
function subirArchivoDrive(nombre, mime, base64) {
  try {
    var folder = DriveApp.getFolderById(DRIVE_FOLDER_ID);
    var blob = Utilities.newBlob(Utilities.base64Decode(base64), mime, nombre);
    var file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return {ok:true, nombre:nombre, viewUrl:'https://drive.google.com/file/d/'+file.getId()+'/view'};
  } catch (ex) {
    return {ok:false, error:String(ex)};
  }
}

// ====== (1) CORREO DE ALERTA ================================================
// Igual que el original, pero sin el badge de "área" (eliminado en URP).
function verificarYEnviarAlerta(norma, riesgoAnterior) {
  var riesgoNuevo = norma.riesgo || '';
  var esAlerta = (riesgoNuevo === 'inminente' || riesgoNuevo === 'critico');
  var cambio = (riesgoAnterior !== riesgoNuevo);
  if (!esAlerta || !cambio) return;
  var emails = getEmailsDestinatarios();
  if (!emails.length) return;

  var portalUrl = ScriptApp.getService().getUrl();
  var rd = norma.riesgoDetalle || {};
  var nivelLabel = riesgoNuevo === 'inminente' ? 'RIESGO INMINENTE' : 'RIESGO CR&Iacute;TICO';
  var nivelLabelPlain = riesgoNuevo === 'inminente' ? 'RIESGO INMINENTE' : 'RIESGO CRITICO';
  var nivelColor = riesgoNuevo === 'critico' ? '#DC2626' : '#EA580C';
  var nivelBg = riesgoNuevo === 'critico' ? '#FEE2E2' : '#FFF7ED';
  var asunto = '[ALERTA ' + nivelLabelPlain + '] ' + norma.titulo;

  var h = '<!DOCTYPE html><html><head><meta charset="UTF-8"></head>';
  h += '<body style="margin:0;padding:0;background:#F1F5F9;font-family:Arial,sans-serif;">';
  h += '<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 16px;">';
  h += '<table width="640" style="max-width:640px;width:100%;">';
  h += '<tr><td style="background:linear-gradient(135deg,#0A2342,#13417a);border-radius:14px 14px 0 0;padding:24px 28px;">';
  h += '<div style="font-size:12px;color:rgba(255,255,255,0.6);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Alerta Normativa &mdash; Facultad de Ingenier&iacute;a &mdash; URP</div>';
  h += '<div style="font-size:24px;font-weight:700;color:white;line-height:1.3;">'+norma.titulo+'</div>';
  h += '</td></tr>';
  h += '<tr><td style="background:'+nivelBg+';border-left:6px solid '+nivelColor+';padding:18px 28px;">';
  h += '<div style="font-size:22px;font-weight:700;color:'+nivelColor+';">&#9888; '+nivelLabel+'</div>';
  h += '<div style="font-size:14px;color:#64748B;margin-top:5px;">Universidad Ricardo Palma &mdash; Facultad de Ingenier&iacute;a</div>';
  h += '</td></tr>';
  h += '<tr><td style="background:white;padding:24px 28px;">';
  h += '<div style="margin-bottom:18px;">';
  if (norma.rm) h += '<span style="background:#EFF6FF;color:#0284c7;padding:6px 16px;border-radius:20px;font-size:14px;font-weight:600;display:inline-block;margin-right:6px;">Fuente: '+norma.rm+'</span>';
  h += '<span style="background:#EFF6FF;color:#0284c7;padding:6px 16px;border-radius:20px;font-size:14px;font-weight:600;display:inline-block;">'+norma.fecha+(norma.hora?' '+norma.hora:'')+'</span>';
  if (norma.region) h += '<span style="background:#E0F2FE;color:#0369A1;padding:6px 16px;border-radius:20px;font-size:14px;font-weight:600;display:inline-block;margin-left:6px;">'+norma.region+'</span>';
  h += '</div>';
  if (norma.desc) {
    h += '<div style="margin-bottom:20px;"><div style="font-size:12px;font-weight:700;color:#94A3B8;text-transform:uppercase;letter-spacing:1px;border-left:3px solid #CBD5E1;padding-left:10px;margin-bottom:10px;">Descripci&oacute;n</div>';
    h += '<div style="font-size:16px;color:#334155;line-height:1.7;background:#F8FAFC;border-radius:8px;padding:16px;">'+norma.desc+'</div></div>';
  }
  var ds = norma.disposiciones || [];
  if (ds.length) {
    h += '<div style="margin-bottom:20px;"><div style="font-size:12px;font-weight:700;color:#94A3B8;text-transform:uppercase;letter-spacing:1px;border-left:3px solid #CBD5E1;padding-left:10px;margin-bottom:10px;">Disposiciones principales</div>';
    for (var i=0;i<ds.length;i++) {
      h += '<div style="background:#F0FDF4;border-left:4px solid #059669;border-radius:0 8px 8px 0;padding:13px 16px;margin-bottom:9px;">';
      h += '<div style="font-size:16px;font-weight:700;color:#0A2342;">'+(i+1)+'. '+ds[i].t+'</div>';
      if (ds[i].d) h += '<div style="font-size:14px;color:#475569;margin-top:5px;line-height:1.6;">'+ds[i].d+'</div>';
      h += '</div>';
    }
    h += '</div>';
  }
  h += '<div style="margin-bottom:20px;"><div style="font-size:12px;font-weight:700;color:#94A3B8;text-transform:uppercase;letter-spacing:1px;border-left:3px solid '+nivelColor+';padding-left:10px;margin-bottom:10px;">An&aacute;lisis de riesgo</div>';
  h += '<div style="background:'+nivelBg+';border-left:4px solid '+nivelColor+';border-radius:0 10px 10px 0;padding:16px 18px;">';
  h += '<div style="font-size:18px;font-weight:700;color:'+nivelColor+';margin-bottom:10px;">Nivel: '+nivelLabel+'</div>';
  if (rd.conflicto) h += '<div style="font-size:15px;color:#334155;margin-bottom:10px;line-height:1.7;background:rgba(255,255,255,0.6);border-radius:6px;padding:10px 12px;"><strong>Descripci&oacute;n del riesgo:</strong> '+rd.conflicto+'</div>';
  if (rd.focos && rd.focos.length) {
    h += '<div style="margin-bottom:10px;"><strong style="font-size:14px;color:#334155;">Actores:</strong><br>';
    for (var f2=0;f2<rd.focos.length;f2++) h += '<span style="display:inline-block;background:#FEE2E2;color:#A32D2D;padding:5px 13px;border-radius:20px;font-size:13px;font-weight:700;margin:3px;">'+rd.focos[f2]+'</span>';
    h += '</div>';
  }
  if (rd.acrecom) h += '<div style="font-size:15px;color:#334155;background:#FEF9C3;border-radius:6px;padding:12px 14px;line-height:1.7;"><strong>Acci&oacute;n recomendada:</strong> '+rd.acrecom+'</div>';
  h += '</div></div>';
  if (norma.url) h += '<div style="margin-bottom:20px;"><a href="'+norma.url+'" style="color:#0284c7;font-size:15px;word-break:break-all;">'+norma.url+'</a></div>';
  h += '<div style="text-align:center;margin-top:14px;padding-top:14px;border-top:1px solid #E2E8F0;">';
  h += '<a href="'+portalUrl+'?abrir='+norma.id+'" style="display:inline-block;background:#0A2342;color:white;padding:15px 36px;border-radius:10px;font-size:18px;font-weight:700;text-decoration:none;">Ver en el Portal</a></div>';
  h += '</td></tr>';
  h += '<tr><td style="background:#F1F5F9;border-radius:0 0 14px 14px;padding:16px 28px;text-align:center;">';
  h += '<div style="font-size:13px;color:#94A3B8;">Universidad Ricardo Palma &mdash; Facultad de Ingenier&iacute;a</div></td></tr>';
  h += '</table></td></tr></table></body></html>';

  try { GmailApp.sendEmail(emails.join(','), asunto, '', {htmlBody: h}); }
  catch (ex) { Logger.log('Error correo: ' + ex.toString()); }
}

function getEmailsDestinatarios() {
  try {
    var ss = SpreadsheetApp.openById(USUARIOS_SHEET_ID);
    var sheet = ss.getSheetByName('Usuarios');
    if (!sheet) return [];
    var rows = sheet.getRange(2,1,sheet.getLastRow()-1,9).getValues();
    var emails = [];
    for (var i=0;i<rows.length;i++) {
      var rol = String(rows[i][4]).trim(), activo = rows[i][7], email = String(rows[i][6]).trim();
      // Ajusta aquí los roles destinatarios para la URP si cambian.
      if ((rol==='esp.oaipcs'||rol==='oaipcs'||rol==='coordinador'||rol==='decanato') &&
          (activo===true||activo==='TRUE') && email) emails.push(email);
    }
    return emails;
  } catch (ex) { Logger.log('Error usuarios: '+ex.toString()); return []; }
}

// ====== (3) PÁGINA COMPARTIBLE ?noticia=ID (lee de QuintaDB) =================
function renderNoticia(id) {
  var normas = obtenerNormas();
  var n = null;
  for (var i=0;i<normas.length;i++) if (String(normas[i].id) === String(id)) { n = normas[i]; break; }
  var portalUrl = ScriptApp.getService().getUrl();
  if (!n) return HtmlService.createHtmlOutput('<meta http-equiv="refresh" content="0;url='+portalUrl+'">');

  var titulo = n.titulo || 'Alerta Normativa';
  var desc = n.desc || '';
  var fuente = n.rm || '', fecha = n.fecha || '', hora = n.hora || '', region = n.region || '';
  var ri = {bajo:'Riesgo Bajo',intermedio:'Riesgo Intermedio',inminente:'Riesgo Inminente',critico:'Riesgo Cr\u00EDtico'};
  var riesgoLabel = ri[n.riesgo] || '';
  var rd = n.riesgoDetalle || {}, ds = n.disposiciones || [];
  var imgUrl = 'https://www.urp.edu.pe/assets/images/logo-urp.png';
  var hijos = normas.filter(function(x){ return String(x.padreId) === String(id) && !x.arch; });

  var html = '<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">';
  html += '<meta name="viewport" content="width=device-width, initial-scale=1">';
  html += '<meta property="og:type" content="article">';
  html += '<meta property="og:title" content="'+titulo.replace(/"/g,'&quot;')+'">';
  html += '<meta property="og:description" content="'+desc.replace(/"/g,'&quot;').substring(0,200)+'">';
  html += '<meta property="og:image" content="'+imgUrl+'">';
  html += '<meta property="og:url" content="'+portalUrl+'?noticia='+id+'">';
  html += '<meta property="og:site_name" content="Alerta Normativa — FIA URP">';
  html += '<meta name="twitter:card" content="summary_large_image">';
  html += '<title>'+titulo+'</title>';
  html += '<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;600;700&display=swap" rel="stylesheet">';
  html += '<style>*{box-sizing:border-box;margin:0;padding:0;}body{font-family:"IBM Plex Sans",sans-serif;background:#CBD5E1;padding:20px 16px;min-height:100vh;}';
  html += '.card{background:white;border-radius:16px;box-shadow:0 20px 48px -8px rgba(0,0,0,0.22);max-width:640px;margin:0 auto;overflow:hidden;}';
  html += '.hdr{background:linear-gradient(135deg,#0A2342,#13417a);padding:20px 24px;}';
  html += '.hdr-org{font-size:13px;color:rgba(255,255,255,0.65);margin-bottom:6px;text-transform:uppercase;letter-spacing:0.8px;}';
  html += '.hdr-title{font-size:22px;font-weight:700;color:white;line-height:1.35;}';
  html += '.body{padding:20px 24px;display:flex;flex-direction:column;gap:16px;}';
  html += '.meta-row{display:flex;flex-wrap:wrap;gap:7px;}';
  html += '.badge{padding:4px 13px;border-radius:20px;font-size:14px;font-weight:600;background:#EFF6FF;color:#0284c7;}';
  html += '.badge.verde{background:#DCFCE7;color:#16A34A;}.badge.amarillo{background:#FEF9C3;color:#D97706;}';
  html += '.stitle{font-size:13px;font-weight:700;color:#94A3B8;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:8px;}';
  html += '.desc-text{font-size:16px;color:#475569;line-height:1.7;}';
  html += '.disp-item{padding:12px 14px;background:#F8FAFC;border-radius:8px;border-left:3px solid #059669;margin-bottom:7px;}';
  html += '.disp-t{font-size:15px;font-weight:700;color:#0A2342;}.disp-d{font-size:14px;color:#64748B;margin-top:3px;line-height:1.5;}';
  html += '.riesgo-box{padding:14px 16px;border-radius:8px;border-left:4px solid;}';
  html += '.inm{background:#FFF7ED;border-color:#EA580C;}.crit{background:#FEE2E2;border-color:#DC2626;}.inter{background:#FEF9C3;border-color:#D97706;}.bajo{background:#DCFCE7;border-color:#16A34A;}';
  html += '.riesgo-lbl{font-size:15px;font-weight:700;margin-bottom:5px;}.riesgo-txt{font-size:14px;color:#475569;line-height:1.6;margin-top:5px;}';
  html += '.hotspot{display:inline-flex;padding:4px 12px;border-radius:20px;font-size:13px;font-weight:700;background:#FEE2E2;color:#A32D2D;margin:2px;}';
  html += '.btn-portal{display:block;text-align:center;padding:15px 20px;border-radius:10px;background:#0A2342;color:white;text-decoration:none;font-size:17px;font-weight:700;}';
  html += '.footer{background:#F1F5F9;padding:12px 24px;font-size:13px;color:#94A3B8;text-align:center;}</style></head><body><div class="card">';
  html += '<div class="hdr"><div class="hdr-org">Alerta Normativa &mdash; Facultad de Ingenier&iacute;a &mdash; URP</div><div class="hdr-title">'+titulo+'</div></div>';
  html += '<div class="body"><div class="meta-row">';
  if (fuente) html += '<span class="badge">'+fuente+'</span>';
  if (fecha) html += '<span class="badge">'+fecha+(hora?' '+hora:'')+'</span>';
  if (region) html += '<span class="badge" style="background:#E0F2FE;color:#0369A1;">'+region+'</span>';
  if (n.estado==='consulta') html += '<span class="badge amarillo">En consulta p&uacute;blica</span>';
  if (n.estado==='vigente') html += '<span class="badge verde">Vigente</span>';
  if (n.estado==='derogada') html += '<span class="badge" style="background:#F1F5F9;color:#475569;">Derogada</span>';
  html += '</div>';
  if (desc) html += '<div><div class="stitle">Descripci&oacute;n</div><div class="desc-text">'+desc+'</div></div>';
  if (ds.length) {
    html += '<div><div class="stitle">Disposiciones principales</div>';
    for (var k=0;k<ds.length;k++){ html += '<div class="disp-item"><div class="disp-t">'+(k+1)+'. '+ds[k].t+'</div>'; if (ds[k].d) html += '<div class="disp-d">'+ds[k].d+'</div>'; html += '</div>'; }
    html += '</div>';
  }
  if (rd.conflicto) html += '<div><div class="stitle">Descripci&oacute;n del riesgo</div><div class="desc-text">'+rd.conflicto+'</div></div>';
  if (riesgoLabel) {
    var rCls = n.riesgo==='critico'?'crit':(n.riesgo==='inminente'?'inm':(n.riesgo==='intermedio'?'inter':'bajo'));
    html += '<div><div class="stitle">An&aacute;lisis de riesgo</div><div class="riesgo-box '+rCls+'"><div class="riesgo-lbl">Nivel: '+riesgoLabel+'</div>';
    if (rd.focos&&rd.focos.length){ html += '<div style="margin-top:7px;"><strong style="font-size:13px;color:#64748B;">Actores:</strong><br>'; for (var f=0;f<rd.focos.length;f++) html += '<span class="hotspot">'+rd.focos[f]+'</span>'; html += '</div>'; }
    if (rd.acrecom) html += '<div class="riesgo-txt"><strong>Acci&oacute;n recomendada:</strong> '+rd.acrecom+'</div>';
    html += '</div></div>';
  }
  if (n.archivos&&n.archivos.length) {
    html += '<div><div class="stitle">Archivos adjuntos</div>';
    for (var af=0;af<n.archivos.length;af++) html += '<a href="'+n.archivos[af].viewUrl+'" target="_blank" style="display:flex;align-items:center;gap:9px;padding:10px 13px;background:#F8FAFC;border-radius:8px;border:1px solid #E2E8F0;text-decoration:none;margin-bottom:6px;color:#1E293B;font-size:15px;font-weight:600;">'+n.archivos[af].nombre+'</a>';
    html += '</div>';
  }
  if (hijos.length) {
    html += '<div style="background:#F5F3FF;border:1px solid #DDD6FE;border-radius:10px;padding:16px;"><div style="font-size:14px;font-weight:700;color:#5B21B6;margin-bottom:12px;">'+hijos.length+' noticia'+(hijos.length>1?'s':'')+' en este hilo</div>';
    for (var hh=0;hh<hijos.length;hh++){ var hijo=hijos[hh]; html += '<div style="background:white;border:1px solid #E2E8F0;border-left:3px solid #8B5CF6;border-radius:8px;padding:12px 14px;margin-bottom:8px;"><div style="font-size:15px;font-weight:700;color:#1E293B;">'+(hh+1)+'. '+hijo.titulo+'</div><div style="font-size:13px;color:#94A3B8;">'+hijo.fecha+(hijo.hora?' '+hijo.hora:'')+(hijo.rm?' &middot; '+hijo.rm:'')+'</div></div>'; }
    html += '</div>';
  }
  if (n.url) html += '<div><div class="stitle">Enlace a la publicaci&oacute;n</div><a href="'+n.url+'" target="_blank" style="color:#0284c7;font-size:15px;word-break:break-all;line-height:1.6;">'+n.url+'</a></div>';
  html += '<a class="btn-portal" href="'+portalUrl+'?abrir='+id+'">Ver en el Portal &rarr;</a>';
  html += '</div><div class="footer">Universidad Ricardo Palma &mdash; Facultad de Ingenier&iacute;a</div></div></body></html>';
  return HtmlService.createHtmlOutput(html).setTitle(titulo).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// ====== COMENTARIOS =========================================================
// Convierte un record de QuintaDB (tabla Comentarios) al objeto del front.
function quintaRecordToComentario(rec) {
  var v = (rec.values && !Array.isArray(rec.values)) ? rec.values : {};
  function g(name){ var fid = FC[name]; return v[fid] !== undefined ? v[fid] : ''; }
  return {
    quinta_record_id: rec.id || '',
    id:       String(g('id')),
    norma_id: String(g('norma_id')),
    padre_id: String(g('padre_id')),
    autor:    g('autor'),
    texto:    g('texto'),
    fecha:    g('fecha'),            // viene ya como d/m/Y H:M
    aprobado: (g('aprobado') === 'TRUE' || g('aprobado') === true),
    email:    g('email'),
    likes:    parseInt(g('likes'),10) || 0,
    likers:   g('likers') || ''
  };
}

// Devuelve un objeto { norma_id: cantidad } con el conteo de comentarios aprobados.
// ====== PLANTILLAS DE CORREO (editables) ===================================
// Textos por defecto (se usan si no hay plantilla guardada en QuintaDB).
var TPL_DEFAULT = {
  riesgo: {
    asunto: '[VISOR] Nuevo {tipo} - Nivel {nivel}',
    cuerpo: 'Se ha registrado un {tipo} de nivel {nivel} en el portal VISOR:\n\n{titulo}\n\n{descripcion}\n\nVer en el portal: {enlace}'
  },
  admin: {
    asunto: '[VISOR] {accion}',
    cuerpo: 'Hay nueva actividad en el portal VISOR:\n\n{detalle}\n\nPor: {autor}\n\nIr al portal: {enlace}'
  },
  confirmacion: {
    asunto: '[VISOR] Confirmación: {accion}',
    cuerpo: 'Tu {accion} se publicó correctamente en el portal VISOR.\n\n{detalle}\n\nGracias por participar.\n\nVer el portal: {enlace}'
  },
  general: {
    asunto: '[VISOR] Nueva publicación: {titulo}',
    cuerpo: 'Se ha publicado una nueva noticia en el portal VISOR:\n\n{titulo}\n\n{descripcion}\n\nVer en el portal: {enlace}'
  }
};

var _TPL_CACHE = null;
function leerTodasPlantillas() {
  if (_TPL_CACHE !== null) return _TPL_CACHE;
  var mapa = {};
  var page = 1;
  while (page <= 20) {
    var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/entity/' + ENTITY_TPL
            + '.json?rest_api_key=' + encodeURIComponent(getApiKey()) + '&page=' + page;
    var resp = UrlFetchApp.fetch(url, {method:'get', muteHttpExceptions:true});
    if (resp.getResponseCode() !== 200) break;
    var data; try { data = JSON.parse(resp.getContentText()); } catch(ex){ break; }
    if (!data.records || !data.records.length) break;
    for (var i=0;i<data.records.length;i++) {
      var v = data.records[i].values || {};
      var clave = v[FT.clave] || '';
      if (clave) mapa[clave] = { recordId: data.records[i].id, asunto: v[FT.asunto] || '', cuerpo: v[FT.cuerpo] || '' };
    }
    if (data.records.length < 20) break;
    page++;
  }
  _TPL_CACHE = mapa;
  return mapa;
}
function invalidarTplCache(){ _TPL_CACHE = null; }

// Obtiene una plantilla por clave; si no existe o está vacía, usa el default.
function obtenerPlantilla(clave) {
  var todas = leerTodasPlantillas();
  var t = todas[clave];
  var def = TPL_DEFAULT[clave] || {asunto:'', cuerpo:''};
  return {
    asunto: (t && t.asunto) ? t.asunto : def.asunto,
    cuerpo: (t && t.cuerpo) ? t.cuerpo : def.cuerpo
  };
}

// Reemplaza {variables} en un texto con los valores dados.
function aplicarVars(texto, vars) {
  var out = String(texto || '');
  for (var k in vars) { if (vars.hasOwnProperty(k)) out = out.split('{'+k+'}').join(vars[k] || ''); }
  return out;
}

// Convierte saltos de línea del cuerpo en HTML con la plantilla visual.
function cuerpoAHtml(titulo, cuerpoTexto) {
  var parrafos = String(cuerpoTexto).split('\n').map(function(l){
    l = l.trim();
    if (!l) return '';
    // Si la línea es un enlace suelto, hacerlo botón
    if (/^https?:\/\//.test(l)) return '<p style="margin:16px 0;"><a href="'+l+'" style="background:#7A1F2B;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:bold;">Ver en el portal</a></p>';
    return '<p>'+l+'</p>';
  }).join('');
  return plantillaCorreo(titulo, parrafos);
}

// Listar/guardar plantillas para el panel de administración.
function listarPlantillas() {
  var todas = leerTodasPlantillas();
  var salida = [];
  ['riesgo','admin','confirmacion','general'].forEach(function(clave){
    var t = todas[clave];
    var def = TPL_DEFAULT[clave];
    salida.push({
      clave: clave,
      asunto: (t && t.asunto) ? t.asunto : def.asunto,
      cuerpo: (t && t.cuerpo) ? t.cuerpo : def.cuerpo,
      personalizada: !!(t && (t.asunto || t.cuerpo))
    });
  });
  return salida;
}

function guardarPlantilla(p) {
  var clave = String(p.clave || '').trim();
  if (!clave) return {ok:false, error:'clave vacía'};
  var todas = leerTodasPlantillas();
  var existe = todas[clave];
  if (existe) {
    var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + existe.recordId + '.json';
    var vals = {}; vals[FT.asunto] = String(p.asunto||''); vals[FT.cuerpo] = String(p.cuerpo||'');
    var body = { rest_api_key: getApiKey(), values: vals };
    var resp = UrlFetchApp.fetch(url, {method:'put', contentType:'application/json', payload: JSON.stringify(body), muteHttpExceptions:true});
    var code = resp.getResponseCode();
    if (code >= 200 && code < 300) invalidarTplCache();
    return (code >= 200 && code < 300) ? {ok:true} : {ok:false, error:'HTTP '+code};
  } else {
    var url2 = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes.json';
    var formData = 'rest_api_key=' + encodeURIComponent(getApiKey())
                 + '&entity_id=' + encodeURIComponent(ENTITY_TPL)
                 + '&values[' + FT.clave + ']=' + encodeURIComponent(clave)
                 + '&values[' + FT.asunto + ']=' + encodeURIComponent(String(p.asunto||''))
                 + '&values[' + FT.cuerpo + ']=' + encodeURIComponent(String(p.cuerpo||''));
    var resp2 = UrlFetchApp.fetch(url2, {method:'post', contentType:'application/x-www-form-urlencoded', payload: formData, muteHttpExceptions:true});
    var code2 = resp2.getResponseCode();
    if (code2 >= 200 && code2 < 300) invalidarTplCache();
    return (code2 >= 200 && code2 < 300) ? {ok:true} : {ok:false, error:'HTTP '+code2+': '+resp2.getContentText()};
  }
}

// ====== ENVÍO DE CORREOS (NOTIFICACIONES) ==================================
var ADMIN_NOTIF_EMAILS = ['patrick.villanueva@urp.edu.pe','patricia.vega@urp.edu.pe'];
var PORTAL_PUBLIC_URL = 'https://patrickvillanuevabartra.github.io/visorfiurp/';

// Envía un correo de forma segura (no rompe el flujo si falla).
function enviarCorreo(destino, asunto, cuerpoHtml) {
  try {
    if (!destino) return false;
    MailApp.sendEmail({ to: destino, subject: asunto, htmlBody: cuerpoHtml, name: 'VISOR FI-URP' });
    return true;
  } catch (e) { return false; }
}

// Plantilla base HTML para los correos.
function plantillaCorreo(titulo, contenido) {
  return '<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #E5E7EB;border-radius:12px;overflow:hidden;">'
       + '<div style="background:#7A1F2B;color:#fff;padding:18px 24px;font-size:18px;font-weight:bold;">VISOR &mdash; Facultad de Ingeniería URP</div>'
       + '<div style="padding:24px;color:#1F2937;font-size:15px;line-height:1.6;">'
       + '<h2 style="margin-top:0;color:#7A1F2B;font-size:19px;">' + titulo + '</h2>'
       + contenido
       + '</div>'
       + '<div style="background:#F9FAFB;padding:14px 24px;font-size:12px;color:#6B7280;">Este es un mensaje automático del portal VISOR. Facultad de Ingeniería &mdash; Universidad Ricardo Palma.</div>'
       + '</div>';
}

// TIPO 1: notifica a TODA la lista de usuarios activos cada vez que se publica
// una noticia. Si la noticia es un riesgo/oportunidad de nivel medio o alto usa
// la plantilla 'riesgo' (con su tipo y nivel); en cualquier otro caso usa la
// plantilla 'general'. (Opción elegida: avisar siempre a todos.)
function notificarUsuariosRO(norma) {
  try {
    var usuarios = listarUsuarios().filter(function(u){ return u.activo && u.email; });
    if (!usuarios.length) return;
    var link = PORTAL_PUBLIC_URL + '?abrir=' + encodeURIComponent(norma.id || '');

    var tipo = norma.tipo_ro || '';
    var nivel = norma.nivel_ro || '';
    var nivelLower = nivel.toLowerCase();
    var esRO = (tipo === 'riesgo' || tipo === 'oportunidad');
    var esBajo = (nivelLower.indexOf('bajo') > -1 || nivelLower.indexOf('baja') > -1);
    var usarRiesgo = esRO && nivel && !esBajo;

    var asunto, html;
    if (usarRiesgo) {
      var etiqueta = (tipo === 'riesgo') ? 'Riesgo' : 'Oportunidad';
      var tplR = obtenerPlantilla('riesgo');
      var varsR = { tipo: etiqueta, nivel: nivel, titulo: norma.titulo || 'Sin título',
                    descripcion: norma.desc || '', enlace: link };
      asunto = aplicarVars(tplR.asunto, varsR);
      html = cuerpoAHtml('Nuevo ' + etiqueta + ' de nivel ' + nivel, aplicarVars(tplR.cuerpo, varsR));
    } else {
      var tplG = obtenerPlantilla('general');
      var varsG = { titulo: norma.titulo || 'Sin título', descripcion: norma.desc || '', enlace: link };
      asunto = aplicarVars(tplG.asunto, varsG);
      html = cuerpoAHtml('Nueva publicación', aplicarVars(tplG.cuerpo, varsG));
    }
    for (var i=0;i<usuarios.length;i++) enviarCorreo(usuarios[i].email, asunto, html);
  } catch (e) {}
}

// TIPO 2: avisa a los administradores cuando alguien comenta o crea algo.
function notificarAdmin(tipoAccion, detalle, autorEmail, normaId) {
  try {
    var tpl = obtenerPlantilla('admin');
    // Si se conoce la noticia, el enlace abre esa noticia directamente.
    var enlace = normaId ? (PORTAL_PUBLIC_URL + '?abrir=' + encodeURIComponent(normaId)) : PORTAL_PUBLIC_URL;
    var vars = { accion: tipoAccion, detalle: detalle || '', autor: autorEmail || 'anónimo', enlace: enlace };
    var asunto = aplicarVars(tpl.asunto, vars);
    var html = cuerpoAHtml(tipoAccion, aplicarVars(tpl.cuerpo, vars));
    for (var i=0;i<ADMIN_NOTIF_EMAILS.length;i++) enviarCorreo(ADMIN_NOTIF_EMAILS[i], asunto, html);
  } catch (e) {}
}

// TIPO 3: confirma al usuario que su comentario/registro se publicó.
function notificarUsuarioConfirmacion(destino, tipoAccion, detalle) {
  try {
    if (!destino) return;
    var tpl = obtenerPlantilla('confirmacion');
    var vars = { accion: tipoAccion, detalle: detalle || '', enlace: PORTAL_PUBLIC_URL };
    var asunto = aplicarVars(tpl.asunto, vars);
    var html = cuerpoAHtml('Publicación confirmada', aplicarVars(tpl.cuerpo, vars));
    enviarCorreo(destino, asunto, html);
  } catch (e) {}
}

// ====== GESTIÓN DE USUARIOS (destinatarios de notificaciones) ==============
function listarUsuarios() {
  var lista = [];
  var page = 1;
  while (page <= 50) {
    var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/entity/' + ENTITY_USR
            + '.json?rest_api_key=' + encodeURIComponent(getApiKey()) + '&page=' + page;
    var resp = UrlFetchApp.fetch(url, {method:'get', muteHttpExceptions:true});
    if (resp.getResponseCode() !== 200) break;
    var data; try { data = JSON.parse(resp.getContentText()); } catch(ex){ break; }
    if (!data.records || !data.records.length) break;
    for (var i=0;i<data.records.length;i++) {
      var v = data.records[i].values || {};
      lista.push({
        recordId: data.records[i].id,
        email:  v[FU.email]  || '',
        nombre: v[FU.nombre] || '',
        activo: (String(v[FU.activo]).toUpperCase() !== 'FALSE')
      });
    }
    if (data.records.length < 20) break;
    page++;
  }
  return lista;
}

function guardarUsuario(u) {
  var email = String(u.email || '').trim().toLowerCase();
  if (!email) return {ok:false, error:'email vacío'};
  var existentes = listarUsuarios();
  var yaExiste = null;
  for (var i=0;i<existentes.length;i++) {
    if (existentes[i].email.toLowerCase() === email) { yaExiste = existentes[i]; break; }
  }
  var activoStr = (u.activo === false || String(u.activo).toUpperCase() === 'FALSE') ? 'FALSE' : 'TRUE';
  if (yaExiste) {
    var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + yaExiste.recordId + '.json';
    var vals = {};
    vals[FU.nombre] = String(u.nombre || yaExiste.nombre || '');
    vals[FU.activo] = activoStr;
    var body = { rest_api_key: getApiKey(), values: vals };
    var resp = UrlFetchApp.fetch(url, {method:'put', contentType:'application/json', payload: JSON.stringify(body), muteHttpExceptions:true});
    var code = resp.getResponseCode();
    return (code >= 200 && code < 300) ? {ok:true, actualizado:true} : {ok:false, error:'HTTP '+code};
  } else {
    var url2 = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes.json';
    var formData = 'rest_api_key=' + encodeURIComponent(getApiKey())
                 + '&entity_id=' + encodeURIComponent(ENTITY_USR)
                 + '&values[' + FU.email + ']=' + encodeURIComponent(email)
                 + '&values[' + FU.nombre + ']=' + encodeURIComponent(String(u.nombre || ''))
                 + '&values[' + FU.activo + ']=' + encodeURIComponent(activoStr);
    var resp2 = UrlFetchApp.fetch(url2, {method:'post', contentType:'application/x-www-form-urlencoded', payload: formData, muteHttpExceptions:true});
    var code2 = resp2.getResponseCode();
    return (code2 >= 200 && code2 < 300) ? {ok:true, creado:true} : {ok:false, error:'HTTP '+code2+': '+resp2.getContentText()};
  }
}

function eliminarUsuario(recordId) {
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + recordId + '.json';
  var resp = UrlFetchApp.fetch(url, {method:'delete', contentType:'application/json', payload: JSON.stringify({rest_api_key: getApiKey()}), muteHttpExceptions:true});
  var code = resp.getResponseCode();
  return (code >= 200 && code < 300) ? {ok:true} : {ok:false, error:'HTTP '+code};
}

// === CACHÉ de comentarios (se llena una vez por ejecución) ===
var _COM_CACHE = null;
function leerTodosComentarios() {
  if (_COM_CACHE !== null) return _COM_CACHE;
  var lista = [];
  var page = 1;
  while (page <= 100) {
    var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/entity/' + ENTITY_COM
            + '.json?rest_api_key=' + encodeURIComponent(getApiKey()) + '&page=' + page;
    var resp = UrlFetchApp.fetch(url, {method:'get', muteHttpExceptions:true});
    if (resp.getResponseCode() !== 200) break;
    var data; try { data = JSON.parse(resp.getContentText()); } catch(ex){ break; }
    if (!data.records || !data.records.length) break;
    for (var i=0;i<data.records.length;i++) {
      var c = quintaRecordToComentario(data.records[i]);
      c._recordId = data.records[i].id;
      lista.push(c);
    }
    if (data.records.length < 20) break;
    page++;
  }
  _COM_CACHE = lista;
  return lista;
}
function invalidarComCache(){ _COM_CACHE = null; }

function contarComentariosPorNorma() {
  var conteos = {};
  var todos = leerTodosComentarios();
  for (var i=0;i<todos.length;i++) {
    var c = todos[i];
    if (c.aprobado && c.norma_id) conteos[c.norma_id] = (conteos[c.norma_id] || 0) + 1;
  }
  return conteos;
}

// OPCIÓN C: pide a QuintaDB SOLO los comentarios de una norma, vía búsqueda REST.
// Si la búsqueda falla por cualquier motivo, devuelve null (el llamador usa el método completo).
function buscarComentariosDeNorma(normaId) {
  try {
    var lista = [];
    var page = 1;
    // search: [[PROPERTY_ID, "VALOR", "is"]] -> igualdad exacta por norma_id
    var searchArr = [[FC.norma_id, String(normaId), "is"]];
    var searchParam = encodeURIComponent(JSON.stringify(searchArr));
    while (page <= 100) {
      var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/entity/' + ENTITY_COM
              + '.json?rest_api_key=' + encodeURIComponent(getApiKey())
              + '&search=' + searchParam + '&page=' + page;
      var resp = UrlFetchApp.fetch(url, {method:'get', muteHttpExceptions:true});
      if (resp.getResponseCode() !== 200) return null; // fallo -> fallback
      var data; try { data = JSON.parse(resp.getContentText()); } catch(ex){ return null; }
      if (!data.records) return null;
      for (var i=0;i<data.records.length;i++) {
        var c = quintaRecordToComentario(data.records[i]);
        c._recordId = data.records[i].id;
        lista.push(c);
      }
      if (data.records.length < 20) break;
      page++;
    }
    return lista;
  } catch(e) { return null; }
}

// Lista todos los comentarios APROBADOS de una norma dada.
function obtenerComentarios(normaId) {
  // Intento rápido (Opción C): pedir solo los de esta norma
  var directa = buscarComentariosDeNorma(normaId);
  var base;
  if (directa !== null) {
    // La búsqueda REST puede traer de más: filtrar por norma_id exacto Y aprobado.
    base = directa.filter(function(c){
      return String(c.norma_id) === String(normaId) && c.aprobado;
    });
  } else {
    // Fallback: usar la caché completa
    base = leerTodosComentarios().filter(function(c){
      return String(c.norma_id) === String(normaId) && c.aprobado;
    });
  }
  base.sort(function(a,b){ return String(a.id).localeCompare(String(b.id)); });
  return base;
}

function buildComFormPayload(com) {
  var vals = {};
  vals[FC.id]       = String(com.id || ('CM' + Date.now()));
  vals[FC.norma_id] = String(com.norma_id || '');
  vals[FC.padre_id] = String(com.padre_id || '');
  vals[FC.autor]    = (com.autor || 'Anónimo').substring(0, 80);
  vals[FC.texto]    = (com.texto || '').substring(0, 2000);
  vals[FC.fecha]    = com.fecha || nowFechaHora();
  vals[FC.aprobado] = 'TRUE';   // publicación directa (moderación posterior)
  var parts = ['rest_api_key=' + encodeURIComponent(getApiKey())];
  for (var fid in vals) parts.push('values[' + encodeURIComponent(fid) + ']=' + encodeURIComponent(vals[fid]));
  return parts.join('&');
}

function guardarComentario(com) {
  if (!com.texto || !com.texto.trim()) return {ok:false, error:'comentario vacío'};
  if (!com.norma_id) return {ok:false, error:'falta norma_id'};
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes.json';
  var vals = comToQuintaValues(com);
  var formData = 'rest_api_key=' + encodeURIComponent(getApiKey());
  formData += '&entity_id=' + encodeURIComponent(ENTITY_COM);
  for (var fid in vals) {
    formData += '&values[' + encodeURIComponent(fid) + ']=' + encodeURIComponent(vals[fid]);
  }
  var resp = UrlFetchApp.fetch(url, {
    method:'post',
    contentType:'application/x-www-form-urlencoded',
    payload: formData,
    muteHttpExceptions:true
  });
  var code = resp.getResponseCode();
  if (code >= 200 && code < 300) invalidarComCache();
  return (code >= 200 && code < 300) ? {ok:true} : {ok:false, error:'HTTP '+code+': '+resp.getContentText()};
}

function comToQuintaValues(com) {
  var vals = {};
  vals[FC.id]       = String(com.id || ('CM' + Date.now()));
  vals[FC.norma_id] = String(com.norma_id || '');
  vals[FC.padre_id] = String(com.padre_id || '');
  vals[FC.autor]    = (com.autor || 'Anónimo').substring(0, 80);
  vals[FC.texto]    = (com.texto || '').substring(0, 2000);
  vals[FC.fecha]    = com.fecha || nowFechaHora();
  vals[FC.aprobado] = 'TRUE';
  vals[FC.email]    = com.email || '';
  return vals;
}

function buscarComRecordId(idCom) {
  var todos = leerTodosComentarios();
  for (var i=0;i<todos.length;i++) {
    if (String(todos[i].id) === String(idCom)) return todos[i]._recordId;
  }
  return null;
}

// Edita el texto de un comentario existente.
function editarComentario(idCom, nuevoTexto) {
  var recId = buscarComRecordId(idCom);
  if (!recId) return {ok:false, error:'comentario no encontrado'};
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + recId + '.json';
  var vals = {};
  vals[FC.texto] = String(nuevoTexto || '').substring(0, 2000);
  var body = { rest_api_key: getApiKey(), values: vals };
  var resp = UrlFetchApp.fetch(url, {
    method:'put', contentType:'application/json',
    payload: JSON.stringify(body), muteHttpExceptions:true
  });
  var code = resp.getResponseCode();
  if (code >= 200 && code < 300) invalidarComCache();
  return (code >= 200 && code < 300) ? {ok:true} : {ok:false, error:'HTTP '+code+': '+resp.getContentText()};
}

// Elimina un comentario y todas sus respuestas (hilo completo).
function eliminarComentario(idCom) {
  var todos = leerTodosComentarios();
  // Recolectar el comentario y sus respuestas directas, con sus recordIds.
  var aBorrar = [];  // {id, recordId}
  for (var i=0;i<todos.length;i++) {
    var c = todos[i];
    if (String(c.id) === String(idCom) || String(c.padre_id) === String(idCom)) {
      aBorrar.push({id:c.id, recordId:c._recordId});
    }
  }
  var okCount = 0;
  for (var k=0;k<aBorrar.length;k++) {
    var recId = aBorrar[k].recordId;
    if (recId) {
      var u = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + recId + '.json';
      var r = UrlFetchApp.fetch(u, {
        method:'delete',
        contentType:'application/json',
        payload: JSON.stringify({rest_api_key: getApiKey()}),
        muteHttpExceptions:true
      });
      if (r.getResponseCode() >= 200 && r.getResponseCode() < 300) okCount++;
    }
  }
  invalidarComCache();
  return {ok: okCount > 0, eliminados: okCount};
}

// Fecha y hora actual en formato d/m/Y H:M (zona horaria de Lima).
function nowFechaHora() {
  return Utilities.formatDate(new Date(), 'America/Lima', 'd/M/yyyy HH:mm');
}

// ====== LIKES ===============================================================
// Incrementa en 1 el contador de likes de una norma. Devuelve el nuevo total.
// ====== LIKES CON IDENTIDAD (toggle like / unlike) =========================
// La lista de "quiénes dieron like" se guarda en el campo de texto "likers".
// Formato: cada entrada es  email␟nombre  y se separan con "|".
//   ej.:  juan@urp.edu.pe␟Juan Perez|ana@urp.edu.pe␟Ana Díaz
// El símbolo ␟ (U+241F) separa correo y nombre sin chocar con texto normal.
var LK_SEP   = '|';
var LK_SUBSEP = '␟';

function likersParse(txt) {                 // texto -> [{email, nombre}]
  var out = [];
  if (!txt) return out;
  var partes = String(txt).split(LK_SEP);
  for (var i=0;i<partes.length;i++) {
    var p = partes[i]; if (!p) continue;
    var kv = p.split(LK_SUBSEP);
    var em = (kv[0]||'').trim().toLowerCase();
    if (!em) continue;
    out.push({ email: em, nombre: (kv[1]||'').trim() });
  }
  return out;
}
function likersStringify(arr) {             // [{email, nombre}] -> texto
  return arr.map(function(x){ return x.email + LK_SUBSEP + (x.nombre||''); }).join(LK_SEP);
}
// Devuelve la lista pública de nombres (para mostrar "quiénes dieron like").
function likersNombres(arr) {
  return arr.map(function(x){ return x.nombre || x.email; });
}

// Alterna el like de una NORMA para un usuario (identificado por su correo).
// Si ya tenía like -> lo quita (unlike). Si no -> lo agrega (like).
function toggleLikeNorma(idApp, email, nombre) {
  email = (email||'').trim().toLowerCase();
  if (!email) return {ok:false, error:'Inicia sesión para dar me gusta'};
  var recId = buscarRecordId(idApp);
  if (!recId) return {ok:false, error:'norma no encontrada'};
  var n = null;
  var normas = obtenerNormas();
  for (var i=0;i<normas.length;i++) if (String(normas[i].id) === String(idApp)) { n = normas[i]; break; }
  var lista = likersParse(n ? n.likers : '');
  var idx = -1;
  for (var j=0;j<lista.length;j++) if (lista[j].email === email) { idx = j; break; }
  var yo;
  if (idx >= 0) { lista.splice(idx,1); yo = false; }        // unlike
  else { lista.push({email:email, nombre:(nombre||'').trim()}); yo = true; }  // like
  var nuevoTxt = likersStringify(lista);
  var nuevoCount = lista.length;
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + recId + '.json';
  var vals = {};
  vals[F.likes]  = String(nuevoCount);
  vals[F.likers] = nuevoTxt;
  var body = { rest_api_key: getApiKey(), values: vals };
  var resp = UrlFetchApp.fetch(url, {
    method:'put', contentType:'application/json',
    payload: JSON.stringify(body), muteHttpExceptions:true
  });
  var code = resp.getResponseCode();
  if (code >= 200 && code < 300)
    return {ok:true, likes:nuevoCount, yo:yo, nombres:likersNombres(lista)};
  return {ok:false, error:'HTTP '+code+': '+resp.getContentText()};
}

// Alterna el like de un COMENTARIO para un usuario.
function toggleLikeComentario(idCom, email, nombre) {
  email = (email||'').trim().toLowerCase();
  if (!email) return {ok:false, error:'Inicia sesión para dar me gusta'};
  var todos = leerTodosComentarios();
  var recId = null, actualLikers = '';
  for (var i=0;i<todos.length;i++) {
    if (String(todos[i].id) === String(idCom)) { recId = todos[i]._recordId; actualLikers = todos[i].likers || ''; break; }
  }
  if (!recId) return {ok:false, error:'comentario no encontrado'};
  var lista = likersParse(actualLikers);
  var idx = -1;
  for (var j=0;j<lista.length;j++) if (lista[j].email === email) { idx = j; break; }
  var yo;
  if (idx >= 0) { lista.splice(idx,1); yo = false; }
  else { lista.push({email:email, nombre:(nombre||'').trim()}); yo = true; }
  var nuevoTxt = likersStringify(lista);
  var nuevoCount = lista.length;
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + recId + '.json';
  var vals = {};
  vals[FC.likes]  = String(nuevoCount);
  vals[FC.likers] = nuevoTxt;
  var body = { rest_api_key: getApiKey(), values: vals };
  var resp = UrlFetchApp.fetch(url, {
    method:'put', contentType:'application/json',
    payload: JSON.stringify(body), muteHttpExceptions:true
  });
  var code = resp.getResponseCode();
  if (code >= 200 && code < 300) { invalidarComCache();
    return {ok:true, likes:nuevoCount, yo:yo, nombres:likersNombres(lista)}; }
  return {ok:false, error:'HTTP '+code+': '+resp.getContentText()};
}

// ====== CLASIFICACIÓN POR DIMENSIONES (etapa 1) =============================
// Lee todas las filas de una tabla de QuintaDB (paginando de 20 en 20).
var LEER_ESTRICTO = false;   // en la captura se activa: mejor no capturar que duplicar
function leerTablaCompleta(entityId) {
  var filas = [];
  var page = 1;
  while (page <= 400) {
    if (page === 400 && LEER_ESTRICTO) throw new Error('La tabla es demasiado grande para leerla completa');
    var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/entity/' + entityId
            + '.json?rest_api_key=' + encodeURIComponent(getApiKey()) + '&page=' + page;
    var data = null;
    // Si QuintaDB falla en una página, se reintenta: una lectura incompleta provocaría duplicados.
    for (var intento = 0; intento < 3 && !data; intento++) {
      if (intento) Utilities.sleep(1500 * intento);
      var resp = UrlFetchApp.fetch(url, {method:'get', muteHttpExceptions:true});
      if (resp.getResponseCode() === 200) { try { data = JSON.parse(resp.getContentText()); } catch(ex){ data = null; } }
    }
    if (!data) { if (LEER_ESTRICTO) throw new Error('QuintaDB no respondió al leer la tabla (página ' + page + ')'); break; }
    if (!data.records || !data.records.length) break;
    for (var i=0;i<data.records.length;i++) filas.push(data.records[i]);
    if (data.records.length < 20) break;
    page++;
  }
  return filas;
}

// Texto de un campo de relación: QuintaDB puede devolver el id del registro
// enlazado (o una lista de ids) en lugar del texto. Se traduce con 'mapa'.
function relTexto(rec, fid, mapa) {
  var v = rec.values ? rec.values[fid] : '';
  var ids = [];
  if (Array.isArray(v)) ids = v;
  else if (v) ids = [v];
  if (rec.rel_values && rec.rel_values[fid]) {
    var rv = rec.rel_values[fid];
    ids = ids.concat(Array.isArray(rv) ? rv : [rv]);
  }
  for (var i=0;i<ids.length;i++) {
    var k = String(ids[i]);
    if (mapa[k]) return mapa[k];
  }
  return (typeof v === 'string' && !/^[A-Za-z0-9_-]{22}$/.test(v)) ? v : '';
}

// Antepone el código solo si el nombre no lo trae ya (ej.: "E03.01 Licenciamiento").
function conCodigo(cod, nom) {
  if (!cod || nom.indexOf(cod) === 0) return nom;
  return cod + ' ' + nom;
}

function limpiarTxt(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

// Devuelve el catálogo completo: ejes -> dimensiones -> subdimensiones.
// Se guarda 10 minutos en caché; con fresco=true se vuelve a leer.
function obtenerCatalogoDimensiones(fresco) {
  var cache = CacheService.getScriptCache();
  var KEY = 'catalogo_dims_v1';
  if (!fresco) {
    var c = cache.get(KEY);
    if (c) { try { return JSON.parse(c); } catch(e){} }
  }

  var porEje = {};   // codEje -> { dimNombre -> {dimension, nota, orden, subdimensiones:[]} }
  function agregar(codEje, dim, nota, orden, sub, codigo) {
    if (!dim || !sub) return;
    if (!porEje[codEje]) porEje[codEje] = {};
    var d = porEje[codEje][dim];
    if (!d) d = porEje[codEje][dim] = { dimension: dim, nota: nota || '', orden: orden, subdimensiones: [] };
    for (var i=0;i<d.subdimensiones.length;i++) if (d.subdimensiones[i].nombre === sub) return;
    d.subdimensiones.push({ codigo: codigo || '', nombre: sub, orden: orden });
    if (orden < d.orden) d.orden = orden;
  }

  // 1) Ejes propios del catálogo (PESTEL, tipo, emisor, ISO, alcance)
  var cat = leerTablaCompleta(ENTITY_CAT);
  for (var i=0;i<cat.length;i++) {
    var v = cat[i].values || {};
    if (String(v[FCAT.estado] || 'Vigente') === 'Inactivo') continue;
    agregar(String(v[FCAT.codEje] || '').trim(), String(v[FCAT.dimension] || '').trim(),
            v[FCAT.nota], parseInt(v[FCAT.orden], 10) || 999,
            String(v[FCAT.subdim] || '').trim(), String(v[FCAT.codigo] || '').trim());
  }

  // 2) Proceso afectado: Proceso nivel 0 -> Proceso nivel 1 (Mapa de Procesos)
  var p0 = leerTablaCompleta(ENTITY_PROC0), mapa0 = {}, orden0 = {};
  for (var a=0;a<p0.length;a++) {
    var v0 = p0[a].values || {};
    var nom0 = limpiarTxt(v0[FPROC0.nombre]);
    var cod0 = limpiarTxt(v0[FPROC0.codigo]);
    if (!nom0) continue;
    mapa0[p0[a].id] = conCodigo(cod0, nom0);
    orden0[mapa0[p0[a].id]] = a + 1;
  }
  var p1 = leerTablaCompleta(ENTITY_PROC1);
  for (var b=0;b<p1.length;b++) {
    var v1 = p1[b].values || {};
    var nom1 = limpiarTxt(v1[FPROC1.nombre]);
    var cod1 = limpiarTxt(v1[FPROC1.codigo]);
    var padre = relTexto(p1[b], FPROC1.nivel0, mapa0) || 'Sin proceso nivel 0';
    if (nom1) agregar('PRO', padre, '', orden0[padre] || 999, conCodigo(cod1, nom1), cod1);
  }

  // 3) Factor crítico de éxito: FCE -> KPI (de la MPC; se quita el valor "= ...")
  var mpc = leerTablaCompleta(ENTITY_MPC);
  for (var m=0;m<mpc.length;m++) {
    var vm = mpc[m].values || {};
    var fce = limpiarTxt(vm[FMPC.fce]);
    var kpi = limpiarTxt(vm[FMPC.kpi]).split('=')[0].trim();
    if (fce && kpi) agregar('FCE', fce, '', m + 1, kpi, '');
  }

  // Armar la salida ordenada
  var ejes = EJES_CLASIF.map(function(e){
    var dims = porEje[e.codigo] || {};
    var lista = Object.keys(dims).map(function(k){ return dims[k]; });
    lista.sort(function(x,y){ return x.orden - y.orden; });
    lista.forEach(function(d){ d.subdimensiones.sort(function(x,y){ return x.orden - y.orden; }); });
    return { codigo: e.codigo, campo: e.campo, eje: e.eje, fuente: e.fuente, dimensiones: lista };
  });
  var out = { ok: true, ejes: ejes, separador: SEP_CLASIF,
              generado: Utilities.formatDate(new Date(), 'America/Lima', 'd/M/yyyy HH:mm') };
  try { cache.put(KEY, JSON.stringify(out), 600); } catch(e){}
  return out;
}

// Guarda la clasificación de una noticia. d = { id, pestel, tipo, emisor,
// proceso, fce, iso, alcance, estado, justificacion, por }.
// Cada eje se guarda como "Dimensión › Subdimensión". Avisa (sin bloquear) si
// algún valor no está en el catálogo vigente.
function guardarClasificacion(d) {
  if (!d || !d.id) return {ok:false, error:'falta el id de la noticia'};
  var recId = buscarRecordId(d.id);
  if (!recId) return {ok:false, error:'noticia no encontrada'};

  var cat = obtenerCatalogoDimensiones(false);
  var validos = {};
  (cat.ejes || []).forEach(function(e){
    validos[e.campo] = {};
    e.dimensiones.forEach(function(dm){
      dm.subdimensiones.forEach(function(s){ validos[e.campo][dm.dimension + SEP_CLASIF + s.nombre] = true; });
    });
  });

  var vals = {}, avisos = [];
  EJES_CLASIF.forEach(function(e){
    if (d[e.campo] === undefined) return;
    var valor = String(d[e.campo] || '').trim();
    if (valor && validos[e.campo] && !validos[e.campo][valor]) avisos.push(e.eje + ': "' + valor + '" no está en el catálogo vigente');
    vals[F['clas_' + e.campo]] = valor;
  });
  vals[F.clas_estado] = d.estado || 'Aprobada';
  if (d.justificacion !== undefined) vals[F.clas_justif] = String(d.justificacion || '');
  vals[F.clas_por]    = String(d.por || '');
  vals[F.clas_fecha]  = Utilities.formatDate(new Date(), 'America/Lima', 'd/M/yyyy HH:mm');

  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + recId + '.json';
  var resp = UrlFetchApp.fetch(url, {
    method:'put', contentType:'application/json',
    payload: JSON.stringify({ rest_api_key: getApiKey(), values: vals }), muteHttpExceptions:true
  });
  var code = resp.getResponseCode();
  if (code >= 200 && code < 300) return {ok:true, avisos: avisos};
  return {ok:false, error:'HTTP '+code+': '+resp.getContentText()};
}

// ====== URPITO (etapa 2) =====================================================
// Contexto que el VISOR envía a Urpito: catálogo de ejes, FODA y MPC.
// Caché de 10 minutos; se invalida cuando se crea un registro nuevo.
function obtenerContextoUrpito(fresco) {
  var cache = CacheService.getScriptCache();
  var KEY = 'contexto_urpito_v1';
  if (!fresco) {
    var c = cache.get(KEY);
    if (c) { try { return JSON.parse(c); } catch(e){} }
  }
  var cat = obtenerCatalogoDimensiones(fresco);
  var ejes = (cat.ejes || []).map(function(e){
    return { campo: e.campo, eje: e.eje, dimensiones: e.dimensiones.map(function(d){
      return { dimension: d.dimension, nota: d.nota || '',
               subdimensiones: d.subdimensiones.map(function(s){ return s.nombre; }) };
    }) };
  });
  function leerFoda(tipo) {
    var cfg = FODA[tipo];
    return leerTablaCompleta(cfg.entity).map(function(r){
      var v = r.values || {};
      return { codigo: limpiarTxt(v[cfg.codigo]).toUpperCase(), texto: limpiarTxt(v[cfg.texto]) };
    }).filter(function(x){ return x.codigo && x.texto; })
      .sort(function(a,b){ return numCodigo(a.codigo) - numCodigo(b.codigo); });
  }
  var mpc = leerTablaCompleta(ENTITY_MPC).map(function(r){
    var v = r.values || {};
    return { fce: limpiarTxt(v[FMPC.fce]), kpi: limpiarTxt(v[FMPC.kpi]).split('=')[0].trim(),
             competidor: limpiarTxt(v[FMPC_ALTA.competidor]) };
  }).filter(function(m){ return m.fce; });
  var out = { ok: true, urpito: URPITO_URL, ejes: ejes,
              amenazas: leerFoda('amenaza'), oportunidades: leerFoda('oportunidad'),
              debilidades: leerFoda('debilidad'), mpc: mpc,
              generado: Utilities.formatDate(new Date(), 'America/Lima', 'd/M/yyyy HH:mm') };
  try { cache.put(KEY, JSON.stringify(out), 600); } catch(e){}
  return out;
}

function numCodigo(cod) { return parseInt(String(cod).replace(/\D/g, ''), 10) || 0; }

// Crea un registro en cualquier tabla (form-urlencoded, como guardarNorma).
function crearRegistroQuinta(entityId, vals) {
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes.json';
  var formData = 'rest_api_key=' + encodeURIComponent(getApiKey()) + '&entity_id=' + encodeURIComponent(entityId);
  for (var fid in vals) formData += '&values[' + encodeURIComponent(fid) + ']=' + encodeURIComponent(vals[fid]);
  var resp = UrlFetchApp.fetch(url, { method:'post', contentType:'application/x-www-form-urlencoded',
                                      payload: formData, muteHttpExceptions:true });
  var code = resp.getResponseCode();
  return (code >= 200 && code < 300) ? {ok:true} : {ok:false, error:'HTTP '+code+': '+resp.getContentText()};
}

// Clave interna del nivel de riesgo (la misma que usa el VISOR).
function claveRiesgo(idx) {
  if (!idx) return 'ninguno';
  if (idx >= 13) return 'critico';
  if (idx >= 8) return 'inminente';
  if (idx >= 4) return 'intermedio';
  return 'bajo';
}
function etiquetaNivel(tipo, idx) {
  if (!idx) return '';
  if (tipo === 'riesgo') return { critico:'Riesgo Critico', inminente:'Riesgo Inminente', intermedio:'Riesgo Intermedio', bajo:'Riesgo Bajo' }[claveRiesgo(idx)];
  if (idx >= 10) return 'Oportunidad Muy Alta';
  if (idx >= 7) return 'Oportunidad Alta';
  if (idx >= 4) return 'Oportunidad Media';
  return 'Oportunidad Baja';
}

// Guarda lo que el administrador aprobó del análisis de Urpito.
// a = { id, por, justificacion,
//       clasificacion: { pestel:'Dim › Sub', ... },
//       estrategica: { tipo:'riesgo'|'oportunidad'|'informativa', probabilidad, impacto,
//                      descripcion, actores:[...], accion_recomendada } (opcional),
//       foda_existentes: ['A18','O22'],
//       foda_nuevos: [{ tipo:'amenaza'|'oportunidad'|'debilidad', texto }],
//       mpc: { fce, kpi, competidor, nivel_competidor, que_implemento, ... } o null }
function aprobarAnalisisUrpito(a) {
  if (!a || !a.id) return {ok:false, error:'falta el id de la noticia'};
  var recId = buscarRecordId(a.id);
  if (!recId) return {ok:false, error:'noticia no encontrada'};
  var avisos = [], creados = { foda: [], mpc: false };
  var enlace = PORTAL_PUBLIC_URL + '?abrir=' + encodeURIComponent(a.id);
  var noticia = {};
  try { noticia = obtenerNormas().filter(function(n){ return String(n.id) === String(a.id); })[0] || {}; } catch(e){}
  var titulo = noticia.titulo || '';
  var evidencia = 'Detectado en el VISOR: «' + titulo + '» — ' + enlace;

  // 1) Amenazas, oportunidades o debilidades NUEVAS (solo si el admin las marcó)
  var nuevos = Array.isArray(a.foda_nuevos) ? a.foda_nuevos : [];
  if (nuevos.length) {
    var existentesPorTipo = {};
    nuevos.forEach(function(n){
      var cfg = FODA[n.tipo];
      var texto = String(n.texto || '').trim();
      if (!cfg || !texto) return;
      if (!existentesPorTipo[n.tipo]) {
        existentesPorTipo[n.tipo] = leerTablaCompleta(cfg.entity).map(function(r){
          return numCodigo(limpiarTxt((r.values || {})[cfg.codigo]));
        });
      }
      var siguiente = Math.max.apply(null, [0].concat(existentesPorTipo[n.tipo])) + 1;
      var codigo = cfg.prefijo + siguiente;
      var vals = {};
      vals[cfg.codigo] = codigo;
      vals[cfg.texto] = codigo + ': ' + texto.replace(/^[AOD]\d+:\s*/i, '');
      vals[cfg.evidencia] = evidencia;
      var r = crearRegistroQuinta(cfg.entity, vals);
      if (r.ok) { creados.foda.push(codigo); existentesPorTipo[n.tipo].push(siguiente); }
      else avisos.push('No se pudo crear ' + n.tipo + ' «' + texto.slice(0, 60) + '»: ' + r.error);
    });
  }

  // 2) Registro MPC (solo si el admin lo marcó)
  if (a.mpc && a.mpc.fce) {
    var m = a.mpc, vm = {};
    vm[FMPC_ALTA.evaluador]  = String(a.por || '');
    vm[FMPC_ALTA.cargo]      = 'Administrador del VISOR (propuesta de Urpito aprobada)';
    vm[FMPC_ALTA.fce]        = String(m.fce || '');
    vm[FMPC_ALTA.kpi]        = String(m.kpi || '');
    vm[FMPC_ALTA.competidor] = String(m.competidor || '');
    if (m.nivel_competidor) vm[FMPC_ALTA.nivel] = String(m.nivel_competidor);
    vm[FMPC_ALTA.implemento] = String(m.que_implemento || '') + '\n\nFuente: ' + evidencia;
    vm[FMPC_ALTA.deberia]    = String(m.que_deberia_implementar || '');
    vm[FMPC_ALTA.proyecta]   = String(m.amenaza_proyectada || 'no se cuenta con esta información');
    vm[FMPC_ALTA.respuesta]  = String(m.respuesta_planificada || 'no se cuenta con esta información');
    var rm = crearRegistroQuinta(ENTITY_MPC, vm);
    if (rm.ok) creados.mpc = true; else avisos.push('No se pudo crear el registro MPC: ' + rm.error);
  }

  // 3) La noticia: clasificación, códigos FODA y, si vino, riesgo/oportunidad
  var vals = {};
  var cl = a.clasificacion || {};
  EJES_CLASIF.forEach(function(e){ if (cl[e.campo] !== undefined) vals[F['clas_' + e.campo]] = String(cl[e.campo] || ''); });
  var codigos = (Array.isArray(a.foda_existentes) ? a.foda_existentes : []).concat(creados.foda)
    .map(function(x){ return String(x).toUpperCase().trim(); }).filter(Boolean);
  vals[F.clas_foda]   = codigos.join(' | ');
  vals[F.clas_estado] = 'Aprobada';
  vals[F.clas_justif] = String(a.justificacion || '');
  vals[F.clas_por]    = String(a.por || '');
  vals[F.clas_fecha]  = Utilities.formatDate(new Date(), 'America/Lima', 'd/M/yyyy HH:mm');
  if (a.estrategica) {
    var t = String(a.estrategica.tipo || 'informativa');
    var p = parseInt(a.estrategica.probabilidad, 10) || 0, i = parseInt(a.estrategica.impacto, 10) || 0;
    if (t !== 'riesgo' && t !== 'oportunidad') { t = ''; p = 0; i = 0; }
    var idx = p * i;
    vals[F.tipo_ro]      = t;
    vals[F.probabilidad] = p ? String(p) : '';
    vals[F.impacto]      = i ? String(i) : '';
    vals[F.indice_ro]    = idx ? String(idx) : '';
    vals[F.nivel_ro]     = t ? etiquetaNivel(t, idx) : '';
    vals[F.riesgo]       = t === 'riesgo' ? claveRiesgo(idx) : 'ninguno';
    // Descripción, actores y acción recomendada: los mismos campos del formulario
    // «¿Qué vas a registrar?». Si queda informativa, no se borra lo que ya había.
    if (t) {
      var rd = noticia.riesgoDetalle || {};
      if (a.estrategica.descripcion !== undefined) rd.conflicto = String(a.estrategica.descripcion || '');
      if (a.estrategica.actores !== undefined) rd.focos = (a.estrategica.actores || []).map(String).filter(Boolean);
      if (a.estrategica.accion_recomendada !== undefined) rd.acrecom = String(a.estrategica.accion_recomendada || '');
      vals[F.riesgoDetalle_json] = JSON.stringify(rd);
    }
  }
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + recId + '.json';
  var resp = UrlFetchApp.fetch(url, { method:'put', contentType:'application/json',
    payload: JSON.stringify({ rest_api_key: getApiKey(), values: vals }), muteHttpExceptions:true });
  var code = resp.getResponseCode();
  if (creados.foda.length || creados.mpc) { try { CacheService.getScriptCache().remove('contexto_urpito_v1'); } catch(e){} }
  if (code >= 200 && code < 300) return { ok:true, creados: creados, foda: codigos, avisos: avisos, fecha: vals[F.clas_fecha] };
  return { ok:false, error:'HTTP '+code+': '+resp.getContentText(), creados: creados, avisos: avisos };
}

// Prueba manual desde el editor de Apps Script: muestra el catálogo en el registro.
function _test_catalogo() {
  var c = obtenerCatalogoDimensiones(true);
  c.ejes.forEach(function(e){
    var n = 0; e.dimensiones.forEach(function(d){ n += d.subdimensiones.length; });
    Logger.log(e.eje + ': ' + e.dimensiones.length + ' dimensiones, ' + n + ' subdimensiones');
  });
}

// ====== VIGILANCIA AUTOMÁTICA ===============================================
// Cada hora (disparador instalado con instalarCapturaAutomatica) se leen los
// feeds RSS de las fuentes activas. Lo nuevo entra a la Bandeja de entrada como
// «Pendiente», sin duplicados, y Urpito indica si es relevante para la Facultad.
// Nada se publica en el VISOR hasta que el administrador lo decide.

function actualizarRegistroQuinta(recId, vals) {
  var url = QUINTA_BASE + '/apps/' + APP_ID + '/dtypes/' + recId + '.json';
  var resp = UrlFetchApp.fetch(url, { method:'put', contentType:'application/json',
    payload: JSON.stringify({ rest_api_key: getApiKey(), values: vals }), muteHttpExceptions:true });
  var code = resp.getResponseCode();
  return (code >= 200 && code < 300) ? {ok:true} : {ok:false, error:'HTTP '+code+': '+resp.getContentText()};
}

// Texto plano a partir de un fragmento de XML/HTML de un feed.
function textoDeFeed(s) {
  s = String(s || '');
  var cd = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  if (cd) s = cd[1];
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  // Si el HTML viene escapado (&lt;p&gt;), se desescapa primero.
  if (/&lt;\/?[a-z]/i.test(s)) s = decodificarEntidades(s);
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n').replace(/<[^>]+>/g, ' ');
  s = decodificarEntidades(s);
  if (/&(quot|amp|lt|gt|apos|nbsp|#\d+);/.test(s)) s = decodificarEntidades(s);   // doble codificación (Google Alerts)
  return s.replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function decodificarEntidades(s) {
  return String(s)
    .replace(/&#(\d+);/g, function(m, n){ return String.fromCharCode(parseInt(n, 10)); })
    .replace(/&#x([0-9a-f]+);/gi, function(m, n){ return String.fromCharCode(parseInt(n, 16)); })
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&(ldquo|rdquo|lsquo|rsquo|laquo|raquo|hellip|ndash|mdash|ordm|ordf|deg|iexcl|iquest|[aeiouAEIOU]acute|[nN]tilde|[uU]uml);/g, function(m, n){
      var t = { ldquo:'“', rdquo:'”', lsquo:'‘', rsquo:'’', laquo:'«', raquo:'»', hellip:'…', ndash:'–', mdash:'—', ordm:'º', ordf:'ª',
                deg:'°', iexcl:'¡', iquest:'¿', ntilde:'ñ', Ntilde:'Ñ', uuml:'ü', Uuml:'Ü' }[n];
      if (t) return t;
      var base = { a:'á', e:'é', i:'í', o:'ó', u:'ú', A:'Á', E:'É', I:'Í', O:'Ó', U:'Ú' }[n.charAt(0)];
      return base || m;
    })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function etiquetaFeed(bloque, nombres) {
  for (var i = 0; i < nombres.length; i++) {
    var re = new RegExp('<' + nombres[i] + '(\\s[^>]*)?>([\\s\\S]*?)</' + nombres[i] + '>', 'i');
    var m = bloque.match(re);
    if (m && m[2].trim()) return m[2];
  }
  return '';
}

// Lee un feed RSS 2.0 o Atom. Devuelve [{titulo, enlace, guid, fecha(Date|null), texto, medio}].
function leerFeed(xml) {
  xml = String(xml || '');
  var items = [];
  var bloques = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  bloques.forEach(function(b){
    var titulo = textoDeFeed(etiquetaFeed(b, ['title']));
    var enlace = textoDeFeed(etiquetaFeed(b, ['link']));
    if (!enlace) {   // Atom: <link href="..."/>
      var ma = b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) || b.match(/<link[^>]*href=["']([^"']+)["']/i);
      if (ma) enlace = decodificarEntidades(ma[1]);
    }
    var guid = textoDeFeed(etiquetaFeed(b, ['guid', 'id']));
    var fTxt = textoDeFeed(etiquetaFeed(b, ['pubDate', 'published', 'updated', 'dc:date']));
    var fecha = fTxt ? new Date(fTxt) : null;
    if (fecha && isNaN(fecha.getTime())) fecha = null;
    var texto = textoDeFeed(etiquetaFeed(b, ['content:encoded', 'description', 'summary', 'content']));
    var medio = textoDeFeed(etiquetaFeed(b, ['source', 'dc:creator', 'author']));
    var medioUrl = decodificarEntidades((b.match(/<source[^>]*url=["']([^"']+)["']/i) || [])[1] || '');
    // Google Alerts envuelve el enlace real en google.com/url?q=...
    var real = enlace.match(/^https?:\/\/(www\.)?google\.[a-z.]+\/url\?(?:.*&)?(?:q|url)=([^&]+)/i);
    if (real) { try { enlace = decodeURIComponent(real[2]); } catch (e) {} }
    // Google Noticias agrega « - Medio» al final del título y repite título y medio en el texto.
    if (medio && titulo.slice(-(medio.length + 3)) === ' - ' + medio) titulo = titulo.slice(0, -(medio.length + 3)).trim();
    if (titulo && texto.replace(/\s+/g, ' ').indexOf(titulo) === 0 && texto.length <= titulo.length + medio.length + 5) texto = '';
    if (titulo || enlace) items.push({ titulo: titulo, enlace: enlace, guid: guid, fecha: fecha, texto: texto, medio: medio, medioUrl: medioUrl });
  });
  return items;
}

// Clave para no capturar dos veces lo mismo.
function claveEnlace(url) {
  var u = String(url || '').trim().toLowerCase();
  u = u.replace(/^https?:\/\/(www\.|m\.)?/, '').replace(/[?&](oc|utm_[a-z]+|fbclid|ref|rdid)=[^&#]*/g, '')
       .replace(/[?&]+$/, '').replace(/\/+$/, '').replace(/#.*$/, '');
  return u;
}

// ---- gob.pe: secciones «Normas y documentos» (no tienen RSS; se lee la página) ----
// Todas las entidades en gob.pe tienen la misma estructura:
//   /institucion/ENTIDAD/normas-y-documentos  → portada que agrupa las dos listas:
//   /institucion/ENTIDAD/normas-legales         (resoluciones, decretos, directivas…)
//   /institucion/ENTIDAD/informes-publicaciones (informes, documentos de gestión…)
// Cada publicación es un <li class="hover:bg-gray-70 …"> con el título enlazado, el sumilla
// en <div id="p-filter-item-…"> y la fecha en <time datetime="AAAA-MM-DD …">.
function esGobPe(url) {
  return /^https?:\/\/(www\.)?gob\.pe\/institucion\/[^\/?#]+\/(normas-y-documentos|normas-legales|informes-publicaciones|noticias)/i.test(String(url || ''));
}
function seccionesGobPe(url) {
  var m = String(url).match(/^https?:\/\/(?:www\.)?gob\.pe\/institucion\/([^\/?#]+)\/([a-z-]+)/i);
  var base = 'https://www.gob.pe/institucion/' + m[1] + '/';
  if (/^normas-y-documentos$/i.test(m[2])) return [base + 'normas-legales', base + 'informes-publicaciones'];
  return [base + m[2].toLowerCase()];
}
function leerGobPe(url) {
  var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true,
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
               'Accept': 'text/html', 'Accept-Language': 'es-PE,es;q=0.9' } });
  var code = resp.getResponseCode();
  if (code !== 200) throw new Error('gob.pe respondió ' + code);
  return leerHtmlGobPe(resp.getContentText(), url);
}
// Las «Noticias» de gob.pe usan tarjetas (div.card) en lugar de la lista de normas.
function leerHtmlGobPeNoticias(html) {
  var items = [], vistos = {};
  var partes = String(html || '').split(/<div[^>]*class="card border relative bg-white[^"]*"[^>]*>/i);
  partes.shift();
  partes.forEach(function(b){
    var ma = b.match(/<h3[^>]*>\s*<a[^>]*href="((?:https?:\/\/www\.gob\.pe)?\/institucion\/[^"\/]+\/noticias\/\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!ma) return;
    var enlace = decodificarEntidades(ma[1]);
    if (enlace.charAt(0) === '/') enlace = 'https://www.gob.pe' + enlace;
    if (vistos[enlace]) return;
    vistos[enlace] = 1;
    var ms = b.match(/<div[^>]*class="[^"]*flex-1 mb-6[^"]*"[^>]*>\s*<div[^>]*>([\s\S]*?)<\/div>/i);
    var mf = b.match(/<time[^>]*datetime="(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?/i);
    var fecha = mf ? new Date(Number(mf[1]), Number(mf[2]) - 1, Number(mf[3]), Number(mf[4] || 12), Number(mf[5] || 0), 0) : null;
    items.push({ titulo: textoDeFeed(ma[2]), enlace: enlace, guid: enlace, fecha: fecha,
                 texto: ms ? textoDeFeed(ms[1]) : '', medio: 'Noticias' });
  });
  return items;
}
function leerHtmlGobPe(html, url) {
  if (/\/noticias(\/|\?|$)/.test(url) && !/\/noticias\/\d+/.test(url)) return leerHtmlGobPeNoticias(html);
  var ruta = /informes-publicaciones/.test(url) ? 'informes-publicaciones' : (/\/noticias/.test(url) ? 'noticias' : 'normas-legales');
  var seccion = { 'informes-publicaciones': 'Informes y publicaciones', 'noticias': 'Noticias', 'normas-legales': 'Normas legales' }[ruta];
  var items = [];
  var partes = String(html || '').split(/<li[^>]*class="[^"]*hover:bg-gray-70[^"]*"[^>]*>/i);
  partes.shift();
  partes.forEach(function(b){
    b = b.split(/<\/li>/i)[0];
    var ma = b.match(new RegExp('<a[^>]*href="((?:https?://www\\.gob\\.pe)?/institucion/[^"/]+/' + ruta + '/\\d+[^"]*)"[^>]*>([\\s\\S]*?)</a>', 'i'));
    if (!ma) return;
    var enlace = decodificarEntidades(ma[1]);
    if (enlace.charAt(0) === '/') enlace = 'https://www.gob.pe' + enlace;
    var titulo = textoDeFeed(ma[2]);
    var mt = b.match(/<div[^>]*id="p-filter-item-[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    var sumilla = mt ? textoDeFeed(mt[1]) : '';
    var mf = b.match(/<time[^>]*datetime="(\d{4})-(\d{2})-(\d{2})/i);
    var fecha = mf ? new Date(Number(mf[1]), Number(mf[2]) - 1, Number(mf[3]), 12, 0, 0) : null;
    var md = b.match(/<a[^>]*href="([^"]+)"[^>]*class="[^"]*download|<a[^>]*class="[^"]*download[^"]*"[^>]*href="([^"]+)"/i);
    var doc = md ? decodificarEntidades(md[1] || md[2]) : '';
    var texto = sumilla + (doc ? '\n\nDocumento: ' + doc : '');
    items.push({ titulo: titulo, enlace: enlace, guid: enlace, fecha: fecha, texto: texto, medio: seccion });
  });
  return items;
}

function listarFuentes() {
  var lista = leerTablaCompleta(ENTITY_FUENTES).map(function(r){
    var v = r.values || {};
    return { recordId: r.id, nombre: limpiarTxt(v[FFUE.nombre]), feed: String(v[FFUE.feed] || '').trim(),
             tipo: limpiarTxt(v[FFUE.tipo]), activa: !/^(no|false|0)$/i.test(String(v[FFUE.activa] || 'Sí').trim()),
             ultima: limpiarTxt(v[FFUE.ultima]), resultado: limpiarTxt(v[FFUE.resultado]) };
  }).filter(function(f){ return f.feed || f.nombre; });
  return { ok: true, fuentes: lista };
}

function guardarFuente(f) {
  if (!f) return {ok:false, error:'faltan datos'};
  var vals = {};
  if (f.nombre !== undefined) vals[FFUE.nombre] = String(f.nombre || '').trim();
  if (f.feed !== undefined) {
    var feed = String(f.feed || '').trim();
    if (feed && !/^https?:\/\//i.test(feed)) return {ok:false, error:'El enlace del feed debe empezar con https://'};
    vals[FFUE.feed] = feed;
  }
  if (f.tipo !== undefined) vals[FFUE.tipo] = String(f.tipo || '').trim();
  if (f.activa !== undefined) vals[FFUE.activa] = f.activa ? 'Sí' : 'No';
  if (f.recordId) return actualizarRegistroQuinta(f.recordId, vals);
  if (!vals[FFUE.feed] || !vals[FFUE.nombre]) return {ok:false, error:'Complete el nombre y el enlace del feed'};
  if (f.activa === undefined) vals[FFUE.activa] = 'Sí';
  return crearRegistroQuinta(ENTITY_FUENTES, vals);
}

function leerBandeja() {
  return leerTablaCompleta(ENTITY_BANDEJA).map(function(r){
    var v = r.values || {};
    return { recordId: r.id, titulo: limpiarTxt(v[FBAN.titulo]), enlace: String(v[FBAN.enlace] || '').trim(),
             fuente: limpiarTxt(v[FBAN.fuente]), fecha: limpiarTxt(v[FBAN.fecha]), texto: String(v[FBAN.texto] || ''),
             estado: limpiarTxt(v[FBAN.estado]) || 'Pendiente', relevancia: limpiarTxt(v[FBAN.relevancia]) || 'Sin evaluar',
             motivo: limpiarTxt(v[FBAN.motivo]), sugerido: limpiarTxt(v[FBAN.sugerido]),
             capturada: limpiarTxt(v[FBAN.capturada]), revisado: limpiarTxt(v[FBAN.revisado]), noticia: limpiarTxt(v[FBAN.noticia]),
             puntaje: (function(){ try { return JSON.parse(v[FBAN_PUNTAJE] || 'null'); } catch (e) { return null; } })() };
  });
}

// Lo pendiente, ordenado: primero lo más relevante y lo más reciente.
function listarBandeja() {
  var todo = leerBandeja();
  var peso = { 'Alta':0, 'Media':1, 'Sin evaluar':2, 'Baja':3, 'No relevante':4 };
  // Solo llega a la bandeja lo que Urpito ya calificó. Lo que espera su calificación no se muestra.
  var enEspera = function(x){ return x.estado === 'En espera' || (x.estado === 'Pendiente' && x.relevancia === 'Sin evaluar'); };
  var pend = todo.filter(function(x){ return x.estado === 'Pendiente' && !enEspera(x); });
  // Si una misma publicación quedó repetida, se muestra una sola vez (la calificada más recientemente).
  var unicos = {};
  pend.sort(function(a, b){ return (b.puntaje ? 1 : 0) - (a.puntaje ? 1 : 0) || fechaOrden(b.capturada) - fechaOrden(a.capturada); });
  pend = pend.filter(function(x){ var k = claveEnlace(x.enlace) || x.recordId; if (unicos[k]) return false; unicos[k] = 1; return true; });
  pend.sort(function(a, b){
    var d = (peso[a.relevancia] != null ? peso[a.relevancia] : 2) - (peso[b.relevancia] != null ? peso[b.relevancia] : 2);
    return d || (((b.puntaje && b.puntaje.total) || 0) - ((a.puntaje && a.puntaje.total) || 0)) || (fechaOrden(b.fecha) - fechaOrden(a.fecha));
  });
  pend.forEach(function(x){
    x.texto = x.texto.slice(0, 3000);
    x.confianza = /^gob\.pe ·/.test(x.fuente) ? 2 : confianzaFuente(x.enlace, '', String(x.fuente || '').replace(/^.*\(([^)]*)\)\s*$/, '$1'));
  });
  var props = PropertiesService.getScriptProperties();
  return { ok: true, pendientes: pend,
           publicadas: todo.filter(function(x){ return x.estado === 'Publicada'; }).length,
           descartadas: todo.filter(function(x){ return x.estado === 'Descartada'; }).length,
           en_espera: todo.filter(enEspera).length,
           sin_rubrica: pend.filter(function(x){ return !x.puntaje; }).length,
           ultima_captura: props.getProperty('ULTIMA_CAPTURA') || '',
           automatica: tieneDisparadorCaptura() };
}
function fechaOrden(t) {   // "d/M/yyyy HH:mm" -> número ordenable
  var m = String(t || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!m) return 0;
  return +m[3] * 1e8 + +m[2] * 1e6 + +m[1] * 1e4 + (+m[4] || 0) * 100 + (+m[5] || 0);
}

// Lee todas las fuentes activas y deja lo nuevo en la bandeja.
// ---- Índice de lo ya capturado ----
// Guarda una huella corta (10 caracteres) de cada enlace y título ya visto, en las propiedades
// del script. Así no hace falta leer toda la bandeja para no repetir capturas, y lo que Urpito
// descarta automáticamente no necesita guardarse como fila en QuintaDB.
var INDICE_MAX = 15000, INDICE_TROZO = 8000;
function huella(t) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(t), Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(d).slice(0, 10);
}
function leerIndice() {
  var props = PropertiesService.getScriptProperties(), n = Number(props.getProperty('IDX_N') || 0), txt = '';
  for (var i = 0; i < n; i++) txt += (props.getProperty('IDX_' + i) || '');
  return txt ? txt.split(',').filter(Boolean) : [];
}
function guardarIndice(lista) {
  var props = PropertiesService.getScriptProperties();
  lista = lista.slice(-INDICE_MAX);
  var txt = lista.join(','), trozos = [];
  for (var i = 0; i < txt.length; i += INDICE_TROZO) trozos.push(txt.slice(i, i + INDICE_TROZO));
  var viejo = Number(props.getProperty('IDX_N') || 0), v = { IDX_N: String(trozos.length) };
  trozos.forEach(function(t, k){ v['IDX_' + k] = t; });
  props.setProperties(v);
  for (var j = trozos.length; j < viejo; j++) props.deleteProperty('IDX_' + j);
}
// Construye el índice desde la bandeja (solo la primera vez o si se borra).
function reconstruirIndice() {
  var claves = {};
  LEER_ESTRICTO = true;
  try {
    leerBandeja().forEach(function(x){
      claves[huella(claveEnlace(x.enlace))] = 1;
      var kt = claveTituloCaptura(x.titulo); if (kt) claves[huella(kt)] = 1;
    });
  } finally { LEER_ESTRICTO = false; }
  var lista = Object.keys(claves);
  guardarIndice(lista);
  return lista;
}
function claveTituloCaptura(t) {
  t = String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return t.length >= 20 ? 't:' + t : '';
}

function capturarFuentes() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return {ok:false, error:'Ya hay una captura en curso. Intente en unos minutos.'};
  try {
    var ahora = new Date();
    var hoyTxt = Utilities.formatDate(ahora, 'America/Lima', 'd/M/yyyy HH:mm');
    var limite = ahora.getTime() - CAPTURA_DIAS_MAX * 86400000;
    var vistos = {};
    // Se evita repetir por enlace y también por título (la misma norma puede llegar
    // desde gob.pe y desde Google Noticias con enlaces distintos).
    var claveTitulo = claveTituloCaptura;
    var indice = leerIndice();
    if (!indice.length) indice = reconstruirIndice();
    indice.forEach(function(h){ vistos[h] = true; });
    var visto = function(k){ return k && vistos[huella(k)]; };
    var marcar = function(k){ if (k) { var h = huella(k); if (!vistos[h]) { vistos[h] = true; indice.push(h); } } };
    // La bandeja solo se usa para reemplazar versiones menos confiables de lo pendiente.
    var bandeja = [];
    try { bandeja = leerBandeja().filter(function(x){ return x.estado === 'Pendiente' || x.estado === 'En espera'; }); } catch (e) {}
    var fuentes = listarFuentes().fuentes.filter(function(f){ return f.activa && f.feed; });
    var nuevas = [], resumen = [];
    fuentes.forEach(function(f){
      var resultado;
      try {
        var items, maximo = CAPTURA_MAX_POR_FUENTE;
        if (esGobPe(f.feed)) {
          var secciones = seccionesGobPe(f.feed);
          items = [];
          secciones.forEach(function(sec){ items = items.concat(leerGobPe(sec).slice(0, CAPTURA_MAX_POR_FUENTE)); });
          maximo = CAPTURA_MAX_POR_FUENTE * secciones.length;
          if (!items.length) throw new Error('la página de gob.pe no trae publicaciones (¿enlace correcto?)');
        } else {
          var resp = UrlFetchApp.fetch(f.feed, { muteHttpExceptions: true, followRedirects: true,
            headers: { 'User-Agent': 'Mozilla/5.0 (VISOR FI-URP)' } });
          var code = resp.getResponseCode();
          if (code !== 200) throw new Error('el feed respondió ' + code);
          items = leerFeed(resp.getContentText());
          if (!items.length) throw new Error('el feed no trae publicaciones (¿enlace correcto?)');
        }
        // Primero las fuentes oficiales, luego las confiables, y dentro de cada grupo lo más reciente.
        items.forEach(function(it, i){ it._i = i; it.confianza = esGobPe(f.feed) ? 2 : confianzaFuente(it.enlace, it.medioUrl, it.medio); });
        items.sort(function(a, b){ return (b.confianza - a.confianza) ||
          ((b.fecha ? b.fecha.getTime() : 0) - (a.fecha ? a.fecha.getTime() : 0)) || (a._i - b._i); });
        var n = 0;
        items.slice(0, maximo).forEach(function(it){
          var k = claveEnlace(it.enlace || it.guid || it.titulo);
          // Una norma que llega por Google Noticias solo trae su número (sin sumilla).
          // Se omite: las normas se leen completas desde «Normas y documentos» de gob.pe.
          if (!esGobPe(f.feed) && !String(it.texto || '').trim() &&
              /^(resoluci[oó]n|decreto|ley|directiva|acuerdo|oficio|circular)\b[^:]{0,80}\bn\.?\s*[°º]?\s*\d/i.test(it.titulo || '')) return;
          var kt = claveTitulo(it.titulo);
          if (!k || visto(k) || visto(kt)) return;
          if (it.fecha && it.fecha.getTime() < limite) return;
          marcar(k); marcar(kt);
          var titulo = it.titulo || it.texto.slice(0, 120) || '(sin título)';
          nuevas.push({
            titulo: titulo.slice(0, 300), enlace: it.enlace || it.guid,
            fuente: f.nombre + (it.medio && f.nombre.indexOf(it.medio) < 0 ? ' (' + it.medio.slice(0, 60) + ')' : ''),
            fecha: it.fecha ? Utilities.formatDate(it.fecha, 'America/Lima', 'd/M/yyyy HH:mm') : '',
            texto: it.texto.slice(0, 6000), confianza: it.confianza
          });
          n++;
        });
        resultado = n ? n + (n === 1 ? ' captura nueva' : ' capturas nuevas') : 'Sin novedades';
      } catch (e) {
        resultado = 'Error: ' + (e.message || e);
      }
      resumen.push({ fuente: f.nombre, resultado: resultado });
      actualizarRegistroQuinta(f.recordId, (function(){ var v = {}; v[FFUE.ultima] = hoyTxt; v[FFUE.resultado] = resultado; return v; })());
    });

    // La misma noticia suele llegar desde varios medios: se conserva una sola,
    // la de la fuente más confiable (oficial > medio confiable > otros).
    var dup = elegirMejorFuente(nuevas, bandeja);
    nuevas = dup.nuevas;

    // Urpito evalúa la relevancia (si falla, quedan «Sin evaluar»)
    evaluarRelevancia(nuevas);

    var creadas = 0, descartadasAuto = 0;
    nuevas.forEach(function(x){
      var v = {};
      v[FBAN.titulo] = x.titulo; v[FBAN.enlace] = x.enlace; v[FBAN.fuente] = x.fuente; v[FBAN.fecha] = x.fecha;
      v[FBAN.texto] = x.texto; v[FBAN.relevancia] = x.relevancia || 'Sin evaluar';
      if (x.puntaje) v[FBAN_PUNTAJE] = JSON.stringify(x.puntaje);
      // Lo que Urpito considera «No relevante» se guarda ya descartado: no llega a la bandeja,
      // pero queda registrado para no volver a capturarlo y para poder revisarlo en QuintaDB.
      // Solo entra a la bandeja lo que Urpito ya calificó; lo demás queda «En espera»
      // y se vuelve a pedir a Urpito en cada revisión.
      // Lo «No relevante» ya no se guarda como fila: queda solo en el índice para no volver a capturarlo.
      if (x.relevancia === 'No relevante') { descartadasAuto++; return; }
      if (!x.relevancia || x.relevancia === 'Sin evaluar') v[FBAN.estado] = 'En espera';
      else v[FBAN.estado] = 'Pendiente';
      v[FBAN.motivo] = x.motivo || ''; v[FBAN.sugerido] = x.sugerido || ''; v[FBAN.capturada] = hoyTxt;
      if (crearRegistroQuinta(ENTITY_BANDEJA, v).ok) creadas++;
    });
    guardarIndice(indice);
    var props0 = PropertiesService.getScriptProperties();
    props0.setProperty('DESCARTADAS_AUTO', String(Number(props0.getProperty('DESCARTADAS_AUTO') || 0) + descartadasAuto));
    PropertiesService.getScriptProperties().setProperty('ULTIMA_CAPTURA', hoyTxt);
    var re = { evaluadas: 0 };
    if ((new Date()).getTime() - ahora.getTime() < 180000) { try { re = reevaluarPendientes(20, true); } catch (e) {} }
    return { ok: true, nuevas: creadas, descartadas_auto: descartadasAuto, reevaluadas: re.evaluadas, reemplazadas: dup.reemplazadas, duplicadas: dup.omitidas,
             fuentes: resumen, fecha: hoyTxt };
  } finally {
    lock.releaseLock();
  }
}

// Pide a Urpito la relevancia de cada captura, por lotes.
// ---- Confianza de la fuente ----
// 2 = oficial (Estado peruano, organismos, universidades en su propio sitio)
// 1 = medio de comunicación confiable de alcance nacional
// 0 = otros (medios locales poco conocidos, redes sociales, blogs)
var DOMINIOS_OFICIALES = /(^|\.)(gob\.pe|elperuano\.pe|andina\.pe|edu\.pe|sunedu\.gob\.pe|sineace\.gob\.pe|concytec\.gob\.pe|congreso\.gob\.pe|icacit\.org\.pe|abet\.org|unesco\.org|oecd\.org|bancomundial\.org|worldbank\.org)$/i;
var DOMINIOS_CONFIABLES = /(^|\.)(rpp\.pe|elcomercio\.pe|larepublica\.pe|gestion\.pe|peru21\.pe|infobae\.com|diariocorreo\.pe|expreso\.com\.pe|canaln\.pe|tvperu\.gob\.pe|semanaeconomica\.com|americatv\.com\.pe|latina\.pe|panamericana\.pe|ojo-publico\.com|convoca\.pe|idl-reporteros\.pe|elbuho\.pe|exitosanoticias\.pe|bbc\.com|elpais\.com|cnnespanol\.cnn\.com|efe\.com|europapress\.es|forbes\.pe|universidadperu\.com|educacionalfuturo\.com)$/i;
var MEDIOS_OFICIALES = /^(plataforma del estado peruano|gob\.pe|el peruano|andina|sunedu|minedu|sineace|concytec|congreso de la rep[uú]blica|tv per[uú])/i;
var MEDIOS_CONFIABLES = /^(rpp|el comercio|la rep[uú]blica|gesti[oó]n|per[uú] ?21|infobae|diario correo|correo|expreso|canal n|semana econ[oó]mica|am[eé]rica tv|latina|panamericana|ojo p[uú]blico|convoca|idl|el b[uú]ho|exitosa|bbc|el pa[ií]s|cnn|efe|europa press|forbes)/i;
function dominioDe(url) { return (String(url || '').toLowerCase().match(/^https?:\/\/([^\/?#]+)/) || [])[1] || ''; }
function confianzaFuente(enlace, medioUrl, medio) {
  var dominios = [dominioDe(medioUrl), dominioDe(enlace)].filter(function(d){ return d && !/news\.google\.|google\.com$/.test(d); })
                 .map(function(d){ return d.replace(/^www\./, ''); });
  if (dominios.some(function(d){ return DOMINIOS_OFICIALES.test(d); }) || MEDIOS_OFICIALES.test(String(medio || '').trim())) return 2;
  if (/^universidad\b/i.test(String(medio || '').trim())) return 2;     // la universidad informando de sí misma
  if (dominios.some(function(d){ return DOMINIOS_CONFIABLES.test(d); }) || MEDIOS_CONFIABLES.test(String(medio || '').trim())) return 1;
  return 0;
}
// Palabras significativas de un título, para reconocer la misma noticia contada por distintos medios.
var PALABRAS_VACIAS = ' el la los las un una unos unas de del al en y o u a por para con sin sobre entre tras que se su sus es son fue ha han lo le les mas más ya como este esta estos estas ese esa hoy tras ante '; 
function palabrasClave(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ ]+/g, ' ')
    .split(/\s+/).filter(function(w){ return w.length > 2 && PALABRAS_VACIAS.indexOf(' ' + w + ' ') < 0; })
    .map(function(w){ return w.replace(/(es|s)$/, ''); });
}
function mismaNoticia(a, b) {
  var A = palabrasClave(a), B = palabrasClave(b);
  if (A.length < 3 || B.length < 3) return false;
  // Si ambos títulos tienen números (n.° de norma, cifras), deben coincidir: RM 715 no es RM 716.
  var nums = function(L){ return L.filter(function(w){ return /\d/.test(w); }).sort().join(' '); };
  if (nums(A) && nums(B) && nums(A) !== nums(B)) return false;
  var setB = {}; B.forEach(function(w){ setB[w] = 1; });
  var comunes = {}; A.forEach(function(w){ if (setB[w]) comunes[w] = 1; });
  var n = Object.keys(comunes).length;
  return n >= 4 && n / Math.min(A.length, B.length) >= 0.6;
}
// Deja una sola versión de cada noticia, la de la fuente más confiable.
// Si la bandeja ya tiene la noticia de una fuente menos confiable (y aún no se publicó),
// se reemplaza por la nueva versión oficial o confiable.
function elegirMejorFuente(nuevas, bandeja) {
  var orden = nuevas.slice().sort(function(a, b){ return (b.confianza || 0) - (a.confianza || 0); });
  var quedan = [], reemplazadas = 0, omitidas = 0;
  orden.forEach(function(x){
    if (quedan.some(function(q){ return mismaNoticia(q.titulo, x.titulo); })) { omitidas++; return; }
    var previa = (bandeja || []).filter(function(r){ return mismaNoticia(r.titulo, x.titulo); })[0];
    if (previa) {
      var confPrevia = confianzaFuente(previa.enlace, '', String(previa.fuente || '').replace(/^.*\(([^)]*)\)\s*$/, '$1'));
      if (/^gob\.pe ·/.test(previa.fuente || '')) confPrevia = 2;
      if ((x.confianza || 0) > confPrevia && (previa.estado === 'Pendiente' || previa.estado === 'En espera')) {
        var v = {};
        v[FBAN.titulo] = x.titulo; v[FBAN.enlace] = x.enlace; v[FBAN.fuente] = x.fuente; v[FBAN.fecha] = x.fecha;
        v[FBAN.texto] = x.texto; v[FBAN.sugerido] = '';
        actualizarRegistroQuinta(previa.recordId, v);
        reemplazadas++;
      } else omitidas++;
      return;
    }
    quedan.push(x);
  });
  return { nuevas: quedan, reemplazadas: reemplazadas, omitidas: omitidas };
}

// ---- Rúbrica de relevancia de la bandeja ----
// Cuatro criterios de 0 a 3 puntos (total de 0 a 12):
//   Alcance (Urpito) · Autoridad de la fuente (el sistema) · Vínculo con el SGOE (Urpito) · Urgencia (Urpito)
// Nivel: Alta 9-12 · Media 5-8 · Baja 2-4 · No relevante 0-1. Si el alcance es 0, siempre «No relevante».
var RUBRICA_UMBRALES = { alta: 9, media: 5, baja: 2 };
function puntajeFuente(x) {
  var c = (x.confianza != null) ? x.confianza
        : (/^gob\.pe ·/.test(x.fuente || '') ? 2 : confianzaFuente(x.enlace, '', String(x.fuente || '').replace(/^.*\(([^)]*)\)\s*$/, '$1')));
  return c === 2 ? 3 : (c === 1 ? 2 : 1);
}
function nivelPorPuntaje(p) {
  if (!p.alcance) return 'No relevante';
  if (p.total >= RUBRICA_UMBRALES.alta) return 'Alta';
  if (p.total >= RUBRICA_UMBRALES.media) return 'Media';
  if (p.total >= RUBRICA_UMBRALES.baja) return 'Baja';
  return 'No relevante';
}
function calificarConRubrica(x, p) {
  var f = puntajeFuente(x);
  x.puntaje = { alcance: p.alcance, fuente: f, sgoe: p.sgoe, sgoe_ref: p.sgoe_ref || '', urgencia: p.urgencia,
                total: p.alcance + f + p.sgoe + p.urgencia };
  x.relevancia = nivelPorPuntaje(x.puntaje);
}

function evaluarRelevancia(lista) {
  if (!lista.length) return;
  var ctx = {};
  try {
    var c = obtenerContextoUrpito(false);
    var fces = {};
    (c.mpc || []).forEach(function(m){ fces[m.fce] = 1; });
    ctx = { fces: Object.keys(fces),
            amenazas: (c.amenazas || []).map(function(x){ return x.texto; }),
            oportunidades: (c.oportunidades || []).map(function(x){ return x.texto; }) };
  } catch (e) {}
  // Gemini gratuito limita las consultas por minuto: se deja una pausa entre lotes
  // y, si un lote falla, se reintenta una vez tras esperar. Lo que aun así quede
  // «Sin evaluar» se vuelve a intentar en la siguiente revisión (reevaluarPendientes).
  for (var i = 0; i < lista.length; i += CAPTURA_LOTE_URPITO) {
    var lote = lista.slice(i, i + CAPTURA_LOTE_URPITO);
    if (i > 0) Utilities.sleep(3000);
    for (var intento = 0; intento < 2; intento++) {
      if (intento) Utilities.sleep(8000);
      try {
        var resp = UrlFetchApp.fetch(URPITO_URL + '/filtrar', {
          method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          payload: JSON.stringify({ contexto: ctx, items: lote.map(function(x, k){
            return { n: k + 1, titulo: x.titulo, fuente: x.fuente, fecha: x.fecha, texto: String(x.texto || '').slice(0, 1500) }; }) })
        });
        if (resp.getResponseCode() !== 200) continue;
        var j = JSON.parse(resp.getContentText());
        var algun = false;
        (j.resultados || []).forEach(function(r){
          var x = lote[(parseInt(r.n, 10) || 0) - 1];
          if (!x || !r.relevancia || r.relevancia === 'Sin evaluar') return;
          x.motivo = r.motivo; x.sugerido = r.titulo_sugerido;
          if (r.puntaje) { calificarConRubrica(x, r.puntaje); algun = true; }
        });
        if (algun) break;
      } catch (e) {}
    }
  }
}

// Vuelve a pedir a Urpito la evaluación de las capturas pendientes que quedaron «Sin evaluar»
// (por ejemplo, porque Gemini estaba saturado). Se ejecuta al final de cada revisión
// y desde el botón «Pedir a Urpito que las evalúe» de la bandeja.
function reevaluarPendientes(maximo, sinPuntaje) {
  // sinPuntaje: también recalifica con la rúbrica lo pendiente que se calificó con el método anterior.
  var pend = leerBandeja().filter(function(x){ return x.estado === 'En espera' || (x.estado === 'Pendiente' && x.relevancia === 'Sin evaluar') ||
                                                      (sinPuntaje && x.estado === 'Pendiente' && !x.puntaje); })
                          .slice(0, maximo || 30);
  pend.forEach(function(x){ x.relevancia = ''; });
  if (!pend.length) return { ok: true, evaluadas: 0, quedan: 0 };
  evaluarRelevancia(pend);
  var hechas = 0, quedan = 0;
  pend.forEach(function(x){
    if (!x.relevancia || x.relevancia === 'Sin evaluar') {
      quedan++;
      if (x.estado !== 'En espera') { var w = {}; w[FBAN.estado] = 'En espera'; actualizarRegistroQuinta(x.recordId, w); }
      return;
    }
    var v = {};
    v[FBAN.relevancia] = x.relevancia; v[FBAN.motivo] = x.motivo || ''; v[FBAN.sugerido] = x.sugerido || '';
    if (x.puntaje) v[FBAN_PUNTAJE] = JSON.stringify(x.puntaje);
    v[FBAN.estado] = 'Pendiente';
    if (x.puntaje) v[FBAN_PUNTAJE] = JSON.stringify(x.puntaje);
    if (x.relevancia === 'No relevante') { v[FBAN.estado] = 'Descartada'; v[FBAN.revisado] = 'Urpito (automático)'; }
    actualizarRegistroQuinta(x.recordId, v);
    hechas++;
  });
  return { ok: true, evaluadas: hechas, quedan: quedan };
}

// Convierte una captura en noticia del VISOR (con sus avisos por correo).
function publicarDesdeBandeja(d) {
  if (!d || !d.recordId) return {ok:false, error:'falta la captura'};
  var x = leerBandeja().filter(function(r){ return r.recordId === d.recordId; })[0];
  if (!x) return {ok:false, error:'la captura ya no está en la bandeja'};
  if (x.estado !== 'Pendiente') return {ok:false, error:'esta captura ya fue ' + x.estado.toLowerCase()};
  var m = String(x.fecha).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}:\d{2}))?/);
  var hoy = new Date();
  var parrafos = String(x.texto || '').split(/\n+/).map(function(t){ return t.trim(); }).filter(Boolean)
    .map(function(t){ return '<p>' + t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') + '</p>'; }).join('');
  var norma = {
    id: 'N' + Date.now(),
    titulo: String(d.titulo || x.sugerido || x.titulo).trim().slice(0, 300),
    heroTitle: String(d.titulo || x.sugerido || x.titulo).trim().slice(0, 300),
    rm: x.fuente, estado: '', riesgo: 'ninguno',
    fecha: m ? (+m[1]) + '/' + (+m[2]) + '/' + m[3] : Utilities.formatDate(hoy, 'America/Lima', 'd/M/yyyy'),
    hora: m && m[4] ? m[4] : Utilities.formatDate(hoy, 'America/Lima', 'HH:mm'),
    url: x.enlace, desc: limpiarHtmlDescripcion(d.descripcion) || parrafos || '<p>' + x.titulo + '</p>',
    etiquetas: ['Vigilancia automática'], disposiciones: limpiarDisposiciones(d.disposiciones), archivos: [], relacionadas: [],
    email: d.email || '', autorNombre: d.por || ''
  };
  var r = guardarNormaConAvisos(norma);
  if (!r || !r.ok) return {ok:false, error:(r && r.error) || 'no se pudo crear la noticia'};
  var v = {}; v[FBAN.estado] = 'Publicada'; v[FBAN.revisado] = String(d.por || ''); v[FBAN.noticia] = norma.id;
  actualizarRegistroQuinta(x.recordId, v);
  return {ok:true, noticia: norma.id};
}

// Deja solo etiquetas de formato seguras en la descripción redactada (sin scripts ni estilos).
function limpiarHtmlDescripcion(h) {
  h = String(h || '').trim();
  if (!h) return '';
  h = h.replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1>/gi, '')
       .replace(/<(\/?)(p|b|strong|i|em|u|ul|ol|li|br|h3|h4|blockquote)(\s[^>]*)?>/gi, '<$1$2>')
       .replace(/<a\s[^>]*href="(https?:\/\/[^"]+)"[^>]*>/gi, '<a href="$1" target="_blank" rel="noopener">')
       .replace(/<(?!\/?(p|b|strong|i|em|u|ul|ol|li|br|h3|h4|blockquote|a)\b)[^>]*>/gi, '');
  return h.slice(0, 20000);
}

// ---- Redacción de la noticia por Urpito, cruzando con el SGOE ----
// 1) Junta todo el texto que se pueda leer de la publicación original.
// 2) Envía a Urpito la captura con el contexto del SGOE (FCE de la MPC, FODA, procesos).
// 3) Devuelve la descripción en HTML para que el administrador la revise antes de publicar.
function redactarDesdeBandeja(d) {
  if (!d || !d.recordId) return {ok:false, error:'falta la captura'};
  var x = leerBandeja().filter(function(r){ return r.recordId === d.recordId; })[0];
  if (!x) return {ok:false, error:'la captura ya no está en la bandeja'};
  return redactarCaptura(x);
}
// También sirve para una noticia ya publicada (botón «Pedir a Urpito que redacte» del formulario).
function redactarNoticia(n) {
  if (!n || !(n.titulo || n.texto)) return {ok:false, error:'faltan el título o el texto de la noticia'};
  return redactarCaptura({ titulo: String(n.titulo || ''), fuente: String(n.fuente || ''), fecha: String(n.fecha || ''),
                           enlace: String(n.enlace || ''), texto: String(n.texto || ''), sugerido: '' });
}
function redactarCaptura(x) {
  var texto = String(x.texto || '');
  var extra = '';
  try { extra = leerTextoOriginal(x.enlace); } catch (e) {}
  if (extra && extra.length > texto.replace(/\n\nDocumento:[\s\S]*$/, '').length) texto = extra + (/\n\nDocumento:/.test(texto) ? texto.replace(/^[\s\S]*?(\n\nDocumento:)/, '$1') : '');
  var c = {};
  try { c = obtenerContextoUrpito(false); } catch (e) {}
  // Procesos del Mapa de Procesos (nivel 1), con su código: «E03.01 Licenciamiento».
  var procesos = [];
  try {
    procesos = leerTablaCompleta(ENTITY_PROC1).map(function(r){ return limpiarTxt((r.values || {})[FPROC1.nombre]); })
      .filter(Boolean).sort();
  } catch (e) {}
  // Si es una norma, se busca su PDF oficial para que Urpito extraiga las disposiciones principales.
  var esNorma = esTituloNorma(x.titulo) || /\n\nDocumento:/.test(String(x.texto || '')) ||
                /gob\.pe\/institucion\/[^\/]+\/normas-legales\//.test(String(x.enlace || ''));
  var pdf = '';
  if (esNorma) { try { pdf = pdfDeNorma(x.enlace, x.texto); } catch (e) {} }
  var resp = UrlFetchApp.fetch(URPITO_URL + '/redactar', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({
      captura: { titulo: x.titulo, fuente: x.fuente, fecha: x.fecha, enlace: x.enlace, texto: texto.slice(0, 9000),
                 es_norma: esNorma, pdf: pdf },
      contexto: { mpc: c.mpc || [], amenazas: c.amenazas || [], oportunidades: c.oportunidades || [],
                  debilidades: c.debilidades || [], procesos: procesos.slice(0, 80) }
    })
  });
  var j = null;
  try { j = JSON.parse(resp.getContentText()); } catch (e) {}
  if (resp.getResponseCode() !== 200 || !j || !j.ok) {
    return {ok:false, error: (j && j.error) || ('Urpito no respondió (código ' + resp.getResponseCode() + ')'),
            respaldo: textoAHtml(texto) || '<p>' + escHtml(x.titulo) + '</p>'};
  }
  return {ok:true, titulo: j.redaccion.titulo || x.sugerido || x.titulo, descripcion: redaccionAHtml(j.redaccion, x),
          disposiciones: (j.redaccion.disposiciones || []).map(function(dp){ return { t: dp.t, d: disposicionAHtml(dp) }; }), es_norma: esNorma, leyo_pdf: !!j.leyo_pdf,
          texto_completo: texto.length > 400};
}
// Cada disposición o punto principal: qué establece y su relación con el SGOE.
function disposicionAHtml(dp) {
  var h = '<p>' + escHtml(dp.d) + '</p>';
  if ((dp.relaciones || []).length) {
    h += '<p><b>Relación con el SGOE:</b></p><ul>';
    dp.relaciones.forEach(function(e){ h += '<li><b>' + escHtml(e.tipo ? e.tipo + ' ' : '') + escHtml(e.referencia) + ':</b> ' + escHtml(e.explicacion) + '</li>'; });
    h += '</ul>';
  }
  return h;
}
function esTituloNorma(t) {
  return /^(resoluci[oó]n|decreto|ley|directiva|acuerdo|oficio|circular)\b[^:]{0,80}\bn\.?\s*[°º]?\s*\d/i.test(String(t || '').trim());
}
// Devuelve el PDF oficial de una norma en base64 (o '' si no se encuentra).
// Lo busca en el texto capturado («Documento: …»), en el enlace (si ya es un PDF)
// o en la página de la norma en gob.pe (botón «Descargar»).
function pdfDeNorma(enlace, texto) {
  var url = (String(texto || '').match(/Documento:\s*(https?:\/\/\S+?\.pdf)/i) || [])[1] || '';
  if (!url && /\.pdf(\?|$)/i.test(String(enlace || ''))) url = enlace;
  if (!url && /gob\.pe\/institucion\//.test(String(enlace || ''))) {
    var html = UrlFetchApp.fetch(enlace, { muteHttpExceptions: true, followRedirects: true,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' } }).getContentText();
    url = (html.match(/https:\/\/cdn\.www\.gob\.pe\/uploads\/document\/file\/[^"'\s]+?\.pdf/i) || [])[0] || '';
  }
  if (!url) return '';
  var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  if (r.getResponseCode() !== 200) return '';
  var bytes = r.getBlob().getBytes();
  if (!bytes.length || bytes.length > 12 * 1024 * 1024) return '';   // PDFs muy grandes no se envían
  return Utilities.base64Encode(bytes);
}
function limpiarDisposiciones(l) {
  return (Array.isArray(l) ? l : []).slice(0, 15).map(function(x){
    return { t: String((x && x.t) || '').trim().slice(0, 300), d: String((x && x.d) || '').trim().slice(0, 3000) };
  }).filter(function(x){ return x.t || x.d; });
}
function escHtml(t) { return String(t || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function textoAHtml(t) {
  return String(t || '').split(/\n+/).map(function(p){ return p.trim(); }).filter(Boolean)
    .map(function(p){ return '<p>' + escHtml(p) + '</p>'; }).join('');
}
function redaccionAHtml(r, x) {
  var h = '';
  (r.resumen || []).forEach(function(p){ h += '<p>' + escHtml(p) + '</p>'; });
  if (r.importancia) h += '<h4>¿Por qué importa a la Facultad de Ingeniería?</h4><p>' + escHtml(r.importancia) + '</p>';
  if ((r.relaciones || []).length) {
    h += '<h4>Relación con el SGOE</h4><ul>';
    r.relaciones.forEach(function(e){ h += '<li><b>' + escHtml(e.tipo ? e.tipo + ' ' : '') + escHtml(e.referencia) + ':</b> ' + escHtml(e.explicacion) + '</li>'; });
    h += '</ul>';
  }
  if ((r.acciones || []).length) {
    h += '<h4>Qué conviene considerar</h4><ul>';
    r.acciones.forEach(function(a){ h += '<li>' + escHtml(a) + '</li>'; });
    h += '</ul>';
  }
  if (r.advertencia) h += '<p><i>Nota: ' + escHtml(r.advertencia) + '</i></p>';
  var doc = String(x.texto || '').match(/\n\nDocumento:\s*(https?:\/\/\S+)/);
  if (doc) h += '<p><b>Documento oficial:</b> <a href="' + escHtml(doc[1]) + '" target="_blank" rel="noopener">descargar el PDF</a></p>';
  return h;
}

// Intenta leer el texto completo de la publicación original:
// - gob.pe: la página de la norma trae la sumilla completa (la lista la corta con «...»).
// - Google Noticias: el enlace es un envoltorio; se intenta llegar al artículo real.
// - Otras páginas: descripción y párrafos del artículo.
function leerTextoOriginal(url) {
  url = String(url || '');
  if (!/^https?:\/\//.test(url)) return '';
  var cab = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
              'Accept-Language': 'es-PE,es;q=0.9' };
  var html = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, headers: cab }).getContentText();
  if (/news\.google\.com/.test(url)) {
    var real = (html.match(/data-n-au="(https?:\/\/[^"]+)"/) || html.match(/<a[^>]+href="(https?:\/\/(?!news\.google|www\.google|accounts\.google|support\.google|policies\.google)[^"]+)"/) || [])[1];
    if (!real) return '';
    html = UrlFetchApp.fetch(decodificarEntidades(real), { muteHttpExceptions: true, followRedirects: true, headers: cab }).getContentText();
  }
  // La descripción de la página (en gob.pe es la sumilla completa de la norma).
  var meta = (html.match(/<meta[^>]+(?:property|name)="(?:og:description|description)"[^>]+content="([^"]*)"/i) ||
              html.match(/<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="(?:og:description|description)"/i) || [])[1] || '';
  if (/gob\.pe\/institucion\/[^\/]+\/(normas-legales|informes-publicaciones)\/\d+/.test(url)) return textoDeFeed(meta);
  if (/gob\.pe\/institucion\/[^\/]+\/noticias\/\d+/.test(url)) {
    // Nota de prensa completa, con sus subtítulos (permiten separar jornadas, bloques y acuerdos).
    var principal = (html.match(/<main[\s\S]*?<\/main>/i) || [html])[0];
    var trozos = (principal.match(/<(h2|h3|p|li)[^>]*>[\s\S]*?<\/\1>/gi) || []).map(function(t){
      var esTit = /^<h[23]/i.test(t), x = textoDeFeed(t);
      return esTit ? (x ? '## ' + x : '') : x;
    }).filter(function(x){ return x && x.length > 3 && !/^(compartir|imprimir|guardar|leer más)$/i.test(x); });
    var cuerpoNota = trozos.join('\n').trim();
    if (cuerpoNota.length > 200) return cuerpoNota.slice(0, 9000);
  }
  var cuerpo = (html.match(/<article[\s\S]*?<\/article>/i) || [html])[0];
  var parrafos = (cuerpo.match(/<p[^>]*>[\s\S]*?<\/p>/gi) || []).map(function(p){ return textoDeFeed(p); })
    .filter(function(p){ return p.length > 60 && !/cookies|suscr[ií]bete|newsletter|todos los derechos/i.test(p); });
  var t = (decodificarEntidades(meta) + '\n' + parrafos.join('\n')).trim();
  return t.slice(0, 9000);
}

function descartarDeBandeja(d) {
  if (!d || !d.recordId) return {ok:false, error:'falta la captura'};
  var v = {}; v[FBAN.estado] = 'Descartada'; v[FBAN.revisado] = String(d.por || '');
  return actualizarRegistroQuinta(d.recordId, v);
}

// Ejecutar UNA VEZ desde el editor de Apps Script para que la captura sea automática cada hora.
function instalarCapturaAutomatica() {
  ScriptApp.getProjectTriggers().forEach(function(t){
    if (t.getHandlerFunction() === 'capturarFuentes') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('capturarFuentes').timeBased().everyHours(1).create();
  Logger.log('Listo: la captura automática se ejecutará cada hora.');
  Logger.log(JSON.stringify(capturarFuentes()));
}
// Activa o detiene la revisión automática desde el VISOR (sin entrar al editor).
function cambiarCapturaAutomatica(activar) {
  try {
    ScriptApp.getProjectTriggers().forEach(function(t){
      if (t.getHandlerFunction() === 'capturarFuentes') ScriptApp.deleteTrigger(t);
    });
    if (activar) ScriptApp.newTrigger('capturarFuentes').timeBased().everyHours(1).create();
    return { ok: true, automatica: activar };
  } catch (e) {
    return { ok: false, error: 'Google aún no autoriza al VISOR a programar tareas. Abra el editor de Apps Script, ejecute una vez la función instalarCapturaAutomatica y acepte los permisos. (' + e.message + ')' };
  }
}
function detenerCapturaAutomatica() {
  ScriptApp.getProjectTriggers().forEach(function(t){
    if (t.getHandlerFunction() === 'capturarFuentes') ScriptApp.deleteTrigger(t);
  });
  Logger.log('La captura automática quedó detenida.');
}
function tieneDisparadorCaptura() {
  try {
    return ScriptApp.getProjectTriggers().some(function(t){ return t.getHandlerFunction() === 'capturarFuentes'; });
  } catch (e) { return false; }
}

// ====== UTILIDADES DE PRUEBA ================================================
function _test_correo() {
  // Envía un correo de prueba a tu dirección para verificar que MailApp funciona.
  var r = enviarCorreo('patrick.villanueva@urp.edu.pe', '[VISOR] Correo de prueba', plantillaCorreo('Prueba de notificación', '<p>Si recibes este correo, el envío automático funciona correctamente.</p>'));
  Logger.log('Correo enviado: ' + r);
}
function _test_buscar_com_norma() {
  // Cambia 'ID_DE_UNA_NORMA' por el id real de una noticia que tenga comentarios
  var r = buscarComentariosDeNorma('ID_DE_UNA_NORMA');
  if (r === null) { Logger.log('La búsqueda REST FALLÓ (usará fallback). Revisar sintaxis.'); }
  else { Logger.log('Búsqueda REST OK. Comentarios encontrados: ' + r.length); Logger.log(JSON.stringify(r, null, 2)); }
}
function _test_listar() {
  var n = obtenerNormas();
  Logger.log('Registros: ' + n.length);
  if (n.length) Logger.log(JSON.stringify(n[0], null, 2));
}
function _test_crear_comentario() {
  var com = {
    id: 'CMTEST'+Date.now(),
    norma_id: '1719350000001',
    padre_id: '',
    autor: 'Prueba',
    texto: 'Comentario de prueba',
    fecha: nowFechaHora()
  };
  Logger.log('Fecha generada: ' + com.fecha);
  var r = guardarComentario(com);
  Logger.log('Resultado guardarComentario: ' + JSON.stringify(r));
}
function _test_apiKey() {
  Logger.log(getApiKey() ? 'API key OK (longitud '+getApiKey().length+')' : 'FALTA REST_API_KEY en Propiedades del Script');
}
function _test_comentarios() {
  var c = obtenerComentarios('1719350000001');
  Logger.log('Comentarios de la norma 1719350000001: ' + c.length);
  Logger.log(JSON.stringify(c, null, 2));
}
