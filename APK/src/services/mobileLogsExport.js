/** Binding nativo do Android SAF (expo-file-system) para GeoJSON de ruas e logs ZIP. */
import * as FileSystem from 'expo-file-system';
import {
  exportarRuasNaoOficiaisMobileCore,
  exportarPacoteLogsMobileCore,
} from './mobileLogsExportCore.js';

export function exportarRuasNaoOficiaisMobile(opcoes = {}) {
  return exportarRuasNaoOficiaisMobileCore({
    ...opcoes,
    fileSystem: opcoes.fileSystem ?? FileSystem,
  });
}

export function exportarPacoteLogsMobile(opcoes = {}) {
  return exportarPacoteLogsMobileCore({
    ...opcoes,
    fileSystem: opcoes.fileSystem ?? FileSystem,
  });
}
