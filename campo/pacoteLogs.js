/**
 * campo/pacoteLogs.js — Empacotamento de logs e geometrias para emissão/exportação (.zip)
 * ---------------------------------------------------------------------------
 * Gera um arquivo ZIP offline-first com:
 *  - logs.json
 *  - logs.txt
 *  - ruas_nao_oficiais.geojson (quando houver ruas registradas)
 *  - ocorrencias.geojson (quando houver ocorrências registradas)
 *  - manifest.json
 */

import { zipSync } from '../planejamento/vendor/fflate.mjs';
import { exportarOcorrenciasGeoJson } from '../ocorrencias/regras.js';
import { formatarLogsTexto } from './loggerSistema.js';
import { exportarRuasNaoOficiaisGeoJson } from './ruasNaoOficiais.js';

function empacotarZipStore(entradas = []) {
  const mapa = {};
  for (const item of entradas || []) {
    if (!item?.nome) continue;
    mapa[item.nome] = [
      item.conteudo instanceof Uint8Array ? item.conteudo : new Uint8Array(item.conteudo || []),
      { level: 0 },
    ];
  }
  return zipSync(mapa);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function nomeArquivoPacoteLogs(agora = Date.now()) {
  const d = new Date(typeof agora === 'number' ? agora : Date.parse(agora) || Date.now());
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const dia = pad2(d.getDate());
  const hh = pad2(d.getHours());
  const mm = pad2(d.getMinutes());
  return `siga-rotas-logs-${y}${m}${dia}-${hh}${mm}.zip`;
}

function utf8Bytes(str) {
  return new TextEncoder().encode(String(str ?? ''));
}

export function montarPacoteDiagnosticoLogs({
  logger = null,
  logs = null,
  ruasNaoOficiais = [],
  ruasNaoOficiaisGeoJson = null,
  ocorrencias = [],
  ocorrenciasGeoJson: ocorrenciasGeoJsonInput = null,
  versaoApp = '1.0.0',
  plataforma = 'web',
  contextoAmbiente = {},
  criarZipFn = null,
  agora = Date.now(),
} = {}) {
  const agoraMs = typeof agora === 'number' ? agora : Date.parse(agora) || Date.now();
  const agoraIso = new Date(agoraMs).toISOString();

  const jsonPayload = logger
    ? logger.exportarJsonPayload({ contextoAmbiente })
    : (() => {
        const lista = Array.isArray(logs) ? logs : [];
        const porNivel = { INFO: 0, WARN: 0, ERROR: 0 };
        for (const item of lista) {
          const n = String(item?.nivel || 'INFO').toUpperCase();
          if (n in porNivel) porNivel[n]++;
          else porNivel.INFO++;
        }
        return {
          generatedAt: agoraIso,
          appVersion: versaoApp,
          platform: plataforma,
          totalLogs: lista.length,
          summaryByLevel: porNivel,
          environment: contextoAmbiente || {},
          logs: lista,
        };
      })();

  const txtPayload = logger
    ? logger.formatarTxt()
    : formatarLogsTexto(jsonPayload.logs, {
        generatedAt: agoraIso,
        appVersion: versaoApp,
        platform: plataforma,
      });

  const ruasGeoJson =
    ruasNaoOficiaisGeoJson?.type === 'FeatureCollection' && Array.isArray(ruasNaoOficiaisGeoJson.features)
      ? ruasNaoOficiaisGeoJson
      : exportarRuasNaoOficiaisGeoJson(ruasNaoOficiais);
  const ocorrenciasGeoJson =
    ocorrenciasGeoJsonInput?.type === 'FeatureCollection' && Array.isArray(ocorrenciasGeoJsonInput.features)
      ? ocorrenciasGeoJsonInput
      : exportarOcorrenciasGeoJson(ocorrencias);

  const entradas = [
    {
      nome: 'logs.json',
      contentType: 'application/json',
      conteudo: utf8Bytes(`${JSON.stringify(jsonPayload, null, 2)}\n`),
    },
    {
      nome: 'logs.txt',
      contentType: 'text/plain',
      conteudo: utf8Bytes(txtPayload),
    },
  ];

  const arquivosOmitidos = [];
  if (ruasGeoJson.features.length > 0) {
    entradas.push({
      nome: 'ruas_nao_oficiais.geojson',
      contentType: 'application/geo+json',
      conteudo: utf8Bytes(`${JSON.stringify(ruasGeoJson, null, 2)}\n`),
    });
  } else {
    arquivosOmitidos.push({
      name: 'ruas_nao_oficiais.geojson',
      reason: 'Nenhuma rua não oficial registrada localmente.',
    });
  }

  if (ocorrenciasGeoJson.features.length > 0) {
    entradas.push({
      nome: 'ocorrencias.geojson',
      contentType: 'application/geo+json',
      conteudo: utf8Bytes(`${JSON.stringify(ocorrenciasGeoJson, null, 2)}\n`),
    });
  } else {
    arquivosOmitidos.push({
      name: 'ocorrencias.geojson',
      reason: 'Nenhuma ocorrência registrada disponível para exportação.',
    });
  }

  const manifest = {
    packageFormat: 'siga-rotas-diagnostics-v1',
    generatedAt: agoraIso,
    appVersion: versaoApp,
    platform: plataforma,
    counts: {
      logsTotal: jsonPayload.totalLogs,
      logsByLevel: jsonPayload.summaryByLevel,
      ruasNaoOficiais: ruasGeoJson.features.length,
      ocorrencias: ocorrenciasGeoJson.features.length,
    },
    environment: jsonPayload.environment || {},
    files: [
      ...entradas.map((e) => ({
        name: e.nome,
        contentType: e.contentType,
        bytes: e.conteudo.length,
      })),
      {
        name: 'manifest.json',
        contentType: 'application/json',
      },
    ],
    omittedOptionalFiles: arquivosOmitidos,
  };

  entradas.push({
    nome: 'manifest.json',
    contentType: 'application/json',
    conteudo: utf8Bytes(`${JSON.stringify(manifest, null, 2)}\n`),
  });

  const zipFn = typeof criarZipFn === 'function' ? criarZipFn : empacotarZipStore;
  const zipBytes = zipFn(entradas.map(({ nome, conteudo }) => ({ nome, conteudo })));

  const files = entradas.map((e) => ({ nome: e.nome, name: e.nome, contentType: e.contentType, bytes: e.conteudo.length }));
  return {
    ok: true,
    nomeArquivo: nomeArquivoPacoteLogs(agoraMs),
    zipBytes,
    bytes: zipBytes,
    files,
    arquivos: files,
    manifest,
    jsonPayload,
    txtPayload,
    ruasGeoJson,
    ocorrenciasGeoJson,
  };
}
