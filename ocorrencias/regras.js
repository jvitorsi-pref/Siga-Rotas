/**
 * Regras de negócio compartilhadas para ocorrências colaborativas:
 *  - Associação precisa a segmentos da rede viária (evitando ruas paralelas);
 *  - Cadastro, validação e geração de ID determinístico/único;
 *  - Interações colaborativas (confirmar, sinalizar resolvida, contestar) sem duplicidade;
 *  - Expiração exclusiva de ocorrências temporárias (permanentes nunca expiram pelo tempo);
 *  - Avaliação de impacto conforme classificação da ocorrência x preferência do usuário.
 */

import { project, unproject, dist, projectPointOnSegment } from '../core/geo.js';
import { routeOnGraph } from '../core/router.js';
import {
  ACOES_COLABORATIVAS,
  CLASSIFICACOES,
  ESCOPOS_GEOMETRIA_OCORRENCIA,
  STATUS_OCORRENCIA,
  TEMPORALIDADES,
  TIPOS_GEOMETRIA_OCORRENCIA,
  normalizarCategoriaLegado,
  normalizarEscopoGeometria,
  obterCategoria,
  obterCategoriaExibicao,
  obterEscopoPadraoCategoria,
  validarClassificacao,
} from './catalogo.js';
import {
  ESCALAS_PENALIDADE,
  MODOS_PREFERENCIA,
  normalizarPreferencias,
} from './preferencias.js';

export const RAIO_IMPACTO_PONTO_M = 1.5;

function gerarIdOcorrencia(agoraMs) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `occ_${agoraMs.toString(36)}_${rand}`;
}

function limparDescricao(raw) {
  if (raw == null) return '';
  return String(raw).trim().replace(/\s+/g, ' ').slice(0, 280);
}

function distanciaAteAresta(edge, x, y) {
  const c = edge.coords;
  if (!Array.isArray(c) || c.length < 2) return null;
  let melhor = null;
  let comprimentoAcumulado = 0;
  for (let i = 0; i < c.length - 1; i++) {
    const segLen = dist(c[i][0], c[i][1], c[i + 1][0], c[i + 1][1]);
    const pr = projectPointOnSegment(x, y, c[i][0], c[i][1], c[i + 1][0], c[i + 1][1]);
    if (!melhor || pr.dist < melhor.dist) {
      const pos = comprimentoAcumulado + segLen * pr.t;
      melhor = {
        dist: pr.dist,
        x: pr.x,
        y: pr.y,
        segIdx: i,
        t: pr.t,
        pos,
      };
    }
    comprimentoAcumulado += segLen;
  }
  return melhor
    ? {
        ...melhor,
        fraction: edge.length > 0 ? Math.min(1, Math.max(0, melhor.pos / edge.length)) : 0,
      }
    : null;
}

function nomeLogradouroDaAresta(edge) {
  const p = edge?.props || {};
  return p.DSC_LOGRADOURO || (p.NOM_LOGRADOURO ? `RUA ${p.NOM_LOGRADOURO}` : 'Eixo sem nome');
}

export function interpolarPontoNaAresta(edge, pos) {
  if (!edge?.coords?.length) return [0, 0];
  const alvo = Math.max(0, Math.min(edge.length || 0, Number(pos) || 0));
  let acc = 0;
  for (let i = 1; i < edge.coords.length; i++) {
    const [x1, y1] = edge.coords[i - 1];
    const [x2, y2] = edge.coords[i];
    const d = dist(x1, y1, x2, y2);
    if (acc + d >= alvo) {
      const t = d > 0 ? (alvo - acc) / d : 0;
      return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
    }
    acc += d;
  }
  const last = edge.coords[edge.coords.length - 1];
  return [last[0], last[1]];
}

export function recortarSubtrechoAresta(edge, posA, posB) {
  if (!edge?.coords?.length) return [];
  const inicio = Math.max(0, Math.min(edge.length || 0, Math.min(posA, posB)));
  const fim = Math.max(0, Math.min(edge.length || 0, Math.max(posA, posB)));
  const pts = [];
  const push = (p) => {
    const ultimo = pts[pts.length - 1];
    if (!ultimo || Math.abs(ultimo[0] - p[0]) > 1e-6 || Math.abs(ultimo[1] - p[1]) > 1e-6) {
      pts.push([p[0], p[1]]);
    }
  };
  push(interpolarPontoNaAresta(edge, inicio));
  let acc = 0;
  for (let i = 1; i < edge.coords.length; i++) {
    const a = edge.coords[i - 1];
    const b = edge.coords[i];
    const d = dist(a[0], a[1], b[0], b[1]);
    const vEnd = acc + d;
    if (vEnd > inicio + 1e-5 && vEnd < fim - 1e-5) push([b[0], b[1]]);
    acc = vEnd;
  }
  push(interpolarPontoNaAresta(edge, fim));
  if (pts.length === 1 && edge.coords.length >= 2) {
    push(interpolarPontoNaAresta(edge, Math.min(edge.length || 0, inicio + 0.5)));
  }
  return pts;
}

export function extrairCoordenadasLineStringAresta(edge, posA = 0, posB = edge?.length ?? 0) {
  const metricos = recortarSubtrechoAresta(edge, posA, posB);
  return metricos.map(([x, y]) => {
    const [lon, lat] = unproject(x, y);
    return [Number(lon.toFixed(7)), Number(lat.toFixed(7))];
  });
}

function comprimentoCoordenadasLonLat(coords = []) {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let total = 0;
  let prev = project(coords[0][0], coords[0][1]);
  for (let i = 1; i < coords.length; i++) {
    const cur = project(coords[i][0], coords[i][1]);
    total += dist(prev[0], prev[1], cur[0], cur[1]);
    prev = cur;
  }
  return Math.round(total * 10) / 10;
}

