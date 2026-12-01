import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

import { criarDriverSqliteCore } from '../src/services/armazenamentoSqliteCore.js';
import { criarServicoCampoMobileCore } from '../src/services/campoMobileServiceCore.js';
import {
  exportarRuasNaoOficiaisMobileCore,
  exportarPacoteLogsMobileCore,
} from '../src/services/mobileLogsExportCore.js';
import {
  OcorrenciasMobileService,
  STORAGE_KEY_OCORRENCIAS_CACHE,
  STORAGE_KEY_OCORRENCIAS_PENDENTES,
} from '../src/services/ocorrenciasMobileService.js';
import * as catalogoApk from '../src/ocorrencias/catalogo.js';
import * as regrasApk from '../src/ocorrencias/regras.js';
import * as ruasNaoOficiaisApk from '../src/campo/ruasNaoOficiais.js';
import { criarRegistroRuaNaoOficial } from '../src/campo/ruasNaoOficiais.js';
import { criarLoggerSistema } from '../src/campo/loggerSistema.js';
import { criarSincronizacaoMapa } from '../src/map/mapSync.js';
import { MAP_HTML } from '../src/map/mapHtml.js';
import { lerZipStore, decodificarUtf8 } from '../src/utils/zip.js';
import { COLORS } from '../src/theme/colors.js';

const require = createRequire(new URL('../package.json', import.meta.url));
const babel = require('@babel/core');

function criarAdaptadorNodeSqlite() {
  return {
    async openDatabaseAsync(filename) {
      const db = new DatabaseSync(filename);
      const api = {
        async execAsync(sql) {
          db.exec(sql);
        },
        async runAsync(sql, params = []) {
          const stmt = db.prepare(sql);
          const info = stmt.run(...params);
          return { changes: Number(info?.changes ?? 0), lastInsertRowId: Number(info?.lastInsertRowid ?? 0) };
        },
        async getFirstAsync(sql, params = []) {
          const stmt = db.prepare(sql);
          return stmt.get(...params) ?? null;
        },
        async getAllAsync(sql, params = []) {
          const stmt = db.prepare(sql);
          return stmt.all(...params);
        },
        async withExclusiveTransactionAsync(fn) {
          db.exec('BEGIN IMMEDIATE');
          try {
            const res = await fn(api);
            db.exec('COMMIT');
            return res;
          } catch (err) {
            try {
              db.exec('ROLLBACK');
            } catch {
              /* ignora se já revertida */
            }
            throw err;
          }
        },
        async closeAsync() {
          db.close();
        },
      };
      return api;
    },
  };
}

function carregarComponente(relPath) {
  const src = readFileSync(new URL(relPath, import.meta.url), 'utf8');
  const transpiled = babel.transformSync(src, {
    babelrc: false,
    configFile: false,
    plugins: [
      require.resolve('@babel/plugin-transform-react-jsx'),
      require.resolve('@babel/plugin-transform-modules-commonjs'),
    ],
  }).code;
  const module = { exports: {} };
  const React = {
    createElement: (type, props, ...children) => ({
      type,
      props: {
        ...(props || {}),
        children: children.length === 1 ? children[0] : children.length ? children : undefined,
      },
    }),
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useRef: (v) => ({ current: v }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  };
  const RN = new Proxy(
    {
      StyleSheet: { create: (s) => s },
      Platform: { OS: 'android' },
      Dimensions: { get: () => ({ width: 400, height: 800 }) },
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return String(prop);
      },
    },
  );
  const depsMap = {
    react: React,
    'react-native': RN,
    '../theme/colors': { COLORS },
    '../theme/colors.js': { COLORS },
    '../ocorrencias/catalogo.js': catalogoApk,
    '../ocorrencias/regras.js': regrasApk,
    '../campo/ruasNaoOficiais.js': ruasNaoOficiaisApk,
    '../utils/trechoNoMapa.js': { resolverToqueNoMapa: () => ({ tipo: 'none' }) },
    '../map/mapHtml.js': { MAP_HTML },
    '../map/mapSync.js': { criarSincronizacaoMapa },
    '../core/basemaps.js': {
      CAMADAS_BASE: {
        osm: { id: 'osm', rotulo: 'Mapa padrão', provedor: 'OSM' },
        satelite: { id: 'satelite', rotulo: 'Satélite', provedor: 'Esri' },
      },
      normalizarCamadaBase: (v) => (v === 'satelite' ? 'satelite' : 'osm'),
    },
    'react-native-webview': { WebView: 'WebView' },
  };
  new Function('require', 'module', 'exports', transpiled)(
    (spec) => depsMap[spec] || {},
    module,
    module.exports,
  );
  return module.exports;
}

