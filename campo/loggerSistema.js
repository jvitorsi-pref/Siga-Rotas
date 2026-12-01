/**
 * campo/loggerSistema.js — Sistema centralizado de logs locais (Node, Web e APK)
 * ---------------------------------------------------------------------------
 * Características:
 *  - Níveis suportados: INFO, WARN, ERROR
 *  - Sanitização estrita de privacidade (nunca registra nome de paciente,
 *    CPF, CNS, telefone, email, token, senha ou endereço pessoal)
 *  - Retenção circular limitada em quantidade e tamanho para evitar crescimento
 *    ilimitado no dispositivo
 *  - Tolerante a falhas: nenhuma exceção interna de logging interrompe a aplicação
 */

export const NIVEIS_LOG = Object.freeze({
  INFO: 'INFO',
  WARN: 'WARN',
  ERROR: 'ERROR',
});

export const LIMITE_MAX_REGISTROS_LOG = 800;
export const LIMITE_MAX_BYTES_LOG = 512 * 1024;

const CHAVES_SENSIVEIS_RE =
  /paciente|idpaciente|id_paciente|nomepaciente|nome_paciente|condicao|ultimavisita|ultima_visita|cpf|rg|cns|telefone|celular|email|senha|password|token|secret|authorization|cookie|apikey|api_key|bearer|credential|jwt|session|enderecotexto|endereco_texto|enderecodigital|endereco_digital|codigocompleto|codigo_completo|nomecompleto|nome_completo/i;

function truncarTexto(texto, maxLen = 400) {
  const s = String(texto ?? '');
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen)}…`;
}

export function limparUrlParaLog(urlRaw) {
  const txt = String(urlRaw || '');
  if (!txt) return '';
  try {
    const base = txt.startsWith('http://') || txt.startsWith('https://') ? undefined : 'http://local';
    const parsed = new URL(txt, base);
    const params = new URLSearchParams(parsed.search);
    for (const key of [...params.keys()]) {
      if (CHAVES_SENSIVEIS_RE.test(key) || /pontos|codigo|lat|lon/i.test(key)) {
        params.set(key, '[REDIGIDO]');
      }
    }
    const qs = params.toString();
    return `${parsed.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return truncarTexto(txt.split('?')[0], 200);
  }
}

export function sanitizarValorLog(valor, chave = '', profundidade = 0) {
  if (chave && CHAVES_SENSIVEIS_RE.test(String(chave))) {
    return '[REDIGIDO]';
  }
  if (valor == null) return valor;
  const tipo = typeof valor;
  if (tipo === 'boolean' || tipo === 'number') {
    return Number.isNaN(valor) ? null : valor;
  }
  if (tipo === 'string') {
    if (chave && /url|endpoint|path|rotaHttp/i.test(String(chave))) {
      return limparUrlParaLog(valor);
    }
    return truncarTexto(valor, 400);
  }
  if (valor instanceof Error) {
    return sanitizarErroLog(valor);
  }
  if (profundidade >= 4) {
    return '[OBJETO]';
  }
  if (Array.isArray(valor)) {
    const limite = Math.min(valor.length, 20);
    const out = [];
    for (let i = 0; i < limite; i++) {
      out.push(sanitizarValorLog(valor[i], '', profundidade + 1));
    }
    if (valor.length > limite) out.push(`(+${valor.length - limite} itens)`);
    return out;
  }
  if (tipo === 'object') {
    const out = {};
    const chaves = Object.keys(valor).slice(0, 30);
    for (const k of chaves) {
      out[k] = sanitizarValorLog(valor[k], k, profundidade + 1);
    }
    return out;
  }
  return truncarTexto(String(valor), 200);
}

export function sanitizarContextoLog(contexto) {
  if (!contexto || typeof contexto !== 'object') return null;
  const sanitizado = sanitizarValorLog(contexto, '', 0);
  if (!sanitizado || typeof sanitizado !== 'object' || Array.isArray(sanitizado)) {
    return null;
  }
  return Object.keys(sanitizado).length ? sanitizado : null;
}