export function ehOcorrenciaPontual(occ) {
  if (!occ) return true;
  const tipoRaw = occ.tipoGeometria || occ.geometria?.type || occ.localizacao?.tipoGeometria;
  if (tipoRaw === TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING || tipoRaw === 'LineString' || tipoRaw === 'segmento') {
    return false;
  }
  if (tipoRaw === TIPOS_GEOMETRIA_OCORRENCIA.POINT || tipoRaw === 'Point' || tipoRaw === 'ponto') {
    return true;
  }
  return obterEscopoPadraoCategoria(occ.categoria) === ESCOPOS_GEOMETRIA_OCORRENCIA.PONTO;
}

/**
 * Identifica o segmento da rede viária correspondente a `(latitude, longitude)`,
 * devolvendo o trecho principal e outros candidatos próximos (útil para desambiguar
 * ruas paralelas ou esquinas antes de gravar).
 */
export function associarSegmentoDaRede(graph, entrada = {}) {
  const lat = Number(entrada.latitude);
  const lon = Number(entrada.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return {
      ok: false,
      reason: 'COORDENADA_INVALIDA',
      message: 'Coordenadas inválidas para registrar ocorrência.',
      candidatos: [],
      principal: null,
    };
  }
  if (!graph || !Array.isArray(graph.edges) || !graph.edges.length) {
    return {
      ok: false,
      reason: 'REDE_VAZIA',
      message: 'A rede viária ainda não foi carregada.',
      candidatos: [],
      principal: null,
    };
  }

  const maxRaioM = Number.isFinite(entrada.maxRaioM) ? entrada.maxRaioM : 45;
  const [x, y] = project(lon, lat);

  const edgeIds = new Set();
  if (graph.edgeIndex) {
    const minRing = Math.max(1, Math.ceil(maxRaioM / graph.edgeIndex.cellSize));
    graph.edgeIndex.queryExpanding(x, y, maxRaioM + graph.edgeIndex.cellSize, (cands, ring) => {
      for (const c of cands) edgeIds.add(c.edgeId);
      return ring >= minRing && edgeIds.size > 0 && (ring - 1) * graph.edgeIndex.cellSize > maxRaioM;
    });
  } else {
    for (const e of graph.edges) edgeIds.add(e.id);
  }

  const candidatosPorChave = new Map();
  for (const edgeId of edgeIds) {
    const edge = graph.edges[edgeId];
    if (!edge || edge.connector) continue;
    const proj = distanciaAteAresta(edge, x, y);
    if (!proj || proj.dist > maxRaioM) continue;

    const [snappedLon, snappedLat] = unproject(proj.x, proj.y);
    const chave = `${edge.featureId}:${edge.partId}:${edge.id}`;
    const item = {
      edgeId: edge.id,
      featureId: edge.featureId,
      partId: edge.partId ?? 0,
      codLog: edge.props?.COD_LOG ?? null,
      logradouro: nomeLogradouroDaAresta(edge),
      oficial: Number(edge.props?.COD_LOG) !== 0,
      distanciaAoEixoM: Math.round(proj.dist * 10) / 10,
      dist: proj.dist,
      latitude: snappedLat,
      longitude: snappedLon,
      fraction: Math.round(proj.fraction * 1000) / 1000,
      posM: Math.round(proj.pos * 100) / 100,
      segmentoAssinatura: `${edge.featureId}:${edge.partId ?? 0}:${Math.round(proj.x)}:${Math.round(proj.y)}`,
      comprimentoTrechoM: Math.round(edge.length * 10) / 10,
    };

    const prev = candidatosPorChave.get(chave);
    if (!prev || item.dist < prev.dist) {
      candidatosPorChave.set(chave, item);
    }
  }

  // Deduplica por featureId quando a mesma feição aparece com várias sub-arestas,
  // mantendo a sub-aresta mais próxima de cada via distinta.
  const melhorPorFeature = new Map();
  for (const c of candidatosPorChave.values()) {
    const prev = melhorPorFeature.get(c.featureId);
    if (!prev || c.dist < prev.dist) {
      melhorPorFeature.set(c.featureId, c);
    }
  }

  const candidatos = [...melhorPorFeature.values()]
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 5);

  if (!candidatos.length) {
    return {
      ok: false,
      reason: 'SEGMENTO_NAO_ENCONTRADO',
      message: `Nenhum trecho viário encontrado a até ${maxRaioM} m do ponto selecionado.`,
      candidatos: [],
      principal: null,
    };
  }

  const preferido = entrada.featureIdPreferido != null
    ? candidatos.find((c) => Number(c.featureId) === Number(entrada.featureIdPreferido))
    : null;
  const principal = preferido || candidatos[0];
  const temRuasProximas =
    candidatos.length >= 2 && candidatos[1].dist - candidatos[0].dist <= 12;

  const edgePrincipal = graph.edges[principal.edgeId];
  const geometriaTrecho = edgePrincipal
    ? {
        type: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING,
        coordinates: extrairCoordenadasLineStringAresta(edgePrincipal, 0, edgePrincipal.length),
      }
    : null;

  return {
    ok: true,
    principal,
    candidatos,
    temRuasProximas,
    geometriaTrecho,
  };
}

/**
 * Delimita um segmento/trecho específico da via entre `pontoInicio` e `pontoFim`,
 * reutilizando a geometria real da malha viária (inclusive quando o trecho
 * selecionado percorre múltiplos segmentos contíguos da rua).
 */