function coletarTextos(node, out = []) {
  if (node == null || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) coletarTextos(item, out);
    return out;
  }
  if (node.props?.children !== undefined) coletarTextos(node.props.children, out);
  return out;
}

test('APK SQLite real: ruas não oficiais, logs_sistema, SAF ZIP/GeoJSON export e limpeza unificada', async () => {
  const driver = criarDriverSqliteCore({
    sqlite: criarAdaptadorNodeSqlite(),
    nomeBanco: ':memory:',
  });
  try {
    const svc = criarServicoCampoMobileCore({
      driver,
      obterApiUrl: () => '',
      obterUsuarioId: () => 'acs_apk',
      estaOnline: () => false,
    });
    await svc.inicializar();

    const ruaRes = criarRegistroRuaNaoOficial({
      nome: 'Travessa Nova Esperança',
      observacao: 'Via não oficializada em comunidade',
      coordenadas: [
        [-46.533, -23.663],
        [-46.5322, -23.6634],
      ],
      origem: 'apk',
    });
    assert.equal(ruaRes.ok, true);
    await svc.salvarRuaNaoOficial(ruaRes.registro);
    const ruas = await svc.listarRuasNaoOficiais();
    assert.equal(ruas.length, 1);
    assert.equal(ruas[0].nome, 'Travessa Nova Esperança');

    // Logger persistindo no SQLite
    const logger = criarLoggerSistema({
      plataforma: 'apk',
      versaoApp: '1.0.0',
      carregarPersistido: () => svc.carregarLogsSistema(),
      salvarPersistido: (lista) => svc.salvarLogsSistema(lista),
    });
    await logger.inicializar();
    logger.info('apk', 'inicio_teste', 'Logger APK iniciado');
    await logger.flush();

    // SAF mock export GeoJSON + ZIP
    const arquivosGravados = new Map();
    const fakeFs = {
      EncodingType: { UTF8: 'utf8', Base64: 'base64' },
      StorageAccessFramework: {
        requestDirectoryPermissionsAsync: async () => ({
          granted: true,
          directoryUri: 'content://com.android.externalstorage.documents/tree/primary%3ADownload',
        }),
        createFileAsync: async (_dir, nome) => `content://file/${nome}`,
      },
      writeAsStringAsync: async (uri, data, opts) => {
        arquivosGravados.set(uri, { data, encoding: opts?.encoding });
      },
    };

    const resGeoJson = await exportarRuasNaoOficiaisMobileCore({
      ruas,
      fileSystem: fakeFs,
    });
    assert.equal(resGeoJson.ok, true);
    assert.equal(resGeoJson.arquivo, 'ruas_nao_oficiais.geojson');
    const gjSalvo = JSON.parse(arquivosGravados.get('content://file/ruas_nao_oficiais.geojson').data);
    assert.equal(gjSalvo.features.length, 1);

    const resZip = await exportarPacoteLogsMobileCore({
      logs: logger.listar(),
      plataforma: 'apk',
      versaoApp: '1.0.0',
      ruasNaoOficiais: ruas,
      ocorrencias: [],
      fileSystem: fakeFs,
    });
    assert.equal(resZip.ok, true);
    const zipB64 = arquivosGravados.get(`content://file/${resZip.arquivo}`).data;
    const zipBytes = Uint8Array.from(Buffer.from(zipB64, 'base64'));
    const zipEntries = lerZipStore(zipBytes);
    assert.ok(zipEntries['logs.json']);
    assert.ok(zipEntries['ruas_nao_oficiais.geojson']);
    assert.match(decodificarUtf8(zipEntries['logs.txt']), /Logger APK iniciado/);

    // Limpeza local remove ruas_nao_oficiais e preserva cache_rede & logs_sistema
    await driver.putCacheRede('rede_atual', { type: 'FeatureCollection', features: [{ id: 99 }], meta: { fingerprint: 'apk' } });
    await svc.limparDadosLocais({ forcarInterrupcaoNavegacao: true });
    assert.equal((await svc.listarRuasNaoOficiais()).length, 0);
    assert.ok((await driver.getCacheRede('rede_atual'))?.features?.length === 1);
    assert.ok((await svc.carregarLogsSistema()).length >= 1);
  } finally {
    await driver.close();
  }
});

