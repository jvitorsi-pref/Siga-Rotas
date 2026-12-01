/**
 * campo/ruasNaoOficiais.js — Cadastro local, seleção cartográfica, validação e GeoJSON
 * de ruas/passagens não oficiais.
 * ---------------------------------------------------------------------------
 * Compartilhado entre Web e APK.
 * Mantém separação estrita da malha viária oficial (apenas visualização local,
 * inspeção e exportação GeoJSON neste estágio; não altera o grafo de roteamento).
 */

import { dist, project } from '../core/geo.js';

export const ORIGEM_RUA_NAO_OFICIAL = 'registro_local_acs';

function gerarIdRua(agoraMs) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `rua_${agoraMs.toString(36)}_${rand}`;
}

function extrairParCoordenadas(pt) {
  let lon;
  let lat;
  if (Array.isArray(pt) && pt.length >= 2) {
    lon = Number(pt[0]);
    lat = Number(pt[1]);
  } else if (pt && typeof pt === 'object') {
    lon = Number(pt.longitude ?? pt.lon ?? pt.lng);
    lat = Number(pt.latitude ?? pt.lat);
  }
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return [lon, lat];
}

/**
 * Normaliza uma sequência de vértices preservando a precisão e todos os
 * vértices originais (remove apenas pontos inválidos ou duplicados idênticos consecutivos).
 */
export function normalizarCoordenadasLinha(raw = []) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const pt of raw) {
    const par = extrairParCoordenadas(pt);
    if (!par) continue;
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev[0] - par[0]) < 1e-10 && Math.abs(prev[1] - par[1]) < 1e-10) {
      continue;
    }
    out.push(par);
  }
  return out;
}

/**
 * Normaliza geometria LineString ou MultiLineString mantendo integralmente os
 * vértices originais da feição selecionada.
 */
export function normalizarGeometriaRua(entrada = {}) {
  const geomBruta =
    entrada?.geometry && typeof entrada.geometry === 'object'
      ? entrada.geometry
      : entrada?.geometria && typeof entrada.geometria === 'object'
        ? entrada.geometria
        : entrada?.type && entrada?.coordinates
          ? entrada
          : null;

  if (geomBruta?.type === 'MultiLineString' && Array.isArray(geomBruta.coordinates)) {
    const partes = [];
    for (const parte of geomBruta.coordinates) {
      const norm = normalizarCoordenadasLinha(parte);
      if (norm.length >= 2) partes.push(norm);
    }
    if (partes.length === 1) {
      return { type: 'LineString', coordinates: partes[0] };
    }
    if (partes.length > 1) {
      return { type: 'MultiLineString', coordinates: partes };
    }
    return { type: 'MultiLineString', coordinates: [] };
  }

  const coords = normalizarCoordenadasLinha(
    geomBruta?.coordinates ??
      entrada?.coordenadas ??
      entrada?.coordinates ??
      entrada?.vertices ??
      (Array.isArray(entrada) ? entrada : []),
  );
  return {
    type: 'LineString',
    coordinates: coords,
  };
}

export function contarVerticesGeometria(entrada) {
  const geom = normalizarGeometriaRua(entrada);
  if (geom.type === 'MultiLineString') {
    return geom.coordinates.reduce((acc, parte) => acc + parte.length, 0);
  }
  return geom.coordinates.length;
}

export function calcularExtensaoLinhaMetros(coordsOuEntrada = []) {
  const geom = normalizarGeometriaRua(coordsOuEntrada);
  const partes = geom.type === 'MultiLineString' ? geom.coordinates : [geom.coordinates];
  let total = 0;
  for (const parte of partes) {
    if (!Array.isArray(parte) || parte.length < 2) continue;
    let prev = project(parte[0][0], parte[0][1]);
    for (let i = 1; i < parte.length; i++) {
      const cur = project(parte[i][0], parte[i][1]);
      total += dist(prev[0], prev[1], cur[0], cur[1]);
      prev = cur;
    }
  }
  return Math.round(total * 10) / 10;
}

function distanciaPontoAoSegmentoMetros(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 <= 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}

function obterNomeFeicaoCartografica(props = {}) {
  const bruto = String(
    props.DSC_LOGRADOURO ||
      props.NOM_LOGRADOURO ||
      props.nome ||
      props.logradouro ||
      '',
  ).trim();
  const codLog = Number(props.COD_LOG);
  if (bruto) return bruto;
  if (Number.isFinite(codLog) && codLog === 0) return 'RUA NÃO OFICIALIZADA';
  return '';
}