export function associarTrechoDelimitado(graph, entrada = {}) {
  const inicioLat = Number(entrada.pontoInicio?.latitude ?? entrada.latitude);
  const inicioLon = Number(entrada.pontoInicio?.longitude ?? entrada.longitude);
  const fimLat = Number(entrada.pontoFim?.latitude);
  const fimLon = Number(entrada.pontoFim?.longitude);
  const maxRaioM = Number.isFinite(entrada.maxRaioM) ? entrada.maxRaioM : 45;

  const segInicio = associarSegmentoDaRede(graph, {
    latitude: inicioLat,
    longitude: inicioLon,
    featureIdPreferido: entrada.featureIdPreferido ?? null,
    maxRaioM,
  });
  if (!segInicio.ok) return segInicio;

  if (!Number.isFinite(fimLat) || !Number.isFinite(fimLon)) {
    const edge = graph.edges[segInicio.principal.edgeId];
    const coords = edge ? extrairCoordenadasLineStringAresta(edge, 0, edge.length) : [];
    const segmentosAfetados = edge
      ? [{
          edgeId: edge.id,
          featureId: edge.featureId,
          partId: edge.partId ?? 0,
          inicioM: 0,
          fimM: Math.round(edge.length * 100) / 100,
          fracaoInicio: 0,
          fracaoFim: 1,
          completo: true,
        }]
      : [];
    return {
      ...segInicio,
      tipoGeometria: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING,
      geometria: { type: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING, coordinates: coords },
      extensaoMetros: edge ? Math.round(edge.length * 10) / 10 : 0,
      segmentosAfetados,
      pontoInicio: {
        latitude: segInicio.principal.latitude,
        longitude: segInicio.principal.longitude,
        fracaoNoEixo: 0,
      },
      pontoFim: {
        latitude: segInicio.principal.latitude,
        longitude: segInicio.principal.longitude,
        fracaoNoEixo: 1,
      },
    };
  }

  const segFim = associarSegmentoDaRede(graph, {
    latitude: fimLat,
    longitude: fimLon,
    featureIdPreferido: segInicio.principal.featureId,
    maxRaioM,
  });
  if (!segFim.ok) {
    return {
      ...segFim,
      message: 'Ponto final fora da área viária próxima ao trecho.',
    };
  }

  const pIni = segInicio.principal;
  const pFim = segFim.principal;

  // Caso 1: início e fim sobre a mesma aresta do grafo — recorte exato ao longo do eixo
  if (pIni.edgeId === pFim.edgeId) {
    const edge = graph.edges[pIni.edgeId];
    const [xA, yA] = project(pIni.longitude, pIni.latitude);
    const [xB, yB] = project(pFim.longitude, pFim.latitude);
    const prA = distanciaAteAresta(edge, xA, yA);
    const prB = distanciaAteAresta(edge, xB, yB);
    const posA = prA ? prA.pos : 0;
    const posB = prB ? prB.pos : edge.length;
    let inicioM = Math.min(posA, posB);
    let fimM = Math.max(posA, posB);
    if (fimM - inicioM < 2 && edge.length > 0) {
      // Dois cliques praticamente no mesmo lugar: expande para segmento curto ou inteiro se aresta curta
      if (edge.length <= 12) {
        inicioM = 0;
        fimM = edge.length;
      } else {
        const meio = (inicioM + fimM) / 2;
        inicioM = Math.max(0, meio - 5);
        fimM = Math.min(edge.length, meio + 5);
      }
    }
    const coords = extrairCoordenadasLineStringAresta(edge, inicioM, fimM);
    const completo = inicioM <= 1 && fimM >= edge.length - 1;
    const meioM = (inicioM + fimM) / 2;
    const [meioX, meioY] = interpolarPontoNaAresta(edge, meioM);
    const [meioLon, meioLat] = unproject(meioX, meioY);

    return {
      ok: true,
      tipoGeometria: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING,
      principal: {
        ...pIni,
        latitude: meioLat,
        longitude: meioLon,
        fraction: edge.length > 0 ? Math.round((meioM / edge.length) * 1000) / 1000 : pIni.fraction,
      },
      candidatos: segInicio.candidatos,
      temRuasProximas: segInicio.temRuasProximas,
      geometria: { type: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING, coordinates: coords },
      extensaoMetros: Math.round((fimM - inicioM) * 10) / 10,
      segmentosAfetados: [
        {
          edgeId: edge.id,
          featureId: edge.featureId,
          partId: edge.partId ?? 0,
          inicioM: Math.round(inicioM * 100) / 100,
          fimM: Math.round(fimM * 100) / 100,
          fracaoInicio: edge.length > 0 ? Math.round((inicioM / edge.length) * 1000) / 1000 : 0,
          fracaoFim: edge.length > 0 ? Math.round((fimM / edge.length) * 1000) / 1000 : 1,
          completo,
        },
      ],
      pontoInicio: {
        latitude: pIni.latitude,
        longitude: pIni.longitude,
        fracaoNoEixo: pIni.fraction,
      },
      pontoFim: {
        latitude: pFim.latitude,
        longitude: pFim.longitude,
        fracaoNoEixo: pFim.fraction,
      },
    };
  }

  // Caso 2: início e fim em arestas diferentes — traça pela rede entre início e fim
  const caminho = routeOnGraph(
    graph,
    { lon: pIni.longitude, lat: pIni.latitude },
    { lon: pFim.longitude, lat: pFim.latitude },
    { maxSnapDistance: Math.max(maxRaioM, 60) },
  );

  if (caminho.ok && caminho.geometry?.coordinates?.length >= 2 && caminho.distance <= 1500) {
    const segmentosAfetados = [];
    const agregados = new Map();
    for (const leg of caminho.legs || []) {
      for (const segRef of leg.segments || []) {
        let baseEdgeId = null;
        if (typeof segRef === 'number') baseEdgeId = segRef;
        else if (typeof segRef === 'string' && segRef.startsWith('tmp:')) {
          const n = Number(segRef.split(':')[1]);
          if (Number.isFinite(n)) baseEdgeId = n;
        }
        const edge = baseEdgeId != null ? graph.edges[baseEdgeId] : null;
        if (!edge || edge.connector) continue;

        let inicioM = 0;
        let fimM = edge.length;
        if (edge.id === pIni.edgeId) {
          const [xi, yi] = project(pIni.longitude, pIni.latitude);
          const pr = distanciaAteAresta(edge, xi, yi);
          if (pr) {
            // Verifica qual extremidade está mais próxima do restante do caminho
            const [xf, yf] = project(pFim.longitude, pFim.latitude);
            const s = edge.coords[0];
            const e = edge.coords[edge.coords.length - 1];
            if (dist(s[0], s[1], xf, yf) < dist(e[0], e[1], xf, yf)) {
              inicioM = 0;
              fimM = pr.pos;
            } else {
              inicioM = pr.pos;
              fimM = edge.length;
            }
          }
        } else if (edge.id === pFim.edgeId) {
          const [xf, yf] = project(pFim.longitude, pFim.latitude);
          const pr = distanciaAteAresta(edge, xf, yf);
          if (pr) {
            const [xi, yi] = project(pIni.longitude, pIni.latitude);
            const s = edge.coords[0];
            const e = edge.coords[edge.coords.length - 1];
            if (dist(s[0], s[1], xi, yi) < dist(e[0], e[1], xi, yi)) {
              inicioM = 0;
              fimM = pr.pos;
            } else {
              inicioM = pr.pos;
              fimM = edge.length;
            }
          }
        }

        const a = Math.min(inicioM, fimM);
        const b = Math.max(inicioM, fimM);
        if (b - a < 0.3 && edge.length >= 1) continue;
        const completo = a <= 1 && b >= edge.length - 1;
        if (!agregados.has(edge.id)) {
          agregados.set(edge.id, {
            edgeId: edge.id,
            featureId: edge.featureId,
            partId: edge.partId ?? 0,
            inicioM: Math.round(a * 100) / 100,
            fimM: Math.round(b * 100) / 100,
            fracaoInicio: edge.length > 0 ? Math.round((a / edge.length) * 1000) / 1000 : 0,
            fracaoFim: edge.length > 0 ? Math.round((b / edge.length) * 1000) / 1000 : 1,
            completo,
          });
        }
      }
    }
    for (const s of agregados.values()) segmentosAfetados.push(s);

    const coords = caminho.geometry.coordinates.map(([lonC, latC]) => [
      Number(lonC.toFixed(7)),
      Number(latC.toFixed(7)),
    ]);
    const midCoord = coords[Math.floor(coords.length / 2)] || [pIni.longitude, pIni.latitude];

    return {
      ok: true,
      tipoGeometria: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING,
      principal: {
        ...pIni,
        latitude: midCoord[1],
        longitude: midCoord[0],
      },
      candidatos: segInicio.candidatos,
      temRuasProximas: segInicio.temRuasProximas,
      geometria: { type: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING, coordinates: coords },
      extensaoMetros: Math.round(caminho.distance * 10) / 10,
      segmentosAfetados,
      pontoInicio: {
        latitude: pIni.latitude,
        longitude: pIni.longitude,
        fracaoNoEixo: pIni.fraction,
      },
      pontoFim: {
        latitude: pFim.latitude,
        longitude: pFim.longitude,
        fracaoNoEixo: pFim.fraction,
      },
    };
  }

  // Fallback seguro para o segmento completo da aresta inicial
  const edge = graph.edges[pIni.edgeId];
  const coords = edge ? extrairCoordenadasLineStringAresta(edge, 0, edge.length) : [];
  return {
    ...segInicio,
    tipoGeometria: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING,
    geometria: { type: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING, coordinates: coords },
    extensaoMetros: edge ? Math.round(edge.length * 10) / 10 : 0,
    segmentosAfetados: edge
      ? [{
          edgeId: edge.id,
          featureId: edge.featureId,
          partId: edge.partId ?? 0,
          inicioM: 0,
          fimM: Math.round(edge.length * 100) / 100,
          fracaoInicio: 0,
          fracaoFim: 1,
          completo: true,
        }]
      : [],
    pontoInicio: {
      latitude: pIni.latitude,
      longitude: pIni.longitude,
      fracaoNoEixo: 0,
    },
    pontoFim: {
      latitude: pIni.latitude,
      longitude: pIni.longitude,
      fracaoNoEixo: 1,
    },
  };
}

