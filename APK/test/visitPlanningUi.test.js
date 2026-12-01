import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { COLORS } from '../src/theme/colors.js';
import * as modeloVisitas from '../src/planejamento/modeloVisitas.js';
import * as planejamentoVisitas from '../src/planejamento/planejamentoVisitas.js';
import { parseXlsxBuffer } from '../src/planejamento/xlsxCodec.js';
import { strToU8, zipSync } from '../../planejamento/vendor/fflate.mjs';
import { bytesParaBase64 } from '../src/utils/zip.js';
import {
  base64ParaBytes,
  carregarEstadoPlanejamentoMobile,
  exportarModeloPlanilhaMobileCore,
  exportarPlanilhaVisitasMobileCore,
  limparEstadoPlanejamentoMobile,
  salvarEstadoPlanejamentoMobile,
  selecionarELerPlanilhaMobileCore,
} from '../src/services/planejamentoMobileServiceCore.js';

const require = createRequire(new URL('../package.json', import.meta.url));
function loadComponent(relPath, deps) {
  const code = require('@babel/core').transformSync(
    readFileSync(new URL(relPath, import.meta.url), 'utf8'),
    {
      babelrc: false,
      configFile: false,
      plugins: [
        require.resolve('@babel/plugin-transform-react-jsx'),
        require.resolve('@babel/plugin-transform-modules-commonjs'),
      ],
    },
  ).code;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', code)((n) => deps[n], mod, mod.exports);
  return mod.exports;
}

function makeFakeReact() {
  const slots = [];
  let idx = 0;
  return {
    reset() { idx = 0; },
    React: {
      createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
      useState: (init) => {
        const i = idx++;
        if (!(i in slots)) slots[i] = init;
        return [slots[i], (fn) => { slots[i] = typeof fn === 'function' ? fn(slots[i]) : fn; }];
      },
    },
  };
}

function collectText(node) {
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (node == null || typeof node === 'boolean') return '';
  return typeof node === 'object' ? collectText(node.props?.children) : String(node);
}
function criarPlanilhaTesteXlsx(linhas) {
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const col = (i) => String.fromCharCode(65 + i);
  const rows = linhas
    .map((cells, r) => `<row r="${r + 1}">${cells.map((v, c) => (v == null ? '' : `<c r="${col(c)}${r + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`)).filter(Boolean).join('')}</row>`)
    .join('');
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Cronograma" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`),
  });
}
function collectNodes(node, out = []) {
  if (Array.isArray(node)) node.forEach((c) => collectNodes(c, out));
  else if (node && typeof node === 'object') { out.push(node); collectNodes(node.props?.children, out); }
  return out;
}

test('base64ParaBytes, exportarModeloPlanilhaMobileCore e selecionarELerPlanilhaMobileCore fazem roundtrip .xlsx', async () => {
  const amostraXlsx = criarPlanilhaTesteXlsx([
    ['id_paciente', 'nome_paciente', 'latitude', 'longitude', 'prioridade', 'planejada'],
    ['P01', 'Maria Teste', '-23.6639', '-46.5318', 'alta', 'SIM'],
    ['P02', 'José Teste', '-23.6645', '-46.5322', 'media', 'NAO'],
  ]);
  const b64 = bytesParaBase64(amostraXlsx);
  assert.deepEqual(base64ParaBytes(b64), amostraXlsx);

  let escrito = null;
  const fs = {
    EncodingType: { Base64: 'base64' },
    StorageAccessFramework: {
      requestDirectoryPermissionsAsync: async () => ({ granted: true, directoryUri: 'content://tree/primary:Download' }),
      createFileAsync: async (_dir, nome) => `content://file/${nome}`,
    },
    writeAsStringAsync: async (uri, data) => { escrito = { uri, data }; },
    readAsStringAsync: async () => b64,
  };
  const exp = await exportarModeloPlanilhaMobileCore({ fileSystem: fs });
  assert.equal(exp.ok, true);
  assert.equal(exp.arquivo, 'modelo-visitas-siga.xlsx');
  const parsedModelo = parseXlsxBuffer(base64ParaBytes(escrito.data));
  assert.equal(parsedModelo.ok, true);
  assert.ok(parsedModelo.sheets[0].headers.includes('nome_paciente'));

  const imp = await selecionarELerPlanilhaMobileCore({
    fileSystem: fs,
    documentPicker: {
      getDocumentAsync: async () => ({
        canceled: false,
        assets: [{ uri: 'content://file/visitas.xlsx', name: 'visitas.xlsx' }],
      }),
    },
  });
  assert.equal(imp.ok, true);
  assert.equal(imp.preview.registros.length, 2);

  const formatoRuim = await selecionarELerPlanilhaMobileCore({
    fileSystem: fs,
    documentPicker: {
      getDocumentAsync: async () => ({
        canceled: false,
        assets: [{ uri: 'file://a.txt', name: 'lista.txt' }],
      }),
    },
  });
  assert.equal(formatoRuim.ok, false);
  assert.equal(formatoRuim.motivo, 'FORMATO_INVALIDO');
});