/**
 * Seleciona com 1 clique a feição viária completa (LineString ou MultiLineString)
 * mais próxima do ponto clicado na camada cartográfica, preservando 100% dos
 * vértices originais da feição.
 */
export function selecionarFeicaoRuaNoMapa(
  features = [],
  { lon, lat, zoom = null, toleranciaMetros = null, toleranciaPx = 14 } = {},
) {
  const lonNum = Number(lon);
  const latNum = Number(lat);
  if (!Number.isFinite(lonNum) || !Number.isFinite(latNum) || Math.abs(latNum) > 90 || Math.abs(lonNum) > 180) {
    return {
      ok: false,
      reason: 'COORDENADA_INVALIDA',
      message: 'Coordenada inválida para selecionar a rua no mapa.',
    };
  }
  const lista = Array.isArray(features) ? features : [];
  if (!lista.length) {
    return {
      ok: false,
      reason: 'REDE_INDISPONIVEL',
      message: 'Camada cartográfica de vias ainda não carregada no mapa.',
    };
  }

  let maxDistM = Number(toleranciaMetros);
  if (!Number.isFinite(maxDistM) || maxDistM <= 0) {
    if (Number.isFinite(Number(zoom))) {
      const mPorPx =
        (156543.03392 * Math.cos((latNum * Math.PI) / 180)) / Math.pow(2, Number(zoom));
      maxDistM = Math.max(10, Math.min(45, mPorPx * Number(toleranciaPx || 14)));
    } else {
      maxDistM = 28;
    }
  }

  const [px, py] = project(lonNum, latNum);
  let melhor = null;

  for (const feat of lista) {
    if (!feat || typeof feat !== 'object') continue;
    const rawGeom = feat.geometry || feat.geometria;
    if (!rawGeom || (rawGeom.type !== 'LineString' && rawGeom.type !== 'MultiLineString')) continue;

    const partesRaw =
      rawGeom.type === 'MultiLineString' ? rawGeom.coordinates : [rawGeom.coordinates];
    if (!Array.isArray(partesRaw) || !partesRaw.length) continue;

    let minDist = Infinity;
    for (const parte of partesRaw) {
      if (!Array.isArray(parte) || parte.length < 2) continue;
      let prevPt = null;
      for (const v of parte) {
        const par = extrairParCoordenadas(v);
        if (!par) continue;
        const proj = project(par[0], par[1]);
        if (prevPt) {
          const d = distanciaPontoAoSegmentoMetros(px, py, prevPt[0], prevPt[1], proj[0], proj[1]);
          if (d < minDist) minDist = d;
        }
        prevPt = proj;
      }
    }

    if (!Number.isFinite(minDist) || minDist > maxDistM) continue;

    const props = feat.properties || {};
    const codLog = Number.isFinite(Number(props.COD_LOG)) ? Number(props.COD_LOG) : null;
    const naoOficialCarto = codLog === 0;
    const empateProximo = melhor && Math.abs(minDist - melhor.distM) <= 1.25;
    const deveSubstituir =
      !melhor ||
      (empateProximo ? naoOficialCarto && !melhor.naoOficialCarto : minDist < melhor.distM);

    if (deveSubstituir) {
      melhor = {
        feat,
        props,
        codLog,
        naoOficialCarto,
        distM: minDist,
        rawGeom,
      };
    }
  }

  if (!melhor) {
    return {
      ok: false,
      reason: 'FEICAO_NAO_ENCONTRADA',
      message:
        'Não foi possível selecionar uma rua neste ponto. Clique diretamente sobre uma via ou viela no mapa.',
      toleranciaMetros: Math.round(maxDistM),
    };
  }

  // Preserva integralmente a geometria original (tipo e todos os vértices)
  const geometry =
    melhor.rawGeom.type === 'MultiLineString'
      ? {
          type: 'MultiLineString',
          coordinates: melhor.rawGeom.coordinates
            .map((parte) => normalizarCoordenadasLinha(parte))
            .filter((p) => p.length >= 2),
        }
      : {
          type: 'LineString',
          coordinates: normalizarCoordenadasLinha(melhor.rawGeom.coordinates),
        };

  if (
    (geometry.type === 'LineString' && geometry.coordinates.length < 2) ||
    (geometry.type === 'MultiLineString' && geometry.coordinates.length === 0)
  ) {
    return {
      ok: false,
      reason: 'GEOMETRIA_INVALIDA',
      message: 'A feição selecionada não possui vértices suficientes para registro.',
    };
  }

  const featureId = melhor.props.ID ?? melhor.feat.id ?? null;
  const logradouro = obterNomeFeicaoCartografica(melhor.props);
  const totalVertices = contarVerticesGeometria(geometry);
  const extensaoMetros = calcularExtensaoLinhaMetros(geometry);

  return {
    ok: true,
    featureId,
    codLog: melhor.codLog,
    naoOficialCartografia: melhor.naoOficialCarto,
    logradouro,
    geometry,
    totalVertices,
    extensaoMetros,
    distanciaMetros: Math.round(melhor.distM * 10) / 10,
  };
}