/**
 * Localiza sobre `graph` a(s) aresta(s) exata(s) afetada(s) por uma ocorrência,
 * evitando atingir ruas paralelas ou outros quarteirões do mesmo logradouro.
 */
export function localizarArestasDaOcorrencia(graph, occ) {
  if (!graph || !Array.isArray(graph.edges) || !occ?.localizacao) return [];
  const loc = occ.localizacao;

  // Se for ocorrência em segmento com lista explícita de segmentos afetados, resolve por cada um
  if (!ehOcorrenciaPontual(occ) && Array.isArray(loc.segmentosAfetados) && loc.segmentosAfetados.length) {
    const out = [];
    const vistos = new Set();
    for (const seg of loc.segmentosAfetados) {
      let edge = null;
      if (seg.edgeId != null && graph.edges[seg.edgeId]) {
        const cand = graph.edges[seg.edgeId];
        if (!cand.connector && Number(cand.featureId) === Number(seg.featureId ?? loc.featureId)) {
          edge = cand;
        }
      }
      if (!edge) {
        const cands = graph.edges.filter(
          (e) =>
            !e.connector &&
            Number(e.featureId) === Number(seg.featureId ?? loc.featureId) &&
            (seg.partId == null || Number(e.partId) === Number(seg.partId)),
        );
        if (cands.length === 1) edge = cands[0];
      }
      if (edge && !vistos.has(edge.id)) {
        vistos.add(edge.id);
        out.push(edge);
      }
    }
    if (out.length) return out;
  }

  const lat = Number(loc.latitude);
  const lon = Number(loc.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];

  const [x, y] = project(lon, lat);

  // 1. Busca direta por featureId + partId (preservando separação entre quarteirões)
  const daFeicao = graph.edges.filter(
    (e) =>
      !e.connector &&
      Number(e.featureId) === Number(loc.featureId) &&
      (loc.partId == null || Number(e.partId) === Number(loc.partId)),
  );

  if (daFeicao.length === 1) {
    const pr = distanciaAteAresta(daFeicao[0], x, y);
    if (pr && pr.dist <= 30) return [daFeicao[0]];
  } else if (daFeicao.length > 1) {
    let melhor = null;
    for (const edge of daFeicao) {
      const pr = distanciaAteAresta(edge, x, y);
      if (pr && (!melhor || pr.dist < melhor.dist)) {
        melhor = { edge, dist: pr.dist };
      }
    }
    if (melhor && melhor.dist <= 20) {
      return [melhor.edge];
    }
  }

  // 2. Fallback espacial restrito (caso o GeoServer tenha renumerado featureId)
  let melhorFallback = null;
  let melhorMesmoLog = null;
  for (const edge of graph.edges) {
    if (edge.connector) continue;
    const pr = distanciaAteAresta(edge, x, y);
    if (!pr || pr.dist > 15) continue;
    const mesmoCod = loc.codLog != null && Number(edge.props?.COD_LOG) === Number(loc.codLog);
    const mesmoNome = loc.logradouro && nomeLogradouroDaAresta(edge) === loc.logradouro;
    if (mesmoCod || mesmoNome) {
      if (!melhorMesmoLog || pr.dist < melhorMesmoLog.dist) {
        melhorMesmoLog = { edge, dist: pr.dist };
      }
    }
    if (!melhorFallback || pr.dist < melhorFallback.dist) {
      melhorFallback = { edge, dist: pr.dist };
    }
  }
  const escolhido = melhorMesmoLog || melhorFallback;
  return escolhido ? [escolhido.edge] : [];
}