export function sanitizarErroLog(erro) {
  if (!erro) return null;
  if (typeof erro === 'string') {
    return { tipo: 'Error', mensagem: truncarTexto(erro, 400), stack: null };
  }
  if (typeof erro === 'object') {
    const tipo = truncarTexto(erro.name || erro.constructor?.name || 'Error', 80);
    const mensagem = truncarTexto(erro.message || String(erro), 500);
    const stack = erro.stack ? truncarTexto(String(erro.stack), 2400) : null;
    const codigo = erro.code != null ? truncarTexto(String(erro.code), 60) : undefined;
    return {
      tipo,
      mensagem,
      ...(codigo ? { codigo } : {}),
      stack,
    };
  }
  return { tipo: 'Error', mensagem: truncarTexto(String(erro), 400), stack: null };
}

function normalizarNivel(nivel) {
  const n = String(nivel || '').toUpperCase();
  if (n === NIVEIS_LOG.ERROR || n === NIVEIS_LOG.WARN || n === NIVEIS_LOG.INFO) {
    return n;
  }
  return NIVEIS_LOG.INFO;
}

function aplicarRetencao(registros, maxRegistros = LIMITE_MAX_REGISTROS_LOG, maxBytes = LIMITE_MAX_BYTES_LOG) {
  let lista = Array.isArray(registros) ? registros.slice() : [];
  if (lista.length > maxRegistros) {
    lista = lista.slice(lista.length - maxRegistros);
  }
  while (lista.length > 1) {
    try {
      const serializado = JSON.stringify(lista);
      if (serializado.length <= maxBytes) break;
      const corte = Math.max(1, Math.floor(lista.length * 0.15));
      lista = lista.slice(corte);
    } catch {
      lista = lista.slice(1);
    }
  }
  return lista;
}

export function formatarLogsTexto(registros = [], meta = {}) {
  const linhas = [
    'SIGA-ROTAS — LOGS DE DIAGNÓSTICO DO SISTEMA',
    `Gerado em: ${meta.generatedAt || new Date().toISOString()}`,
    `Versão do app: ${meta.appVersion || '1.0.0'} | Plataforma: ${meta.platform || 'desconhecida'}`,
    `Total de registros: ${registros.length}`,
    '====================================================================',
  ];

  for (const r of registros) {
    const ctxTxt = r.contexto ? ` | contexto=${JSON.stringify(r.contexto)}` : '';
    const errTxt = r.erro
      ? ` | erro=${r.erro.tipo || 'Error'}: ${r.erro.mensagem || ''}`
      : '';
    linhas.push(
      `[${r.timestamp}] [${r.nivel}] [${r.area || 'sistema'}/${r.operacao || 'evento'}] ${r.mensagem}${ctxTxt}${errTxt}`,
    );
    if (r.erro?.stack) {
      linhas.push(`  stack: ${r.erro.stack.replace(/\n/g, '\n  ')}`);
    }
  }

  return `${linhas.join('\n')}\n`;
}

