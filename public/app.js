/* ==========================================================================
   Aplicação de roteamento viário de Santo André (a pé)
   --------------------------------------------------------------------------
   Interface em OpenLayers. Todo o cálculo de rota acontece no backend
   (o GeoServer não envia cabeçalhos CORS, portanto o navegador não pode
   consultar o WFS diretamente) — ver README, seção "Arquitetura".

   O script é um módulo ESM porque a gestão da lista de pontos (rótulos A, B,
   C, …, inserção, remoção e reordenação) vive em `core/pontoTrajeto.js`,
   isomórfico e coberto por testes. O navegador importa esse módulo do
   servidor (rota `/core/*.js`); nenhuma regra de negócio fica aqui.
   ========================================================================== */

import {
  adicionarPonto,
  removerPonto,
  atualizarPonto,
  moverPonto,
  moverPontoPara,
  rotularPontos,
  podeCalcular,
  contarParadas,
  sequenciaRotulos,
  TIPOS,
  STATUS,
} from '../core/pontoTrajeto.js';
import { resumoRota } from './resumoRota.js';
import { criarRevisoesEndereco } from './revisoesEndereco.js';
import {
  criarListaCircuito,
  opcoesCalculoCircuito,
  papelPontoCircuito,
  assinaturaPlanejador,
  resolverPontoNoMapa,
} from './planejamentoCircuito.js';
import { coresDosTrechos } from '../core/coresTrechos.js';
import { criarInterfaceNavegacao } from './navegacaoUI.js';
import { exportarRotaGpxWeb } from './exportarGpxWeb.js';
import {
  CAMADA_PADRAO,
  CAMADA_SATELITE,
  CAMADAS_BASE,
  normalizarCamadaBase,
  lerPreferenciaCamadaSync,
  salvarPreferenciaCamadaSync,
  criarMonitorSatelite,
} from './camadaBase.js';
import { criarClienteRede } from './clienteRede.js';
import { criarServicoCampoWeb } from './campoWebService.js';
import { TIPO_OBSERVACAO_CATALOGO } from '../campo/modeloCampo.js';
import {
  CATEGORIAS_OCORRENCIA,
  CLASSIFICACAO_META,
  CLASSIFICACOES,
  ESCOPOS_GEOMETRIA_OCORRENCIA,
} from '../ocorrencias/catalogo.js';
import {
  ehOcorrenciaPontual,
  exportarOcorrenciasGeoJson,
} from '../ocorrencias/regras.js';
import {
  criarLoggerSistema,
  limparUrlParaLog,
} from '../campo/loggerSistema.js';
import {
  calcularExtensaoLinhaMetros,
  contarVerticesGeometria,
  criarRegistroRuaNaoOficial,
  exportarRuasNaoOficiaisGeoJson,
  normalizarGeometriaRua,
  selecionarFeicaoRuaNoMapa,
} from '../campo/ruasNaoOficiais.js';
import { montarPacoteDiagnosticoLogs } from '../campo/pacoteLogs.js';
import {
  PERIODOS_PLANEJAMENTO,
  STATUS_VISITA,
  STATUS_VISITA_META,
  calcularTempoTranscorrido,
  criarPeriodoPlanejamento,
  formatarDataPtBr,
  normalizarPeriodoPlanejamento,
  normalizarStatusVisita,
} from '../planejamento/modeloVisitas.js';
import {
  exportarPlanilhaVisitasXlsx,
  gerarModeloPlanilhaVisitasXlsx,
} from '../planejamento/xlsxCodec.js';
import {
  confirmarImportacaoPlanilha,
  importarPlanilhaVisitas,
} from '../planejamento/importadorExcel.js';
import {
  adicionarPacienteAoPlanejamento,
  atualizarStatusVisita,
  definirCapacidadePlanejamento,
  descreverDetalhesVisita,
  formatarNomePessoa,
  obterVisitasPlanejadasOrdenadas,
  pesquisarPacientesPlanejamento,
  planejarVisitasPeriodo,
  recomendarVisitasParaPlanejamento,
  recusarRecomendacao,
  removerPacienteDoPlanejamento,
  reordenarPacienteNoPlanejamento,
  restaurarRecomendacoesRecusadas,
  substituirPacienteNoPlanejamento,
  sugerirVisitasProximasAoTrajeto,
} from '../planejamento/planejamentoVisitas.js';
import { normalizarPreferencias } from '../ocorrencias/preferencias.js';
import {
  estiloClassificacao,
  formatarDataHoraPtBr,
  formatarDistanciaCurta,
  gerarHtmlOpcoesCategoriasEvitar,
  lerPreferenciasWeb,
  obterDetalhesCategoria,
  obterOuCriarUsuarioIdWeb,
  resumoPreferenciasTexto,
  rotuloStatusOcorrencia,
  rotuloTemporalidade,
  salvarPreferenciasWeb,
  simboloCategoria,
  svgIconeCategoria,
  svgIconeClassificacao,
} from './ocorrenciasUI.js';

