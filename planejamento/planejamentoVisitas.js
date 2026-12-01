/**
 * planejamento/planejamentoVisitas.js
 * ---------------------------------------------------------------------------
 * Inteligência de organização de visitas domiciliares (pre-batching e
 * sugestões oportunísticas de visitas próximas) para Agentes Comunitários de
 * Saúde (ACS).
 *
 * Regras essenciais:
 *  - NÃO altera o motor `core/` (usa apenas leitura de `core/geo.js` e
 *    `core/router.js` quando o grafo está disponível);
 *  - Visitas oportunísticas são SEMPRE sugestões contextuais: nunca são
 *    inseridas automaticamente na rota sem confirmação explícita do ACS;
 *  - NÃO inventa critérios, pesos ou pontuações clínicas/médicas: fornece uma
 *    interface de extensão limpa (`avaliadorClinico`) para acoplamento futuro
 *    de regras oficiais (ex.: hipertensão, diabetes, prioridade clínica);
 *  - Quando a data da última visita está ausente, informa essa limitação de
 *    forma transparente em vez de assumir ou simular datas.
 */

import { dist, project } from '../core/geo.js';
import { routeOnGraph } from '../core/router.js';
import {
  PRIORIDADE_CRONOGRAMA,
  STATUS_VISITA,
  calcularPrioridadeAutomaticaVisita,
  calcularTempoTranscorrido,
  contemTermoAtencaoCondicao,
  criarPeriodoPlanejamento,
  criarPlanoVisitasVazio,
  diasEntreDatas,
  formatarDataIsoDia,
  formatarDataPtBr,
  normalizarCapacidadeVisitas,
  normalizarPeriodoPlanejamento,
  normalizarStatusVisita,
  normalizarTextoChave,
} from './modeloVisitas.js';

const PESO_PRIORIDADE_CRONOGRAMA = Object.freeze({
  [PRIORIDADE_CRONOGRAMA.ALTA]: 30,
  [PRIORIDADE_CRONOGRAMA.MEDIA]: 15,
  [PRIORIDADE_CRONOGRAMA.BAIXA]: 5,
});

function rotuloPrioridade(prioridade) {
  if (prioridade === PRIORIDADE_CRONOGRAMA.ALTA) return 'Alta';
  if (prioridade === PRIORIDADE_CRONOGRAMA.BAIXA) return 'Baixa';
  return 'Média';
}

const PREPOSICOES_NOME = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