/**
 * Resolve o intervalo métrico exato `[inicioM, fimM]` afetado por uma ocorrência
 * sobre as arestas do grafo:
 *  - Ocorrência pontual (`Point`): afeta apenas uma janela localizada em torno da posição
 *    na via (`[posM - RAIO_IMPACTO_PONTO_M, posM + RAIO_IMPACTO_PONTO_M]`), permitindo
 *    trajetos na mesma rua que não cruzem esse ponto.
 *  - Ocorrência em segmento (`LineString`): afeta exatamente o intervalo delimitado
 *    `[inicioM, fimM]` (ou a extensão inteira da aresta quando aplicada ao segmento completo).
 */
export function resolverImpactosOcorrenciaNoGrafo(graph, occ) {
  if (!graph || !Array.isArray(graph.edges) || !occ?.localizacao) return [];
  const pontual = ehOcorrenciaPontual(occ);
  const loc = occ.localizacao;

  if (!pontual && Array.isArray(loc.segmentosAfetados) && loc.segmentosAfetados.length) {
    const out = [];
    for (const seg of loc.segmentosAfetados) {
      let edge = null;
      if (seg.edgeId != null && graph.edges[seg.edgeId]) {
        const cand = graph.edges[seg.edgeId];
        if (!cand.connector && Number(cand.featureId) === Number(seg.featureId ?? loc.featureId)) {
          edge = cand;
        }
      }
      if (!edge) {
        const cands = graph.edges.filter(
          (e) =>
            !e.connector &&
            Number(e.featureId) === Number(seg.featureId ?? loc.featureId) &&
            (seg.partId == null || Number(e.partId) === Number(seg.partId)),
        );
        if (cands.length === 1) edge = cands[0];
      }
      if (!edge) continue;
      const inicioM = seg.completo
        ? 0
        : Math.max(0, Math.min(edge.length, Number(seg.inicioM) || (Number(seg.fracaoInicio) || 0) * edge.length));
      const fimM = seg.completo
        ? edge.length
        : Math.max(inicioM, Math.min(edge.length, Number(seg.fimM) || (Number(seg.fracaoFim) || 1) * edge.length));
      const completo = Boolean(seg.completo || (inicioM <= 1 && fimM >= edge.length - 1));
      out.push({
        edge,
        edgeId: edge.id,
        tipoGeometria: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING,
        inicioM: completo ? 0 : inicioM,
        fimM: completo ? edge.length : fimM,
        completo,
        posM: (inicioM + fimM) / 2,
      });
    }
    if (out.length) return out;
  }

  const arestas = localizarArestasDaOcorrencia(graph, occ);
  if (!arestas.length) return [];

  const lat = Number(loc.latitude);
  const lon = Number(loc.longitude);
  const [x, y] = Number.isFinite(lat) && Number.isFinite(lon) ? project(lon, lat) : [null, null];

  return arestas.map((edge) => {
    if (!pontual) {
      return {
        edge,
        edgeId: edge.id,
        tipoGeometria: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING,
        inicioM: 0,
        fimM: edge.length,
        completo: true,
        posM: edge.length / 2,
      };
    }

    let posM = Number.isFinite(Number(loc.posicaoNoEixoM))
      ? Number(loc.posicaoNoEixoM)
      : Number.isFinite(Number(loc.fracaoNoEixo))
        ? Number(loc.fracaoNoEixo) * edge.length
        : edge.length / 2;
    if (x != null && y != null) {
      const pr = distanciaAteAresta(edge, x, y);
      if (pr) posM = pr.pos;
    }
    posM = Math.max(0, Math.min(edge.length, posM));

    if (edge.length <= 6) {
      return {
        edge,
        edgeId: edge.id,
        tipoGeometria: TIPOS_GEOMETRIA_OCORRENCIA.POINT,
        inicioM: 0,
        fimM: edge.length,
        completo: true,
        posM,
      };
    }

    let inicioM = Math.max(0, posM - RAIO_IMPACTO_PONTO_M);
    let fimM = Math.min(edge.length, posM + RAIO_IMPACTO_PONTO_M);
    if (fimM - inicioM < 0.5) {
      inicioM = Math.max(0, posM - 0.5);
      fimM = Math.min(edge.length, inicioM + 1);
    }

    return {
      edge,
      edgeId: edge.id,
      tipoGeometria: TIPOS_GEOMETRIA_OCORRENCIA.POINT,
      inicioM,
      fimM,
      completo: false,
      posM,
    };
  });
}

