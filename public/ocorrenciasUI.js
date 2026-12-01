/**
 * public/ocorrenciasUI.js
 * --------------------------------------------------------------------------
 * Utilitários de estado, persistência local (preferências e usuarioId
 * pseudônimo) e formatação das ocorrências colaborativas e rotas alternativas
 * para a interface Web/WebForms/PWA.
 */

import {
  CATEGORIAS_OCORRENCIA,
  CLASSIFICACAO_META,
  CLASSIFICACOES,
  STATUS_OCORRENCIA,
  TEMPORALIDADES,
  glifoCategoria,
  obterCategoriaExibicao,
} from '../ocorrencias/catalogo.js';
import {
  MODOS_PREFERENCIA,
  chaveStoragePreferencias,
  chaveStorageUsuarioId,
  normalizarPreferencias,
  preferenciasPadrao,
} from '../ocorrencias/preferencias.js';

export function obterOuCriarUsuarioIdWeb(storage = globalThis.localStorage) {
  const chave = chaveStorageUsuarioId();
  try {
    const existente = storage?.getItem?.(chave);
    if (existente && existente.trim()) return existente.trim();
  } catch {
    /* localStorage indisponível */
  }
  const novo =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? `web_${globalThis.crypto.randomUUID()}`
      : `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  try {
    storage?.setItem?.(chave, novo);
  } catch {
    /* localStorage indisponível */
  }
  return novo;
}

export function lerPreferenciasWeb(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(chaveStoragePreferencias());
    if (!raw) return preferenciasPadrao();
    return normalizarPreferencias(JSON.parse(raw));
  } catch {
    return preferenciasPadrao();
  }
}

export function salvarPreferenciasWeb(preferencias, storage = globalThis.localStorage) {
  const norm = normalizarPreferencias(preferencias);
  try {
    storage?.setItem?.(chaveStoragePreferencias(), JSON.stringify(norm));
  } catch {
    /* localStorage indisponível */
  }
  return norm;
}

export function formatarDataHoraPtBr(iso) {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  try {
    return new Date(ms).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function resumoPreferenciasTexto(preferencias) {
  const p = normalizarPreferencias(preferencias);
  const modoTxt =
    p.modo === MODOS_PREFERENCIA.IGNORAR
      ? 'Ignorar alertas'
      : p.modo === MODOS_PREFERENCIA.PRIORIZAR_SEM_DIFICULDADES
        ? 'Evitar dificuldades'
        : 'Considerar alertas';
  if (p.evitarCategorias.length > 0 && p.modo !== MODOS_PREFERENCIA.IGNORAR) {
    return `${modoTxt} · evita ${p.evitarCategorias.length} tipo(s)`;
  }
  return modoTxt;
}

export function estiloClassificacao(classificacao) {
  if (classificacao === CLASSIFICACOES.EVITA) {
    const meta = CLASSIFICACAO_META[CLASSIFICACOES.EVITA];
    return {
      cor: '#dc2626',
      fundo: '#fef2f2',
      borda: '#991b1b',
      rotulo: meta.rotulo,
      icone: meta.icone || '⛔',
      resumo: meta.resumo,
    };
  }
  if (classificacao === CLASSIFICACOES.PENALIZA) {
    const meta = CLASSIFICACAO_META[CLASSIFICACOES.PENALIZA];
    return {
      cor: '#d97706',
      fundo: '#fffbeb',
      borda: '#b45309',
      rotulo: meta.rotulo,
      icone: meta.icone || '⚠️',
      resumo: meta.resumo,
    };
  }
  const meta = CLASSIFICACAO_META[CLASSIFICACOES.INFORMATIVO];
  return {
    cor: '#2563eb',
    fundo: '#eff6ff',
    borda: '#1d4ed8',
    rotulo: meta.rotulo,
    icone: meta.icone || 'ℹ️',
    resumo: meta.resumo,
  };
}

export function simboloCategoria(categoriaId) {
  return glifoCategoria(categoriaId);
}

export function svgIconeCategoria(categoriaId, { size = 14 } = {}) {
  const s = Math.max(10, Math.min(28, Number(size) || 14));
  const id = String(categoriaId || '').trim();
  let inner = '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v4.5"/><circle cx="12" cy="16" r="0.8" fill="currentColor" stroke="none"/>';
  if (id === 'escada' || id === 'escadaria') {
    inner = '<path d="M4 20h4v-4h4v-4h4V8h4"/><path d="M4 13l9-9"/>';
  } else if (id === 'rua_ingreme') {
    inner = '<path d="M3 19h18"/><path d="M4 17L18 6"/><path d="M12.5 6H18v5.5"/>';
  } else if (id === 'animais') {
    inner =
      '<ellipse cx="12" cy="15.5" rx="4.3" ry="3.4" fill="currentColor" stroke="none"/>' +
      '<circle cx="6.6" cy="10.2" r="1.75" fill="currentColor" stroke="none"/>' +
      '<circle cx="10.1" cy="7.2" r="1.75" fill="currentColor" stroke="none"/>' +
      '<circle cx="14.1" cy="7.2" r="1.75" fill="currentColor" stroke="none"/>' +
      '<circle cx="17.4" cy="10.4" r="1.75" fill="currentColor" stroke="none"/>';
  } else if (id === 'terreno_irregular' || id === 'buracos' || id === 'calcada_inexistente') {
    inner =
      '<path d="M2.5 16.5l3.8-4.5 3.7 3.8 4-5.8 3.6 4.5 3.9-2.5"/>' +
      '<path d="M2.5 20h19"/>' +
      '<circle cx="6.5" cy="7.5" r="1.2" fill="currentColor" stroke="none"/>' +
      '<circle cx="17.5" cy="6.8" r="1.2" fill="currentColor" stroke="none"/>';
  } else if (
    id === 'obstrucao_passagem' ||
    id === 'obra_bloqueio' ||
    id === 'alagamento' ||
    id === 'passagem_estreita' ||
    id === 'obstaculo'
  ) {
    inner = '<circle cx="12" cy="12" r="8.5"/><path d="M7.2 16.8l9.6-9.6"/>';
  }
  return `<svg class="occ-svg-icon" viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

export function svgIconeClassificacao(classificacao, { size = 14 } = {}) {
  const s = Math.max(10, Math.min(28, Number(size) || 14));
  let inner = '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><circle cx="12" cy="8" r="0.9" fill="currentColor" stroke="none"/>';
  if (classificacao === CLASSIFICACOES.PENALIZA) {
    inner = '<path d="M12 4L3.5 19h17L12 4z"/><path d="M12 10v4.2"/><circle cx="12" cy="16.8" r="0.85" fill="currentColor" stroke="none"/>';
  } else if (classificacao === CLASSIFICACOES.EVITA) {
    inner = '<circle cx="12" cy="12" r="8.5"/><path d="M7.2 16.8l9.6-9.6"/>';
  }
  return `<svg class="occ-svg-icon" viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

export function rotuloStatusOcorrencia(status) {
  if (status === STATUS_OCORRENCIA.EM_ANALISE) return 'Em análise';
  if (status === STATUS_OCORRENCIA.RESOLVIDA) return 'Resolvida';
  if (status === STATUS_OCORRENCIA.EXPIRADA) return 'Expirada';
  return 'Ativa';
}

export function rotuloTemporalidade(temporalidade) {
  return temporalidade === TEMPORALIDADES.PERMANENTE ? 'Permanente' : 'Temporária';
}

export function formatarDistanciaCurta(metros) {
  if (!Number.isFinite(metros)) return '—';
  if (metros < 1000) return `${Math.round(metros).toLocaleString('pt-BR')} m`;
  return `${(metros / 1000).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} km`;
}

export function gerarHtmlOpcoesCategoriasEvitar(preferencias) {
  const norm = normalizarPreferencias(preferencias);
  return CATEGORIAS_OCORRENCIA.map((cat) => {
    const marcado = norm.evitarCategorias.includes(cat.id) ? 'checked' : '';
    return `<label class="prefs-cat"><input type="checkbox" value="${cat.id}" ${marcado} /><span class="prefs-cat__icon" style="color:${cat.cor || '#475569'}">${svgIconeCategoria(cat.id, { size: 12 })}</span><span>${cat.rotulo}</span></label>`;
  }).join('');
}

export function obterDetalhesCategoria(id) {
  return obterCategoriaExibicao(id);
}
