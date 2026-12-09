import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { buildGraph } from '../core/graph.js';
import { criarLoggerSistema, sanitizarContextoLog } from '../campo/loggerSistema.js';
import {
  contarVerticesGeometria,
  criarRegistroRuaNaoOficial,
  exportarRuasNaoOficiaisGeoJson,
  selecionarFeicaoRuaNoMapa,
} from '../campo/ruasNaoOficiais.js';
import { montarPacoteDiagnosticoLogs, nomeArquivoPacoteLogs } from '../campo/pacoteLogs.js';
import {
  associarSegmentoDaRede,
  associarTrechoDelimitado,
  criarOcorrencia,
  ehOcorrenciaPontual,
  exportarOcorrenciasGeoJson,
} from '../ocorrencias/regras.js';
import { construirGrafoDerivado, calcularRotaComAlternativas } from '../ocorrencias/roteamentoAlternativo.js';
import {
  ESCOPOS_GEOMETRIA_OCORRENCIA,
  TIPOS_GEOMETRIA_OCORRENCIA,
} from '../ocorrencias/catalogo.js';
import { criarDriverIndexedDB } from '../public/armazenamentoIndexedDB.js';
import { criarServicoCampoWeb } from '../public/campoWebService.js';
import { criarClienteRede } from '../public/clienteRede.js';
import { lerZipStore, decodificarUtf8 } from '../public/zip.js';
import { createServer } from '../server/index.js';
import { ROOT, feature, official } from './helpers.js';

function criarFakeIndexedDB() {
  const bancos = new Map();
  function makeReq(executor) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
    queueMicrotask(() => {
      try {
        executor(req);
      } catch (err) {
        req.error = err;
        if (req.onerror) req.onerror({ target: req });
      }
    });
    return req;
  }
  return {
    open(name, version = 1) {
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        let state = bancos.get(name);
        const precisaUpgrade = !state || state.version < version;
        if (!state) {
          state = { version, stores: new Map() };
          bancos.set(name, state);
        }
        state.version = version;
        const db = {
          objectStoreNames: { contains: (s) => state.stores.has(s) },
          createObjectStore(storeName, { keyPath }) {
            if (!state.stores.has(storeName)) {
              state.stores.set(storeName, { keyPath, records: new Map(), indexes: new Map() });
            }
            const storeMeta = state.stores.get(storeName);
            return {
              createIndex(idxName, kp) {
                storeMeta.indexes.set(idxName, kp);
              },
            };
          },
          transaction(storeNames) {
            const list = Array.isArray(storeNames) ? storeNames : [storeNames];
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              error: null,
              objectStore(storeName) {
                const storeMeta = state.stores.get(storeName);
                if (!storeMeta) throw new Error(`ObjectStore ${storeName} não existe`);
                const keyPath = storeMeta.keyPath;
                return {
                  put(val) {
                    const cloned = JSON.parse(JSON.stringify(val));
                    const k = cloned[keyPath];
                    storeMeta.records.set(k, cloned);
                    return makeReq((r) => {
                      r.result = k;
                      if (r.onsuccess) r.onsuccess({ target: r });
                    });
                  },
                  get(key) {
                    return makeReq((r) => {
                      const val = storeMeta.records.get(key);
                      r.result = val ? JSON.parse(JSON.stringify(val)) : undefined;
                      if (r.onsuccess) r.onsuccess({ target: r });
                    });
                  },
                  getAll(key) {
                    return makeReq((r) => {
                      const all = Array.from(storeMeta.records.values());
                      const filt = key === undefined ? all : all.filter((v) => v[keyPath] === key);
                      r.result = filt.map((v) => JSON.parse(JSON.stringify(v)));
                      if (r.onsuccess) r.onsuccess({ target: r });
                    });
                  },
                  delete(key) {
                    storeMeta.records.delete(key);
                    return makeReq((r) => {
                      r.result = undefined;
                      if (r.onsuccess) r.onsuccess({ target: r });
                    });
                  },
                  clear() {
                    storeMeta.records.clear();
                    return makeReq((r) => {
                      r.result = undefined;
                      if (r.onsuccess) r.onsuccess({ target: r });
                    });
                  },
                  index(idxName) {
                    const kp = storeMeta.indexes.get(idxName);
                    return {
                      getAll(val) {
                        return makeReq((r) => {
                          const all = Array.from(storeMeta.records.values());
                          const filt = val === undefined ? all : all.filter((item) => item[kp] === val);
                          r.result = filt.map((v) => JSON.parse(JSON.stringify(v)));
                          if (r.onsuccess) r.onsuccess({ target: r });
                        });
                      },
                    };
                  },
                };
              },
            };
            setTimeout(() => {
              if (list.length && tx.oncomplete) tx.oncomplete({});
            }, 0);
            return tx;
          },
          close() {},
        };
        req.result = db;
        if (precisaUpgrade && req.onupgradeneeded) req.onupgradeneeded({ target: req });
        if (req.onsuccess) req.onsuccess({ target: req });
      });
      return req;
    },
  };
}