function calcularContadores(interacoes) {
  let confirmacoes = 0;
  let resolvida = 0;
  let contestacoes = 0;
  for (const item of interacoes || []) {
    if (item.tipo === ACOES_COLABORATIVAS.CONFIRMAR) confirmacoes++;
    else if (item.tipo === ACOES_COLABORATIVAS.RESOLVER) resolvida++;
    else if (item.tipo === ACOES_COLABORATIVAS.CONTESTAR) contestacoes++;
  }
  return { confirmacoes, resolvida, contestacoes };
}

export function reavaliarStatus(occ, agora = Date.now()) {
  const agoraMs = typeof agora === 'number' ? agora : Date.parse(agora) || Date.now();
  const c = calcularContadores(occ.interacoes);

  if (c.resolvida >= 3 || (c.resolvida >= 2 && c.resolvida > c.confirmacoes)) {
    return STATUS_OCORRENCIA.RESOLVIDA;
  }
  if (
    occ.temporalidade === TEMPORALIDADES.TEMPORARIA &&
    occ.expiraEm &&
    Date.parse(occ.expiraEm) <= agoraMs
  ) {
    return STATUS_OCORRENCIA.EXPIRADA;
  }
  if (c.contestacoes >= 2 && c.contestacoes >= c.confirmacoes) {
    return STATUS_OCORRENCIA.EM_ANALISE;
  }
  return STATUS_OCORRENCIA.ATIVA;
}

export function atualizarExpiracoes(ocorrencias, agora = Date.now()) {
  const lista = Array.isArray(ocorrencias) ? ocorrencias : [];
  let mudou = false;
  const atualizadas = lista.map((occ) => {
    const novoStatus = reavaliarStatus(occ, agora);
    const contadores = calcularContadores(occ.interacoes);
    if (
      novoStatus !== occ.status ||
      contadores.confirmacoes !== occ.contadores?.confirmacoes ||
      contadores.resolvida !== occ.contadores?.resolvida ||
      contadores.contestacoes !== occ.contadores?.contestacoes
    ) {
      mudou = true;
      return { ...occ, status: novoStatus, contadores };
    }
    return occ;
  });
  return { ocorrencias: atualizadas, mudou };
}