(function () {
  'use strict';

  let persistenciaLogsBridge = { carregar: null, salvar: null };
  const logger = criarLoggerSistema({
    plataforma: 'web',
    versaoApp: '1.0.0',
    syncStorage: (() => {
      try {
        return window.localStorage;
      } catch {
        return null;
      }
    })(),
    carregarPersistido: async () =>
      persistenciaLogsBridge.carregar ? persistenciaLogsBridge.carregar() : [],
    salvarPersistido: async (logs) => {
      if (persistenciaLogsBridge.salvar) await persistenciaLogsBridge.salvar(logs);
    },
  });

  window.addEventListener('error', (ev) => {
    logger.error('sistema', 'erro_global', ev?.message || 'Erro inesperado no navegador.', ev?.error || ev?.message, {
      arquivo: ev?.filename ? limparUrlParaLog(ev.filename) : null,
      linha: ev?.lineno || null,
    });
  });
  window.addEventListener('unhandledrejection', (ev) => {
    logger.error('sistema', 'promise_rejeitada', 'Promessa não tratada no navegador.', ev?.reason || 'Rejeição desconhecida');
  });
  window.addEventListener('pagehide', () => {
    void logger.flush();
  });

  // Adaptador Servidor / WebForms-IIS: preserva todas as chamadas fetch('/api/...')
  // transparentemente — usa o backend Node quando disponível ou executa o motor
  // puro (core/) com o snapshot local quando aberto em iframe estático no IIS.
  const clienteRede = criarClienteRede();
  const fetch = async (url, init) => {
    const t0 = Date.now();
    try {
      const res = await clienteRede.fetchApi(url, init);
      if (res && !res.ok && res.status >= 500) {
        logger.error('rede', 'http_erro_servidor', `Resposta HTTP ${res.status}`, null, {
          endpoint: limparUrlParaLog(url),
          metodo: init?.method || 'GET',
          status: res.status,
          duracaoMs: Date.now() - t0,
        });
      } else if (res && !res.ok && res.status >= 400 && res.status !== 404) {
        logger.warn('rede', 'http_aviso_cliente', `Resposta HTTP ${res.status}`, {
          endpoint: limparUrlParaLog(url),
          metodo: init?.method || 'GET',
          status: res.status,
          duracaoMs: Date.now() - t0,
        });
      }
      return res;
    } catch (err) {
      logger.error('rede', 'falha_requisicao', 'Falha de rede na requisição HTTP.', err, {
        endpoint: limparUrlParaLog(url),
        metodo: init?.method || 'GET',
        duracaoMs: Date.now() - t0,
      });
      throw err;
    }
  };

  const ol = window.ol;
  const appEl = document.querySelector('.app');
  const setSheetState = (next) => {
    if (!appEl) return;
    const norm = next === 'collapsed' || next === 'expanded' ? next : 'mid';
    appEl.dataset.sheetState = norm;
  };
  const ehViewportMovel = () => typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 900px)').matches;
  const obterInsetInferiorMapa = () => {
    if (!ehViewportMovel() || !appEl) return 0;
    const st = appEl.dataset.sheetState || 'mid';
    if (st === 'collapsed') return 80;
    if (st === 'expanded') return Math.round(window.innerHeight * 0.45);
    return Math.round(window.innerHeight * 0.48);
  };

  /** Aplica alfa a uma cor hexadecimal (usada no destaque da navegação). */
  function corComAlfa(hex, alfa) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return 'rgba(' + ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ', ' + alfa + ')';
  }

  /* ─────────────── Estado ─────────────── */

  const state = {
    picking: null, // id do ponto que está sendo selecionado no mapa
    networkLoaded: false,
    lastRoute: null,
    // última rota calculada (resposta da API) — é o que a navegação
    // ativa usa como plano; null quando não há rota
    rotaAtual: null,
    // planejamento original preservado mesmo após recálculo de desvio na navegação
    rotaPlanejadaOriginal: null,
    // idCliente da execução GPS real ativa ou recém-encerrada para exportação
    idRotaGpsAtual: null,
    // lista de pontos do trajeto (origem, paradas, destino)
    lista: criarListaCircuito(),
    // modo da rota: 'otimizada' (menor rota) | 'usuario' (ordem definida)
    modo: 'usuario',
    // Todos os novos planejamentos são circuitos A → paradas → A.
    circuito: true,
    // id do ponto que está sendo arrastado no painel (reordenação)
    arrastandoId: null,
    // a dica de arraste já foi usada nesta sessão (não volta a aparecer)
    dicaArrasteVista: false,
    // trechos desenhados no mapa (um por trecho da rota): cada um pode ser
    // ocultado pelo usuário — é o que resolve os trechos que passam pelo
    // mesmo caminho e ficam sobrepostos
    trechos: [],
    // camada base ativa: 'osm' (padrão OpenStreetMap) | 'satelite' (Esri World Imagery)
    camadaBase: lerPreferenciaCamadaSync(window.localStorage),
    // ocorrências colaborativas & preferências de trajeto
    usuarioId: obterOuCriarUsuarioIdWeb(window.localStorage),
    preferencias: lerPreferenciasWeb(window.localStorage),
    ocorrencias: [],
    mostrarOcorrenciasMapa: true,
    occCategoryFilter: null,
    localizacaoAtual: null,
    pacientesTerritorio: [],
    planoVisitas: null,
    periodoPlanejamento: PERIODOS_PLANEJAMENTO.LIVRE,
    capacidadeVisitas: null,
    filtroStatusVisitas: 'planejadas',
    buscaVisitas: '',
    buscaSubstituicao: '',
    substituindoVisitaId: null,
    visitaDetalheId: null,
    previewImportacaoPlanilha: null,
    rotasDisponiveis: [],
    rotaSelecionadaId: null,
    comparacaoAlternativas: null,
    pickingOccurrence: false,
    pickingRouteObs: false,
    drawingStreet: false,
    networkFeatures: [],
    draftStreetSelection: null,
    draftStreetVertices: [],
    streetSelectionError: '',
    ruasNaoOficiais: [],
    ruaSelecionada: null,
    ocorrenciaSelecionada: null,
    rascunhoOcorrencia: null,
    rascunhoCampoObs: null,
  };

  const revisoesEndereco = criarRevisoesEndereco();
  window.addEventListener('pagehide', () => revisoesEndereco.limpar());

  const $ = (sel) => document.querySelector(sel);

  const els = {
    points: $('#points'),
    legendReturn: $('#legend-return'),
    legendDest: $('#legend-dest'),
    legendTrechos: $('#legend-trechos'),
    legendTrechosLista: $('#legend-trechos-lista'),
    legendCont: $('#legend-cont'),
    legendRestaurar: $('#legend-restaurar'),
    addStop: $('#add-stop'),
    dragHint: $('#drag-hint'),
    calc: $('#calc'),
    calcOptimized: $('#calc-optimized'),
    clear: $('#clear'),
    resultBlock: $('#result-block'),
    distanceValue: $('#distance-value'),
    distanceUnit: $('#distance-unit'),
    routeNote: $('#route-note'),
    legs: $('#legs'),
    streets: $('#streets'),
    streetsCount: $('#streets-count'),
    status: $('#status'),
    pickBanner: $('#pick-banner'),
    pickLabel: $('#pick-label'),
    pickCancel: $('#pick-cancel'),
    map: $('#map'),
    basemapSwitch: $('#basemap-switch'),
    basemapNotice: $('#basemap-notice'),
    basemapNoticeText: $('#basemap-notice-text'),
    basemapFallbackBtn: $('#basemap-fallback-btn'),
    startNav: $('#start-nav'),
    exportGpx: $('#export-gpx'),
    exportGpxFeedback: $('#export-gpx-feedback'),
    prefsSummaryText: $('#prefs-summary-text'),
    prefsEvitarList: $('#prefs-evitar-list'),
    btnNovaOcorrencia: $('#btn-nova-ocorrencia'),
    occMenuWrap: $('#occ-menu-wrap'),
    occMenuBtn: $('#occ-menu-btn'),
    occPopover: $('#occ-popover'),
    occMapToggle: $('#occ-map-toggle'),
    occToggleStatus: $('#occ-toggle-status'),
    occMapAdd: $('#occ-map-add'),
    occCatFilters: $('#occ-cat-filters'),
    occCount: $('#occ-count'),
    currentLocationBtn: $('#current-location-btn'),
    legendToggleBtn: $('#legend-toggle-btn'),
    legendBox: $('#legend-box'),
    legendAlt: $('#legend-alt'),
    legendVisits: $('#legend-visits'),
    sheetHandle: $('#sheet-handle'),
    sheetSummaryBtn: $('#sheet-summary-btn'),
    sheetSummaryText: $('#sheet-summary-text'),
    sheetSummaryBadge: $('#sheet-summary-badge'),
    sheetCollapseBtn: $('#sheet-collapse-btn'),
    sheetExpandBtn: $('#sheet-expand-btn'),
    visitPacientesCount: $('#visit-pacientes-count'),
    visitSummaryBadge: $('#visit-summary-badge'),
    visitCapacityInput: $('#visit-capacity-input'),
    visitCapacityMeta: $('#visit-capacity-meta'),
    visitImportBtn: $('#visit-import-btn'),
    visitTemplateBtn: $('#visit-template-btn'),
    visitFileInput: $('#visit-file-input'),
    visitExportActions: $('#visit-export-actions'),
    visitExportFullBtn: $('#visit-export-full-btn'),
    visitExportPendingBtn: $('#visit-export-pending-btn'),
    visitPlanActions: $('#visit-plan-actions'),
    visitPlanBtn: $('#visit-plan-btn'),
    visitApplyRouteBtn: $('#visit-apply-route-btn'),
    visitSearchWrap: $('#visit-search-wrap'),
    visitSearchInput: $('#visit-search-input'),
    visitSearchResults: $('#visit-search-results'),
    visitReplaceBanner: $('#visit-replace-banner'),
    visitFeedback: $('#visit-feedback'),
    visitSuggestionsBox: $('#visit-suggestions-box'),
    visitStatusFilters: $('#visit-status-filters'),
    visitList: $('#visit-list'),
    visitRecommendationsBox: $('#visit-recommendations-box'),
    visitClearBtn: $('#visit-clear-btn'),
    visitImportModal: $('#visit-import-modal'),
    visitImportArquivo: $('#visit-import-arquivo'),
    visitImportStats: $('#visit-import-stats'),
    visitImportPreviewLista: $('#visit-import-preview-lista'),
    visitImportAvisos: $('#visit-import-avisos'),
    visitImportFechar: $('#visit-import-fechar'),
    visitImportCancelar: $('#visit-import-cancelar'),
    visitImportConfirmar: $('#visit-import-confirmar'),
    visitDetailModal: $('#visit-detail-modal'),
    visitDetailTitulo: $('#visit-detail-titulo'),
    visitDetailSubtitulo: $('#visit-detail-subtitulo'),
    visitDetailInfo: $('#visit-detail-info'),
    visitDetailFechar: $('#visit-detail-fechar'),
    visitDetailRealizada: $('#visit-detail-realizada'),
    visitDetailNaoRealizada: $('#visit-detail-nao-realizada'),
    routeAlternatives: $('#route-alternatives'),
    routeOccurrences: $('#route-occurrences'),
    occModal: $('#occ-modal'),
    occModalFechar: $('#occ-modal-fechar'),
    occModalCancelar: $('#occ-modal-cancelar'),
    occForm: $('#occ-form'),
    occSegVia: $('#occ-seg-via'),
    occSegMeta: $('#occ-seg-meta'),
    occPickPointBtn: $('#occ-pick-point-btn'),
    occSegSelectWrap: $('#occ-seg-select-wrap'),
    occSegSelect: $('#occ-seg-select'),
    occCats: $('#occ-cats'),
    occClassifs: $('#occ-classifs'),
    occDesc: $('#occ-desc'),
    occFormErro: $('#occ-form-erro'),
    occModalSalvar: $('#occ-modal-salvar'),
    occDetailModal: $('#occ-detail-modal'),
    occDetailFechar: $('#occ-detail-fechar'),
    occDetailClassif: $('#occ-detail-classif'),
    occDetailTitulo: $('#occ-detail-titulo'),
    occDetailVia: $('#occ-detail-via'),
    occDetailDesc: $('#occ-detail-desc'),
    occDetailStats: $('#occ-detail-stats'),
    occDetailMsg: $('#occ-detail-msg'),
    occActConfirmar: $('#occ-act-confirmar'),
    occActResolver: $('#occ-act-resolver'),
    occActContestar: $('#occ-act-contestar'),
    streetDrawBtn: $('#street-draw-btn'),
    streetDrawBanner: $('#street-draw-banner'),
    streetDrawStatus: $('#street-draw-status'),
    streetDrawCancel: $('#street-draw-cancel'),
    streetModal: $('#street-modal'),
    streetModalFechar: $('#street-modal-fechar'),
    streetModalReselect: $('#street-modal-reselect'),
    streetModalCancelar: $('#street-modal-cancelar'),
    streetForm: $('#street-form'),
    streetMetaInfo: $('#street-meta-info'),
    streetMetaSub: $('#street-meta-sub'),
    streetNomeInput: $('#street-nome-input'),
    streetObsInput: $('#street-obs-input'),
    streetFormErro: $('#street-form-erro'),
    streetModalSalvar: $('#street-modal-salvar'),
    streetDetailModal: $('#street-detail-modal'),
    streetDetailFechar: $('#street-detail-fechar'),
    streetDetailTitulo: $('#street-detail-titulo'),
    streetDetailMeta: $('#street-detail-meta'),
    streetDetailObs: $('#street-detail-obs'),
    streetDetailExport: $('#street-detail-export'),
    streetDetailDelete: $('#street-detail-delete'),
    ruasBox: $('#ruas-nao-oficiais-box'),
    ruasCount: $('#ruas-nao-oficiais-count'),
    ruasLista: $('#ruas-nao-oficiais-lista'),
    ruasExportGeoJsonBtn: $('#ruas-export-geojson-btn'),
    logsBox: $('#logs-sistema-box'),
    logsCount: $('#logs-sistema-count'),
    logsResumo: $('#logs-sistema-resumo'),
    logsExportZipBtn: $('#logs-export-zip-btn'),
    logsExportFeedback: $('#logs-export-feedback'),
    campoSyncPill: $('#campo-sync-pill'),
    campoSyncTexto: $('#campo-sync-texto'),
    campoSyncRetry: $('#campo-sync-retry'),
    campoGpsRecovery: $('#campo-gps-recovery'),
    campoGpsRecoveryTxt: $('#campo-gps-recovery-txt'),
    campoGpsFinalizar: $('#campo-gps-finalizar'),
    campoGpsDescartar: $('#campo-gps-descartar'),
    campoRotasBox: $('#campo-rotas-box'),
    campoRotasCount: $('#campo-rotas-count'),
    campoRotasLista: $('#campo-rotas-lista'),
    campoLimparDadosLocais: $('#campo-limpar-dados-locais'),
    saveRouteOffline: $('#save-route-offline'),
    saveRouteOfflineFeedback: $('#save-route-offline-feedback'),
    addRouteObs: $('#add-route-obs'),
    routeCampoObs: $('#route-campo-obs'),
    navAddObs: $('#nav-add-obs'),
    campoObsModal: $('#campo-obs-modal'),
    campoObsModalTitulo: $('#campo-obs-modal-titulo'),
    campoObsFechar: $('#campo-obs-fechar'),
    campoObsForm: $('#campo-obs-form'),
    campoObsRotaLabel: $('#campo-obs-rota-label'),
    campoObsCoordLabel: $('#campo-obs-coord-label'),
    campoObsTipo: $('#campo-obs-tipo'),
    campoObsDesc: $('#campo-obs-desc'),
    campoObsErro: $('#campo-obs-erro'),
    campoObsCancelar: $('#campo-obs-cancelar'),
    campoObsSalvar: $('#campo-obs-salvar'),
    campoConfirmModal: $('#campo-confirm-modal'),
    campoConfirmTitulo: $('#campo-confirm-titulo'),
    campoConfirmFechar: $('#campo-confirm-fechar'),
    campoConfirmMensagem: $('#campo-confirm-mensagem'),
    campoConfirmLista: $('#campo-confirm-lista'),
    campoConfirmAlerta: $('#campo-confirm-alerta'),
    campoConfirmCancelar: $('#campo-confirm-cancelar'),
    campoConfirmOk: $('#campo-confirm-ok'),
  };

  /* ─────────────── Mapa ─────────────── */

  const MAP_VIEW = { center: [-46.4255, -23.7031], zoom: 13 };
  const satDef = CAMADAS_BASE[CAMADA_SATELITE];

  const osmLayer = new ol.layer.Tile({
    // classe aplicada ao container da camada: o CSS aplica um filtro
    // equilibrado ao mapa-base para que a rede viária e a rota ganhem contraste.
    className: 'basemap',
    visible: state.camadaBase === CAMADA_PADRAO,
    zIndex: 0,
    source: new ol.source.OSM({
      maxZoom: 19,
      interpolate: true,
    }),
    opacity: 1,
  });

  const satSource = new ol.source.XYZ({
    url: satDef.url,
    maxZoom: satDef.maxZoom,
    interpolate: satDef.interpolate,
    attributions: satDef.atribuicaoHtml,
    attributionsCollapsible: false,
  });

  const satLayer = new ol.layer.Tile({
    className: 'basemap-satellite',
    visible: state.camadaBase === CAMADA_SATELITE,
    zIndex: 0,
    source: satSource,
    opacity: 1,
  });

  const map = new ol.Map({
    target: els.map,
    layers: [osmLayer, satLayer],
    controls: ol.control && ol.control.defaults && typeof ol.control.defaults.defaults === 'function'
      ? ol.control.defaults.defaults({ attribution: false })
      : undefined,
    view: new ol.View({
      center: ol.proj.fromLonLat(MAP_VIEW.center),
      zoom: MAP_VIEW.zoom,
      minZoom: 5,
      maxZoom: 22,
    }),
  });
  new ResizeObserver(() => map.updateSize()).observe(document.querySelector('.map-wrap'));

  function atualizarAvisoSatelite(estadoSat) {
    if (!els.basemapNotice || !els.basemapNoticeText) return;
    const exibir =
      state.camadaBase === CAMADA_SATELITE &&
      (estadoSat.status === 'offline' || estadoSat.status === 'indisponivel') &&
      !!estadoSat.mensagem;
    els.basemapNotice.hidden = !exibir;
    els.basemapNoticeText.textContent = exibir ? estadoSat.mensagem : '';
  }

  const monitorSatelite = criarMonitorSatelite({
    aoMudarEstado: atualizarAvisoSatelite,
  });

  function atualizarBotoesCamadaBase() {
    if (!els.basemapSwitch) return;
    for (const btn of els.basemapSwitch.querySelectorAll('[data-basemap]')) {
      const ativo = btn.dataset.basemap === state.camadaBase;
      btn.setAttribute('aria-pressed', String(ativo));
    }
  }

  function definirCamadaBase(modo, { persistir = true } = {}) {
    const proximo = normalizarCamadaBase(modo);
    state.camadaBase = proximo;
    osmLayer.setVisible(proximo === CAMADA_PADRAO);
    satLayer.setVisible(proximo === CAMADA_SATELITE);
    atualizarBotoesCamadaBase();
    monitorSatelite.definirAtiva(proximo === CAMADA_SATELITE, {
      online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
    });
    if (persistir) {
      salvarPreferenciaCamadaSync(proximo, window.localStorage);
      logger.info('mapa', 'camada_base_alterada', `Mapa base alterado para ${proximo}.`, {
        camada: proximo,
      });
    }
    return proximo;
  }

  if (satSource && typeof satSource.on === 'function') {
    satSource.on('tileloadstart', () => {
      monitorSatelite.aoIniciarTile({
        online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
      });
    });
    satSource.on('tileloadend', () => {
      monitorSatelite.aoCarregarTile();
    });
    satSource.on('tileloaderror', () => {
      monitorSatelite.aoErroTile({
        online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
      });
    });
  }

  window.addEventListener('offline', () => {
    monitorSatelite.aoMudarConexao(false);
  });
  window.addEventListener('online', () => {
    monitorSatelite.aoMudarConexao(true);
    if (state.camadaBase === CAMADA_SATELITE && typeof satSource.refresh === 'function') {
      satSource.refresh();
    }
  });

  if (els.basemapSwitch) {
    els.basemapSwitch.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-basemap]');
      if (!btn) return;
      const selecionado = definirCamadaBase(btn.dataset.basemap, { persistir: true });
      const info = CAMADAS_BASE[selecionado];
      setStatus(`Mapa de fundo alterado para ${info.rotulo} (${info.provedor}).`, 'idle');
    });
  }

  if (els.basemapFallbackBtn) {
    els.basemapFallbackBtn.addEventListener('click', () => {
      definirCamadaBase(CAMADA_PADRAO, { persistir: true });
      setStatus('Mapa padrão (OpenStreetMap) restaurado.', 'idle');
    });
  }

  definirCamadaBase(state.camadaBase, { persistir: false });

  // ── Camada da rede viária ──────────────────────────────────────────────
  //
  // Duas camadas superpostas formam o "traço de rua" (técnica de cartografia
  // urbana): uma CASCA clara e larga por baixo, que separa a rua do mapa-base
  // e cria o halo de legibilidade, e o NÚCLEO escuro e fino por cima, que dá
  // a cor da via.
  const axisSource = new ol.source.Vector({ features: [] });

  const axisCasingSource = new ol.source.Vector({ features: [] });
  const axisCasingLayer = new ol.layer.Vector({
    source: axisCasingSource,
    zIndex: 10,
    declutter: true,
    style: new ol.style.Style({
      stroke: new ol.style.Stroke({
        color: 'rgba(255,255,255,0.9)',
        width: 3.6,
        lineCap: 'round',
        lineJoin: 'round',
      }),
    }),
  });

  const axisLayer = new ol.layer.Vector({
    source: axisSource,
    zIndex: 11,
    declutter: true,
    style: (feature) => {
      // eixos não oficializados (COD_LOG = 0) ganham traço tracejado e cor
      // própria, para que se distingam dos logradouros oficiais
      const naoOficial = Number(feature.get('COD_LOG')) === 0;
      return new ol.style.Style({
        stroke: new ol.style.Stroke({
          color: naoOficial ? '#c2620d' : '#4d5f73',
          width: naoOficial ? 1.7 : 1.8,
          lineCap: 'round',
          lineJoin: 'round',
          lineDash: naoOficial ? [4, 3] : undefined,
        }),
      });
    },
  });

  // ── Camada da rota calculada (separada da rede) ───────────────────────
  const routeSource = new ol.source.Vector({ features: [] });
  const routeLayer = new ol.layer.Vector({
    source: routeSource,
    zIndex: 20,
    // Cada trecho da rota é uma feature própria e tem a **sua cor**
    // (`core/coresTrechos.js`): o halo branco e o contorno escuro são
    // iguais para todos — é o núcleo que assume a cor do trecho, o que
    // mantém a legibilidade sobre o mapa-base claro e deixa claro onde
    // cada trecho começa e termina. O trecho de RETORNO à origem (rota
    // circular) é desenhado tracejado, na cor que lhe cabe.
    style: (feature) => {
      // trecho ocultado pelo usuário: não é desenhado (é o que permite
      // ver um trecho que passava por baixo de outro, sem sobreposição)
      if (feature.get('visivel') === 0) return null;
      const cor = feature.get('cor') || '#ffc233';
      const tracejado = feature.get('retorno') ? [12, 7] : undefined;
      // situação do trecho DURANTE a navegação: 'atual' (o trecho que está
      // sendo percorrido) ou 'percorrido' (já passado). A cor do trecho é
      // sempre a mesma — muda apenas o destaque.
      const situacao = feature.get('situacao') || null;
      const largura = situacao === 'atual' ? 4.8 : 3.6;
      const haloLarg = situacao === 'atual' ? 12 : 9;
      const haloCor =
        situacao === 'percorrido' ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.95)';
      const contornoCor =
        situacao === 'atual' ? 'rgba(23,32,48,0.95)' : 'rgba(23,32,48,0.85)';
      const nucleo = situacao === 'percorrido' ? corComAlfa(cor, 0.32) : cor;
      return [
        // halo externo: destaca a rota sobre a rede e sobre o mapa-base
        new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: haloCor,
            width: haloLarg,
            lineCap: 'round',
            lineJoin: 'round',
            lineDash: tracejado,
          }),
        }),
        // contorno escuro
        new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: contornoCor,
            width: largura + 2.8,
            lineCap: 'round',
            lineJoin: 'round',
            lineDash: tracejado,
          }),
        }),
        // núcleo: a cor do trecho
        new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: nucleo,
            width: largura,
            lineCap: 'round',
            lineJoin: 'round',
            lineDash: tracejado,
          }),
        }),
      ];
    },
  });

  // ── Camada de rota alternativa simultânea (esmaecida) ─────────────────
  const altRouteSource = new ol.source.Vector({ features: [] });
  const altRouteLayer = new ol.layer.Vector({
    source: altRouteSource,
    zIndex: 18,
    style: () => [
      new ol.style.Style({
        stroke: new ol.style.Stroke({
          color: 'rgba(255,255,255,0.75)',
          width: 7.5,
          lineCap: 'round',
          lineJoin: 'round',
        }),
      }),
      new ol.style.Style({
        stroke: new ol.style.Stroke({
          color: 'rgba(71,85,105,0.52)',
          width: 4.5,
          lineCap: 'round',
          lineJoin: 'round',
          lineDash: [10, 6],
        }),
      }),
    ],
  });

  // ── Camada de destaque do trecho ou ponto com ocorrência ──────────────
  const occSegmentHighlightSource = new ol.source.Vector({ features: [] });
  const occSegmentHighlightLayer = new ol.layer.Vector({
    source: occSegmentHighlightSource,
    zIndex: 19,
    style: (feature) => {
      const est = estiloClassificacao(feature.get('classificacao'));
      const tipo = feature.getGeometry()?.getType?.();
      if (tipo === 'Point') {
        return new ol.style.Style({
          image: new ol.style.Circle({
            radius: 17,
            fill: new ol.style.Fill({ color: corComAlfa(est.cor, 0.14) }),
            stroke: new ol.style.Stroke({ color: corComAlfa(est.cor, 0.72), width: 2.5 }),
          }),
        });
      }
      return new ol.style.Style({
        stroke: new ol.style.Stroke({
          color: corComAlfa(est.cor, 0.58),
          width: 8,
          lineCap: 'round',
          lineJoin: 'round',
        }),
      });
    },
  });

  // ── Camada de ruas/passagens não oficiais registradas localmente ───────
  const ruasNaoOficiaisSource = new ol.source.Vector({ features: [] });
  const ruasNaoOficiaisLayer = new ol.layer.Vector({
    source: ruasNaoOficiaisSource,
    zIndex: 17,
    style: (feature, resolution) => {
      const nome = feature.get('nome') || '';
      const estilos = [
        new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: 'rgba(255,255,255,0.92)',
            width: 5.5,
            lineCap: 'round',
            lineJoin: 'round',
          }),
        }),
        new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: '#0d9488',
            width: 3,
            lineCap: 'round',
            lineJoin: 'round',
            lineDash: [8, 5],
          }),
        }),
      ];
      if (nome && resolution < 2.5) {
        estilos.push(
          new ol.style.Style({
            text: new ol.style.Text({
              text: nome,
              placement: 'line',
              font: '600 11px sans-serif',
              fill: new ol.style.Fill({ color: '#0f766e' }),
              stroke: new ol.style.Stroke({ color: '#ffffff', width: 3 }),
            }),
          }),
        );
      }
      return estilos;
    },
  });

  // ── Camada temporária de prévia (seleção 1-clique de rua não oficial) ──
  const draftStreetSource = new ol.source.Vector({ features: [] });
  const draftStreetLayer = new ol.layer.Vector({
    source: draftStreetSource,
    zIndex: 28,
    style: (feature) => {
      const tipo = feature.getGeometry()?.getType?.();
      if (tipo === 'Point') {
        return new ol.style.Style({
          image: new ol.style.Circle({
            radius: 5.5,
            fill: new ol.style.Fill({ color: '#0f766e' }),
            stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 }),
          }),
        });
      }
      return [
        new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: 'rgba(6, 182, 212, 0.34)',
            width: 13,
            lineCap: 'round',
            lineJoin: 'round',
          }),
        }),
        new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: '#ffffff',
            width: 7.5,
            lineCap: 'round',
            lineJoin: 'round',
          }),
        }),
        new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: '#0d9488',
            width: 4.5,
            lineCap: 'round',
            lineJoin: 'round',
          }),
        }),
      ];
    },
  });

  // ── Camada dos marcadores (A, B, C, D…) ────────────────────────────────
  const markerSource = new ol.source.Vector({ features: [] });
  const markerLayer = new ol.layer.Vector({
    source: markerSource,
    zIndex: 25,
    style: (feature) => {
      const kind = feature.get('kind'); // 'origem' | 'parada' | 'destino'
      const rotulo = feature.get('rotulo') || '';
      const color =
        kind === TIPOS.ORIGEM || kind === 'origin'
          ? '#2ea043'
          : kind === TIPOS.DESTINO || kind === 'destino'
            ? '#f85149'
            : '#045127';
      return new ol.style.Style({
        image: new ol.style.Circle({
          radius: 10,
          fill: new ol.style.Fill({ color }),
          stroke: new ol.style.Stroke({ color: '#fff', width: 2.5 }),
        }),
        text: new ol.style.Text({
          text: rotulo,
          font: 'bold 12px sans-serif',
          fill: new ol.style.Fill({ color: '#fff' }),
          offsetY: 0,
          offsetX: 0,
        }),
      });
    },
  });

  // ── Camada de ocorrências com clusterização nativa (ol.source.Cluster) ─
  const occSource = new ol.source.Vector({ features: [] });
  const occClusterSource = new ol.source.Cluster({
    distance: 38,
    minDistance: 22,
    source: occSource,
  });
  const occClusterLayer = new ol.layer.Vector({
    source: occClusterSource,
    zIndex: 23,
    visible: state.mostrarOcorrenciasMapa,
    style: (clusterFeature) => {
      const members = clusterFeature.get('features') || [];
      if (!members.length) return null;
      if (members.length === 1) {
        const occ = members[0].get('ocorrencia');
        const est = estiloClassificacao(occ?.classificacao);
        const glyph = simboloCategoria(occ?.categoria);
        const styles = [];
        if (occ?.classificacao === CLASSIFICACOES.EVITA) {
          styles.push(
            new ol.style.Style({
              image: new ol.style.Circle({
                radius: 14,
                stroke: new ol.style.Stroke({ color: 'rgba(220,38,38,0.45)', width: 3 }),
              }),
            }),
          );
        }
        styles.push(
          new ol.style.Style({
            image: new ol.style.Circle({
              radius: 8.5,
              fill: new ol.style.Fill({ color: est.cor }),
              stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 }),
            }),
            text: new ol.style.Text({
              text: glyph,
              font: 'bold 10.5px sans-serif',
              fill: new ol.style.Fill({ color: '#ffffff' }),
            }),
          }),
        );
        return styles;
      }

      // Cluster com múltiplas ocorrências: cor reflete a maior severidade no grupo
      let piorClassif = CLASSIFICACOES.INFORMATIVO;
      for (const m of members) {
        const cl = m.get('ocorrencia')?.classificacao;
        if (cl === CLASSIFICACOES.EVITA) {
          piorClassif = CLASSIFICACOES.EVITA;
          break;
        }
        if (cl === CLASSIFICACOES.PENALIZA) piorClassif = CLASSIFICACOES.PENALIZA;
      }
      const est = estiloClassificacao(piorClassif);
      return new ol.style.Style({
        image: new ol.style.Circle({
          radius: 11,
          fill: new ol.style.Fill({ color: est.cor }),
          stroke: new ol.style.Stroke({ color: '#ffffff', width: 2.2 }),
        }),
        text: new ol.style.Text({
          text: String(members.length),
          font: 'bold 10.5px sans-serif',
          fill: new ol.style.Fill({ color: '#ffffff' }),
        }),
      });
    },
  });

  // ── Camada de trilha GPS real percorrida (nunca substitui a rota calculada) ──
  const gpsTrailSource = new ol.source.Vector({ features: [] });
  const gpsTrailLayer = new ol.layer.Vector({
    source: gpsTrailSource,
    zIndex: 22,
    style: () => [
      new ol.style.Style({
        stroke: new ol.style.Stroke({
          color: 'rgba(255,255,255,0.9)',
          width: 6.5,
          lineCap: 'round',
          lineJoin: 'round',
        }),
      }),
      new ol.style.Style({
        stroke: new ol.style.Stroke({
          color: '#047857',
          width: 3.5,
          lineCap: 'round',
          lineJoin: 'round',
          lineDash: [8, 6],
        }),
      }),
    ],
  });

  // ── Camada de observações vinculadas à rota (SIGA_ROTA_OBSERVACAO) ──
  const routeObsSource = new ol.source.Vector({ features: [] });
  const routeObsLayer = new ol.layer.Vector({
    source: routeObsSource,
    zIndex: 27,
    style: (feature) => {
      const st = feature.get('status');
      const fill = st === 'CONCLUIDA' ? '#15803d' : st === 'REABERTA' ? '#b45309' : '#1d4ed8';
      return new ol.style.Style({
        image: new ol.style.Circle({
          radius: 8.5,
          fill: new ol.style.Fill({ color: fill }),
          stroke: new ol.style.Stroke({ color: '#ffffff', width: 2.2 }),
        }),
        text: new ol.style.Text({
          text: 'O',
          font: 'bold 10px sans-serif',
          fill: new ol.style.Fill({ color: '#ffffff' }),
        }),
      });
    },
  });

  // ── Camada de localização atual (fora de navegação ativa) ──
  const currentLocSource = new ol.source.Vector({ features: [] });
  const currentLocLayer = new ol.layer.Vector({
    source: currentLocSource,
    zIndex: 29,
    style: (feature) => {
      const kind = feature.get('kind');
      if (kind === 'accuracy') {
        return new ol.style.Style({
          fill: new ol.style.Fill({ color: 'rgba(14, 165, 233, 0.14)' }),
          stroke: new ol.style.Stroke({ color: 'rgba(2, 132, 199, 0.48)', width: 1.5 }),
        });
      }
      return [
        new ol.style.Style({
          image: new ol.style.Circle({
            radius: 15,
            fill: new ol.style.Fill({ color: 'rgba(14, 165, 233, 0.24)' }),
          }),
        }),
        new ol.style.Style({
          image: new ol.style.Circle({
            radius: 8.5,
            fill: new ol.style.Fill({ color: '#0ea5e9' }),
            stroke: new ol.style.Stroke({ color: '#ffffff', width: 3 }),
          }),
        }),
      ];
    },
  });

  // ── Camada de visitas planejadas e sugestões próximas (ACS) ──
  const visitSource = new ol.source.Vector({ features: [] });
  const visitLayer = new ol.layer.Vector({
    source: visitSource,
    zIndex: 24,
    style: (feature) => {
      const st = feature.get('status');
      const ehBaseNaoPlanejada =
        feature.get('planejada') === false &&
        st !== STATUS_VISITA.REALIZADA &&
        st !== STATUS_VISITA.NAO_REALIZADA &&
        st !== STATUS_VISITA.OPORTUNISTICA_SUGERIDA;
      const fill = ehBaseNaoPlanejada
        ? '#64748b'
        : st === STATUS_VISITA.OPORTUNISTICA_SUGERIDA
          ? '#7c3aed'
          : st === STATUS_VISITA.REALIZADA
            ? '#15803d'
            : st === STATUS_VISITA.NAO_REALIZADA
              ? '#dc2626'
              : '#0f766e';
      const glyph = ehBaseNaoPlanejada
        ? '•'
        : st === STATUS_VISITA.OPORTUNISTICA_SUGERIDA
          ? '+'
          : st === STATUS_VISITA.REALIZADA
            ? '✓'
            : st === STATUS_VISITA.NAO_REALIZADA
              ? '✕'
              : 'P';
      const radius = ehBaseNaoPlanejada ? 8 : 12;
      const shape = typeof ol.style.RegularShape === 'function'
        ? new ol.style.RegularShape({
            points: 4,
            radius,
            angle: 0,
            fill: new ol.style.Fill({ color: fill }),
            stroke: new ol.style.Stroke({ color: '#ffffff', width: ehBaseNaoPlanejada ? 1.6 : 2.2 }),
          })
        : new ol.style.Circle({
            radius: ehBaseNaoPlanejada ? 7 : 10,
            fill: new ol.style.Fill({ color: fill }),
            stroke: new ol.style.Stroke({ color: '#ffffff', width: ehBaseNaoPlanejada ? 1.6 : 2.2 }),
          });
      return new ol.style.Style({
        zIndex: ehBaseNaoPlanejada ? 1 : 3,
        image: shape,
        text: new ol.style.Text({
          text: glyph,
          font: ehBaseNaoPlanejada ? 'bold 10px sans-serif' : 'bold 11px sans-serif',
          fill: new ol.style.Fill({ color: '#ffffff' }),
        }),
      });
    },
  });

  // a casca fica ABAIXO do núcleo da rede, e ambos abaixo da rota
  map.addLayer(axisCasingLayer);
  map.addLayer(axisLayer);
  map.addLayer(ruasNaoOficiaisLayer);
  map.addLayer(altRouteLayer);
  map.addLayer(occSegmentHighlightLayer);
  map.addLayer(routeLayer);
  map.addLayer(gpsTrailLayer);
  map.addLayer(occClusterLayer);
  map.addLayer(visitLayer);
  map.addLayer(routeObsLayer);
  map.addLayer(draftStreetLayer);
  map.addLayer(currentLocLayer);
  map.addLayer(markerLayer);

  // ── Arrastar os pontos no mapa ──────────────────────────────────────────
  //
  // A interação Translate pega o marcador sob o cursor e devolve a nova
  // posição. Ao soltar, o ponto recebe as coordenadas do lugar (marcado
  // como "movido no mapa") e a rota é recalculada.
  //
  // Detalhes da API do OpenLayers 10.6 (verificados no navegador):
  //   · sem a opção `features`, o Translate move **apenas o marcador
  //     agarrado** — e, com `layers`, só os marcadores podem ser agarrados
  //     (as ruas da rede nunca são movidas pelo usuário);
  //   · a opção `features` (se fosse usada) exigiria uma `ol.Collection` e
  //     moveria o conjunto inteiro de uma vez;
  //   · o evento `translateend` traz `features` como Collection.
  const translate = new ol.interaction.Translate({
    layers: [markerLayer],
    filter: (feature) => feature.get('rotulo') != null,
    hitTolerance: 8,
  });
  map.addInteraction(translate);

  translate.on('translateend', (evt) => {
    const lista = evt.features && evt.features.getArray ? evt.features.getArray() : evt.features;
    const feature = lista[0];
    if (!feature) return;
    const id = feature.getId() || feature.get('id');
    const coord = feature.getGeometry().getCoordinates();
    const lonLat = ol.proj.toLonLat(coord);
    const ponto = state.lista.pontos.find((p) => p.id === id);
    if (!ponto) return;
    revisoesEndereco.invalidar(id);
    const resolvido = resolverPontoNoMapa(lonLat[1], lonLat[0], { acao: 'movido' });
    atualizarPonto(state.lista, id, {
      latitude: resolvido.latitude,
      longitude: resolvido.longitude,
      enderecoDigital: resolvido.enderecoDigital,
      codigoNormalizado: resolvido.codigoNormalizado,
      codigoCompleto: resolvido.codigoCompleto,
      status: resolvido.status,
      origem: resolvido.origem,
      mensagem: resolvido.mensagem,
    });
    renderizarPontos();
    setStatus(
      resolvido.naRegiao
        ? `Ponto ${ponto.rotulo} movido (${resolvido.enderecoDigital}).`
        : `Ponto ${ponto.rotulo} movido fora do Endereço Digital.`,
      resolvido.naRegiao ? 'busy' : 'err',
    );
    // recalcula automaticamente quando o trajeto está completo
    if (podeCalcular(state.lista).ok) calculate();
  });

  /* ─────────────── Utilidades ─────────────── */

  /**
   * Leitor GeoJSON com reprojecao automatica.
   *
   * A API entrega geometrias em EPSG:4326 (lon/lat), mas a view do OpenLayers
   * trabalha em EPSG:3857 (Web Mercator). Sem a reprojecao, as camadas
   * seriam desenhadas na posicao errada (colapsadas perto de 0,0).
   *
   * `ol.geom.Geometry` e uma classe ABSTRATA em OpenLayers 10: instancia-la
   * lanca "Unimplemented abstract method". O leitor GeoJSON escolhe a classe
   * concreta conforme o tipo, resolve os dois problemas de uma vez.
   */
  const geojson = new ol.format.GeoJSON({
    dataProjection: 'EPSG:4326',
    featureProjection: 'EPSG:3857',
  });

  /** Converte uma feature GeoJSON (lon/lat) em feature OpenLayers projetada. */
  function toOlFeature(featureJson) {
    return geojson.readFeature(featureJson, { featureProjection: 'EPSG:3857' });
  }

  /** true se a extensão é válida (no OpenLayers: contém algum ponto). */
  function isEmpty(extent) {
    return !extent || extent.length !== 4 || !isFinite(extent[0]) || !isFinite(extent[2]);
  }

  function setStatus(text, kind) {
    els.status.textContent = text;
    els.status.className = 'status status--' + (kind || 'idle');
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /**
   * Converte um token numérico em número, aceitando vírgula decimal.
   * Devolve null quando o token não é um número.
   */
  function numeroDe(token) {
    const t = String(token).trim().replace(',', '.');
    if (!/^-?\d*\.?\d+$/.test(t)) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }

  /**
   * Interpreta a entrada do usuário como {lon, lat}.
   * Aceita "lon,lat", "lon lat", "lat,lon" (detectado quando o segundo
   * valor é uma latitude e o primeiro uma longitude) e JSON.
   */
  function parseCoords(raw) {
    if (!raw) return null;
    const text = String(raw).trim();
    if (text.startsWith('{')) {
      try {
        const o = JSON.parse(text);
        const lon = Number(o.lon ?? o.longitude ?? o.lng);
        const lat = Number(o.lat ?? o.latitude);
        return Number.isFinite(lon) && Number.isFinite(lat) ? { lon, lat } : null;
      } catch { return null; }
    }

    // Aceita os formatos usuais, inclusive a vírgula decimal brasileira:
    //   "-46,5450 -23,6600"   (vírgula decimal + espaço)
    //   "-46.5450,-23.6600"   (ponto decimal + vírgula separadora)
    //   "-46,5450,-23,6600"   (vírgula decimal nos dois)
    let a = null;
    let b = null;

    // 1) separados por espaço ou ponto-e-vírgula
    const porEspaco = text.split(/[;\s]+/).filter(Boolean);
    if (porEspaco.length === 2) {
      a = numeroDe(porEspaco[0]);
      b = numeroDe(porEspaco[1]);
    }
    // 2) separados por vírgula (ponto decimal)
    if (a === null || b === null) {
      const porVirgula = text.split(/[;,\s]+/).filter(Boolean);
      if (porVirgula.length === 2) {
        a = numeroDe(porVirgula[0]);
        b = numeroDe(porVirgula[1]);
      }
      // 3) vírgula decimal nos dois valores
      if ((a === null || b === null) && porVirgula.length === 4) {
        a = numeroDe(porVirgula[0] + '.' + porVirgula[1]);
        b = numeroDe(porVirgula[2] + '.' + porVirgula[3]);
      }
    }
    if (a === null || b === null) return null;

    // Heurística: se o primeiro valor parece latitude e o segundo longitude,
    // troca a ordem (a latitude de Santo André está entre -23,9 e -23,5).
    if (Math.abs(a) <= 90 && Math.abs(b) > 90) {
      const tmp = a; a = b; b = tmp;
    }
    if (a < -180 || a > 180 || b < -90 || b > 90) return null;
    return { lon: a, lat: b };
  }

  function formatCoord(pt) {
    return pt.lon.toFixed(6) + ', ' + pt.lat.toFixed(6);
  }

  function formatDistance(meters) {
    if (meters < 1000) return { v: Math.round(meters).toLocaleString('pt-BR'), u: 'metros' };
    const km = meters / 1000;
    return { v: km.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), u: 'km' };
  }

  /* ─────────────── Lista de pontos (A, B, C, D…) ─────────────── */

  /** Texto amigável de cada estado de validação do Endereço Digital. */
  const TEXTO_ESTADO = {
    [STATUS.VAZIO]: 'Sem Endereço Digital.',
    [STATUS.MALFORMADO]: 'Endereço Digital malformado.',
    [STATUS.VALIDADO]: 'Código válido — ainda não convertido em coordenadas.',
    [STATUS.CONVERTIDO]: 'Convertido em coordenadas.',
    [STATUS.FORA_DA_AREA]: 'Fora da área atendida pelo protótipo.',
    [STATUS.FALHA]: 'Falha na resolução do endereço.',
    [STATUS.INDISPONIVEL]: 'Serviço de Endereço Digital indisponível.',
    PENDENTE: 'Digitado — clique em “Validar”.',
  };

  /** Classe CSS do estado (cor do aviso). */
  function classeEstado(status) {
    if (status === STATUS.CONVERTIDO) return 'ok';
    if (status === STATUS.VALIDADO || status === 'PENDENTE') return 'idle';
    if (status === STATUS.VAZIO) return 'idle';
    return 'erro';
  }

  /** Cria A, origem e destino fixo do circuito. */
  function inicializarPontos() {
    revisoesEndereco.limpar();
    state.lista = criarListaCircuito();
    state.circuito = true;
    state.modo = 'usuario';
    renderizarPontos();
  }

  /** Desenha a lista de pontos no painel. */
  function renderizarPontos() {
    rotularPontos(state.lista);
    const n = state.lista.pontos.length;

    els.points.innerHTML = state.lista.pontos
      .map((p) => {
        const circuito = state.lista.circuito === true;
        const papel = papelPontoCircuito(p);
        const coord =
          p.latitude != null && p.longitude != null
            ? p.longitude.toFixed(6) + ', ' + p.latitude.toFixed(6)
            : '';
        const remove = p.tipo === TIPOS.PARADA;
        const arrastavel = p.tipo === TIPOS.PARADA;
        return (
          '<div class="point point--' + p.tipo + '" data-id="' + escapeHtml(p.id) + '">' +
          '<div class="point__head">' +
          // a alça é a única parte arrastável: assim o arraste não interfere
          // nos campos de edição nem na interação com o mapa
          '<span class="point__grip' + (arrastavel ? '' : ' point__grip--fixo') + '"' +
          (arrastavel ? ' draggable="true" data-arrastavel="1"' : '') +
          ' role="button" tabindex="' + (arrastavel ? '0' : '-1') + '"' +
          ' aria-label="' +
          (arrastavel
            ? 'Mover a parada ' + escapeHtml(p.rotulo) + ' na ordem do trajeto (arraste ou use as setas e os botões subir e descer)'
            : 'A origem e o destino ficam sempre nas extremidades do trajeto') +
          '"' +
          ' title="' + (arrastavel ? 'Arraste ou use as setas ↑ ↓ para mudar a ordem da rota' : 'Origem e destino ficam sempre nas extremidades') + '"></span>' +
          '<span class="point__badge">' + escapeHtml(p.rotulo) + '</span>' +
          '<span class="point__role">' + escapeHtml(papel) + '</span>' +
          '<span class="point__actions">' +
          '<button type="button" class="mini" data-acao="validar" title="Validar o Endereço Digital e convertê-lo em coordenadas">Validar</button>' +
          '<button type="button" class="mini" data-acao="map" title="Localizar este ponto no mapa" ' +
          (p.latitude != null ? '' : 'disabled') + '>🎯</button>' +
          '<button type="button" class="mini" data-acao="cima" title="Subir na ordem" ' +
          'aria-label="Subir a parada ' + escapeHtml(p.rotulo) + ' na ordem do trajeto" ' +
          (p.tipo === TIPOS.PARADA && p.indice > 1 ? '' : 'disabled') + '>↑</button>' +
          '<button type="button" class="mini" data-acao="baixo" title="Descer na ordem" ' +
          'aria-label="Descer a parada ' + escapeHtml(p.rotulo) + ' na ordem do trajeto" ' +
          (p.tipo === TIPOS.PARADA && p.indice < (circuito ? n - 1 : n - 2) ? '' : 'disabled') + '>↓</button>' +
          (remove ? '<button type="button" class="mini mini--danger" data-acao="remover" title="Remover parada">✕</button>' : '') +
          '</span>' +
          '</div>' +
          '<div class="point__row">' +
          '<input class="point__codigo" type="text" autocomplete="off" spellcheck="false" ' +
          'placeholder="Endereço Digital (ex.: 8FP9+J6)" value="' + escapeHtml(p.enderecoDigital || '') + '" />' +
          '</div>' +
          '<div class="point__estado point__estado--' + classeEstado(p.status) + '">' +
          escapeHtml(p.mensagem || TEXTO_ESTADO[p.status] || '') +
          '</div>' +
          '<div class="point__row">' +
          '<input class="point__coord" type="text" inputmode="decimal" autocomplete="off" ' +
          'placeholder="ou -46,5320 , -23,6635" value="' + escapeHtml(coord) + '" />' +
          '<button type="button" class="pick" data-pick="' + escapeHtml(p.id) + '" title="Selecionar no mapa">🗺</button>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    atualizarMarcadores();
    atualizarDicaArraste();
  }

  /**
   * A dica de arraste só faz sentido quando existe algo para reordenar
   * (duas paradas ou mais) e desaparece depois da primeira reordenação.
   */
  function atualizarDicaArraste() {
    if (!els.dragHint) return;
    const paradas = state.lista.pontos.filter((p) => p.tipo === TIPOS.PARADA).length;
    els.dragHint.hidden = state.dicaArrasteVista || paradas < 2;
  }

  /**
   * Atualiza a legenda conforme o tipo de trajeto: no circuito aparece o
   * "retorno à origem" (tracejado) e some o destino.
   */
  /**
   * Atualiza a legenda:
   *   • "Retorno à origem" só aparece no circuito; "Destino" some nele;
   *   • a lista **Trechos da rota** mostra a correspondência entre cada
   *     trecho, a sua origem, o seu destino e a **sua cor** — é montada a
   *     partir dos trechos da rota calculada e refeita a cada recálculo
   *     (inclusive quando a otimização muda a sequência das paradas).
   */
  function atualizarLegenda(legs) {
    if (!els.legendReturn || !els.legendDest) return;
    els.legendReturn.hidden = !state.circuito;
    els.legendDest.hidden = state.circuito;

    if (!els.legendTrechos || !els.legendTrechosLista) return;
    const lista = Array.isArray(legs) ? legs : [];
    els.legendTrechos.hidden = lista.length === 0;
    if (!lista.length) {
      els.legendTrechosLista.innerHTML = '';
      return;
    }
    const cores = coresDosTrechos(lista);
    els.legendTrechosLista.innerHTML = lista
      .map((leg, i) => {
        const cor = leg.cor || cores[i];
        const marca = leg.retorno
          ? ' <span class="legend__retorno">retorno</span>'
          : '';
        // cada linha é um BOTÃO: clicar oculta (ou mostra) o trecho — é o
        // que resolve os trechos que passam pelo mesmo caminho
        return (
          '<button type="button" class="legend__leg" data-leg="' + i + '" ' +
          'aria-pressed="false" ' +
          'title="Ocultar o trecho ' + escapeHtml(leg.de) + ' → ' + escapeHtml(leg.para) + '">' +
          '<span class="swatch swatch--trecho" style="background:' + cor + '"></span>' +
          '<span class="legend__leg-txt">' + escapeHtml(leg.de) + ' → ' +
          escapeHtml(leg.para) + marca + '</span></button>'
        );
      })
      .join('');
    atualizarEstadoTrechos();
  }

  /* ─────────────── Marcadores ─────────────── */

  /** Mapa id do ponto → feature do marcador ( reaproveitada entre desenhos). */
  const marcadoresPorId = new Map();

  function clearMarkers() {
    markerSource.clear();
    marcadoresPorId.clear();
  }

  function addMarker(pt, kind, rotulo, id) {
    const feature = new ol.Feature({
      geometry: new ol.geom.Point(ol.proj.fromLonLat([pt.lon, pt.lat])),
      kind,
      rotulo,
    });
    feature.setId(id);
    markerSource.addFeature(feature);
    marcadoresPorId.set(id, feature);
    return feature;
  }

  /**
   * Redesenha os marcadores a partir da lista de pontos.
   * As features existentes são **reaproveitadas** (posição e rótulo
   * atualizados), para que a interação de arraste continue válida.
   */
  function atualizarMarcadores() {
    const ativos = new Set();
    for (const p of state.lista.pontos) {
      if (p.latitude == null || p.longitude == null) continue;
      ativos.add(p.id);
      const coords = ol.proj.fromLonLat([p.longitude, p.latitude]);
      const existente = marcadoresPorId.get(p.id);
      if (existente) {
        existente.getGeometry().setCoordinates(coords);
        existente.set('kind', p.tipo);
        existente.set('rotulo', p.rotulo);
      } else {
        addMarker({ lon: p.longitude, lat: p.latitude }, p.tipo, p.rotulo, p.id);
      }
    }
    // remove os marcadores de pontos que sumiram (ou ficaram sem coordenada)
    for (const [id, feature] of [...marcadoresPorId.entries()]) {
      if (ativos.has(id)) continue;
      markerSource.removeFeature(feature);
      marcadoresPorId.delete(id);
    }
  }

  /* ─────────────── Seleção no mapa & Traçado ─────────────── */

  function ehModoSelecaoMapaAtivo() {
    return Boolean(
      state.picking ||
      state.pickingOccurrence ||
      state.pickingRouteObs ||
      state.drawingStreet,
    );
  }

  function atualizarCursorSelecaoMapa() {
    const ativo = ehModoSelecaoMapaAtivo();
    if (els.map) {
      els.map.classList.toggle('map--picking', ativo);
    }
    try {
      const target = map.getTargetElement();
      if (target) {
        target.style.cursor = ativo ? 'crosshair' : '';
      }
    } catch {
      // ignora se mapa ainda não montado
    }
    if (
      !state.picking &&
      !state.pickingOccurrence &&
      !state.pickingRouteObs &&
      els.pickBanner
    ) {
      els.pickBanner.hidden = true;
    }
  }

  function startPicking(id) {
    stopPickingOccurrence();
    stopPickingRouteObs();
    cancelarDesenhoRua();
    state.picking = id;
    const ponto = state.lista.pontos.find((p) => p.id === id);
    els.pickLabel.textContent = ponto ? ponto.rotulo.toLowerCase() : 'ponto';
    els.pickBanner.hidden = false;
    atualizarCursorSelecaoMapa();
    document.querySelectorAll('.pick').forEach((b) => {
      b.classList.toggle('active', b.dataset.pick === id);
    });
    setStatus('Clique no mapa para definir o ponto ' + (ponto ? ponto.rotulo : '') + '.', 'busy');
  }

  function stopPicking() {
    state.picking = null;
    atualizarCursorSelecaoMapa();
    document.querySelectorAll('.pick').forEach((b) => b.classList.remove('active'));
  }

  function startPickingOccurrence() {
    stopPicking();
    stopPickingRouteObs();
    cancelarDesenhoRua();
    fecharDetalheOcorrencia();
    if (els.occPopover) els.occPopover.hidden = true;
    if (els.occMenuBtn) {
      els.occMenuBtn.setAttribute('aria-expanded', 'false');
      els.occMenuBtn.classList.add('is-active');
    }
    if (els.occMapAdd) els.occMapAdd.classList.add('is-picking');
    if (els.occModal) els.occModal.hidden = true;
    if (ehViewportMovel() && appEl?.dataset.sheetState === 'expanded') {
      setSheetState('collapsed');
    }
    state.pickingOccurrence = true;
    els.pickLabel.textContent = 'ponto da ocorrência no mapa';
    els.pickBanner.hidden = false;
    atualizarCursorSelecaoMapa();
    if (els.btnNovaOcorrencia) els.btnNovaOcorrencia.disabled = true;
    setStatus('Clique diretamente no ponto do mapa onde está a ocorrência.', 'busy');
  }

  function stopPickingOccurrence() {
    state.pickingOccurrence = false;
    if (els.occMenuBtn) els.occMenuBtn.classList.remove('is-active');
    if (els.occMapAdd) els.occMapAdd.classList.remove('is-picking');
    atualizarCursorSelecaoMapa();
    if (els.btnNovaOcorrencia) els.btnNovaOcorrencia.disabled = false;
  }

  function startPickingRouteObs() {
    const rotaAtiva = campoWeb.obterRotaParaObservacao();
    if (!rotaAtiva) {
      setStatus('Calcule ou abra uma rota salva antes de registrar observação.', 'err');
      return;
    }
    stopPicking();
    stopPickingOccurrence();
    cancelarDesenhoRua();
    state.pickingRouteObs = true;
    els.pickLabel.textContent = 'ponto da observação na rota';
    els.pickBanner.hidden = false;
    atualizarCursorSelecaoMapa();
    setStatus('Clique no mapa para posicionar a observação vinculada à rota.', 'busy');
  }

  function stopPickingRouteObs() {
    state.pickingRouteObs = false;
    atualizarCursorSelecaoMapa();
  }

  function renderizarRascunhoRuaMapa() {
    draftStreetSource.clear();
    const geom = state.draftStreetSelection?.geometry;
    if (!geom || !Array.isArray(geom.coordinates) || !geom.coordinates.length) return;
    draftStreetSource.addFeature(
      toOlFeature({
        type: 'Feature',
        geometry: geom,
        properties: { preview: true },
      }),
    );
    if (geom.type === 'LineString' && geom.coordinates.length >= 2) {
      draftStreetSource.addFeature(
        new ol.Feature({ geometry: new ol.geom.Point(ol.proj.fromLonLat(geom.coordinates[0])) }),
      );
      draftStreetSource.addFeature(
        new ol.Feature({
          geometry: new ol.geom.Point(ol.proj.fromLonLat(geom.coordinates[geom.coordinates.length - 1])),
        }),
      );
    }
  }

  function atualizarBannerDesenhoRua() {
    if (!els.streetDrawBanner) return;
    const ativo = Boolean(state.drawingStreet);
    els.streetDrawBanner.hidden = !ativo;
    els.streetDrawBanner.classList.toggle('is-error', Boolean(state.streetSelectionError));
    if (els.streetDrawBtn) {
      els.streetDrawBtn.classList.toggle('is-active', ativo);
      els.streetDrawBtn.setAttribute('aria-pressed', ativo ? 'true' : 'false');
    }
    if (!ativo) return;
    if (els.streetDrawStatus) {
      els.streetDrawStatus.textContent =
        state.streetSelectionError ||
        'Adicionar rua: clique diretamente sobre uma rua ou viela no mapa para selecioná-la';
    }
  }

  function iniciarDesenhoRua() {
    stopPicking();
    stopPickingOccurrence();
    stopPickingRouteObs();
    fecharDetalheOcorrencia();
    fecharDetalheRuaNaoOficial();
    if (els.streetModal) els.streetModal.hidden = true;
    if (ehViewportMovel() && appEl?.dataset.sheetState === 'expanded') {
      setSheetState('collapsed');
    }
    state.drawingStreet = true;
    state.draftStreetSelection = null;
    state.draftStreetVertices = [];
    state.streetSelectionError = '';
    renderizarRascunhoRuaMapa();
    atualizarBannerDesenhoRua();
    atualizarCursorSelecaoMapa();
    setStatus('Modo de seleção de rua ativo: clique diretamente sobre uma rua ou viela no mapa.', 'busy');
    logger.info('ruas_nao_oficiais', 'iniciar_selecao', 'Modo de seleção 1-clique de rua não oficial iniciado.');
  }

  function cancelarDesenhoRua() {
    const estavaAtivo = state.drawingStreet || Boolean(state.draftStreetSelection);
    state.drawingStreet = false;
    state.draftStreetSelection = null;
    state.draftStreetVertices = [];
    state.streetSelectionError = '';
    renderizarRascunhoRuaMapa();
    atualizarBannerDesenhoRua();
    atualizarCursorSelecaoMapa();
    if (estavaAtivo) {
      setStatus('Seleção de rua não oficial cancelada.', 'idle');
    }
  }

  function selecionarRuaEm(lon, lat) {
    const res = selecionarFeicaoRuaNoMapa(state.networkFeatures, {
      lon,
      lat,
      zoom: map.getView().getZoom(),
      toleranciaPx: 16,
    });
    if (!res.ok) {
      state.streetSelectionError = res.message;
      atualizarBannerDesenhoRua();
      setStatus(res.message, 'err');
      logger.warn('ruas_nao_oficiais', 'selecao_sem_feicao', res.message);
      return;
    }
    state.streetSelectionError = '';
    state.drawingStreet = false;
    state.draftStreetSelection = res;
    renderizarRascunhoRuaMapa();
    atualizarBannerDesenhoRua();
    atualizarCursorSelecaoMapa();
    const ext = draftStreetSource.getExtent();
    if (!isEmpty(ext)) {
      const insetBottom = ehViewportMovel() ? Math.round(window.innerHeight * 0.44) : 60;
      map.getView().fit(ext, {
        padding: [64, 48, insetBottom, 48],
        duration: 380,
        maxZoom: 18,
      });
    }
    abrirModalRuaNaoOficial();
    setStatus(
      `Rua selecionada (${res.totalVertices} pontos do traçado · ${Math.round(res.extensaoMetros)} m). Informe o nome para salvar.`,
      'ok',
    );
  }

  els.pickCancel.addEventListener('click', () => {
    const estavaOcorrencia = state.pickingOccurrence;
    stopPicking();
    stopPickingOccurrence();
    stopPickingRouteObs();
    if (estavaOcorrencia && state.rascunhoOcorrencia && els.occModal) {
      els.occModal.hidden = false;
      setStatus('Seleção no mapa cancelada.', 'idle');
    }
  });

  if (els.streetDrawBtn) {
    els.streetDrawBtn.addEventListener('click', () => {
      if (state.drawingStreet) cancelarDesenhoRua();
      else iniciarDesenhoRua();
    });
  }
  if (els.streetDrawCancel) els.streetDrawCancel.addEventListener('click', cancelarDesenhoRua);

  map.on('click', async (evt) => {
    if (state.drawingStreet) {
      evt._sigaConsumido = true;
      const lonLat = ol.proj.toLonLat(evt.coordinate);
      selecionarRuaEm(lonLat[0], lonLat[1]);
      return;
    }

    if (state.pickingRouteObs) {
      evt._sigaConsumido = true;
      const lonLat = ol.proj.toLonLat(evt.coordinate);
      stopPickingRouteObs();
      abrirModalCampoObs({ latitude: lonLat[1], longitude: lonLat[0] });
      return;
    }

    if (state.pickingOccurrence) {
      evt._sigaConsumido = true;
      const lonLat = ol.proj.toLonLat(evt.coordinate);
      await concluirSelecaoPontoOcorrencia(lonLat[1], lonLat[0]);
      return;
    }

    if (!state.picking) return;
    evt._sigaConsumido = true;
    const lonLat = ol.proj.toLonLat(evt.coordinate);
    const pt = { lon: lonLat[0], lat: lonLat[1] };
    const ponto = state.lista.pontos.find((p) => p.id === state.picking);
    let resolvido = null;
    if (ponto) {
      revisoesEndereco.invalidar(ponto.id);
      resolvido = resolverPontoNoMapa(pt.lat, pt.lon, { acao: 'selecionado' });
      atualizarPonto(state.lista, ponto.id, {
        latitude: resolvido.latitude,
        longitude: resolvido.longitude,
        status: resolvido.status,
        origem: resolvido.origem,
        mensagem: resolvido.mensagem,
        enderecoDigital: resolvido.enderecoDigital,
        codigoNormalizado: resolvido.codigoNormalizado,
        codigoCompleto: resolvido.codigoCompleto,
      });
      renderizarPontos();
    }
    stopPicking();
    if (resolvido?.naRegiao) {
      setStatus(
        'Ponto ' + (ponto ? ponto.rotulo : '') + ' definido (' + resolvido.enderecoDigital + ').',
        'ok',
      );
    } else if (resolvido) {
      setStatus(resolvido.mensagem, 'err');
    } else {
      setStatus('Ponto definido. Calcule a rota.', 'idle');
    }
  });

  // so conta como "movido pelo usuario" depois do primeiro enquadramento
  // automatico (o moveend inicial do view nao e interacao do usuario).
  let framed = false;
  map.on('moveend', () => {
    if (framed) state.userMoved = true;
  });

  // Clique em marcador/cluster de ocorrência, visita planejada, rua não oficial, rota alternativa ou trecho da rota
  map.on('click', (evt) => {
    if (evt._sigaConsumido || ehModoSelecaoMapaAtivo()) return;

    // 0. Visita / paciente no mapa (planejado, recomendado/base ou sugerido)
    const visitFeat = map.forEachFeatureAtPixel(
      evt.pixel,
      (f) => f,
      { layerFilter: (l) => l === visitLayer, hitTolerance: 10 },
    );
    if (visitFeat && visitFeat.get('visitaId')) {
      abrirModalDetalheVisitaWeb(visitFeat.get('visitaId'));
      return;
    }

    // 1. Ocorrências no mapa (cluster expande ao clicar; item único abre detalhes)
    if (state.mostrarOcorrenciasMapa) {
      const clusterFeat = map.forEachFeatureAtPixel(
        evt.pixel,
        (f) => f,
        { layerFilter: (l) => l === occClusterLayer, hitTolerance: 6 },
      );
      if (clusterFeat) {
        const members = clusterFeat.get('features') || [];
        if (members.length > 1) {
          const coords = members.map((m) => m.getGeometry().getCoordinates());
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          for (const [cx, cy] of coords) {
            if (cx < minX) minX = cx;
            if (cy < minY) minY = cy;
            if (cx > maxX) maxX = cx;
            if (cy > maxY) maxY = cy;
          }
          map.getView().fit([minX, minY, maxX, maxY], {
            padding: [80, 80, 80, 80],
            duration: 400,
            maxZoom: 18,
          });
          return;
        }
        if (members.length === 1) {
          const occ = members[0].get('ocorrencia');
          if (occ) {
            abrirDetalheOcorrencia(occ);
            return;
          }
        }
      }
    }

    // 1.5 Rua / passagem não oficial registrada localmente
    const ruaFeat = map.forEachFeatureAtPixel(
      evt.pixel,
      (f) => f,
      { layerFilter: (l) => l === ruasNaoOficiaisLayer, hitTolerance: 8 },
    );
    if (ruaFeat && ruaFeat.get('ruaId')) {
      const rua = state.ruasNaoOficiais.find((r) => r.id === ruaFeat.get('ruaId'));
      if (rua) {
        abrirDetalheRuaNaoOficial(rua);
        return;
      }
    }

    // 2. Rota alternativa esmaecida: clique direto no mapa alterna a rota ativa
    if (state.rotasDisponiveis.length > 1) {
      const altFeat = map.forEachFeatureAtPixel(
        evt.pixel,
        (f) => f,
        { layerFilter: (l) => l === altRouteLayer, hitTolerance: 6 },
      );
      if (altFeat) {
        const altId = altFeat.get('altRouteId');
        if (altId) {
          selecionarRotaAlternativa(altId);
          return;
        }
      }
    }

    // 3. Clique em um TRECHO da rota principal: oculta/mostra para desambiguar sobreposições
    if (!state.trechos.length) return;
    const feature = map.forEachFeatureAtPixel(
      evt.pixel,
      (f) => f,
      { layerFilter: (l) => l === routeLayer, hitTolerance: 5 },
    );
    if (!feature) return;
    const indice = feature.get('legIndex');
    if (indice == null) return;
    alternarVisibilidadeTrecho(indice);
  });

  map.on('pointermove', (evt) => {
    if (!ehModoSelecaoMapaAtivo()) {
      let clicavel = map.hasFeatureAtPixel(evt.pixel, {
        layerFilter: (l) => l === visitLayer,
        hitTolerance: 10,
      });
      if (!clicavel && state.mostrarOcorrenciasMapa) {
        clicavel = map.hasFeatureAtPixel(evt.pixel, {
          layerFilter: (l) => l === occClusterLayer,
          hitTolerance: 6,
        });
      }
      if (!clicavel) {
        clicavel = map.hasFeatureAtPixel(evt.pixel, {
          layerFilter: (l) => l === ruasNaoOficiaisLayer,
          hitTolerance: 8,
        });
      }
      if (!clicavel && state.rotasDisponiveis.length > 1) {
        clicavel = map.hasFeatureAtPixel(evt.pixel, {
          layerFilter: (l) => l === altRouteLayer,
          hitTolerance: 6,
        });
      }
      if (!clicavel && state.trechos.length) {
        clicavel = map.hasFeatureAtPixel(evt.pixel, {
          layerFilter: (l) => l === routeLayer,
          hitTolerance: 5,
        });
      }
      map.getTargetElement().style.cursor = clicavel ? 'pointer' : '';
      return;
    }
    const lonLat = ol.proj.toLonLat(evt.coordinate);
    map.getTargetElement().style.cursor = 'crosshair';
    els.status.textContent =
      'Clique em ' + lonLat[0].toFixed(5) + ', ' + lonLat[1].toFixed(5);
  });

  /* ─────────────── Carregamento da rede ─────────────── */

  async function loadNetwork() {
    setStatus('Carregando ruas do mapa…', 'busy');
    try {
      const res = await fetch('/api/network');
      const ct = res.headers?.get?.('content-type') || '';
      let data;
      if (typeof res.text === 'function' && (!res.ok || (ct && !/json/i.test(ct)))) {
        const bruto = await res.text();
        try {
          data = JSON.parse(bruto);
        } catch {
          const titulo = bruto.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim();
          throw new Error(
            'A URL ' +
              (res.url || '/api/network') +
              ' respondeu HTTP ' +
              res.status +
              (ct ? ' (' + ct + ')' : '') +
              (titulo ? ' ("' + titulo + '")' : '') +
              ' em vez de JSON.',
          );
        }
      } else {
        data = await res.json();
      }
      if (!res.ok) {
        throw new Error(data?.message || data?.error || ('HTTP ' + res.status));
      }
      const features = (data.features || []).map((f) => ({
        type: 'Feature',
        geometry: f.geometry,
        properties: f.properties,
      }));
      state.networkFeatures = features;
      const feats = features.map(toOlFeature);
      axisSource.addFeatures(feats);
      axisCasingSource.addFeatures(feats);
      state.networkLoaded = true;
      void campoWeb.salvarCacheRede({ type: 'FeatureCollection', features });

      // Enquadra a rede carregada (a camada cobre apenas parte do
      // municipio; um centro fixo deixaria a maior parte fora da tela).
      if (!state.userMoved) {
        const extent = axisSource.getExtent();
        if (!isEmpty(extent)) {
          map.getView().fit(extent, {
            padding: [40, 40, 40, 40],
            duration: 0,
            maxZoom: 15,
          });
          framed = true;
        }
      }

      const meta = data.meta || {};
      const upd = meta.update || {};
      const originMode = meta.originMode || meta.source;
      const quando = upd.lastCheckedAt
        ? new Date(upd.lastCheckedAt).toLocaleTimeString('pt-BR')
        : null;
      const warnings = meta.warnings || [];
      const emFallback = Boolean(meta.fallbackActive || originMode !== 'wfs' || warnings.length);
      loadDiagnostics();
      loadOcorrencias();
      logger.info('mapa', 'rede_carregada', `Rede viária carregada (${features.length} eixos).`, {
        eixos: features.length,
        origem: originMode || 'desconhecida',
        fallback: emFallback,
        warnings: warnings.length ? warnings.slice(0, 3) : undefined,
      });
      if (warnings.length) {
        logger.warn('mapa', 'rede_aviso_carregamento', String(warnings[0]), {
          origem: originMode || 'desconhecida',
        });
      }
      const totalTrechosFmt = features.length.toLocaleString('pt-BR');
      setStatus(
        originMode === 'wfs' && !warnings.length
          ? `Mapa pronto (${totalTrechosFmt} trechos de rua${quando ? `, atualizado às ${quando}` : ''}).`
          : `Mapa carregado com cópia local (${totalTrechosFmt} trechos de rua). Você pode continuar trabalhando normalmente.`,
        emFallback ? 'err' : 'ok',
      );
    } catch (err) {
      logger.warn('mapa', 'rede_falha_servidor', 'Falha ao obter rede do servidor; tentando cache local.', {
        erro: err?.message || String(err),
      });
      try {
        const cache = await campoWeb.carregarCacheRede();
        const cachedFeatures = cache?.featureCollection?.features;
        if (Array.isArray(cachedFeatures) && cachedFeatures.length) {
          axisSource.clear();
          axisCasingSource.clear();
          const feats = cachedFeatures.map(toOlFeature);
          axisSource.addFeatures(feats);
          axisCasingSource.addFeatures(feats);
          state.networkLoaded = true;
          if (!state.userMoved) {
            const extent = axisSource.getExtent();
            if (!isEmpty(extent)) {
              map.getView().fit(extent, {
                padding: [40, 40, 40, 40],
                duration: 0,
                maxZoom: 15,
              });
              framed = true;
            }
          }
          logger.info('mapa', 'rede_carregada_cache', 'Rede viária carregada do cache offline.', {
            eixos: cachedFeatures.length,
          });
          setStatus(
            'Modo offline: usando os dados salvos no dispositivo (' +
              cachedFeatures.length.toLocaleString('pt-BR') +
              ' trechos de rua). Rotas salvas e observações continuam disponíveis.',
            'ok',
          );
          return;
        }
      } catch (cacheErr) {
        logger.error('armazenamento', 'rede_cache_falha', 'Falha ao ler cache local da rede viária.', cacheErr);
      }
      logger.error('mapa', 'rede_carregamento_falha', 'Não foi possível carregar a rede viária.', err);
      setStatus('Não foi possível carregar as ruas do mapa. Verifique sua conexão e tente novamente.', 'err');
    }
  }

  /**
   * Diagnóstico técnico interno (enviado somente para logs do sistema).
   */
  async function loadDiagnostics() {
    try {
      const res = await fetch('/api/diagnostics');
      if (!res.ok) return;
      const d = await res.json();
      window.__app.diagnostico = d;
      logger.info('mapa', 'diagnostico_rede', 'Métricas técnicas do grafo da rede registradas.', {
        nodes: d?.nodes,
        edges: d?.edges,
        crossings: d?.crossings,
        components: d?.components,
        largestComponent: d?.largestComponent,
        buildMs: d?.buildMs,
      });
    } catch (err) {
      logger.warn('mapa', 'diagnostico_falha', 'Não foi possível consultar diagnóstico técnico da rede.', {
        erro: err?.message || String(err),
      });
    }
  }

  /* ─────────────── Ocorrências colaborativas & preferências ─────────────── */

  function atualizarPreferenciasUI() {
    const p = normalizarPreferencias(state.preferencias);
    state.preferencias = p;
    if (els.prefsSummaryText) {
      els.prefsSummaryText.textContent = resumoPreferenciasTexto(p);
    }
    document.querySelectorAll('input[name="prefmodo"]').forEach((r) => {
      r.checked = r.value === p.modo;
    });
    if (els.prefsEvitarList) {
      els.prefsEvitarList.innerHTML = gerarHtmlOpcoesCategoriasEvitar(p);
    }
  }

  function inicializarPreferenciasUI() {
    atualizarPreferenciasUI();
    document.querySelectorAll('input[name="prefmodo"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        state.preferencias = salvarPreferenciasWeb(
          { ...state.preferencias, modo: radio.value },
          window.localStorage,
        );
        atualizarPreferenciasUI();
        if (podeCalcular(state.lista).ok && state.rotaAtual) {
          calculate(state.modo);
        }
      });
    });
    if (els.prefsEvitarList) {
      els.prefsEvitarList.addEventListener('change', () => {
        const selecionadas = [...els.prefsEvitarList.querySelectorAll('input[type="checkbox"]:checked')]
          .map((c) => c.value);
        state.preferencias = salvarPreferenciasWeb(
          { ...state.preferencias, evitarCategorias: selecionadas },
          window.localStorage,
        );
        if (els.prefsSummaryText) {
          els.prefsSummaryText.textContent = resumoPreferenciasTexto(state.preferencias);
        }
        if (podeCalcular(state.lista).ok && state.rotaAtual) {
          calculate(state.modo);
        }
      });
    }
  }

  function filtrarOcorrenciasWeb(lista) {
    const filtro = state.occCategoryFilter;
    if (!filtro) return lista;
    return lista.filter((occ) => {
      if (!occ) return false;
      if (occ.categoria === filtro) return true;
      if (filtro === 'escada' && occ.categoria === 'escadaria') return true;
      return false;
    });
  }

  function renderizarFiltrosCategoriaOcorrencia() {
    if (!els.occCatFilters) return;
    const botoes = [
      { id: '', rotulo: 'Todas', iconHtml: '' },
      ...CATEGORIAS_OCORRENCIA.map((c) => ({
        id: c.id,
        rotulo: c.rotulo,
        iconHtml:
          '<span class="occ-cat-filter__icon" aria-hidden="true">' +
          svgIconeCategoria(c.id, { size: 12 }) +
          '</span>',
      })),
    ];
    els.occCatFilters.innerHTML = botoes
      .map((b) => {
        const ativa = (state.occCategoryFilter || '') === b.id;
        return (
          '<button type="button" class="occ-cat-filter' +
          (ativa ? ' is-active' : '') +
          '" data-occ-cat="' +
          escapeHtml(b.id) +
          '">' +
          b.iconHtml +
          '<span>' + escapeHtml(b.rotulo) + '</span>' +
          '</button>'
        );
      })
      .join('');
  }

  function renderizarOcorrenciasMapa() {
    occSource.clear();
    const todas = Array.isArray(state.ocorrencias) ? state.ocorrencias : [];
    const lista = filtrarOcorrenciasWeb(todas);
    if (els.occCount) els.occCount.textContent = String(lista.length);
    for (const occ of lista) {
      const lat = Number(occ?.localizacao?.latitude);
      const lon = Number(occ?.localizacao?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const feat = new ol.Feature({
        geometry: new ol.geom.Point(ol.proj.fromLonLat([lon, lat])),
        ocorrencia: occ,
      });
      feat.setId(occ.id);
      occSource.addFeature(feat);
    }
    occClusterLayer.setVisible(state.mostrarOcorrenciasMapa);
    renderizarFiltrosCategoriaOcorrencia();
  }

  function destacarSegmentosOcorrencias(lista) {
    occSegmentHighlightSource.clear();
    const items = Array.isArray(lista) ? lista : [];
    if (!items.length) return;
    const eixos = axisSource.getFeatures();

    const vistos = new Set();
    for (const item of items) {
      const occ = item.ocorrencia || item;
      const fid = occ.localizacao?.featureId ?? item.featureId;
      const lat = occ.localizacao?.latitude ?? item.latitude;
      const lon = occ.localizacao?.longitude ?? item.longitude;
      const classif = occ.classificacao || item.classificacao || CLASSIFICACOES.INFORMATIVO;
      const ehPontual = ehOcorrenciaPontual(occ);
      const chave = `${fid || 'pt'}:${ehPontual ? 'P' : 'L'}:${Math.round((lat || 0) * 1e5)}:${Math.round((lon || 0) * 1e5)}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);

      if (ehPontual) {
        if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lon))) {
          occSegmentHighlightSource.addFeature(
            new ol.Feature({
              geometry: new ol.geom.Point(ol.proj.fromLonLat([Number(lon), Number(lat)])),
              classificacao: classif,
            }),
          );
        }
        continue;
      }

      if (
        occ.geometria?.type === 'LineString' &&
        Array.isArray(occ.geometria.coordinates) &&
        occ.geometria.coordinates.length >= 2
      ) {
        occSegmentHighlightSource.addFeature(
          toOlFeature({
            type: 'Feature',
            geometry: occ.geometria,
            properties: { classificacao: classif },
          }),
        );
        continue;
      }

      if (fid == null || !eixos.length) continue;
      const cand = eixos.filter((f) => Number(f.get('ID')) === Number(fid));
      if (!cand.length) continue;
      let melhor = cand[0];
      if (cand.length > 1 && lat != null && lon != null) {
        const alvo = ol.proj.fromLonLat([lon, lat]);
        let bestD = Infinity;
        for (const f of cand) {
          const p = f.getGeometry().getClosestPoint(alvo);
          const d = Math.hypot(p[0] - alvo[0], p[1] - alvo[1]);
          if (d < bestD) {
            bestD = d;
            melhor = f;
          }
        }
      }
      const clone = new ol.Feature({
        geometry: melhor.getGeometry().clone(),
        classificacao: classif,
      });
      occSegmentHighlightSource.addFeature(clone);
    }
  }

  async function loadOcorrencias() {
    try {
      const res = await fetch('/api/ocorrencias');
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok && Array.isArray(data.ocorrencias)) {
        state.ocorrencias = data.ocorrencias;
        renderizarOcorrenciasMapa();
      }
    } catch {
      /* ocorrências são resilientes caso servidor ainda esteja subindo */
    }
  }

  function renderizarOpcoesModalOcorrencia(catSelecionada, classifSelecionada) {
    if (els.occCats) {
      els.occCats.innerHTML = CATEGORIAS_OCORRENCIA.map((c) => {
        const ativa = c.id === catSelecionada ? ' is-active' : '';
        const estiloVar = `--cat-color:${c.cor || '#045127'};--cat-bg:${c.fundo || 'rgba(4,81,39,0.08)'};`;
        return (
          '<button type="button" class="occ-cat-btn' + ativa + '" data-cat="' + c.id + '" style="' + estiloVar + '">' +
          '<span class="occ-cat-btn__icon" aria-hidden="true">' + svgIconeCategoria(c.id, { size: 14 }) + '</span>' +
          '<span class="occ-cat-btn__text">' + escapeHtml(c.rotulo) + '</span>' +
          '</button>'
        );
      }).join('');
    }
    if (els.occClassifs) {
      els.occClassifs.innerHTML = Object.entries(CLASSIFICACAO_META).map(([key, meta]) => {
        const checked = key === classifSelecionada ? ' checked' : '';
        return (
          '<label class="occ-impact-card occ-impact-card--' + key + '">' +
          '<input type="radio" name="occ_classif" value="' + key + '"' + checked + ' />' +
          '<span class="occ-impact-card__icon" aria-hidden="true">' + svgIconeClassificacao(key, { size: 14 }) + '</span>' +
          '<span class="occ-impact-card__body">' +
          '<span class="occ-impact-card__title">' + escapeHtml(meta.rotulo) + '</span>' +
          '<span class="occ-impact-card__desc">' + escapeHtml(meta.resumo) + '</span>' +
          '</span>' +
          '<span class="occ-impact-card__radio" aria-hidden="true"></span>' +
          '</label>'
        );
      }).join('');
    }
  }

  function atualizarBoxLocalizacaoModal() {
    const rasc = state.rascunhoOcorrencia;
    if (!rasc) return;
    const temPonto =
      rasc.principal != null &&
      Number.isFinite(Number(rasc.latitude)) &&
      Number.isFinite(Number(rasc.longitude));

    if (els.occPickPointBtn) {
      els.occPickPointBtn.textContent = temPonto ? 'Alterar ponto no mapa' : 'Selecionar ponto no mapa';
      els.occPickPointBtn.classList.toggle('is-selected', temPonto);
    }

    if (!temPonto) {
      if (els.occSegVia) els.occSegVia.textContent = 'Nenhum ponto selecionado';
      if (els.occSegMeta) {
        els.occSegMeta.textContent =
          'Toque no botão ao lado e clique diretamente no ponto do mapa.';
      }
      if (els.occSegSelectWrap) els.occSegSelectWrap.hidden = true;
      return;
    }

    const principal = rasc.principal;
    if (els.occSegVia) {
      els.occSegVia.textContent = `Ponto selecionado · ${principal.logradouro || 'Via identificada'}`;
    }
    if (els.occSegMeta) {
      els.occSegMeta.textContent =
        `Local marcado (${Number(rasc.latitude).toFixed(5)}, ${Number(rasc.longitude).toFixed(5)}) · a ${principal.distanciaAoEixoM} m da rua` +
        (rasc.temRuasProximas ? ' (há outra rua próxima).' : '.');
    }
    if (els.occSegSelectWrap && els.occSegSelect) {
      if (Array.isArray(rasc.candidatos) && rasc.candidatos.length > 1) {
        els.occSegSelectWrap.hidden = false;
        els.occSegSelect.innerHTML = rasc.candidatos.map((c) => {
          const sel = Number(c.featureId) === Number(principal.featureId) ? ' selected' : '';
          return (
            '<option value="' + c.featureId + '"' + sel + '>' +
            escapeHtml(c.logradouro) + ' (' + c.distanciaAoEixoM + ' m)</option>'
          );
        }).join('');
      } else {
        els.occSegSelectWrap.hidden = true;
        els.occSegSelect.innerHTML = '';
      }
    }

    destacarSegmentosOcorrencias([
      {
        featureId: principal.featureId,
        latitude: rasc.latitude,
        longitude: rasc.longitude,
        classificacao: rasc.classificacao,
        categoria: rasc.categoria,
        escopoGeometria: ESCOPOS_GEOMETRIA_OCORRENCIA.PONTO,
        tipoGeometria: 'Point',
        geometria: {
          type: 'Point',
          coordinates: [Number(rasc.longitude), Number(rasc.latitude)],
        },
      },
    ]);
  }

  function abrirModalNovaOcorrencia() {
    stopPicking();
    stopPickingOccurrence();
    stopPickingRouteObs();
    cancelarDesenhoRua();
    fecharDetalheOcorrencia();
    if (els.occPopover) els.occPopover.hidden = true;
    if (els.occMenuBtn) els.occMenuBtn.setAttribute('aria-expanded', 'false');

    const catPadrao = CATEGORIAS_OCORRENCIA[0];
    state.rascunhoOcorrencia = {
      latitude: null,
      longitude: null,
      candidatos: [],
      principal: null,
      temRuasProximas: false,
      categoria: catPadrao.id,
      classificacao: catPadrao.classificacaoPadrao,
      escopoGeometria: ESCOPOS_GEOMETRIA_OCORRENCIA.PONTO,
    };
    renderizarOpcoesModalOcorrencia(catPadrao.id, catPadrao.classificacaoPadrao);
    document.querySelectorAll('input[name="occ_temp"]').forEach((r) => {
      r.checked = r.value === catPadrao.temporalidadePadrao;
    });
    if (els.occDesc) els.occDesc.value = '';
    if (els.occFormErro) {
      els.occFormErro.hidden = true;
      els.occFormErro.textContent = '';
    }
    atualizarBoxLocalizacaoModal();
    if (els.occModal) els.occModal.hidden = false;
    setStatus('Escolha a categoria, o impacto e selecione o ponto da ocorrência no mapa.', 'idle');
  }

  async function concluirSelecaoPontoOcorrencia(lat, lon) {
    setStatus('Localizando a rua próxima ao ponto marcado…', 'busy');
    try {
      const res = await fetch('/api/ocorrencias/segmento', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latitude: lat, longitude: lon }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.principal) {
        setStatus(
          data?.message || 'Toque diretamente próximo a uma rua no mapa (até 45 m) para marcar a ocorrência.',
          'err',
        );
        return;
      }

      stopPickingOccurrence();
      if (!state.rascunhoOcorrencia) {
        const catPadrao = CATEGORIAS_OCORRENCIA[0];
        state.rascunhoOcorrencia = {
          categoria: catPadrao.id,
          classificacao: catPadrao.classificacaoPadrao,
          escopoGeometria: ESCOPOS_GEOMETRIA_OCORRENCIA.PONTO,
        };
      }
      state.rascunhoOcorrencia.latitude = data.principal.latitude ?? lat;
      state.rascunhoOcorrencia.longitude = data.principal.longitude ?? lon;
      state.rascunhoOcorrencia.candidatos = data.candidatos || [data.principal];
      state.rascunhoOcorrencia.principal = data.principal;
      state.rascunhoOcorrencia.temRuasProximas = !!data.temRuasProximas;
      state.rascunhoOcorrencia.escopoGeometria = ESCOPOS_GEOMETRIA_OCORRENCIA.PONTO;

      if (els.occFormErro) {
        els.occFormErro.hidden = true;
        els.occFormErro.textContent = '';
      }
      atualizarBoxLocalizacaoModal();
      if (els.occModal) els.occModal.hidden = false;
      setStatus('Ponto selecionado em ' + data.principal.logradouro + '. Confirme o registro.', 'ok');
    } catch (err) {
      logger.error('ocorrencias', 'identificar_ponto_falha', 'Falha ao identificar via próxima ao ponto.', err);
      setStatus('Não foi possível identificar a rua próxima a esse ponto. Tente tocar mais perto da rua.', 'err');
    }
  }

  function fecharModalRegistroOcorrencia() {
    stopPickingOccurrence();
    if (els.occModal) els.occModal.hidden = true;
    state.rascunhoOcorrencia = null;
    if (!state.rotaAtual) occSegmentHighlightSource.clear();
    setStatus('Registro de ocorrência cancelado.', 'idle');
  }

  function abrirDetalheOcorrencia(occ) {
    if (!occ || !els.occDetailModal) return;
    state.ocorrenciaSelecionada = occ;
    const cat = obterDetalhesCategoria(occ.categoria);
    const est = estiloClassificacao(occ.classificacao);
    if (els.occDetailClassif) {
      els.occDetailClassif.textContent = est.rotulo;
      els.occDetailClassif.style.background = est.fundo;
      els.occDetailClassif.style.color = est.borda;
      els.occDetailClassif.style.borderColor = est.cor;
    }
    if (els.occDetailTitulo) {
      const catId = cat ? cat.id : occ.categoria;
      const catCor = cat?.cor || est.cor || '#045127';
      const catFundo = cat?.fundo || est.fundo || '#f1f5f9';
      els.occDetailTitulo.innerHTML =
        `<span class="occ-detail__cat-icon" style="color:${catCor};background:${catFundo}" aria-hidden="true">${svgIconeCategoria(catId, { size: 13 })}</span>` +
        `<span>${escapeHtml(cat ? cat.rotulo : occ.categoria)}</span>`;
    }
    if (els.occDetailVia) {
      els.occDetailVia.textContent =
        (occ.localizacao?.logradouro || 'Trecho da rede') +
        ' · ' + rotuloTemporalidade(occ.temporalidade) +
        ' · ' + rotuloStatusOcorrencia(occ.status);
    }
    if (els.occDetailDesc) {
      els.occDetailDesc.textContent = occ.descricao || 'Sem descrição adicional.';
    }
    if (els.occDetailStats) {
      const c = occ.contadores || {};
      els.occDetailStats.textContent =
        'Confirmações: ' + (c.confirmacoes ?? 1) +
        ' · Resolvida: ' + (c.resolvida ?? 0) +
        ' · Contestações: ' + (c.contestacoes ?? 0) +
        ' · Última confirmação: ' + formatarDataHoraPtBr(occ.ultimaConfirmacaoEm || occ.criadoEm);
    }
    if (els.occDetailMsg) {
      els.occDetailMsg.hidden = true;
      els.occDetailMsg.textContent = '';
    }
    els.occDetailModal.hidden = false;
    destacarSegmentosOcorrencias([occ]);
  }

  function fecharDetalheOcorrencia() {
    state.ocorrenciaSelecionada = null;
    if (els.occDetailModal) els.occDetailModal.hidden = true;
  }

  async function enviarInteracaoOcorrencia(tipo) {
    const occ = state.ocorrenciaSelecionada;
    if (!occ) return;
    try {
      const res = await fetch('/api/ocorrencias/interagir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: occ.id,
          tipo,
          usuarioId: state.usuarioId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (els.occDetailMsg) {
          els.occDetailMsg.hidden = false;
          els.occDetailMsg.textContent = data?.message || 'Interação não aplicada.';
        }
        return;
      }
      await loadOcorrencias();
      const atualizada = data.ocorrencia;
      if (atualizada.status === 'resolvida') {
        fecharDetalheOcorrencia();
        setStatus('Ocorrência marcada como resolvida pela comunidade.', 'ok');
      } else {
        abrirDetalheOcorrencia(atualizada);
        if (els.occDetailMsg) {
          els.occDetailMsg.hidden = false;
          els.occDetailMsg.textContent = 'Interação registrada.';
        }
      }
      if (podeCalcular(state.lista).ok && state.rotaAtual) {
        calculate(state.modo);
      }
    } catch (err) {
      if (els.occDetailMsg) {
        els.occDetailMsg.hidden = false;
        els.occDetailMsg.textContent = 'Erro ao enviar interação: ' + err.message;
      }
    }
  }

  function fecharMenuOcorrencias() {
    if (els.occPopover) els.occPopover.hidden = true;
    if (els.occMenuBtn) els.occMenuBtn.setAttribute('aria-expanded', 'false');
  }

  function abrirLegenda() {
    fecharMenuOcorrencias();
    if (els.legendToggleBtn) {
      els.legendToggleBtn.hidden = true;
      els.legendToggleBtn.setAttribute('aria-expanded', 'true');
    }
    if (els.legendBox) els.legendBox.hidden = false;
  }

  function fecharLegenda() {
    if (els.legendBox) els.legendBox.hidden = true;
    if (els.legendToggleBtn) {
      els.legendToggleBtn.hidden = false;
      els.legendToggleBtn.setAttribute('aria-expanded', 'false');
    }
  }

  if (els.btnNovaOcorrencia) {
    els.btnNovaOcorrencia.addEventListener('click', abrirModalNovaOcorrencia);
  }
  if (els.occMenuBtn && els.occPopover) {
    els.occMenuBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const abrir = els.occPopover.hidden;
      if (abrir) fecharLegenda();
      els.occPopover.hidden = !abrir;
      els.occMenuBtn.setAttribute('aria-expanded', String(abrir));
    });
  }
  if (els.occPopover) {
    els.occPopover.addEventListener('click', (ev) => ev.stopPropagation());
  }
  document.addEventListener('click', (ev) => {
    if (els.occPopover && !els.occPopover.hidden && els.occMenuWrap && !els.occMenuWrap.contains(ev.target)) {
      fecharMenuOcorrencias();
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && els.occPopover && !els.occPopover.hidden) {
      fecharMenuOcorrencias();
    }
  });
  if (els.occMapAdd) {
    els.occMapAdd.addEventListener('click', () => {
      fecharMenuOcorrencias();
      abrirModalNovaOcorrencia();
    });
  }
  if (els.occMapToggle) {
    els.occMapToggle.addEventListener('click', () => {
      state.mostrarOcorrenciasMapa = !state.mostrarOcorrenciasMapa;
      els.occMapToggle.setAttribute('aria-pressed', String(state.mostrarOcorrenciasMapa));
      els.occMapToggle.setAttribute('aria-checked', String(state.mostrarOcorrenciasMapa));
      els.occMapToggle.classList.toggle('is-active', state.mostrarOcorrenciasMapa);
      if (els.occToggleStatus) {
        els.occToggleStatus.textContent = state.mostrarOcorrenciasMapa ? 'Ativo' : 'Oculto';
      }
      occClusterLayer.setVisible(state.mostrarOcorrenciasMapa);
    });
  }
  function centralizarNoPontoComInset(lon, lat, minZoom = 17) {
    const view = map.getView();
    const z = Math.max(view.getZoom() || 15, minZoom);
    const olPt = ol.proj.fromLonLat([lon, lat]);
    const inset = obterInsetInferiorMapa();
    let alvo = olPt;
    if (inset > 0 && typeof view.getResolutionForZoom === 'function') {
      const res = view.getResolutionForZoom(z);
      if (Number.isFinite(res)) {
        alvo = [olPt[0], olPt[1] - (inset / 2) * res];
      }
    }
    view.animate({ center: alvo, zoom: z, duration: 450 });
  }

  function atualizarMarcadorLocalizacaoAtual(pos) {
    currentLocSource.clear();
    if (!pos || !Number.isFinite(pos.latitude) || !Number.isFinite(pos.longitude)) return;
    const coord3857 = ol.proj.fromLonLat([pos.longitude, pos.latitude]);
    if (Number.isFinite(pos.precisao) && pos.precisao > 0 && ol.geom && typeof ol.geom.Circle === 'function') {
      const raio3857 = Math.min(350, pos.precisao) / Math.max(0.25, Math.cos((pos.latitude * Math.PI) / 180));
      currentLocSource.addFeature(
        new ol.Feature({
          geometry: new ol.geom.Circle(coord3857, raio3857),
          kind: 'accuracy',
        }),
      );
    }
    currentLocSource.addFeature(
      new ol.Feature({
        geometry: new ol.geom.Point(coord3857),
        kind: 'dot',
      }),
    );
  }

  function solicitarLocalizacaoAtualWeb() {
    fecharMenuOcorrencias();
    if (typeof navigator === 'undefined' || !navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== 'function') {
      logger.warn('gps', 'geolocalizacao_indisponivel', 'Geolocalização não suportada neste navegador.');
      setStatus('Geolocalização não suportada neste navegador ou contexto.', 'err');
      return;
    }
    if (els.currentLocationBtn) {
      els.currentLocationBtn.disabled = true;
      els.currentLocationBtn.classList.add('is-locating');
    }
    setStatus('Obtendo localização GPS atual…', 'busy');
    navigator.geolocation.getCurrentPosition(
      (geo) => {
        if (els.currentLocationBtn) {
          els.currentLocationBtn.disabled = false;
          els.currentLocationBtn.classList.remove('is-locating');
        }
        const latitude = geo?.coords?.latitude;
        const longitude = geo?.coords?.longitude;
        const precisao = geo?.coords?.accuracy ?? null;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          logger.warn('gps', 'posicao_invalida', 'Posição GPS inválida retornada pelo navegador.');
          setStatus('Não foi possível interpretar sua posição GPS.', 'err');
          return;
        }
        state.localizacaoAtual = { latitude, longitude, precisao };
        atualizarMarcadorLocalizacaoAtual(state.localizacaoAtual);
        if (ehViewportMovel() && appEl?.dataset.sheetState === 'expanded') {
          setSheetState('mid');
        }
        centralizarNoPontoComInset(longitude, latitude, 17);
        const precTxt = Number.isFinite(precisao) ? ` (±${Math.round(precisao)} m)` : '';
        logger.info('gps', 'localizacao_obtida', 'Localização atual obtida via GPS.', {
          precisaoM: Number.isFinite(precisao) ? Math.round(precisao) : null,
        });
        setStatus(`Mapa centralizado na sua localização atual${precTxt}.`, 'ok');
      },
      (err) => {
        if (els.currentLocationBtn) {
          els.currentLocationBtn.disabled = false;
          els.currentLocationBtn.classList.remove('is-locating');
        }
        let msg = 'Não foi possível obter sua localização atual.';
        if (err?.code === 1) msg = 'Permissão de localização negada. Libere o acesso ao GPS no navegador.';
        else if (err?.code === 2) msg = 'GPS ou sinal de localização indisponível no momento.';
        else if (err?.code === 3) msg = 'Tempo esgotado ao buscar o sinal GPS atual.';
        logger.error('gps', 'localizacao_erro', msg, err, { code: err?.code ?? null });
        setStatus(msg, 'err');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 },
    );
  }

  if (els.occCatFilters) {
    els.occCatFilters.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-occ-cat]');
      if (!btn) return;
      const cat = btn.dataset.occCat || null;
      state.occCategoryFilter = state.occCategoryFilter === cat ? null : cat;
      renderizarOcorrenciasMapa();
    });
  }

  if (els.currentLocationBtn) {
    els.currentLocationBtn.addEventListener('click', solicitarLocalizacaoAtualWeb);
  }
  if (els.legendToggleBtn) {
    els.legendToggleBtn.addEventListener('click', abrirLegenda);
  }
  if (els.legendBox) {
    els.legendBox.addEventListener('click', (ev) => {
      if (ev.target.closest('button, a, input, summary')) return;
      fecharLegenda();
    });
  }
  if (els.occModalFechar) els.occModalFechar.addEventListener('click', fecharModalRegistroOcorrencia);
  if (els.occModalCancelar) els.occModalCancelar.addEventListener('click', fecharModalRegistroOcorrencia);
  if (els.occDetailFechar) els.occDetailFechar.addEventListener('click', fecharDetalheOcorrencia);

  if (els.occActConfirmar) {
    els.occActConfirmar.addEventListener('click', () => void enviarInteracaoOcorrencia('confirmar'));
  }
  if (els.occActResolver) {
    els.occActResolver.addEventListener('click', () => void enviarInteracaoOcorrencia('resolver'));
  }
  if (els.occActContestar) {
    els.occActContestar.addEventListener('click', () => void enviarInteracaoOcorrencia('contestar'));
  }

  if (els.occSegSelect) {
    els.occSegSelect.addEventListener('change', () => {
      if (!state.rascunhoOcorrencia) return;
      const chosen = state.rascunhoOcorrencia.candidatos.find(
        (c) => Number(c.featureId) === Number(els.occSegSelect.value),
      );
      if (!chosen) return;
      state.rascunhoOcorrencia.principal = chosen;
      atualizarBoxLocalizacaoModal();
    });
  }

  if (els.occPickPointBtn) {
    els.occPickPointBtn.addEventListener('click', () => {
      if (els.occFormErro) {
        els.occFormErro.hidden = true;
        els.occFormErro.textContent = '';
      }
      startPickingOccurrence();
    });
  }

  if (els.occCats) {
    els.occCats.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-cat]');
      if (!btn || !state.rascunhoOcorrencia) return;
      const cat = obterDetalhesCategoria(btn.dataset.cat);
      if (!cat) return;
      state.rascunhoOcorrencia.categoria = cat.id;
      state.rascunhoOcorrencia.classificacao = cat.classificacaoPadrao;
      state.rascunhoOcorrencia.escopoGeometria = ESCOPOS_GEOMETRIA_OCORRENCIA.PONTO;
      renderizarOpcoesModalOcorrencia(cat.id, cat.classificacaoPadrao);
      document.querySelectorAll('input[name="occ_temp"]').forEach((r) => {
        r.checked = r.value === cat.temporalidadePadrao;
      });
      atualizarBoxLocalizacaoModal();
    });
  }

  if (els.occClassifs) {
    els.occClassifs.addEventListener('change', (ev) => {
      if (ev.target.name === 'occ_classif' && state.rascunhoOcorrencia) {
        state.rascunhoOcorrencia.classificacao = ev.target.value;
        atualizarBoxLocalizacaoModal();
      }
    });
  }

  if (els.occForm) {
    els.occForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!state.rascunhoOcorrencia) return;
      const rasc = state.rascunhoOcorrencia;
      if (!rasc.principal || !Number.isFinite(Number(rasc.latitude)) || !Number.isFinite(Number(rasc.longitude))) {
        if (els.occFormErro) {
          els.occFormErro.hidden = false;
          els.occFormErro.textContent = 'Selecione o ponto da ocorrência no mapa (Etapa 4) antes de confirmar.';
        }
        return;
      }
      const classifEl = els.occForm.querySelector('input[name="occ_classif"]:checked');
      const tempEl = els.occForm.querySelector('input[name="occ_temp"]:checked');
      const payload = {
        categoria: rasc.categoria,
        classificacao: classifEl ? classifEl.value : rasc.classificacao,
        temporalidade: tempEl ? tempEl.value : 'temporaria',
        escopoGeometria: ESCOPOS_GEOMETRIA_OCORRENCIA.PONTO,
        tipoGeometria: 'Point',
        descricao: els.occDesc ? els.occDesc.value : '',
        latitude: Number(rasc.latitude),
        longitude: Number(rasc.longitude),
        featureIdPreferido: rasc.principal.featureId,
        pontoFim: null,
        geometria: {
          type: 'Point',
          coordinates: [Number(rasc.longitude), Number(rasc.latitude)],
        },
        segmentosAfetados: null,
        usuarioId: state.usuarioId,
      };
      if (els.occModalSalvar) els.occModalSalvar.disabled = true;
      try {
        const res = await fetch('/api/ocorrencias', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          logger.warn('ocorrencias', 'criar_ocorrencia_validacao', data?.message || 'Erro ao salvar ocorrência.', {
            categoria: payload.categoria,
            escopo: payload.escopoGeometria,
          });
          if (els.occFormErro) {
            els.occFormErro.hidden = false;
            els.occFormErro.textContent = data?.message || 'Não foi possível salvar a ocorrência.';
          }
          return;
        }
        fecharModalRegistroOcorrencia();
        await loadOcorrencias();
        if (data.ocorrencia) abrirDetalheOcorrencia(data.ocorrencia);
        logger.info('ocorrencias', 'ocorrencia_criada', 'Ocorrência pontual registrada no mapa.', {
          id: data.ocorrencia?.id,
          categoria: payload.categoria,
          escopoGeometria: 'ponto',
        });
        setStatus('Ocorrência registrada em ' + (data.ocorrencia?.localizacao?.logradouro || 'trecho da via') + '.', 'ok');
        if (podeCalcular(state.lista).ok && state.rotaAtual) {
          calculate(state.modo);
        }
      } catch (err) {
        logger.error('ocorrencias', 'criar_ocorrencia_falha', 'Falha ao salvar ocorrência.', err);
        if (els.occFormErro) {
          els.occFormErro.hidden = false;
          els.occFormErro.textContent = 'Falha ao salvar: ' + err.message;
        }
      } finally {
        if (els.occModalSalvar) els.occModalSalvar.disabled = false;
      }
    });
  }

  /* ─────────────── Alternativas de rota (estilo Google Maps) ─────────────── */

  function desenharRotasAlternativasEsmaecidas() {
    altRouteSource.clear();
    const naoSelecionadas = state.rotasDisponiveis.filter(
      (r) => r.id !== state.rotaSelecionadaId && r.rota?.geometry,
    );
    if (els.legendAlt) els.legendAlt.hidden = naoSelecionadas.length === 0;
    for (const alt of naoSelecionadas) {
      const feat = toOlFeature({
        type: 'Feature',
        properties: { altRouteId: alt.id, rotulo: alt.rotulo },
        geometry: alt.rota.geometry,
      });
      altRouteSource.addFeature(feat);
    }
  }

  function renderizarOcorrenciasDaRota(opcaoSelecionada, comparacao) {
    if (!els.routeOccurrences) return;
    const lista = Array.isArray(opcaoSelecionada?.ocorrenciasNoTrajeto)
      ? opcaoSelecionada.ocorrenciasNoTrajeto
      : [];
    const evitadas = Array.isArray(opcaoSelecionada?.ocorrenciasEvitadas)
      ? opcaoSelecionada.ocorrenciasEvitadas
      : [];
    const motivoSemAlt =
      state.rotasDisponiveis.length === 1 && comparacao?.motivoSemAlternativa
        ? comparacao.motivoSemAlternativa
        : null;

    if (!lista.length && !evitadas.length && !motivoSemAlt) {
      els.routeOccurrences.hidden = true;
      els.routeOccurrences.innerHTML = '';
      return;
    }

    const blocos = [];
    if (evitadas.length) {
      blocos.push(
        '<div class="route-occ__titulo">Desvios aplicados nesta rota (' + evitadas.length + ')</div>' +
        evitadas.map((o) => {
          const est = estiloClassificacao(o.classificacao);
          return (
            '<button type="button" class="route-occ__item" data-occ-id="' + escapeHtml(o.id) + '">' +
            '<span><span class="route-occ__dot" style="display:inline-block;margin-right:6px;background:' + est.cor + '"></span>' +
            'Evitou: <b>' + escapeHtml(o.categoriaLabel) + '</b>' +
            (o.logradouro ? ' · ' + escapeHtml(o.logradouro) : '') + '</span>' +
            '<span>Ver</span></button>'
          );
        }).join(''),
      );
    }
    if (lista.length) {
      blocos.push(
        '<div class="route-occ__titulo">Ocorrências neste trajeto (' + lista.length + ')</div>' +
        lista.map((o) => {
          const est = estiloClassificacao(o.classificacao);
          return (
            '<button type="button" class="route-occ__item" data-occ-id="' + escapeHtml(o.id) + '">' +
            '<span><span class="route-occ__dot" style="display:inline-block;margin-right:6px;background:' + est.cor + '"></span>' +
            '<b>' + escapeHtml(o.categoriaLabel) + '</b>' +
            (o.logradouro ? ' · ' + escapeHtml(o.logradouro) : '') + '</span>' +
            '<span>Detalhes</span></button>'
          );
        }).join(''),
      );
    }
    if (motivoSemAlt && !evitadas.length && !lista.length) {
      blocos.push('<div class="route-occ__titulo">' + escapeHtml(motivoSemAlt) + '</div>');
    }
    els.routeOccurrences.hidden = false;
    els.routeOccurrences.innerHTML = blocos.join('');
  }

  function renderizarAlternativasRota() {
    if (!els.routeAlternatives) return;
    const rotas = state.rotasDisponiveis;
    if (!rotas.length || (rotas.length === 1 && !rotas[0].ocorrenciasEvitadas?.length && !rotas[0].ocorrenciasNoTrajeto?.length)) {
      els.routeAlternatives.hidden = true;
      els.routeAlternatives.innerHTML = '';
      return;
    }
    els.routeAlternatives.hidden = false;
    els.routeAlternatives.innerHTML = rotas.map((op) => {
      const sel = op.id === state.rotaSelecionadaId ? ' is-selected' : '';
      const deltaTxt =
        op.diferencaMetros > 0
          ? '+' + formatarDistanciaCurta(op.diferencaMetros) + ' em relação à mais curta'
          : rotas.length > 1
            ? 'Menor distância'
            : '';
      return (
        '<button type="button" class="route-alt-card' + sel + '" data-route-id="' + escapeHtml(op.id) + '">' +
        '<div class="route-alt-card__top">' +
        '<span class="route-alt-card__title">' + escapeHtml(op.rotulo) + '</span>' +
        '<span class="route-alt-card__dist">' + escapeHtml(formatarDistanciaCurta(op.distance)) + '</span>' +
        '</div>' +
        (op.motivo ? '<div class="route-alt-card__motivo">' + escapeHtml(op.motivo) + '</div>' : '') +
        (deltaTxt ? '<div class="route-alt-card__delta">' + escapeHtml(deltaTxt) + '</div>' : '') +
        '</button>'
      );
    }).join('');
  }

  function selecionarRotaAlternativa(id, opcoes = {}) {
    const escolha =
      state.rotasDisponiveis.find((r) => r.id === id) || state.rotasDisponiveis[0];
    if (!escolha || !escolha.rota) return;
    state.rotaSelecionadaId = escolha.id;
    renderizarAlternativasRota();
    showRoute(escolha.rota, opcoes);
    desenharRotasAlternativasEsmaecidas();
    renderizarOcorrenciasDaRota(escolha, state.comparacaoAlternativas);

    const todasParaDestaque = [
      ...(escolha.ocorrenciasNoTrajeto || []),
      ...(escolha.ocorrenciasEvitadas || []),
    ];
    destacarSegmentosOcorrencias(
      todasParaDestaque.map((r) => state.ocorrencias.find((o) => o.id === r.id) || r),
    );
    const d = formatDistance(escolha.distance);
    setStatus(escolha.rotulo + ': ' + d.v + ' ' + d.u + '.', 'ok');
  }

  if (els.routeAlternatives) {
    els.routeAlternatives.addEventListener('click', (ev) => {
      const card = ev.target.closest('[data-route-id]');
      if (!card) return;
      selecionarRotaAlternativa(card.dataset.routeId);
    });
  }

  if (els.routeOccurrences) {
    els.routeOccurrences.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-occ-id]');
      if (!btn) return;
      const occ = state.ocorrencias.find((o) => o.id === btn.dataset.occId);
      if (!occ) return;
      abrirDetalheOcorrencia(occ);
      if (occ.localizacao?.longitude != null && occ.localizacao?.latitude != null) {
        map.getView().animate({
          center: ol.proj.fromLonLat([occ.localizacao.longitude, occ.localizacao.latitude]),
          zoom: Math.max(map.getView().getZoom(), 17),
          duration: 450,
        });
      }
    });
  }

  /**
   * Valida e converte o Endereço Digital de um ponto chamando o serviço do
   * servidor (que usa a porta fiel da lógica de CEP Digital). A resposta
   * distingue os estados: vazio, malformado, válido (ainda sem coordenadas),
   * convertido, fora da área, indisponível e falha.
   */
  async function validarEnderecoDigital(id) {
    const ponto = state.lista.pontos.find((p) => p.id === id);
    if (!ponto) return;
    const codigo = (ponto.enderecoDigital || '').trim();
    const token = revisoesEndereco.iniciar(id);
    if (!codigo) {
      atualizarPonto(state.lista, id, {
        status: STATUS.VAZIO,
        mensagem: TEXTO_ESTADO[STATUS.VAZIO],
        latitude: null,
        longitude: null,
      });
      renderizarPontos();
      return;
    }

    setStatus('Validando o Endereço Digital do ponto ' + ponto.rotulo + '…', 'busy');
    try {
      const res = await fetch('/api/endereco-digital?modo=local&codigo=' + encodeURIComponent(codigo));
      const data = await res.json();
      if (!revisoesEndereco.atual(token)) return;
      const patch = {
        status: data.status,
        mensagem: data.mensagem,
        codigoNormalizado: data.codigoNormalizado,
        codigoCompleto: data.codigoCompleto,
      };
      if (data.status === STATUS.CONVERTIDO && data.latitude != null) {
        patch.latitude = data.latitude;
        patch.longitude = data.longitude;
        patch.origem = 'codigo';
        patch.mensagem =
          'Convertido: ' + data.latitude.toFixed(6) + ', ' + data.longitude.toFixed(6) +
          (data.codigoCompleto ? ' (' + data.codigoCompleto + ')' : '');
      } else {
        // falhou: **não** se inventa coordenada — o ponto continua sem posição
        patch.latitude = null;
        patch.longitude = null;
      }
      atualizarPonto(state.lista, id, patch);
      renderizarPontos();
      setStatus(
        data.status === STATUS.CONVERTIDO
          ? 'Endereço Digital do ponto ' + ponto.rotulo + ' convertido.'
          : data.mensagem,
        data.status === STATUS.CONVERTIDO ? 'ok' : 'err',
      );
    } catch (err) {
      if (!revisoesEndereco.atual(token)) return;
      if (typeof logger !== 'undefined') {
        logger?.error?.('endereco', 'resolucao_falha', 'Falha ao consultar Endereço Digital.', err, { ponto: ponto.rotulo });
      }
      atualizarPonto(state.lista, id, {
        status: STATUS.FALHA,
        mensagem: 'Não foi possível validar o endereço agora. Tente novamente.',
        latitude: null,
        longitude: null,
      });
      renderizarPontos();
      setStatus('Falha ao consultar o Endereço Digital. Tente novamente.', 'err');
    }
  }

  /* ─────────────── Cálculo da rota ─────────────── */

  function limparAntesDoCalculo() {
    altRouteSource.clear();
    gpsTrailSource.clear();
    occSegmentHighlightSource.clear();
    state.rotasDisponiveis = [];
    state.rotaSelecionadaId = null;
    state.comparacaoAlternativas = null;
    state.rotaPlanejadaOriginal = null;
    state.idRotaGpsAtual = null;
    if (typeof campoWeb !== 'undefined') {
      campoWeb.limparSessaoGpsEmMemoria();
      campoWeb.definirRotaCalculadaAtiva(null);
    }
    limparFeedbackSaveOffline();
    if (els.legendAlt) els.legendAlt.hidden = true;
    if (els.routeAlternatives) {
      els.routeAlternatives.hidden = true;
      els.routeAlternatives.innerHTML = '';
    }
    if (els.routeOccurrences) {
      els.routeOccurrences.hidden = true;
      els.routeOccurrences.innerHTML = '';
    }
  }

  function aplicarResultadoRota(data) {
    const rotas = Array.isArray(data.rotas) && data.rotas.length
      ? data.rotas
      : [{
          id: 'unica',
          rotulo: 'Rota principal',
          recomendada: true,
          distance: data.distance,
          distanceMeters: data.distanceMeters,
          distanceKm: data.distanceKm,
          diferencaMetros: 0,
          motivo: '',
          ocorrenciasNoTrajeto: [],
          ocorrenciasEvitadas: [],
          violacoesObrigatorias: 0,
          rota: data,
        }];
    state.rotasDisponiveis = rotas;
    state.rotaSelecionadaId = data.rotaSelecionadaId || rotas[0].id;
    state.comparacaoAlternativas = data.comparacaoAlternativas || null;
    if (typeof logger !== 'undefined') {
      logger?.info?.('rotas', 'rota_calculada', `Rota calculada (${rotas.length} opção(ões)).`, {
        opcoes: rotas.length,
        distanciaM: Math.round(Number(rotas[0]?.distanceMeters ?? rotas[0]?.distance ?? 0)),
        modo: state.modo,
      });
    }
    selecionarRotaAlternativa(state.rotaSelecionadaId);
  }

  let revisaoCalculo = 0;
  let assinaturaRota = null;
  async function calculate(modo = 'usuario') {
    state.modo = opcoesCalculoCircuito(modo).modo;
    state.circuito = true;
    state.lista.circuito = true;
    const revisao = ++revisaoCalculo;
    const assinatura = assinaturaPlanejador(state);
    state.rotaAtual = null;
    const verificacao = podeCalcular(state.lista);
    if (!verificacao.ok) {
      showError('Pontos incompletos', verificacao.mensagem);
      setStatus(verificacao.mensagem, 'err');
      return;
    }

    els.calc.disabled = true;
    els.calcOptimized.disabled = true;
    setStatus(state.circuito ? 'Calculando o circuito…' : 'Calculando a rota…', 'busy');
    routeSource.clear();
    if (typeof limparAntesDoCalculo === 'function') limparAntesDoCalculo();

    const pontos = state.lista.pontos.map((p) => ({
      rotulo: p.rotulo,
      latitude: p.latitude,
      longitude: p.longitude,
      enderecoDigital: p.enderecoDigital || null,
    }));

    const payload = {
      pontos,
      ...opcoesCalculoCircuito(modo),
    };
    if (state.preferencias) payload.preferencias = state.preferencias;

    try {
      const res = await fetch('/api/rota-paradas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (revisao !== revisaoCalculo || assinaturaPlanejador(state) !== assinatura) return;

      if (!data.ok) {
        if (typeof logger !== 'undefined') {
          logger?.warn?.('rotas', 'rota_nao_calculada', data.message || 'Rota não calculada.', {
            reason: data.reason || null,
            modo,
            pontos: pontos.length,
          });
        }
        showError(
          reasonTitle(data.reason),
          data.message || 'Não foi possível calcular a rota.',
          data,
        );
        // trecho parcial: desenha o que foi calculado, sem inventar o resto
        if (data.legs && data.legs.length) {
          desenharRota(data);
          atualizarLegenda(data.legs);
        } else {
          atualizarLegenda([]);
        }
        setStatus('Sem rota completa.', 'err');
        return;
      }

      if (typeof aplicarResultadoRota === 'function') {
        aplicarResultadoRota(data);
      } else {
        showRoute(data);
        const d = formatDistance(data.distance);
        setStatus('Rota calculada: ' + d.v + ' ' + d.u + '.', 'ok');
      }
    } catch (err) {
      if (revisao !== revisaoCalculo || assinaturaPlanejador(state) !== assinatura) return;
      if (typeof logger !== 'undefined') {
        logger?.error?.('rotas', 'calculo_rota_falha', 'Falha de comunicação ao calcular rota.', err, {
          modo,
          pontos: pontos.length,
        });
      }
      showError(
        'Não foi possível calcular agora',
        'Houve uma falha ao consultar o serviço de rotas. Verifique sua conexão ou tente novamente em instantes.',
      );
      setStatus('Não foi possível calcular a rota no momento. Tente novamente.', 'err');
    } finally {
      if (revisao === revisaoCalculo) { els.calc.disabled = false; els.calcOptimized.disabled = false; }
    }
  }

  function reasonTitle(reason) {
    switch (reason) {
      case 'COORDENADA_INVALIDA': return 'Coordenadas inválidas';
      case 'FORA_DA_REDE': return 'Ponto distante das ruas mapeadas';
      case 'SEM_CAMINHO': return 'Não foi possível ligar os pontos pelas ruas';
      case 'TRECHO_SEM_CAMINHO': return 'Trecho sem passagem pelas ruas';
      case 'BLOQUEADO_POR_OCORRENCIA': return 'Trajeto bloqueado por ocorrência';
      case 'PONTOS_INSUFICIENTES': return 'Pontos insuficientes';
      case 'PONTO_SEM_COORDENADA': return 'Endereço sem resolver';
      case 'REDE_VAZIA': return 'Mapa de ruas ainda não carregado';
      case 'API_INDISPONIVEL': return 'Serviço de rotas indisponível no momento';
      default: return 'Não foi possível calcular a rota';
    }
  }

  function limparFeedbackGpx() {
    if (!els.exportGpxFeedback) return;
    els.exportGpxFeedback.hidden = true;
    els.exportGpxFeedback.className = 'gpx-feedback';
    els.exportGpxFeedback.textContent = '';
  }

  function mostrarFeedbackGpx(mensagem, tipo) {
    if (!els.exportGpxFeedback) return;
    els.exportGpxFeedback.hidden = false;
    els.exportGpxFeedback.className = 'gpx-feedback gpx-feedback--' + (tipo || 'warn');
    els.exportGpxFeedback.textContent = mensagem;
  }

  function limparFeedbackSaveOffline() {
    if (!els.saveRouteOfflineFeedback) return;
    els.saveRouteOfflineFeedback.hidden = true;
    els.saveRouteOfflineFeedback.className = 'gpx-feedback';
    els.saveRouteOfflineFeedback.textContent = '';
  }

  function mostrarFeedbackSaveOffline(mensagem, tipo) {
    if (!els.saveRouteOfflineFeedback) return;
    els.saveRouteOfflineFeedback.hidden = false;
    els.saveRouteOfflineFeedback.className = 'gpx-feedback gpx-feedback--' + (tipo || 'ok');
    els.saveRouteOfflineFeedback.textContent = mensagem;
  }

  function pedirConfirmacaoCampo({
    titulo = 'Confirmar ação',
    mensagem = '',
    itens = [],
    alerta = '',
    rotuloConfirmar = 'Confirmar',
  } = {}) {
    if (!els.campoConfirmModal) {
      return Promise.resolve(typeof window.confirm === 'function' ? window.confirm(mensagem || titulo) : false);
    }
    return new Promise((resolve) => {
      if (els.campoConfirmTitulo) els.campoConfirmTitulo.textContent = titulo;
      if (els.campoConfirmMensagem) els.campoConfirmMensagem.textContent = mensagem;
      if (els.campoConfirmLista) {
        if (Array.isArray(itens) && itens.length) {
          els.campoConfirmLista.hidden = false;
          els.campoConfirmLista.innerHTML = itens.map((it) => '<li>' + escapeHtml(it) + '</li>').join('');
        } else {
          els.campoConfirmLista.hidden = true;
          els.campoConfirmLista.innerHTML = '';
        }
      }
      if (els.campoConfirmAlerta) {
        if (alerta) {
          els.campoConfirmAlerta.hidden = false;
          els.campoConfirmAlerta.textContent = alerta;
        } else {
          els.campoConfirmAlerta.hidden = true;
          els.campoConfirmAlerta.textContent = '';
        }
      }
      if (els.campoConfirmOk) els.campoConfirmOk.textContent = rotuloConfirmar;
      els.campoConfirmModal.hidden = false;

      const finalizar = (confirmado) => {
        els.campoConfirmModal.hidden = true;
        els.campoConfirmOk?.removeEventListener('click', aoConfirmar);
        els.campoConfirmCancelar?.removeEventListener('click', aoCancelar);
        els.campoConfirmFechar?.removeEventListener('click', aoCancelar);
        els.campoConfirmModal.removeEventListener('click', aoBackdrop);
        resolve(confirmado);
      };
      const aoConfirmar = () => finalizar(true);
      const aoCancelar = () => finalizar(false);
      const aoBackdrop = (ev) => {
        if (ev.target === els.campoConfirmModal) finalizar(false);
      };

      els.campoConfirmOk?.addEventListener('click', aoConfirmar);
      els.campoConfirmCancelar?.addEventListener('click', aoCancelar);
      els.campoConfirmFechar?.addEventListener('click', aoCancelar);
      els.campoConfirmModal.addEventListener('click', aoBackdrop);
    });
  }

  async function exportarGpx() {
    if (navUI?.estado?.ativo) {
      const msg = 'Encerre ou finalize a navegação em andamento antes de exportar o GPX. Os dados da navegação permanecem preservados.';
      mostrarFeedbackGpx(msg, 'err');
      setStatus(msg, 'err');
      return { ok: false, motivo: 'NAVEGACAO_EM_ANDAMENTO', mensagem: msg };
    }

    const rotaAtualValida =
      state.rotaAtual &&
      assinaturaRota === assinaturaPlanejador(state) &&
      state.rotaAtual.ok !== false &&
      !state.rotaAtual.parcial;

    const rotaCalcOriginal =
      state.rotaPlanejadaOriginal?.rota &&
      state.rotaPlanejadaOriginal.rota.ok !== false &&
      !state.rotaPlanejadaOriginal.rota.parcial
        ? state.rotaPlanejadaOriginal.rota
        : (rotaAtualValida ? state.rotaAtual : null);

    let rotaPercorrida = null;
    let pontosGps = [];
    let idGps = state.idRotaGpsAtual;
    try {
      const sessaoGps = typeof campoWeb !== 'undefined' ? campoWeb.obterUltimaExecucaoGpsSessao?.() : null;
      if (sessaoGps?.rota && !sessaoGps.rota.simulado && (!idGps || sessaoGps.rota.idCliente === idGps)) {
        rotaPercorrida = sessaoGps.rota;
        pontosGps = Array.isArray(sessaoGps.pontosGps) ? sessaoGps.pontosGps : [];
        if (!idGps) idGps = sessaoGps.rota.idCliente;
      }
      if (!idGps && rotaCalcOriginal?.idCliente && typeof campoWeb !== 'undefined') {
        const execsGps = await campoWeb.listarRotasSalvas({
          tipoRota: 'GPS',
          incluirSimuladas: false,
          limit: 40,
        });
        const vinculada = execsGps.find(
          (g) => !g.simulado && g.idRotaOrigemCliente === rotaCalcOriginal.idCliente && g.geometry,
        );
        if (vinculada) idGps = vinculada.idCliente;
      }
      if (!rotaPercorrida && idGps && typeof campoWeb !== 'undefined') {
        const regGps = await campoWeb.obterRota(idGps);
        if (regGps && !regGps.simulado) {
          rotaPercorrida = regGps;
          pontosGps = await campoWeb.listarPontosGps(idGps);
        }
      }
    } catch {
      /* mantém apenas os dados disponíveis em memória se leitura local falhar */
    }

    if (!rotaAtualValida && !rotaCalcOriginal && !rotaPercorrida && pontosGps.length < 2) {
      const msg = 'Calcule uma rota completa ou registre um percurso GPS real antes de exportar em GPX.';
      mostrarFeedbackGpx(msg, 'err');
      setStatus(msg, 'err');
      return { ok: false, motivo: 'SEM_ROTA', mensagem: msg };
    }

    if (els.exportGpx) els.exportGpx.disabled = true;
    limparFeedbackGpx();
    setStatus('Preparando exportação GPX…', 'busy');
    try {
      const rotaParaExportar = rotaAtualValida ? state.rotaAtual : null;
      const pontosExportar =
        state.rotaPlanejadaOriginal?.pontos?.length
          ? state.rotaPlanejadaOriginal.pontos
          : state.lista.pontos;
      const res = await exportarRotaGpxWeb(state.rotaAtual && rotaAtualValida ? state.rotaAtual : rotaParaExportar, {
        pontos: pontosExportar,
        rotaCalculadaOriginal: rotaCalcOriginal,
        rotaPercorrida,
        pontosGps,
        navegacaoEmAndamento: false,
      });
      if (res.ok) {
        mostrarFeedbackGpx(res.mensagem, 'ok');
        setStatus(res.mensagem, 'ok');
      } else {
        mostrarFeedbackGpx(res.mensagem, 'err');
        setStatus(res.mensagem, 'err');
      }
      return res;
    } finally {
      if (els.exportGpx) els.exportGpx.disabled = false;
    }
  }

  function showError(title, message, payload = null) {
    state.rotaAtual = null;
    state.rotasDisponiveis = [];
    state.rotaSelecionadaId = null;
    altRouteSource.clear();
    if (els.legendAlt) els.legendAlt.hidden = true;
    if (els.routeAlternatives) {
      els.routeAlternatives.hidden = true;
      els.routeAlternatives.innerHTML = '';
    }
    if (els.routeOccurrences) {
      els.routeOccurrences.hidden = true;
      els.routeOccurrences.innerHTML = '';
    }
    limparFeedbackGpx();
    limparFeedbackSaveOffline();
    if (els.exportGpx) els.exportGpx.hidden = true;
    if (els.saveRouteOffline) els.saveRouteOffline.hidden = true;
    if (els.addRouteObs) els.addRouteObs.hidden = true;
    if (els.routeCampoObs) {
      els.routeCampoObs.hidden = true;
      els.routeCampoObs.innerHTML = '';
    }
    if (els.startNav) els.startNav.hidden = true;
    els.resultBlock.hidden = false;
    els.distanceValue.className = 'distance__value is-error';
    els.distanceValue.textContent = title;
    els.distanceUnit.textContent = '';
    if (els.routeNote) {
      els.routeNote.hidden = true;
      els.routeNote.textContent = '';
    }
    els.legs.innerHTML = '';
    els.streets.innerHTML = '';
    els.streetsCount.textContent = '';
    // remove o alerta anterior para não acumular mensagens
    const anterior = document.getElementById('route-alert');
    if (anterior) anterior.remove();
    els.resultBlock.insertBefore(
      (function () {
        const d = document.createElement('div');
        d.className = 'alert alert--error';
        d.id = 'route-alert';
        d.innerHTML = '<strong>' + escapeHtml(title) + '</strong>' + escapeHtml(message);
        if (payload?.reason === 'BLOQUEADO_POR_OCORRENCIA') {
          if (Array.isArray(payload.ocorrenciasBloqueantes) && payload.ocorrenciasBloqueantes.length) {
            destacarSegmentosOcorrencias(
              payload.ocorrenciasBloqueantes.map((r) => state.ocorrencias.find((o) => o.id === r.id) || r),
            );
          }
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'mini';
          btn.style.marginTop = '8px';
          btn.textContent = 'Ignorar alertas e recalcular';
          btn.addEventListener('click', () => {
            state.preferencias = salvarPreferenciasWeb(
              { ...state.preferencias, modo: 'ignorar' },
              window.localStorage,
            );
            atualizarPreferenciasUI();
            calculate(state.modo);
          });
          d.appendChild(document.createElement('br'));
          d.appendChild(btn);
        }
        return d;
      })(),
      els.resultBlock.children[1]
    );
    routeSource.clear();
    // a legenda dos trechos também é limpa: nada de correspondence
    // colorida de uma rota que deixou de existir
    atualizarLegenda([]);
  }

  /** Desenha uma geometria (lon/lat) no mapa. */
  function desenharGeometria(geom, props) {
    if (!geom || !geom.coordinates || geom.coordinates.length < 2) return null;
    const feature = toOlFeature({
      type: 'Feature',
      properties: props || {},
      geometry: geom,
    });
    routeSource.addFeature(feature);
    return feature;
  }

  /** Ajusta o enquadramento para mostrar TODA a rota desenhada. */
  function ajustarEnquadramento() {
    const feats = routeSource.getFeatures();
    if (!feats.length) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const f of feats) {
      const e = f.getGeometry().getExtent();
      if (e[0] < minX) minX = e[0];
      if (e[1] < minY) minY = e[1];
      if (e[2] > maxX) maxX = e[2];
      if (e[3] > maxY) maxY = e[3];
    }
    map.getView().fit([minX, minY, maxX, maxY], {
      padding: [70, 70, 70, 70],
      duration: 600,
      maxZoom: 18,
    });
  }

  /**
   * Desenha a rota calculada.
   *
   * Cada trecho vira uma feature própria — assim cada um pode ter a **sua
   * cor** (a cor representa o trecho entre duas paradas, não a posição da
   * parada nem o modo de roteamento). O trecho de **retorno à origem** (rota
   * circular) é marcado (`retorno`), para ser desenhado tracejado — fica
   * visível onde o circuito fecha.
   *
   * A origem da SOURCE é limpa a cada desenho: nenhuma geometria antiga
   * sobra quando a rota é recalculada, reordenada ou editada.
   */
  function desenharRota(data, opcoes = {}) {
    routeSource.clear();
    state.trechos = [];
    const legs = Array.isArray(data.legs) ? data.legs : [];
    if (legs.length) {
      const cores = coresDosTrechos(legs);
      legs.forEach((leg, i) => {
        const feature = desenharGeometria(leg.geometry, {
          cor: leg.cor || cores[i],
          retorno: leg.retorno ? 1 : 0,
          de: leg.de,
          para: leg.para,
          legIndex: i,
          visivel: 1,
        });
        state.trechos.push({
          indice: i,
          de: leg.de,
          para: leg.para,
          cor: leg.cor || cores[i],
          retorno: !!leg.retorno,
          visivel: true,
          feature,
        });
      });
    } else if (data.geometry) {
      desenharGeometria(data.geometry, { cor: coresDosTrechos([{}])[0] });
    }
    // durante a navegação o enquadramento é controlado pelo
    // "seguir a posição" — reenquadrar aqui brigaria com ele
    if (!opcoes.semEnquadrar) ajustarEnquadramento();
  }

  /**
   * Marca a **situação** de cada trecho durante a navegação.
   *
   * `atual` = o trecho que está sendo percorrido agora (recebe destaque);
   * `percorridos` = trechos já passados (ficam esmaecidos). A **cor** de
   * cada trecho nunca muda — a cor identifica o trecho, não o estado dele.
   */
  function definirEstadoTrechos(mapa) {
    const atual = mapa && typeof mapa.atual === 'number' ? mapa.atual : null;
    const percorridos = new Set((mapa && mapa.percorridos) || []);
    for (const t of state.trechos) {
      if (!t.feature) continue;
      let situacao = null;
      if (atual != null && t.indice === atual) situacao = 'atual';
      else if (percorridos.has(t.indice)) situacao = 'percorrido';
      t.feature.set('situacao', situacao);
    }
  }

  /**
   * Oculta (ou torna visível de novo) um trecho da rota.
   *
   * É a resposta ao problema das **sobreposições**: quando dois trechos
   * passam pelo mesmo caminho, o de cima esconde o de baixo. Ocultando um
   * deles, o outro fica legível — e nada é alterado no cálculo: a rota, a
   * distância e a ordem dos trechos continuam exatamente as mesmas.
   */
  function alternarVisibilidadeTrecho(indice) {
    const trecho = state.trechos.find((t) => t.indice === indice);
    if (!trecho || !trecho.feature) return;
    trecho.visivel = !trecho.visivel;
    trecho.feature.set('visivel', trecho.visivel ? 1 : 0);
    atualizarEstadoTrechos();
    setStatus(
      (trecho.visivel ? 'Trecho exibido: ' : 'Trecho ocultado: ') +
        trecho.de + ' → ' + trecho.para +
        '. A rota e a distância não mudaram.',
      'idle',
    );
  }

  /** Reflete o estado (visível/oculto) na legenda e no painel. */
  function atualizarEstadoTrechos() {
    const visiveis = state.trechos.filter((t) => t.visivel).length;
    for (const t of state.trechos) {
      const oculta = !t.visivel;
      const linha = els.legendTrechosLista.querySelector('[data-leg="' + t.indice + '"]');
      if (linha) {
        linha.setAttribute('aria-pressed', oculta ? 'true' : 'false');
        linha.classList.toggle('is-oculto', oculta);
        linha.setAttribute(
          'title',
          (oculta ? 'Mostrar' : 'Ocultar') + ' o trecho ' + t.de + ' → ' + t.para,
        );
      }
      const item = els.legs.querySelector('[data-leg="' + t.indice + '"]');
      if (item) item.classList.toggle('leg--oculto', oculta);
    }
    if (els.legendCont) {
      els.legendCont.textContent =
        state.trechos.length > 0
          ? visiveis + '/' + state.trechos.length + ' visíveis'
          : '';
    }
    if (els.legendRestaurar) {
      els.legendRestaurar.hidden = visiveis === state.trechos.length;
    }
  }

  /** Torna visíveis todos os trechos (desfaz as ocultações). */
  function mostrarTodosTrechos() {
    let mudou = false;
    for (const t of state.trechos) {
      if (!t.visivel) {
        t.visivel = true;
        t.feature.set('visivel', 1);
        mudou = true;
      }
    }
    if (!mudou) return;
    atualizarEstadoTrechos();
    setStatus('Todos os trechos voltaram a ser exibidos.', 'idle');
  }

  /**
   * Nota compacta do trajeto (substitui a antiga tabela de estatísticas).
   *
   * O **método de otimização** continua sendo declarado: a otimização é
   * exata até 16 paradas intermediárias e heurística acima disso — nunca
   * se promete o ótimo global quando a heurística foi usada. A economia
   * sobre a ordem do usuário também é informada, inclusive quando ela é
   * ZERO (empate): nesse caso a ordem mudou, mas o custo é o mesmo.
   */
  function atualizarNotaDoTrajeto(data) {
    if (!els.routeNote) return;
    els.routeNote.hidden = false;
    els.routeNote.textContent = resumoRota(data);
  }

  function showRoute(data, opcoes = {}) {
    const old = document.getElementById('route-alert');
    if (old) old.remove();

    // a rota atual é o PLANO da navegação ativa
    state.rotaAtual = data;
    if (!opcoes.manterNavegacao) {
      state.rotaPlanejadaOriginal = {
        rota: data,
        pontos: state.lista.pontos.map((p) => ({ ...p })),
      };
      if (!opcoes.preservarGps) {
        state.idRotaGpsAtual = null;
      }
    }
    assinaturaRota = assinaturaPlanejador(state);
    limparFeedbackGpx();
    if (els.exportGpx) {
      els.exportGpx.hidden = !!((data.ok === false || data.parcial) && !state.idRotaGpsAtual);
    }
    if (els.startNav) els.startNav.hidden = false;
    // se havia navegação em curso, ela é encerrada: o trajeto planejado
    // mudou e a navegação antiga não valeria mais
    if (navUI && !opcoes.manterNavegacao) navUI.aoCalcularRota();

    els.resultBlock.hidden = false;
    const d = formatDistance(data.distance);
    els.distanceValue.className = 'distance__value';
    els.distanceValue.textContent = d.v;
    els.distanceUnit.textContent = d.u;

    const legs = data.legs || [];
    // as pernas de rua (eixo a eixo) de todos os trechos, para a lista de
    // logradouros percorridos
    const todos = legs.flatMap((l) => l.legs || []);

    atualizarNotaDoTrajeto(data);

    // distância de cada trecho, na ordem percorrida — com a COR do trecho,
    // a mesma que aparece no mapa e na legenda
    const cores = coresDosTrechos(legs);
    els.legs.innerHTML = legs
      .map((l, i) => {
        const dl = formatDistance(l.distance);
        const cor = l.cor || cores[i];
        const acesso = l.origem
          ? ' · acesso à rede ' + Math.round(l.origem.distanceToNetwork * 100) / 100 + ' m'
          : '';
        return (
          '<div class="leg' + (l.retorno ? ' leg--retorno' : '') + '" data-leg="' + i + '" ' +
          'role="button" tabindex="0" ' +
          'title="Ocultar o trecho ' + escapeHtml(l.de) + ' → ' + escapeHtml(l.para) + '">' +
          '<span class="leg__cor" style="background:' + cor + '" ' +
          'title="Cor do trecho ' + escapeHtml(l.de) + ' → ' + escapeHtml(l.para) + '"></span>' +
          '<span class="leg__de">' + escapeHtml(l.de) + '</span>' +
          '<span class="leg__seta">→</span>' +
          '<span class="leg__para">' + escapeHtml(l.para) + '</span>' +
          '<span class="leg__dist">' + dl.v + ' ' + dl.u + '</span>' +
          '<span class="leg__acesso">' +
          escapeHtml(l.retorno ? 'retorno à origem · ' + acesso : acesso) +
          '</span></div>'
        );
      })
      .join('');

    els.streets.innerHTML = todos
      .map((l) => {
        const len = l.length < 1000
          ? Math.round(l.length) + ' m'
          : (l.length / 1000).toFixed(2) + ' km';
        const tag = l.official
          ? '<span class="tag">oficial</span>'
          : '<span class="tag tag--unofficial">não oficial</span>';
        return '<li><span class="name">' + escapeHtml(l.street || 'Via sem nome') + ' ' + tag +
          '</span><span class="len">' + len + '</span></li>';
      })
      .join('');
    els.streetsCount.textContent = todos.length;

    // a legenda passa a listar os trechos com as suas cores
    atualizarLegenda(legs);

    // desenha a rota (no circuito, o retorno à origem vai tracejado)
    desenharRota(data, opcoes);
    if (typeof atualizarResumoSheetWeb === 'function') atualizarResumoSheetWeb();
    if (typeof renderizarPlanejamentoVisitasWeb === 'function') renderizarPlanejamentoVisitasWeb();

    // Salvamento offline acontece EXCLUSIVAMENTE quando o usuário clicar em "Salvar rotas offline"
    if (els.saveRouteOffline) {
      const temGpsSessao = !!(typeof campoWeb !== 'undefined' && campoWeb.obterUltimaExecucaoGpsSessao?.());
      els.saveRouteOffline.hidden = !!((data.ok === false || data.parcial) && !temGpsSessao);
    }
    if (els.addRouteObs) els.addRouteObs.hidden = !!(data.ok === false || data.parcial);
    if (!opcoes.naoSalvarLocal && !opcoes.manterNavegacao && data.ok !== false && !data.parcial && typeof campoWeb !== 'undefined') {
      void campoWeb.buscarRotaSalvaPorAssinatura(data, state.lista.pontos).then((jaSalva) => {
        campoWeb.definirRotaCalculadaAtiva(jaSalva || null);
        if (jaSalva) {
          state.rotaAtual.idCliente = jaSalva.idCliente;
          if (state.rotaPlanejadaOriginal?.rota === data) {
            state.rotaPlanejadaOriginal.rota.idCliente = jaSalva.idCliente;
          }
        }
        return atualizarObservacoesDaRotaAtiva();
      }).catch(() => {});
    } else if (typeof campoWeb !== 'undefined') {
      void atualizarObservacoesDaRotaAtiva();
    }
  }

  /* ─────────────── Mostrar/ocultar trechos (sobreposições) ─────────────── */

  // legenda: clicar na linha de um trecho o oculta
  els.legendTrechosLista.addEventListener('click', (ev) => {
    const linha = ev.target.closest('[data-leg]');
    if (!linha) return;
    alternarVisibilidadeTrecho(Number(linha.dataset.leg));
  });

  // painel: clicar (ou usar o teclado) na linha de um trecho o oculta
  els.legs.addEventListener('click', (ev) => {
    const linha = ev.target.closest('[data-leg]');
    if (!linha) return;
    alternarVisibilidadeTrecho(Number(linha.dataset.leg));
  });
  els.legs.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const linha = ev.target.closest('[data-leg]');
    if (!linha) return;
    ev.preventDefault();
    alternarVisibilidadeTrecho(Number(linha.dataset.leg));
  });

  if (els.legendRestaurar) {
    els.legendRestaurar.addEventListener('click', () => mostrarTodosTrechos());
  }

  /* ─────────────── Ordem dos pontos: arrastar no painel ─────────────── */

  /**
   * Re-renderiza a lista de pontos e recalcula a rota (quando o trajeto
   * está completo). Usado depois de qualquer mudança de ordem.
   */
  function reaplicarOrdem(mensagem) {
    renderizarPontos();
    if (mensagem) setStatus(mensagem, 'busy');
    if (podeCalcular(state.lista).ok) {
      calculate();
      return;
    }
    // o trajeto deixou de ser calculável (falta coordenada, não há
    // paradas…): o desenho e a legenda são limpos, para não deixar
    // geometrias antigas no mapa
    state.rotaAtual = null;
    state.rotaPlanejadaOriginal = null;
    state.idRotaGpsAtual = null;
    if (typeof campoWeb !== 'undefined') {
      campoWeb.limparSessaoGpsEmMemoria();
      campoWeb.definirRotaCalculadaAtiva(null);
    }
    limparFeedbackGpx();
    limparFeedbackSaveOffline();
    if (els.exportGpx) els.exportGpx.hidden = true;
    if (els.saveRouteOffline) els.saveRouteOffline.hidden = true;
    if (els.addRouteObs) els.addRouteObs.hidden = true;
    if (els.routeCampoObs) {
      els.routeCampoObs.hidden = true;
      els.routeCampoObs.innerHTML = '';
    }
    routeSource.clear();
    gpsTrailSource.clear();
    if (typeof limparAntesDoCalculo === 'function') limparAntesDoCalculo();
    atualizarLegenda([]);
    els.resultBlock.hidden = true;
    setStatus('O trajeto mudou: complete os pontos para recalcular a rota.', 'idle');
  }

  // O arraste aqui é de **ORDEM**: a parada arrastada troca de lugar com a
  // linha sobre a qual ela é solta. A origem (primeira linha) e o destino
  // (última linha) permanecem nas extremidades — a regra está em
  // `core/pontoTrajeto.js` (`moverPontoPara`), compartilhada com o servidor.
  els.points.addEventListener('dragstart', (ev) => {
    const alca = ev.target.closest('.point__grip[data-arrastavel]');
    const linha = alca && alca.closest('.point');
    if (!linha) return;
    state.arrastandoId = linha.dataset.id;
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', linha.dataset.id);
    linha.classList.add('point--arrastando');
  });

  els.points.addEventListener('dragover', (ev) => {
    if (!state.arrastandoId) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'move';
    const alvo = ev.target.closest('.point');
    for (const l of els.points.querySelectorAll('.point--alvo')) {
      l.classList.remove('point--alvo');
    }
    if (alvo && alvo.dataset.id !== state.arrastandoId) {
      alvo.classList.add('point--alvo');
    }
  });

  els.points.addEventListener('drop', (ev) => {
    if (!state.arrastandoId) return;
    ev.preventDefault();
    const id = state.arrastandoId;
    const alvo = ev.target.closest('.point');
    limparMarcasDeArraste();
    if (!alvo) return;
    const indice = state.lista.pontos.findIndex((p) => p.id === alvo.dataset.id);
    if (indice < 0) return;
    // a linha alvo define a posição final da parada arrastada
    const movido = moverPontoPara(state.lista, id, indice);
    if (!movido) return;
    state.dicaArrasteVista = true;
    reaplicarOrdem(
      'Ordem alterada: ' + sequenciaRotulos(state.lista).join(' → ') + '. Recalculando a rota…',
    );
  });

  els.points.addEventListener('dragend', () => {
    state.arrastandoId = null;
    limparMarcasDeArraste();
  });

  function limparMarcasDeArraste() {
    state.arrastandoId = null;
    for (const l of els.points.querySelectorAll('.point--alvo, .point--arrastando')) {
      l.classList.remove('point--alvo', 'point--arrastando');
    }
  }

  /* ─────────────── Eventos da interface ─────────────── */

  // eventos delegate dos pontos (a lista é redesenhada a cada mudança)
  els.points.addEventListener('click', (ev) => {
    const botao = ev.target.closest('[data-acao]');
    if (!botao) return;
    const linha = botao.closest('.point');
    if (!linha) return;
    const id = linha.dataset.id;
    const acao = botao.dataset.acao;

    if (acao === 'validar') {
      validarEnderecoDigital(id);
    } else if (acao === 'map') {
      const ponto = state.lista.pontos.find((p) => p.id === id);
      if (!ponto || ponto.latitude == null) return;
      map.getView().animate({
        center: ol.proj.fromLonLat([ponto.longitude, ponto.latitude]),
        zoom: Math.max(map.getView().getZoom(), 17),
        duration: 500,
      });
    } else if (acao === 'cima') {
      moverPonto(state.lista, id, -1);
      state.dicaArrasteVista = true;
      reaplicarOrdem();
    } else if (acao === 'baixo') {
      moverPonto(state.lista, id, +1);
      state.dicaArrasteVista = true;
      reaplicarOrdem();
    } else if (acao === 'remover') {
      revisoesEndereco.invalidar(id);
      removerPonto(state.lista, id);
      // o trajeto mudou: a rota exibida (e as cores dos trechos) ficaram
      // desatualizadas — recalcula, ou limpa o desenho se o trajeto deixou
      // de ser calculável. Nunca sobram geometrias antigas no mapa.
      reaplicarOrdem('Parada removida. Recalculando a rota…');
    }
  });

  els.points.addEventListener('click', (ev) => {
    const botao = ev.target.closest('.pick');
    if (!botao) return;
    const id = botao.dataset.pick;
    if (state.picking === id) stopPicking();
    else startPicking(id);
  });

  // digitação: o modelo é atualizado sem redesenhar (preserva o foco)
  els.points.addEventListener('input', (ev) => {
    const linha = ev.target.closest('.point');
    if (!linha) return;
    const id = linha.dataset.id;
    const ponto = state.lista.pontos.find((p) => p.id === id);
    if (!ponto) return;

    if (ev.target.classList.contains('point__codigo')) {
      revisoesEndereco.invalidar(id);
      ponto.enderecoDigital = ev.target.value;
      // digitou um código novo: o ponto precisa ser validado de novo
      ponto.status = ev.target.value.trim() ? 'PENDENTE' : STATUS.VAZIO;
      ponto.mensagem = ev.target.value.trim() ? TEXTO_ESTADO.PENDENTE : TEXTO_ESTADO[STATUS.VAZIO];
      ponto.latitude = null;
      ponto.longitude = null;
      const estado = linha.querySelector('.point__estado');
      if (estado) {
        estado.textContent = ponto.mensagem;
        estado.className = 'point__estado point__estado--' + classeEstado(ponto.status);
      }
      atualizarMarcadores();
    } else if (ev.target.classList.contains('point__coord')) {
      revisoesEndereco.invalidar(id);
      const coords = parseCoords(ev.target.value);
      if (coords) {
        ponto.latitude = coords.lat;
        ponto.longitude = coords.lon;
        ponto.origem = 'coordenada';
        ponto.status = STATUS.CONVERTIDO;
        ponto.mensagem = 'Coordenadas informadas manualmente.';
      } else {
        ponto.latitude = null;
        ponto.longitude = null;
        ponto.status = 'PENDENTE';
        ponto.mensagem = 'Coordenadas em formato inválido.';
      }
      const estado = linha.querySelector('.point__estado');
      if (estado) {
        estado.textContent = ponto.mensagem;
        estado.className = 'point__estado point__estado--' + classeEstado(ponto.status);
      }
      atualizarMarcadores();
    }
  });

  els.points.addEventListener('keydown', (ev) => {
    // A alça de arraste também é operável pelo teclado: as setas mudam a
    // ordem da parada. Enter/Espaço NÃO calculam a rota a partir dela.
    const alca = ev.target.closest('.point__grip[data-arrastavel]');
    if (alca) {
      if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
      ev.preventDefault();
      const linha = alca.closest('.point');
      if (!linha) return;
      const id = linha.dataset.id;
      const indice = state.lista.pontos.findIndex((p) => p.id === id);
      if (indice < 0) return;
      const destino = indice + (ev.key === 'ArrowDown' ? 1 : -1);
      if (!moverPontoPara(state.lista, id, destino)) {
        setStatus('A parada já está no limite da ordem do trajeto.', 'idle');
        return;
      }
      state.dicaArrasteVista = true;
      reaplicarOrdem(
        'Ordem alterada: ' + sequenciaRotulos(state.lista).join(' → ') + '. Recalculando a rota…',
      );
      const devolvida = [...els.points.querySelectorAll('.point')]
        .find((item) => item.dataset.id === id);
      const novaAlca = devolvida && devolvida.querySelector('.point__grip');
      if (novaAlca) novaAlca.focus();
      return;
    }
    if (ev.key !== 'Enter') return;
    const linha = ev.target.closest('.point');
    if (!linha) return;
    ev.preventDefault();
    if (ev.target.classList.contains('point__codigo')) {
      validarEnderecoDigital(linha.dataset.id);
    } else {
      calculate();
    }
  });

  els.calc.addEventListener('click', () => calculate('usuario'));
  els.calcOptimized.addEventListener('click', () => calculate('otimizada'));
  if (els.exportGpx) els.exportGpx.addEventListener('click', () => void exportarGpx());

  els.addStop.addEventListener('click', () => {
    adicionarPonto(state.lista, {});
    renderizarPontos();
    setStatus(
      state.circuito
        ? 'Parada adicionada ao circuito. Informe o Endereço Digital.'
        : 'Parada adicionada. Informe o Endereço Digital.',
      'idle',
    );
    const ultima = els.points.querySelector('.point:last-child .point__codigo');
    if (ultima) ultima.focus();
  });

  els.clear.addEventListener('click', () => {
    inicializarPontos();
    atualizarLegenda();
    state.rotaAtual = null;
    state.rotaPlanejadaOriginal = null;
    state.idRotaGpsAtual = null;
    state.rotasDisponiveis = [];
    state.rotaSelecionadaId = null;
    state.comparacaoAlternativas = null;
    limparFeedbackGpx();
    limparFeedbackSaveOffline();
    if (els.exportGpx) els.exportGpx.hidden = true;
    if (els.saveRouteOffline) els.saveRouteOffline.hidden = true;
    if (els.addRouteObs) els.addRouteObs.hidden = true;
    if (els.routeCampoObs) {
      els.routeCampoObs.hidden = true;
      els.routeCampoObs.innerHTML = '';
    }
    if (els.startNav) els.startNav.hidden = true;
    gpsTrailSource.clear();
    routeObsSource.clear();
    campoWeb.limparSessaoGpsEmMemoria();
    campoWeb.definirRotaCalculadaAtiva(null);
    if (els.legendAlt) els.legendAlt.hidden = true;
    if (els.routeAlternatives) {
      els.routeAlternatives.hidden = true;
      els.routeAlternatives.innerHTML = '';
    }
    if (els.routeOccurrences) {
      els.routeOccurrences.hidden = true;
      els.routeOccurrences.innerHTML = '';
    }
    els.resultBlock.hidden = true;
    const alert = document.getElementById('route-alert');
    if (alert) alert.remove();
    routeSource.clear();
    altRouteSource.clear();
    occSegmentHighlightSource.clear();
    if (typeof atualizarResumoSheetWeb === 'function') atualizarResumoSheetWeb();
    if (typeof renderizarPlanejamentoVisitasWeb === 'function') renderizarPlanejamentoVisitasWeb();
    setStatus('Pronto', 'idle');
  });

  /* ─────────────── Campo offline-first, GPS, Observações & Sync ─────────────── */

  let pontosTrilhaAoVivo = [];

  function atualizarIndicadorSyncCampo(resumo) {
    if (!resumo || !els.campoSyncPill || !els.campoSyncTexto) return;
    els.campoSyncPill.dataset.syncState = resumo.estado || 'IDLE';
    els.campoSyncTexto.textContent = resumo.texto || 'Salvo no dispositivo';
    if (els.campoSyncRetry) {
      els.campoSyncRetry.hidden = !resumo.podeTentarManual;
      els.campoSyncRetry.title = resumo.ultimoErro || 'Tentar sincronizar agora';
    }
  }

  function classeBadgeSync(syncStatus) {
    if (syncStatus === 'SYNCED') return 'campo-badge--synced';
    if (syncStatus === 'ERROR') return 'campo-badge--error';
    return 'campo-badge--pending';
  }

  async function renderizarRotasSalvasCampo() {
    if (!els.campoRotasLista || !els.campoRotasCount) return;
    try {
      const rotas = await campoWeb.listarRotasSalvas({ incluirSimuladas: false, limit: 40 });
      els.campoRotasCount.textContent = String(rotas.length);
      if (!rotas.length) {
        els.campoRotasLista.innerHTML = '<p class="campo-vazio">Nenhuma rota salva no dispositivo.</p>';
        return;
      }
      els.campoRotasLista.innerHTML = rotas.map((r) => {
        const ehGps = r.tipoRota === 'GPS';
        const d = formatDistance(r.distanciaMetros || 0);
        const dt = formatarDataHoraPtBr(r.dataCriacao);
        const syncRotulo = campoWeb.rotuloSyncStatus(r.syncStatus);
        return (
          '<div class="saved-route-item" data-rota-id="' + escapeHtml(r.idCliente) + '">' +
          '<div class="saved-route-item__top">' +
          '<b>' + escapeHtml(r.titulo || (ehGps ? 'Execução GPS' : 'Rota calculada')) + '</b>' +
          '<span class="campo-badge ' + (ehGps ? 'campo-badge--gps' : '') + '">' + escapeHtml(r.tipoRota) + '</span>' +
          '</div>' +
          '<div class="saved-route-item__meta">' +
          escapeHtml(d.v + ' ' + d.u) + ' · ' + escapeHtml(r.status) + ' · ' + escapeHtml(dt) +
          ' · <span class="campo-badge ' + classeBadgeSync(r.syncStatus) + '">' + escapeHtml(syncRotulo) + '</span>' +
          '</div>' +
          '<div class="saved-route-item__acoes">' +
          '<button type="button" class="mini" data-acao-rota="abrir">Abrir no mapa</button>' +
          '<button type="button" class="mini" data-acao-rota="gpx">Exportar GPX</button>' +
          '<button type="button" class="mini" data-acao-rota="obs">Observações</button>' +
          '<button type="button" class="mini mini--danger" data-acao-rota="excluir">Excluir</button>' +
          '</div>' +
          '</div>'
        );
      }).join('');
    } catch {
      /* mantém lista atual se driver estiver inicializando */
    }
  }

  async function exportarRotaSalvaCampo(idCliente) {
    if (navUI?.estado?.ativo) {
      const msg = 'Encerre ou finalize a navegação em andamento antes de exportar o GPX. Os dados da navegação permanecem preservados.';
      mostrarFeedbackGpx(msg, 'err');
      setStatus(msg, 'err');
      return { ok: false, motivo: 'NAVEGACAO_EM_ANDAMENTO', mensagem: msg };
    }
    const reg = await campoWeb.obterRota(idCliente);
    if (!reg) {
      const msg = 'Rota salva não encontrada para exportação GPX.';
      mostrarFeedbackGpx(msg, 'err');
      setStatus(msg, 'err');
      return { ok: false, motivo: 'SEM_ROTA', mensagem: msg };
    }
    if (reg.tipoRota === 'GPS' && reg.simulado) {
      const msg = 'Execuções simuladas não representam percurso real de GPS para exportação.';
      mostrarFeedbackGpx(msg, 'err');
      setStatus(msg, 'err');
      return { ok: false, motivo: 'SIMULACAO_NAO_EXPORTAVEL', mensagem: msg };
    }

    let rotaCalculada = null;
    let rotaPercorrida = null;
    let pontosGps = [];
    let pontos = [];

    if (reg.tipoRota === 'GPS') {
      rotaPercorrida = reg;
      pontosGps = await campoWeb.listarPontosGps(reg.idCliente);
      if (reg.idRotaOrigemCliente) {
        const orig = await campoWeb.obterRota(reg.idRotaOrigemCliente);
        if (orig && orig.tipoRota !== 'GPS' && orig.geometry) {
          rotaCalculada = campoWeb.reconstruirRespostaRotaDeRegistro(orig) || orig;
          pontos = Array.isArray(orig.pontosJson) ? orig.pontosJson : [];
        }
      }
    } else {
      rotaCalculada = campoWeb.reconstruirRespostaRotaDeRegistro(reg) || reg;
      pontos = Array.isArray(reg.pontosJson) ? reg.pontosJson : [];
      const execsGps = await campoWeb.listarRotasSalvas({
        tipoRota: 'GPS',
        incluirSimuladas: false,
        limit: 40,
      });
      const vinculada = execsGps.find(
        (g) => !g.simulado && g.idRotaOrigemCliente === reg.idCliente && g.geometry,
      );
      if (vinculada) {
        rotaPercorrida = vinculada;
        pontosGps = await campoWeb.listarPontosGps(vinculada.idCliente);
      }
    }

    const res = await exportarRotaGpxWeb(rotaCalculada, {
      pontos,
      rotaCalculadaOriginal: rotaCalculada,
      rotaPercorrida,
      pontosGps,
      navegacaoEmAndamento: false,
    });
    if (res.ok) {
      mostrarFeedbackGpx(res.mensagem, 'ok');
      setStatus(res.mensagem, 'ok');
    } else {
      mostrarFeedbackGpx(res.mensagem, 'err');
      setStatus(res.mensagem, 'err');
    }
    return res;
  }

  async function reabrirRotaSalvaCampo(idCliente, opcoes = {}) {
    const reg = await campoWeb.obterRota(idCliente);
    if (!reg) return;
    if (reg.tipoRota === 'GPS') {
      if (reg.simulado) return;
      state.idRotaGpsAtual = reg.idCliente;
      gpsTrailSource.clear();
      if (reg.geometry) {
        const feat = toOlFeature({
          type: 'Feature',
          properties: { idCliente: reg.idCliente, tipoRota: 'GPS' },
          geometry: reg.geometry,
        });
        gpsTrailSource.addFeature(feat);
        const ext = feat.getGeometry().getExtent();
        if (!isEmpty(ext)) {
          map.getView().fit(ext, { padding: [70, 70, 70, 70], duration: 450, maxZoom: 18 });
        }
      }
      let temOrigem = false;
      if (reg.idRotaOrigemCliente) {
        const orig = await campoWeb.obterRota(reg.idRotaOrigemCliente);
        if (orig && orig.geometry) {
          temOrigem = true;
          await reabrirRotaSalvaCampo(orig.idCliente, { preservarGps: true });
          state.idRotaGpsAtual = reg.idCliente;
          // reaplica a trilha GPS sobre a rota original sem substituí-la
          if (reg.geometry) {
            gpsTrailSource.clear();
            gpsTrailSource.addFeature(toOlFeature({
              type: 'Feature',
              properties: { idCliente: reg.idCliente, tipoRota: 'GPS' },
              geometry: reg.geometry,
            }));
          }
        }
      }
      if (!temOrigem) {
        state.rotaAtual = null;
        state.rotaPlanejadaOriginal = null;
        routeSource.clear();
        altRouteSource.clear();
        limparFeedbackGpx();
        limparFeedbackSaveOffline();
        if (els.resultBlock) els.resultBlock.hidden = false;
        const d = formatDistance(reg.distanciaMetros || 0);
        if (els.distanceValue) {
          els.distanceValue.className = 'distance__value';
          els.distanceValue.textContent = d.v;
        }
        if (els.distanceUnit) els.distanceUnit.textContent = d.u;
        if (els.routeNote) {
          els.routeNote.hidden = false;
          els.routeNote.textContent =
            'Trajeto GPS real registrado (sem rota calculada vinculada).';
        }
        if (els.legs) els.legs.innerHTML = '';
        if (els.streets) els.streets.innerHTML = '';
        if (els.streetsCount) els.streetsCount.textContent = '0';
        atualizarLegenda([]);
        if (els.startNav) els.startNav.hidden = true;
        if (els.saveRouteOffline) els.saveRouteOffline.hidden = true;
        if (els.addRouteObs) els.addRouteObs.hidden = false;
        if (els.exportGpx) els.exportGpx.hidden = !reg.geometry;
        campoWeb.definirRotaCalculadaAtiva(reg);
      }
      await renderizarObservacoesDaRotaCampo(reg.idCliente);
      setStatus('Execução GPS restaurada do armazenamento local (' + reg.status + ').', 'ok');
      return;
    }

    // Rota CALCULADA: restaura pontos do circuito e desenha offline
    if (Array.isArray(reg.pontosJson) && reg.pontosJson.length >= 2) {
      const novaLista = criarListaCircuito();
      novaLista.pontos = reg.pontosJson.map((p, idx) => ({
        id: 'rest-' + idx + '-' + reg.idCliente.slice(0, 6),
        tipo: idx === 0 ? TIPOS.ORIGEM : TIPOS.PARADA,
        rotulo: p.rotulo || String.fromCharCode(65 + idx),
        enderecoDigital: p.enderecoDigital || '',
        codigoCompleto: p.codigoCompleto || '',
        latitude: p.latitude,
        longitude: p.longitude,
        origem: p.enderecoDigital ? 'codigo' : 'coordenada',
        status: p.latitude != null ? STATUS.CONVERTIDO : STATUS.VAZIO,
        mensagem: 'Restaurado do armazenamento offline.',
      }));
      rotularPontos(novaLista);
      state.lista = novaLista;
      state.modo = reg.modoCalculo || 'usuario';
      renderizarPontos();
    }

    if (!opcoes.preservarGps) {
      gpsTrailSource.clear();
      state.idRotaGpsAtual = null;
      try {
        const execsGps = await campoWeb.listarRotasSalvas({
          tipoRota: 'GPS',
          incluirSimuladas: false,
          limit: 40,
        });
        const vinculada = execsGps.find(
          (g) => !g.simulado && g.idRotaOrigemCliente === reg.idCliente && g.geometry,
        );
        if (vinculada) {
          state.idRotaGpsAtual = vinculada.idCliente;
          gpsTrailSource.addFeature(toOlFeature({
            type: 'Feature',
            properties: { idCliente: vinculada.idCliente, tipoRota: 'GPS' },
            geometry: vinculada.geometry,
          }));
        }
      } catch {
        /* segue apenas com rota calculada */
      }
    }

    campoWeb.definirRotaCalculadaAtiva(reg);
    const reconstruida = campoWeb.reconstruirRespostaRotaDeRegistro(reg);
    if (reconstruida) {
      showRoute(reconstruida, { naoSalvarLocal: true, preservarGps: true });
      setStatus('Rota salva aberta offline (' + (reg.titulo || reg.idCliente) + ').', 'ok');
    }
    await renderizarObservacoesDaRotaCampo(reg.idCliente);
  }

  async function renderizarObservacoesDaRotaCampo(idRotaCliente) {
    routeObsSource.clear();
    if (!els.routeCampoObs) return;
    if (!idRotaCliente) {
      els.routeCampoObs.hidden = true;
      els.routeCampoObs.innerHTML = '';
      return;
    }
    const lista = await campoWeb.listarObservacoes({
      idRotaCliente,
      incluirSimuladas: false,
      incluirEventos: true,
    });
    for (const obs of lista) {
      routeObsSource.addFeature(
        new ol.Feature({
          geometry: new ol.geom.Point(ol.proj.fromLonLat([obs.longitude, obs.latitude])),
          idCliente: obs.idCliente,
          status: obs.status,
        }),
      );
    }

    if (!lista.length) {
      els.routeCampoObs.hidden = false;
      els.routeCampoObs.innerHTML = '<div class="campo-vazio">Nenhuma observação registrada para esta rota.</div>';
      return;
    }

    els.routeCampoObs.hidden = false;
    els.routeCampoObs.innerHTML =
      '<div class="route-occ__titulo">Observações da rota (' + lista.length + ')</div>' +
      lista.map((obs) => {
        const tipoLbl = campoWeb.rotuloTipoObservacao(obs.tipoObservacao);
        const stLbl = campoWeb.rotuloStatusObservacaoCampo(obs.status);
        const syncLbl = campoWeb.rotuloSyncStatus(obs.syncStatus);
        const proxStatus = obs.status === 'CONCLUIDA' ? 'REABERTA' : 'CONCLUIDA';
        const proxRotulo = obs.status === 'CONCLUIDA' ? 'Reabrir' : 'Concluir';
        const eventosHtml = Array.isArray(obs.eventos) && obs.eventos.length
          ? '<details class="route-campo-obs__hist"><summary>Histórico (' + obs.eventos.length + ')</summary>' +
            obs.eventos.map((e) =>
              '<div>' + escapeHtml(e.tipoEvento) + ' · ' + escapeHtml(formatarDataHoraPtBr(e.dataEvento)) + '</div>',
            ).join('') +
            '</details>'
          : '';
        return (
          '<div class="route-campo-obs__item" data-obs-cliente="' + escapeHtml(obs.idCliente) + '">' +
          '<div class="route-campo-obs__head">' +
          '<b>' + escapeHtml(tipoLbl) + '</b>' +
          '<span><span class="campo-badge">' + escapeHtml(stLbl) + '</span> ' +
          '<span class="campo-badge ' + classeBadgeSync(obs.syncStatus) + '">' + escapeHtml(syncLbl) + '</span></span>' +
          '</div>' +
          '<p class="route-campo-obs__desc">' + escapeHtml(obs.descricao) + '</p>' +
          (obs.syncErro ? '<div class="saved-route-item__meta" style="color:#991b1b">' + escapeHtml(obs.syncErro) + '</div>' : '') +
          '<div class="route-campo-obs__acoes">' +
          '<button type="button" class="mini" data-obs-acao="editar">Editar</button>' +
          '<button type="button" class="mini" data-obs-acao="status" data-novo-status="' + proxStatus + '">' + proxRotulo + '</button>' +
          '<button type="button" class="mini mini--danger" data-obs-acao="excluir">Excluir</button>' +
          '</div>' +
          eventosHtml +
          '</div>'
        );
      }).join('');
  }

  async function atualizarObservacoesDaRotaAtiva() {
    const alvo = campoWeb.obterRotaParaObservacao();
    await renderizarObservacoesDaRotaCampo(alvo?.idCliente || null);
  }

  function preencherTiposObservacaoModal(selecionado = 'VISITA_REALIZADA') {
    if (!els.campoObsTipo) return;
    els.campoObsTipo.innerHTML = TIPO_OBSERVACAO_CATALOGO.map((t) =>
      '<option value="' + t.id + '"' + (t.id === selecionado ? ' selected' : '') + '>' +
      escapeHtml(t.rotulo) + '</option>',
    ).join('');
  }

  function abrirModalCampoObs({ idClienteEdicao = null, latitude = null, longitude = null, idRotaCliente = null, descricao = '', tipoObservacao = 'VISITA_REALIZADA' } = {}) {
    const rotaAtiva = idRotaCliente ? { idCliente: idRotaCliente } : campoWeb.obterRotaParaObservacao();
    if (!rotaAtiva) {
      setStatus('Salve a rota usando "Salvar rotas offline" ou abra uma rota salva antes de registrar observações.', 'err');
      return;
    }
    let lat = latitude;
    let lon = longitude;
    if (lat == null || lon == null) {
      const posNav = navUI?.estado?.controlador?.posicao;
      if (posNav && posNav.latitude != null) {
        lat = posNav.latitude;
        lon = posNav.longitude;
      } else {
        const p0 = state.lista.pontos.find((p) => p.latitude != null && p.longitude != null);
        if (p0) {
          lat = p0.latitude;
          lon = p0.longitude;
        } else {
          const c = ol.proj.toLonLat(map.getView().getCenter());
          lon = c[0];
          lat = c[1];
        }
      }
    }
    state.rascunhoCampoObs = {
      idClienteEdicao,
      idRotaCliente: rotaAtiva.idCliente,
      latitude: Number(lat),
      longitude: Number(lon),
    };
    if (els.campoObsModalTitulo) {
      els.campoObsModalTitulo.textContent = idClienteEdicao ? 'Editar observação da rota' : 'Nova observação da rota';
    }
    if (els.campoObsRotaLabel) {
      els.campoObsRotaLabel.textContent = 'Vínculo: ' + (campoWeb.execucaoGpsAtiva && !campoWeb.execucaoGpsAtiva.simulado ? 'Rota GPS em execução' : 'Rota calculada');
    }
    if (els.campoObsCoordLabel) {
      els.campoObsCoordLabel.textContent = 'Ponto: ' + Number(lat).toFixed(5) + ', ' + Number(lon).toFixed(5);
    }
    preencherTiposObservacaoModal(tipoObservacao);
    if (els.campoObsDesc) els.campoObsDesc.value = descricao || '';
    if (els.campoObsErro) {
      els.campoObsErro.hidden = true;
      els.campoObsErro.textContent = '';
    }
    if (els.campoObsModal) els.campoObsModal.hidden = false;
  }

  function fecharModalCampoObs() {
    state.rascunhoCampoObs = null;
    if (els.campoObsModal) els.campoObsModal.hidden = true;
  }

  async function verificarRecuperacaoGpsCampo() {
    if (!els.campoGpsRecovery) return;
    const pendentes = await campoWeb.listarExecucoesGpsEmAndamento({ incluirSimuladas: false });
    if (!pendentes.length) {
      els.campoGpsRecovery.hidden = true;
      return;
    }
    const alvo = pendentes[0];
    els.campoGpsRecovery.dataset.rotaCliente = alvo.idCliente;
    if (els.campoGpsRecoveryTxt) {
      els.campoGpsRecoveryTxt.textContent =
        'Execução GPS anterior encontrada (' + (alvo.totalPontos || 0) + ' pontos capturados). Deseja salvar a trilha capturada?';
    }
    els.campoGpsRecovery.hidden = false;
  }

  const campoWeb = criarServicoCampoWeb({
    obterUsuarioId: () => state.usuarioId,
    aoMudarSync: atualizarIndicadorSyncCampo,
    aoMudar: () => {
      void renderizarRotasSalvasCampo();
    },
  });

  if (els.campoSyncRetry) {
    els.campoSyncRetry.addEventListener('click', () => {
      setStatus('Tentando sincronizar registros pendentes…', 'busy');
      void campoWeb.sincronizarAgora().then((r) => {
        if (r?.ok) setStatus('Sincronização concluída.', 'ok');
        else if (r?.message) setStatus(r.message, 'err');
      });
    });
  }

  if (els.campoGpsFinalizar) {
    els.campoGpsFinalizar.addEventListener('click', () => {
      const id = els.campoGpsRecovery?.dataset?.rotaCliente;
      if (!id) return;
      void campoWeb.recuperarExecucaoPendente(id, 'finalizar').then((res) => {
        if (els.campoGpsRecovery) els.campoGpsRecovery.hidden = true;
        if (res?.rota?.geometry && !res.rota.simulado) {
          state.idRotaGpsAtual = res.rota.idCliente;
          void reabrirRotaSalvaCampo(res.rota.idCliente);
        }
        setStatus('Trilha GPS recuperada e salva localmente.', 'ok');
      });
    });
  }

  if (els.campoGpsDescartar) {
    els.campoGpsDescartar.addEventListener('click', () => {
      const id = els.campoGpsRecovery?.dataset?.rotaCliente;
      if (!id) return;
      void campoWeb.recuperarExecucaoPendente(id, 'descartar').then(() => {
        if (els.campoGpsRecovery) els.campoGpsRecovery.hidden = true;
      });
    });
  }

  if (els.campoRotasLista) {
    els.campoRotasLista.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-acao-rota]');
      const card = ev.target.closest('[data-rota-id]');
      if (!btn || !card) return;
      const id = card.dataset.rotaId;
      if (btn.dataset.acaoRota === 'abrir') {
        void reabrirRotaSalvaCampo(id);
      } else if (btn.dataset.acaoRota === 'gpx') {
        void exportarRotaSalvaCampo(id);
      } else if (btn.dataset.acaoRota === 'obs') {
        void reabrirRotaSalvaCampo(id).then(() => {
          if (els.routeCampoObs) els.routeCampoObs.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        });
      } else if (btn.dataset.acaoRota === 'excluir') {
        if (navUI?.estado?.ativo && campoWeb.execucaoGpsAtiva?.idCliente === id) {
          setStatus('Encerre a navegação em andamento antes de excluir esta rota.', 'err');
          return;
        }
        const reg = await campoWeb.obterRota(id);
        if (!reg) return;
        const titulo = reg.titulo || (reg.tipoRota === 'GPS' ? 'Execução GPS' : 'Rota calculada');
        const confirmado = await pedirConfirmacaoCampo({
          titulo: 'Excluir rota salva',
          mensagem: `Deseja excluir localmente a rota "${titulo}"?`,
          itens: [
            'A rota salva será removida do armazenamento local do dispositivo.',
            'Observações, eventos e pontos GPS vinculados exclusivamente a esta rota também serão excluídos localmente.',
            'Outras rotas salvas, preferências do aplicativo e dados já sincronizados no servidor não serão afetados.',
          ],
          alerta: 'Esta exclusão local não pode ser desfeita neste dispositivo.',
          rotuloConfirmar: 'Excluir rota',
        });
        if (!confirmado) return;
        try {
          const estavaAtivaCalc = campoWeb.rotaCalculadaAtiva?.idCliente === id;
          const estavaAtivaGps = state.idRotaGpsAtual === id;
          await campoWeb.excluirRotaSalva(id);
          if (estavaAtivaGps) {
            state.idRotaGpsAtual = null;
            gpsTrailSource.clear();
          }
          if (estavaAtivaCalc) {
            if (state.rotaAtual?.idCliente === id) delete state.rotaAtual.idCliente;
            if (state.rotaPlanejadaOriginal?.rota?.idCliente === id) {
              delete state.rotaPlanejadaOriginal.rota.idCliente;
            }
          }
          await renderizarRotasSalvasCampo();
          await atualizarObservacoesDaRotaAtiva();
          setStatus('Rota salva excluída do dispositivo.', 'ok');
        } catch (err) {
          setStatus(err?.message || 'Não foi possível excluir a rota salva.', 'err');
        }
      }
    });
  }

  /* ─────────────── Ruas / passagens não oficiais locais ─────────────── */

  function baixarArquivoTextoWeb(conteudo, nomeArquivo, mimeType) {
    const blob = new Blob([conteudo], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nomeArquivo;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function baixarBytesBinariosWeb(bytes, nomeArquivo, mimeType = 'application/zip') {
    const blob = new Blob([bytes], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nomeArquivo;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function renderizarRuasNaoOficiais() {
    ruasNaoOficiaisSource.clear();
    const lista = Array.isArray(state.ruasNaoOficiais) ? state.ruasNaoOficiais : [];
    for (const rua of lista) {
      const geom = normalizarGeometriaRua(rua);
      if (contarVerticesGeometria(geom) < 2) continue;
      const feat = toOlFeature({
        type: 'Feature',
        geometry: geom,
        properties: { ruaId: rua.id, nome: rua.nome },
      });
      feat.setId(rua.id);
      ruasNaoOficiaisSource.addFeature(feat);
    }

    if (els.ruasCount) els.ruasCount.textContent = String(lista.length);
    if (els.ruasExportGeoJsonBtn) els.ruasExportGeoJsonBtn.hidden = lista.length === 0;
    if (!els.ruasLista) return;
    if (!lista.length) {
      els.ruasLista.innerHTML =
        '<p class="campo-vazio">Nenhuma rua não oficial registrada localmente.</p>';
      return;
    }
    els.ruasLista.innerHTML = lista
      .map((r) => {
        const dt = formatarDataHoraPtBr(r.dataRegistro);
        return (
          '<div class="saved-route-item" data-rua-id="' + escapeHtml(r.id) + '">' +
          '<div class="saved-route-item__top">' +
          '<b>' + escapeHtml(r.nome) + '</b>' +
          '<span class="campo-badge" style="color:#0f766e;border-color:#5eead4;background:#f0fdfa">' +
          Math.round(Number(r.extensaoMetros) || 0) + ' m</span>' +
          '</div>' +
          '<div class="saved-route-item__meta">' + escapeHtml(dt) +
          (r.observacao ? ' · ' + escapeHtml(r.observacao) : '') + '</div>' +
          '<div class="saved-route-item__acoes">' +
          '<button type="button" class="mini" data-rua-acao="focar">Ver no mapa</button>' +
          '<button type="button" class="mini" data-rua-acao="exportar">Exportar GeoJSON</button>' +
          '<button type="button" class="mini mini--danger" data-rua-acao="excluir">Excluir</button>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  async function carregarRuasNaoOficiais() {
    try {
      const lista = await campoWeb.listarRuasNaoOficiais();
      state.ruasNaoOficiais = Array.isArray(lista) ? lista : [];
      renderizarRuasNaoOficiais();
    } catch (err) {
      logger.error('ruas_nao_oficiais', 'carregar_falha', 'Falha ao carregar ruas não oficiais locais.', err);
    }
  }

  function abrirModalRuaNaoOficial() {
    if (!els.streetModal) return;
    const sel = state.draftStreetSelection;
    const extM = sel
      ? Math.round(Number(sel.extensaoMetros) || 0)
      : Math.round(calcularExtensaoLinhaMetros(state.draftStreetVertices || []));
    const totalVerts = sel
      ? sel.totalVertices
      : (state.draftStreetVertices || []).length;
    if (els.streetMetaInfo) {
      const rotuloCarto = sel?.naoOficialCartografia
        ? 'Rua não oficializada no mapa'
        : sel?.logradouro || 'Rua selecionada no mapa';
      els.streetMetaInfo.textContent =
        `${rotuloCarto} · ${totalVerts} ponto(s) do traçado · ${extM} m`;
    }
    if (els.streetMetaSub) {
      els.streetMetaSub.textContent =
        'O traçado completo fica salvo no aparelho e pode ser exportado (não altera o cálculo automático das rotas).';
    }
    if (els.streetNomeInput) els.streetNomeInput.value = '';
    if (els.streetObsInput) els.streetObsInput.value = '';
    if (els.streetFormErro) {
      els.streetFormErro.hidden = true;
      els.streetFormErro.textContent = '';
    }
    els.streetModal.hidden = false;
    setTimeout(() => els.streetNomeInput?.focus?.(), 30);
  }

  function fecharModalRuaNaoOficial({ limparRascunho = true } = {}) {
    if (els.streetModal) els.streetModal.hidden = true;
    if (limparRascunho) {
      state.draftStreetSelection = null;
      state.draftStreetVertices = [];
      state.streetSelectionError = '';
      renderizarRascunhoRuaMapa();
    }
  }

  function abrirDetalheRuaNaoOficial(rua) {
    if (!rua || !els.streetDetailModal) return;
    state.ruaSelecionada = rua;
    if (els.streetDetailTitulo) els.streetDetailTitulo.textContent = rua.nome;
    if (els.streetDetailMeta) {
      els.streetDetailMeta.textContent =
        `${Math.round(Number(rua.extensaoMetros) || 0)} m · registrada em ${formatarDataHoraPtBr(rua.dataRegistro)} · origem ${rua.origem || 'web'}`;
    }
    if (els.streetDetailObs) {
      els.streetDetailObs.textContent = rua.observacao || 'Registro salvo localmente para visualização e exportação (não altera o cálculo automático das rotas).';
    }
    els.streetDetailModal.hidden = false;
  }

  function fecharDetalheRuaNaoOficial() {
    state.ruaSelecionada = null;
    if (els.streetDetailModal) els.streetDetailModal.hidden = true;
  }

  function exportarRuasGeoJsonWeb(lista, nomeArquivo = 'ruas_nao_oficiais.geojson') {
    const fc = exportarRuasNaoOficiaisGeoJson(lista);
    baixarArquivoTextoWeb(JSON.stringify(fc, null, 2), nomeArquivo, 'application/geo+json;charset=utf-8');
    logger.info('ruas_nao_oficiais', 'exportar_geojson', `GeoJSON exportado (${fc.features.length} rua(s)).`, {
      quantidade: fc.features.length,
    });
    setStatus(`Arquivo ${nomeArquivo} exportado (${fc.features.length} via(s)).`, 'ok');
  }

  if (els.streetModalFechar) els.streetModalFechar.addEventListener('click', () => fecharModalRuaNaoOficial());
  if (els.streetModalCancelar) els.streetModalCancelar.addEventListener('click', () => fecharModalRuaNaoOficial());
  if (els.streetModalReselect) {
    els.streetModalReselect.addEventListener('click', () => {
      fecharModalRuaNaoOficial({ limparRascunho: true });
      iniciarDesenhoRua();
    });
  }
  if (els.streetDetailFechar) els.streetDetailFechar.addEventListener('click', fecharDetalheRuaNaoOficial);

  if (els.streetForm) {
    els.streetForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const nome = String(els.streetNomeInput?.value || '').trim();
      const obs = String(els.streetObsInput?.value || '').trim();
      const sel = state.draftStreetSelection;
      const resCriacao = criarRegistroRuaNaoOficial({
        nome,
        observacao: obs,
        geometry: sel?.geometry || null,
        coordenadas: sel?.geometry ? undefined : state.draftStreetVertices,
        featureIdOrigem: sel?.featureId ?? null,
        codLogOrigem: sel?.codLog ?? null,
        logradouroOrigem: sel?.logradouro ?? '',
        origem: 'web',
      });
      if (!resCriacao.ok) {
        logger.warn('ruas_nao_oficiais', 'validacao_rua_falhou', resCriacao.message);
        if (els.streetFormErro) {
          els.streetFormErro.hidden = false;
          els.streetFormErro.textContent = resCriacao.message;
        }
        return;
      }
      if (els.streetModalSalvar) els.streetModalSalvar.disabled = true;
      try {
        await campoWeb.salvarRuaNaoOficial(resCriacao.registro);
        fecharModalRuaNaoOficial({ limparRascunho: true });
        await carregarRuasNaoOficiais();
        logger.info('ruas_nao_oficiais', 'rua_salva', 'Rua/passagem não oficial registrada localmente.', {
          id: resCriacao.registro.id,
          extensaoMetros: resCriacao.registro.extensaoMetros,
          totalPontos: resCriacao.registro.totalPontos,
        });
        setStatus(`Rua não oficial "${resCriacao.registro.nome}" salva localmente.`, 'ok');
      } catch (err) {
        logger.error('ruas_nao_oficiais', 'salvar_rua_falha', 'Falha ao salvar rua não oficial.', err);
        if (els.streetFormErro) {
          els.streetFormErro.hidden = false;
          els.streetFormErro.textContent = err?.message || 'Não foi possível salvar a rua no dispositivo.';
        }
      } finally {
        if (els.streetModalSalvar) els.streetModalSalvar.disabled = false;
      }
    });
  }

  if (els.streetDetailExport) {
    els.streetDetailExport.addEventListener('click', () => {
      if (!state.ruaSelecionada) return;
      exportarRuasGeoJsonWeb([state.ruaSelecionada], 'ruas_nao_oficiais.geojson');
    });
  }

  if (els.streetDetailDelete) {
    els.streetDetailDelete.addEventListener('click', async () => {
      const rua = state.ruaSelecionada;
      if (!rua) return;
      const confirmado = await pedirConfirmacaoCampo({
        titulo: 'Excluir rua não oficial',
        mensagem: `Deseja excluir localmente "${rua.nome}"?`,
        alerta: 'O traçado local será removido do mapa e da exportação de ruas.',
        rotuloConfirmar: 'Excluir rua',
      });
      if (!confirmado) return;
      try {
        await campoWeb.excluirRuaNaoOficial(rua.id);
        fecharDetalheRuaNaoOficial();
        await carregarRuasNaoOficiais();
        logger.info('ruas_nao_oficiais', 'rua_excluida', 'Rua não oficial removida localmente.', { id: rua.id });
        setStatus(`Rua "${rua.nome}" removida localmente.`, 'ok');
      } catch (err) {
        logger.error('ruas_nao_oficiais', 'excluir_rua_falha', 'Falha ao excluir rua não oficial.', err);
        setStatus(err?.message || 'Não foi possível excluir a rua não oficial.', 'err');
      }
    });
  }

  if (els.ruasExportGeoJsonBtn) {
    els.ruasExportGeoJsonBtn.addEventListener('click', () => {
      if (!state.ruasNaoOficiais.length) return;
      exportarRuasGeoJsonWeb(state.ruasNaoOficiais, 'ruas_nao_oficiais.geojson');
    });
  }

  if (els.ruasLista) {
    els.ruasLista.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-rua-acao]');
      const card = ev.target.closest('[data-rua-id]');
      if (!btn || !card) return;
      const rua = state.ruasNaoOficiais.find((r) => r.id === card.dataset.ruaId);
      if (!rua) return;
      const acao = btn.dataset.ruaAcao;
      if (acao === 'focar') {
        const feat = ruasNaoOficiaisSource.getFeatureById(rua.id);
        if (feat) {
          const ext = feat.getGeometry().getExtent();
          if (!isEmpty(ext)) map.getView().fit(ext, { padding: [80, 80, 80, 80], duration: 400, maxZoom: 18 });
        }
        abrirDetalheRuaNaoOficial(rua);
      } else if (acao === 'exportar') {
        exportarRuasGeoJsonWeb([rua], 'ruas_nao_oficiais.geojson');
      } else if (acao === 'excluir') {
        state.ruaSelecionada = rua;
        els.streetDetailDelete?.click();
      }
    });
  }

  /* ─────────────── Logs locais e exportação de diagnóstico ─────────────── */

  function renderizarPainelLogs() {
    const resumo = logger.resumo();
    if (els.logsCount) els.logsCount.textContent = String(resumo.total);
    if (els.logsResumo) {
      els.logsResumo.textContent =
        resumo.total === 0
          ? 'Nenhum evento registrado nesta sessão.'
          : `${resumo.total} evento(s) · ${resumo.erros} erro(s) · ${resumo.avisos} aviso(s)`;
    }
  }

  persistenciaLogsBridge = {
    carregar: () => campoWeb.carregarLogsSistema(),
    salvar: (logs) => campoWeb.salvarLogsSistema(logs),
  };
  logger.subscribe(renderizarPainelLogs);

  if (els.logsExportZipBtn) {
    els.logsExportZipBtn.addEventListener('click', async () => {
      els.logsExportZipBtn.disabled = true;
      try {
        await logger.flush();
        const logs = logger.listar();
        const ruasGeoJson = exportarRuasNaoOficiaisGeoJson(state.ruasNaoOficiais);
        const ocorrenciasGeoJson = exportarOcorrenciasGeoJson(state.ocorrencias);
        const pacote = montarPacoteDiagnosticoLogs({
          logs,
          plataforma: 'web',
          versaoApp: '1.0.0',
          ruasNaoOficiaisGeoJson: ruasGeoJson,
          ocorrenciasGeoJson,
        });
        baixarBytesBinariosWeb(pacote.zipBytes, pacote.nomeArquivo, 'application/zip');
        logger.info('logs', 'exportar_pacote_zip', `Pacote de diagnóstico exportado (${pacote.nomeArquivo}).`, {
          totalLogs: logs.length,
          ruasIncluidas: ruasGeoJson.features.length,
          ocorrenciasIncluidas: ocorrenciasGeoJson.features.length,
        });
        if (els.logsExportFeedback) {
          els.logsExportFeedback.hidden = false;
          els.logsExportFeedback.className = 'gpx-feedback gpx-feedback--ok';
          els.logsExportFeedback.textContent = `Pacote ${pacote.nomeArquivo} baixado (${pacote.arquivos.length} arquivo(s)).`;
        }
        setStatus(`Pacote de logs ${pacote.nomeArquivo} exportado.`, 'ok');
      } catch (err) {
        logger.error('logs', 'exportar_pacote_falha', 'Falha ao gerar pacote ZIP de logs.', err);
        if (els.logsExportFeedback) {
          els.logsExportFeedback.hidden = false;
          els.logsExportFeedback.className = 'gpx-feedback gpx-feedback--err';
          els.logsExportFeedback.textContent = 'Não foi possível gerar o pacote de registros agora. Tente novamente.';
        }
        setStatus('Não foi possível gerar o pacote de registros.', 'err');
      } finally {
        els.logsExportZipBtn.disabled = false;
      }
    });
  }

  if (els.campoLimparDadosLocais) {
    els.campoLimparDadosLocais.addEventListener('click', async () => {
      const navAtiva = !!(navUI?.estado?.ativo);
      if (navAtiva) {
        const prosseguirNav = await pedirConfirmacaoCampo({
          titulo: 'Navegação em andamento',
          mensagem: 'Existe uma navegação em andamento neste momento. Limpar os dados locais agora irá interromper e descartar a navegação atual.',
          alerta: 'Confirme primeiro se deseja interromper a navegação em andamento para prosseguir com a limpeza local.',
          rotuloConfirmar: 'Interromper navegação e continuar',
        });
        if (!prosseguirNav) return;
      }

      const confirmado = await pedirConfirmacaoCampo({
        titulo: 'Limpar dados locais',
        mensagem: 'Esta ação removerá permanentemente do armazenamento local deste dispositivo:',
        itens: [
          'Todas as rotas salvas offline;',
          'Todos os percursos GPS gravados e pontos de trilha locais;',
          'Todas as observações de campo e históricos locais;',
          'Todas as ocorrências locais (cache offline, alertas e marcadores na tela);',
          'Todas as ruas/passagens não oficiais registradas localmente;',
          'Registros temporários e fila pendente de sincronização local.',
        ],
        alerta:
          'Ação irreversível nos dados locais deste dispositivo. Suas preferências do trajeto, configurações, identificação e planejamento de visitas serão preservados.',
        rotuloConfirmar: 'Limpar dados locais',
      });
      if (!confirmado) return;

      const falhas = [];
      try {
        if (navAtiva && navUI) {
          navUI.aoCalcularRota();
        }
        try {
          await campoWeb.limparDadosLocais({ forcarInterrupcaoNavegacao: true });
        } catch (err) {
          falhas.push('armazenamento local (' + (err?.message || 'erro') + ')');
        }
        try {
          clienteRede.limparOcorrenciasLocais?.();
        } catch (err) {
          falhas.push('cache de ocorrências (' + (err?.message || 'erro') + ')');
        }

        const modoRede = await clienteRede.resolverModo();
        if (modoRede?.modo === 'servidor') {
          try {
            const resLimpar = await fetch('/api/ocorrencias/limpar', { method: 'POST' });
            if (!resLimpar.ok) {
              falhas.push(`servidor local HTTP ${resLimpar.status}`);
            }
          } catch (err) {
            falhas.push('servidor local (' + (err?.message || 'falha de rede') + ')');
          }
        }

        routeSource.clear();
        gpsTrailSource.clear();
        routeObsSource.clear();
        altRouteSource.clear();
        occSegmentHighlightSource.clear();
        ruasNaoOficiaisSource.clear();
        draftStreetSource.clear();
        pontosTrilhaAoVivo = [];
        state.rotaAtual = null;
        state.rotaPlanejadaOriginal = null;
        state.idRotaGpsAtual = null;
        state.rotasDisponiveis = [];
        state.rotaSelecionadaId = null;
        state.comparacaoAlternativas = null;
        state.ocorrencias = [];
        state.ruasNaoOficiais = [];
        state.draftStreetVertices = [];
        state.drawingStreet = false;
        stopPickingOccurrence();
        stopPickingOccurrenceEnd({ reabrirModal: false });
        atualizarBannerDesenhoRua();
        atualizarCursorSelecaoMapa();
        fecharModalRegistroOcorrencia();
        fecharDetalheOcorrencia();
        fecharModalRuaNaoOficial();
        fecharDetalheRuaNaoOficial();
        renderizarOcorrenciasMapa();
        renderizarRuasNaoOficiais();
        limparFeedbackGpx();
        limparFeedbackSaveOffline();
        if (els.exportGpx) els.exportGpx.hidden = true;
        if (els.saveRouteOffline) els.saveRouteOffline.hidden = true;
        if (els.addRouteObs) els.addRouteObs.hidden = true;
        if (els.startNav) els.startNav.hidden = true;
        if (els.legendAlt) els.legendAlt.hidden = true;
        if (els.routeAlternatives) {
          els.routeAlternatives.hidden = true;
          els.routeAlternatives.innerHTML = '';
        }
        if (els.routeOccurrences) {
          els.routeOccurrences.hidden = true;
          els.routeOccurrences.innerHTML = '';
        }
        if (els.routeCampoObs) {
          els.routeCampoObs.hidden = true;
          els.routeCampoObs.innerHTML = '';
        }
        if (els.campoGpsRecovery) els.campoGpsRecovery.hidden = true;
        if (els.resultBlock) els.resultBlock.hidden = true;
        atualizarLegenda([]);
        await renderizarRotasSalvasCampo();
        if (falhas.length) {
          const msgFalha = 'Limpeza concluída parcialmente com falhas em: ' + falhas.join('; ');
          logger.error('limpeza', 'limpar_dados_parcial', msgFalha, null, { falhas });
          setStatus(msgFalha, 'err');
        } else {
          logger.info('limpeza', 'limpar_dados_locais', 'Dados locais permanentes removidos (preferências preservadas).');
          setStatus('Dados locais limpos permanentemente (preferências e configurações preservadas).', 'ok');
        }
      } catch (err) {
        logger.error('limpeza', 'limpar_dados_falha', 'Não foi possível limpar os dados locais.', err);
        setStatus(err?.message || 'Não foi possível limpar os dados locais.', 'err');
      }
    });
  }

  if (els.saveRouteOffline) {
    els.saveRouteOffline.addEventListener('click', async () => {
      const rotaCalc =
        state.rotaAtual && state.rotaAtual.ok !== false && !state.rotaAtual.parcial
          ? state.rotaAtual
          : null;
      const rotaOrig =
        state.rotaPlanejadaOriginal?.rota &&
        state.rotaPlanejadaOriginal.rota.ok !== false &&
        !state.rotaPlanejadaOriginal.rota.parcial
          ? state.rotaPlanejadaOriginal.rota
          : null;
      const temGpsSessao = !!campoWeb.obterUltimaExecucaoGpsSessao();
      if (!rotaCalc && !rotaOrig && !temGpsSessao) return;

      els.saveRouteOffline.disabled = true;
      limparFeedbackSaveOffline();
      try {
        const pontos =
          state.rotaPlanejadaOriginal?.pontos?.length
            ? state.rotaPlanejadaOriginal.pontos
            : state.lista.pontos;
        const res = await campoWeb.salvarRotasOffline({
          rotaCalculada: rotaCalc,
          rotaCalculadaOriginal: rotaOrig,
          pontos,
          modo: state.modo,
          circular: state.circuito,
        });
        if (res?.rotaCalculada) {
          if (state.rotaAtual) state.rotaAtual.idCliente = res.rotaCalculada.idCliente;
          if (state.rotaPlanejadaOriginal?.rota) {
            state.rotaPlanejadaOriginal.rota.idCliente = res.rotaCalculada.idCliente;
          }
        }
        if (res?.rotaGps) {
          state.idRotaGpsAtual = res.rotaGps.idCliente;
        }
        await renderizarRotasSalvasCampo();
        await atualizarObservacoesDaRotaAtiva();
        const msg = res?.jaExistia
          ? 'As rotas atuais já estão salvas offline no dispositivo (nenhuma duplicação criada).'
          : res?.rotaCalculada && res?.rotaGps
            ? 'Rota calculada e trajeto GPS salvos no dispositivo para uso offline.'
            : 'Rota salva no dispositivo (disponível offline).';
        mostrarFeedbackSaveOffline(msg, 'ok');
        setStatus(msg, 'ok');
      } catch (err) {
        const msg = err?.message || 'Não foi possível salvar as rotas offline.';
        mostrarFeedbackSaveOffline(msg, 'err');
        setStatus(msg, 'err');
      } finally {
        els.saveRouteOffline.disabled = false;
      }
    });
  }

  if (els.addRouteObs) {
    els.addRouteObs.addEventListener('click', () => startPickingRouteObs());
  }

  if (els.navAddObs) {
    els.navAddObs.addEventListener('click', () => {
      const pos = navUI?.estado?.controlador?.posicao;
      if (pos && pos.latitude != null) {
        abrirModalCampoObs({ latitude: pos.latitude, longitude: pos.longitude });
      } else {
        startPickingRouteObs();
      }
    });
  }

  if (els.campoObsFechar) els.campoObsFechar.addEventListener('click', fecharModalCampoObs);
  if (els.campoObsCancelar) els.campoObsCancelar.addEventListener('click', fecharModalCampoObs);

  if (els.campoObsForm) {
    els.campoObsForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const rasc = state.rascunhoCampoObs;
      if (!rasc) return;
      const tipoObservacao = els.campoObsTipo ? els.campoObsTipo.value : 'VISITA_REALIZADA';
      const descricao = els.campoObsDesc ? els.campoObsDesc.value : '';
      try {
        if (rasc.idClienteEdicao) {
          await campoWeb.editarObservacao({
            idCliente: rasc.idClienteEdicao,
            tipoObservacao,
            descricao,
          });
          setStatus('Observação atualizada localmente.', 'ok');
        } else {
          await campoWeb.criarObservacao({
            idRotaCliente: rasc.idRotaCliente,
            latitude: rasc.latitude,
            longitude: rasc.longitude,
            tipoObservacao,
            descricao,
          });
          setStatus('Observação salva no dispositivo e vinculada à rota.', 'ok');
        }
        fecharModalCampoObs();
        await renderizarObservacoesDaRotaCampo(rasc.idRotaCliente);
      } catch (err) {
        if (els.campoObsErro) {
          els.campoObsErro.hidden = false;
          els.campoObsErro.textContent = err.message || 'Erro ao salvar observação.';
        }
      }
    });
  }

  if (els.routeCampoObs) {
    els.routeCampoObs.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-obs-acao]');
      const card = ev.target.closest('[data-obs-cliente]');
      if (!btn || !card) return;
      const idCliente = card.dataset.obsCliente;
      const obs = await campoWeb.repositorio.driver.getObservacao(idCliente);
      if (!obs) return;

      if (btn.dataset.obsAcao === 'editar') {
        abrirModalCampoObs({
          idClienteEdicao: obs.idCliente,
          idRotaCliente: obs.idRotaCliente,
          latitude: obs.latitude,
          longitude: obs.longitude,
          descricao: obs.descricao,
          tipoObservacao: obs.tipoObservacao,
        });
      } else if (btn.dataset.obsAcao === 'status') {
        const novoStatus = btn.dataset.novoStatus;
        await campoWeb.alterarStatusObservacao({ idCliente: obs.idCliente, novoStatus });
        await renderizarObservacoesDaRotaCampo(obs.idRotaCliente);
        setStatus('Status da observação atualizado no dispositivo.', 'ok');
      } else if (btn.dataset.obsAcao === 'excluir') {
        const tipoLbl = campoWeb.rotuloTipoObservacao(obs.tipoObservacao);
        const confirmado = await pedirConfirmacaoCampo({
          titulo: 'Excluir observação',
          mensagem: `Deseja excluir localmente a observação "${tipoLbl}" (${obs.descricao || ''})?`,
          alerta: 'A observação e seu histórico local serão removidos sem afetar a rota nem outras observações.',
          rotuloConfirmar: 'Excluir observação',
        });
        if (!confirmado) return;
        try {
          await campoWeb.excluirObservacao(obs.idCliente);
          await renderizarObservacoesDaRotaCampo(obs.idRotaCliente);
          setStatus('Observação excluída do dispositivo.', 'ok');
        } catch (err) {
          setStatus(err?.message || 'Não foi possível excluir a observação.', 'err');
        }
      }
    });
  }

  /* ─────────────── Planejamento de visitas (ACS) & bottom sheet móvel ─────────────── */

  function atualizarResumoSheetWeb() {
    if (!els.sheetSummaryText) return;
    if (state.rotaAtual && state.rotaAtual.distance != null) {
      const d = formatDistance(state.rotaAtual.distance);
      els.sheetSummaryText.textContent = `Rota · ${d.v} ${d.u}`;
    } else if (state.planoVisitas?.visitas?.length) {
      els.sheetSummaryText.textContent = `Planejamento · ${state.planoVisitas.visitas.length} visita(s)`;
    } else {
      els.sheetSummaryText.textContent = 'Planejamento e trajeto';
    }
    if (els.sheetSummaryBadge) {
      if (state.rotaAtual) {
        els.sheetSummaryBadge.hidden = false;
        els.sheetSummaryBadge.textContent = `${state.lista.pontos.length} ponto(s)`;
      } else if (state.pacientesTerritorio.length) {
        els.sheetSummaryBadge.hidden = false;
        els.sheetSummaryBadge.textContent = `${state.pacientesTerritorio.length} pac.`;
      } else {
        els.sheetSummaryBadge.hidden = true;
      }
    }
  }

  function mostrarFeedbackVisitas(msg, tipo = 'ok') {
    if (!els.visitFeedback) return;
    if (!msg) {
      els.visitFeedback.hidden = true;
      els.visitFeedback.textContent = '';
      return;
    }
    els.visitFeedback.hidden = false;
    els.visitFeedback.className = 'gpx-feedback gpx-feedback--' + (tipo === 'err' ? 'err' : 'ok');
    els.visitFeedback.textContent = msg;
  }

  async function persistirPlanejamentoWeb() {
    const payload = {
      pacientes: state.pacientesTerritorio,
      plano: state.planoVisitas,
      periodo: state.periodoPlanejamento,
      capacidadeVisitas: state.capacidadeVisitas,
      atualizadoEm: new Date().toISOString(),
    };
    try {
      window.localStorage.setItem('siga_rotas_planejamento_visitas_v1', JSON.stringify(payload));
    } catch {
      /* ignora quota localStorage */
    }
    try {
      const drv = campoWeb?.repositorio?.driver;
      if (drv?.savePlanoVisitas) await drv.savePlanoVisitas(payload);
    } catch {
      /* mantém localStorage */
    }
  }

  async function aplicarMudancaPlanoWeb(novoPlano, msgFeedback = null) {
    if (!novoPlano) return;
    state.planoVisitas = novoPlano;
    state.pacientesTerritorio = Array.isArray(novoPlano.pacientes)
      ? novoPlano.pacientes
      : state.pacientesTerritorio;
    state.capacidadeVisitas = novoPlano.capacidadeVisitas ?? null;
    if (els.visitCapacityInput) {
      els.visitCapacityInput.value =
        state.capacidadeVisitas != null ? String(state.capacidadeVisitas) : '';
    }
    renderizarPlanejamentoVisitasWeb();
    atualizarResumoSheetWeb();
    await persistirPlanejamentoWeb();
    if (msgFeedback) {
      mostrarFeedbackVisitas(msgFeedback, 'ok');
      setStatus(msgFeedback, 'ok');
    }
  }

  async function carregarPlanejamentoWeb() {
    let carregado = null;
    try {
      const drv = campoWeb?.repositorio?.driver;
      if (drv?.getPlanoVisitas) carregado = await drv.getPlanoVisitas();
    } catch {
      carregado = null;
    }
    if (!carregado) {
      try {
        const raw = window.localStorage.getItem('siga_rotas_planejamento_visitas_v1');
        if (raw) carregado = JSON.parse(raw);
      } catch {
        carregado = null;
      }
    }
    if (carregado && Array.isArray(carregado.pacientes)) {
      state.pacientesTerritorio = carregado.pacientes;
      state.periodoPlanejamento = normalizarPeriodoPlanejamento(
        carregado.periodo || carregado.plano?.periodo?.tipo || 'livre',
      );
      state.planoVisitas = carregado.plano || (carregado.pacientes.length
        ? planejarVisitasPeriodo(carregado.pacientes, { periodo: state.periodoPlanejamento })
        : null);
      state.capacidadeVisitas =
        carregado.capacidadeVisitas ?? state.planoVisitas?.capacidadeVisitas ?? null;
    }
    if (els.visitCapacityInput) {
      els.visitCapacityInput.value =
        state.capacidadeVisitas != null ? String(state.capacidadeVisitas) : '';
    }
    document.querySelectorAll('input[name="visit_periodo"]').forEach((r) => {
      r.checked = r.value === state.periodoPlanejamento;
    });
    renderizarPlanejamentoVisitasWeb();
    atualizarResumoSheetWeb();
  }

  function calcularSugestoesVisitasWeb() {
    if (!state.rotaAtual?.geometry || !state.pacientesTerritorio.length) return [];
    return sugerirVisitasProximasAoTrajeto({
      pacientes: state.pacientesTerritorio,
      visitasPlanejadas: state.planoVisitas?.visitas || [],
      routeGeometry: state.rotaAtual.geometry,
      raioMetros: 220,
      limite: 5,
    });
  }

  function renderizarMarcadoresVisitasMapa(visitasPlano, sugestoes) {
    visitSource.clear();
    const mapa = new Map();
    for (const v of visitasPlano || []) {
      if (v?.latitude != null && v?.longitude != null) {
        mapa.set(v.pacienteId || v.id, {
          ...v,
          planejada: v.ordemPlanejamento != null || v.planejada === true,
          status: v.visitado ? STATUS_VISITA.REALIZADA : v.status,
        });
      }
    }
    for (const s of sugestoes || []) {
      const key = s.pacienteId || s.id;
      if (!mapa.has(key) && s.latitude != null && s.longitude != null) {
        mapa.set(key, {
          ...s,
          planejada: false,
          status: STATUS_VISITA.OPORTUNISTICA_SUGERIDA,
        });
      }
    }
    const lista = [...mapa.values()];
    if (els.legendVisits) els.legendVisits.hidden = lista.length === 0;
    for (const v of lista) {
      visitSource.addFeature(
        new ol.Feature({
          geometry: new ol.geom.Point(ol.proj.fromLonLat([v.longitude, v.latitude])),
          visitaId: v.id,
          status: v.status,
          planejada: v.planejada === true,
          nome: formatarNomePessoa(v.nome) || v.nome,
        }),
      );
    }
  }

  function localizarVisitaPorIdWeb(identificador) {
    if (!identificador) return null;
    const listaPlano = Array.isArray(state.planoVisitas?.visitas) ? state.planoVisitas.visitas : [];
    const emPlano = listaPlano.find(
      (v) => v.id === identificador || v.pacienteId === identificador || v.idPaciente === identificador,
    );
    if (emPlano) return emPlano;
    const emTerritorio = (state.pacientesTerritorio || []).find(
      (p) => p.id === identificador || p.pacienteId === identificador || p.idPaciente === identificador,
    );
    if (emTerritorio) return emTerritorio;
    return (
      calcularSugestoesVisitasWeb().find(
        (s) => s.id === identificador || s.pacienteId === identificador || s.idPaciente === identificador,
      ) || null
    );
  }

  function fecharModalDetalheVisitaWeb() {
    state.visitaDetalheId = null;
    if (els.visitDetailModal) els.visitDetailModal.hidden = true;
  }

  function abrirModalDetalheVisitaWeb(identificador) {
    const visita = localizarVisitaPorIdWeb(identificador);
    if (!visita || !els.visitDetailModal) return;
    const detalhe = descreverDetalhesVisita(visita);
    if (!detalhe) return;
    state.visitaDetalheId = visita.id || visita.pacienteId || identificador;

    if (els.visitDetailTitulo) els.visitDetailTitulo.textContent = detalhe.nome;
    if (els.visitDetailSubtitulo) {
      els.visitDetailSubtitulo.textContent =
        detalhe.idPacienteTexto !== 'Não informado'
          ? `ID ${detalhe.idPacienteTexto}`
          : 'Base territorial';
    }
    if (els.visitDetailInfo) {
      const linhas = [
        ['ID', detalhe.idPacienteTexto],
        ['Endereço digital (Plus Code)', detalhe.enderecoDigitalTexto],
        ['Prioridade', detalhe.prioridadeTexto],
        ...(detalhe.condicaoTexto ? [['Condição', detalhe.condicaoTexto]] : []),
        ['Última visita', detalhe.ultimaVisitaTexto],
        ['Situação no planejamento', detalhe.situacaoPlanejamentoTexto],
        ['Status da visita atual', detalhe.statusVisitaTexto],
      ];
      els.visitDetailInfo.innerHTML = linhas
        .map(
          ([k, val]) =>
            `<div class="visit-detail-row"><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(val)}</dd></div>`,
        )
        .join('');
    }
    els.visitDetailModal.hidden = false;
  }

  function incluirVisitasNoTrajetoWeb(visitas) {
    const validas = (visitas || []).filter((v) => v?.latitude != null && v?.longitude != null);
    if (!validas.length) return;
    for (const v of validas) {
      const jaExiste = state.lista.pontos.some(
        (p) =>
          p.latitude != null &&
          p.longitude != null &&
          Math.abs(p.latitude - v.latitude) < 0.00005 &&
          Math.abs(p.longitude - v.longitude) < 0.00005,
      );
      if (jaExiste) continue;
      const vazio = state.lista.pontos.find((p) => p.latitude == null && p.tipo !== TIPOS.DESTINO);
      const patch = {
        latitude: v.latitude,
        longitude: v.longitude,
        enderecoDigital: v.enderecoDigital || '',
        status: STATUS.CONVERTIDO,
        origem: v.enderecoDigital ? 'codigo' : 'coordenada',
        mensagem: `Visita: ${v.nome}`,
      };
      if (vazio) {
        atualizarPonto(state.lista, vazio.id, patch);
      } else {
        adicionarPonto(state.lista, patch);
      }
    }
    renderizarPontos();
    atualizarMarcadores();
    const msg =
      validas.length === 1
        ? `Visita "${validas[0].nome}" incluída no trajeto (ainda pendente até confirmação da visita).`
        : `${validas.length} visita(s) planejada(s) aplicada(s) ao trajeto na ordem definida.`;
    mostrarFeedbackVisitas(msg, 'ok');
    setStatus(msg, 'ok');
    atualizarResumoSheetWeb();
  }

  function rotuloPrioridadeWeb(p) {
    if (p === 'alta') return 'Alta';
    if (p === 'baixa') return 'Baixa';
    return 'Média';
  }

  function renderizarPlanejamentoVisitasWeb() {
    const pacientes = state.pacientesTerritorio || [];
    const visitasPlano = Array.isArray(state.planoVisitas?.visitas) ? state.planoVisitas.visitas : [];
    const planejadasPendentes = obterVisitasPlanejadasOrdenadas(state.planoVisitas, { incluirVisitadas: false });
    const sugestoes = calcularSugestoesVisitasWeb();
    const realizadas = visitasPlano.filter((v) => v.visitado === true || v.status === STATUS_VISITA.REALIZADA).length;
    const capEfetiva = state.capacidadeVisitas ?? state.planoVisitas?.capacidadeVisitas ?? null;

    const pontoRef =
      state.localizacaoAtual ||
      (state.lista.pontos[0]?.latitude != null ? state.lista.pontos[0] : null);
    const recRes = visitasPlano.length
      ? recomendarVisitasParaPlanejamento(state.planoVisitas, { limite: 12, pontoReferencia: pontoRef })
      : { recomendacoes: [], totalElegiveis: 0 };
    const recomendacoes = recRes.recomendacoes || [];
    const recusadosCount = Array.isArray(state.planoVisitas?.recusadosIds)
      ? state.planoVisitas.recusadosIds.length
      : 0;

    if (els.visitPacientesCount) els.visitPacientesCount.textContent = String(pacientes.length);
    if (els.visitSummaryBadge) {
      els.visitSummaryBadge.textContent = `${planejadasPendentes.length} plano · ${realizadas}/${visitasPlano.length} visitadas`;
    }
    if (els.visitCapacityMeta) {
      els.visitCapacityMeta.textContent =
        capEfetiva != null ? `${planejadasPendentes.length}/${capEfetiva} vagas` : 'Livre';
    }
    if (els.visitExportActions) els.visitExportActions.hidden = pacientes.length === 0;
    if (els.visitPlanActions) els.visitPlanActions.hidden = pacientes.length === 0;
    if (els.visitSearchWrap) els.visitSearchWrap.hidden = pacientes.length === 0;
    if (els.visitApplyRouteBtn) {
      els.visitApplyRouteBtn.hidden = planejadasPendentes.length === 0;
      els.visitApplyRouteBtn.textContent = `Aplicar à rota (${planejadasPendentes.length})`;
    }
    if (els.visitClearBtn) els.visitClearBtn.hidden = pacientes.length === 0;

    renderizarMarcadoresVisitasMapa(visitasPlano, sugestoes);

    const substituindoObj = state.substituindoVisitaId
      ? planejadasPendentes.find((v) => v.id === state.substituindoVisitaId) || null
      : null;
    if (!substituindoObj) {
      state.substituindoVisitaId = null;
      state.buscaSubstituicao = '';
    }
    if (els.visitReplaceBanner) {
      if (substituindoObj) {
        els.visitReplaceBanner.hidden = false;
        const disponiveisSubst = pesquisarPacientesPlanejamento(
          state.planoVisitas,
          state.buscaSubstituicao || '',
          { filtro: 'disponiveis', limite: 20 },
        );
        const listaHtml = disponiveisSubst.length
          ? disponiveisSubst
              .map(
                (item) =>
                  '<div class="visit-replace-picker__item">' +
                  `<div><b>${escapeHtml(formatarNomePessoa(item.nome))}</b>` +
                  (item.idPaciente ? ` <small>(ID ${escapeHtml(item.idPaciente)})</small>` : '') +
                  `<br /><small>${escapeHtml(item.enderecoDigital || 'Sem Plus Code')} · ${escapeHtml(item.prioridadeLabel)}</small></div>` +
                  `<button type="button" class="mini mini--accent" data-visit-replace-target="${escapeHtml(item.id)}">Selecionar</button>` +
                  '</div>',
              )
              .join('')
          : '<div class="campo-vazio">Nenhum paciente disponível na base territorial para este filtro.</div>';
        if (els.visitReplaceBanner.dataset.replaceTargetId !== String(substituindoObj.id)) {
          els.visitReplaceBanner.dataset.replaceTargetId = String(substituindoObj.id);
          els.visitReplaceBanner.innerHTML =
            '<div class="visit-replace-banner__head">' +
            `<span>Substituindo vaga <b>#${substituindoObj.ordemPlanejamento ?? ''} (${escapeHtml(formatarNomePessoa(substituindoObj.nome))})</b></span>` +
            '<button type="button" class="mini" id="visit-replace-cancel">Cancelar</button>' +
            '</div>' +
            `<input type="search" class="visit-replace-picker__input" id="visit-replace-search" placeholder="Filtrar paciente disponível da base territorial..." value="${escapeHtml(state.buscaSubstituicao || '')}" />` +
            `<div class="visit-replace-picker__list" id="visit-replace-picker-list">${listaHtml}</div>`;
        } else {
          const listEl = els.visitReplaceBanner.querySelector('#visit-replace-picker-list');
          if (listEl) listEl.innerHTML = listaHtml;
        }
      } else {
        els.visitReplaceBanner.hidden = true;
        delete els.visitReplaceBanner.dataset.replaceTargetId;
        els.visitReplaceBanner.innerHTML = '';
      }
    }

    if (els.visitSearchResults) {
      const q = state.buscaVisitas.trim();
      if (!q || !visitasPlano.length) {
        els.visitSearchResults.hidden = true;
        els.visitSearchResults.innerHTML = '';
      } else {
        const achados = pesquisarPacientesPlanejamento(state.planoVisitas, q, { limite: 15 });
        els.visitSearchResults.hidden = false;
        if (!achados.length) {
          els.visitSearchResults.innerHTML = '<div class="campo-vazio">Nenhum paciente encontrado.</div>';
        } else {
          els.visitSearchResults.innerHTML = achados
            .map((item) => {
              const tag = item.visitado
                ? 'Visitado (SIM)'
                : item.ordemPlanejamento != null
                  ? `Plano #${item.ordemPlanejamento}`
                  : item.rotuloTempo;
              const elegivelPlano = !item.visitado && item.ordemPlanejamento == null && !item.planejado;
              const btnPlano = substituindoObj && elegivelPlano && item.id !== substituindoObj.id
                ? `<button type="button" class="mini mini--accent" data-visit-replace-target="${escapeHtml(item.id)}">⇄ Substituir</button>`
                : elegivelPlano
                  ? `<button type="button" class="mini" data-visit-plan-add="${escapeHtml(item.id)}">+ Planejar</button>`
                  : '';
              return (
                '<div class="visit-search-item">' +
                '<div><b>' +
                escapeHtml(item.nome) +
                '</b>' +
                (item.idPaciente ? ` <small>(${escapeHtml(item.idPaciente)})</small>` : '') +
                '<br /><small>' +
                escapeHtml(item.enderecoDigital || 'Sem Plus Code') +
                ' · ' +
                escapeHtml(item.prioridadeLabel) +
                ' · ' +
                escapeHtml(tag) +
                (item.condicao ? ' · ' + escapeHtml(item.condicao) : '') +
                '</small></div>' +
                `<div style="display:flex;gap:4px">${btnPlano}<button type="button" class="mini" data-visit-add-route="${escapeHtml(item.id)}">+ Rota</button></div>` +
                '</div>'
              );
            })
            .join('');
        }
      }
    }

    if (els.visitSuggestionsBox) {
      if (!sugestoes.length) {
        els.visitSuggestionsBox.hidden = true;
        els.visitSuggestionsBox.innerHTML = '';
      } else {
        els.visitSuggestionsBox.hidden = false;
        els.visitSuggestionsBox.innerHTML =
          '<div class="visit-suggestions__title">Sugestões próximas ao trajeto (' +
          sugestoes.length +
          ')</div>' +
          sugestoes
            .map(
              (s) =>
                '<div class="visit-suggestion-item">' +
                '<div><b>' +
                escapeHtml(s.nome) +
                '</b><br /><small>' +
                Math.round(s.distanciaTrajetoMetros || 0) +
                ' m da rota · ' +
                escapeHtml(s.motivoResumo || `Prioridade ${Math.round(s.pontuacaoPrioridade || 0)}`) +
                '</small></div>' +
                '<button type="button" class="mini mini--accent" data-visit-add-route="' +
                escapeHtml(s.id) +
                '">+ Rota</button>' +
                '</div>',
            )
            .join('');
      }
    }

    if (els.visitStatusFilters) {
      els.visitStatusFilters.hidden = visitasPlano.length === 0;
      els.visitStatusFilters.querySelectorAll('[data-visit-filter]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.visitFilter === state.filtroStatusVisitas);
      });
    }

    if (els.visitList) {
      if (!visitasPlano.length) {
        els.visitList.innerHTML =
          '<p class="campo-vazio">Importe uma planilha Excel (.xlsx) no padrão de 7 colunas (id_paciente, nome_paciente, endereco_digital, ultima_visita, condicao, ordem_planejamento e visitado). A prioridade é calculada automaticamente.</p>';
      } else if (state.filtroStatusVisitas === 'recomendacoes') {
        els.visitList.innerHTML = '';
      } else {
        let listaExibida = [];
        if (state.filtroStatusVisitas === 'planejadas') {
          listaExibida = planejadasPendentes;
        } else if (state.filtroStatusVisitas === 'realizada') {
          listaExibida = visitasPlano.filter((v) => v.visitado === true || v.status === STATUS_VISITA.REALIZADA);
        } else if (state.filtroStatusVisitas === 'nao_realizada') {
          listaExibida = visitasPlano.filter((v) => v.status === STATUS_VISITA.NAO_REALIZADA && !v.visitado);
        } else {
          listaExibida = visitasPlano.slice(0, 50);
        }

        if (!listaExibida.length) {
          els.visitList.innerHTML =
            state.filtroStatusVisitas === 'planejadas'
              ? '<p class="campo-vazio">Nenhuma visita pendente com ordem de planejamento. Aceite recomendações ou busque pacientes.</p>'
              : '<p class="campo-vazio">Nenhuma visita neste filtro.</p>';
        } else {
          els.visitList.innerHTML = listaExibida
            .map((v, idx) => {
              const meta = STATUS_VISITA_META[v.status] || STATUS_VISITA_META[STATUS_VISITA.PLANEJADA];
              const localTxt = v.enderecoDigital || `${Number(v.latitude).toFixed(5)}, ${Number(v.longitude).toFixed(5)}`;
              const tempo = calcularTempoTranscorrido(v.ultimaVisitaEm);
              const ultimaTxt = tempo.ultimaVisitaIso
                ? `${formatarDataPtBr(tempo.ultimaVisitaIso)} (${tempo.rotuloTempo})`
                : 'Histórico ausente';
              const isPlanejada = state.filtroStatusVisitas === 'planejadas';
              const ordemPrefix = v.ordemPlanejamento != null ? `#${v.ordemPlanejamento} · ` : '';
              return (
                '<div class="visit-card" data-visit-id="' +
                escapeHtml(v.id) +
                '">' +
                '<div class="visit-card__top">' +
                '<button type="button" class="visit-card__name" data-visit-focus="' +
                escapeHtml(v.id) +
                '">' +
                escapeHtml(ordemPrefix + (formatarNomePessoa(v.nome) || v.nome)) +
                '</button>' +
                '<span class="campo-badge" style="color:' +
                meta.cor +
                ';background:' +
                meta.fundo +
                ';border-color:' +
                meta.cor +
                '">' +
                escapeHtml(v.visitado ? 'Visitado (SIM)' : rotuloPrioridadeWeb(v.prioridadeCronograma)) +
                '</span></div>' +
                '<div class="visit-card__meta">' +
                (v.idPaciente ? `ID ${escapeHtml(v.idPaciente)} · ` : '') +
                escapeHtml(localTxt) +
                ' · Última: ' +
                escapeHtml(ultimaTxt) +
                '</div>' +
                (v.condicao
                  ? '<div class="visit-card__reasons">Condição: ' + escapeHtml(v.condicao) + '</div>'
                  : '') +
                '<div class="visit-card__actions">' +
                (isPlanejada
                  ? `<button type="button" class="mini" data-visit-move="up" aria-label="Mover para cima"${idx === 0 ? ' disabled' : ''}>↑</button>` +
                    `<button type="button" class="mini" data-visit-move="down" aria-label="Mover para baixo"${idx === listaExibida.length - 1 ? ' disabled' : ''}>↓</button>` +
                    '<button type="button" class="mini" data-visit-replace-start="1">Substituir</button>' +
                    '<button type="button" class="mini" data-visit-plan-remove="1">Remover</button>'
                  : (!v.visitado && v.ordemPlanejamento == null
                      ? `<button type="button" class="mini" data-visit-plan-add="${escapeHtml(v.id)}">+ Planejar</button>`
                      : '') +
                    (!v.visitado
                      ? '<button type="button" class="mini" data-visit-status="realizada">✓ Realizada</button>'
                      : '<button type="button" class="mini" data-visit-status="planejada">Reabrir</button>') +
                    (v.status !== STATUS_VISITA.NAO_REALIZADA && !v.visitado
                      ? '<button type="button" class="mini" data-visit-status="nao_realizada">✕ Não realizada</button>'
                      : '') +
                    `<button type="button" class="mini" data-visit-add-route="${escapeHtml(v.id)}">+ Rota</button>`) +
                '</div></div>'
              );
            })
            .join('');
        }
      }
    }

    if (els.visitRecommendationsBox) {
      const mostrarRecs =
        visitasPlano.length > 0 &&
        (state.filtroStatusVisitas === 'recomendacoes' || state.filtroStatusVisitas === 'planejadas');
      if (!mostrarRecs) {
        els.visitRecommendationsBox.hidden = true;
        els.visitRecommendationsBox.innerHTML = '';
      } else {
        els.visitRecommendationsBox.hidden = false;
        const maxCards = state.filtroStatusVisitas === 'recomendacoes' ? 12 : 4;
        const cards = recomendacoes.slice(0, maxCards);
        els.visitRecommendationsBox.innerHTML =
          '<div class="visit-recommend-head">' +
          `<span>Recomendações de apoio (${recomendacoes.length} de ${recRes.totalElegiveis || 0})</span>` +
          (recusadosCount > 0
            ? `<button type="button" class="mini" id="visit-restore-dismissed">Restaurar (${recusadosCount})</button>`
            : '') +
          '</div>' +
          (cards.length === 0
            ? '<p class="campo-vazio">Sem novas recomendações elegíveis (pacientes já planejados, visitados neste ciclo ou recusados não são re-recomendados).</p>'
            : cards
                .map((rec) => {
                  const acaoPrincipal = substituindoObj
                    ? `<button type="button" class="mini mini--accent" data-visit-replace-target="${escapeHtml(rec.id)}">⇄ Substituir #${substituindoObj.ordemPlanejamento ?? ''}</button>`
                    : `<button type="button" class="mini mini--accent" data-visit-rec-accept="${escapeHtml(rec.id)}">✓ Aceitar</button>`;
                  return (
                    '<div class="visit-recommend-card">' +
                    '<div class="visit-card__top">' +
                    `<button type="button" class="visit-card__name" data-visit-focus="${escapeHtml(rec.id)}">${escapeHtml(rec.nome)}</button>` +
                    `<span class="campo-badge">${escapeHtml(rec.prioridadeLabel)}</span>` +
                    '</div>' +
                    '<div class="visit-card__meta">' +
                    escapeHtml(rec.identificacaoResumo || rec.enderecoDigital || 'Sem Plus Code') +
                    '</div>' +
                    '<div class="visit-recommend-info">' +
                    `<div><strong>Prioridade:</strong> ${escapeHtml(rec.prioridadeLabel)}.</div>` +
                    (rec.condicao
                      ? `<div><strong>Condição:</strong> ${escapeHtml(rec.condicao)}.</div>`
                      : '') +
                    `<div><strong>Última visita:</strong> ${escapeHtml(rec.ultimaVisitaResumo)}.</div>` +
                    `<div><strong>Proximidade:</strong> ${escapeHtml(rec.rotuloProximidade)}.</div>` +
                    '</div>' +
                    '<div class="visit-recommend-reason">' +
                    `<strong>Motivo:</strong> ${escapeHtml(rec.motivoResumo)}` +
                    '</div>' +
                    '<div class="visit-card__actions">' +
                    acaoPrincipal +
                    `<button type="button" class="mini" data-visit-rec-dismiss="${escapeHtml(rec.id)}">✕ Recusar</button>` +
                    `<button type="button" class="mini" data-visit-add-route="${escapeHtml(rec.id)}">+ Rota</button>` +
                    '</div></div>'
                  );
                })
                .join(''));
      }
    }
  }

  function abrirModalImportacaoPlanilha(nomeArquivo, preview) {
    state.previewImportacaoPlanilha = { arquivo: nomeArquivo, preview };
    if (els.visitImportArquivo) els.visitImportArquivo.textContent = 'Arquivo: ' + nomeArquivo;
    const regs = preview.registros || [];
    const resumo = preview.resumo || {};
    const errs = preview.erros || [];
    const avisos = preview.avisos || [];
    const comOrdem = Number.isFinite(Number(resumo.visitasPlanejadas))
      ? Number(resumo.visitasPlanejadas)
      : regs.filter((r) => r.ordemPlanejamento != null).length;
    const jaVisitados = Number.isFinite(Number(resumo.visitadosNaPlanilha))
      ? Number(resumo.visitadosNaPlanilha)
      : regs.filter((r) => r.visitado).length;
    const incons = Number.isFinite(Number(resumo.inconsistencias)) ? Number(resumo.inconsistencias) : 0;

    if (els.visitImportStats) {
      els.visitImportStats.innerHTML =
        `<div class="visit-import-stat"><b>${regs.length}</b><span>Válidos</span></div>` +
        `<div class="visit-import-stat"><b>${comOrdem}</b><span>Com ordem</span></div>` +
        `<div class="visit-import-stat"><b>${jaVisitados}</b><span>Visitados</span></div>` +
        `<div class="visit-import-stat"><b>${errs.length || incons}</b><span>${errs.length ? 'Erros' : 'Avisos'}</span></div>`;
    }
    if (els.visitImportPreviewLista) {
      if (!regs.length) {
        els.visitImportPreviewLista.innerHTML = '<p class="campo-vazio">Nenhum registro válido encontrado nesta planilha.</p>';
      } else {
        els.visitImportPreviewLista.innerHTML = regs
          .slice(0, 8)
          .map(
            (r) =>
              '<div class="visit-import-row"><b>' +
              (r.ordemPlanejamento != null ? `#${r.ordemPlanejamento} · ` : '') +
              escapeHtml(r.nome) +
              '</b> · ' +
              escapeHtml(r.prioridadeLabel) +
              (r.visitado ? ' · <b>Visitado (SIM)</b>' : '') +
              '<br /><small>' +
              escapeHtml(r.enderecoDigital || `${Number(r.latitude).toFixed(5)}, ${Number(r.longitude).toFixed(5)}`) +
              (r.ultimaVisitaEm ? ' · Última: ' + escapeHtml(r.ultimaVisitaEm) : ' · Histórico ausente') +
              (r.condicao ? ' · ' + escapeHtml(r.condicao) : '') +
              '</small></div>',
          )
          .join('') +
          (regs.length > 8
            ? `<div class="visit-card__meta">+ ${regs.length - 8} registro(s) adicional(is).</div>`
            : '');
      }
    }
    if (els.visitImportAvisos) {
      const linhas = [
        ...avisos.slice(0, 4).map((a) => `Aviso linha ${a.linha}: ${a.mensagem}`),
        ...errs.slice(0, 5).map((e) => `Erro linha ${e.linha}: ${e.mensagem}`),
      ];
      if (linhas.length) {
        els.visitImportAvisos.hidden = false;
        els.visitImportAvisos.innerHTML = linhas.map((l) => '<div>• ' + escapeHtml(l) + '</div>').join('');
      } else {
        els.visitImportAvisos.hidden = true;
        els.visitImportAvisos.innerHTML = '';
      }
    }
    if (els.visitImportConfirmar) els.visitImportConfirmar.disabled = regs.length === 0;
    if (els.visitImportModal) els.visitImportModal.hidden = false;
  }

  function fecharModalImportacaoPlanilha() {
    state.previewImportacaoPlanilha = null;
    if (els.visitImportModal) els.visitImportModal.hidden = true;
    if (els.visitFileInput) els.visitFileInput.value = '';
  }

  function baixarBytesXlsxWeb(bytes, nomeArquivo) {
    const blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nomeArquivo;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (els.visitTemplateBtn) {
    els.visitTemplateBtn.addEventListener('click', () => {
      try {
        baixarBytesXlsxWeb(gerarModeloPlanilhaVisitasXlsx(), 'modelo-visitas-siga.xlsx');
        logger.info('excel', 'baixar_modelo', 'Planilha modelo de 7 colunas gerada e baixada.');
        mostrarFeedbackVisitas('Modelo modelo-visitas-siga.xlsx baixado.', 'ok');
      } catch (err) {
        logger.error('excel', 'baixar_modelo_falha', 'Falha ao gerar modelo de planilha Excel.', err);
        mostrarFeedbackVisitas('Não foi possível gerar o modelo da planilha. Tente novamente.', 'err');
      }
    });
  }

  if (els.visitExportFullBtn) {
    els.visitExportFullBtn.addEventListener('click', () => {
      if (!state.planoVisitas?.pacientes?.length) return;
      try {
        const bytes = exportarPlanilhaVisitasXlsx(state.planoVisitas, { apenasNaoVisitados: false });
        baixarBytesXlsxWeb(bytes, 'visitas-completo-siga.xlsx');
        logger.info('excel', 'exportar_completo', 'Planilha completa exportada.', {
          registros: state.planoVisitas.pacientes.length,
        });
        mostrarFeedbackVisitas('Planilha completa visitas-completo-siga.xlsx exportada.', 'ok');
      } catch (err) {
        logger.error('excel', 'exportar_completo_falha', 'Falha ao exportar planilha completa.', err);
        mostrarFeedbackVisitas('Não foi possível exportar a planilha completa. Verifique os logs de suporte.', 'err');
      }
    });
  }

  if (els.visitExportPendingBtn) {
    els.visitExportPendingBtn.addEventListener('click', () => {
      if (!state.planoVisitas?.pacientes?.length) return;
      try {
        const bytes = exportarPlanilhaVisitasXlsx(state.planoVisitas, { apenasNaoVisitados: true });
        baixarBytesXlsxWeb(bytes, 'visitas-nao-visitados-siga.xlsx');
        logger.info('excel', 'exportar_nao_visitados', 'Planilha atualizada (não visitados + visitados preservados) exportada.', {
          registros: state.planoVisitas.pacientes.length,
        });
        mostrarFeedbackVisitas(
          'Planilha visitas-nao-visitados-siga.xlsx exportada com toda a base territorial e não visitados no início.',
          'ok',
        );
      } catch (err) {
        logger.error('excel', 'exportar_nao_visitados_falha', 'Falha ao exportar planilha.', err);
        mostrarFeedbackVisitas('Não foi possível exportar a planilha. Tente novamente.', 'err');
      }
    });
  }

  if (els.visitImportBtn && els.visitFileInput) {
    els.visitImportBtn.addEventListener('click', () => els.visitFileInput.click());
    els.visitFileInput.addEventListener('change', async () => {
      const file = els.visitFileInput.files?.[0];
      if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        const preview = importarPlanilhaVisitas(new Uint8Array(buf), {
          origemArquivo: file.name,
          pacientesExistentes: state.planoVisitas?.pacientes || state.pacientesTerritorio,
          visitasExistentes: state.planoVisitas?.visitas || [],
        });
        logger.info('excel', 'importacao_previsualizada', 'Planilha Excel lida para pré-visualização.', {
          validas: preview.resumo?.validas || 0,
          comErro: preview.resumo?.comErro || 0,
          inconsistencias: preview.resumo?.inconsistencias || 0,
          planejadas: preview.resumo?.visitasPlanejadas || 0,
        });
        abrirModalImportacaoPlanilha(file.name, preview);
      } catch (err) {
        logger.error('excel', 'importacao_leitura_falha', 'Falha ao ler arquivo Excel para importação.', err);
        mostrarFeedbackVisitas('Não foi possível abrir esta planilha. Confirme se o arquivo está no formato .xlsx válido.', 'err');
        if (els.visitFileInput) els.visitFileInput.value = '';
      }
    });
  }

  if (els.visitImportFechar) els.visitImportFechar.addEventListener('click', fecharModalImportacaoPlanilha);
  if (els.visitImportCancelar) els.visitImportCancelar.addEventListener('click', fecharModalImportacaoPlanilha);
  if (els.visitImportConfirmar) {
    els.visitImportConfirmar.addEventListener('click', async () => {
      const item = state.previewImportacaoPlanilha;
      if (!item) return;
      const modoEl = document.querySelector('input[name="visit_import_modo"]:checked');
      const substituir = modoEl?.value === 'substituir';
      const conf = confirmarImportacaoPlanilha(item.preview, {
        planoExistente: state.planoVisitas,
        substituirCronograma: substituir,
        preservarVisitados: true,
        preservarOrdensPendentes: !substituir,
        capacidadeVisitas: state.capacidadeVisitas ?? undefined,
        periodo: { tipo: state.periodoPlanejamento },
      });
      if (!conf?.ok) {
        mostrarFeedbackVisitas(conf?.message || 'Falha ao confirmar importação.', 'err');
        return;
      }
      fecharModalImportacaoPlanilha();
      const planejadasPendentes = obterVisitasPlanejadasOrdenadas(conf.plano, { incluirVisitadas: false });
      await aplicarMudancaPlanoWeb(
        conf.plano,
        `${conf.totalPacientes} paciente(s) carregado(s) (${planejadasPendentes.length} na ordem de planejamento).`,
      );
    });
  }

  if (els.visitCapacityInput) {
    els.visitCapacityInput.addEventListener('input', async () => {
      const val = String(els.visitCapacityInput.value || '').trim();
      const n = val ? Number(val) : null;
      state.capacidadeVisitas = Number.isFinite(n) && n >= 1 ? Math.round(n) : null;
      if (state.planoVisitas) {
        await aplicarMudancaPlanoWeb(definirCapacidadePlanejamento(state.planoVisitas, state.capacidadeVisitas));
      } else {
        renderizarPlanejamentoVisitasWeb();
      }
    });
  }

  if (els.visitSearchInput) {
    els.visitSearchInput.addEventListener('input', () => {
      state.buscaVisitas = els.visitSearchInput.value || '';
      renderizarPlanejamentoVisitasWeb();
    });
  }

  if (els.visitReplaceBanner) {
    els.visitReplaceBanner.addEventListener('input', (ev) => {
      if (ev.target && ev.target.id === 'visit-replace-search') {
        state.buscaSubstituicao = ev.target.value || '';
        renderizarPlanejamentoVisitasWeb();
      }
    });
    els.visitReplaceBanner.addEventListener('click', async (ev) => {
      if (ev.target.closest('#visit-replace-cancel')) {
        state.substituindoVisitaId = null;
        state.buscaSubstituicao = '';
        renderizarPlanejamentoVisitasWeb();
        return;
      }
      const pickBtn = ev.target.closest('[data-visit-replace-target]');
      if (pickBtn && state.planoVisitas && state.substituindoVisitaId) {
        const entrandoId = pickBtn.dataset.visitReplaceTarget;
        const saindoId = state.substituindoVisitaId;
        state.substituindoVisitaId = null;
        state.buscaSubstituicao = '';
        await aplicarMudancaPlanoWeb(
          substituirPacienteNoPlanejamento(state.planoVisitas, saindoId, entrandoId),
          'Substituição aplicada preservando a vaga na ordem.',
        );
      }
    });
  }

  if (els.visitDetailFechar) {
    els.visitDetailFechar.addEventListener('click', fecharModalDetalheVisitaWeb);
  }
  if (els.visitDetailModal) {
    els.visitDetailModal.addEventListener('click', (ev) => {
      if (ev.target === els.visitDetailModal) fecharModalDetalheVisitaWeb();
    });
  }
  if (els.visitDetailRealizada) {
    els.visitDetailRealizada.addEventListener('click', async () => {
      if (!state.planoVisitas || !state.visitaDetalheId) return;
      const alvoId = state.visitaDetalheId;
      fecharModalDetalheVisitaWeb();
      await aplicarMudancaPlanoWeb(
        atualizarStatusVisita(state.planoVisitas, alvoId, STATUS_VISITA.REALIZADA),
        'Visita marcada como realizada (visitado=SIM e última visita atualizada).',
      );
    });
  }
  if (els.visitDetailNaoRealizada) {
    els.visitDetailNaoRealizada.addEventListener('click', async () => {
      if (!state.planoVisitas || !state.visitaDetalheId) return;
      const alvoId = state.visitaDetalheId;
      fecharModalDetalheVisitaWeb();
      await aplicarMudancaPlanoWeb(
        atualizarStatusVisita(state.planoVisitas, alvoId, STATUS_VISITA.NAO_REALIZADA),
        'Visita marcada como não realizada (data anterior preservada e paciente mantido pendente).',
      );
    });
  }
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && els.visitDetailModal && !els.visitDetailModal.hidden) {
      fecharModalDetalheVisitaWeb();
    }
  });

  if (els.visitSearchResults) {
    els.visitSearchResults.addEventListener('click', async (ev) => {
      const replaceBtn = ev.target.closest('[data-visit-replace-target]');
      if (replaceBtn && state.planoVisitas && state.substituindoVisitaId) {
        const entrandoId = replaceBtn.dataset.visitReplaceTarget;
        const saindoId = state.substituindoVisitaId;
        state.substituindoVisitaId = null;
        state.buscaVisitas = '';
        if (els.visitSearchInput) els.visitSearchInput.value = '';
        await aplicarMudancaPlanoWeb(
          substituirPacienteNoPlanejamento(state.planoVisitas, saindoId, entrandoId),
          'Substituição aplicada preservando a ordem da vaga.',
        );
        return;
      }
      const planBtn = ev.target.closest('[data-visit-plan-add]');
      if (planBtn && state.planoVisitas) {
        await aplicarMudancaPlanoWeb(
          adicionarPacienteAoPlanejamento(state.planoVisitas, planBtn.dataset.visitPlanAdd),
          'Paciente adicionado à ordem de planejamento.',
        );
        return;
      }
      const routeBtn = ev.target.closest('[data-visit-add-route]');
      if (routeBtn && state.planoVisitas) {
        const v = state.planoVisitas.visitas.find((x) => x.id === routeBtn.dataset.visitAddRoute);
        if (v) incluirVisitasNoTrajetoWeb([v]);
      }
    });
  }

  if (els.visitRecommendationsBox) {
    els.visitRecommendationsBox.addEventListener('click', async (ev) => {
      if (ev.target.closest('#visit-restore-dismissed') && state.planoVisitas) {
        await aplicarMudancaPlanoWeb(
          restaurarRecomendacoesRecusadas(state.planoVisitas),
          'Recomendações recusadas restauradas.',
        );
        return;
      }
      const focusBtn = ev.target.closest('[data-visit-focus]');
      if (focusBtn) {
        const v = (state.planoVisitas?.visitas || []).find((x) => x.id === focusBtn.dataset.visitFocus);
        if (v?.latitude != null && v?.longitude != null) {
          if (ehViewportMovel() && appEl?.dataset.sheetState === 'expanded') setSheetState('mid');
          centralizarNoPontoComInset(v.longitude, v.latitude, 17);
        }
        return;
      }
      const replaceBtn = ev.target.closest('[data-visit-replace-target]');
      if (replaceBtn && state.planoVisitas && state.substituindoVisitaId) {
        const entrandoId = replaceBtn.dataset.visitReplaceTarget;
        const saindoId = state.substituindoVisitaId;
        state.substituindoVisitaId = null;
        state.filtroStatusVisitas = 'planejadas';
        await aplicarMudancaPlanoWeb(
          substituirPacienteNoPlanejamento(state.planoVisitas, saindoId, entrandoId),
          'Substituição aplicada preservando a vaga.',
        );
        return;
      }
      const acceptBtn = ev.target.closest('[data-visit-rec-accept]');
      if (acceptBtn && state.planoVisitas) {
        await aplicarMudancaPlanoWeb(
          adicionarPacienteAoPlanejamento(state.planoVisitas, acceptBtn.dataset.visitRecAccept),
          'Recomendação aceita no planejamento.',
        );
        return;
      }
      const dismissBtn = ev.target.closest('[data-visit-rec-dismiss]');
      if (dismissBtn && state.planoVisitas) {
        await aplicarMudancaPlanoWeb(
          recusarRecomendacao(state.planoVisitas, dismissBtn.dataset.visitRecDismiss),
          'Recomendação recusada neste ciclo.',
        );
        return;
      }
      const addRouteBtn = ev.target.closest('[data-visit-add-route]');
      if (addRouteBtn && state.planoVisitas) {
        const v = state.planoVisitas.visitas.find((x) => x.id === addRouteBtn.dataset.visitAddRoute);
        if (v) incluirVisitasNoTrajetoWeb([v]);
      }
    });
  }

  document.querySelectorAll('input[name="visit_periodo"]').forEach((radio) => {
    radio.addEventListener('change', async () => {
      if (!radio.checked) return;
      state.periodoPlanejamento = normalizarPeriodoPlanejamento(radio.value);
      if (state.planoVisitas) {
        await aplicarMudancaPlanoWeb({
          ...state.planoVisitas,
          periodo: criarPeriodoPlanejamento({ tipo: state.periodoPlanejamento }),
          atualizadoEm: new Date().toISOString(),
        });
      }
    });
  });

  if (els.visitPlanBtn) {
    els.visitPlanBtn.addEventListener('click', () => {
      if (!state.planoVisitas) return;
      renderizarPlanejamentoVisitasWeb();
      mostrarFeedbackVisitas('Recomendações e proximidade atualizadas.', 'ok');
    });
  }

  if (els.visitApplyRouteBtn) {
    els.visitApplyRouteBtn.addEventListener('click', () => {
      const pendentesOrdenadas = obterVisitasPlanejadasOrdenadas(state.planoVisitas, { incluirVisitadas: false });
      incluirVisitasNoTrajetoWeb(pendentesOrdenadas);
    });
  }

  if (els.visitStatusFilters) {
    els.visitStatusFilters.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-visit-filter]');
      if (!btn) return;
      state.filtroStatusVisitas = btn.dataset.visitFilter || 'planejadas';
      renderizarPlanejamentoVisitasWeb();
    });
  }

  if (els.visitSuggestionsBox) {
    els.visitSuggestionsBox.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-visit-add-route]');
      if (!btn) return;
      const sug = calcularSugestoesVisitasWeb().find((s) => s.id === btn.dataset.visitAddRoute);
      if (sug) incluirVisitasNoTrajetoWeb([sug]);
    });
  }

  if (els.visitList) {
    els.visitList.addEventListener('click', async (ev) => {
      const focusBtn = ev.target.closest('[data-visit-focus]');
      if (focusBtn) {
        const v = (state.planoVisitas?.visitas || []).find((x) => x.id === focusBtn.dataset.visitFocus);
        if (v?.latitude != null && v?.longitude != null) {
          if (ehViewportMovel() && appEl?.dataset.sheetState === 'expanded') setSheetState('mid');
          centralizarNoPontoComInset(v.longitude, v.latitude, 17);
        }
        return;
      }
      const addBtn = ev.target.closest('[data-visit-add-route]');
      if (addBtn) {
        const id = addBtn.dataset.visitAddRoute;
        const v =
          (state.planoVisitas?.visitas || []).find((x) => x.id === id) ||
          calcularSugestoesVisitasWeb().find((x) => x.id === id);
        if (v) incluirVisitasNoTrajetoWeb([v]);
        return;
      }
      const card = ev.target.closest('[data-visit-id]');
      if (!card || !state.planoVisitas) return;
      const id = card.dataset.visitId;

      const moveBtn = ev.target.closest('[data-visit-move]');
      if (moveBtn) {
        await aplicarMudancaPlanoWeb(
          reordenarPacienteNoPlanejamento(state.planoVisitas, id, moveBtn.dataset.visitMove),
        );
        return;
      }
      if (ev.target.closest('[data-visit-replace-start]')) {
        state.substituindoVisitaId = id;
        state.buscaSubstituicao = '';
        renderizarPlanejamentoVisitasWeb();
        return;
      }
      if (ev.target.closest('[data-visit-plan-remove]')) {
        await aplicarMudancaPlanoWeb(
          removerPacienteDoPlanejamento(state.planoVisitas, id),
          'Paciente removido da ordem (mantido na base territorial).',
        );
        return;
      }
      const planAddBtn = ev.target.closest('[data-visit-plan-add]');
      if (planAddBtn) {
        await aplicarMudancaPlanoWeb(
          adicionarPacienteAoPlanejamento(state.planoVisitas, planAddBtn.dataset.visitPlanAdd),
          'Paciente adicionado ao planejamento.',
        );
        return;
      }
      const statusBtn = ev.target.closest('[data-visit-status]');
      if (statusBtn) {
        const novo = normalizarStatusVisita(statusBtn.dataset.visitStatus);
        const novoPlano = atualizarStatusVisita(state.planoVisitas, id, novo);
        const msg =
          novo === STATUS_VISITA.REALIZADA
            ? 'Visita marcada como realizada (visitado=SIM e última visita atualizada).'
            : novo === STATUS_VISITA.NAO_REALIZADA
              ? 'Visita marcada como não realizada (mantida pendente).'
              : 'Status reaberto para pendente.';
        await aplicarMudancaPlanoWeb(novoPlano, msg);
      }
    });
  }

  if (els.visitClearBtn) {
    els.visitClearBtn.addEventListener('click', async () => {
      state.pacientesTerritorio = [];
      state.planoVisitas = null;
      state.capacidadeVisitas = null;
      state.substituindoVisitaId = null;
      state.buscaSubstituicao = '';
      state.buscaVisitas = '';
      fecharModalDetalheVisitaWeb();
      if (els.visitCapacityInput) els.visitCapacityInput.value = '';
      if (els.visitSearchInput) els.visitSearchInput.value = '';
      renderizarPlanejamentoVisitasWeb();
      atualizarResumoSheetWeb();
      mostrarFeedbackVisitas('Planejamento local de visitas removido.', 'ok');
      try {
        window.localStorage.removeItem('siga_rotas_planejamento_visitas_v1');
      } catch {
        /* ignora */
      }
      try {
        await campoWeb?.repositorio?.driver?.clearPlanoVisitas?.();
      } catch {
        /* ignora */
      }
    });
  }

  // Gestos de arraste e botões de snap do bottom sheet responsivo (<= 900px)
  if (els.sheetCollapseBtn) {
    els.sheetCollapseBtn.addEventListener('click', () => setSheetState('collapsed'));
  }
  if (els.sheetExpandBtn) {
    els.sheetExpandBtn.addEventListener('click', () => {
      const atual = appEl?.dataset.sheetState || 'mid';
      setSheetState(atual === 'expanded' ? 'mid' : 'expanded');
      if (els.sheetExpandBtn) {
        els.sheetExpandBtn.textContent = appEl?.dataset.sheetState === 'expanded' ? 'Reduzir' : 'Expandir';
      }
    });
  }
  if (els.sheetSummaryBtn) {
    els.sheetSummaryBtn.addEventListener('click', () => {
      const atual = appEl?.dataset.sheetState || 'mid';
      const proximo = atual === 'collapsed' ? 'mid' : atual === 'mid' ? 'expanded' : 'mid';
      setSheetState(proximo);
    });
  }
  if (els.sheetHandle) {
    let sheetDragY = null;
    els.sheetHandle.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('button')) return;
      sheetDragY = ev.clientY;
      try { els.sheetHandle.setPointerCapture(ev.pointerId); } catch {}
    });
    els.sheetHandle.addEventListener('pointerup', (ev) => {
      if (sheetDragY == null) return;
      const dy = ev.clientY - sheetDragY;
      sheetDragY = null;
      const atual = appEl?.dataset.sheetState || 'mid';
      if (dy <= -45) {
        setSheetState(atual === 'collapsed' ? 'mid' : 'expanded');
      } else if (dy >= 45) {
        setSheetState(atual === 'expanded' ? 'mid' : 'collapsed');
      }
    });
    els.sheetHandle.addEventListener('pointercancel', () => {
      sheetDragY = null;
    });
  }

  /* ─────────────── Arranque ─────────────── */

  // exposto para automação e depuração no console do navegador
  // versão do front-end (ajuda a identificar cache antigo no navegador)
  window.__appVersion = '20261117-5';
  window.__app = {
    map,
    state,
    osmLayer,
    satLayer,
    axisSource,
    axisCasingSource,
    routeSource,
    gpsTrailSource,
    routeObsSource,
    altRouteSource,
    occSource,
    occClusterSource,
    occSegmentHighlightSource,
    ruasNaoOficiaisSource,
    draftStreetSource,
    currentLocSource,
    visitSource,
    markerSource,
    setSheetState,
    solicitarLocalizacaoAtualWeb,
    campo: campoWeb,
    logger,
    iniciarDesenhoRua,
    exportarRuasGeoJsonWeb,
    // ganchos usados pela interface de navegação ativa
    showRoute,
    desenharRota,
    atualizarLegenda,
    definirEstadoTrechos,
    setStatus,
    renderizarPontos,
    ajustarEnquadramento,
    definirCamadaBase,
    selecionarRotaAlternativa,
    loadOcorrencias,
        fetchApi: fetch,
        clienteRede,
        aoIniciarNavegacaoCampo: async (rota, opts) => {
          pontosTrilhaAoVivo = [];
          gpsTrailSource.clear();
          if (!state.rotaPlanejadaOriginal && rota && rota.ok !== false && !rota.parcial) {
            state.rotaPlanejadaOriginal = {
              rota,
              pontos: state.lista.pontos.map((p) => ({ ...p })),
            };
          }
          if (opts?.modo !== 'simulacao') {
            state.idRotaGpsAtual = null;
          }
          const rotaPlano = state.rotaPlanejadaOriginal?.rota || rota;
          const exec = await campoWeb.iniciarNavegacaoGps(rotaPlano, opts);
          if (opts?.modo !== 'simulacao' && exec?.idCliente) {
            state.idRotaGpsAtual = exec.idCliente;
          }
          return exec;
        },
        aoPontoGpsNavegacaoCampo: async (p) => {
          const res = await campoWeb.registrarPontoGps(p);
          if (res?.aceito && res?.ponto && !res.ponto.simulado) {
            if (!pontosTrilhaAoVivo.length || res.novoSegmento) {
              pontosTrilhaAoVivo.push([]);
            }
            pontosTrilhaAoVivo[pontosTrilhaAoVivo.length - 1].push([
              res.ponto.longitude,
              res.ponto.latitude,
            ]);
            const validos = pontosTrilhaAoVivo.filter((seg) => seg.length >= 2);
            if (validos.length === 1) {
              gpsTrailSource.clear();
              gpsTrailSource.addFeature(toOlFeature({
                type: 'Feature',
                geometry: { type: 'LineString', coordinates: validos[0] },
              }));
            } else if (validos.length > 1) {
              gpsTrailSource.clear();
              gpsTrailSource.addFeature(toOlFeature({
                type: 'Feature',
                geometry: { type: 'MultiLineString', coordinates: validos },
              }));
            }
          }
          return res;
        },
        aoPausarNavegacaoCampo: () => campoWeb.pausarNavegacaoGps(),
        aoRetomarNavegacaoCampo: () => campoWeb.retomarNavegacaoGps(),
        aoEncerrarNavegacaoCampo: async (opts) => {
          const res = await campoWeb.finalizarNavegacaoGps(opts);
          if (res?.rota && !res.rota.simulado) {
            if (res.rota.geometry) {
              state.idRotaGpsAtual = res.rota.idCliente;
            } else if (state.idRotaGpsAtual === res.rota.idCliente) {
              state.idRotaGpsAtual = null;
            }
          }
          const temCalc = !!(state.rotaPlanejadaOriginal?.rota || (state.rotaAtual?.ok !== false && !state.rotaAtual?.parcial));
          const temGps = !!(state.idRotaGpsAtual && res?.rota?.geometry && !res.rota.simulado);
          if (temGps && !temCalc && (!state.rotaAtual || els.resultBlock?.hidden)) {
            if (els.resultBlock) els.resultBlock.hidden = false;
            const d = formatDistance(res.rota.distanciaMetros || 0);
            if (els.distanceValue) {
              els.distanceValue.className = 'distance__value';
              els.distanceValue.textContent = d.v;
            }
            if (els.distanceUnit) els.distanceUnit.textContent = d.u;
            if (els.routeNote) {
              els.routeNote.hidden = false;
              els.routeNote.textContent =
                'Trajeto GPS real registrado (sem rota calculada vinculada).';
            }
            if (els.legs) els.legs.innerHTML = '';
            if (els.streets) els.streets.innerHTML = '';
            if (els.streetsCount) els.streetsCount.textContent = '0';
            atualizarLegenda([]);
            if (els.startNav) els.startNav.hidden = true;
            if (els.addRouteObs) els.addRouteObs.hidden = true;
          }
          if (els.exportGpx) {
            els.exportGpx.hidden = !(temCalc || state.idRotaGpsAtual);
          }
          if (els.saveRouteOffline) {
            els.saveRouteOffline.hidden = !(temCalc || temGps || campoWeb.obterUltimaExecucaoGpsSessao());
          }
          await atualizarObservacoesDaRotaAtiva();
          return res;
        },
        exportarRotaSalvaCampo,
        exportarGpx,
      };
  // a rota atual é lida sempre do estado (nunca fica desatualizada)
  Object.defineProperty(window.__app, 'rotaAtual', {
    get: () => state.rotaAtual && assinaturaRota === assinaturaPlanejador(state) ? state.rotaAtual : null,
  });

  // Interface de navegação ativa (GPS real + modo de teste). É criada
  // depois de `window.__app` existir, porque ela usa o mapa e os ganchos.
  const navUI = criarInterfaceNavegacao(window.__app);
  window.__app.nav = navUI;

  // Service Worker: apenas quando a aplicação roda diretamente na raiz (PWA Node);
  // dentro de <iframe> ou em subpasta estática (/public/) do WebForms/IIS, o SW
  // na raiz não existe nem deve assumir o escopo do portal pai.
  const emIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();
  const naRaiz = !/\/public(?:\/|$)/i.test(window.location?.pathname || '/');
  if ('serviceWorker' in navigator && window.isSecureContext !== false && !emIframe && naRaiz) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js')
        .catch((e) => console.warn('Service Worker não registrado:', e.message));
    });
  }

  inicializarPontos();
  inicializarPreferenciasUI();
  renderizarFiltrosCategoriaOcorrencia();
  atualizarLegenda();
  setStatus('Carregando ruas do mapa…', 'busy');
  void campoWeb.inicializar().then(async () => {
    await logger.inicializar();
    logger.info('sistema', 'inicializacao_web', 'Aplicação SIGA-Rotas inicializada.');
    renderizarPainelLogs();
    await renderizarRotasSalvasCampo();
    await carregarRuasNaoOficiais();
    await verificarRecuperacaoGpsCampo();
    await carregarPlanejamentoWeb();
    if (navigator.onLine !== false) void campoWeb.sincronizarPendentes();
  });
  window.addEventListener('online', () => { void campoWeb.sincronizarPendentes(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine !== false) {
      void campoWeb.sincronizarPendentes();
    }
  });
  loadNetwork();
})();