function criarRedeLongaComTransversal() {
  // Rua Principal longa (300m, Leste-Oeste) com duas transversais em x=100m e x=200m
  // e uma Rua Paralela ao norte para permitir desvio somente quando o trecho bloqueado está no meio.
  const baseLon = -46.53;
  const latSul = -23.66;
  const latNorte = -23.6592;
  const dLon = 0.003; // ~305 m
  const features = [
    feature(official(100, 'RUA PRINCIPAL LONGA'), [
      [baseLon, latSul],
      [baseLon + dLon, latSul],
    ]),
    feature(official(101, 'RUA PARALELA NORTE'), [
      [baseLon, latNorte],
      [baseLon + dLon, latNorte],
    ]),
    feature(official(102, 'TRAVESSA OESTE'), [
      [baseLon + 0.0005, latSul],
      [baseLon + 0.0005, latNorte],
    ]),
    feature(official(103, 'TRAVESSA LESTE'), [
      [baseLon + 0.0025, latSul],
      [baseLon + 0.0025, latNorte],
    ]),
  ];
  return { graph: buildGraph(features), baseLon, latSul, latNorte };
}

describe('Melhorias estruturais Web/Node/Server', () => {
  it('1. Ocorrências pontuais e trechos delimitados usam Point/sub-LineString sem iluminar a rua inteira e exportam GeoJSON', () => {
    const { graph, baseLon, latSul } = criarRedeLongaComTransversal();

    // Ocorrência pontual ('animais') -> escopo 'ponto' e geometria Point!
    const segPonto = associarSegmentoDaRede(graph, {
      latitude: latSul,
      longitude: baseLon + 0.0015,
    });
    assert.equal(segPonto.ok, true);
    const resPonto = criarOcorrencia(
      {
        categoria: 'animais',
        latitude: latSul,
        longitude: baseLon + 0.0015,
        temporalidade: 'temporaria',
        descricao: 'Cão solto pontual no meio da rua',
      },
      { graph, usuarioId: 'u_teste' },
    );
    assert.equal(resPonto.ok, true);
    assert.equal(ehOcorrenciaPontual(resPonto.ocorrencia), true);
    assert.equal(resPonto.ocorrencia.tipoGeometria, TIPOS_GEOMETRIA_OCORRENCIA.POINT);
    assert.equal(resPonto.ocorrencia.geometria.type, 'Point');

    // Trecho delimitado (obstrucao_passagem em modo 'segmento' com pontoFim entre 1/3 e 2/3 da via longa)
    const segDelim = associarTrechoDelimitado(graph, {
      latitude: latSul,
      longitude: baseLon + 0.001,
      pontoFim: { latitude: latSul, longitude: baseLon + 0.002 },
    });
    assert.equal(segDelim.ok, true);
    assert.equal(segDelim.geometria.type, 'LineString');
    assert.ok(segDelim.extensaoMetros < 140, 'Trecho delimitado não deve englobar toda a rua de ~305m');

    const resObra = criarOcorrencia(
      {
        categoria: 'obstrucao_passagem',
        escopoGeometria: ESCOPOS_GEOMETRIA_OCORRENCIA.SEGMENTO,
        latitude: latSul,
        longitude: baseLon + 0.001,
        pontoFim: { latitude: latSul, longitude: baseLon + 0.002 },
        temporalidade: 'temporaria',
      },
      { graph, usuarioId: 'u_teste' },
    );
    assert.equal(resObra.ok, true);
    assert.equal(resObra.ocorrencia.tipoGeometria, TIPOS_GEOMETRIA_OCORRENCIA.LINE_STRING);
    assert.equal(resObra.ocorrencia.geometria.type, 'LineString');

    // Construção do grafo derivado divide sub-aresta sem mutar o graphBase!
    const edgeCountAntes = graph.edges.length;
    const nodeCountAntes = graph.nodes.length;
    const ctx = construirGrafoDerivado(graph, [resObra.ocorrencia], { modo: 'considerar' });
    assert.equal(graph.edges.length, edgeCountAntes, 'graphBase não pode ser mutado');
    assert.equal(graph.nodes.length, nodeCountAntes, 'graphBase não pode ganhar nós temporários');
    assert.ok(ctx.graphDerivado.edges.length > edgeCountAntes, 'graphDerivado deve conter sub-arestas recortadas');

    // Trajeto somente na extremidade oeste livre da mesma rua NÃO é bloqueado pela obra no miolo!
    const rotaLivre = calcularRotaComAlternativas(
      graph,
      [
        { rotulo: 'A', latitude: latSul, longitude: baseLon + 0.0001 },
        { rotulo: 'B', latitude: latSul, longitude: baseLon + 0.0004 },
      ],
      { ocorrencias: [resObra.ocorrencia], circular: false },
    );
    assert.equal(rotaLivre.ok, true, 'Trecho livre da mesma via deve permanecer trafegável');

    // GeoJSON exportado preserva Point e LineString delimitado
    const gj = exportarOcorrenciasGeoJson([resPonto.ocorrencia, resObra.ocorrencia]);
    assert.equal(gj.type, 'FeatureCollection');
    assert.equal(gj.features.length, 2);
    assert.equal(gj.features[0].geometry.type, 'Point');
    assert.equal(gj.features[1].geometry.type, 'LineString');
  });

  it('2. Cursor crosshair durante seleção no mapa, fluxo pontual de 5 passos e seleção 1-clique na Web', () => {
    const css = readFileSync(path.join(ROOT, 'public', 'styles.css'), 'utf8');
    const html = readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const appJs = readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

    assert.match(css, /\.map--picking[\s\S]*cursor:\s*crosshair\s*!important/);
    assert.match(css, /\.map--picking\s+\.ol-viewport[\s\S]*cursor:\s*crosshair\s*!important/);
    assert.match(appJs, /atualizarCursorSelecaoMapa/);
    assert.match(appJs, /selecionarFeicaoRuaNoMapa/);
    assert.match(appJs, /_sigaConsumido/);
    assert.match(html, /id="street-draw-btn"[^>]*>[\s\S]*Adicionar rua/);
    assert.match(html, /id="street-modal-reselect"[^>]*>Escolher outra/);
    assert.match(html, /id="logs-export-zip-btn"/);
    assert.match(html, /Registro pontual em 5 etapas simples/);
    assert.match(html, /class="occ-step__num">1<\/span>/);
    assert.match(html, /class="occ-step__num">5<\/span>/);
    assert.match(html, /id="occ-pick-point-btn"/);
    assert.doesNotMatch(html, /id="occ-escopo-row"/);
    assert.doesNotMatch(html, /id="occ-delim-btn"/);
    assert.match(html, /Informativo/);
    assert.match(html, /Dificulta a passagem/);
    assert.match(html, /Evitar passagem/);
  });

  it('3. Ruas não oficiais locais, logs diagnósticos (redação + pacote .zip) e limpeza unificada IndexedDB', async () => {
    const rua1 = criarRegistroRuaNaoOficial({
      nome: 'Beco da Saúde',
      observacao: 'Passagem de pedestres entre quadras',
      coordenadas: [
        [-46.531, -23.664],
        [-46.5305, -23.6638],
        [-46.5301, -23.6637],
      ],
    });
    assert.equal(rua1.ok, true);
    assert.ok(rua1.registro.extensaoMetros > 30);

    const gjRuas = exportarRuasNaoOficiaisGeoJson([rua1.registro]);
    assert.equal(gjRuas.type, 'FeatureCollection');
    assert.equal(gjRuas.features.length, 1);
    assert.equal(gjRuas.features[0].geometry.type, 'LineString');

    // Sanitização e logger limitado + persistência
    const fakeIdb = criarFakeIndexedDB();
    const driver = criarDriverIndexedDB({ indexedDB: fakeIdb, nomeBanco: 'siga-melhorias-idb' });
    const svc = criarServicoCampoWeb({
      driver,
      obterApiUrl: () => '',
      obterUsuarioId: () => 'acs_01',
    });
    await svc.inicializar();

    const logger = criarLoggerSistema({
      plataforma: 'web',
      versaoApp: '1.0.0',
      maxRegistros: 5,
      carregarPersistido: () => svc.carregarLogsSistema(),
      salvarPersistido: (lista) => svc.salvarLogsSistema(lista),
    });
    await logger.inicializar();

    const sanit = sanitizarContextoLog({
      nomePaciente: 'Maria da Silva',
      cpf: '123.456.789-00',
      token: 'Bearer segredo',
      url: 'http://localhost:8094/api/route?token=abc123',
      status: 200,
    });
    assert.equal(sanit.nomePaciente, '[REDIGIDO]');
    assert.equal(sanit.cpf, '[REDIGIDO]');
    assert.equal(sanit.token, '[REDIGIDO]');
    assert.equal(sanit.status, 200);
    assert.doesNotMatch(sanit.url, /abc123/);

    for (let i = 0; i < 8; i++) {
      logger.info('teste', `evento_${i}`, `Mensagem ${i}`);
    }
    logger.error('erro', 'falha_teste', 'Erro simulado', new Error('Falha de rede'));
    await logger.flush();

    const registros = logger.listar();
    assert.ok(registros.length <= 20, 'Retenção deve limitar buffer de logs');
    const logsRecarregados = await svc.carregarLogsSistema();
    assert.equal(logsRecarregados.length, registros.length);

    // Pacote .zip contém logs.json, logs.txt, ruas_nao_oficiais.geojson e manifest.json válidos
    const pacote = montarPacoteDiagnosticoLogs({
      logger,
      ruasNaoOficiais: [rua1.registro],
      ocorrencias: [],
      versaoApp: '1.0.0',
      plataforma: 'web',
    });
    assert.match(nomeArquivoPacoteLogs(Date.UTC(2026, 10, 16, 14, 30)), /^siga-rotas-logs-20261116-/);
    const entradas = lerZipStore(pacote.bytes);
    assert.ok(entradas['logs.json']);
    assert.ok(entradas['logs.txt']);
    assert.ok(entradas['ruas_nao_oficiais.geojson']);
    assert.ok(entradas['manifest.json']);
    const ruasNoZip = JSON.parse(decodificarUtf8(entradas['ruas_nao_oficiais.geojson']));
    assert.equal(ruasNoZip.features[0].properties.nome, 'Beco da Saúde');

    // Salva rua e cache de rede / ocorrência local em IndexedDB e executa limpeza total preservando cache_rede e logs
    await svc.salvarRuaNaoOficial(rua1.registro);
    await driver.putCacheRede('rede_atual', { type: 'FeatureCollection', features: [{ id: 1 }], meta: { fingerprint: 'fp' } });

    const ruasAntes = await svc.listarRuasNaoOficiais();
    assert.equal(ruasAntes.length, 1);

    await svc.limparDadosLocais({ forcarInterrupcaoNavegacao: true });

    const ruasDepois = await svc.listarRuasNaoOficiais();
    const cacheRede = await driver.getCacheRede('rede_atual');
    const logsDepois = await svc.carregarLogsSistema();
    assert.equal(ruasDepois.length, 0);
    assert.ok(cacheRede?.features?.length === 1, 'cache_rede deve ser preservado');
    assert.ok(logsDepois.length > 0, 'logs_sistema devem permanecer disponíveis após limpeza dos dados operacionais');
  });

  it('4. Servidor HTTP e ClienteRede suportam POST /api/ocorrencias/limpar, WebForms Allowlist e limpeza local em memória', async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'siga-limpeza-'));
    const occPath = path.join(dir, 'ocorrencias.json');
    const snapPath = path.join(dir, 'network.snapshot.json');
    const net = {
      type: 'FeatureCollection',
      savedAt: new Date().toISOString(),
      features: [
        feature(official(1, 'RUA TESTE LIMPEZA'), [
          [-46.533, -23.663],
          [-46.531, -23.663],
        ]),
      ],
    };
    writeFileSync(snapPath, JSON.stringify(net), 'utf8');
    writeFileSync(occPath, JSON.stringify([]), 'utf8');

    const server = createServer({
      networkOptions: {
        snapshotPath: snapPath,
        allowWfs: false,
        snapshotTtl: Number.MAX_SAFE_INTEGER,
      },
      ocorrenciasOptions: {
        filePath: occPath,
      },
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
      rmSync(dir, { recursive: true, force: true });
      return new Promise((resolve) => server.close(resolve));
    });

    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    const storageMem = new Map();
    const storageMock = {
      getItem: (k) => (storageMem.has(k) ? storageMem.get(k) : null),
      setItem: (k, v) => storageMem.set(k, String(v)),
      removeItem: (k) => storageMem.delete(k),
    };

    const cliente = criarClienteRede({
      href: baseUrl,
      apiBase: baseUrl,
      modo: 'servidor',
      localStorage: storageMock,
    });
    const regResp = await cliente.fetchApi('/api/ocorrencias', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        categoria: 'animais',
        latitude: -23.663,
        longitude: -46.532,
        temporalidade: 'temporaria',
        usuarioId: 'acs_limpeza',
      }),
    });
    const reg = await regResp.json();
    assert.equal(reg.ok, true);

    const listAntes = await (await cliente.fetchApi('/api/ocorrencias')).json();
    assert.equal(listAntes.ocorrencias.length, 1);

    const resLimpar = await (await cliente.fetchApi('/api/ocorrencias/limpar', { method: 'POST' })).json();
    assert.equal(resLimpar.ok, true);

    const listDepois = await (await cliente.fetchApi('/api/ocorrencias')).json();
    assert.equal(listDepois.ocorrencias.length, 0);

    // Também testa limparOcorrenciasLocais em memória/localStorage
    storageMock.setItem('siga_rotas_ocorrencias_locais_v1', JSON.stringify([{ id: 'local_1' }]));
    cliente.limparOcorrenciasLocais();
    assert.equal(storageMock.getItem('siga_rotas_ocorrencias_locais_v1'), null);

    // WebForms proxy allowlist inclui /api/ocorrencias/limpar
    const ashx = readFileSync(path.join(ROOT, 'webforms', 'ApiProxy.ashx'), 'utf8');
    assert.match(ashx, /"\/api\/ocorrencias\/limpar"/);

    // Todos os módulos ES importados a partir de /app.js devem responder 200 (sem 404 como /public/zip.js)
    const visitados = new Set();
    const fila = ['/app.js', '/sw.js'];
    while (fila.length) {
      const rota = fila.shift();
      if (visitados.has(rota)) continue;
      visitados.add(rota);
      assert.equal(rota.endsWith('.mjs'), false, `Módulo navegador não deve usar extensão .mjs (incompatível com IIS padrão): ${rota}`);
      const r = await fetch(baseUrl + rota);
      assert.equal(r.status, 200, `Recurso estático ausente no servidor: ${rota}`);
      assert.match(r.headers.get('content-type') || '', /javascript/i, `MIME inválido para ${rota}`);
      const codigo = await r.text();
      for (const m of codigo.matchAll(/(?:import\s+(?:[\s\S]*?from\s+)?|import\s*\()['"]([^'"]+)['"]/g)) {
        const spec = m[1];
        if (!spec.startsWith('.')) continue;
        const resolvido = new URL(spec, baseUrl + rota).pathname;
        if (!visitados.has(resolvido)) fila.push(resolvido);
      }
    }
    assert.equal(visitados.has('/campo/pacoteLogs.js'), true);
    assert.equal(visitados.has('/planejamento/vendor/fflate.js'), true);
  });

  it('5. Seleção em 1 clique preserva LineString/MultiLineString completo e não mescla feições COD_LOG 0', async () => {
    const features = [
      {
        type: 'Feature',
        properties: { ID: 10, COD_LOG: 0, NOM_LOGRADOURO: 'RUA NÃO OFICIALIZADA' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [-46.535, -23.665],
            [-46.5346, -23.6648],
            [-46.5342, -23.6651],
            [-46.5338, -23.665],
          ],
        },
      },
      {
        type: 'Feature',
        properties: { ID: 11, COD_LOG: 0, NOM_LOGRADOURO: 'RUA NÃO OFICIALIZADA' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [-46.54, -23.67],
            [-46.539, -23.67],
          ],
        },
      },
      {
        type: 'Feature',
        properties: { ID: 12, COD_LOG: 5510, TPO_LOGRADOURO: 'TRAVESSA', NOM_LOGRADOURO: 'DAS FLORES' },
        geometry: {
          type: 'MultiLineString',
          coordinates: [
            [
              [-46.531, -23.662],
              [-46.5305, -23.662],
              [-46.53, -23.6621],
            ],
            [
              [-46.5305, -23.662],
              [-46.5305, -23.6615],
            ],
          ],
        },
      },
    ];

    // Clique próximo à dobra da feição ID 10 (não mescla com ID 11)
    const sel1 = selecionarFeicaoRuaNoMapa(features, {
      lon: -46.5346,
      lat: -23.66482,
      toleranciaMetros: 45,
    });
    assert.equal(sel1.ok, true);
    assert.equal(sel1.featureId, 10);
    assert.equal(sel1.codLog, 0);
    assert.equal(sel1.naoOficialCartografia, true);
    assert.equal(sel1.geometry.type, 'LineString');
    assert.equal(sel1.totalVertices, 4);

    const reg1 = criarRegistroRuaNaoOficial({
      nome: 'Viela Curva da Ponte',
      geometria: sel1.geometry,
      featureIdOrigem: sel1.featureId,
      codLogOrigem: sel1.codLog,
    });
    assert.equal(reg1.ok, true);
    assert.equal(contarVerticesGeometria(reg1.registro.geometria), 4);

    // Clique sobre MultiLineString (ID 12) preserva todas as partes e vértices
    const sel2 = selecionarFeicaoRuaNoMapa(features, {
      lon: -46.5305,
      lat: -23.6617,
      toleranciaMetros: 45,
    });
    assert.equal(sel2.ok, true);
    assert.equal(sel2.featureId, 12);
    assert.equal(sel2.naoOficialCartografia, false);
    assert.equal(sel2.geometry.type, 'MultiLineString');
    assert.equal(sel2.totalVertices, 5);
    assert.match(sel2.logradouro, /DAS FLORES/);

    const reg2 = criarRegistroRuaNaoOficial({
      nome: 'Travessa das Flores (trecho local)',
      geometria: sel2.geometry,
      featureIdOrigem: sel2.featureId,
      codLogOrigem: sel2.codLog,
    });
    assert.equal(reg2.ok, true);
    assert.equal(reg2.registro.geometria.type, 'MultiLineString');
    assert.equal(contarVerticesGeometria(reg2.registro.geometria), 5);

    const gj = exportarRuasNaoOficiaisGeoJson([reg1.registro, reg2.registro]);
    assert.equal(gj.features[0].geometry.coordinates.length, 4);
    assert.equal(gj.features[1].geometry.type, 'MultiLineString');
    assert.equal(contarVerticesGeometria(gj.features[1].geometry), 5);

    const fakeIdb = criarFakeIndexedDB();
    const driver = criarDriverIndexedDB({ indexedDB: fakeIdb, nomeBanco: 'siga-multiline-idb' });
    await driver.putRuaNaoOficial(reg2.registro);
    const listadas = await driver.listRuasNaoOficiais();
    assert.equal(listadas.length, 1);
    assert.equal(listadas[0].geometria.type, 'MultiLineString');
    assert.equal(contarVerticesGeometria(listadas[0].geometria), 5);

    // Clique fora de qualquer eixo (> 45 m)
    const longe = selecionarFeicaoRuaNoMapa(features, {
      lon: -46.58,
      lat: -23.72,
      toleranciaMetros: 45,
    });
    assert.equal(longe.ok, false);
  });
});