export function criarOcorrencia(payload = {}, { graph, usuarioId, agora = Date.now() } = {}) {
  const uid = String(usuarioId || payload.usuarioId || '').trim();
  if (!uid) {
    return {
      ok: false,
      reason: 'USUARIO_NAO_IDENTIFICADO',
      message: 'Identificador do usuário é obrigatório para registrar ocorrências.',
    };
  }

  const categoria = obterCategoria(payload.categoria);
  if (!categoria) {
    return {
      ok: false,
      reason: 'CATEGORIA_INVALIDA',
      message: 'Selecione uma categoria válida para a ocorrência.',
    };
  }

  const classificacao = payload.classificacao || categoria.classificacaoPadrao;
  if (!validarClassificacao(classificacao)) {
    return {
      ok: false,
      reason: 'CLASSIFICACAO_INVALIDA',
      message: 'Classificação inválida. Use informativo, penaliza ou evita.',
    };
  }

  const escopo = normalizarEscopoGeometria(
    payload.escopoGeometria ?? payload.tipoGeometria ?? payload.geometria?.type,
    categoria.id,
  );
  const ehSegmento = escopo === ESCOPOS_GEOMETRIA_OCORRENCIA.SEGMENTO;

  let segRes;
  if (ehSegmento && payload.pontoFim && Number.isFinite(Number(payload.pontoFim.latitude)) && Number.isFinite(Number(payload.pontoFim.longitude))) {
    segRes = associarTrechoDelimitado(graph, {
      pontoInicio: { latitude: payload.latitude, longitude: payload.longitude },
      pontoFim: payload.pontoFim,
      featureIdPreferido: payload.featureId ?? payload.featureIdPreferido ?? null,
      maxRaioM: payload.maxRaioM ?? 45,
    });
  } else {
    segRes = associarSegmentoDaRede(graph, {
      latitude: payload.latitude,
      longitude: payload.longitude,
      featureIdPreferido: payload.featureId ?? payload.featureIdPreferido ?? null,
      maxRaioM: payload.maxRaioM ?? 45,
    });
  }
  if (!segRes.ok) {
    return segRes;
  }

  const temporalidade =
    payload.temporalidade === TEMPORALIDADES.PERMANENTE ||
    payload.temporalidade === TEMPORALIDADES.TEMPORARIA
      ? payload.temporalidade
      : categoria.temporalidadePadrao;

  const agoraMs = typeof agora === 'number' ? agora : Date.parse(agora) || Date.now();
  const agoraIso = new Date(agoraMs).toISOString();
  const ttlHoras =
    temporalidade === TEMPORALIDADES.TEMPORARIA
      ? Number.isFinite(Number(payload.ttlHoras)) && Number(payload.ttlHoras) > 0
        ? Number(payload.ttlHoras)
        : categoria.ttlHoras || 7 * 24
      : null;
  const expiraEm = ttlHoras ? new Date(agoraMs + ttlHoras * 3600000).toISOString() : null;

  const penalidadeBruta = Number(payload.penalidadeMetros);
  const penalidadeMetros =
    classificacao === CLASSIFICACOES.PENALIZA
      ? Number.isFinite(penalidadeBruta) && penalidadeBruta >= 20 && penalidadeBruta <= 5000
        ? Math.round(penalidadeBruta)
        : categoria.penalidadeMetros
      : classificacao === CLASSIFICACOES.EVITA
        ? categoria.penalidadeMetros
        : 0;

  const principal = segRes.principal;
  const interacoes = [{ usuarioId: uid, tipo: ACOES_COLABORATIVAS.CONFIRMAR, em: agoraIso }];

  let tipoGeometria = TIPOS_GEOMETRIA_OCORRENCIA.POINT;
  let geometria = {
    type: TIPOS_GEOMETRIA_OCORRENCIA.POINT,
    coordinates: [Number(principal.longitude.toFixed(7)), Number(principal.latitude.toFixed(7))],
  };
  let segmentosAfetados = null;
  let extensaoAfetadaM = 0;
  let pontoInicio = null;
  let pontoFim = null;

  if (ehSegmento) {
    tipoGeometria = TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING;
    if (segRes.geometria?.type === TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING && segRes.geometria.coordinates?.length >= 2) {
      geometria = segRes.geometria;
      segmentosAfetados = segRes.segmentosAfetados || null;
      extensaoAfetadaM = segRes.extensaoMetros ?? comprimentoCoordenadasLonLat(geometria.coordinates);
      pontoInicio = segRes.pontoInicio || null;
      pontoFim = segRes.pontoFim || null;
    } else if (
      payload.geometria?.type === TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING &&
      Array.isArray(payload.geometria.coordinates) &&
      payload.geometria.coordinates.length >= 2
    ) {
      geometria = {
        type: TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING,
        coordinates: payload.geometria.coordinates.map(([lonC, latC]) => [
          Number(Number(lonC).toFixed(7)),
          Number(Number(latC).toFixed(7)),
        ]),
      };
      extensaoAfetadaM = comprimentoCoordenadasLonLat(geometria.coordinates);
      segmentosAfetados = Array.isArray(payload.segmentosAfetados) ? payload.segmentosAfetados : null;
    } else if (segRes.geometriaTrecho?.coordinates?.length >= 2) {
      geometria = segRes.geometriaTrecho;
      const edge = graph?.edges?.[principal.edgeId];
      extensaoAfetadaM = edge ? Math.round(edge.length * 10) / 10 : comprimentoCoordenadasLonLat(geometria.coordinates);
      segmentosAfetados = edge
        ? [{
            edgeId: edge.id,
            featureId: edge.featureId,
            partId: edge.partId ?? 0,
            inicioM: 0,
            fimM: Math.round(edge.length * 100) / 100,
            fracaoInicio: 0,
            fracaoFim: 1,
            completo: true,
          }]
        : null;
    }
  }

  const localizacao = {
    tipoGeometria,
    latitude: principal.latitude,
    longitude: principal.longitude,
    featureId: principal.featureId,
    partId: principal.partId,
    codLog: principal.codLog,
    logradouro: principal.logradouro,
    oficial: principal.oficial,
    segmentoAssinatura: principal.segmentoAssinatura,
    fracaoNoEixo: principal.fraction,
    distanciaAoEixoM: principal.distanciaAoEixoM,
  };
  if (tipoGeometria === TIPOS_GEOMETRIA_OCORRENCIA.POINT) {
    localizacao.posicaoNoEixoM = principal.posM ?? null;
    localizacao.raioImpactoM = RAIO_IMPACTO_PONTO_M;
  } else {
    localizacao.extensaoAfetadaM = extensaoAfetadaM;
    if (segmentosAfetados) localizacao.segmentosAfetados = segmentosAfetados;
    if (pontoInicio) localizacao.inicio = pontoInicio;
    if (pontoFim) localizacao.fim = pontoFim;
  }

  const ocorrencia = {
    id: String(payload.id || gerarIdOcorrencia(agoraMs)),
    categoria: categoria.id,
    classificacao,
    temporalidade,
    tipoGeometria,
    geometria,
    descricao: limparDescricao(payload.descricao),
    status: STATUS_OCORRENCIA.ATIVA,
    localizacao,
    penalidadeMetros,
    criadoPor: uid,
    criadoEm: agoraIso,
    ultimaConfirmacaoEm: agoraIso,
    expiraEm,
    contadores: calcularContadores(interacoes),
    interacoes,
  };

  return {
    ok: true,
    ocorrencia,
    candidatosSegmento: segRes.candidatos,
    temRuasProximas: segRes.temRuasProximas,
  };
}

export function aplicarInteracao(
  ocorrencia,
  { tipo, usuarioId, agora = Date.now() } = {},
) {
  if (!ocorrencia || typeof ocorrencia !== 'object') {
    return {
      ok: false,
      reason: 'OCORRENCIA_NAO_ENCONTRADA',
      message: 'Ocorrência não encontrada.',
    };
  }
  const uid = String(usuarioId || '').trim();
  if (!uid) {
    return {
      ok: false,
      reason: 'USUARIO_NAO_IDENTIFICADO',
      message: 'Identificador do usuário é obrigatório para interagir.',
    };
  }
  const acao = String(tipo || '').trim();
  if (
    acao !== ACOES_COLABORATIVAS.CONFIRMAR &&
    acao !== ACOES_COLABORATIVAS.RESOLVER &&
    acao !== ACOES_COLABORATIVAS.CONTESTAR
  ) {
    return {
      ok: false,
      reason: 'INTERACAO_INVALIDA',
      message: 'Ação inválida. Use confirmar, resolver ou contestar.',
    };
  }

  const interacoesAtuais = Array.isArray(ocorrencia.interacoes)
    ? ocorrencia.interacoes.map((i) => ({ ...i }))
    : [];
  const existenteIdx = interacoesAtuais.findIndex((i) => i.usuarioId === uid);
  if (existenteIdx >= 0 && interacoesAtuais[existenteIdx].tipo === acao) {
    return {
      ok: false,
      duplicada: true,
      reason: 'INTERACAO_DUPLICADA',
      message: 'Você já registrou essa interação para esta ocorrência.',
      ocorrencia,
    };
  }

  const agoraMs = typeof agora === 'number' ? agora : Date.parse(agora) || Date.now();
  const agoraIso = new Date(agoraMs).toISOString();

  if (existenteIdx >= 0) {
    interacoesAtuais[existenteIdx] = { usuarioId: uid, tipo: acao, em: agoraIso };
  } else {
    interacoesAtuais.push({ usuarioId: uid, tipo: acao, em: agoraIso });
  }

  let ultimaConfirmacaoEm = ocorrencia.ultimaConfirmacaoEm;
  let expiraEm = ocorrencia.expiraEm;
  if (acao === ACOES_COLABORATIVAS.CONFIRMAR) {
    ultimaConfirmacaoEm = agoraIso;
    if (ocorrencia.temporalidade === TEMPORALIDADES.TEMPORARIA) {
      const cat = obterCategoriaExibicao(ocorrencia.categoria);
      const ttlHoras = cat?.ttlHoras || 7 * 24;
      expiraEm = new Date(agoraMs + ttlHoras * 3600000).toISOString();
    }
  }

  const atualizada = {
    ...ocorrencia,
    ultimaConfirmacaoEm,
    expiraEm,
    interacoes: interacoesAtuais,
    contadores: calcularContadores(interacoesAtuais),
  };
  atualizada.status = reavaliarStatus(atualizada, agoraMs);

  return {
    ok: true,
    duplicada: false,
    ocorrencia: atualizada,
  };
}