export function criarLoggerSistema(opcoes = {}) {
  const plataforma = String(opcoes.plataforma || 'web');
  const versaoApp = String(opcoes.versaoApp || '1.0.0');
  const maxRegistros = Number.isFinite(opcoes.maxRegistros)
    ? Math.max(20, opcoes.maxRegistros)
    : LIMITE_MAX_REGISTROS_LOG;
  const maxBytes = Number.isFinite(opcoes.maxBytes)
    ? Math.max(16 * 1024, opcoes.maxBytes)
    : LIMITE_MAX_BYTES_LOG;
  const carregarPersistido =
    typeof opcoes.carregarPersistido === 'function' ? opcoes.carregarPersistido : null;
  const salvarPersistido =
    typeof opcoes.salvarPersistido === 'function' ? opcoes.salvarPersistido : null;
  const syncStorage = opcoes.syncStorage || null;
  const syncStorageKey = String(opcoes.syncStorageKey || 'siga_rotas_logs_v1');
  const agoraFn = typeof opcoes.agoraFn === 'function' ? opcoes.agoraFn : () => Date.now();

  let registros = [];
  let seq = 0;
  let flushTimer = null;
  let inicializado = false;
  let promessaInit = null;
  let ultimoErroPersistencia = null;
  const ouvintes = new Set();

  function notificarOuvintes() {
    if (!ouvintes.size) return;
    const snap = resumo();
    for (const fn of ouvintes) {
      try {
        fn(snap);
      } catch {
        /* nunca derruba fluxo por erro de ouvinte UI */
      }
    }
  }

  function lerSyncStorage() {
    if (!syncStorage || typeof syncStorage.getItem !== 'function') return [];
    try {
      const raw = syncStorage.getItem(syncStorageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function gravarSyncStorage(lista) {
    if (!syncStorage || typeof syncStorage.setItem !== 'function') return;
    try {
      const reduzida = aplicarRetencao(lista, Math.min(maxRegistros, 250), Math.min(maxBytes, 128 * 1024));
      syncStorage.setItem(syncStorageKey, JSON.stringify(reduzida));
    } catch {
      /* nunca interrompe o app por quota ou bloqueio de storage */
    }
  }

  // Carrega eventual buffer síncrono inicial imediatamente (sem esperar async)
  try {
    const iniciais = lerSyncStorage();
    if (iniciais.length) {
      registros = aplicarRetencao(iniciais, maxRegistros, maxBytes);
    }
  } catch {
    /* ignora */
  }

  async function flush() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const snapshot = aplicarRetencao(registros, maxRegistros, maxBytes);
    registros = snapshot;
    gravarSyncStorage(snapshot);
    if (!salvarPersistido) return { ok: true, total: snapshot.length };
    try {
      await salvarPersistido(snapshot);
      ultimoErroPersistencia = null;
      return { ok: true, total: snapshot.length };
    } catch (err) {
      ultimoErroPersistencia = err?.message || String(err);
      return { ok: false, error: ultimoErroPersistencia };
    }
  }

  function agendarFlush(imediato = false) {
    gravarSyncStorage(registros);
    if (!salvarPersistido) return;
    if (imediato) {
      void flush();
      return;
    }
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flush();
    }, 350);
  }

  async function inicializar() {
    if (inicializado) return registros.slice();
    if (promessaInit) return promessaInit;
    promessaInit = (async () => {
      try {
        if (carregarPersistido) {
          const carregados = await carregarPersistido();
          if (Array.isArray(carregados) && carregados.length) {
            const mapa = new Map();
            for (const item of carregados) {
              if (item?.id) mapa.set(item.id, item);
            }
            for (const atual of registros) {
              if (atual?.id) mapa.set(atual.id, atual);
            }
            const mesclados = [...mapa.values()].sort((a, b) =>
              String(a.timestamp || '').localeCompare(String(b.timestamp || '')),
            );
            registros = aplicarRetencao(mesclados, maxRegistros, maxBytes);
          }
        }
      } catch (err) {
        ultimoErroPersistencia = err?.message || String(err);
      } finally {
        inicializado = true;
        promessaInit = null;
      }
      notificarOuvintes();
      return registros.slice();
    })();
    return promessaInit;
  }

  function registrar(nivel, area, operacao, mensagem, contexto = null, erro = null) {
    try {
      const nivelNorm = normalizarNivel(nivel);
      const ms = Number(agoraFn()) || Date.now();
      const entry = {
        id: `log_${ms.toString(36)}_${(++seq).toString(36)}`,
        timestamp: new Date(ms).toISOString(),
        nivel: nivelNorm,
        area: truncarTexto(area || 'sistema', 60),
        operacao: truncarTexto(operacao || 'evento', 80),
        mensagem: truncarTexto(mensagem || '', 500),
        versaoApp,
        plataforma,
        contexto: sanitizarContextoLog(contexto),
        erro: erro ? sanitizarErroLog(erro) : null,
      };
      registros.push(entry);
      if (registros.length > maxRegistros) {
        registros = aplicarRetencao(registros, maxRegistros, maxBytes);
      }
      agendarFlush(nivelNorm === NIVEIS_LOG.ERROR);
      notificarOuvintes();
      return entry;
    } catch {
      return null;
    }
  }

  function info(area, operacao, mensagem, contexto = null) {
    return registrar(NIVEIS_LOG.INFO, area, operacao, mensagem, contexto, null);
  }

  function warn(area, operacao, mensagem, contexto = null, erro = null) {
    return registrar(NIVEIS_LOG.WARN, area, operacao, mensagem, contexto, erro);
  }

  function error(area, operacao, mensagem, erro = null, contexto = null) {
    return registrar(NIVEIS_LOG.ERROR, area, operacao, mensagem, contexto, erro);
  }

  function obterRegistros({ nivel = null, area = null } = {}) {
    return registros
      .filter((r) => {
        if (nivel && r.nivel !== normalizarNivel(nivel)) return false;
        if (area && r.area !== area) return false;
        return true;
      })
      .map((r) => ({ ...r }));
  }

  function obterResumo() {
    let infoCount = 0;
    let warnCount = 0;
    let errorCount = 0;
    for (const r of registros) {
      if (r.nivel === NIVEIS_LOG.ERROR) errorCount++;
      else if (r.nivel === NIVEIS_LOG.WARN) warnCount++;
      else infoCount++;
    }
    return {
      total: registros.length,
      porNivel: {
        INFO: infoCount,
        WARN: warnCount,
        ERROR: errorCount,
      },
      primeiroEm: registros[0]?.timestamp || null,
      ultimoEm: registros[registros.length - 1]?.timestamp || null,
      ultimoErroPersistencia,
    };
  }

  function resumo() {
    const base = obterResumo();
    return {
      ...base,
      erros: base.porNivel.ERROR,
      avisos: base.porNivel.WARN,
      info: base.porNivel.INFO,
    };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    ouvintes.add(fn);
    try {
      fn(resumo());
    } catch {
      /* ignora */
    }
    return () => {
      ouvintes.delete(fn);
    };
  }

  function exportarJsonPayload({ contextoAmbiente = {} } = {}) {
    const agoraIso = new Date(Number(agoraFn()) || Date.now()).toISOString();
    const resumo = obterResumo();
    return {
      generatedAt: agoraIso,
      appVersion: versaoApp,
      platform: plataforma,
      totalLogs: resumo.total,
      summaryByLevel: resumo.porNivel,
      environment: sanitizarContextoLog(contextoAmbiente) || {},
      logs: obterRegistros(),
    };
  }

  function formatarTxt() {
    const agoraIso = new Date(Number(agoraFn()) || Date.now()).toISOString();
    return formatarLogsTexto(registros, {
      generatedAt: agoraIso,
      appVersion: versaoApp,
      platform: plataforma,
    });
  }

  async function limparLogs() {
    registros = [];
    if (syncStorage && typeof syncStorage.removeItem === 'function') {
      try {
        syncStorage.removeItem(syncStorageKey);
      } catch {
        /* ignora */
      }
    }
    await flush();
    notificarOuvintes();
    return { ok: true };
  }

  return {
    plataforma,
    versaoApp,
    inicializar,
    registrar,
    info,
    warn,
    error,
    flush,
    obterRegistros,
    listar: obterRegistros,
    obterResumo,
    resumo,
    subscribe,
    exportarJsonPayload,
    formatarTxt,
    limparLogs,
  };
}
