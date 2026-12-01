/**
 * APK/src/services/mobileLogsExportCore.js — Exportação SAF de GeoJSON de ruas e pacote ZIP de logs
 * ------------------------------------------------------------------------------------------------
 * Núcleo testável em Node (via injeção de `fileSystem`) compatível com Android SAF (`expo-file-system`).
 */

import { bytesParaBase64 } from '../utils/zip.js';
import { montarPacoteDiagnosticoLogs } from '../campo/pacoteLogs.js';
import { exportarRuasNaoOficiaisGeoJson } from '../campo/ruasNaoOficiais.js';
import { exportarOcorrenciasGeoJson } from '../ocorrencias/regras.js';
import { descreverPastaSaf } from './mobileGpxExportCore.js';

async function gravarArquivoSaf({
  conteudoTexto = null,
  bytes = null,
  nomeArquivo,
  mimeType = 'application/octet-stream',
  mensagemCancelado = 'Exportação cancelada.',
  opcoes = {},
}) {
  const fs = opcoes.fileSystem;
  const saf = fs?.StorageAccessFramework;

  if (!saf?.requestDirectoryPermissionsAsync || !saf?.createFileAsync || !fs?.writeAsStringAsync) {
    return {
      ok: false,
      motivo: 'INDISPONIVEL',
      mensagem: 'Seletor nativo de pastas (SAF) indisponível neste dispositivo.',
    };
  }

  let perm;
  try {
    perm = await saf.requestDirectoryPermissionsAsync(opcoes.initialFileUrl ?? null);
  } catch (err) {
    return {
      ok: false,
      motivo: 'ERRO_PERMISSAO',
      mensagem: `Não foi possível abrir o seletor de pastas: ${err?.message || err}`,
    };
  }
  if (!perm?.granted || !perm?.directoryUri) {
    return {
      ok: false,
      cancelado: true,
      motivo: 'CANCELADO',
      mensagem: mensagemCancelado,
    };
  }

  let fileUri = null;
  try {
    try {
      fileUri = await saf.createFileAsync(perm.directoryUri, nomeArquivo, mimeType);
    } catch {
      fileUri = await saf.createFileAsync(perm.directoryUri, nomeArquivo, 'application/octet-stream');
    }

    if (bytes) {
      const encoding = fs.EncodingType?.Base64 ?? 'base64';
      await fs.writeAsStringAsync(fileUri, bytesParaBase64(bytes), { encoding });
    } else {
      const encoding = fs.EncodingType?.UTF8 ?? 'utf8';
      await fs.writeAsStringAsync(fileUri, String(conteudoTexto || ''), { encoding });
    }

    const pasta = descreverPastaSaf(perm.directoryUri);
    return {
      ok: true,
      arquivo: nomeArquivo,
      pasta,
      fileUri,
      mensagem: `${nomeArquivo} salvo em "${pasta}".`,
    };
  } catch (err) {
    if (fileUri && typeof fs.deleteAsync === 'function') {
      try {
        await fs.deleteAsync(fileUri, { idempotent: true });
      } catch {
        /* ignora erro ao remover arquivo incompleto */
      }
    }
    return {
      ok: false,
      motivo: 'ERRO_GRAVACAO',
      mensagem: `Não foi possível gravar o arquivo ${nomeArquivo}: ${err?.message || err}`,
    };
  }
}

export async function exportarRuasNaoOficiaisMobileCore({
  ruas = [],
  nomeArquivo = 'ruas_nao_oficiais.geojson',
  ...opcoes
} = {}) {
  const fc = exportarRuasNaoOficiaisGeoJson(ruas);
  const res = await gravarArquivoSaf({
    conteudoTexto: JSON.stringify(fc, null, 2),
    nomeArquivo,
    mimeType: 'application/geo+json',
    mensagemCancelado: 'Exportação GeoJSON cancelada.',
    opcoes,
  });
  return {
    ...res,
    quantidade: fc.features.length,
    featureCollection: fc,
  };
}

export async function exportarPacoteLogsMobileCore({
  logs = [],
  plataforma = 'apk',
  versaoApp = '1.0.0',
  ruasNaoOficiais = [],
  ocorrencias = [],
  criarZipFn = undefined,
  agora = Date.now(),
  ...opcoes
} = {}) {
  const ruasGeoJson = exportarRuasNaoOficiaisGeoJson(ruasNaoOficiais);
  const ocorrenciasGeoJson = exportarOcorrenciasGeoJson(ocorrencias);
  const pacote = montarPacoteDiagnosticoLogs({
    logs,
    plataforma,
    versaoApp,
    ruasNaoOficiaisGeoJson: ruasGeoJson,
    ocorrenciasGeoJson,
    criarZipFn,
    agora,
  });

  const res = await gravarArquivoSaf({
    bytes: pacote.zipBytes,
    nomeArquivo: pacote.nomeArquivo,
    mimeType: 'application/zip',
    mensagemCancelado: 'Exportação do pacote de logs cancelada.',
    opcoes,
  });
  return {
    ...res,
    arquivos: pacote.arquivos.map((a) => a.nome),
    manifest: pacote.manifest,
  };
}
