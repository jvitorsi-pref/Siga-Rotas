/**
 * campo/ruasNaoOficiais.js — Cadastro local, validação e GeoJSON de ruas/passagens não oficiais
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

export function normalizarCoordenadasLinha(raw = []) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const pt of raw) {
    let lon;
    let lat;
    if (Array.isArray(pt) && pt.length >= 2) {
      lon = Number(pt[0]);
      lat = Number(pt[1]);
    } else if (pt && typeof pt === 'object') {
      lon = Number(pt.longitude ?? pt.lon ?? pt.lng);
      lat = Number(pt.latitude ?? pt.lat);
    }
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const par = [Number(lon.toFixed(7)), Number(lat.toFixed(7))];
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev[0] - par[0]) < 1e-7 && Math.abs(prev[1] - par[1]) < 1e-7) {
      continue;
    }
    out.push(par);
  }
  return out;
}

export function calcularExtensaoLinhaMetros(coords = []) {
  const norm = normalizarCoordenadasLinha(coords);
  if (norm.length < 2) return 0;
  let total = 0;
  let prev = project(norm[0][0], norm[0][1]);
  for (let i = 1; i < norm.length; i++) {
    const cur = project(norm[i][0], norm[i][1]);
    total += dist(prev[0], prev[1], cur[0], cur[1]);
    prev = cur;
  }
  return Math.round(total * 10) / 10;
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
  const coords = normalizarCoordenadasLinha(
    entrada.geometry?.coordinates ??
      entrada.geometria?.coordinates ??
      entrada.coordenadas ??
      entrada.coordinates ??
      entrada.vertices ??
      [],
  );
  if (coords.length < 2) {
    return {
      ok: false,
      reason: 'GEOMETRIA_INSUFICIENTE',
      message: 'Marque ao menos 2 pontos distintos no mapa para traçar a rua.',
    };
  }
  const extensaoMetros = calcularExtensaoLinhaMetros(coords);
  if (extensaoMetros < 1) {
    return {
      ok: false,
      reason: 'EXTENSAO_MUITO_CURTA',
      message: 'Os pontos marcados são muito próximos. Trace um trecho com ao menos 1 metro.',
    };
  }
  return {
    ok: true,
    nome,
    coordinates: coords,
    extensaoMetros,
  };
}

export function criarRegistroRuaNaoOficial(entrada = {}, { usuarioId = 'local', agora = Date.now() } = {}) {
  const val = validarRuaNaoOficial(entrada);
  if (!val.ok) return val;
  const agoraMs = typeof agora === 'number' ? agora : Date.parse(agora) || Date.now();
  const agoraIso = new Date(agoraMs).toISOString();
  const observacao = String(entrada.observacao ?? '').trim().replace(/\s+/g, ' ').slice(0, 280);
  const geom = {
    type: 'LineString',
    coordinates: val.coordinates,
  };
  const registro = {
    id: String(entrada.id || gerarIdRua(agoraMs)),
    nome: val.nome,
    observacao,
    tipo: 'rua_nao_oficial',
    origem: String(entrada.origem || ORIGEM_RUA_NAO_OFICIAL),
    geometria: geom,
    geometry: geom,
    extensaoMetros: val.extensaoMetros,
    totalPontos: val.coordinates.length,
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
    const coords = normalizarCoordenadasLinha(
      r.geometry?.coordinates ?? r.geometria?.coordinates ?? r.coordenadas ?? r.coordinates ?? [],
    );
    if (coords.length < 2) continue;
    const extensao = Number.isFinite(Number(r.extensaoMetros))
      ? Number(r.extensaoMetros)
      : calcularExtensaoLinhaMetros(coords);
    features.push({
      type: 'Feature',
      id: r.id || undefined,
      properties: {
        id: r.id || null,
        nome: r.nome || 'Passagem sem nome',
        data_registro: r.dataRegistro || r.atualizadoEm || null,
        extensao_metros: extensao,
        total_pontos: coords.length,
        origem: r.origem || ORIGEM_RUA_NAO_OFICIAL,
        observacao: r.observacao || '',
      },
      geometry: {
        type: 'LineString',
        coordinates: coords,
      },
    });
  }
  return {
    type: 'FeatureCollection',
    features,
  };
}