test('planejamentoMobileServiceCore persiste e limpa no SQLite com fallback em AsyncStorage', async () => {
  let storedSqlite = null;
  const sqlite = {
    savePlanoVisitas: async (p) => { storedSqlite = p; return { ok: true }; },
    getPlanoVisitas: async () => storedSqlite,
    clearPlanoVisitas: async () => { storedSqlite = null; },
  };
  const map = new Map();
  const asyncStorage = {
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => map.set(k, v),
    removeItem: async (k) => map.delete(k),
  };

  await salvarEstadoPlanejamentoMobile({
    pacientes: [{ id: 'pac-1', nome: 'Dona Clara' }],
    plano: { periodo: 'mensal', visitas: [{ id: 'vis-1', nome: 'Dona Clara', status: 'planejada' }] },
    periodo: 'mensal',
    sqlite,
    asyncStorage,
  });

  const lido = await carregarEstadoPlanejamentoMobile({ sqlite, asyncStorage });
  assert.equal(lido.pacientes.length, 1);
  assert.equal(lido.periodo, 'mensal');

  await limparEstadoPlanejamentoMobile({ sqlite, asyncStorage });
  const apos = await carregarEstadoPlanejamentoMobile({ sqlite, asyncStorage });
  assert.equal(apos.pacientes.length, 0);
});