export function formatarNomePessoa(nome) {
  const bruto = String(nome || '').trim().replace(/\s+/g, ' ');
  if (!bruto) return '';
  const temMinuscula = /[a-záéíóúâêôãõç]/.test(bruto);
  const temMaiuscula = /[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(bruto);
  if (temMinuscula || !temMaiuscula) return bruto;
  return bruto
    .toLowerCase()
    .split(' ')
    .map((palavra, idx) => {
      if (idx > 0 && PREPOSICOES_NOME.has(palavra)) return palavra;
      return palavra.charAt(0).toUpperCase() + palavra.slice(1);
    })
    .join(' ');
}

export function formatarDistanciaProximidade(metros) {
  if (metros == null || metros === '' || !Number.isFinite(Number(metros)) || Number(metros) < 0) {
    return '';
  }
  const m = Math.round(Number(metros));
  if (m < 1000) return `${m} m`;
  return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

function coordenadaValidaVisita(obj) {
  if (!obj) return false;
  if (obj.latitude == null || obj.latitude === '' || obj.longitude == null || obj.longitude === '') {
    return false;
  }
  const lat = Number(obj.latitude);
  const lon = Number(obj.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

export function descreverDetalhesVisita(visita, { agora = Date.now() } = {}) {
  if (!visita) return null;
  const visitado = visita.visitado === true || visita.status === STATUS_VISITA.REALIZADA;
  const statusNorm = visitado
    ? STATUS_VISITA.REALIZADA
    : normalizarStatusVisita(visita.status, {
        planejada: visita.ordemPlanejamento != null || visita.planejada === true,
      });
  const tempo = calcularTempoTranscorrido(visita.ultimaVisitaEm, agora);
  const ultimaVisitaTexto = tempo.ultimaVisitaIso
    ? `${formatarDataPtBr(tempo.ultimaVisitaIso)} (${tempo.rotuloTempo})`
    : 'Histórico ausente';
  const condicaoTexto = String(visita.condicao || '').trim();
  const enderecoDigitalTexto =
    visita.enderecoDigital ||
    (coordenadaValidaVisita(visita)
      ? `${Number(visita.latitude).toFixed(5)}, ${Number(visita.longitude).toFixed(5)}`
      : 'Não informado');

  let situacaoPlanejamentoTexto = 'Fora do planejamento (base territorial)';
  if (visita.ordemPlanejamento != null) {
    situacaoPlanejamentoTexto = `Planejada (ordem #${visita.ordemPlanejamento})`;
  } else if (visita.planejada) {
    situacaoPlanejamentoTexto = 'No planejamento';
  }

  let statusVisitaTexto = 'Pendente (visitado: NÃO)';
  if (visitado) {
    statusVisitaTexto = 'Realizada (visitado: SIM)';
  } else if (statusNorm === STATUS_VISITA.NAO_REALIZADA) {
    statusVisitaTexto = 'Não realizada (visitado: NÃO)';
  }

  const prioridadeAtual =
    !visita.prioridadeCronograma || visita.prioridadeOrigem === 'automatica'
      ? calcularPrioridadeAutomaticaVisita(
          {
            condicao: visita.condicao,
            ultimaVisitaEm: visita.ultimaVisitaEm,
            status: statusNorm,
          },
          { agora },
        )
      : visita.prioridadeCronograma;

  return {
    id: visita.id || null,
    pacienteId: visita.pacienteId || null,
    idPaciente: visita.idPaciente || null,
    nome: formatarNomePessoa(visita.nome) || 'Paciente',
    idPacienteTexto: visita.idPaciente ? String(visita.idPaciente) : 'Não informado',
    enderecoDigitalTexto,
    prioridadeTexto: rotuloPrioridade(prioridadeAtual),
    prioridadeOrigem: visita.prioridadeOrigem || 'automatica',
    condicaoTexto,
    ultimaVisitaTexto,
    situacaoPlanejamentoTexto,
    statusVisitaTexto,
    visitado,
    status: statusNorm,
  };
}

function hojeIsoDe(agora = Date.now()) {
  return formatarDataIsoDia(new Date(agora)) || '2026-01-01';
}

export function calcularDiasSemVisita(ultimaVisitaEm, agora = Date.now()) {
  const iso = formatarDataIsoDia(ultimaVisitaEm);
  if (!iso) return null;
  const diff = diasEntreDatas(iso, hojeIsoDe(agora));
  if (diff == null) return null;
  return Math.max(0, diff);
}

/**
 * Cria o avaliador extensível de prioridade de visitas.
 * Hoje considera somente critérios objetivos e não clínicos:
 *   1. Pendência / visita não realizada no período;
 *   2. Tempo desde a última visita (quando informado);
 *   3. Prioridade definida pelo próprio cronograma importado;
 *   4. Proximidade / custo de desvio geográfico ou viário.
 *
 * Para integração futura de regras clínicas oficiais, injete `avaliadorClinico`:
 *   `{ id, rotulo, avaliar(visita, contexto) => { ajustePontuacao, etiquetas, motivo } }`
 */
export function criarMotorPrioridadeVisitas({ avaliadorClinico = null } = {}) {
  const clinicoAtivo =
    Boolean(avaliadorClinico) && typeof avaliadorClinico.avaliar === 'function';

  function avaliar(visita, contexto = {}) {
    const agora = contexto.agora ?? Date.now();
    const diasSemVisita = calcularDiasSemVisita(visita?.ultimaVisitaEm, agora);
    const lacunasDados = [];

    let pontuacao = 0;
    const fatores = [];

    if (visita?.status === STATUS_VISITA.NAO_REALIZADA) {
      pontuacao += 25;
      fatores.push('Visita anterior não realizada (pendente)');
    } else if (visita?.planejada && visita?.status === STATUS_VISITA.PLANEJADA) {
      pontuacao += 20;
      fatores.push('No cronograma do período');
    } else if (visita?.status !== STATUS_VISITA.REALIZADA) {
      pontuacao += 10;
      fatores.push('Cadastro territorial pendente de visita');
    }

    const prio = visita?.prioridadeCronograma || PRIORIDADE_CRONOGRAMA.MEDIA;
    pontuacao += PESO_PRIORIDADE_CRONOGRAMA[prio] || 15;
    if (prio === PRIORIDADE_CRONOGRAMA.ALTA) {
      fatores.push('Prioridade alta no cronograma');
    }

    if (diasSemVisita != null) {
      const pontosTempo = Math.min(40, Math.round(diasSemVisita * 0.6));
      pontuacao += pontosTempo;
      fatores.push(`${diasSemVisita} dia(s) sem visita`);
    } else {
      lacunasDados.push('Data da última visita não informada');
    }

    const distanciaMetros = Number.isFinite(contexto.distanciaMetros)
      ? Math.max(0, Math.round(contexto.distanciaMetros))
      : null;
    if (distanciaMetros != null) {
      const raioRef = Math.max(100, Number(contexto.raioMetros) || 400);
      const bonusProx = Math.max(0, Math.round(35 * (1 - Math.min(1, distanciaMetros / (raioRef * 1.4)))));
      pontuacao += bonusProx;
    }

    let etiquetasClinicas = [];
    if (clinicoAtivo) {
      const ext = avaliadorClinico.avaliar(visita, contexto) || {};
      if (Number.isFinite(ext.ajustePontuacao)) {
        pontuacao += ext.ajustePontuacao;
      }
      if (Array.isArray(ext.etiquetas)) {
        etiquetasClinicas = ext.etiquetas;
      }
      if (ext.motivo) {
        fatores.push(String(ext.motivo));
      }
    } else {
      lacunasDados.push('Critérios clínicos oficiais ainda não configurados');
    }

    return {
      pontuacao,
      diasSemVisita,
      distanciaMetros,
      criteriosClinicosAtivos: clinicoAtivo,
      etiquetasClinicas,
      fatores,
      lacunasDados,
    };
  }

  return {
    criteriosClinicosAtivos: clinicoAtivo,
    avaliadorClinicoId: clinicoAtivo ? avaliadorClinico.id || 'externo' : null,
    avaliar,
  };
}

export function visitaDentroDoPeriodo(visita, periodo) {
  if (!visita?.dataPrevista) return true; // visitas sem data explícita permanecem disponíveis no plano
  if (!periodo?.dataInicio || !periodo?.dataFim) return true;
  const d = formatarDataIsoDia(visita.dataPrevista);
  if (!d) return true;
  return d >= periodo.dataInicio && d <= periodo.dataFim;
}

/**
 * Organiza a fila principal de visitas do ACS para o período configurado,
 * diferenciando planejadas/prioritárias, realizadas, não realizadas e base
 * territorial elegível para aproveitamento oportunístico.
 */
export function organizarCronogramaVisitas(
  plano,
  {
    periodo = null,
    pontoReferencia = null,
    avaliadorClinico = null,
    agora = Date.now(),
  } = {},
) {
  const lista = Array.isArray(plano?.visitas) ? plano.visitas : [];
  const periodoEfetivo = criarPeriodoPlanejamento(
    periodo || plano?.periodo || {},
    agora,
  );
  const motor = criarMotorPrioridadeVisitas({ avaliadorClinico });

  const planejadasNoPeriodo = [];
  const planejadasForaPeriodo = [];
  const baseTerritorial = [];
  const realizadas = [];
  const naoRealizadas = [];

  const refXY =
    pontoReferencia &&
    Number.isFinite(Number(pontoReferencia.latitude)) &&
    Number.isFinite(Number(pontoReferencia.longitude))
      ? project(Number(pontoReferencia.longitude), Number(pontoReferencia.latitude))
      : null;

  for (const v of lista) {
    let distRef = null;
    if (refXY && Number.isFinite(v.latitude) && Number.isFinite(v.longitude)) {
      const [vx, vy] = project(v.longitude, v.latitude);
      distRef = Math.round(dist(refXY[0], refXY[1], vx, vy));
    }
    const aval = motor.avaliar(v, { agora, distanciaMetros: distRef });
    const enriquecida = {
      ...v,
      diasSemVisita: aval.diasSemVisita,
      distanciaReferenciaMetros: distRef,
      pontuacaoPlanejamento: aval.pontuacao,
      fatoresPrioridade: aval.fatores,
      lacunasDados: aval.lacunasDados,
      criteriosClinicosAtivos: aval.criteriosClinicosAtivos,
    };

    if (v.visitado === true || v.status === STATUS_VISITA.REALIZADA) {
      realizadas.push(enriquecida);
    } else if (v.status === STATUS_VISITA.NAO_REALIZADA && v.ordemPlanejamento == null && !v.planejada) {
      naoRealizadas.push(enriquecida);
    } else if (v.ordemPlanejamento == null && !v.planejada) {
      baseTerritorial.push(enriquecida);
    } else if (visitaDentroDoPeriodo(v, periodoEfetivo)) {
      planejadasNoPeriodo.push(enriquecida);
    } else {
      planejadasForaPeriodo.push(enriquecida);
    }
  }

  const ordenarPlanejadasManualPrimeiro = (a, b) => {
    const aOrd = Number.isInteger(Number(a.ordemPlanejamento)) ? Number(a.ordemPlanejamento) : null;
    const bOrd = Number.isInteger(Number(b.ordemPlanejamento)) ? Number(b.ordemPlanejamento) : null;
    if (aOrd != null && bOrd != null && aOrd !== bOrd) return aOrd - bOrd;
    if (aOrd != null && bOrd == null) return -1;
    if (aOrd == null && bOrd != null) return 1;
    if (b.pontuacaoPlanejamento !== a.pontuacaoPlanejamento) {
      return b.pontuacaoPlanejamento - a.pontuacaoPlanejamento;
    }
    const da = a.distanciaReferenciaMetros ?? Number.MAX_SAFE_INTEGER;
    const db = b.distanciaReferenciaMetros ?? Number.MAX_SAFE_INTEGER;
    if (da !== db) return da - db;
    return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR');
  };

  const ordenarPorPrioridadeEDistancia = (a, b) => {
    if (b.pontuacaoPlanejamento !== a.pontuacaoPlanejamento) {
      return b.pontuacaoPlanejamento - a.pontuacaoPlanejamento;
    }
    const da = a.distanciaReferenciaMetros ?? Number.MAX_SAFE_INTEGER;
    const db = b.distanciaReferenciaMetros ?? Number.MAX_SAFE_INTEGER;
    if (da !== db) return da - db;
    return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR');
  };

  planejadasNoPeriodo.sort(ordenarPlanejadasManualPrimeiro);
  planejadasForaPeriodo.sort(ordenarPlanejadasManualPrimeiro);
  naoRealizadas.sort(ordenarPorPrioridadeEDistancia);
  baseTerritorial.sort(ordenarPorPrioridadeEDistancia);

  return {
    periodo: periodoEfetivo,
    criteriosClinicosAtivos: motor.criteriosClinicosAtivos,
    planejadasNoPeriodo,
    planejadasForaPeriodo,
    naoRealizadas,
    realizadas,
    baseTerritorial,
    resumo: {
      total: lista.length,
      pendentesPeriodo: planejadasNoPeriodo.length,
      naoRealizadas: naoRealizadas.length,
      realizadas: realizadas.length,
      baseTerritorial: baseTerritorial.length,
      foraDoPeriodo: planejadasForaPeriodo.length,
    },
  };
}

function extrairPontosAtivosRota(rotaAtiva) {
  if (!Array.isArray(rotaAtiva)) return [];
  return rotaAtiva.filter(
    (p) => p && Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude)),
  );
}

function jaEstaNaRota(visita, pontosRota) {
  if (!pontosRota.length) return false;
  const nomeV = normalizarTextoChave(visita.nome);
  for (const p of pontosRota) {
    if (p.visitaId && p.visitaId === visita.id) return true;
    if (p.pacienteId && visita.pacienteId && p.pacienteId === visita.pacienteId) return true;
    const dLat = Math.abs(Number(p.latitude) - Number(visita.latitude));
    const dLon = Math.abs(Number(p.longitude) - Number(visita.longitude));
    if (dLat < 0.00008 && dLon < 0.00008 && (!p.rotulo || normalizarTextoChave(p.rotulo).includes(nomeV))) {
      return true;
    }
  }
  return false;
}

/**
 * Identifica sugestões oportunísticas próximas a um ponto âncora (ex.: visita
 * marcada como não realizada, posição atual do ACS ou parada selecionada),
 * sem nunca alterar automaticamente a rota do usuário.
 */
export function sugerirVisitasOportunisticas(
  plano,
  {
    pontoAncora = null,
    rotaAtiva = [],
    visitaNaoRealizada = null,
    raioMetros = 450,
    limite = 5,
    graph = null,
    avaliadorClinico = null,
    incluirForaDoPeriodo = true,
    agora = Date.now(),
  } = {},
) {
  const visitas = Array.isArray(plano?.visitas) ? plano.visitas : [];
  if (!visitas.length) return [];

  const ancora =
    pontoAncora &&
    Number.isFinite(Number(pontoAncora.latitude)) &&
    Number.isFinite(Number(pontoAncora.longitude))
      ? {
          latitude: Number(pontoAncora.latitude),
          longitude: Number(pontoAncora.longitude),
        }
      : visitaNaoRealizada &&
          Number.isFinite(Number(visitaNaoRealizada.latitude)) &&
          Number.isFinite(Number(visitaNaoRealizada.longitude))
        ? {
            latitude: Number(visitaNaoRealizada.latitude),
            longitude: Number(visitaNaoRealizada.longitude),
          }
        : null;

  if (!ancora) return [];

  const pontosRota = extrairPontosAtivosRota(rotaAtiva);
  const [ax, ay] = project(ancora.longitude, ancora.latitude);
  const motor = criarMotorPrioridadeVisitas({ avaliadorClinico });
  const periodo = plano?.periodo;

  const preCandidatos = [];
  for (const v of visitas) {
    if (v.visitado === true || v.status === STATUS_VISITA.REALIZADA) continue;
    if (visitaNaoRealizada && v.id === visitaNaoRealizada.id) continue;
    if (jaEstaNaRota(v, pontosRota)) continue;
    if (!incluirForaDoPeriodo && v.planejada && !visitaDentroDoPeriodo(v, periodo)) continue;
    if (!Number.isFinite(v.latitude) || !Number.isFinite(v.longitude)) continue;

    const [vx, vy] = project(v.longitude, v.latitude);
    const distLinha = dist(ax, ay, vx, vy);
    // Pré-filtro generoso em linha reta antes de consultar o grafo viário real
    if (distLinha > raioMetros * 1.6) continue;
    preCandidatos.push({ visita: v, distLinha });
  }

  preCandidatos.sort((a, b) => a.distLinha - b.distLinha);
  const candidatosAvaliacao = preCandidatos.slice(0, 15);
  const sugestoes = [];

  for (const cand of candidatosAvaliacao) {
    const v = cand.visita;
    let distanciaMetros = Math.round(cand.distLinha);
    let tipoDistancia = 'linha_reta';

    if (graph && Array.isArray(graph.edges) && graph.edges.length) {
      const r = routeOnGraph(
        graph,
        { lat: ancora.latitude, lon: ancora.longitude },
        { lat: v.latitude, lon: v.longitude },
      );
      if (r?.ok && Number.isFinite(r.distance)) {
        distanciaMetros = Math.round(r.distance);
        tipoDistancia = 'malha_viaria';
      }
    }

    if (distanciaMetros > raioMetros) continue;

    const aval = motor.avaliar(v, { agora, distanciaMetros, raioMetros });
    const partesMotivo = [
      `${distanciaMetros} m ${tipoDistancia === 'malha_viaria' ? 'pela via' : 'aprox.'}`,
    ];
    if (aval.diasSemVisita != null) {
      partesMotivo.push(`${aval.diasSemVisita}d sem visita`);
    } else {
      partesMotivo.push('última visita não informada');
    }
    if (v.status === STATUS_VISITA.NAO_REALIZADA) {
      partesMotivo.push('não realizada anteriormente');
    } else if (v.planejada) {
      partesMotivo.push('no cronograma');
    } else {
      partesMotivo.push('cadastro próximo');
    }

    sugestoes.push({
      visitaId: v.id,
      pacienteId: v.pacienteId,
      visita: v,
      statusVisual: STATUS_VISITA.OPORTUNISTICA_SUGERIDA,
      origemSugestao: 'oportunistica',
      distanciaMetros,
      tipoDistancia,
      diasSemVisita: aval.diasSemVisita,
      pontuacao: aval.pontuacao,
      motivoResumo: partesMotivo.join(' · '),
      lacunasDados: aval.lacunasDados,
      criteriosClinicosAtivos: aval.criteriosClinicosAtivos,
    });
  }

  sugestoes.sort((a, b) => {
    if (b.pontuacao !== a.pontuacao) return b.pontuacao - a.pontuacao;
    return a.distanciaMetros - b.distanciaMetros;
  });

  return sugestoes.slice(0, Math.max(1, limite));
}

/**
 * Pré-computa vizinhos próximos (pre-batching) para cada visita planejada,
 * acelerando sugestões imediatas em campo mesmo sem recálculo pesado.
 */
export function precomputarProximidades(
  plano,
  { raioMetros = 400, limitePorVisita = 3, graph = null, agora = Date.now() } = {},
) {
  const visitas = Array.isArray(plano?.visitas) ? plano.visitas : [];
  const mapa = {};
  for (const v of visitas) {
    if (!v.planejada || v.status === STATUS_VISITA.REALIZADA) continue;
    mapa[v.id] = sugerirVisitasOportunisticas(plano, {
      pontoAncora: { latitude: v.latitude, longitude: v.longitude },
      visitaNaoRealizada: v,
      raioMetros,
      limite: limitePorVisita,
      graph,
      agora,
    });
  }
  return mapa;
}

export function atualizarStatusVisita(
  plano,
  visitaId,
  novoStatus,
  { observacao = null, dataEfetiva = null, agora = Date.now() } = {},
) {
  if (!plano || !Array.isArray(plano.visitas)) return plano;
  const agoraIso = new Date(agora).toISOString();
  const diaHoje = formatarDataIsoDia(dataEfetiva) || hojeIsoDe(agora);
  const realizada = novoStatus === STATUS_VISITA.REALIZADA;
  let pacienteAtualizadoId = null;
  let novaUltimaVisitaPaciente = undefined;
  let novaPrioridadePaciente = undefined;

  const visitas = plano.visitas.map((v) => {
    if (v.id !== visitaId && v.pacienteId !== visitaId && v.idPaciente !== visitaId) {
      return v;
    }
    pacienteAtualizadoId = v.pacienteId;
    const eraRealizada = v.visitado === true || v.status === STATUS_VISITA.REALIZADA;
    let ultimaVisitaFinal = v.ultimaVisitaEm ?? null;
    let ultimaVisitaAnterior = v.ultimaVisitaEmAnterior;

    if (realizada) {
      if (!eraRealizada) {
        ultimaVisitaAnterior = v.ultimaVisitaEm ?? null;
      }
      ultimaVisitaFinal = diaHoje;
    } else if (eraRealizada && v.ultimaVisitaEmAnterior !== undefined) {
      ultimaVisitaFinal = v.ultimaVisitaEmAnterior;
      ultimaVisitaAnterior = undefined;
    }

    const prioridadeAtualizada =
      v.prioridadeOrigem === 'planilha'
        ? v.prioridadeCronograma
        : v.prioridadeOrigem === 'automatica' || !v.prioridadeCronograma
          ? calcularPrioridadeAutomaticaVisita(
              {
                condicao: v.condicao,
                ultimaVisitaEm: ultimaVisitaFinal,
                status: novoStatus,
              },
              { agora },
            )
          : v.prioridadeCronograma;

    novaUltimaVisitaPaciente = ultimaVisitaFinal;
    novaPrioridadePaciente = prioridadeAtualizada;
    return {
      ...v,
      status: novoStatus,
      visitado: realizada,
      ultimaVisitaEm: ultimaVisitaFinal,
      ultimaVisitaEmAnterior: ultimaVisitaAnterior,
      prioridadeCronograma: prioridadeAtualizada,
      concluidaEm: realizada ? agoraIso : null,
      observacoes: observacao != null ? String(observacao).trim() : v.observacoes,
      atualizadoEm: agoraIso,
    };
  });

  const pacientes = (plano.pacientes || []).map((p) => {
    if (!pacienteAtualizadoId || p.id !== pacienteAtualizadoId) return p;
    return {
      ...p,
      visitado: realizada,
      ultimaVisitaEm:
        novaUltimaVisitaPaciente !== undefined ? novaUltimaVisitaPaciente : p.ultimaVisitaEm,
      prioridadeCronograma:
        novaPrioridadePaciente !== undefined ? novaPrioridadePaciente : p.prioridadeCronograma,
      atualizadoEm: agoraIso,
    };
  });

  return {
    ...plano,
    atualizadoEm: agoraIso,
    pacientes,
    visitas,
  };
}

export function obterVisitasPlanejadasOrdenadas(plano, { incluirVisitadas = false } = {}) {
  const visitas = Array.isArray(plano?.visitas) ? plano.visitas : [];
  return visitas
    .filter((v) => {
      const noPlano = v.ordemPlanejamento != null || v.planejada === true;
      if (!noPlano) return false;
      if (!incluirVisitadas && (v.visitado === true || v.status === STATUS_VISITA.REALIZADA)) {
        return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => {
      const aOrd = Number.isInteger(Number(a.ordemPlanejamento))
        ? Number(a.ordemPlanejamento)
        : Number.MAX_SAFE_INTEGER;
      const bOrd = Number.isInteger(Number(b.ordemPlanejamento))
        ? Number(b.ordemPlanejamento)
        : Number.MAX_SAFE_INTEGER;
      if (aOrd !== bOrd) return aOrd - bOrd;
      return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR');
    });
}

function sincronizarPacientesComVisitas(pacientes = [], visitas = [], agoraIso) {
  const porPacId = new Map();
  for (const v of visitas) {
    if (v?.pacienteId) porPacId.set(v.pacienteId, v);
  }
  return (pacientes || []).map((p) => {
    const v = porPacId.get(p.id);
    if (!v) return p;
    return {
      ...p,
      ordemPlanejamento: v.ordemPlanejamento ?? null,
      visitado: Boolean(v.visitado === true || v.status === STATUS_VISITA.REALIZADA),
      ultimaVisitaEm: v.ultimaVisitaEm ?? p.ultimaVisitaEm ?? null,
      atualizadoEm: agoraIso,
    };
  });
}

export function definirCapacidadePlanejamento(plano, capacidade, agora = Date.now()) {
  if (!plano) return plano;
  return {
    ...plano,
    capacidadeVisitas: normalizarCapacidadeVisitas(capacidade),
    atualizadoEm: new Date(agora).toISOString(),
  };
}

function normalizarOrdensPlanejadasVisitas(visitas = [], agoraIso) {
  const pendentes = (visitas || [])
    .filter((v) => {
      const visitado = v.visitado === true || v.status === STATUS_VISITA.REALIZADA;
      return !visitado && (v.ordemPlanejamento != null || v.planejada === true);
    })
    .slice()
    .sort((a, b) => {
      const aOrd = Number.isInteger(Number(a.ordemPlanejamento))
        ? Number(a.ordemPlanejamento)
        : Number.MAX_SAFE_INTEGER;
      const bOrd = Number.isInteger(Number(b.ordemPlanejamento))
        ? Number(b.ordemPlanejamento)
        : Number.MAX_SAFE_INTEGER;
      if (aOrd !== bOrd) return aOrd - bOrd;
      return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR');
    });

  const ordemPorId = new Map();
  pendentes.forEach((v, idx) => {
    ordemPorId.set(v.id, idx + 1);
  });

  return (visitas || []).map((v) => {
    if (!ordemPorId.has(v.id)) return v;
    const novaOrdem = ordemPorId.get(v.id);
    if (v.ordemPlanejamento === novaOrdem && v.planejada === true) return v;
    return {
      ...v,
      ordemPlanejamento: novaOrdem,
      planejada: true,
      atualizadoEm: agoraIso,
    };
  });
}

export function adicionarPacienteAoPlanejamento(
  plano,
  identificador,
  { ordem = null, agora = Date.now() } = {},
) {
  if (!plano || !Array.isArray(plano.visitas)) return plano;
  const agoraIso = new Date(agora).toISOString();
  const alvo = plano.visitas.find(
    (v) => v.id === identificador || v.pacienteId === identificador || v.idPaciente === identificador,
  );
  if (!alvo) return plano;

  const alvoVisitado = alvo.visitado === true || alvo.status === STATUS_VISITA.REALIZADA;
  const alvoJaPlanejado = alvo.ordemPlanejamento != null || alvo.planejada === true;
  if (alvoVisitado || alvoJaPlanejado) {
    return plano;
  }

  const ordensAtuais = plano.visitas
    .filter((v) => v.ordemPlanejamento != null && v.id !== alvo.id && !v.visitado)
    .map((v) => Number(v.ordemPlanejamento))
    .filter((n) => Number.isInteger(n) && n >= 1);
  const proxOrdem =
    Number.isInteger(Number(ordem)) && Number(ordem) >= 1
      ? Math.trunc(Number(ordem))
      : (ordensAtuais.length ? Math.max(...ordensAtuais) : 0) + 1;

  let visitas = plano.visitas.map((v) => {
    if (v.id !== alvo.id) return v;
    return {
      ...v,
      ordemPlanejamento: proxOrdem,
      planejada: true,
      atualizadoEm: agoraIso,
    };
  });

  if (ordem == null) {
    visitas = normalizarOrdensPlanejadasVisitas(visitas, agoraIso);
  }

  const recusadosIds = (plano.recusadosIds || []).filter(
    (id) => id !== alvo.id && id !== alvo.pacienteId && id !== alvo.idPaciente,
  );

  return {
    ...plano,
    recusadosIds,
    atualizadoEm: agoraIso,
    visitas,
    pacientes: sincronizarPacientesComVisitas(plano.pacientes, visitas, agoraIso),
  };
}

export function removerPacienteDoPlanejamento(plano, identificador, { agora = Date.now() } = {}) {
  if (!plano || !Array.isArray(plano.visitas)) return plano;
  const agoraIso = new Date(agora).toISOString();
  const visitasComRemocao = plano.visitas.map((v) => {
    if (v.id !== identificador && v.pacienteId !== identificador && v.idPaciente !== identificador) {
      return v;
    }
    return {
      ...v,
      ordemPlanejamento: null,
      planejada: false,
      atualizadoEm: agoraIso,
    };
  });
  const visitas = normalizarOrdensPlanejadasVisitas(visitasComRemocao, agoraIso);
  return {
    ...plano,
    atualizadoEm: agoraIso,
    visitas,
    pacientes: sincronizarPacientesComVisitas(plano.pacientes, visitas, agoraIso),
  };
}

export function reordenarPacienteNoPlanejamento(
  plano,
  identificador,
  direcaoOuOrdem,
  { agora = Date.now() } = {},
) {
  if (!plano || !Array.isArray(plano.visitas)) return plano;
  const planejadas = obterVisitasPlanejadasOrdenadas(plano, { incluirVisitadas: false });
  const idx = planejadas.findIndex(
    (v) => v.id === identificador || v.pacienteId === identificador || v.idPaciente === identificador,
  );
  if (idx < 0) return plano;

  let destino = idx;
  if (direcaoOuOrdem === 'up' || direcaoOuOrdem === -1) {
    destino = Math.max(0, idx - 1);
  } else if (direcaoOuOrdem === 'down' || direcaoOuOrdem === 1) {
    destino = Math.min(planejadas.length - 1, idx + 1);
  } else if (Number.isInteger(Number(direcaoOuOrdem))) {
    destino = Math.min(planejadas.length - 1, Math.max(0, Number(direcaoOuOrdem) - 1));
  }
  if (destino === idx) return plano;

  const reordenadas = planejadas.slice();
  const [movida] = reordenadas.splice(idx, 1);
  reordenadas.splice(destino, 0, movida);

  const novaOrdemPorId = new Map();
  reordenadas.forEach((v, i) => {
    novaOrdemPorId.set(v.id, i + 1);
  });

  const agoraIso = new Date(agora).toISOString();
  const visitas = plano.visitas.map((v) => {
    if (!novaOrdemPorId.has(v.id)) return v;
    return {
      ...v,
      ordemPlanejamento: novaOrdemPorId.get(v.id),
      planejada: true,
      atualizadoEm: agoraIso,
    };
  });

  return {
    ...plano,
    atualizadoEm: agoraIso,
    visitas,
    pacientes: sincronizarPacientesComVisitas(plano.pacientes, visitas, agoraIso),
  };
}

export function substituirPacienteNoPlanejamento(
  plano,
  saindoId,
  entrandoId,
  { agora = Date.now() } = {},
) {
  if (!plano || !Array.isArray(plano.visitas)) return plano;
  const saindo = plano.visitas.find(
    (v) => v.id === saindoId || v.pacienteId === saindoId || v.idPaciente === saindoId,
  );
  const entrando = plano.visitas.find(
    (v) => v.id === entrandoId || v.pacienteId === entrandoId || v.idPaciente === entrandoId,
  );
  if (!saindo || !entrando || saindo.id === entrando.id) return plano;

  const entrandoVisitado =
    entrando.visitado === true || entrando.status === STATUS_VISITA.REALIZADA;
  const entrandoJaPlanejado =
    entrando.ordemPlanejamento != null || entrando.planejada === true;
  if (entrandoVisitado || entrandoJaPlanejado) return plano;

  const agoraIso = new Date(agora).toISOString();
  const planejadas = obterVisitasPlanejadasOrdenadas(plano, { incluirVisitadas: false });
  const idxSaindo = planejadas.findIndex((v) => v.id === saindo.id);
  const novaOrdemPorId = new Map();

  if (idxSaindo >= 0) {
    const novaSeq = planejadas.slice();
    novaSeq[idxSaindo] = entrando;
    novaSeq.forEach((v, i) => {
      novaOrdemPorId.set(v.id, i + 1);
    });
  } else {
    const ordemAlvo = saindo.ordemPlanejamento ?? 1;
    novaOrdemPorId.set(entrando.id, ordemAlvo);
  }

  let visitas = plano.visitas.map((v) => {
    if (v.id === saindo.id) {
      return { ...v, ordemPlanejamento: null, planejada: false, atualizadoEm: agoraIso };
    }
    if (novaOrdemPorId.has(v.id)) {
      return {
        ...v,
        ordemPlanejamento: novaOrdemPorId.get(v.id),
        planejada: true,
        atualizadoEm: agoraIso,
      };
    }
    return v;
  });

  if (idxSaindo < 0) {
    visitas = normalizarOrdensPlanejadasVisitas(visitas, agoraIso);
  }

  const recusadosIds = (plano.recusadosIds || []).filter(
    (id) => id !== entrando.id && id !== entrando.pacienteId && id !== entrando.idPaciente,
  );

  return {
    ...plano,
    recusadosIds,
    atualizadoEm: agoraIso,
    visitas,
    pacientes: sincronizarPacientesComVisitas(plano.pacientes, visitas, agoraIso),
  };
}

export function recusarRecomendacao(plano, identificador, { agora = Date.now() } = {}) {
  if (!plano) return plano;
  const alvo = (plano.visitas || []).find(
    (v) => v.id === identificador || v.pacienteId === identificador || v.idPaciente === identificador,
  );
  const idRecusa = alvo?.pacienteId || alvo?.id || identificador;
  const atual = new Set(plano.recusadosIds || []);
  atual.add(idRecusa);
  return {
    ...plano,
    recusadosIds: Array.from(atual),
    atualizadoEm: new Date(agora).toISOString(),
  };
}

export function restaurarRecomendacoesRecusadas(plano, { agora = Date.now() } = {}) {
  if (!plano) return plano;
  return {
    ...plano,
    recusadosIds: [],
    atualizadoEm: new Date(agora).toISOString(),
  };
}

export function pesquisarPacientesPlanejamento(
  plano,
  termo = '',
  { filtro = 'todos', limite = 30, agora = Date.now() } = {},
) {
  const visitas = Array.isArray(plano?.visitas) ? plano.visitas : [];
  const q = normalizarTextoChave(termo);
  const out = [];

  for (const v of visitas) {
    const visitado = v.visitado === true || v.status === STATUS_VISITA.REALIZADA;
    const planejado = v.ordemPlanejamento != null || v.planejada === true;
    if (filtro === 'disponiveis' && (visitado || planejado)) continue;
    if (filtro === 'planejados' && (visitado || !planejado)) continue;
    if (filtro === 'visitados' && !visitado) continue;
    if (filtro === 'nao_realizados' && v.status !== STATUS_VISITA.NAO_REALIZADA) continue;

    if (q) {
      const hay = normalizarTextoChave(
        `${v.nome || ''} ${v.idPaciente || ''} ${v.enderecoDigital || ''} ${v.condicao || ''} ${v.microarea || ''} ${v.enderecoTexto || ''}`,
      );
      if (!hay.includes(q)) continue;
    }

    const tempo = calcularTempoTranscorrido(v.ultimaVisitaEm, agora);
    out.push({
      ...v,
      visitado,
      planejado,
      prioridadeLabel: rotuloPrioridade(v.prioridadeCronograma),
      ultimaVisitaPtBr: tempo.ultimaVisitaIso ? formatarDataPtBr(tempo.ultimaVisitaIso) : 'Ausente',
      ...tempo,
    });
    if (out.length >= limite) break;
  }

  return out;
}

function juntarClausulasPtBr(partes = []) {
  if (!partes.length) return '';
  if (partes.length === 1) return partes[0];
  if (partes.length === 2) return `${partes[0]} e ${partes[1]}`;
  return `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

function construirMotivoRecomendacao({
  prioridade,
  condicaoAtencao,
  condicao,
  status,
  diasSemVisita,
  historicoAusente,
  proximidadeCalculavel,
  distanciaPlanejadoMetros,
  nomeMaisProximo,
}) {
  const partes = [];
  if (prioridade === PRIORIDADE_CRONOGRAMA.ALTA) {
    partes.push('com prioridade alta');
  } else if (
    prioridade === PRIORIDADE_CRONOGRAMA.MEDIA &&
    (condicaoAtencao ||
      status === STATUS_VISITA.NAO_REALIZADA ||
      (diasSemVisita != null && diasSemVisita >= 30) ||
      (proximidadeCalculavel && distanciaPlanejadoMetros != null && distanciaPlanejadoMetros <= 650))
  ) {
    partes.push('com prioridade média');
  }

  if (condicaoAtencao) {
    partes.push('condição que exige atenção');
  } else if (condicao && partes.length === 0) {
    partes.push('com condição cadastrada');
  }

  if (status === STATUS_VISITA.NAO_REALIZADA && partes.length < 3) {
    partes.push('visita anterior não realizada');
  }

  const incluiProximidade =
    proximidadeCalculavel &&
    distanciaPlanejadoMetros != null &&
    distanciaPlanejadoMetros <= 650 &&
    Boolean(nomeMaisProximo) &&
    !(prioridade === PRIORIDADE_CRONOGRAMA.ALTA && condicaoAtencao);

  if (diasSemVisita != null && diasSemVisita >= 30) {
    if (!(prioridade === PRIORIDADE_CRONOGRAMA.ALTA && condicaoAtencao && diasSemVisita < 120)) {
      partes.push(
        incluiProximidade
          ? `há ${diasSemVisita} ${diasSemVisita === 1 ? 'dia' : 'dias'} sem visita`
          : `há ${diasSemVisita} ${diasSemVisita === 1 ? 'dia' : 'dias'} sem receber visita`,
      );
    }
  } else if (historicoAusente && partes.length < 2) {
    partes.push('sem registro de última visita');
  }

  if (incluiProximidade && partes.length < 3) {
    partes.push(`próximo de ${nomeMaisProximo}`);
  }

  if (!partes.length) {
    if (prioridade === PRIORIDADE_CRONOGRAMA.MEDIA) {
      partes.push('com prioridade média');
    } else if (condicao) {
      partes.push('com condição cadastrada');
    } else if (proximidadeCalculavel && nomeMaisProximo) {
      partes.push(`próximo de ${nomeMaisProximo}`);
    } else if (diasSemVisita != null && diasSemVisita > 0) {
      partes.push(`há ${diasSemVisita} ${diasSemVisita === 1 ? 'dia' : 'dias'} sem receber visita`);
    } else {
      partes.push('disponível na base territorial');
    }
  }

  return `Paciente ${juntarClausulasPtBr(partes)}.`;
}

/**
 * Recomenda pacientes não planejados e ainda não visitados combinando:
 *  (A) Necessidade de atenção, prioridade e condição cadastrada (com precedência estrita sobre proximidade);
 *  (B) Tempo desde a última visita (tratando ausência de forma explícita);
 *  (C) Proximidade geográfica ao paciente já planejado mais próximo.
 */
export function recomendarVisitasParaPlanejamento(
  plano,
  {
    limite = 12,
    pontoReferencia = null,
    graph = null,
    agora = Date.now(),
  } = {},
) {
  const visitas = Array.isArray(plano?.visitas) ? plano.visitas : [];
  if (!visitas.length) {
    return {
      recomendacoes: [],
      capacidadeVisitas: plano?.capacidadeVisitas ?? null,
      vagasRestantes: null,
      totalElegiveis: 0,
      ancorasPlanejadas: 0,
    };
  }

  const recusados = new Set(plano?.recusadosIds || []);
  const planejadasPendentes = obterVisitasPlanejadasOrdenadas(plano, { incluirVisitadas: false });
  const planejadasTodas = obterVisitasPlanejadasOrdenadas(plano, { incluirVisitadas: true });
  const ancorasFonte = planejadasPendentes.length ? planejadasPendentes : planejadasTodas;

  const ancorasXY = [];
  for (const anc of ancorasFonte) {
    if (coordenadaValidaVisita(anc)) {
      ancorasXY.push({
        anc,
        xy: project(Number(anc.longitude), Number(anc.latitude)),
      });
    }
  }
  const refXY =
    !ancorasXY.length && coordenadaValidaVisita(pontoReferencia)
      ? project(Number(pontoReferencia.longitude), Number(pontoReferencia.latitude))
      : null;

  const candidatos = [];
  for (const v of visitas) {
    const visitado = v.visitado === true || v.status === STATUS_VISITA.REALIZADA;
    if (visitado) continue;
    if (v.ordemPlanejamento != null || v.planejada === true) continue;
    if (recusados.has(v.id) || recusados.has(v.pacienteId) || (v.idPaciente && recusados.has(v.idPaciente))) {
      continue;
    }
    if (!coordenadaValidaVisita(v)) continue;

    // (A) Necessidade de atenção, prioridade e condição registrada (sem inventar diagnósticos)
    const prio =
      v.prioridadeOrigem === 'automatica' || !v.prioridadeCronograma
        ? calcularPrioridadeAutomaticaVisita(v, { agora })
        : v.prioridadeCronograma;
    let pontosAtencao = prio === PRIORIDADE_CRONOGRAMA.ALTA ? 1000 : prio === PRIORIDADE_CRONOGRAMA.BAIXA ? 100 : 420;
    const condicao = String(v.condicao || '').trim();
    const condicaoAtencao = contemTermoAtencaoCondicao(condicao);

    if (condicao) {
      pontosAtencao += condicaoAtencao ? 180 : 75;
    }
    if (v.status === STATUS_VISITA.NAO_REALIZADA) {
      pontosAtencao += 90;
    }

    // (B) Tempo desde a última visita
    const tempo = calcularTempoTranscorrido(v.ultimaVisitaEm, agora);
    const pontosTempo = tempo.historicoAusente
      ? 35
      : Math.min(220, Math.round((tempo.diasSemVisita ?? 0) * 1.2));

    // (C) Proximidade geográfica ao paciente planejado mais próximo (limitado a <= 160 pts)
    let proximidadeCalculavel = false;
    let distanciaPlanejadoMetros = null;
    let pacientePlanejadoProximo = null;
    let pontosProximidade = 0;
    let rotuloProximidade = 'Nenhum paciente planejado como referência';
    let distReferenciaInterna = Number.MAX_SAFE_INTEGER;

    const [vx, vy] = project(Number(v.longitude), Number(v.latitude));
    if (ancorasXY.length) {
      let minDist = Infinity;
      let maisProximo = null;
      let agrupamentoProximo = 0;
      for (const itemAnc of ancorasXY) {
        const d = dist(vx, vy, itemAnc.xy[0], itemAnc.xy[1]);
        if (d <= 450) agrupamentoProximo++;
        if (d < minDist) {
          minDist = d;
          maisProximo = itemAnc.anc;
        }
      }
      if (Number.isFinite(minDist) && maisProximo) {
        proximidadeCalculavel = true;
        distanciaPlanejadoMetros = Math.round(minDist);
        const nomeRef = formatarNomePessoa(maisProximo.nome);
        pacientePlanejadoProximo = {
          id: maisProximo.id,
          nome: maisProximo.nome,
          nomeExibicao: nomeRef,
          ordemPlanejamento: maisProximo.ordemPlanejamento ?? null,
          distanciaMetros: distanciaPlanejadoMetros,
        };
        const baseProx = Math.round(130 * Math.max(0, 1 - distanciaPlanejadoMetros / 1400));
        const bonusGrupo = Math.min(30, agrupamentoProximo * 10);
        pontosProximidade = Math.min(160, baseProx + bonusGrupo);
        const distFmt = formatarDistanciaProximidade(distanciaPlanejadoMetros);
        rotuloProximidade = nomeRef ? `${distFmt} de ${nomeRef}` : distFmt;
      }
    } else if (refXY) {
      distReferenciaInterna = Math.round(dist(vx, vy, refXY[0], refXY[1]));
    }

    const pontuacao = pontosAtencao + pontosTempo + pontosProximidade;
    const motivoResumo = construirMotivoRecomendacao({
      prioridade: prio,
      condicaoAtencao,
      condicao,
      status: v.status,
      diasSemVisita: tempo.diasSemVisita,
      historicoAusente: tempo.historicoAusente,
      proximidadeCalculavel,
      distanciaPlanejadoMetros,
      nomeMaisProximo: pacientePlanejadoProximo?.nomeExibicao || '',
    });

    const ultimaVisitaPtBr = tempo.ultimaVisitaIso
      ? formatarDataPtBr(tempo.ultimaVisitaIso)
      : 'Histórico ausente';
    const ultimaVisitaResumo = tempo.ultimaVisitaIso
      ? `${ultimaVisitaPtBr} (${tempo.rotuloTempo})`
      : 'Histórico ausente';
    const identificacaoResumo = [
      v.idPaciente ? `ID ${v.idPaciente}` : '',
      v.enderecoDigital || v.codigoCompleto || 'Sem Plus Code',
    ]
      .filter(Boolean)
      .join(' · ');

    candidatos.push({
      id: v.id,
      visitaId: v.id,
      pacienteId: v.pacienteId,
      idPaciente: v.idPaciente,
      nome: formatarNomePessoa(v.nome),
      nomeOriginal: v.nome,
      enderecoDigital: v.enderecoDigital || v.codigoCompleto || '',
      identificacaoResumo,
      enderecoTexto: v.enderecoTexto || '',
      microarea: v.microarea || '',
      latitude: Number(v.latitude),
      longitude: Number(v.longitude),
      prioridade: prio,
      prioridadeCronograma: prio,
      prioridadeLabel: rotuloPrioridade(prio),
      condicao,
      condicaoAtencao,
      ultimaVisitaEm: tempo.ultimaVisitaIso,
      ultimaVisitaPtBr,
      ultimaVisitaResumo,
      diasSemVisita: tempo.diasSemVisita,
      historicoAusente: tempo.historicoAusente,
      rotuloTempo: tempo.rotuloTempo,
      proximidadeCalculavel,
      distanciaPlanejadoMetros,
      pacientePlanejadoProximo,
      rotuloProximidade,
      distReferenciaInterna,
      pontosAtencao,
      pontosTempo,
      pontosProximidade,
      pontuacao,
      motivos: [motivoResumo],
      motivoResumo,
    });
  }

  candidatos.sort((a, b) => {
    if (b.pontuacao !== a.pontuacao) return b.pontuacao - a.pontuacao;
    const da = a.diasSemVisita ?? -1;
    const db = b.diasSemVisita ?? -1;
    if (db !== da) return db - da;
    const distA = a.distanciaPlanejadoMetros ?? a.distReferenciaInterna ?? Number.MAX_SAFE_INTEGER;
    const distB = b.distanciaPlanejadoMetros ?? b.distReferenciaInterna ?? Number.MAX_SAFE_INTEGER;
    if (distA !== distB) return distA - distB;
    return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR');
  });

  const selecionadas = candidatos.slice(0, Math.max(1, limite));
  if (graph && Array.isArray(graph.edges) && graph.edges.length && ancorasXY.length) {
    for (const rec of selecionadas.slice(0, 8)) {
      const refAnc = ancorasXY.find((a) => a.anc.id === rec.pacientePlanejadoProximo?.id)?.anc;
      if (!refAnc) continue;
      const r = routeOnGraph(
        graph,
        { lat: refAnc.latitude, lon: refAnc.longitude },
        { lat: rec.latitude, lon: rec.longitude },
      );
      if (r?.ok && Number.isFinite(r.distance)) {
        rec.distanciaViariaMetros = Math.round(r.distance);
      }
    }
  }

  const cap = normalizarCapacidadeVisitas(plano?.capacidadeVisitas);
  const vagasRestantes = cap != null ? Math.max(0, cap - planejadasPendentes.length) : null;

  return {
    recomendacoes: selecionadas,
    capacidadeVisitas: cap,
    vagasRestantes,
    totalElegiveis: candidatos.length,
    ancorasPlanejadas: ancorasXY.length,
  };
}

/**
 * Converte uma visita/paciente do planejamento para o formato padrão de parada
 * consumido por `core/pontoTrajeto.js` e `core/rotaParadas.js`.
 */
export function converterVisitaParaPontoTrajeto(visita, rotulo = 'Parada') {
  if (!visita || !Number.isFinite(visita.latitude) || !Number.isFinite(visita.longitude)) {
    return null;
  }
  const codigo = visita.enderecoDigital || visita.codigoCompleto || '';
  return {
    rotulo: `${rotulo} · ${visita.nome}`,
    nomePaciente: visita.nome,
    visitaId: visita.id,
    pacienteId: visita.pacienteId || null,
    enderecoDigital: codigo,
    codigoNormalizado: codigo,
    codigoCompleto: visita.codigoCompleto || codigo,
    latitude: Number(visita.latitude),
    longitude: Number(visita.longitude),
    origem: 'planejamento',
    status: 'CONVERTIDO',
    mensagem: visita.enderecoTexto
      ? `Visita: ${visita.nome} (${visita.enderecoTexto})`
      : `Visita: ${visita.nome}`,
  };
}

export function planejarVisitasPeriodo(
  pacientesOuRegistros = [],
  {
    periodo = 'livre',
    capacidadeVisitas = null,
    origemCoord = null,
    visitasAnteriores = [],
    agora = Date.now(),
  } = {},
) {
  const periodoNorm = normalizarPeriodoPlanejamento(periodo);
  const planoBase = criarPlanoVisitasVazio(
    { tipo: periodoNorm, capacidadeVisitas },
    agora,
  );
  const antPorPaciente = new Map();
  for (const v of visitasAnteriores || []) {
    if (v?.pacienteId) antPorPaciente.set(v.pacienteId, v);
    if (v?.id) antPorPaciente.set(v.id, v);
  }

  planoBase.pacientes = Array.isArray(pacientesOuRegistros) ? [...pacientesOuRegistros] : [];
  planoBase.visitas = planoBase.pacientes
    .filter((p) => p && Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude)))
    .map((p, idx) => {
      const pacId = p.id || p.idPaciente || `pac-${idx + 1}`;
      const prev = antPorPaciente.get(pacId);
      const ordemPlanejamento =
        p.ordemPlanejamento !== undefined
          ? p.ordemPlanejamento
          : (prev?.ordemPlanejamento ?? null);
      const planejadaBool =
        ordemPlanejamento != null
          ? true
          : p.planejada !== undefined
            ? Boolean(p.planejada)
            : Boolean(prev?.planejada);
      const visitadoBool = Boolean(
        prev?.visitado === true ||
          prev?.status === STATUS_VISITA.REALIZADA ||
          p.visitado === true ||
          p.status === STATUS_VISITA.REALIZADA,
      );
      const statusBase = visitadoBool
        ? STATUS_VISITA.REALIZADA
        : prev?.status
          ? normalizarStatusVisita(prev.status, { planejada: planejadaBool })
          : normalizarStatusVisita(p.status, { planejada: planejadaBool });
      const ultimaFinal = visitadoBool
        ? (prev?.ultimaVisitaEm || p.ultimaVisitaEm || null)
        : (p.ultimaVisitaEm ?? prev?.ultimaVisitaEm ?? null);
      const condicaoFinal = p.condicao ?? prev?.condicao ?? '';
      const prioridadeOrigemFinal =
        p.prioridadeOrigem ||
        (p.prioridadeCronograma ? 'planilha' : prev?.prioridadeOrigem || 'automatica');
      const prioridadeFinal =
        prioridadeOrigemFinal === 'planilha' && p.prioridadeCronograma
          ? p.prioridadeCronograma
          : calcularPrioridadeAutomaticaVisita(
              { condicao: condicaoFinal, ultimaVisitaEm: ultimaFinal, status: statusBase },
              { agora },
            );
      return {
        id: prev?.id || `vis-${pacId}`,
        pacienteId: pacId,
        chaveDeduplicacao: p.chaveDeduplicacao || pacId,
        idPaciente: p.idPaciente || pacId,
        nome: p.nome || `Paciente ${idx + 1}`,
        enderecoDigital: p.enderecoDigital || '',
        codigoCompleto: p.codigoCompleto || p.enderecoDigital || '',
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        enderecoTexto: p.enderecoTexto || '',
        microarea: p.microarea || '',
        dataPrevista: p.dataPrevista ?? prev?.dataPrevista ?? null,
        ultimaVisitaEm: ultimaFinal,
        prioridadeCronograma: prioridadeFinal,
        prioridadeOrigem: prioridadeOrigemFinal,
        condicao: condicaoFinal,
        ordemPlanejamento,
        planejada: planejadaBool,
        visitado: visitadoBool,
        status: statusBase,
        observacoes: p.observacoes || prev?.observacoes || '',
        extras: { ...(prev?.extras || {}), ...(p.extras || {}) },
        atualizadoEm: prev?.atualizadoEm || new Date(agora).toISOString(),
      };
    });

  const org = organizarCronogramaVisitas(planoBase, {
    periodo: planoBase.periodo,
    pontoReferencia: origemCoord,
    agora,
  });

  const formatar = (v) => ({
    ...v,
    pontuacaoPrioridade: v.pontuacaoPlanejamento ?? 0,
    motivosPrioridade: Array.isArray(v.fatoresPrioridade) ? v.fatoresPrioridade : [],
  });

  const visitasOrdenadas = [
    ...org.planejadasNoPeriodo.map(formatar),
    ...org.naoRealizadas.map(formatar),
    ...org.baseTerritorial.map(formatar),
    ...org.planejadasForaPeriodo.map(formatar),
    ...org.realizadas.map(formatar),
  ];

  return {
    ...planoBase,
    periodo: periodoNorm,
    periodoInfo: org.periodo,
    resumo: org.resumo,
    visitas: visitasOrdenadas,
  };
}

function extrairAmostraCoordenadas(geometry) {
  const coords = [];
  if (!geometry) return coords;
  if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
    coords.push(...geometry.coordinates);
  } else if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
    for (const part of geometry.coordinates) {
      if (Array.isArray(part)) coords.push(...part);
    }
  }
  if (coords.length <= 12) return coords;
  const passo = Math.max(1, Math.floor(coords.length / 12));
  const amostra = [];
  for (let i = 0; i < coords.length; i += passo) amostra.push(coords[i]);
  amostra.push(coords[coords.length - 1]);
  return amostra;
}

export function sugerirVisitasProximasAoTrajeto({
  pacientes = [],
  visitasPlanejadas = [],
  routeGeometry = null,
  pontoAncora = null,
  rotaAtiva = [],
  raioMetros = 220,
  limite = 5,
  graph = null,
  agora = Date.now(),
} = {}) {
  const porPaciente = new Map();
  for (const v of visitasPlanejadas || []) {
    if (v) porPaciente.set(v.pacienteId || v.id, v);
  }
  const visitasCandidatas = [];
  for (const v of visitasPlanejadas || []) {
    if (v && v.visitado !== true && v.status !== STATUS_VISITA.REALIZADA) {
      visitasCandidatas.push(v);
    }
  }
  for (const p of pacientes || []) {
    const pacId = p?.id || p?.idPaciente;
    if (!p || !pacId || porPaciente.has(pacId) || p.visitado === true) continue;
    if (!Number.isFinite(Number(p.latitude)) || !Number.isFinite(Number(p.longitude))) continue;
    visitasCandidatas.push({
      id: `sug-${pacId}`,
      pacienteId: pacId,
      nome: p.nome,
      enderecoDigital: p.enderecoDigital || '',
      latitude: Number(p.latitude),
      longitude: Number(p.longitude),
      ultimaVisitaEm: p.ultimaVisitaEm ?? null,
      prioridadeCronograma: p.prioridadeCronograma || PRIORIDADE_CRONOGRAMA.MEDIA,
      condicao: p.condicao || '',
      ordemPlanejamento: p.ordemPlanejamento ?? null,
      planejada: false,
      visitado: false,
      status: STATUS_VISITA.PLANEJADA,
    });
  }

  if (!visitasCandidatas.length) return [];
  const planoTemp = { visitas: visitasCandidatas };

  const ancoras = [];
  if (pontoAncora && Number.isFinite(Number(pontoAncora.latitude)) && Number.isFinite(Number(pontoAncora.longitude))) {
    ancoras.push(pontoAncora);
  }
  for (const [lon, lat] of extrairAmostraCoordenadas(routeGeometry)) {
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      ancoras.push({ latitude: lat, longitude: lon });
    }
  }
  if (!ancoras.length) return [];

  const melhores = new Map();
  for (const anc of ancoras) {
    const lista = sugerirVisitasOportunisticas(planoTemp, {
      pontoAncora: anc,
      rotaAtiva,
      raioMetros,
      limite,
      graph,
      agora,
    });
    for (const s of lista) {
      const k = s.pacienteId || s.visitaId;
      const atual = melhores.get(k);
      if (!atual || s.distanciaMetros < atual.distanciaMetros) {
        melhores.set(k, s);
      }
    }
  }

  return [...melhores.values()]
    .filter(
      (s) =>
        s.visita?.planejada === false ||
        s.visita?.status === STATUS_VISITA.NAO_REALIZADA ||
        s.visita?.status === STATUS_VISITA.OPORTUNISTICA_SUGERIDA,
    )
    .sort((a, b) => (b.pontuacao - a.pontuacao) || (a.distanciaMetros - b.distanciaMetros))
    .slice(0, Math.max(1, limite))
    .map((s) => ({
      id: s.visitaId,
      visitaId: s.visitaId,
      pacienteId: s.pacienteId,
      nome: s.visita?.nome || '',
      latitude: s.visita?.latitude,
      longitude: s.visita?.longitude,
      enderecoDigital: s.visita?.enderecoDigital || '',
      status: STATUS_VISITA.OPORTUNISTICA_SUGERIDA,
      distanciaTrajetoMetros: s.distanciaMetros,
      pontuacaoPrioridade: s.pontuacao,
      motivosPrioridade: [s.motivoResumo].filter(Boolean),
      motivoResumo: s.motivoResumo,
    }));
}