export function validarRuaNaoOficial(entrada = {}) {
  const nome = String(entrada.nome ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (nome.length < 2) {
    return {
      ok: false,
      reason: 'NOME_INVALIDO',
      message: 'Informe um nome válido para a rua ou passagem (mínimo 2 caracteres).',
    };
  }
  const geometry = normalizarGeometriaRua(entrada);
  const totalPontos = contarVerticesGeometria(geometry);
  if (totalPontos < 2) {
    return {
      ok: false,
      reason: 'GEOMETRIA_INSUFICIENTE',
      message: 'Selecione uma rua ou viela no mapa antes de salvar.',
    };
  }
  const extensaoMetros = calcularExtensaoLinhaMetros(geometry);
  if (extensaoMetros < 1) {
    return {
      ok: false,
      reason: 'EXTENSAO_MUITO_CURTA',
      message: 'A geometria selecionada tem menos de 1 metro de extensão.',
    };
  }
  return {
    ok: true,
    nome,
    geometry,
    coordinates: geometry.coordinates,
    totalPontos,
    extensaoMetros,
  };
}

export function criarRegistroRuaNaoOficial(entrada = {}, { usuarioId = 'local', agora = Date.now() } = {}) {
  const val = validarRuaNaoOficial(entrada);
  if (!val.ok) return val;
  const agoraMs = typeof agora === 'number' ? agora : Date.parse(agora) || Date.now();
  const agoraIso = new Date(agoraMs).toISOString();
  const observacao = String(entrada.observacao ?? '').trim().replace(/\s+/g, ' ').slice(0, 280);
  const geom = val.geometry;
  const registro = {
    id: String(entrada.id || gerarIdRua(agoraMs)),
    nome: val.nome,
    observacao,
    tipo: 'rua_nao_oficial',
    origem: String(entrada.origem || ORIGEM_RUA_NAO_OFICIAL),
    featureIdOrigem: entrada.featureIdOrigem ?? null,
    codLogOrigem: Number.isFinite(Number(entrada.codLogOrigem)) ? Number(entrada.codLogOrigem) : null,
    logradouroOrigem: entrada.logradouroOrigem ? String(entrada.logradouroOrigem).slice(0, 120) : '',
    geometria: geom,
    geometry: geom,
    extensaoMetros: val.extensaoMetros,
    totalPontos: val.totalPontos,
    criadoPor: String(usuarioId || entrada.criadoPor || 'local'),
    dataRegistro: entrada.dataRegistro || agoraIso,
    atualizadoEm: agoraIso,
  };
  return {
    ok: true,
    rua: registro,
    registro,
  };
}

export function exportarRuasNaoOficiaisGeoJson(ruas = []) {
  const lista = Array.isArray(ruas) ? ruas : [];
  const features = [];
  for (const r of lista) {
    if (!r || typeof r !== 'object') continue;
    const geom = normalizarGeometriaRua(r);
    const totalPontos = contarVerticesGeometria(geom);
    if (totalPontos < 2) continue;
    const extensao = Number.isFinite(Number(r.extensaoMetros))
      ? Number(r.extensaoMetros)
      : calcularExtensaoLinhaMetros(geom);
    features.push({
      type: 'Feature',
      id: r.id || undefined,
      properties: {
        id: r.id || null,
        nome: r.nome || 'Passagem sem nome',
        data_registro: r.dataRegistro || r.atualizadoEm || null,
        extensao_metros: extensao,
        total_pontos: totalPontos,
        origem: r.origem || ORIGEM_RUA_NAO_OFICIAL,
        observacao: r.observacao || '',
        ...(r.featureIdOrigem != null ? { feature_id_origem: r.featureIdOrigem } : {}),
        ...(r.codLogOrigem != null ? { cod_log_origem: r.codLogOrigem } : {}),
      },
      geometry: geom,
    });
  }
  return {
    type: 'FeatureCollection',
    features,
  };
}