test('OcorrenciasMobileService: limparDadosLocais propaga falhas de remoção e aciona servidor local quando conectado', async () => {
  const storageMap = new Map([
    [STORAGE_KEY_OCORRENCIAS_CACHE, '[]'],
    [STORAGE_KEY_OCORRENCIAS_PENDENTES, '[]'],
  ]);
  const calls = [];
  const svc = new OcorrenciasMobileService({
    networkService: {
      runtimeConfigLoaded: true,
      options: { remoteApiUrl: 'http://127.0.0.1:8094' },
      remote: { lastError: null },
      _hasRemoteApi: () => true,
      _fetchApiJson: async (endpoint, init) => {
        calls.push(`${init?.method || 'GET'} ${endpoint}`);
        return { ok: true, status: 200, body: { ok: true } };
      },
    },
    storage: {
      getItem: async (k) => storageMap.get(k) ?? null,
      setItem: async (k, v) => storageMap.set(k, v),
      removeItem: async (k) => storageMap.delete(k),
    },
  });

  await svc.limparDadosLocais();
  assert.equal(storageMap.size, 0);

  const srvRes = await svc.limparServidorLocalSeConectado();
  assert.equal(srvRes.ok, true);
  assert.deepEqual(calls, ['POST /api/ocorrencias/limpar']);

  const svcErro = new OcorrenciasMobileService({
    networkService: { options: { remoteApiUrl: '' }, remote: {} },
    storage: {
      getItem: async () => null,
      setItem: async () => { throw new Error('disco cheio'); },
      removeItem: async () => { throw new Error('falha AsyncStorage'); },
    },
  });
  await assert.rejects(() => svcErro.limparDadosLocais(), /falha AsyncStorage/);
});

test('APK mapa e componentes UI: ruas não oficiais, logs ZIP, delimitação de trecho e mapa WebView/Canvas', () => {
  const enviados = [];
  const sync = criarSincronizacaoMapa((cmd) => enviados.push(cmd));
  sync.atualizar({
    ready: true,
    visible: true,
    session: 1,
    unofficialStreets: [{ id: 'r1', nome: 'Beco Novo', geometria: { type: 'LineString', coordinates: [[-46.53, -23.66], [-46.531, -23.661]] } }],
    draftStreetVertices: [[-46.53, -23.66]],
  });
  assert.ok(enviados.some((c) => c.type === 'SET_UNOFFICIAL_STREETS'));
  assert.ok(enviados.some((c) => c.type === 'SET_DRAFT_STREET'));

  assert.match(MAP_HTML, /SET_UNOFFICIAL_STREETS/);
  assert.match(MAP_HTML, /SET_DRAFT_STREET/);
  assert.match(MAP_HTML, /UNOFFICIAL_STREET_CLICK/);
  assert.match(MAP_HTML, /Point/);

  const { OccurrenceModal } = carregarComponente('../src/components/OccurrenceModal.js');
  const { UnofficialStreetModal } = carregarComponente('../src/components/UnofficialStreetModal.js');
  const { UnofficialStreetsAndLogsSection } = carregarComponente('../src/components/UnofficialStreetsAndLogsSection.js');

  const occTree = OccurrenceModal({
    visible: true,
    mode: 'create',
    draftKey: 'd1',
    segmentoPreview: { principal: { featureId: 1, logradouro: 'Rua X' }, ponto: { latitude: -23.66, longitude: -46.53 } },
    coordinate: { lon: -46.53, lat: -23.66 },
    usuarioId: 'u1',
  });
  const occText = coletarTextos(occTree).join(' ');
  assert.match(occText, /Sinalizar ocorrência na via/);
  assert.match(occText, /Delimitar início e fim no mapa/);

  const streetTree = UnofficialStreetModal({
    visible: true,
    mode: 'create',
    vertices: [[-46.53, -23.66], [-46.531, -23.661]],
  });
  assert.match(coletarTextos(streetTree).join(' '), /Registrar rua \/ passagem não oficial/);

  const secTree = UnofficialStreetsAndLogsSection({
    ruasNaoOficiais: [{ id: 'r1', nome: 'Travessa Verde', extensaoMetros: 42 }],
    logsResumo: { total: 12, erros: 1, avisos: 2 },
  });
  const secText = coletarTextos(secTree).join(' ');
  assert.match(secText, /Ruas não oficiais \(\s*1\s*\)/);
  assert.match(secText, /Exportar logs e diagnóstico \(\.zip\)/);
  assert.match(secText, /Exportar GeoJSON/);

  const appSrc = readFileSync(new URL('../App.js', import.meta.url), 'utf8');
  assert.match(appSrc, /ErrorUtils/);
  assert.match(appSrc, /limparServidorLocalSeConectado/);
  assert.match(appSrc, /UnofficialStreetsAndLogsSection/);
});