test('VisitPlanningSection e ImportScheduleModal renderizam capacidade, ordem manual, recomendações, exportação e pré-visualização', async () => {
  const native = Object.fromEntries(['View', 'Text', 'TextInput', 'TouchableOpacity', 'Modal', 'ScrollView'].map((n) => [n, n]));
  native.StyleSheet = { create: (s) => s };

  const fr = makeFakeReact();
  const { VisitPlanningSection } = loadComponent('../src/components/VisitPlanningSection.js', {
    react: fr.React,
    'react-native': native,
    '../theme/colors': { COLORS },
    '../planejamento/modeloVisitas.js': modeloVisitas,
    '../planejamento/planejamentoVisitas.js': planejamentoVisitas,
  });

  const props = {
    pacientes: [
      { id: 'p1', idPaciente: 'PAC-1', nome: 'Maria', latitude: -23.66, longitude: -46.53, prioridadeCronograma: 'alta', condicao: 'Acamado', ordemPlanejamento: 1, visitado: false },
      { id: 'p2', idPaciente: 'PAC-2', nome: 'José', latitude: -23.661, longitude: -46.531, prioridadeCronograma: 'media', condicao: 'Gestante', ordemPlanejamento: null, visitado: false },
    ],
    periodo: 'livre',
    capacidadeVisitas: 5,
    plano: {
      capacidadeVisitas: 5,
      pacientes: [
        { id: 'p1', idPaciente: 'PAC-1', nome: 'Maria', latitude: -23.66, longitude: -46.53, prioridadeCronograma: 'alta', condicao: 'Acamado', ordemPlanejamento: 1, visitado: false },
        { id: 'p2', idPaciente: 'PAC-2', nome: 'José', latitude: -23.661, longitude: -46.531, prioridadeCronograma: 'media', condicao: 'Gestante', ordemPlanejamento: null, visitado: false },
      ],
      visitas: [
        {
          id: 'v1',
          pacienteId: 'p1',
          idPaciente: 'PAC-1',
          nome: 'Maria',
          latitude: -23.66,
          longitude: -46.53,
          prioridadeCronograma: 'alta',
          condicao: 'Acamado',
          ordemPlanejamento: 1,
          planejada: true,
          visitado: false,
          status: 'planejada',
        },
        {
          id: 'v2',
          pacienteId: 'p2',
          idPaciente: 'PAC-2',
          nome: 'José',
          latitude: -23.661,
          longitude: -46.531,
          prioridadeCronograma: 'media',
          condicao: 'Gestante',
          ordemPlanejamento: null,
          planejada: false,
          visitado: false,
          status: 'planejada',
        },
      ],
    },
    sugestoesProximas: [
      {
        id: 'sug-1',
        pacienteId: 'p2',
        nome: 'José',
        latitude: -23.661,
        longitude: -46.531,
        status: 'oportunistica_sugerida',
        distanciaTrajetoMetros: 85,
        pontuacaoPrioridade: 70,
      },
    ],
    onExportFull: () => {},
    onExportPending: () => {},
    onAddVisitToRoute: () => {},
  };

  let tree = VisitPlanningSection(props);
  let nodes = collectNodes(tree);
  nodes.find((n) => n.type === 'TouchableOpacity' && collectText(n).includes('Planejamento')).props.onPress();
  fr.reset();
  tree = VisitPlanningSection(props);
  nodes = collectNodes(tree);
  const txt = collectText(tree);
  assert.match(txt, /Livre/);
  assert.match(txt, /Diário/);
  assert.match(txt, /Semanal/);
  assert.match(txt, /Mensal/);
  assert.match(txt, /Capacidade/);
  assert.match(txt, /Importar planilha/);
  assert.match(txt, /Exportar completa/);
  assert.match(txt, /Exportar não visitados/);
  assert.match(txt, /#1 · Maria/);
  assert.match(txt, /Recomendações de apoio/);
  assert.match(txt, /Sugestão oportunística/);
  assert.match(txt, /José/);
  assert.match(txt, /Substituir/);
  assert.match(txt, /Remover/);
  assert.match(txt, /Prioridade: Média\./);
  assert.match(txt, /Proximidade: .* de Maria\./);
  assert.match(txt, /Motivo: /);
  assert.doesNotMatch(txt, /próximo a \d+ planejado/i);
  assert.match(txt, /sem diagnósticos automáticos/i);

  // Card da aba Planejamento deve expor EXCLUSIVAMENTE as 4 ações: ↑, ↓, Substituir e Remover
  const cardPlanejado = nodes
    .filter((n) => n.type === 'View' && collectText(n).includes('#1 · Maria') && collectText(n).includes('Remover'))
    .at(-1);
  assert.ok(cardPlanejado);
  const acoesCardPlanejado = collectNodes(cardPlanejado)
    .filter((n) => n.type === 'TouchableOpacity' && !collectText(n).includes('#1 · Maria'))
    .map((n) => collectText(n).trim());
  assert.deepEqual(acoesCardPlanejado, ['↑', '↓', 'Substituir', 'Remover']);

  // Clicar em Substituir mantém a aba Planejamento e permite escolher paciente disponível da base territorial
  let substituidos = [];
  const propsSub = {
    ...props,
    onReplacePatient: (sai, entra) => substituidos.push({ sai, entra }),
  };
  const frSub = makeFakeReact();
  const { VisitPlanningSection: VisitPlanningSectionSub } = loadComponent('../src/components/VisitPlanningSection.js', {
    react: frSub.React,
    'react-native': native,
    '../theme/colors': { COLORS },
    '../planejamento/modeloVisitas.js': modeloVisitas,
    '../planejamento/planejamentoVisitas.js': planejamentoVisitas,
  });
  let treeSub = VisitPlanningSectionSub(propsSub);
  collectNodes(treeSub)
    .find((n) => n.type === 'TouchableOpacity' && collectText(n).includes('Planejamento'))
    .props.onPress();
  frSub.reset();
  treeSub = VisitPlanningSectionSub(propsSub);
  const btnSubstituir = collectNodes(treeSub).find(
    (n) => n.type === 'TouchableOpacity' && collectText(n).trim() === 'Substituir',
  );
  btnSubstituir.props.onPress();
  frSub.reset();
  treeSub = VisitPlanningSectionSub(propsSub);
  const txtSub = collectText(treeSub);
  assert.match(txtSub, /Substituindo vaga #1: Maria/);
  assert.match(txtSub, /#1 · Maria/); // permaneceu na aba Planejamento
  const btnSelecionarSub = collectNodes(treeSub).find(
    (n) => n.type === 'TouchableOpacity' && collectText(n).trim() === 'Selecionar',
  );
  assert.ok(btnSelecionarSub);
  btnSelecionarSub.props.onPress();
  assert.deepEqual(substituidos, [{ sai: 'v1', entra: 'v2' }]);

  // Testa VisitDetailModal (registro de visita diretamente pelo mapa)
  const frDetail = makeFakeReact();
  const { VisitDetailModal } = loadComponent('../src/components/VisitDetailModal.js', {
    react: frDetail.React,
    'react-native': native,
    '../theme/colors': { COLORS },
    '../planejamento/modeloVisitas.js': modeloVisitas,
    '../planejamento/planejamentoVisitas.js': planejamentoVisitas,
  });
  const acoesModal = [];
  const detailTree = VisitDetailModal({
    visible: true,
    visita: {
      id: 'v1',
      idPaciente: 'PAC-1',
      nome: 'BENEDITO AGRIPINO',
      enderecoDigital: '588M7GP4+Q9',
      prioridadeCronograma: 'alta',
      condicao: 'Hipertensão',
      ultimaVisitaEm: '2026-05-30',
      ordemPlanejamento: 1,
      planejada: true,
      visitado: false,
      status: 'planejada',
    },
    onClose: () => acoesModal.push('close'),
    onMarkStatus: (id, status) => acoesModal.push({ id, status }),
  });
  const txtDetail = collectText(detailTree);
  assert.match(txtDetail, /Benedito Agripino/);
  assert.match(txtDetail, /PAC-1/);
  assert.match(txtDetail, /588M7GP4\+Q9/);
  assert.match(txtDetail, /Alta/);
  assert.match(txtDetail, /Hipertensão/);
  assert.match(txtDetail, /30\/05\/2026/);
  assert.match(txtDetail, /Planejada \(ordem #1\)/);
  assert.match(txtDetail, /Pendente \(visitado: NÃO\)/);
  const detailNodes = collectNodes(detailTree);
  detailNodes
    .find((n) => n.type === 'TouchableOpacity' && collectText(n).includes('Visita realizada'))
    .props.onPress();
  detailNodes
    .find((n) => n.type === 'TouchableOpacity' && collectText(n).includes('Visita não realizada'))
    .props.onPress();
  assert.deepEqual(acoesModal, [
    { id: 'v1', status: 'realizada' },
    { id: 'v1', status: 'nao_realizada' },
  ]);

  // Testa exportação mobile completa e apenas não visitados
  const escritos = {};
  const fsExp = {
    EncodingType: { Base64: 'base64' },
    StorageAccessFramework: {
      requestDirectoryPermissionsAsync: async () => ({ granted: true, directoryUri: 'content://tree/primary:Download' }),
      createFileAsync: async (_dir, nome) => `content://file/${nome}`,
    },
    writeAsStringAsync: async (uri, data) => { escritos[uri] = data; },
  };
  const expAll = await exportarPlanilhaVisitasMobileCore({ plano: props.plano, apenasNaoVisitados: false, fileSystem: fsExp });
  assert.equal(expAll.ok, true);
  assert.equal(expAll.arquivo, 'visitas-completo-siga.xlsx');
  assert.equal(parseXlsxBuffer(base64ParaBytes(escritos['content://file/visitas-completo-siga.xlsx'])).sheets[0].rows.length, 2);

  const frModal = makeFakeReact();
  const { ImportScheduleModal } = loadComponent('../src/components/ImportScheduleModal.js', {
    react: frModal.React,
    'react-native': native,
    '../theme/colors': { COLORS },
  });
  const confirmados = [];
  const modalTree = ImportScheduleModal({
    visible: true,
    arquivo: 'area04.xlsx',
    preview: {
      registros: [{ id: 'p1', nome: 'Maria', latitude: -23.66, longitude: -46.53, prioridadeLabel: 'Alta', enderecoDigital: '3H28+8R', frequenciaAlvo: 'Planejada (#1)', ordemPlanejamento: 1 }],
      duplicadosIgnorados: [{ linha: 3 }],
      erros: [],
      avisos: [],
    },
    onConfirm: (payload) => confirmados.push(payload),
  });
  assert.match(collectText(modalTree), /Pré-visualização da importação/);
  assert.match(collectText(modalTree), /area04\.xlsx/);
  const btnConfirmar = collectNodes(modalTree).find((n) => n.type === 'TouchableOpacity' && collectText(n).includes('Confirmar (1)'));
  btnConfirmar.props.onPress();
  assert.equal(confirmados[0].registros.length, 1);
  assert.equal(confirmados[0].substituir, false);
});