/**
 * Determina como uma ocorrência deve afetar o cálculo segundo as preferências do usuário.
 */
export function ocorrenciaInfluenciaCalculo(occ, preferenciasRaw, agora = Date.now()) {
  const preferencias = normalizarPreferencias(preferenciasRaw);
  const statusAtual = reavaliarStatus(occ, agora);
  if (statusAtual === STATUS_OCORRENCIA.RESOLVIDA || statusAtual === STATUS_OCORRENCIA.EXPIRADA) {
    return { aplica: false, modoEfeito: 'inativa', penalidadeMetros: 0 };
  }

  if (preferencias.modo === MODOS_PREFERENCIA.IGNORAR) {
    return { aplica: false, modoEfeito: 'ignorar', penalidadeMetros: 0 };
  }

  const categoriaEquivalente = normalizarCategoriaLegado(occ.categoria);
  if (
    preferencias.evitarCategorias.includes(occ.categoria) ||
    (categoriaEquivalente && preferencias.evitarCategorias.includes(categoriaEquivalente))
  ) {
    return { aplica: true, modoEfeito: CLASSIFICACOES.EVITA, penalidadeMetros: Infinity };
  }

  if (occ.classificacao === CLASSIFICACOES.EVITA) {
    return { aplica: true, modoEfeito: CLASSIFICACOES.EVITA, penalidadeMetros: Infinity };
  }

  if (occ.classificacao === CLASSIFICACOES.PENALIZA) {
    const base = Number(occ.penalidadeMetros) > 0
      ? Number(occ.penalidadeMetros)
      : (obterCategoriaExibicao(occ.categoria)?.penalidadeMetros || 150);
    const escalaUsuario = ESCALAS_PENALIDADE[preferencias.penalidadePadrao] || 1;
    const fatorPerfil =
      preferencias.modo === MODOS_PREFERENCIA.PRIORIZAR_SEM_DIFICULDADES ? 1.5 : 1;
    const fatorConfianca = statusAtual === STATUS_OCORRENCIA.EM_ANALISE ? 0.5 : 1;
    return {
      aplica: true,
      modoEfeito: CLASSIFICACOES.PENALIZA,
      penalidadeMetros: Math.round(base * escalaUsuario * fatorPerfil * fatorConfianca),
    };
  }

  return { aplica: false, modoEfeito: CLASSIFICACOES.INFORMATIVO, penalidadeMetros: 0 };
}

/**
 * Converte uma lista de ocorrências para GeoJSON RFC 7946 preservando
 * corretamente a distinção espacial (`Point` vs `LineString`), sem incluir dados
 * sensíveis ou identificadores pessoais.
 */
export function exportarOcorrenciasGeoJson(ocorrencias = []) {
  const lista = Array.isArray(ocorrencias) ? ocorrencias : [];
  const features = [];
  for (const occ of lista) {
    if (!occ || typeof occ !== 'object') continue;
    const pontual = ehOcorrenciaPontual(occ);
    let geometry = null;
    if (
      !pontual &&
      occ.geometria?.type === TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING &&
      Array.isArray(occ.geometria.coordinates) &&
      occ.geometria.coordinates.length >= 2
    ) {
      geometry = {
        type: 'LineString',
        coordinates: occ.geometria.coordinates.map(([lon, lat]) => [Number(lon), Number(lat)]),
      };
    } else if (
      occ.geometria?.type === TIPOS_GEOMETRIA_OCORRENCIA.POINT &&
      Array.isArray(occ.geometria.coordinates) &&
      occ.geometria.coordinates.length >= 2
    ) {
      geometry = {
        type: 'Point',
        coordinates: [Number(occ.geometria.coordinates[0]), Number(occ.geometria.coordinates[1])],
      };
    } else {
      const lat = Number(occ.localizacao?.latitude);
      const lon = Number(occ.localizacao?.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        geometry = { type: 'Point', coordinates: [lon, lat] };
      }
    }
    if (!geometry) continue;

    const cat = obterCategoriaExibicao(occ.categoria);
    features.push({
      type: 'Feature',
      id: occ.id || undefined,
      properties: {
        id: occ.id || null,
        categoria: occ.categoria || null,
        categoria_rotulo: cat?.rotulo || occ.categoria || null,
        classificacao: occ.classificacao || null,
        temporalidade: occ.temporalidade || null,
        status: occ.status || null,
        tipo_geometria: geometry.type,
        logradouro: occ.localizacao?.logradouro || null,
        feature_id: occ.localizacao?.featureId ?? null,
        extensao_metros: occ.localizacao?.extensaoAfetadaM ?? null,
        penalidade_metros: occ.penalidadeMetros ?? 0,
        data_registro: occ.criadoEm || null,
        ultima_confirmacao: occ.ultimaConfirmacaoEm || null,
        descricao: occ.descricao || '',
      },
      geometry,
    });
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

